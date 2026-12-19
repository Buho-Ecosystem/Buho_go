import Capacitor
import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    // Main.storyboard creates the window and our BuhoBridgeViewController.
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        if let item = connectionOptions.shortcutItem {
            _ = QuickAccessInbox.offer(item)
        }
    }

    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
                     completionHandler: @escaping (Bool) -> Void) {
        completionHandler(QuickAccessInbox.offer(shortcutItem))
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        // Keep the native guide from covering the web view's App lock.
        QuickAccessInbox.plugin?.dismissGuide()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        QuickAccessInbox.plugin?.notifyListeners("actionAvailable", data: [:])
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: contexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
