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
    key(it["style"]) {
      Trial(it, "$platform Compose ${LocalDensity.current.density}x") { url, trace ->
        client.post(url) { setBody(trace.toString()) }
        job = null
      }
    }
  }
}

@Composable
private fun Trial(
  job: JsonObject,
  environment: String,
  finish: suspend (String, JsonObject) -> Unit,
) {
  val url = job.getValue("style").jsonPrimitive.content
  val samples = remember { job.getValue("samples").jsonArray.map { it.jsonObject } }
  val overlay = remember { samples.any { "data" in it || "opacity" in it } }
  val initial = job.getValue("initial").jsonObject
  var data by remember { mutableStateOf("""{"type":"FeatureCollection","features":[]}""") }
  var alpha by remember { mutableFloatStateOf(1f) }
  val epoch = remember { TimeSource.Monotonic.markNow() }
  val map =
    rememberMapState(
      baseStyle = BaseStyle.Uri(url),
      initialCameraPosition =
        CameraPosition(
          initial.center(),
          initial.num("zoom"),
          initial.num("bearing"),
          initial.num("pitch"),
        ),
    ) {
      if (overlay) {
        val points = rememberGeoJsonSource(GeoJsonData.JsonString(data))
        CircleLayer(id = "observations", source = points) {
          color = const(Color(0xffe64a19))
          radius = const(4.dp)
          opacity = const(alpha)
        }
      }
    }
  LaunchedEffect(map) {
    fun now() = epoch.elapsedNow().inWholeNanoseconds / 1e6
    val frames = mutableListOf<JsonElement>()
    val sent = mutableListOf<JsonElement>()
    val errors = mutableListOf<JsonElement>()
    var styled = false
    val ready = CompletableDeferred<Double>()
    val collector =
      launch(start = CoroutineStart.UNDISPATCHED) {
        map.events.collect {
          when (it) {
            MapEvent.StyleLoaded -> styled = true
            is MapEvent.FrameRendered ->
              if (styled) {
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
      url.substringBeforeLast('/') + "/trace",
      buildJsonObject {
        put("protocol", 1)
        put("environment", environment)
        put("ready", loaded)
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
