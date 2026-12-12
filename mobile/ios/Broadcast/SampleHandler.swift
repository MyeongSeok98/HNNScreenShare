import LiveKit
import ReplayKit

final class SampleHandler: RPBroadcastSampleHandler, RoomDelegate, @unchecked Sendable {
    // ReplayKit callbacks are serial. This queue also serializes them with network events.
    private let queue = DispatchQueue(label: "org.duckdns.hnnshare.broadcast")
    private let frames = ScreenFrames()
    private var store: BroadcastSession?
    private var request: BroadcastRequest?
    private var room: Room?
    private var connection: Task<Void, Never>?
    private var heartbeat: DispatchSourceTimer?
    private var phase: BroadcastStatus.Phase = .connecting

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        queue.sync {
            guard let store = BroadcastSession(), let request = store.request(), request.canStart,
                  store.status()?.requestID != request.id else {
                endSystemBroadcast("HNNShare에서 방과 닉네임을 먼저 확인해 주세요.")
                return
            }
            self.store = store
            self.request = request
            phase = .connecting
            guard reportStatus() else { return }

            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now() + 1, repeating: 1)
            timer.setEventHandler { [weak self] in self?.checkSession() }
            heartbeat = timer
            timer.resume()

            connection = Task { [weak self] in
                guard let self else { return }
                await self.connect(request)
            }
        }
    }

    override func broadcastFinished() {
        queue.sync { finish(.stopped) }
    }

    override func broadcastPaused() {
        queue.sync { frames.isPaused = true }
    }

    override func broadcastResumed() {
        queue.sync { frames.isPaused = false }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video else { return }
        queue.sync {
            guard request != nil else { return }
            frames.process(sampleBuffer)
        }
    }

    private func connect(_ request: BroadcastRequest) async {
        do {
            let admission = try await RoomService.join(code: request.room.code, name: request.name)
            try Task.checkCancellation()

            LiveKitSDK.disableLogging()
            AudioManager.shared.audioSession.isAutomaticConfigurationEnabled = false
            try AudioManager.shared.setEngineAvailability(.none)
            let room = Room(delegate: self, connectOptions: ConnectOptions(autoSubscribe: false, reconnectAttempts: 5))
            guard queue.sync(execute: {
                guard self.request?.id == request.id else { return false }
                self.room = room
                return true
            }) else { return }

            try await room.connect(url: admission.url, token: admission.token)
            try Task.checkCancellation()
            let track = await LocalVideoTrack.createBufferTrack(source: .screenShareVideo)
            guard let capturer = track.capturer as? BufferCapturer else { throw RoomService.Failure.unavailable }
            guard queue.sync(execute: {
                guard self.request?.id == request.id else { return false }
                frames.setCapturer(capturer)
                return true
            }) else { return }

            let options = VideoPublishOptions(
                screenShareEncoding: VideoEncoding(maxBitrate: 1_300_000, maxFps: 15),
                simulcast: false
            )
            try await room.localParticipant.publish(videoTrack: track, options: options)
            queue.sync {
                guard self.request?.id == request.id else { return }
                phase = .sharing
                reportStatus()
            }
        } catch {
            guard !Task.isCancelled else { return }
            let message = (error as? RoomService.Failure)?.errorDescription ?? "방에 연결하거나 화면을 공유할 수 없어요. 다시 시도해 주세요."
            queue.sync {
                guard self.request?.id == request.id else { return }
                finish(.failed, message: message, stopSystem: true)
            }
        }
    }

    func room(_ room: Room, didStartReconnectWithMode reconnectMode: ReconnectMode) {
        queue.async {
            guard self.room === room, self.phase == .sharing else { return }
            self.phase = .reconnecting
            self.reportStatus()
        }
    }

    func room(_ room: Room, didCompleteReconnectWithMode reconnectMode: ReconnectMode) {
        queue.async {
            guard self.room === room, self.phase == .reconnecting else { return }
            self.phase = .sharing
            self.reportStatus()
        }
    }

    func room(_ room: Room, didDisconnectWithError error: LiveKitError?) {
        queue.async {
            guard self.room === room else { return }
            self.finish(.failed, message: "방 연결이 끊겨 화면 공유를 종료했어요.", stopSystem: true)
        }
    }

    private func checkSession() {
        guard let request, let store else { return }
        guard store.request()?.id == request.id else {
            finish(.stopped, message: "화면 공유를 종료했어요.", stopSystem: true)
            return
        }
        if reportStatus() { frames.repeatIfIdle() }
    }

    @discardableResult
    private func reportStatus() -> Bool {
        guard let request, let store else { return false }
        do {
            try store.update(phase, requestID: request.id)
            return true
        } catch {
            finish(.failed, message: "방송 상태를 저장할 수 없어요.", stopSystem: true)
            return false
        }
    }

    private func finish(_ phase: BroadcastStatus.Phase, message: String? = nil, stopSystem: Bool = false) {
        guard let request else { return }
        try? store?.update(phase, requestID: request.id, message: message)
        self.request = nil
        heartbeat?.cancel()
        heartbeat = nil
        frames.reset()

        let connection = self.connection
        let room = self.room
        self.connection = nil
        self.room = nil
        connection?.cancel()
        Task {
            await connection?.value
            await room?.disconnect()
        }
        if stopSystem { endSystemBroadcast(message ?? "화면 공유를 종료했어요.") }
    }

    private func endSystemBroadcast(_ message: String) {
        DispatchQueue.main.async { [weak self] in
            self?.finishBroadcastWithError(NSError(domain: "org.duckdns.hnnshare.broadcast", code: 1,
                                                   userInfo: [NSLocalizedDescriptionKey: message]))
        }
    }
}
