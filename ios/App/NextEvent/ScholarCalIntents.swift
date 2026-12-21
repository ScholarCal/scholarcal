import AppIntents
import Foundation

// IOS-010: shared by the app (App Shortcuts, NextEventPlugin) and the NextEvent
// widget extension (Control Center controls). Compiled into both targets.

enum ScholarCalAppGroup {
    static let id = "group.com.scholarcal.app"
    /// Builds before IOS-020 stored one event here; read only as a fallback.
    static let nextEventKey = "scholarcal.nextEvent"
    /// IOS-020: the next few upcoming events, soonest first.
    static let upcomingKey = "scholarcal.upcomingEvents"
}

enum ScholarCalControlKind {
    static let record = "com.scholarcal.app.control.record"
    static let assistant = "com.scholarcal.app.control.assistant"
    static let nextEvent = "com.scholarcal.app.control.next-event"
}

/// The next event, written by the app whenever the calendar loads and read by
/// the "Next event" control and the "What's next" shortcut. Never fetched here,
/// so the extension needs no network or session.
struct SharedNextEvent: Codable, Sendable, Equatable {
    let id: String
    /// IOS-021: starts with the event's theme emoji (the app adds it).
    let title: String
    let starts: Date
    let ends: Date?

    /// IOS-020: the first shared event that has not started yet. The app shares
    /// several, so once one starts the next takes its place without the app.
    static func load(now: Date = Date()) -> SharedNextEvent? {
        let defaults = UserDefaults(suiteName: ScholarCalAppGroup.id)
        if let data = defaults?.data(forKey: ScholarCalAppGroup.upcomingKey),
           let events = try? JSONDecoder().decode([SharedNextEvent].self, from: data) {
            return events.filter { $0.starts > now }.min { $0.starts < $1.starts }
        }
        guard let data = defaults?.data(forKey: ScholarCalAppGroup.nextEventKey),
              let event = try? JSONDecoder().decode(SharedNextEvent.self, from: data),
              event.starts > now else { return nil }
        return event
    }

    /// Replaces the shared list; an empty list clears it (sign-out, nothing ahead).
    static func save(_ events: [SharedNextEvent]) {
        let defaults = UserDefaults(suiteName: ScholarCalAppGroup.id)
        defaults?.removeObject(forKey: ScholarCalAppGroup.nextEventKey)
        if !events.isEmpty, let data = try? JSONEncoder().encode(events) {
            defaults?.set(data, forKey: ScholarCalAppGroup.upcomingKey)
        } else {
            defaults?.removeObject(forKey: ScholarCalAppGroup.upcomingKey)
        }
    }

    /// IOS-021: the title without its leading theme emoji, for Siri to speak.
    var plainTitle: String {
        guard let first = title.first,
              first.unicodeScalars.contains(where: { $0.properties.isEmojiPresentation || $0.value == 0xFE0F }) else { return title }
        let rest = title.dropFirst().trimmingCharacters(in: .whitespaces)
        return rest.isEmpty ? title : rest
    }

    /// IOS-020: the control's second line. The time alone today; otherwise the
    /// weekday too ("Fri 3:00 PM"), since the control looks a week ahead.
    var whenText: String {
        let time = starts.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDateInToday(starts) { return time }
        return "\(starts.formatted(.dateTime.weekday(.abbreviated))) \(time)"
    }

    /// "Physics lab, today at 3:00 PM" / "Physics lab, Friday at 9:00 AM".
    var spoken: String {
        let calendar = Calendar.current
        let time = starts.formatted(date: .omitted, time: .shortened)
        if calendar.isDateInToday(starts) { return "\(plainTitle), today at \(time)" }
        if calendar.isDateInTomorrow(starts) { return "\(plainTitle), tomorrow at \(time)" }
        return "\(plainTitle), \(starts.formatted(.dateTime.weekday(.wide))) at \(time)"
    }
}

/// The app's own links; mobile/src/lib/deepLinks.ts routes them (IOS-010).
enum ScholarCalLink {
    static let record = URL(string: "scholarcal://record")!
    static let agenda = URL(string: "scholarcal://agenda")!

    static func assistant(text: String?) -> URL {
        var components = URLComponents()
        components.scheme = "scholarcal"
        components.host = "assistant"
        if let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
            components.queryItems = [URLQueryItem(name: "text", value: String(text.prefix(1000)))]
        }
        return components.url ?? URL(string: "scholarcal://assistant")!
    }

    static func event(_ id: String) -> URL {
        let escaped = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return URL(string: "scholarcal://events/\(escaped)") ?? agenda
    }
}

@available(iOS 18.0, *)
struct RecordMeetingIntent: AppIntent {
    static let title: LocalizedStringResource = "Record a meeting"
    static let description = IntentDescription("Opens the ScholarCal recorder. Recording starts only after you confirm in the app.")
    static let openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(ScholarCalLink.record))
    }
}

@available(iOS 18.0, *)
struct ScheduleWithScholarCalIntent: AppIntent {
    static let title: LocalizedStringResource = "Schedule with ScholarCal"
    static let description = IntentDescription("Opens the ScholarCal assistant, optionally with your request already typed.")
    static let openAppWhenRun = true

    @Parameter(title: "Request", description: "What to schedule, e.g. \"Lunch with Sam Friday at 1\"")
    var request: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Schedule \(\.$request) with ScholarCal")
    }

    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(ScholarCalLink.assistant(text: request)))
    }
}

@available(iOS 18.0, *)
struct ShowAgendaIntent: AppIntent {
    static let title: LocalizedStringResource = "Show today's agenda"
    static let description = IntentDescription("Opens today's day view in ScholarCal.")
    static let openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(ScholarCalLink.agenda))
    }
}

@available(iOS 18.0, *)
struct OpenNextEventIntent: AppIntent {
    static let title: LocalizedStringResource = "Open next event"
    static let description = IntentDescription("Opens your next ScholarCal event.")
    static let openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        let url = SharedNextEvent.load().map { ScholarCalLink.event($0.id) } ?? ScholarCalLink.agenda
        return .result(opensIntent: OpenURLIntent(url))
    }
}

/// Answers without opening the app (Siri speaks it; Shortcuts gets the text).
@available(iOS 18.0, *)
struct WhatsNextIntent: AppIntent {
    static let title: LocalizedStringResource = "What's next on my calendar"
    static let description = IntentDescription("Tells you your next ScholarCal event. Open the app once to refresh it.")

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let answer = SharedNextEvent.load()?.spoken ?? "Nothing is scheduled in the next week."
        return .result(value: answer, dialog: "\(answer)")
    }
}
