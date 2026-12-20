package dev.sargunv.mapbench

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.sources.GeoJsonSource

class MainActivity : Activity() {
  private val network = Executors.newSingleThreadExecutor()
  private lateinit var root: FrameLayout
  private lateinit var status: TextView
  private var current: MapView? = null
  private var active = false
  private var polling = false
  private val origin by lazy { intent.getStringExtra("origin") ?: "http://127.0.0.1:7357" }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    MapLibre.getInstance(this)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    root = FrameLayout(this)
    status =
      TextView(this).apply {
        gravity = Gravity.CENTER
        textSize = 16f
      }
    root.addView(status)
    setContentView(root)
  }

  private fun request(path: String, post: String? = null): String {
    val connection = URL(path).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = 2000
      connection.readTimeout = 10000
      if (post != null) {
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.outputStream.use { it.write(post.toByteArray()) }
      }
      return connection.inputStream.bufferedReader().use { it.readText() }
    } finally {
      connection.disconnect()
    }
  }

  private fun poll() {
    if (!active || polling || current != null) return
    polling = true
    status.text = "Waiting for a benchmark\n$origin"
    network.execute {
      val job = runCatching {
        request("$origin/next/android").takeIf { it.isNotBlank() }?.let(::JSONObject)
      }
        .getOrNull()
      runOnUiThread {
        polling = false
        if (active && job != null) runTrial(job) else root.postDelayed({ poll() }, 750)
      }
    }
  }

  private fun move(map: MapLibreMap, c: JSONObject) {
    map.cameraPosition =
      CameraPosition.Builder()
        .target(LatLng(c.getDouble("lat"), c.getDouble("lon")))
        .zoom(c.getDouble("zoom"))
        .bearing(c.getDouble("bearing"))
        .tilt(c.getDouble("pitch"))
        .build()
  }

  private fun runTrial(job: JSONObject, cold: JSONObject? = null) {
    require(job.getInt("protocol") == 1)
    val created = SystemClock.elapsedRealtimeNanos()
    val view = MapView(this)
    val density = resources.displayMetrics.density
    current = view
    status.text = ""
    root.addView(
      view,
      FrameLayout.LayoutParams(
        (job.getInt("width") * density).roundToInt(),
        (job.getInt("height") * density).roundToInt(),
        Gravity.CENTER,
      ),
    )
    view.onCreate(null)
    view.onStart()
    view.onResume()
    val style = job.getString(if (cold == null) "style" else "warmStyle")
    val samples = job.getJSONArray("samples")
    val sent = JSONArray()
    val frames = JSONArray()
    val errors = JSONArray()
    var epoch = 0L
    fun now() = (SystemClock.elapsedRealtimeNanos() - epoch) / 1e6
    var ready = -1.0
    var start = 0.0
    var styled: Double? = null
    var full: Double? = null
    var next = 0
    var radar = 0
    fun finish() {
      if (current !== view) return
      val body =
        JSONObject()
          .put("protocol", 1)
          .put("init", (epoch - created) / 1e6)
          .put("styled", styled)
          .put("full", full)
          .put("start", start)
          .put("ready", ready.coerceAtLeast(0.0))
          .put("end", now())
          .put("frames", frames)
          .put("sent", sent)
          .put("errors", errors)
          .put(
            "environment",
            "Android ${Build.VERSION.RELEASE} ${Build.MODEL} ${density}x ${view.display?.refreshRate} Hz",
          )
      current = null
      view.onPause()
      view.onStop()
      root.removeView(view)
      view.onDestroy()
      if (cold == null && job.has("warmStyle") && errors.length() == 0) {
        root.post { runTrial(job, body) }
        return
      }
      val result = cold?.put("warm", body) ?: body
      network.execute {
        runCatching {
          request(job.getString("style").substringBeforeLast('/') + "/trace", result.toString())
        }
          .onFailure { android.util.Log.e("MapBench", "Submission failed", it) }
        runOnUiThread { poll() }
      }
    }

    view.getMapAsync { map ->
      move(map, job.getJSONObject("initial"))
      fun tick() {
        if (current !== view) return
        if (cold != null && !job.optBoolean("repeatActions")) return finish()
        val elapsed = now() - start
        while (next < samples.length()) {
          val s = samples.getJSONObject(next)
          if (s.getDouble("at") > elapsed) break
          val index = next++
          val later = samples.optJSONObject(next)
          if (
            later != null &&
              later.getInt("action") == s.getInt("action") &&
              later.getDouble("at") <= elapsed
          )
            continue
          sent.put(JSONObject().put("index", index).put("time", now()))
          if (s.has("camera")) move(map, s.getJSONObject("camera"))
          when {
            s.has("radar") -> {
              requireNotNull(map.style?.getLayer("radar-$radar"))
                .setProperties(PropertyFactory.rasterOpacity(0f))
              radar = s.getInt("radar")
              requireNotNull(map.style?.getLayer("radar-$radar"))
                .setProperties(PropertyFactory.rasterOpacity(0.84f))
            }
            s.has("opacity") ->
              requireNotNull(map.style?.getLayer("observations"))
                .setProperties(PropertyFactory.circleOpacity(s.getDouble("opacity").toFloat()))
            s.has("data") ->
              requireNotNull(map.style?.getSourceAs<GeoJsonSource>("observations"))
                .setGeoJson(s.getString("data"))
          }
        }
        if (elapsed >= job.getDouble("duration") + 1000) finish()
        else view.postOnAnimation { tick() }
      }
      view.addOnDidFinishRenderingFrameListener(
        MapView.OnDidFinishRenderingFrameListener { fully, _, _ ->
          if (styled != null) {
            val at = now()
            frames.put(at)
            if (fully && full == null) full = at
          }
        },
      )
      view.addOnDidFinishLoadingStyleListener { if (styled == null) styled = now() }
      view.addOnDidFailLoadingMapListener {
        errors.put(it)
        view.post { finish() }
      }
      view.addOnDidFinishLoadingMapListener {
        if (ready < 0 && styled != null) {
          ready = now()
          view.postDelayed(
            {
              fun begin() {
                start = now()
                tick()
              }
              if (job.has("checkpoint"))
                network.execute {
                  request(job.getString("checkpoint") + "/loaded")
                  view.post { begin() }
                }
              else begin()
            },
            500,
          )
        }
      }
      epoch = SystemClock.elapsedRealtimeNanos()
      map.setStyle(style)
      view.postDelayed(
        {
          if (current === view && ready < 0) {
            errors.put("Load timeout")
            finish()
          }
        },
        60000,
      )
    }
  }

  override fun onStart() {
    super.onStart()
    current?.onStart()
  }

  override fun onResume() {
    super.onResume()
    active = true
    current?.onResume()
    poll()
  }

  override fun onPause() {
    active = false
    current?.onPause()
    super.onPause()
  }

  override fun onStop() {
    current?.onStop()
    super.onStop()
  }

  override fun onDestroy() {
    current?.onDestroy()
    current = null
    network.shutdown()
    super.onDestroy()
  }
}
