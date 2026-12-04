import Capacitor
import UIKit

/// Keeps the screen from auto-locking while a long Cloud sync runs
/// (src/bridge/keep-awake.ts). The sync engine runs in the WKWebView, and a
/// screen that locks sends the app to the background, where it gets only the
/// short grace period BackgroundSyncPlugin asks for before iOS suspends it and
/// the sync stops part way. `isIdleTimerDisabled` only stops the auto-lock
/// while this app is on screen: it needs no permission, the side button still
/// locks the phone, and iOS ignores it once the app is in the background.
@objc(KeepAwakePlugin)
public class KeepAwakePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KeepAwakePlugin"
    public let jsName = "KeepAwake"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "hold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise)
    ]

    @objc func hold(_ call: CAPPluginCall) {
        setIdleTimerDisabled(true, call)
    }

    @objc func release(_ call: CAPPluginCall) {
        setIdleTimerDisabled(false, call)
    }

    private func setIdleTimerDisabled(_ disabled: Bool, _ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = disabled
            call.resolve()
        }
    }
}
