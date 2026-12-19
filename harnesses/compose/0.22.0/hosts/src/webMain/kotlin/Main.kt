package dev.sargunv.mapbench.compose

import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.window.ComposeViewport
import kotlinx.browser.document
import org.jetbrains.skiko.wasm.onWasmReady

private fun jobUrl(): String = js("new URLSearchParams(location.search).get('job')")

@OptIn(ExperimentalComposeUiApi::class)
fun main() {
  onWasmReady {
    ComposeViewport(document.body!!) { Bench("web", "", jobUrl()) }
  }
}
