import Foundation

enum RoomService {
    static let host = "hnnshare.duckdns.org"
    static let origin = "https://\(host)"

    struct RoomInfo: Codable, Equatable, Sendable {
        let code: String
        let title: String
    }

    struct Admission: Decodable, Sendable {
        let url: String
        let token: String
        let room: RoomInfo
    }

    enum Failure: LocalizedError {
        case invalidInvite, invalidName, noRoom, unavailable, invalidResponse

        var errorDescription: String? {
            switch self {
            case .invalidInvite: "HNNShare 초대 링크 또는 32자리 방 코드를 확인해 주세요."
            case .invalidName: "닉네임을 1~24자로 입력해 주세요."
            case .noRoom: "방이 없거나 이미 종료됐어요."
            case .unavailable: "방에 접속할 수 없어요. 잠시 후 다시 시도해 주세요."
            case .invalidResponse: "서버에서 올바른 접속 정보를 받지 못했어요."
            }
        }
    }

    static func roomCode(from text: String) throws -> String {
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if isRoomCode(input) { return input }

        guard let link = publicEndpoint(input, scheme: "https"), link.percentEncodedPath.hasPrefix("/r/") else {
            throw Failure.invalidInvite
        }
        let code = String(link.percentEncodedPath.dropFirst(3))
        guard isRoomCode(code) else { throw Failure.invalidInvite }
        return code
    }

    static func nickname(from text: String) throws -> String {
        let name = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...24).contains(name.utf16.count) else { throw Failure.invalidName }
        return name
    }

    static func allowsSignalURL(_ input: String) -> Bool {
        publicEndpoint(input, scheme: "wss") != nil
    }

    static func roomInfo(code: String) async throws -> RoomInfo {
        struct Response: Decodable { let room: RoomInfo }
        let response: Response = try await send(try request(code: code))
        guard response.room.code == code else { throw Failure.invalidResponse }
        return response.room
    }

    static func join(code: String, name: String) async throws -> Admission {
        struct Body: Encodable { let name: String }
        var request = try request(code: code, suffix: "/join")
        request.httpMethod = "POST"
        request.setValue(origin, forHTTPHeaderField: "Origin")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(Body(name: nickname(from: name)))
        let admission: Admission = try await send(request)
        guard admission.room.code == code, !admission.token.isEmpty, allowsSignalURL(admission.url) else {
            throw Failure.invalidResponse
        }
        return admission
    }

    private static func isRoomCode(_ value: String) -> Bool {
        value.utf8.count == 32 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private static func publicEndpoint(_ text: String, scheme: String) -> URLComponents? {
        guard let url = URLComponents(string: text), url.scheme?.lowercased() == scheme,
              url.percentEncodedHost?.lowercased() == host, url.port == nil || url.port == 443,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return nil }
        return url
    }

    private static func request(code: String, suffix: String = "") throws -> URLRequest {
        guard isRoomCode(code), let url = URL(string: "\(origin)/api/rooms/\(code)\(suffix)") else {
            throw Failure.invalidInvite
        }
        return URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
    }

    private static func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        let session = URLSession(configuration: .ephemeral, delegate: RejectRedirects(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            try Task.checkCancellation()
            throw Failure.unavailable
        }
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200:
            guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw Failure.invalidResponse }
            return value
        case 404:
            throw Failure.noRoom
        default:
            throw Failure.unavailable
        }
    }
}

private final class RejectRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
