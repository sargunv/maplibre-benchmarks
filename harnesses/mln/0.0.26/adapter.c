#include <maplibre_native_c.h>
#include <stdlib.h>

static mln_runtime runtime;
static mln_map map;
extern void record_event(uint32_t type, bool full);
extern void complete_command(int32_t status);
extern void await_command();

static void completed(void* context, const mln_completion_result* result) {
  (void)context;
  complete_command(result->status);
}
static const mln_completion done = {
  .size = sizeof(mln_completion),
  .callback = completed,
};

static void check(mln_status status) {
  if (status != MLN_STATUS_OK) {
    abort();
  }
}

static void events(void* context, const mln_event_batch_view* batch) {
  (void)context;
  for (size_t i = 0; i < batch->event_count; i++) {
    const mln_runtime_event* event =
      MLN_STRIDED_AT(mln_runtime_event, batch->events, batch->event_size, i);
    record_event(
      event->type,
      (event->payload_type == MLN_RUNTIME_EVENT_PAYLOAD_RENDER_FRAME &&
       event->payload.render_frame.mode == MLN_RENDER_MODE_FULL) != 0
    );
  }
}

void bench_create(uint32_t width, uint32_t height) {
  check(mln_runtime_create(nullptr, &runtime, nullptr));
  const mln_runtime_event_handler handler = {
    .size = sizeof(handler),
    .callback = events,
  };
  check(mln_runtime_set_event_handler(runtime, &handler, &done, nullptr));
  await_command();
  const mln_map_create_options options = {
    .size = sizeof(options),
    .fields = MLN_MAP_CREATE_OPTION_EVENT_MASK,
    .initial_extent = {.width = width, .height = height, .scale_factor = 1},
    .map_mode = MLN_MAP_MODE_CONTINUOUS,
    .event_mask = MLN_RUNTIME_EVENT_FLAG_MAP_STYLE_LOADED |
                  MLN_RUNTIME_EVENT_FLAG_MAP_RENDER_FRAME_FINISHED |
                  MLN_RUNTIME_EVENT_FLAG_MAP_LOADING_FINISHED |
                  MLN_RUNTIME_EVENT_FLAG_MAP_LOADING_FAILED |
                  MLN_RUNTIME_EVENT_FLAG_MAP_RENDER_ERROR,
  };
  check(mln_runtime_create_map(runtime, &options, &map, &done, nullptr));
  await_command();
  const mln_render_target target = {
    .size = sizeof(target),
    .kind = MLN_RENDER_TARGET_KIND_OFFSCREEN,
    .data.offscreen = {.logical_size = {.width = width, .height = height}},
  };
  const mln_render_attach_options attach = {
    .size = sizeof(attach),
    .driver = MLN_RENDER_DRIVER_CORE_WORKER,
  };
  check(mln_map_attach_target(
    map, &target, MLN_HANDLE_NULL, &attach, &done, nullptr
  ));
  await_command();
}

void bench_style(const char* url) {
  const mln_json_document style = {
    .size = sizeof(style),
    .kind = MLN_JSON_DOCUMENT_KIND_URL,
    .data.url = mln_buffer_view_from_cstr(url),
  };
  check(mln_map_set_style(map, &style, nullptr, nullptr));
}

void bench_camera(
  double lon, double lat, double zoom, double bearing, double pitch
) {
  const mln_camera_update update = {
    .size = sizeof(update),
    .mode = MLN_CAMERA_UPDATE_MODE_JUMP,
    .camera = {
      .size = sizeof(mln_camera_options),
      .fields = MLN_CAMERA_OPTION_CENTER | MLN_CAMERA_OPTION_ZOOM |
                MLN_CAMERA_OPTION_BEARING | MLN_CAMERA_OPTION_PITCH,
      .center = {.latitude = lat, .longitude = lon},
      .zoom = zoom,
      .bearing = bearing,
      .pitch = pitch,
    },
  };
  check(mln_map_update_camera(map, &update, nullptr, nullptr));
}

void bench_change(bool data, const char* json) {
  const mln_buffer_view layer = mln_buffer_view_from_cstr("observations");
  const mln_buffer_view text = mln_buffer_view_from_cstr(json);
  if (data) {
    const mln_json_document doc = {
      .size = sizeof(doc),
      .kind = MLN_JSON_DOCUMENT_KIND_TEXT,
      .data.text = text,
    };
    check(mln_map_set_geo_json_source_data(map, layer, &doc, nullptr, nullptr));
  } else {
    check(mln_map_set_style_layer_property(
      map, layer, mln_buffer_view_from_cstr("circle-opacity"), text, nullptr,
      nullptr
    ));
  }
}

void bench_radar(const char* layer, const char* opacity) {
  check(mln_map_set_style_layer_property(
    map, mln_buffer_view_from_cstr(layer),
    mln_buffer_view_from_cstr("raster-opacity"),
    mln_buffer_view_from_cstr(opacity), nullptr, nullptr
  ));
}

void bench_frame() {
  mln_render_frame_batch batch = MLN_HANDLE_NULL;
  mln_render_frame_batch_view view = {.size = sizeof(view)};
  check(mln_map_drain_frame_results(map, &batch, &view, nullptr));
  if (batch != MLN_HANDLE_NULL) {
    check(mln_handle_dispose(batch, nullptr));
  }
  const mln_frame_demand demand = {.size = sizeof(demand)};
  check(mln_map_demand_frame(map, &demand, nullptr));
}

void bench_close() {
  check(mln_map_release(map, &done, nullptr));
  await_command();
  map = MLN_HANDLE_NULL;
  check(mln_runtime_release(runtime, &done, nullptr));
  await_command();
  runtime = MLN_HANDLE_NULL;
}
