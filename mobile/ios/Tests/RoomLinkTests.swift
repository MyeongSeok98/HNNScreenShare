import Foundation
import XCTest
@testable import HNNShare

final class RoomLinkTests: XCTestCase {
    private let code = "0123456789abcdef0123456789abcdef"

    func testAcceptsRoomCodeOrPublicInvite() throws {
        XCTAssertEqual(try RoomService.roomCode(from: " \(code)\n"), code)
        XCTAssertEqual(try RoomService.roomCode(from: "https://hnnshare.duckdns.org/r/\(code)"), code)
    }

    func testRejectsOtherOriginsAndInvalidCodes() {
        for invalid in [
            code.uppercased(), "abc123", "https://example.org/r/\(code)",
            "http://hnnshare.duckdns.org/r/\(code)", "https://hnnshare.duckdns.org:444/r/\(code)",
            "https://hnnshare.duckdns.org/r/\(code)?foo=bar", "https://user@hnnshare.duckdns.org/r/\(code)"
        ] {
            XCTAssertThrowsError(try RoomService.roomCode(from: invalid))
        }
    }

    func testRestrictsReturnedSignalURL() {
        XCTAssertTrue(RoomService.allowsSignalURL("wss://hnnshare.duckdns.org"))
        for invalid in [
            "ws://hnnshare.duckdns.org", "wss://example.org", "wss://hnnshare.duckdns.org:444",
            "wss://hnnshare.duckdns.org/?access_token=x", "wss://user@hnnshare.duckdns.org"
        ] {
            XCTAssertFalse(RoomService.allowsSignalURL(invalid))
        }
    }

    func testNicknameUsesServerUTF16Limit() throws {
        XCTAssertEqual(try RoomService.nickname(from: "  휴대폰  "), "휴대폰")
        XCTAssertNoThrow(try RoomService.nickname(from: String(repeating: "😀", count: 12)))
        XCTAssertThrowsError(try RoomService.nickname(from: String(repeating: "😀", count: 13)))
        XCTAssertThrowsError(try RoomService.nickname(from: "  "))
    }

    func testBroadcastRequestKeepsItsIdentityAcrossProcessesAndExpires() throws {
        let room = RoomService.RoomInfo(code: code, title: "HNNShare")
        let request = BroadcastRequest(room: room, name: "휴대폰")
        let restored = try JSONDecoder().decode(BroadcastRequest.self, from: JSONEncoder().encode(request))
        XCTAssertEqual(restored, request)
        XCTAssertTrue(restored.canStart)
        XCTAssertFalse(BroadcastRequest(room: room, name: "휴대폰", createdAt: Date(timeIntervalSinceNow: -181)).canStart)
    }
}
