import Foundation

struct BroadcastRequest: Codable, Equatable, Sendable {
    let id: UUID
    let room: RoomService.RoomInfo
    let name: String
    let createdAt: Date

    init(room: RoomService.RoomInfo, name: String, createdAt: Date = Date()) {
        id = UUID()
        self.room = room
        self.name = name
        self.createdAt = createdAt
    }

    var canStart: Bool { (0..<180).contains(Date().timeIntervalSince(createdAt)) }
}

struct BroadcastStatus: Codable, Sendable {
    enum Phase: String, Codable, Sendable {
        case connecting, sharing, reconnecting, stopped, failed

        var isActive: Bool { self == .connecting || self == .sharing || self == .reconnecting }
    }

    let requestID: UUID
    let phase: Phase
    let updatedAt: Date
    let message: String?

    var isCurrent: Bool { (0..<10).contains(Date().timeIntervalSince(updatedAt)) }
}

struct BroadcastSession {
    static let groupID = "group.org.duckdns.hnnshare.ios"
    static let extensionID = "org.duckdns.hnnshare.ios.broadcast"

    private let requestURL: URL
    private let statusURL: URL

    init?() {
        guard let directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.groupID) else {
            return nil
        }
        requestURL = directory.appendingPathComponent("broadcast-request.json")
        statusURL = directory.appendingPathComponent("broadcast-status.json")
    }

    func request() -> BroadcastRequest? { read(from: requestURL) }
    func status() -> BroadcastStatus? { read(from: statusURL) }

    func prepare(_ request: BroadcastRequest) throws { try write(request, to: requestURL) }

    func clearRequest() throws {
        do {
            try FileManager.default.removeItem(at: requestURL)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            return
        }
    }

    func update(_ phase: BroadcastStatus.Phase, requestID: UUID, message: String? = nil) throws {
        try write(BroadcastStatus(requestID: requestID, phase: phase, updatedAt: Date(), message: message), to: statusURL)
    }

    private func read<T: Decodable>(from url: URL) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    private func write<T: Encodable>(_ value: T, to url: URL) throws {
        try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
