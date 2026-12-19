import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

@main
class AppDelegate: UIResponder, UIApplicationDelegate {}

@objc(BenchScene)
class BenchScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  let delegate = BundleDelegate()
  var factory: RCTReactNativeFactory?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
             options connectionOptions: UIScene.ConnectionOptions) {
    window = UIWindow(windowScene: scene as! UIWindowScene)
    delegate.dependencyProvider = RCTAppDependencyProvider()
    factory = RCTReactNativeFactory(delegate: delegate)
    factory?.startReactNative(withModuleName: "MapBench", in: window, launchOptions: nil)
  }
}

class BundleDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? { bundleURL() }

  override func bundleURL() -> URL? {
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
  }
}
