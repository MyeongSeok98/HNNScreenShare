package org.duckdns.hnnshare.mobile

internal const val SHARE_HOST = "hnnshare.duckdns.org"
internal const val SHARE_ORIGIN = "https://$SHARE_HOST"
private const val SHARE_SIGNAL_URL = "wss://$SHARE_HOST"

private val roomCodePattern = Regex("[0-9a-f]{32}")
private val invitePattern = Regex("${Regex.escape(SHARE_ORIGIN)}/r/([0-9a-f]{32})")

internal fun parseRoomCode(input: String): String? {
    val value = input.trim()
    if (roomCodePattern.matches(value)) return value
    return invitePattern.matchEntire(value)?.groupValues?.get(1)
}

// LiveKit appends /rtc to the server URL.
internal fun canonicalSignalUrl(url: String): String? =
    SHARE_SIGNAL_URL.takeIf { url == it || url == "$it/" }
