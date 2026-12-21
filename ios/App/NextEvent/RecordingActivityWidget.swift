import ActivityKit
import SwiftUI
import WidgetKit

// IOS-011: Lock Screen banner and Dynamic Island shown while ScholarCal is
// recording a meeting, so an active microphone is never out of sight. Tapping
// it opens the Meetings tab; stopping always happens in the app.
struct RecordingActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RecordingAttributes.self) { context in
            RecordingBanner(state: context.state, stale: context.isStale)
                .activityBackgroundTint(ReminderPalette.surface)
                .activitySystemActionForegroundColor(.white)
                .widgetURL(RecordingAttributes.openURL)
        } dynamicIsland: { context in
            let state = context.state
            let phase = RecordingPhase(state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label(phase.title, systemImage: phase == .recording ? "waveform" : phase.symbol)
                        .font(.subheadline.bold()).foregroundStyle(phase.tint)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    RecordingTimer(state: state, stale: context.isStale)
                        .font(.title3.bold()).multilineTextAlignment(.trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(phase.detail)
                        .font(.footnote).foregroundStyle(ReminderPalette.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                RecordingDot(phase: phase)
            } compactTrailing: {
                RecordingTimer(state: state, stale: context.isStale)
                    .font(.caption.bold()).frame(width: 52).minimumScaleFactor(0.75)
                    .foregroundStyle(phase.tint)
            } minimal: {
                RecordingDot(phase: phase)
            }
            .keylineTint(phase.tint)
            .widgetURL(RecordingAttributes.openURL)
        }
    }
}

/// What the activity is telling the user, most urgent first.
enum RecordingPhase {
    case recording, paused, attention

    init(_ state: RecordingAttributes.ContentState, stale: Bool) {
        if state.needsAttention || stale { self = .attention }
        else if state.paused == true { self = .paused }
        else { self = .recording }
    }

    var title: String {
        switch self {
        case .recording: return "Recording"
        case .paused: return "Paused"
        case .attention: return "Not saved yet"
        }
    }
    var detail: String {
        switch self {
        case .recording: return "ScholarCal is recording this meeting. Open the app to stop."
        case .paused: return "Recording pauses while ScholarCal is in the background. Open the app to continue."
        case .attention: return "Open ScholarCal to finish saving this recording."
        }
    }
    var symbol: String {
        switch self {
        case .recording: return "record.circle.fill"
        case .paused: return "pause.circle.fill"
        case .attention: return "exclamationmark.triangle.fill"
        }
    }
    var tint: Color { self == .recording ? RecordingPalette.red : RecordingPalette.amber }
}

enum RecordingPalette {
    static let red = Color(red: 1, green: 0.36, blue: 0.36)
    static let amber = Color(red: 1, green: 0.74, blue: 0.3)
}

private struct RecordingDot: View {
    let phase: RecordingPhase
    var body: some View {
        Image(systemName: phase.symbol)
            .foregroundStyle(phase.tint)
            .accessibilityLabel("ScholarCal recording: \(phase.title)")
    }
}

/// Counts up while recording; shows the frozen length while paused or unsaved.
private struct RecordingTimer: View {
    let state: RecordingAttributes.ContentState
    let stale: Bool

    var body: some View {
        if state.needsAttention || state.paused == true, let seconds = state.frozenSeconds {
            Text(Self.clock(seconds)).monospacedDigit()
        } else if stale {
            Text(state.startedAt, style: .time)
        } else {
            Text(timerInterval: state.timerRange, countsDown: false).monospacedDigit()
        }
    }

    static func clock(_ total: Int) -> String {
        let seconds = max(0, total)
        let hours = seconds / 3600, minutes = (seconds % 3600) / 60, rest = seconds % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }
}

private struct RecordingBanner: View {
    let state: RecordingAttributes.ContentState
    let stale: Bool

    var body: some View {
        let phase = RecordingPhase(state, stale: stale)
        HStack(spacing: 12) {
            RecordingDot(phase: phase).font(.title2)
            VStack(alignment: .leading, spacing: 2) {
                Text(phase == .recording ? "Recording meeting" : phase == .paused ? "Recording paused" : "Recording not saved yet")
                    .font(.headline).foregroundStyle(.white)
                Text(phase.detail)
                    .font(.footnote).foregroundStyle(ReminderPalette.secondary).lineLimit(2)
            }
            Spacer(minLength: 8)
            RecordingTimer(state: state, stale: stale)
                .font(.title2.bold()).foregroundStyle(.white)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
    }
}
