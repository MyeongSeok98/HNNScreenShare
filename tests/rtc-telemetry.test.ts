import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { ConnectionState, Room, RoomEvent, Track } from 'livekit-client'
import { readRtcTelemetry } from '../src/rtc-telemetry.ts'
import { startRoomTelemetry } from '../src/room-telemetry.ts'

function report(...rows: Array<{ id: string, type: string, [key: string]: unknown }>): RTCStatsReport {
  return new Map(rows.map(row => [row.id, row])) as unknown as RTCStatsReport
}

function pendingTimers(t: TestContext) {
  const pending = new Set<() => void>()
  t.mock.method(globalThis, 'setTimeout', (callback: () => void) => {
    pending.add(callback)
    return callback
  })
  t.mock.method(globalThis, 'clearTimeout', (callback: () => void) => pending.delete(callback))
  return pending
}

test('upload sums simulcast bitrate while encoding and capture follow the active layer', () => {
  const before = report(
    { id: 'low', type: 'outbound-rtp', kind: 'video', timestamp: 1000, bytesSent: 1000, framesEncoded: 10, totalEncodeTime: 1 },
    { id: 'high', type: 'outbound-rtp', kind: 'video', timestamp: 1000, bytesSent: 5000, framesEncoded: 50, totalEncodeTime: 5 },
    { id: 'source-low', type: 'media-source', kind: 'video', timestamp: 1000, frames: 100 },
  )
  const now = report(
    { id: 'low', type: 'outbound-rtp', kind: 'video', timestamp: 6000, bytesSent: 101000, framesEncoded: 110, totalEncodeTime: 2, frameWidth: 640, frameHeight: 360, qualityLimitationReason: 'cpu', mediaSourceId: 'source-low', transportId: 'transport' },
    { id: 'high', type: 'outbound-rtp', kind: 'video', timestamp: 6000, bytesSent: 5000, framesEncoded: 50, totalEncodeTime: 5, frameWidth: 1920, frameHeight: 1080, framesPerSecond: 60, mediaSourceId: 'source-high' },
    { id: 'another', type: 'outbound-rtp', kind: 'video', timestamp: 6000, bytesSent: 1000 },
    { id: 'source-low', type: 'media-source', kind: 'video', timestamp: 6000, frames: 250 },
    { id: 'source-high', type: 'media-source', kind: 'video', timestamp: 6000, framesPerSecond: 60 },
    { id: 'wrong', type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.75, availableOutgoingBitrate: 600 },
    { id: 'transport', type: 'transport', selectedCandidatePairId: 'selected' },
    { id: 'selected', type: 'candidate-pair', currentRoundTripTime: 0.031, availableOutgoingBitrate: 3000000, remoteCandidateId: 'ip' },
    { id: 'ip', type: 'remote-candidate', address: '192.0.2.5' },
  )
  assert.deepEqual(readRtcTelemetry('outbound', now, before), {
    bitrateBps: 160000, captureFps: 30, encodeFps: 20, encodeMs: 10,
    qualityLimitationReason: 'cpu', rttMs: 31, availableUploadBps: 3000000,
  })

  const bothActive = report(
    { ...now.get('low'), timestamp: 11000, bytesSent: 201000, framesEncoded: 210, totalEncodeTime: 3 },
    { ...now.get('high'), timestamp: 11000, bytesSent: 505000, framesEncoded: 300, totalEncodeTime: 7.5, qualityLimitationReason: 'bandwidth', remoteId: 'feedback' },
    { ...now.get('source-high'), timestamp: 11000 },
    { id: 'feedback', type: 'remote-inbound-rtp', fractionLost: 0.015625, roundTripTime: 0.075, jitter: 0.002 },
  )
  assert.deepEqual(readRtcTelemetry('outbound', bothActive, now), {
    bitrateBps: 960000, captureFps: 60, encodeFps: 60, encodeMs: 10,
    qualityLimitationReason: 'bandwidth', lossPercent: 1.5625, rttMs: 75, jitterMs: 2,
  })
})

test('viewer loss, decode time and disruptions are based on the current interval', () => {
  const before = report({
    id: 'video', type: 'inbound-rtp', kind: 'video', timestamp: 1000, bytesReceived: 60000,
    framesDecoded: 400, totalDecodeTime: 1, framesDropped: 10, freezeCount: 2,
    totalFreezesDuration: 1, packetsReceived: 1500, packetsLost: 10,
  })
  const now = report({
    id: 'video', type: 'inbound-rtp', kind: 'video', timestamp: 6000, bytesReceived: 560000,
    frameWidth: 1280, frameHeight: 720, framesDecoded: 500, totalDecodeTime: 1.125,
    framesDropped: 14, freezeCount: 3, totalFreezesDuration: 1.5,
    packetsReceived: 1595, packetsLost: 15, jitter: 0.004, trackIdentifier: 'private-id',
  })
  assert.deepEqual(readRtcTelemetry('inbound', now, before), {
    receiveWidth: 1280, receiveHeight: 720, receiveFps: 20, bitrateBps: 800000,
    decodeMs: 1.25, framesDropped: 4, freezeCount: 1, freezeMs: 500, lossPercent: 5, jitterMs: 4,
  })
})

