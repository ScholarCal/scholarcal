import SwiftUI

enum ReminderPalette {
    static let surface = Color(red: 0.051, green: 0.075, blue: 0.141)
    static let blue = Color(red: 0.31, green: 0.55, blue: 1)
    static let violet = Color(red: 0.55, green: 0.36, blue: 0.96)
    static let secondary = Color(red: 0.78, green: 0.82, blue: 0.89)
}

struct EventCountdownCard: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let title: String
    let starts: Date
    let began: Date
    let elapsed: Bool
    var assignment = false
    /// IOS-015: the time range and place, shown when the countdown knows them.
    var ends: Date? = nil
    var place: String? = nil

    private var timeLabel: Text {
        // A range only when it reads unambiguously: today, ending the same day.
        if let ends, ends > starts, Calendar.current.isDateInToday(starts), Calendar.current.isDate(ends, inSameDayAs: starts) {
            return Text(starts.formatted(date: .omitted, time: .shortened) + " – " + ends.formatted(date: .omitted, time: .shortened))
        }
        return Text(starts, format: .dateTime.month(.abbreviated).day().hour().minute())
    }

    private var placeLabel: String? {
        guard let trimmed = place?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text("🤖").accessibilityHidden(true)
                Text(assignment ? (elapsed ? "Due date" : "Due in") : (elapsed ? "Scheduled start" : "Starts in")).font(.subheadline.weight(.semibold))
                Spacer(minLength: 4)
                timeLabel.font(.caption).multilineTextAlignment(.trailing)
            }
            .foregroundStyle(ReminderPalette.secondary)
            if !elapsed {
                Text(timerInterval: min(began, starts)...starts, countsDown: true)
                    .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                    .monospacedDigit()
            }
            Text(title).font(.headline).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            if let placeLabel {
                HStack(spacing: 6) {
                    Circle().fill(ReminderPalette.violet).frame(width: 6, height: 6)
                    Text(placeLabel).font(.caption).foregroundStyle(ReminderPalette.secondary).lineLimit(1)
                }
            }
            if !elapsed && began < starts && !reduceMotion {
                ProgressView(timerInterval: began...starts, countsDown: false)
                    .labelsHidden().tint(ReminderPalette.blue).accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(.white)
        .background(LinearGradient(colors: [ReminderPalette.surface, Color(red: 0.12, green: 0.11, blue: 0.23)],
                                   startPoint: .leading, endPoint: .bottomTrailing))
    }
}
