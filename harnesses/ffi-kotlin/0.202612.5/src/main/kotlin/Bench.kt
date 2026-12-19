import java.net.URI
import java.util.concurrent.locks.LockSupport
import kotlin.math.floor
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.maplibre.nativeffi.*

// The runtime delivers events on a library thread. Keep calls to the
// binding and the sample clock on the host thread.
private class Events {
  @Volatile var epoch = Long.MAX_VALUE
  @Volatile var ready = -1.0
  val frames = mutableListOf<Double>()
  val errors = mutableListOf<String>()

  fun now() = (System.nanoTime() - epoch) / 1e6

  @Synchronized
  fun observe(batch: List<RuntimeEvent>) {
    if (epoch == Long.MAX_VALUE) return
    for (event in batch) {
      when (event.type) {
        RuntimeEventType.MAP_STYLE_LOADED -> frames.clear()
        RuntimeEventType.MAP_RENDER_FRAME_FINISHED -> frames.add(now())
        RuntimeEventType.MAP_LOADING_FINISHED -> if (ready < 0) ready = now()
        RuntimeEventType.MAP_LOADING_FAILED,
        RuntimeEventType.MAP_RENDER_ERROR -> errors.add(event.message)
      }
    }
  }
}

fun main(args: Array<String>) = runBlocking {
  val job = JSONObject(URI(args.single()).toURL().readText())
  require(job.getInt("protocol") == 1)
  val events = Events()
  val width = job.getInt("width").toUInt()
  val height = job.getInt("height").toUInt()
  val runtime = RuntimeHandle.create()
  runtime.setEventHandler(RuntimeEventHandler(events::observe)).await()
  val map =
    runtime.createMap(
      MapCreateOptions(
        initialExtent = LogicalExtent(width = width, height = height, scaleFactor = 1.0),
        mapMode = MapMode.CONTINUOUS,
        eventMask =
          RuntimeEventFlag.MAP_STYLE_LOADED or
            RuntimeEventFlag.MAP_RENDER_FRAME_FINISHED or
            RuntimeEventFlag.MAP_LOADING_FINISHED or
            RuntimeEventFlag.MAP_LOADING_FAILED or
            RuntimeEventFlag.MAP_RENDER_ERROR,
      ),
    )
  map.ready.await()
  map
    .attachTarget(
      RenderTarget.Offscreen(OffscreenTarget(LogicalSize(width, height))),
      options = RenderAttachOptions(driver = RenderDriverKind.CORE_WORKER),
    )
    .await()

  fun move(c: JSONObject) {
    map.discarding.updateCamera(
      CameraUpdate(
        mode = CameraUpdateMode.JUMP,
        camera =
          CameraOptions(
            center = LatLng(latitude = c.getDouble("lat"), longitude = c.getDouble("lon")),
            zoom = c.getDouble("zoom"),
            bearing = c.getDouble("bearing"),
            pitch = c.getDouble("pitch"),
          ),
      ),
    )
  }
  move(job.getJSONObject("initial"))
  val samples = job.getJSONArray("samples")
  val sent = JSONArray()
  var tick = 0.0
  fun pump(target: Double) {
    while (events.now() < target) {
      if (events.now() >= tick * 1000 / 60) {
        check(map.drainFrameResults().none { it.disposition == RenderResult.FAILED })
        map.demandFrame(FrameDemand())
        tick = maxOf(tick + 1, floor(events.now() * 60 / 1000) + 1)
      }
      LockSupport.parkNanos(((minOf(target, tick * 1000 / 60) - events.now()) * 1e6).toLong())
    }
  }
  events.epoch = System.nanoTime()
  map.discarding.setStyle(JsonDocument.Url(job.getString("style")))
  while (events.ready < 0) {
    check(events.now() < 60000) { "Loading timed out" }
    synchronized(events) { check(events.errors.isEmpty()) { events.errors.joinToString() } }
    pump(events.now() + 20)
  }
  pump(events.ready + 500)
  val start = events.now()
  for (i in 0 until samples.length()) {
    val s = samples.getJSONObject(i)
    pump(start + s.getDouble("at"))
    val time = events.now()
    val next = samples.optJSONObject(i + 1)
    if (
      next != null &&
        next.getInt("action") == s.getInt("action") &&
        time >= start + next.getDouble("at")
    )
      continue
    sent.put(JSONObject().put("index", i).put("time", time))
    when {
      s.has("camera") -> move(s.getJSONObject("camera"))
      s.has("opacity") ->
        map.discarding.setStyleLayerProperty(
          "observations",
          "circle-opacity",
          s.getDouble("opacity").toString(),
        )
      else ->
        map.discarding.setGeoJsonSourceData("observations", JsonDocument.Text(s.getString("data")))
    }
  }
  pump(start + job.getDouble("duration") + 1000)
  val end = events.now()
  map.release().await()
  runtime.release().await()
  println(
    JSONObject()
      .put("protocol", 1)
      .put("frames", events.frames.filter { it <= end })
      .put("errors", events.errors)
      .put("start", start)
      .put("end", end)
      .put("sent", sent)
      .put("ready", events.ready)
      .put(
        "environment",
        "JVM ${System.getProperty("java.version")} ${System.getProperty("os.name")} ${System.getProperty("os.arch")}",
      ),
  )
}
