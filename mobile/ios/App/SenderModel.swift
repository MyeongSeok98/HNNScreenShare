import Combine
import Foundation

@MainActor
final class SenderModel: ObservableObject {
    @Published var invite = ""
    @Published var name = ""
    @Published private(set) var room: RoomService.RoomInfo?
    @Published private(set) var isPreparing = false
    @Published private(set) var isReady = false
    @Published private(set) var phase: BroadcastStatus.Phase?
    @Published private(set) var message: String?

    private let store = BroadcastSession()
    private var request: BroadcastRequest?

    init() {
        guard let saved = store?.request() else { return }
        request = saved
        invite = saved.room.code
        name = saved.name
        room = saved.room
        refresh()
    }

    func prepare() async {
        guard !isPreparing else { return }
        message = nil
        isPreparing = true
        defer { isPreparing = false }

        do {
            let code = try RoomService.roomCode(from: invite)
            let nickname = try RoomService.nickname(from: name)
            room = try await RoomService.roomInfo(code: code)
            name = nickname
            arm()
        } catch {
            message = (error as? RoomService.Failure)?.errorDescription ?? RoomService.Failure.unavailable.errorDescription
        }
    }

    func arm() {
        guard let room, phase == nil else { return }
        message = nil
        guard let store else {
            message = "iPhone에서 방송 확장 프로그램에 접근할 수 없어요. 앱을 다시 설치해 주세요."
            return
        }
        let newRequest = BroadcastRequest(room: room, name: name)
        do {
            try store.prepare(newRequest)
            request = newRequest
            isReady = true
        } catch {
            message = "방송을 준비하지 못했어요. 다시 시도해 주세요."
        }
    }

    func leave() {
        guard phase == nil else { return }
        if clearRequest() {
            room = nil
            message = nil
        }
    }

    func refresh() {
        guard let request else { return }
        if let status = store?.status(), status.requestID == request.id {
            if status.phase.isActive, status.isCurrent {
                if phase != status.phase { phase = status.phase }
                if isReady { isReady = false }
                return
            }
            if clearRequest() {
                message = status.message ?? (status.phase == .stopped ? "화면 공유를 종료했어요." : "화면 공유가 중단됐어요.")
            }
        } else if !request.canStart, clearRequest() {
            message = "방송 시작 시간이 지났어요. 공유를 다시 준비해 주세요."
        }
    }

    @discardableResult
    private func clearRequest() -> Bool {
        do {
            try store?.clearRequest()
            request = nil
            isReady = false
            phase = nil
            return true
        } catch {
            message = "방송 상태를 정리하지 못했어요. 다시 시도해 주세요."
            return false
        }
    }
}
