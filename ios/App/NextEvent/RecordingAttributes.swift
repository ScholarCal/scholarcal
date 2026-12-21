import ActivityKit
import Foundation

// IOS-011: the meeting-recording Live Activity. Compiled into the app (which
// starts and ends it from NextEventPlugin.setRecording) and the NextEvent
// widget extension (which draws it). Started locally only; it has no push
// token, and it carries no title or transcript text, only the timer.
@available(iOS 16.2, *)
struct RecordingAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// When capture began; the island counts up from here.
        var startedAt: Date
        /// Capture has ended but the upload has not finished. The timer is
        /// frozen at `frozenSeconds` and the island asks the user to open the app.
        var needsAttention: Bool
        var frozenSeconds: Int?
        /// iOS holds the microphone (app backgrounded, phone locked, or a call):
        /// nothing is being captured, so the timer is frozen at `frozenSeconds`.
        var paused: Bool?

        /// Upper bound for the count-up timer text.
        var timerRange: ClosedRange<Date> { startedAt...startedAt.addingTimeInterval(RecordingAttributes.maxDuration) }
    }
    let meetingID: String

    /// After this long without an update the activity is shown as stale.
    static let maxDuration: TimeInterval = 8 * 3600
    /// Tapping the activity opens the Meetings tab, where Stop lives.
    static let openURL = URL(string: "scholarcal://recording")!
}
