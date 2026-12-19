import UIKit
import BenchKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {}

@objc(BenchScene)
class BenchScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
             options connectionOptions: UIScene.ConnectionOptions) {
    window = UIWindow(windowScene: scene as! UIWindowScene)
    window?.rootViewController = HostKt.controller()
    window?.makeKeyAndVisible()
    UIApplication.shared.isIdleTimerDisabled = true
  }
}