test('missing or reset browser counters omit derived measurements', () => {
  const now = report({
    id: 'video', type: 'inbound-rtp', mediaType: 'video', timestamp: 6000, bytesReceived: 50,
    frameWidth: 640, frameHeight: 360, framesDecoded: 20, totalDecodeTime: 1,
    framesDropped: 4, freezeCount: 1, totalFreezesDuration: 1, packetsReceived: 15, packetsLost: 1,
    jitter: Number.NaN,
  })
  const reset = report({
    id: 'video', type: 'inbound-rtp', kind: 'video', timestamp: 1000, bytesReceived: 1500,
    framesDecoded: 50, totalDecodeTime: 2, framesDropped: 8, freezeCount: 2,
    totalFreezesDuration: 3, packetsReceived: 40, packetsLost: 3,
  })
  assert.deepEqual(readRtcTelemetry('inbound', now), { receiveWidth: 640, receiveHeight: 360 })
  assert.deepEqual(readRtcTelemetry('inbound', now, reset), { receiveWidth: 640, receiveHeight: 360 })
  assert.deepEqual(readRtcTelemetry('outbound', report(
    { id: 'audio', type: 'outbound-rtp', kind: 'audio', framesPerSecond: 60 },
    { id: 'video', type: 'outbound-rtp', kind: 'video', framesPerSecond: -20, qualityLimitationReason: 'unrecognized' },
  )), {})
})

test('room collection submits each published or subscribed screen by publication SID and stops on disconnect', async (t) => {
  const room = new Room()
  room.state = ConnectionState.Connected
  const publication = (trackSid: string, source: Track.Source, isSubscribed = true) => ({
    kind: Track.Kind.Video, source, trackSid, isSubscribed,
    track: {
      sid: 'internal-track-id',
      getRTCStatsReport: async () => report(
        { id: 'local', type: 'outbound-rtp', kind: 'video', framesPerSecond: 60 },
        { id: 'remote', type: 'inbound-rtp', kind: 'video', framesPerSecond: 30 },
      ),
    },
  })
  const screen = publication('TR_local', Track.Source.ScreenShare)
  room.localParticipant.trackPublications.set('different-local-key', screen as never)
  room.localParticipant.trackPublications.set('camera', publication('TR_camera', Track.Source.Camera) as never)
  room.remoteParticipants.set('private-identity', {
    name: 'private-name',
    trackPublications: new Map([
      ['different-remote-key', publication('TR_first', Track.Source.ScreenShare)],
      ['extra', publication('TR_extra', Track.Source.ScreenShare)],
      ['unsubscribed', publication('TR_unsubscribed', Track.Source.ScreenShare, false)],
    ]),
  } as never)

  const requests: Array<{ url: RequestInfo | URL, options?: RequestInit }> = []
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, options?: RequestInit) => {
    requests.push({ url, options })
    return new Response(null, { status: 204 })
  })
  const pending = pendingTimers(t)
  const stop = startRoomTelemetry(room, 'diagnostics-token')
  t.after(stop)
  await setImmediate()

  assert.equal(requests.length, 1)
  const { url, options } = requests[0]
  assert.equal(url, '/api/telemetry')
  assert.equal(options?.method, 'POST')
  assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer diagnostics-token')
  assert.equal(options?.referrerPolicy, 'no-referrer')
  assert.deepEqual(JSON.parse(String(options?.body)), { samples: [
    { direction: 'outbound', track: 'TR_local', metrics: { encodeFps: 60 } },
    { direction: 'inbound', track: 'TR_first', metrics: { receiveFps: 30 } },
    { direction: 'inbound', track: 'TR_extra', metrics: { receiveFps: 30 } },
  ] })
  assert.equal(pending.size, 1)
  room.state = ConnectionState.Disconnected
  room.emit(RoomEvent.Disconnected)
  assert.equal(pending.size, 0)
})

test('disposing during an upload cancels it and clears its pending timeout', async (t) => {
  const room = new Room()
  room.state = ConnectionState.Connected
  room.localParticipant.trackPublications.set('TR_local', {
    kind: Track.Kind.Video, source: Track.Source.ScreenShare, trackSid: 'TR_local',
    track: { getRTCStatsReport: async () => report(
      { id: 'local', type: 'outbound-rtp', kind: 'video', framesPerSecond: 30 },
    ) },
  } as never)
  let signal: AbortSignal | null | undefined
  t.mock.method(globalThis, 'fetch', (_url: RequestInfo | URL, options?: RequestInit) => {
    signal = options?.signal
    return new Promise<never>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal?.reason), { once: true })
    })
  })
  const pending = pendingTimers(t)
  const stop = startRoomTelemetry(room, 'diagnostics-token')
  t.after(stop)
  await setImmediate()

  assert.equal(signal?.aborted, false)
  assert.equal(pending.size, 1)
  stop()
  assert.equal(signal?.aborted, true)
  assert.equal(pending.size, 0)
  await setImmediate()
  assert.equal(pending.size, 0)
})
