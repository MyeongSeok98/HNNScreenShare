export type HostMetrics = {
  cpuPercent?: number
  memoryUsedBytes?: number
  memoryTotalBytes?: number
  uploadBps?: number
  downloadBps?: number
  uploadUtilizationPercent?: number
}

export type TrackMetrics = {
  captureFps?: number
  encodeFps?: number
  bitrateBps?: number
  encodeMs?: number
  qualityLimitationReason?: string
  availableUploadBps?: number
  receiveWidth?: number
  receiveHeight?: number
  receiveFps?: number
  decodeMs?: number
  framesDropped?: number
  freezeCount?: number
  freezeMs?: number
  lossPercent?: number
  rttMs?: number
  jitterMs?: number
}

type Timed = { timestamp: string }
export type HostSample = Timed & { metrics: HostMetrics }
export type TrackDirection = 'inbound' | 'outbound'
export type TrackSelection = { room?: string, track?: string, participant?: string }
export type TrackSample = Timed & Required<TrackSelection> & {
  direction: TrackDirection
  metrics: TrackMetrics
}

export type Diagnostics = {
  schemaVersion: 1
  generatedAt: string
  from: string
  to: string
  durationMinutes: number
  sampleIntervalMs: number
  uploadCapacityMbps: number | null
  host: HostSample[]
  tracks: TrackSample[]
}

export type ChartPoint = { time: number, value: number }

export function mergeDiagnostics(previous: Diagnostics | undefined, incoming: Diagnostics): Diagnostics {
  if (!previous || previous.durationMinutes !== incoming.durationMinutes) return incoming
  function mergeSamples<T extends Timed>(earlier: T[], later: T[], key: (sample: T) => string) {
    const samples = new Map<string, T>()
    for (const batch of [earlier, later]) {
      for (const sample of batch) {
        if (sample.timestamp >= incoming.from && sample.timestamp <= incoming.to) samples.set(key(sample), sample)
      }
    }
    return Array.from(samples.values())
  }
  return {
    ...incoming,
    host: mergeSamples(previous.host, incoming.host, sample => sample.timestamp),
    tracks: mergeSamples(previous.tracks, incoming.tracks, ({ timestamp, room, track, participant, direction }) =>
      JSON.stringify([timestamp, room, track, participant, direction])),
  }
}

export function timelineSegments<T extends Timed>(samples: readonly T[], read: (sample: T) => number | undefined, intervalMs: number): ChartPoint[][] {
  const ordered = samples.map(sample => ({ time: Date.parse(sample.timestamp), value: read(sample) }))
    .filter(sample => Number.isFinite(sample.time))
    .sort((left, right) => left.time - right.time)
  const segments: ChartPoint[][] = []
  let segment: ChartPoint[] | undefined
  let lastTime = -Infinity
  for (const { time, value } of ordered) {
    if (value === undefined || !Number.isFinite(value)) {
      segment = undefined
      continue
    }
    if (!segment || time - lastTime > intervalMs * 1.5) {
      segment = []
      segments.push(segment)
    }
    segment.push({ time, value })
    lastTime = time
  }
  return segments
}

export function trackScope(rows: readonly TrackSample[], direction: TrackDirection, preferred: TrackSelection) {
  const directed = rows.filter(row => row.direction === direction)
  const rooms = Array.from(new Set(directed.map(row => row.room))).sort()
  const room = preferred.room && rooms.includes(preferred.room) ? preferred.room : rooms[0]
  const inRoom = directed.filter(row => row.room === room)
  const tracks = Array.from(new Set(inRoom.map(row => row.track))).sort()
  const track = preferred.track && tracks.includes(preferred.track) ? preferred.track : tracks[0]
  const inTrack = inRoom.filter(row => row.track === track)
  const participants = Array.from(new Set(inTrack.map(row => row.participant))).sort()
  const participant = preferred.participant && participants.includes(preferred.participant) ? preferred.participant : participants[0]
  return { rooms, tracks, participants, samples: inTrack.filter(row => row.participant === participant), selection: { room, track, participant } }
}
