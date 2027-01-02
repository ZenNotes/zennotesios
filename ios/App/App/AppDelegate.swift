import UIKit
import Capacitor

/// Process-level life cycle only. Everything tied to the UI — the window,
/// URL opens, universal links, foreground/background transitions — belongs
/// to SceneDelegate: with a scene manifest in Info.plist UIKit stops calling
/// the UIApplicationDelegate counterparts, so none are implemented here.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        keepResponsesOffDisk()
        // The app-opening intents (Shortcuts, the Control Center control)
        // run here, after launch, and hand their link to the same delivery
        // a widget's URL open takes.
        ZenAppRoute.open = { url in SceneDelegate.deliver(url) }
        return true
    }

    /// URLSession writes an answer to Library/Caches together with the request
    /// it belongs to, headers included: a server's token, and the extra headers
    /// for a gateway in front of it. They stay in memory instead, and what
    /// earlier versions wrote is removed. Runs before the web view starts, so
    /// before the first request.
    private func keepResponsesOffDisk() {
        URLCache.shared = URLCache(memoryCapacity: 4 * 1024 * 1024, diskCapacity: 0)
        guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
              let bundleId = Bundle.main.bundleIdentifier else { return }
        let folder = caches.appendingPathComponent(bundleId)
        for name in ["Cache.db", "Cache.db-wal", "Cache.db-shm", "fsCachedData"] {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        // Resolved by name against the Info.plist scene manifest, which stays
        // the single place the delegate class and storyboard are declared.
        return UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate.
    }

}
