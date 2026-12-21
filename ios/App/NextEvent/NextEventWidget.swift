import ActivityKit
import SwiftUI
import WidgetKit

// Registered by ScholarCalWidgets (ScholarCalControls.swift), which also
// carries the iOS 18 Control Center controls (IOS-010).
struct NextEventWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NextEventAttributes.self) { context in
            Group {
                // DEV-043: an agent's approval request, with its two answers in view.
                if let approvalID = context.attributes.approvalID {
                    ApprovalActivityCard(approvalID: approvalID, action: context.state.title,
                                         from: context.state.from, expired: context.isStale)
                } else {
                    EventCountdownCard(title: context.state.title, starts: context.state.starts,
                                       began: context.state.countdownStart, elapsed: context.isStale, assignment: context.state.assignment == true,
                                       ends: context.state.ends, place: context.state.place)
                }
            }
                .activityBackgroundTint(ReminderPalette.surface)
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            if let approvalID = context.attributes.approvalID {
                return approvalIsland(approvalID: approvalID, state: context.state, expired: context.isStale)
            }
            let state = context.state
            let interval = state.countdownStart...state.starts
            let look = IslandLook(state: state)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        if context.isStale { Text(look.icon) }
                        else { IslandRing(interval: interval, icon: look.icon, tint: look.tint, size: 24) }
                        Text(context.isStale ? "Scheduled" : "Up next")
                            .font(.subheadline.bold()).foregroundStyle(ReminderPalette.secondary)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if context.isStale { Text(state.starts, style: .time) }
                    else {
                        Text(timerInterval: interval, countsDown: true)
                            .font(.title3.bold()).monospacedDigit().multilineTextAlignment(.trailing)
                            .foregroundStyle(look.timerColor)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(look.title).font(.headline).lineLimit(2)
                        // IOS-015: when and where, under the title.
                        HStack(spacing: 6) {
                            Circle().fill(ReminderPalette.violet).frame(width: 6, height: 6)
                            Text(look.detail).font(.caption).foregroundStyle(ReminderPalette.secondary).lineLimit(1)
                        }
                        if !context.isStale { IslandProgress(interval: interval, minimal: false) }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                // IOS-015: a ring that fills as the event approaches, around its icon.
                if context.isStale { Text(look.icon).accessibilityLabel("ScholarCal") }
                else { IslandRing(interval: interval, icon: look.icon, tint: look.tint, size: 22) }
            } compactTrailing: {
                if context.isStale { Image(systemName: "calendar").accessibilityLabel("Scheduled start") }
                else {
                    Text(timerInterval: interval, countsDown: true)
                        .monospacedDigit().font(.caption.bold()).frame(width: 58)
                        .minimumScaleFactor(0.75).foregroundStyle(look.timerColor)
                }
            } minimal: {
                if context.isStale { Image(systemName: "calendar") }
                else { IslandProgress(interval: interval, minimal: true) }
            }.keylineTint(look.tint)
        }
    }
}

/// IOS-015: what the island shows for one countdown. Pure, so the layout above
/// stays declarative.
private struct IslandLook {
    static let amber = Color(red: 1, green: 0.72, blue: 0.30)
    /// The last minutes before the start are drawn in amber. The system only
    /// redraws when the activity starts or updates, so this applies to
    /// countdowns that start or update inside the window.
    static let urgentWindow: TimeInterval = 5 * 60

    let icon: String
    let title: String
    let detail: String
    let tint: Color
    let timerColor: Color

    init(state: NextEventAttributes.ContentState, now: Date = Date()) {
        // A title that starts with an emoji lends it to the ring; otherwise the robot.
        if let first = state.title.first, first.unicodeScalars.contains(where: { $0.properties.isEmojiPresentation || $0.value == 0xFE0F }) {
            icon = String(first)
            let rest = state.title.dropFirst().trimmingCharacters(in: .whitespaces)
            title = rest.isEmpty ? state.title : rest
        } else {
            icon = "🤖"
            title = state.title
        }
        var parts: [String]
        // A range only when both ends fall on the same day; otherwise the start time alone.
        if let ends = state.ends, ends > state.starts, Calendar.current.isDate(ends, inSameDayAs: state.starts) {
            parts = [state.starts.formatted(date: .omitted, time: .shortened) + " – " + ends.formatted(date: .omitted, time: .shortened)]
        } else {
            parts = [(state.assignment == true ? "Due " : "Starts ") + state.starts.formatted(date: .omitted, time: .shortened)]
        }
        if let place = state.place?.trimmingCharacters(in: .whitespacesAndNewlines), !place.isEmpty { parts.append(place) }
        detail = parts.joined(separator: " · ")
        let urgent = state.starts.timeIntervalSince(now) <= IslandLook.urgentWindow
        tint = urgent ? IslandLook.amber : ReminderPalette.blue
        timerColor = urgent ? IslandLook.amber : ReminderPalette.secondary
    }
}

