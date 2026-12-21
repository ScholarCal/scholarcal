import Foundation

/// Uploads finished meeting files to `POST /api/meetings/{id}/audio`, one at
/// a time and in order, from native code (MTG-027).
///
/// It runs while the web view is suspended behind the lock screen, so it
/// carries its own bearer token and its own retry rules, the same ones the web
/// uploader follows (MTG-023): a busy or stale attempt and a server or network
/// failure are retried; a meeting that is no longer recording, an index
/// conflict, a plan limit or a rejected file are not. A file leaves the disk
/// only after the server has accepted it.
///
/// All state lives on `queue`.
final class MeetingSegmentUploader {
    struct Summary {
        let segments: Int
        let uploaded: Int
        let failed: Int
        var dictionary: [String: Any] { ["segments": segments, "uploaded": uploaded, "failed": failed] }
    }

    private struct Segment {
        let index: Int
        let url: URL
        let startedAtMs: Int
        let endedAtMs: Int
        let completed: Bool
    }

    private enum Outcome {
        case accepted
        case retry(after: TimeInterval)
        case unauthorized
        case rejected(String)
    }

    private static let maxAttempts = 6
    private static let retryableConflicts: Set<String> = ["AUDIO_SEGMENT_IN_PROGRESS", "AUDIO_SEGMENT_ATTEMPT_STALE"]

    var onUploaded: ((Int) -> Void)?
    var onTokenExpired: (() -> Void)?

    private let queue = DispatchQueue(label: "com.scholarcal.meeting-upload")
    private let endpoint: URL
    private let directory: URL
    private let session: URLSession
    private var token: String
    private var pending: [Segment] = []
    private var failed: [Segment] = []
    private var attempts: [Int: Int] = [:]
    private var nextIndex = 0
    private var uploaded = 0
    private var inFlight = false
    private var retryScheduled = false
    private var waitingForToken = false
    private var waiters: [UUID: (Summary) -> Void] = [:]

    init(apiOrigin: String, meetingId: String, token: String, directory: URL) throws {
        let id = meetingId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? meetingId
        guard let endpoint = URL(string: "\(apiOrigin)/api/meetings/\(id)/audio") else {
            throw NSError(domain: "ScholarCalMeetingRecorder", code: 2, userInfo: [
                NSLocalizedDescriptionKey: "Invalid API address.",
            ])
        }
        self.endpoint = endpoint
        self.directory = directory
        self.token = token
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 60
        config.timeoutIntervalForResource = 180
        config.waitsForConnectivity = false
        session = URLSession(configuration: config)
    }

    func enqueue(_ file: MeetingAudioCapture.FinishedFile) {
        queue.async {
            let segment = Segment(
                index: self.nextIndex, url: file.url,
                startedAtMs: file.startedAtMs, endedAtMs: file.endedAtMs, completed: file.completed
            )
            self.nextIndex += 1
            self.pending.append(segment)
            self.pump()
        }
    }

    func updateToken(_ value: String) {
        queue.async {
            self.token = value
            guard self.waitingForToken else { return }
            self.waitingForToken = false
            self.pump()
        }
    }

    /// Gives every held segment fresh attempts.
    func requeueFailed() {
        queue.async {
            self.attempts.removeAll()
            self.pending.append(contentsOf: self.failed)
            self.pending.sort { $0.index < $1.index }
            self.failed.removeAll()
            self.pump()
        }
    }

    /// Calls back once nothing more can be sent without help (all sent, or
    /// held for a token or a retry), or after `timeout`, whichever is first.
    func drain(timeout: TimeInterval, completion: @escaping (Summary) -> Void) {
        queue.async {
            let id = UUID()
            self.waiters[id] = completion
            self.queue.asyncAfter(deadline: .now() + timeout) {
                guard let waiter = self.waiters.removeValue(forKey: id) else { return }
                waiter(self.summary())
            }
            self.notifyIfSettled()
        }
    }

