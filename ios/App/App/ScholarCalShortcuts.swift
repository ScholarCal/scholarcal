import AppIntents

// IOS-010: the same actions in Shortcuts, Spotlight, Siri and the Action button.
@available(iOS 18.0, *)
struct ScholarCalShortcuts: AppShortcutsProvider {
    @AppShortcutsBuilder
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: RecordMeetingIntent(),
            phrases: ["Record a meeting with \(.applicationName)", "Start a \(.applicationName) recording"],
            shortTitle: "Record a meeting",
            systemImageName: "record.circle"
        )
        AppShortcut(
            intent: ScheduleWithScholarCalIntent(),
            phrases: ["Schedule with \(.applicationName)", "Ask \(.applicationName)"],
            shortTitle: "Schedule",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: WhatsNextIntent(),
            phrases: ["What's next on my \(.applicationName) calendar", "What's next in \(.applicationName)"],
            shortTitle: "What's next",
            systemImageName: "calendar"
        )
        AppShortcut(
            intent: ShowAgendaIntent(),
            phrases: ["Show today's agenda in \(.applicationName)", "Show my \(.applicationName) agenda"],
            shortTitle: "Today's agenda",
            systemImageName: "list.bullet.rectangle"
        )
    }
}
