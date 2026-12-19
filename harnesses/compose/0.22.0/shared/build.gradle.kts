plugins {
  kotlin("multiplatform")
  id("com.android.kotlin.multiplatform.library")
  kotlin("plugin.compose")
  id("org.jetbrains.compose")
}

kotlin {
  android {
    namespace = "dev.sargunv.mapbench.shared"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    minSdk = 24
  }
  listOf(iosSimulatorArm64(), iosArm64()).forEach {
    it.binaries.framework {
      baseName = "BenchKit"
      isStatic = true
    }
  }
  sourceSets {
    commonMain.dependencies {
      api("org.jetbrains.compose.foundation:foundation:1.13.0")
      implementation("org.maplibre.compose:maplibre-compose:0.22.0")
      implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
      implementation("io.ktor:ktor-client-core:3.6.1")
    }
    androidMain.dependencies { implementation("io.ktor:ktor-client-okhttp:3.6.1") }
    iosMain.dependencies { implementation("io.ktor:ktor-client-darwin:3.6.1") }
  }
}
