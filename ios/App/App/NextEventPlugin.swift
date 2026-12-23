import ActivityKit
import Capacitor
import WidgetKit
import CryptoKit
import Security

class ScholarCalViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NextEventPlugin())
        bridge?.registerPluginInstance(ContractOwnerPlugin())
    }
}

@objc(NextEventPlugin)
class NextEventPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NextEventPlugin"
    let jsName = "NextEvent"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setEvent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "observeTokens", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareNextEvent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endEvent", returnType: CAPPluginReturnPromise),
    ]
    private var observingTokens = false
    private var watchedActivities = Set<String>()

    /// NTF-017: report the ActivityKit push-to-start token (iOS 17.2+) and each
    /// running activity's update token, so the server can start the countdown
    /// banner when a reminder fires and end it at the event's start. Older iOS
    /// resolves supported=false and keeps normal reminder pushes only.
    @objc func observeTokens(_ call: CAPPluginCall) {
        guard #available(iOS 17.2, *) else { call.resolve(["supported": false]); return }
        call.resolve(["supported": true])
        // NTF-021: the stream below only reports a token when it changes, so on
        // most launches it stays silent. Report the token the phone already
        // holds on every call (the app asks at sign-in and on each foreground).
        reportCurrentPushToStartToken()
        Task { @MainActor in
            if self.observingTokens { return }
            self.observingTokens = true
            Task {
                for await data in Activity<NextEventAttributes>.pushToStartTokenUpdates {
                    self.notifyListeners("pushToStartToken", data: ["token": data.hexString], retainUntilConsumed: true)
                }
            }
            for activity in Activity<NextEventAttributes>.activities { self.watch(activity) }
            Task {
                for await activity in Activity<NextEventAttributes>.activityUpdates {
                    await MainActor.run { self.watch(activity) }
                }
            }
        }
    }

    /// NTF-021: the push-to-start token the system currently holds, if any.
    @available(iOS 17.2, *)
    private func reportCurrentPushToStartToken() {
        guard let data = Activity<NextEventAttributes>.pushToStartToken else { return }
        notifyListeners("pushToStartToken", data: ["token": data.hexString], retainUntilConsumed: true)
    }

    @available(iOS 17.2, *)
    @MainActor private func watch(_ activity: Activity<NextEventAttributes>) {
        guard watchedActivities.insert(activity.id).inserted else { return }
        let eventID = activity.attributes.eventID
        Task {
            for await data in activity.pushTokenUpdates {
                self.notifyListeners("activityToken", data: ["token": data.hexString, "eventId": eventID], retainUntilConsumed: true)
            }
        }
    }

    /// IOS-010: store the next event in the App Group for the Control Center
    /// "Next event" control and the "What's next" shortcut, then refresh the
    /// control. An empty call clears it. IOS-020: `upcoming` carries the next
    /// few events, so the control moves on when the first one starts.
    @objc func shareNextEvent(_ call: CAPPluginCall) {
        func shared(_ item: [String: Any]) -> SharedNextEvent? {
            guard let id = item["id"] as? String, let title = item["title"] as? String,
                  let starts = (item["starts"] as? NSNumber)?.doubleValue else { return nil }
            let ends = (item["ends"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
            return SharedNextEvent(id: id, title: title, starts: Date(timeIntervalSince1970: starts / 1000), ends: ends)
        }
        var events = (call.getArray("upcoming") ?? []).compactMap { ($0 as? [String: Any]).flatMap(shared) }
        if events.isEmpty, let id = call.getString("id"), let title = call.getString("title"), let starts = call.getDouble("starts") {
            let ends = call.getDouble("ends").map { Date(timeIntervalSince1970: $0 / 1000) }
            events = [SharedNextEvent(id: id, title: title, starts: Date(timeIntervalSince1970: starts / 1000), ends: ends)]
        }
        SharedNextEvent.save(events)
        if #available(iOS 18.0, *) {
            ControlCenter.shared.reloadControls(ofKind: ScholarCalControlKind.nextEvent)
        }
        call.resolve()
    }

    /// IOS-011: show, update or end the recording Live Activity. A call without
    /// `meetingId` ends every recording activity (also used at launch, so one
    /// left behind by a killed app never keeps counting). Best effort: with
    /// Live Activities off it resolves shown=false and recording is unaffected.
    @objc func setRecording(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { call.resolve(["shown": false]); return }
        Task { @MainActor in
            let activities = Activity<RecordingAttributes>.activities
            guard let id = call.getString("meetingId"), let startedAt = call.getDouble("startedAt") else {
                for activity in activities { await activity.end(nil, dismissalPolicy: .immediate) }
                call.resolve(["shown": false])
                return
            }
            guard ActivityAuthorizationInfo().areActivitiesEnabled else { call.resolve(["shown": false]); return }
            let started = Date(timeIntervalSince1970: startedAt / 1000)
            let state = RecordingAttributes.ContentState(startedAt: started,
                                                         needsAttention: call.getBool("needsAttention") ?? false,
                                                         frozenSeconds: call.getInt("frozenSeconds"),
                                                         paused: call.getBool("paused"))
            let content = ActivityContent(state: state, staleDate: started.addingTimeInterval(RecordingAttributes.maxDuration))
            for old in activities where old.attributes.meetingID != id { await old.end(nil, dismissalPolicy: .immediate) }
            if let existing = activities.first(where: { $0.attributes.meetingID == id }) {
                await existing.update(content)
            } else {
                do { _ = try Activity.request(attributes: RecordingAttributes(meetingID: id), content: content, pushType: nil) }
                catch { call.resolve(["shown": false]); return }
            }
            call.resolve(["shown": true])
        }
    }

    /// NTF-019: end only the countdown with this event id (the Settings sample),
    /// leaving any other countdown, pinned or started by a reminder, in place.
    /// The sample replaced a pinned countdown when it started, so the caller may pass
    /// that pin as `restore`: it is put back only when the sample was really ended
    /// here and no other countdown (e.g. one a reminder started) is running.
    @objc func endEvent(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *), let id = call.getString("id") else { call.resolve(); return }
        Task { @MainActor in
            var ended = false
            for activity in Activity<NextEventAttributes>.activities where activity.attributes.eventID == id {
                await activity.end(nil, dismissalPolicy: .immediate)
                ended = true
            }
            let others = Activity<NextEventAttributes>.activities.contains { $0.attributes.eventID != id && $0.attributes.approvalID == nil }
            if ended, !others, let restore = call.getObject("restore"),
               let restoreID = restore["id"] as? String, let title = restore["title"] as? String,
               let timestamp = (restore["starts"] as? NSNumber)?.doubleValue {
                let date = Date(timeIntervalSince1970: timestamp / 1000)
                if date > Date(), ActivityAuthorizationInfo().areActivitiesEnabled {
                    let restoredEnd = (restore["ends"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
                    let state = NextEventAttributes.ContentState(title: title, starts: date, pinnedAt: Date(),
                                                                 assignment: restore["assignment"] as? Bool,
                                                                 ends: restoredEnd, place: restore["place"] as? String)
                    _ = try? Activity.request(attributes: NextEventAttributes(eventID: restoreID),
                                              content: ActivityContent(state: state, staleDate: date), pushType: .token)
                }
            }
            call.resolve()
        }
    }

    @objc func setEvent(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { call.reject("Live Activities require iOS 16.2 or later."); return }
        Task { @MainActor in
            let activities = Activity<NextEventAttributes>.activities
            guard let id = call.getString("id"), let title = call.getString("title"),
                  let timestamp = call.getDouble("starts") else {
                // DEV-043: a calendar refresh ending its countdown leaves an
                // agent's approval request up; sign-out clears everything.
                let keepApprovals = call.getBool("keepApprovals") ?? false
                for activity in activities where !(keepApprovals && activity.attributes.approvalID != nil) {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
                call.resolve()
                return
            }
            let date = Date(timeIntervalSince1970: timestamp / 1000)
            guard date > Date(), ActivityAuthorizationInfo().areActivitiesEnabled else {
                call.reject("Enable Live Activities in iPhone Settings to pin the countdown.")
                return
            }
            // IOS-015: end time and place for the expanded Dynamic Island, when known.
            let ends = call.getDouble("ends").map { Date(timeIntervalSince1970: $0 / 1000) }
            // A detail-only refresh (title, end, place) keeps the progress already
            // shown: the origin moves only for a new pin or a new start time.
            let running = activities.first(where: { $0.attributes.eventID == id })?.content.state
            let origin = (running?.starts == date ? running?.pinnedAt : nil) ?? Date()
            let state = NextEventAttributes.ContentState(title: title, starts: date, pinnedAt: origin,
                                                         assignment: call.getBool("assignment"),
                                                         ends: ends, place: call.getString("place"))
            let content = ActivityContent(state: state, staleDate: date)
            // DEV-043: one countdown at a time; an approval request is not a countdown.
            for old in activities where old.attributes.eventID != id && old.attributes.approvalID == nil { await old.end(nil, dismissalPolicy: .immediate) }
            if let existing = activities.first(where: { $0.attributes.eventID == id }) {
                await existing.update(content)
            } else {
                // NTF-021: requested with a push token. Build 17 started every
                // countdown with pushType nil and was issued no push-to-start token.
                do { _ = try Activity.request(attributes: NextEventAttributes(eventID: id), content: content, pushType: .token) }
                catch { call.reject(error.localizedDescription); return }
                // NTF-021: some phones issue the push-to-start token only once a
                // first countdown has run, so look again shortly after starting one.
                if #available(iOS 17.2, *) {
                    Task {
                        try? await Task.sleep(nanoseconds: 3_000_000_000)
                        self.reportCurrentPushToStartToken()
                    }
                }
            }
            call.resolve()
        }
    }
}

private extension Data {
    var hexString: String { map { String(format: "%02x", $0) }.joined() }
}

// Ed25519 uses CryptoKit's Curve25519 signing key. Store the seed in the
// unlocked, device-only Keychain. Nothing in the bridge exports it.
@objc(ContractOwnerPlugin)
class ContractOwnerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ContractOwnerPlugin"
    let jsName = "ContractOwner"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "sign", returnType: CAPPluginReturnPromise)]

    private struct Stored: Codable {
        let id: String
        let seed: Data
    }

    private func load(_ user: String) throws -> Stored {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.scholarcal.contract-owner.v1",
            kSecAttrAccount as String: user
        ]
        var read = query
        read[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(read as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data {
            return try JSONDecoder().decode(Stored.self, from: data)
        }
        guard status == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        let stored = Stored(id: UUID().uuidString.lowercased(), seed: Curve25519.Signing.PrivateKey().rawRepresentation)
        var add = query
        add[kSecValueData as String] = try JSONEncoder().encode(stored)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let result = SecItemAdd(add as CFDictionary, nil)
        guard result == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(result)) }
        return stored
    }

    private func encode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    @objc func sign(_ call: CAPPluginCall) {
        guard let user = call.getString("user"), UUID(uuidString: user) != nil,
              let message = call.getString("message") else { call.reject("Invalid owner"); return }
        let lines = message.components(separatedBy: "\n")
        guard lines.count == 6, lines[0] == "SCHOLARCAL-CONTRACT-V1",
              UUID(uuidString: lines[1]) != nil, UUID(uuidString: lines[2]) != nil, UUID(uuidString: lines[3]) != nil,
              user == lines[2] || user == lines[3], (1...11).contains(Int(lines[4]) ?? 0),
              lines[5].range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else {
            call.reject("Invalid contract"); return
        }
        do {
            let stored = try load(user)
            let key = try Curve25519.Signing.PrivateKey(rawRepresentation: stored.seed)
            let pub = encode(key.publicKey.rawRepresentation)
            let registration = ["SCHOLARCAL-OWNER-KEY-V1", user, stored.id, pub].joined(separator: "\n")
            call.resolve([
                "key_id": stored.id, "public_key": pub,
                "registration": try encode(key.signature(for: Data(registration.utf8))),
                "signature": try encode(key.signature(for: Data(message.utf8)))
            ])
        } catch { call.reject("Unlock this iPhone and try signing again.") }
    }
}
