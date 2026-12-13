import { ConnectionState, RoomEvent, Track, type Room, type TrackPublication } from 'livekit-client'
import { readRtcTelemetry, type TelemetryDirection, type TelemetryMetrics } from './rtc-telemetry.ts'

const sampleIntervalMs = 5000
const requestTimeoutMs = 4000
const maxSamples = 32

type PublishedScreen = { direction: TelemetryDirection, sid: string, track: Track }
type Sample = { direction: TelemetryDirection, track: string, metrics: TelemetryMetrics }

function roomScreens(room: Room): PublishedScreen[] {
  const screens: PublishedScreen[] = []
  const addScreens = (publications: Iterable<TrackPublication>, direction: TelemetryDirection) => {
    for (const pub of publications) {
      if (pub.source !== Track.Source.ScreenShare || pub.kind !== Track.Kind.Video || !pub.track || !pub.trackSid) continue
      if (direction === 'inbound' && !pub.isSubscribed) continue
      screens.push({ direction, sid: pub.trackSid, track: pub.track })
    }
  }
  addScreens(room.localParticipant.trackPublications.values(), 'outbound')
  for (const peer of room.remoteParticipants.values()) {
    addScreens(peer.trackPublications.values(), 'inbound')
  }
  return screens
}

export function startRoomTelemetry(room: Room, diagnosticsToken: string): () => void {
  if (!diagnosticsToken) return () => {}
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let currentCycle: AbortController | undefined
  let previous = new WeakMap<Track, { sid: string, report: RTCStatsReport }>()
  let nextScreen = 0

  const connectionChanged = (state: ConnectionState) => {
    if (state === ConnectionState.Connected) return
    currentCycle?.abort()
    previous = new WeakMap()
  }

  const stop = () => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
    connectionChanged(ConnectionState.Disconnected)
    room.off(RoomEvent.ConnectionStateChanged, connectionChanged)
    room.off(RoomEvent.Disconnected, stop)
  }

  async function collect() {
    const started = performance.now()
    try {
      if (room.state !== ConnectionState.Connected) return
      const cycle = new AbortController()
      currentCycle = cycle
      const screens = roomScreens(room)
      if (screens.length === 0) return
      // Rotate over large rooms so the request cap does not starve later subscriptions.
      nextScreen %= screens.length
      const batch = [...screens.slice(nextScreen), ...screens.slice(0, nextScreen)].slice(0, maxSamples)
      nextScreen += batch.length
      const results = await Promise.allSettled(batch.map(async ({ direction, sid, track }): Promise<Sample | undefined> => {
        const report = await track.getRTCStatsReport()
        if (!report || cycle.signal.aborted) return
        const prior = previous.get(track)
        const metrics = readRtcTelemetry(direction, report, prior?.sid === sid ? prior.report : undefined)
        previous.set(track, { sid, report })
        if (Object.keys(metrics).length > 0) return { direction, track: sid, metrics }
      }))
      if (cycle.signal.aborted || room.state !== ConnectionState.Connected) return
      const samples = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
      if (samples.length === 0) return

      const deadline = setTimeout(() => cycle.abort(), requestTimeoutMs)
      const clearDeadline = () => clearTimeout(deadline)
      cycle.signal.addEventListener('abort', clearDeadline, { once: true })
      try {
        await fetch('/api/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${diagnosticsToken}` },
          body: JSON.stringify({ samples }),
          signal: cycle.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        })
      } finally {
        clearDeadline()
        cycle.signal.removeEventListener('abort', clearDeadline)
      }
    } catch {
      // A stats read or telemetry request must not interrupt the room.
    } finally {
      currentCycle = undefined
      if (!stopped) timer = setTimeout(collect, Math.max(0, sampleIntervalMs - (performance.now() - started)))
    }
  }

  room.on(RoomEvent.ConnectionStateChanged, connectionChanged)
  room.on(RoomEvent.Disconnected, stop)
  void collect()
  return stop
}
