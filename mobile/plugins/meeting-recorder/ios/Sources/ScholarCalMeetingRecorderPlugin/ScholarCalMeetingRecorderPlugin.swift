import AVFoundation
import Capacitor
import Foundation
import UIKit

/// Native meeting capture for the iPhone app (MTG-027).
///
/// Recording in the web view stopped whenever the phone locked: WebKit drops
/// the microphone, and its JavaScript is suspended, so nothing was captured or
/// uploaded until the user came back. This plugin records with the app's own
/// audio session (the `audio` background mode keeps it alive) and uploads each
/// segment itself, so a locked phone keeps transcribing.
///
/// The plugin only wires the two parts together and talks to JavaScript:
/// `MeetingAudioCapture` owns the microphone, `MeetingSegmentUploader` owns the
/// network.
@objc(ScholarCalMeetingRecorderPlugin)
public class ScholarCalMeetingRecorderPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScholarCalMeetingRecorderPlugin"
    public let jsName = "ScholarCalMeetingRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "retryUploads", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discard", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateAccessToken", returnType: CAPPluginReturnPromise)
    ]

    /// Long enough for the last segment to transcribe on a slow connection,
    /// short enough to fit inside the time iOS grants a background task.
    private static let stopDrainSeconds: TimeInterval = 45
    private static let retryDrainSeconds: TimeInterval = 60

    private var capture: MeetingAudioCapture?
    private var uploader: MeetingSegmentUploader?
    private var directory: URL?

    @objc func isAvailable(_ call: CAPPluginCall) {
        call.resolve(["available": true])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let meetingId = call.getString("meetingId"), !meetingId.isEmpty,
              let apiOrigin = call.getString("apiOrigin"), !apiOrigin.isEmpty,
              let token = call.getString("accessToken"), !token.isEmpty else {
            call.reject("meetingId, apiOrigin and accessToken are required")
            return
        }
        let seconds = max(5, min(60, call.getDouble("segmentSeconds") ?? 15))

        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            DispatchQueue.main.async {
                guard granted else {
                    call.reject("Microphone access is off. Turn it on in Settings > ScholarCal.", "PERMISSION_DENIED")
                    return
                }
                self.begin(call, meetingId: meetingId, apiOrigin: apiOrigin, token: token, seconds: seconds)
            }
        }
    }

    private func begin(_ call: CAPPluginCall, meetingId: String, apiOrigin: String, token: String, seconds: TimeInterval) {
        // A meeting left over from an earlier start is abandoned, not merged.
        capture?.cancel()
        uploader?.cancelAll()
        capture = nil
        uploader = nil

        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("meeting-capture", isDirectory: true)
            .appendingPathComponent(meetingId, isDirectory: true)
        do {
            let uploader = try MeetingSegmentUploader(
                apiOrigin: apiOrigin, meetingId: meetingId, token: token, directory: directory
            )
            uploader.onUploaded = { [weak self] index in
                self?.emit("segmentUploaded", ["segmentIndex": index])
            }
            uploader.onTokenExpired = { [weak self] in
                self?.emit("tokenExpired", [:])
            }
            let capture = MeetingAudioCapture(directory: directory, segmentSeconds: seconds)
            capture.onFile = { file in uploader.enqueue(file) }
            capture.onInterruption = { [weak self] interrupted in
                self?.emit("interruption", ["interrupted": interrupted])
            }
            let startedAt = try capture.start()
            self.capture = capture
            self.uploader = uploader
            self.directory = directory
            call.resolve(["startedAtMs": Int(startedAt.timeIntervalSince1970 * 1000)])
        } catch {
            call.reject("Could not start recording: \(error.localizedDescription)", "START_FAILED")
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let uploader = self.uploader else {
                call.reject("No recording in progress", "NOT_RECORDING")
                return
            }
            let task = BackgroundTask(name: "ScholarCalMeetingUpload")
            self.capture?.stop()
            self.capture = nil
            uploader.requeueFailed()
            uploader.drain(timeout: ScholarCalMeetingRecorderPlugin.stopDrainSeconds) { summary in
                call.resolve(summary.dictionary)
                task.end()
            }
        }
    }

    @objc func retryUploads(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let uploader = self.uploader else {
                call.reject("No recording in progress", "NOT_RECORDING")
                return
            }
            let task = BackgroundTask(name: "ScholarCalMeetingRetry")
            uploader.requeueFailed()
            uploader.drain(timeout: ScholarCalMeetingRecorderPlugin.retryDrainSeconds) { summary in
                call.resolve(summary.dictionary)
                task.end()
            }
        }
    }

    @objc func discard(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.capture?.cancel()
            self.capture = nil
            self.uploader?.cancelAll()
            self.uploader = nil
            if let directory = self.directory { try? FileManager.default.removeItem(at: directory) }
            self.directory = nil
            call.resolve()
        }
    }

    @objc func updateAccessToken(_ call: CAPPluginCall) {
        guard let token = call.getString("accessToken"), !token.isEmpty else {
            call.reject("accessToken is required")
            return
        }
        uploader?.updateToken(token)
        call.resolve()
    }

    private func emit(_ event: String, _ data: [String: Any]) {
        DispatchQueue.main.async { self.notifyListeners(event, data: data) }
    }
}

/// Asks iOS for time to finish uploads after the user taps Stop and leaves.
private final class BackgroundTask {
    private var id: UIBackgroundTaskIdentifier = .invalid

    init(name: String) {
        id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in self?.end() }
    }

    func end() {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { self.end() }
            return
        }
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
