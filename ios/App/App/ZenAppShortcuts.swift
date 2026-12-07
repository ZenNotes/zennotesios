import AppIntents

/// The actions ZenNotes offers the system with no setup: they show in the
/// Shortcuts app's ZenNotes section, Spotlight and Siri, and can be put on
/// the Home Screen or the Action button from there. App target only, since
/// an app has one provider (the intent itself is in ZenWidgets, shared).
/// iOS 16 still lists the action in Shortcuts; the short title and symbol
/// these entries need came in iOS 17.
@available(iOS 17.0, *)
struct ZenAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: NewQuickNoteIntent(),
            phrases: [
                "New quick note in \(.applicationName)",
                "Quick note in \(.applicationName)",
                "Start a \(.applicationName) quick note"
            ],
            shortTitle: "Quick Note",
            systemImageName: "square.and.pencil"
        )
    }
}
