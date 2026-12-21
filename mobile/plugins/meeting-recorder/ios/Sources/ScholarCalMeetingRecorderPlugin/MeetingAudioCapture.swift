import AVFoundation
import Foundation
import UIKit

/// Records the microphone into short AAC files with the app's own audio
/// session (MTG-027).
///
/// A web view cannot do this: WebKit gives up the microphone when the phone
/// locks, which is what cut the user's transcript. An `AVAudioSession` with the
/// `audio` background mode keeps recording through a lock, another app in
/// front, or the screen turning off.
///
/// Every method runs on the main queue. The owner is told about each finished
/// file and about interruptions; it knows nothing about uploads.
final class MeetingAudioCapture: NSObject {
    struct FinishedFile {
        let url: URL
        let startedAtMs: Int
        let endedAtMs: Int
        let completed: Bool
    }

    /// Shorter than this is a stray tail, not speech worth a transcription call.
    static let minimumSegmentSeconds: TimeInterval = 0.5

    var onFile: ((FinishedFile) -> Void)?
    var onInterruption: ((Bool) -> Void)?

    private let directory: URL
    private let segmentSeconds: TimeInterval
    private var recorder: AVAudioRecorder?
    private var currentURL: URL?
    private var currentStartMs = 0
    private var startedAt = Date()
    private var fileCounter = 0
    private var timer: DispatchSourceTimer?
    private var interrupted = false
    /// The last attempt to open a segment failed, so nothing is being captured.
    private var fileFailed = false
    private var observers: [NSObjectProtocol] = []

    init(directory: URL, segmentSeconds: TimeInterval) {
        self.directory = directory
        self.segmentSeconds = segmentSeconds
        super.init()
    }

    deinit {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
    }

    /// Activates the session and starts the first file.
    func start() throws -> Date {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try activateSession()
        startedAt = Date()
        currentStartMs = 0
        try beginFile()
        observeSession()
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + segmentSeconds, repeating: segmentSeconds)
        timer.setEventHandler { [weak self] in self?.rotate() }
        timer.resume()
        self.timer = timer
        return startedAt
    }

    /// Closes the last file (handed over as `completed`) and releases the mic.
    func stop() {
        timer?.cancel()
        timer = nil
        closeFile(completed: true)
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Stops without handing anything over; the file in progress is deleted.
    func cancel() {
        timer?.cancel()
        timer = nil
        recorder?.stop()
        recorder = nil
        if let url = currentURL { try? FileManager.default.removeItem(at: url) }
        currentURL = nil
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: - Files

    private func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .defaultToSpeaker])
        try session.setActive(true)
    }

    private func beginFile() throws {
        fileCounter += 1
        let url = directory.appendingPathComponent("segment-\(fileCounter).m4a")
        try? FileManager.default.removeItem(at: url)
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 32_000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 64_000,
            AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
        ]
        let next = try AVAudioRecorder(url: url, settings: settings)
        guard next.record() else {
            throw NSError(domain: "ScholarCalMeetingRecorder", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "The microphone could not start recording.",
            ])
        }
        recorder = next
        currentURL = url
    }

    /// Hands the current file over and starts the next. The audio session is
    /// never deactivated in between, so this works while the phone is locked.
    private func rotate() {
        // A paused recorder cannot start a new file; the next tick after the
        // interruption ends will.
        guard !interrupted else { return }
        closeFile(completed: false)
        do {
            try beginFile()
            if fileFailed {
                fileFailed = false
                onInterruption?(false)
            }
        } catch {
            // Nothing is recording now (storage full, mic busy). Report the
            // gap and try again on every tick rather than end the meeting.
            NSLog("[ScholarCal] Could not start the next meeting segment: \(error)")
            if !fileFailed {
                fileFailed = true
                onInterruption?(true)
            }
        }
    }

    private func closeFile(completed: Bool) {
        guard let recorder, let url = currentURL else { return }
        let seconds = recorder.currentTime
        recorder.stop()
        self.recorder = nil
        currentURL = nil
        let endedAtMs = max(currentStartMs, Int(Date().timeIntervalSince(startedAt) * 1000))
        if seconds < MeetingAudioCapture.minimumSegmentSeconds {
            try? FileManager.default.removeItem(at: url)
            return
        }
        let file = FinishedFile(url: url, startedAtMs: currentStartMs, endedAtMs: endedAtMs, completed: completed)
        currentStartMs = endedAtMs
        onFile?(file)
    }

    // MARK: - Interruptions

    private func observeSession() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] note in self?.handleInterruption(note) })
        observers.append(center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.recoverAfterReset() })
        // iOS does not always deliver "interruption ended" (a declined call, Siri).
        observers.append(center.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            guard let self, self.interrupted else { return }
            self.resume()
        })
    }

    private func handleInterruption(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        switch type {
        case .began:
            guard !interrupted else { return }
            interrupted = true
            onInterruption?(true)
        case .ended:
            resume()
        @unknown default:
            break
        }
    }

    private func resume() {
        guard interrupted else { return }
        do {
            try AVAudioSession.sharedInstance().setActive(true)
            if let recorder, recorder.record() {
                // Continues the same file.
            } else {
                closeFile(completed: false)
                try beginFile()
            }
            interrupted = false
            onInterruption?(false)
        } catch {
            // Still interrupted (a call in progress); didBecomeActive tries again.
            NSLog("[ScholarCal] Meeting capture could not resume yet: \(error)")
        }
    }

    /// The media server restarted: every audio object is dead. Keep what was
    /// written and start over with a fresh session.
    private func recoverAfterReset() {
        if let url = currentURL {
            let endedAtMs = Int(Date().timeIntervalSince(startedAt) * 1000)
            recorder = nil
            currentURL = nil
            if let size = try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int, size > 0 {
                onFile?(FinishedFile(url: url, startedAtMs: currentStartMs, endedAtMs: endedAtMs, completed: false))
            }
            currentStartMs = endedAtMs
        }
        do {
            try activateSession()
            try beginFile()
            if interrupted {
                interrupted = false
                onInterruption?(false)
            }
        } catch {
            interrupted = true
            onInterruption?(true)
        }
    }
}