    /// Forgets everything and deletes the files.
    func cancelAll() {
        queue.async {
            self.pending.removeAll()
            self.failed.removeAll()
            self.waiters.removeAll()
            try? FileManager.default.removeItem(at: self.directory)
        }
    }

    // MARK: - Queue

    private func summary() -> Summary {
        Summary(segments: nextIndex, uploaded: uploaded, failed: pending.count + failed.count)
    }

    private func notifyIfSettled() {
        let settled = pending.isEmpty || waitingForToken
        guard settled, !inFlight, !waiters.isEmpty else { return }
        let ready = waiters
        waiters.removeAll()
        let result = summary()
        ready.values.forEach { $0(result) }
    }

    private func pump() {
        guard !inFlight, !retryScheduled, !waitingForToken, let segment = pending.first else {
            notifyIfSettled()
            return
        }
        inFlight = true
        send(segment) { outcome in
            self.queue.async { self.handle(outcome, for: segment) }
        }
    }

    private func handle(_ outcome: Outcome, for segment: Segment) {
        inFlight = false
        switch outcome {
        case .accepted:
            pending.removeAll { $0.index == segment.index }
            attempts.removeValue(forKey: segment.index)
            uploaded += 1
            try? FileManager.default.removeItem(at: segment.url)
            onUploaded?(segment.index)
        case .unauthorized:
            waitingForToken = true
            onTokenExpired?()
        case .retry(let delay):
            let count = (attempts[segment.index] ?? 0) + 1
            attempts[segment.index] = count
            if count >= MeetingSegmentUploader.maxAttempts {
                // Held on disk; stop() and retryUploads() give it another round.
                pending.removeAll { $0.index == segment.index }
                failed.append(segment)
            } else {
                retryScheduled = true
                queue.asyncAfter(deadline: .now() + delay) {
                    self.retryScheduled = false
                    self.pump()
                }
                return
            }
        case .rejected(let reason):
            NSLog("[ScholarCal] Meeting segment \(segment.index) was rejected: \(reason)")
            pending.removeAll { $0.index == segment.index }
            failed.append(segment)
        }
        pump()
    }

    private func backoff(for segment: Segment) -> TimeInterval {
        min(30, pow(2, Double(attempts[segment.index] ?? 0)))
    }

    private func send(_ segment: Segment, completion: @escaping (Outcome) -> Void) {
        guard let audio = try? Data(contentsOf: segment.url), !audio.isEmpty else {
            completion(.rejected("the file is missing"))
            return
        }
        let boundary = "ScholarCal-\(UUID().uuidString)"
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        field("segment_index", String(segment.index))
        field("completed", segment.completed ? "true" : "false")
        field("started_at_ms", String(segment.startedAtMs))
        field("ended_at_ms", String(segment.endedAtMs))
        body.append(Data((
            "--\(boundary)\r\nContent-Disposition: form-data; name=\"audio\"; " +
            "filename=\"meeting-recording-\(segment.index).m4a\"\r\nContent-Type: audio/mp4\r\n\r\n"
        ).utf8))
        body.append(audio)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        let fallbackDelay = backoff(for: segment)
        session.uploadTask(with: request, from: body) { data, response, error in
            guard error == nil, let http = response as? HTTPURLResponse else {
                completion(.retry(after: fallbackDelay))
                return
            }
            let payload = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any]
            let code = payload?["code"] as? String ?? ""
            switch http.statusCode {
            case 200..<300:
                completion(.accepted)
            case 401:
                completion(.unauthorized)
            case 409 where MeetingSegmentUploader.retryableConflicts.contains(code):
                let hinted = (payload?["retry_after_seconds"] as? NSNumber)?.doubleValue
                completion(.retry(after: max(1, min(30, hinted ?? fallbackDelay))))
            case 408, 500...599:
                completion(.retry(after: fallbackDelay))
            default:
                completion(.rejected("HTTP \(http.statusCode) \(code)"))
            }
        }.resume()
    }
}
