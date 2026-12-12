package org.duckdns.hnnshare.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RoomInviteTest {
    private val code = "0123456789abcdef0123456789abcdef"

    @Test
    fun acceptsPastedInviteAndBareRoomCode() {
        assertEquals(code, parseRoomCode("  https://hnnshare.duckdns.org/r/$code\n"))
        assertEquals(code, parseRoomCode(code))
    }

    @Test
    fun rejectsLookalikeOriginAndNoncanonicalInvites() {
        val invalid = listOf(
            "http://hnnshare.duckdns.org/r/$code",
            "https://hnnshare.duckdns.org.example.org/r/$code",
            "https://example.org@hnnshare.duckdns.org/r/$code",
            "https://hnnshare.duckdns.org:444/r/$code",
            "https://hnnshare.duckdns.org/r/$code?x=1",
            "https://hnnshare.duckdns.org/r/$code#fragment",
            "https://hnnshare.duckdns.org/r/%30${code.drop(1)}",
            code.uppercase(),
            code.dropLast(1),
        )
        for (invite in invalid) assertNull(invite, parseRoomCode(invite))
    }

    @Test
    fun removesOptionalTrailingSlashFromTheSignalEndpoint() {
        val signal = "wss://hnnshare.duckdns.org"
        assertEquals(signal, canonicalSignalUrl(signal))
        assertEquals(signal, canonicalSignalUrl("$signal/"))
    }

    @Test
    fun onlyAllowsCredentialsToTheProductionSignalEndpoint() {
        assertNull(canonicalSignalUrl("ws://hnnshare.duckdns.org"))
        assertNull(canonicalSignalUrl("wss://hnnshare.duckdns.org.example.org"))
        assertNull(canonicalSignalUrl("wss://example.org@hnnshare.duckdns.org"))
        assertNull(canonicalSignalUrl("wss://hnnshare.duckdns.org:444"))
        assertNull(canonicalSignalUrl("wss://hnnshare.duckdns.org/path"))
        assertNull(canonicalSignalUrl("wss://hnnshare.duckdns.org?x=1"))
    }
}
