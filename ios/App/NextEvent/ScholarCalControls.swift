import AppIntents
import SwiftUI
import WidgetKit

// IOS-010: Control Center controls (iOS 18+). Add them from Control Center's
// "+" → ScholarCal. Each one only opens the app; nothing records or writes
// from here.

@main
struct ScholarCalWidgets: WidgetBundle {
    var body: some Widget {
        NextEventWidget()
        RecordingActivityWidget()
        if #available(iOS 18.0, *) {
            RecordControl()
            AssistantControl()
            NextEventControl()
        }
    }
}

@available(iOS 18.0, *)
struct RecordControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: ScholarCalControlKind.record) {
            ControlWidgetButton(action: RecordMeetingIntent()) {
                Label("Record", systemImage: "record.circle")
            }
        }
        .displayName("Record a meeting")
        .description("Opens the ScholarCal recorder. You confirm before it starts.")
    }
}

@available(iOS 18.0, *)
struct AssistantControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: ScholarCalControlKind.assistant) {
            ControlWidgetButton(action: ScheduleWithScholarCalIntent()) {
                Label("Ask ScholarCal", systemImage: "sparkles")
            }
        }
        .displayName("Ask / Schedule")
        .description("Opens the ScholarCal assistant, ready to type.")
    }
}

@available(iOS 18.0, *)
struct NextEventControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: ScholarCalControlKind.nextEvent, provider: Provider()) { next in
            ControlWidgetButton(action: OpenNextEventIntent()) {
                if let next {
                    Label {
                        Text(next.title)
                        // IOS-020: the weekday too when the event is not today.
                        Text(next.whenText)
                    } icon: {
                        Image(systemName: "calendar")
                    }
                } else {
                    Label("Nothing scheduled", systemImage: "calendar")
                }
            }
        }
        .displayName("Next event")
        .description("Your next ScholarCal event. Tap to open it.")
    }

    struct Provider: ControlValueProvider {
        var previewValue: SharedNextEvent? {
            SharedNextEvent(id: "preview", title: "Team sync", starts: Date().addingTimeInterval(3600), ends: nil)
        }

        func currentValue() async throws -> SharedNextEvent? {
            SharedNextEvent.load()
        }
    }
}
