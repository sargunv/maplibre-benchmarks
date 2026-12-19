import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl
import org.jetbrains.kotlin.gradle.tasks.KotlinNativeLink

plugins {
  kotlin("multiplatform") version "2.5.0"
  kotlin("plugin.compose") version "2.5.0"
  id("org.jetbrains.compose") version "1.13.0"
}

val os =
  System.getProperty("os.name").let {
    when {
      it.startsWith("Windows") -> "windows"
      it.startsWith("Mac") -> "macos"
      else -> "linux"
    }
  }
val arch = if (System.getProperty("os.arch") == "aarch64") "arm64" else "x64"

kotlin {
  jvmToolchain(25)
  jvm()
  js {
    useEsModules()
    browser { commonWebpackConfig { outputFileName = "app.js" } }
    binaries.executable()
  }
  @OptIn(ExperimentalWasmDsl::class)
  wasmJs {
    browser { commonWebpackConfig { outputFileName = "app.js" } }
    binaries.executable()
  }
  macosArm64 {
    binaries.executable {
      baseName = "MapBench"
      entryPoint = "dev.sargunv.mapbench.compose.main"
    }
  }
  sourceSets {
    commonMain {
      kotlin.srcDir("../shared/src/commonMain/kotlin")
      dependencies {
        implementation("org.jetbrains.compose.foundation:foundation:1.13.0")
        implementation("org.maplibre.compose:maplibre-compose:0.22.0")
        implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
        implementation("io.ktor:ktor-client-core:3.6.1")
      }
    }
    jvmMain.dependencies {
      implementation(compose.desktop.currentOs)
      implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.11.0")
      implementation("io.ktor:ktor-client-okhttp:3.6.1")
      runtimeOnly("org.maplibre.compose:maplibre-compose-runtime-$os-$arch:0.22.0")
    }
    macosArm64Main.dependencies { implementation("io.ktor:ktor-client-darwin:3.6.1") }
    webMain.dependencies { implementation("io.ktor:ktor-client-js:3.6.1") }
  }
}

tasks.register<Sync>("packageDesktop") {
  from(tasks.named("jvmJar"))
  from(configurations.named("jvmRuntimeClasspath")) {
    // AndroidX and JetBrains publish distinct artifacts with the same jar names.
    eachFile { name = file.parentFile.name.take(12) + "-" + name }
  }
  into(layout.buildDirectory.dir("desktop"))
}

tasks.register<Sync>("packageMac") {
  val link = tasks.named<KotlinNativeLink>("linkReleaseExecutableMacosArm64")
  val resources = tasks.named("macosArm64AggregateResources")
  dependsOn(link, resources)
  from(link.flatMap { it.outputFile }) {
    into("Contents/MacOS")
    rename { "MapBench" }
  }
  from(resources.map { it.outputs.files }) { into("Contents/Resources/compose-resources") }
  from("Info.plist") { into("Contents") }
  into(layout.buildDirectory.dir("MapBench.app"))
}
