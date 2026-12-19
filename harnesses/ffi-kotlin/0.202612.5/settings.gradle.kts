pluginManagement {
  repositories {
    if (System.getenv("GITHUB_ACTIONS") == "true")
      maven("https://maven-central.storage-download.googleapis.com/maven2/")
    gradlePluginPortal()
  }
}

rootProject.name = "ffi-kotlin"
