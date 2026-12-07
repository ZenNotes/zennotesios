import Capacitor
import UIKit

/// Scene-based life cycle (Info.plist `UIApplicationSceneManifest`). iOS 27
/// refuses to launch apps built with its SDK that still run the classic
/// UIApplicationDelegate-only life cycle (#26), so this is the launch path
/// now. The manifest names Main.storyboard, so UIKit builds the window and
/// its ZNViewController before `scene(_:willConnectTo:options:)`; the only
/// job left here is URL delivery, which UIKit routes to the scene instead of
/// `application(_:open:options:)` — Capacitor 7 has no scene proxy of its
/// own, so every URL is fed to `ApplicationDelegateProxy`, the same call the
/// old AppDelegate made, and `@capacitor/app` sees nothing new.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    private var pendingLaunchObserver: NSObjectProtocol?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        let urlContexts = connectionOptions.urlContexts
        let userActivities = connectionOptions.userActivities
        let shortcutLink = connectionOptions.shortcutItem.flatMap(Self.link(for:))
        guard !urlContexts.isEmpty || !userActivities.isEmpty || shortcutLink != nil else { return }

        // Cold launch from a URL. The bridge's plugins do not exist until the
        // bridge view controller has loaded, so an `.capacitorOpenURL` posted
        // now would have no `appUrlOpen` listener. Hold the launch payload
        // until the view has appeared, as Capacitor 8.5's own scene proxy does.
        pendingLaunchObserver = NotificationCenter.default.addObserver(
            forName: ZNViewController.didAppearNotification, object: nil, queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            if let observer = self.pendingLaunchObserver {
                NotificationCenter.default.removeObserver(observer)
                self.pendingLaunchObserver = nil
            }
            self.scene(scene, openURLContexts: urlContexts)
            if let shortcutLink {
                Self.deliver(shortcutLink)
            }
            for activity in userActivities {
                self.scene(scene, continue: activity)
            }
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            Self.deliver(context.url, options: Self.openURLOptions(context.options))
        }
    }

    /// The app icon's quick action while the app is running; a cold launch
    /// from one arrives in `connectionOptions.shortcutItem` instead.
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        guard let link = Self.link(for: shortcutItem) else {
            completionHandler(false)
            return
        }
        Self.deliver(link)
        completionHandler(true)
    }

    /// Info.plist `UIApplicationShortcutItems` type → the link it runs.
    private static func link(for shortcutItem: UIApplicationShortcutItem) -> URL? {
        switch shortcutItem.type {
        case "md.zennotes.quick-note": return ZenAppRoute.quickNote
        default: return nil
        }
    }

    /// Every zennotes:// link that reaches the app, from a URL open, a quick
    /// action or an intent. It is remembered for the WebView to consume at
    /// boot (WidgetBridgePlugin.consumeLaunchLink) and fed to Capacitor's
    /// proxy, which a running WebView hears as `appUrlOpen`.
    static func deliver(_ url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) {
        WidgetBridgePlugin.stashLaunchLink(url)
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: options)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(
            UIApplication.shared, continue: userActivity, restorationHandler: { _ in }
        )
    }

    /// `UIScene.OpenURLOptions` in the shape `application(_:open:options:)`
    /// used to receive, so the proxy's `appUrlOpen` payload is unchanged.
    private static func openURLOptions(_ options: UIScene.OpenURLOptions) -> [UIApplication.OpenURLOptionsKey: Any] {
        var mapped: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: options.openInPlace]
        if let sourceApplication = options.sourceApplication {
            mapped[.sourceApplication] = sourceApplication
        }
        if let annotation = options.annotation {
            mapped[.annotation] = annotation
        }
        return mapped
    }
}
