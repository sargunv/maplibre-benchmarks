plugins {
  id("com.android.application") version "9.1.1"
}

android {
  namespace = "dev.sargunv.mapbench"
  compileSdk = 36
  defaultConfig {
    minSdk = 26
    targetSdk = 36
  }
  buildTypes {
    release { signingConfig = signingConfigs.getByName("debug") }
  }
}

dependencies {
  implementation("org.maplibre.gl:android-sdk:13.8.0")
}
