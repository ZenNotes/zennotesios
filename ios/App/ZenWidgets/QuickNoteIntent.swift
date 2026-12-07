import AppIntents
import Foundation

/// The app-opening links the system surfaces outside a widget hand to the
/// app: the Shortcuts action, the Control Center control and the app icon's
/// quick action all end as a `zennotes://` link, the same vocabulary the
/// widgets use (src/ui-mobile/widget-links.ts), so the shell runs one path.
enum ZenAppRoute {
    static let quickNote = URL(string: "zennotes://quick")!

    /// Set by the app at launch (AppDelegate) to SceneDelegate.deliver. The
    /// widget extension compiles this file too, for the control, and leaves
    /// it nil: an intent with `openAppWhenRun` is performed in the app.
    @MainActor static var open: ((URL) -> Void)?
}

/// "New Quick Note" (zennotesios#113): opens ZenNotes on a fresh Quick Note,
/// as the ⊕ sheet's "Quick note" does. One intent behind every entry point:
/// the Shortcuts app (and so a Home Screen shortcut, Siri, Spotlight and the
/// Action button) through ZenAppShortcuts, and Control Center through
/// QuickNoteControl, which is why the app and the extension both compile it.
@available(iOS 16.0, *)
struct NewQuickNoteIntent: AppIntent {
    static var title: LocalizedStringResource = "New Quick Note"
    static var description = IntentDescription("Opens ZenNotes on a new quick note.")
    static var openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        ZenAppRoute.open?(ZenAppRoute.quickNote)
        return .result()
    }
}
