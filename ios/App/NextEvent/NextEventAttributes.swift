import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct NextEventAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var starts: Date
        var pinnedAt: Date?
        var assignment: Bool?
        /// IOS-015: optional detail for the expanded Dynamic Island. Absent in
        /// activities a reminder push started, which then show the start time only.
        var ends: Date? = nil
        var place: String? = nil
        /// DEV-043: set on an approval request's activity: the machine that asks.
        var from: String? = nil
        var countdownStart: Date { min(pinnedAt ?? starts.addingTimeInterval(-3600), starts) }
    }
    let eventID: String
    /// DEV-043: approval activities are started by the server as `approval-<id>`.
    var approvalID: String? { eventID.hasPrefix("approval-") ? String(eventID.dropFirst("approval-".count)) : nil }
}
