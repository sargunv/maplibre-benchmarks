package dev.sargunv.mapbench.compose

import androidx.compose.ui.window.singleWindowApplication
import org.maplibre.compose.map.ProvideDesktopMapPresentationHost
import org.maplibre.compose.map.rememberDesktopAwtMapPresentationHost

fun main(args: Array<String>) {
  singleWindowApplication(title = "MapLibre Compose benchmark") {
    ProvideDesktopMapPresentationHost(rememberDesktopAwtMapPresentationHost(window)) {
      Bench("JVM " + System.getProperty("os.name"), "", args.single())
    }
  }
}