private struct IslandRing: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let interval: ClosedRange<Date>
    let icon: String
    let tint: Color
    let size: CGFloat

    var body: some View {
        ZStack {
            if !reduceMotion {
                ProgressView(timerInterval: interval, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                    .progressViewStyle(.circular).tint(tint)
            }
            Text(icon).font(.system(size: size * 0.5))
        }
        .frame(width: size, height: size)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("ScholarCal, time until event")
    }
}

private struct IslandProgress: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let interval: ClosedRange<Date>
    let minimal: Bool

    var body: some View {
        if minimal {
            if reduceMotion { Image(systemName: "calendar").accessibilityLabel("Upcoming event") }
            else {
                ProgressView(timerInterval: interval, countsDown: false)
                    .progressViewStyle(.circular).labelsHidden().tint(ReminderPalette.blue)
                    .accessibilityLabel("Time until event")
            }
        } else if !reduceMotion {
            ProgressView(timerInterval: interval, countsDown: false)
                .labelsHidden().tint(ReminderPalette.blue).accessibilityHidden(true)
        }
    }
}

// MARK: - DEV-043 approval requests

/// Where an approval activity's buttons go. They only OPEN the request in the
/// app (with Approve and Decline in view); the answer is sent from the app with
/// the owner's own sign-in (DEV-034). A link cannot answer by itself: any web
/// page can open a scholarcal:// URL, so a link that approved would let one.
func approvalLink(_ approvalID: String, _ choice: String) -> URL {
    URL(string: "scholarcal://approvals/\(approvalID)?choice=\(choice)") ?? URL(string: "scholarcal://approvals")!
}

private struct ApprovalButton: View {
    let title: String
    let url: URL
    let primary: Bool
    var body: some View {
        Link(destination: url) {
            Text(title).font(.subheadline.bold()).frame(maxWidth: .infinity).padding(.vertical, 9)
                .background(primary ? ReminderPalette.blue : Color.white.opacity(0.14), in: Capsule())
                .foregroundStyle(.white)
        }
    }
}

struct ApprovalActivityCard: View {
    let approvalID: String
    let action: String
    let from: String?
    let expired: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(expired ? "No longer waiting" : "\(from ?? "Your agent") asks to go ahead")
                .font(.caption.bold()).foregroundStyle(ReminderPalette.secondary)
            Text(action).font(.headline).foregroundStyle(.white).lineLimit(3)
            if !expired {
                HStack(spacing: 10) {
                    ApprovalButton(title: "Decline", url: approvalLink(approvalID, "decline"), primary: false)
                    ApprovalButton(title: "Approve", url: approvalLink(approvalID, "approve"), primary: true)
                }
            }
        }
        .padding(14)
        .widgetURL(approvalLink(approvalID, "open"))
    }
}

@available(iOS 16.2, *)
func approvalIsland(approvalID: String, state: NextEventAttributes.ContentState, expired: Bool) -> DynamicIsland {
    DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
            Text("✋").font(.title3)
        }
        DynamicIslandExpandedRegion(.trailing) {
            Text(expired ? "Expired" : "Waiting").font(.caption.bold()).foregroundStyle(ReminderPalette.secondary)
        }
        DynamicIslandExpandedRegion(.bottom) {
            VStack(alignment: .leading, spacing: 6) {
                Text("\(state.from ?? "Your agent") asks to go ahead").font(.caption).foregroundStyle(ReminderPalette.secondary)
                Text(state.title).font(.headline).lineLimit(2)
                if !expired {
                    HStack(spacing: 10) {
                        ApprovalButton(title: "Decline", url: approvalLink(approvalID, "decline"), primary: false)
                        ApprovalButton(title: "Approve", url: approvalLink(approvalID, "approve"), primary: true)
                    }
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    } compactLeading: {
        Text("✋").accessibilityLabel("ScholarCal approval")
    } compactTrailing: {
        Text(expired ? "Expired" : "Approve?").font(.caption.bold())
    } minimal: {
        Text("✋")
    }
    .widgetURL(approvalLink(approvalID, "open"))
    .keylineTint(ReminderPalette.blue)
}
