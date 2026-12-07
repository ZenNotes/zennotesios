import AppIntents
import SwiftUI
import WidgetKit

/// A Control Center (and, on iPhone, Lock Screen and Action button) control
/// that opens ZenNotes on a new Quick Note. Controls arrived in iOS 18; the
/// bundle only offers this one there.
@available(iOS 18.0, *)
struct QuickNoteControl: ControlWidget {
    static let kind = "md.zennotes.controls.quick-note"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: NewQuickNoteIntent()) {
                Label("Quick Note", systemImage: "square.and.pencil")
            }
        }
        .displayName("Quick Note")
        .description("Open ZenNotes on a new quick note.")
    }
}
