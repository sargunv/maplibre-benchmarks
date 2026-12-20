package dev.sargunv.mapbench.compose

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import kotlin.time.TimeSource
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.maplibre.compose.camera.*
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
  val scope = rememberCoroutineScope()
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
          scope.launch {
            if ("checkpoint" in original) job = null
            client.post(style.substringBeforeLast('/') + "/trace") { setBody(result.toString()) }
            job = null
          }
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
  if ("layout" in job) {
    MultipleMaps(job, url, warm, environment, samples, finish)
    return
  }
  val initial = job.getValue("initial").jsonObject
  var theme by remember { mutableStateOf(url) }
  var assigned by remember { mutableStateOf(false) }
  val created = remember { TimeSource.Monotonic.markNow() }
  val map =
    rememberMapState(
      baseStyle = if (assigned) BaseStyle.Uri(theme) else BaseStyle.Empty,
      initialCameraPosition =
        CameraPosition(
          initial.center(),
          initial.num("zoom"),
          initial.num("bearing"),
          initial.num("pitch"),
        ),
    )
  LaunchedEffect(map) {
    var epoch = created
    var init = 0.0
    fun now() = epoch.elapsedNow().inWholeNanoseconds / 1e6
    val frames = mutableListOf<JsonElement>()
    val sent = mutableListOf<JsonElement>()
    val errors = mutableListOf<JsonElement>()
    var styled: Double? = null
    val switches = mutableListOf<JsonElement>()
    var switching: Int? = null
    var parsed = false
    var radar = 0
    var blankParsed = false
    val ready = CompletableDeferred<Double>()
    val collector =
      launch(start = CoroutineStart.UNDISPATCHED) {
        map.events.collect {
          when (it) {
            MapEvent.StyleLoaded ->
              if (!assigned) blankParsed = true
              else {
                parsed = true
                if (styled == null) styled = now()
              }
            is MapEvent.FrameRendered ->
              if (!assigned && blankParsed && it.stats.mode == RenderStats.Mode.Full) {
                epoch = TimeSource.Monotonic.markNow()
                init = (epoch - created).inWholeNanoseconds / 1e6
                assigned = true
              } else if (parsed) {
                val time = now()
                frames.add(JsonPrimitive(time))
                if (it.stats.mode == RenderStats.Mode.Full) {
                  ready.complete(time)
                  switching?.let { index ->
                    switches.add(
                      buildJsonObject {
                        put("index", index)
                        put("time", time)
                      },
                    )
                    switching = null
                  }
                }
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
    val start =
      dispatch(job, warm, samples, sent, ::now) { i, sample ->
        sample["camera"]?.jsonObject?.let {
          map.moveCamera(
            CameraUpdate(it.center(), it.num("zoom"), it.num("bearing"), it.num("pitch")),
          )
        }
        sample["opacity"]?.let {
          requireNotNull(map.style.layers["observations"]?.asMutable)
            .setPaintProperty("circle-opacity", it)
        }
        sample["data"]?.let {
          val source = map.style.sources["observations"] as GeoJsonSourceHandle
          requireNotNull(source.asMutable).setData(GeoJsonData.JsonString(it.jsonPrimitive.content))
        }
        sample["states"]?.jsonArray?.let { updates ->
          val source = map.style.sources["counties"] as GeoJsonSourceHandle
          updates.forEach { item ->
            val change = item.jsonObject
            source.setFeatureState(
              change.getValue("id").jsonPrimitive.content,
              buildJsonObject { put("growth", change.getValue("value")) },
            )
          }
        }
        sample["radar"]?.let {
          fun change(frame: Int, value: Double) =
            requireNotNull(map.style.layers["radar-$frame"]?.asMutable)
              .setPaintProperty("raster-opacity", JsonPrimitive(value))
          change(radar, 0.0)
          radar = it.jsonPrimitive.int
          change(radar, 0.84)
        }
        sample["theme"]?.let {
          parsed = false
          switching = i
          theme = url.substringBeforeLast('/') + "/" + it.jsonPrimitive.content + ".json"
        }
      }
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
        put("switches", JsonArray(switches))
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

private suspend fun dispatch(
  job: JsonObject,
  warm: Boolean,
  samples: List<JsonObject>,
  sent: MutableList<JsonElement>,
  now: () -> Double,
  apply: suspend (Int, JsonObject) -> Unit,
): Double {
  job["checkpoint"]?.let { endpoint ->
    val client = HttpClient()
    try {
      client.get(endpoint.jsonPrimitive.content + "/loaded").bodyAsText()
    } finally {
      client.close()
    }
  }
  val start = withFrameNanos { now() }
  var index = 0
  if (!warm || job["repeatActions"]?.jsonPrimitive?.boolean == true)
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
        apply(i, sample)
      }
      if (elapsed >= job.num("duration") + 1000) break
      withFrameNanos {}
    } while (true)
  return start
}

private class Card {
  val blank = CompletableDeferred<Unit>()
  val ready = CompletableDeferred<Double>()
  val frames = mutableListOf<JsonElement>()
  var move: (suspend (JsonObject) -> Unit)? = null
  var mounted = 0.0
  var removed: Double? = null
  var styled: Double? = null
  var full: Double? = null

  fun timing(index: Int, end: Double) = buildJsonObject {
    put("index", index)
    put("mounted", mounted)
    put("removed", removed ?: end)
    put("frames", JsonArray(frames.toList()))
    frames.firstOrNull()?.let { put("first", it) }
    full?.let { put("full", it) }
  }
}

@Composable
private fun MultipleMaps(
  job: JsonObject,
  url: String,
  warm: Boolean,
  environment: String,
  samples: List<JsonObject>,
  finish: suspend (JsonObject) -> Unit,
) {
  val grid = job.getValue("layout").jsonPrimitive.content == "dashboard"
  val places = job.getValue("views").jsonArray
  val created = remember { TimeSource.Monotonic.markNow() }
  val cards = remember { List(places.size) { Card() } }
  val initial = if (grid) cards else cards.take(2)
  val errors = remember { mutableListOf<JsonElement>() }
  var epoch by remember { mutableStateOf<TimeSource.Monotonic.ValueTimeMark?>(null) }
  var scroll by remember { mutableDoubleStateOf(0.0) }
  fun now() = requireNotNull(epoch).elapsedNow().inWholeNanoseconds / 1e6
  LaunchedEffect(url) {
    withTimeout(60000) { initial.forEach { it.blank.await() } }
    val started = TimeSource.Monotonic.markNow()
    epoch = started
    val loaded = withTimeout(60000) { initial.maxOf { it.ready.await() } }
    delay(500)
    val sent = mutableListOf<JsonElement>()
    val start =
      dispatch(job, warm, samples, sent, ::now) { _, sample ->
        sample["scroll"]?.let { scroll = it.jsonPrimitive.double }
        sample["cameras"]?.jsonArray?.forEachIndexed { i, camera ->
          requireNotNull(cards[i].move)(camera.jsonObject)
        }
      }
    val end = now()
    val first = cards.first()
    finish(
      buildJsonObject {
        put("protocol", 1)
        put("environment", environment)
        put("ready", loaded)
        put("init", (started - created).inWholeNanoseconds / 1e6)
        put("styled", requireNotNull(first.styled))
        put("full", requireNotNull(first.full))
        put("start", start)
        put("end", end)
        put("frames", JsonArray(first.frames.toList()))
        put("views", JsonArray(cards.mapIndexed { i, card -> card.timing(i, end) }))
        put("sent", JsonArray(sent))
        put("errors", JsonArray(errors))
      },
    )
  }
  val width = job.num("width").dp
  val height = job.num("height").dp
  val w = if (grid) width / 2 else width
  val h = height / 2
  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
    Box(Modifier.requiredSize(width, height).clipToBounds()) {
      cards.forEachIndexed { i, card ->
        val y = if (grid) (i / 2).toDouble() else i - scroll
        if (y > -1 && y < 2)
          key(i) {
            val place = places[i].jsonObject
            val c = place.getValue("camera").jsonObject
            val map =
              rememberMapState(
                baseStyle = if (epoch == null) BaseStyle.Empty else BaseStyle.Uri(url),
                initialCameraPosition =
                  CameraPosition(c.center(), c.num("zoom"), c.num("bearing"), c.num("pitch")),
              )
            DisposableEffect(map) {
              if (epoch != null) card.mounted = now()
              card.move = {
                map.moveCamera(
                  CameraUpdate(it.center(), it.num("zoom"), it.num("bearing"), it.num("pitch")),
                )
              }
              onDispose {
                card.move = null
                if (epoch != null) card.removed = now()
              }
            }
            LaunchedEffect(map) {
              var blankParsed = false
              map.events.collect {
                when (it) {
                  MapEvent.StyleLoaded ->
                    if (epoch == null) blankParsed = true else card.styled = now()
                  is MapEvent.FrameRendered -> {
                    val full = it.stats.mode == RenderStats.Mode.Full
                    if (epoch == null && blankParsed && full) card.blank.complete(Unit)
                    else if (card.styled != null) {
                      val at = now()
                      card.frames.add(JsonPrimitive(at))
                      if (full && card.full == null) {
                        card.full = at
                        card.ready.complete(at)
                      }
                    }
                  }
                  is MapEvent.StyleLoadFailed -> errors.add(JsonPrimitive(it.reason))
                  is MapEvent.SourceDataFailed -> errors.add(JsonPrimitive(it.cause.toString()))
                  else -> Unit
                }
              }
            }
            Box(
              Modifier.offset(if (grid) w * (i % 2) else 0.dp, h * y.toFloat())
                .requiredSize(w, h)
                .border(2.dp, Color.White),
            ) {
              MaplibreMap(Modifier.fillMaxSize(), state = map, overlay = {})
              BasicText(
                place.getValue("label").jsonPrimitive.content,
                Modifier.padding(12.dp)
                  .background(Color(0xeb122c3e), RoundedCornerShape(5.dp))
                  .padding(10.dp, 6.dp),
                style =
                  TextStyle(
                    color = Color.White,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                  ),
              )
            }
          }
      }
    }
  }
}
