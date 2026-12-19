@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class)

package dev.sargunv.mapbench.compose

import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import org.maplibre.compose.map.ProvideMacosMapPresentationHost
import platform.AppKit.NSApplication
import platform.AppKit.NSApplicationActivationPolicy

fun main(args: Array<String>) {
  val app = NSApplication.sharedApplication()
  app.setActivationPolicy(NSApplicationActivationPolicy.NSApplicationActivationPolicyRegular)
  Window("MapLibre Compose benchmark", DpSize(640.dp, 640.dp)) {
    ProvideMacosMapPresentationHost(window) { Bench("macOS native", "", args.single()) }
  }
  app.activateIgnoringOtherApps(true)
  app.run()
}
