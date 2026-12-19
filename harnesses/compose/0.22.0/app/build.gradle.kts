plugins {
  id("com.android.application")
  kotlin("plugin.compose")
}

android {
  namespace = "dev.sargunv.mapbench.compose"
  compileSdk { version = release(37) { minorApiLevel = 2 } }
  defaultConfig {
    minSdk = 24
    targetSdk = 36
  }
  buildTypes { release { signingConfig = signingConfigs.getByName("debug") } }
}

dependencies {
  implementation(project(":shared"))
  implementation("androidx.activity:activity-compose:1.13.0")
}
