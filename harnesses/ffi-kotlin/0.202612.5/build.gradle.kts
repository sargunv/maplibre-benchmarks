plugins {
  kotlin("jvm") version "2.5.0"
  application
}

repositories {
  if (System.getenv("GITHUB_ACTIONS") == "true")
    maven("https://maven-central.storage-download.googleapis.com/maven2/")
  mavenCentral()
}

kotlin { jvmToolchain(25) }

application { mainClass.set("BenchKt") }

val os =
  when {
    System.getProperty("os.name").startsWith("Windows") -> "windows"
    System.getProperty("os.name").startsWith("Mac") -> "macos"
    else -> "linux"
  }
val arch =
  when (System.getProperty("os.arch")) {
    "aarch64",
    "arm64" -> "arm64"
    "amd64",
    "x86_64" -> "x64"
    else -> error("Unsupported JVM architecture")
  }
val versionFfi = "0.202612.5"

dependencies {
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
  implementation("org.maplibre.nativeffi:maplibre-native-ffi:$versionFfi")
  runtimeOnly(
    "org.maplibre.nativeffi:maplibre-native-ffi-runtime-jvm:$versionFfi:natives-$os-$arch",
  )
  implementation("org.json:json:20250517")
}
