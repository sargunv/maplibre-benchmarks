package dev.sargunv.mapbench.react

import android.app.Application
import com.facebook.react.*
import com.facebook.react.defaults.*

class MainActivity : ReactActivity() {
  override fun getMainComponentName() = "MapBench"

  override fun createReactActivityDelegate() =
    DefaultReactActivityDelegate(
      this,
      mainComponentName,
      DefaultNewArchitectureEntryPoint.fabricEnabled,
    )
}

class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy {
    DefaultReactHost.getDefaultReactHost(this, PackageList(this).packages)
  }

  override fun onCreate() {
    super.onCreate()
    ReactNativeApplicationEntryPoint.loadReactNative(this)
  }
}
