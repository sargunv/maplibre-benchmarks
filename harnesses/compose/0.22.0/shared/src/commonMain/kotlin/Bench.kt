package dev.sargunv.mapbench.compose

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import kotlin.time.TimeSource
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.maplibre.compose.camera.*
import org.maplibre.compose.expression.dsl.const
import org.maplibre.compose.layer.CircleLayer
import org.maplibre.compose.map.*
import org.maplibre.compose.source.*
import org.maplibre.compose.style.BaseStyle
import org.maplibre.spatialk.geojson.Position

private fun JsonObject.num(key: String) = getValue(key).jsonPrimitive.double

private fun JsonObject.center() = Position(longitude = num("lon"), latitude = num("lat"))

@Composable
fun Bench(platform: String, origin: String, jobUrl: String? = null) {
  val client = remember { HttpClient() }
  DisposableEffect(client) { onDispose { client.close() } }
  var job by remember { mutableStateOf<JsonObject?>(null) }
  LaunchedEffect(client) {
    if (jobUrl != null) {
      job = Json.parseToJsonElement(client.get(jobUrl).bodyAsText()).jsonObject
      return@LaunchedEffect
    }
    while (isActive) {
      if (job == null) {
        val response = runCatching {
          client.get("$origin/next/compose-$platform").bodyAsText()
        }
          .getOrNull()
        if (!response.isNullOrBlank()) job = Json.parseToJsonElement(response).jsonObject
      }
      delay(500)
    }
  }
  job?.let {
    val original = it
    var cold by remember(original) { mutableStateOf<JsonObject?>(null) }
    val warm = cold != null
    val url = original.getValue(if (warm) "warmStyle" else "style").jsonPrimitive.content
    key(url) {
      Trial(original, url, warm, "$platform Compose ${LocalDensity.current.density}x") { trace ->
        if (!warm && "warmStyle" in original) cold = trace
        else {
          val result = cold?.let { JsonObject(it + ("warm" to trace)) } ?: trace
          val style = original.getValue("style").jsonPrimitive.content
          client.post(style.substringBeforeLast('/') + "/trace") { setBody(result.toString()) }
          job = null
        }
      }
    }
  }
}

@Composable
private fun Trial(
  job: JsonObject,
  url: String,
  warm: Boolean,
  environment: String,
  finish: suspend (JsonObject) -> Unit,
) {
  val samples = remember { job.getValue("samples").jsonArray.map { it.jsonObject } }
  val overlay = remember { samples.any { "data" in it || "opacity" in it } }
  val initial = job.getValue("initial").jsonObject
  var data by remember { mutableStateOf("""{"type":"FeatureCollection","features":[]}""") }
  var alpha by remember { mutableFloatStateOf(1f) }
  var assigned by remember { mutableStateOf(false) }
  val created = remember { TimeSource.Monotonic.markNow() }
  val map =
    rememberMapState(
      baseStyle = if (assigned) BaseStyle.Uri(url) else BaseStyle.Empty,
      initialCameraPosition =
        CameraPosition(
          initial.center(),
          initial.num("zoom"),
          initial.num("bearing"),
          initial.num("pitch"),
        ),
    ) {
      if (assigned && overlay) {
        val points = rememberGeoJsonSource(GeoJsonData.JsonString(data))
        CircleLayer(id = "observations", source = points) {
          color = const(Color(0xffe64a19))
          radius = const(4.dp)
          opacity = const(alpha)
        }
      }
    }
  LaunchedEffect(map) {
    var epoch = created
    var init = 0.0
    fun now() = epoch.elapsedNow().inWholeNanoseconds / 1e6
    val frames = mutableListOf<JsonElement>()
    val sent = mutableListOf<JsonElement>()
    val errors = mutableListOf<JsonElement>()
    var styled: Double? = null
    var blankParsed = false
    val ready = CompletableDeferred<Double>()
    val collector =
      launch(start = CoroutineStart.UNDISPATCHED) {
        map.events.collect {
          when (it) {
            MapEvent.StyleLoaded ->
              if (!assigned) blankParsed = true else if (styled == null) styled = now()
            is MapEvent.FrameRendered ->
              if (!assigned && blankParsed && it.stats.mode == RenderStats.Mode.Full) {
                epoch = TimeSource.Monotonic.markNow()
                init = (epoch - created).inWholeNanoseconds / 1e6
                assigned = true
              } else if (styled != null) {
                val time = now()
                frames.add(JsonPrimitive(time))
                if (it.stats.mode == RenderStats.Mode.Full) ready.complete(time)
              }
            is MapEvent.StyleLoadFailed -> {
              errors.add(JsonPrimitive(it.reason))
              ready.complete(now())
            }
            is MapEvent.SourceDataFailed -> errors.add(JsonPrimitive(it.cause.toString()))
            else -> Unit
          }
        }
      }
    val loaded = withTimeout(60000) { ready.await() }
    delay(500)
    val start = withFrameNanos { now() }
    var index = 0
    if (!warm)
      do {
        val elapsed = now() - start
        while (index < samples.size && samples[index].num("at") <= elapsed) {
          val i = index++
          val sample = samples[i]
          val next = samples.getOrNull(index)
          if (next != null && next["action"] == sample["action"] && next.num("at") <= elapsed)
            continue
          sent.add(
            buildJsonObject {
              put("index", i)
              put("time", now())
            },
          )
          sample["camera"]?.jsonObject?.let {
            map.moveCamera(
              CameraUpdate(it.center(), it.num("zoom"), it.num("bearing"), it.num("pitch")),
            )
          }
          sample["opacity"]?.let { alpha = it.jsonPrimitive.float }
          sample["data"]?.let { data = it.jsonPrimitive.content }
        }
        if (elapsed >= job.num("duration") + 1000) break
        withFrameNanos {}
      } while (true)
    collector.cancelAndJoin()
    finish(
      buildJsonObject {
        put("protocol", 1)
        put("environment", environment)
        put("ready", loaded)
        put("init", init)
        put("styled", requireNotNull(styled))
        put("full", loaded)
        put("start", start)
        put("end", now())
        put("frames", JsonArray(frames))
        put("sent", JsonArray(sent))
        put("errors", JsonArray(errors))
      },
    )
  }
  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
    MaplibreMap(
      Modifier.requiredSize(job.num("width").dp, job.num("height").dp),
      state = map,
      overlay = {},
    )
  }
}
