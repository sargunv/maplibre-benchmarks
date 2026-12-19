package dev.sargunv.mapbench.compose

import androidx.compose.ui.window.ComposeUIViewController

fun controller() = ComposeUIViewController { Bench("ios", "http://127.0.0.1:7357") }
