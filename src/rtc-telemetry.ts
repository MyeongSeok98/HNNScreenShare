export type TelemetryDirection = 'inbound' | 'outbound'

type QualityReason = 'cpu' | 'bandwidth' | 'other' | 'none'

export type TelemetryMetrics = {
  captureFps?: number
  encodeFps?: number
  bitrateBps?: number
  encodeMs?: number
  qualityLimitationReason?: QualityReason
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

type StatsRow = {
  id: string
  type: string
  timestamp: number
  [field: string]: unknown
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nonnegative(value: unknown): number | undefined {
  const number = finite(value)
  return number !== undefined && number >= 0 ? number : undefined
}

function elapsed(row: StatsRow, previous?: StatsRow): number | undefined {
  if (row.type !== previous?.type) return
  const milliseconds = finite(row.timestamp - previous.timestamp)
  return milliseconds && milliseconds > 0 ? milliseconds / 1000 : undefined
}

function delta(row: StatsRow, previous: StatsRow | undefined, field: string): number | undefined {
  if (!previous || !elapsed(row, previous)) return
  // The cumulative loss counter may be negative when duplicate packets arrive.
  const value = field === 'packetsLost' ? finite : nonnegative
  const after = value(row[field])
  const before = value(previous[field])
  if (after === undefined || before === undefined) return
  return nonnegative(after - before)
}

function rate(row: StatsRow, previous: StatsRow | undefined, field: string): number | undefined {
  const seconds = elapsed(row, previous)
  const count = delta(row, previous, field)
  if (seconds !== undefined && count !== undefined) return count / seconds
}

function milliseconds(seconds: number | undefined): number | undefined {
  if (seconds !== undefined) return seconds * 1000
}

function frameTime(row: StatsRow, previous: StatsRow | undefined, timeField: string, frames?: number) {
  const seconds = delta(row, previous, timeField)
  if (seconds !== undefined && frames !== undefined && frames > 0) return 1000 * seconds / frames
}

function lossPercent(row: StatsRow, previous?: StatsRow): number | undefined {
  const received = delta(row, previous, 'packetsReceived')
  const lost = delta(row, previous, 'packetsLost')
  if (received === undefined || lost === undefined) return
  const total = received + lost
  if (total > 0) return 100 * lost / total
}

function selectedCandidatePair(report: RTCStatsReport, rows: StatsRow[], transportId: unknown): StatsRow | undefined {
  const transports = rows.filter(row => row.type === 'transport')
  const transport = typeof transportId === 'string'
    ? report.get(transportId)
    : transports.length === 1 ? transports[0] : undefined
  const pairId = transport?.selectedCandidatePairId
  const pair = typeof pairId === 'string' ? report.get(pairId) : undefined
  if (pair?.type === 'candidate-pair') return pair

  const pairs = rows.filter(row => row.type === 'candidate-pair'
    && (transportId === undefined || row.transportId === transportId))
  const selected = pairs.find(row => row.selected === true)
  if (selected) return selected
  const nominated = pairs.filter(row => row.state === 'succeeded' && row.nominated === true)
  if (nominated.length === 1) return nominated[0]
}

function isVideo(row: StatsRow): boolean {
  return (row.kind ?? row.mediaType) === 'video'
}

function captureSource(layer: StatsRow, report: RTCStatsReport, rows: StatsRow[]): StatsRow | undefined {
  if (typeof layer.mediaSourceId === 'string') {
    const source = report.get(layer.mediaSourceId)
    if (source?.type === 'media-source' && isVideo(source)) return source
    return
  }
  const sources = rows.filter(row => row.type === 'media-source' && isVideo(row))
  if (sources.length === 1) return sources[0]
}

function remoteInbound(layer: StatsRow, report: RTCStatsReport, rows: StatsRow[]): StatsRow | undefined {
  if (typeof layer.remoteId === 'string') {
    const remote = report.get(layer.remoteId)
    if (remote?.type === 'remote-inbound-rtp') return remote
  }
  return rows.find(row => row.type === 'remote-inbound-rtp' && row.localId === layer.id)
}

function qualityReason(value: unknown): QualityReason | undefined {
  if (value === 'cpu' || value === 'bandwidth' || value === 'other' || value === 'none') return value
}

function reportedMetrics(metrics: TelemetryMetrics): TelemetryMetrics {
  return Object.fromEntries(Object.entries(metrics).filter(([, value]) =>
    typeof value === 'string' || nonnegative(value) !== undefined))
}

export function readRtcTelemetry(
  direction: TelemetryDirection,
  report: RTCStatsReport,
  previous?: RTCStatsReport,
): TelemetryMetrics {
  const outbound = direction === 'outbound'
  const bytesField = outbound ? 'bytesSent' : 'bytesReceived'
  const framesField = outbound ? 'framesEncoded' : 'framesDecoded'
  const rows: StatsRow[] = [...report.values()]
  const layers = rows.filter(row => row.type === `${direction}-rtp` && isVideo(row)).map(row => {
    const prior = previous?.get(row.id)
    const byteRate = rate(row, prior, bytesField)
    return {
      row, prior,
      bitrate: byteRate === undefined ? undefined : 8 * byteRate,
      frames: delta(row, prior, framesField),
      area: (nonnegative(row.frameWidth) ?? 0) * (nonnegative(row.frameHeight) ?? 0),
    }
  })
  const eligible = layers.filter(layer => layer.row.active !== false)
  const active = eligible.filter(layer => (layer.bitrate ?? 0) > 0 || (layer.frames ?? 0) > 0)
  const layer = (active.length ? active : eligible).sort((a, b) =>
    b.area - a.area || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0]
  const pair = selectedCandidatePair(report, rows, (layer ?? layers[0])?.row.transportId)
  const pathRtt = milliseconds(nonnegative(pair?.currentRoundTripTime))

  if (outbound) {
    const measured = layers.flatMap(({ bitrate }) => bitrate === undefined ? [] : [bitrate])
    const bitrate = measured.length ? measured.reduce((sum, reading) => sum + reading, 0) : undefined
    const upload = {
      bitrateBps: bitrate,
      availableUploadBps: nonnegative(pair?.availableOutgoingBitrate),
      rttMs: pathRtt,
    }
    if (!layer) return reportedMetrics(upload)

    const { row, prior, frames } = layer
    const source = captureSource(row, report, rows)
    const remote = remoteInbound(row, report, rows)
    const fractionLost = nonnegative(remote?.fractionLost)
    return reportedMetrics({
      ...upload,
      captureFps: nonnegative(source?.framesPerSecond)
        ?? (source && rate(source, previous?.get(source.id), 'frames')),
      encodeFps: nonnegative(row.framesPerSecond) ?? rate(row, prior, framesField),
      encodeMs: frameTime(row, prior, 'totalEncodeTime', frames),
      qualityLimitationReason: qualityReason(row.qualityLimitationReason),
      lossPercent: (remote && lossPercent(remote, previous?.get(remote.id)))
        ?? (fractionLost !== undefined && fractionLost <= 1 ? fractionLost * 100 : undefined),
      rttMs: pathRtt ?? milliseconds(nonnegative(remote?.roundTripTime)),
      jitterMs: milliseconds(nonnegative(remote?.jitter)),
    })
  }

  if (!layer) return reportedMetrics({ rttMs: pathRtt })
  const { row, prior, frames, bitrate } = layer
  return reportedMetrics({
    bitrateBps: bitrate,
    receiveWidth: nonnegative(row.frameWidth) || undefined,
    receiveHeight: nonnegative(row.frameHeight) || undefined,
    receiveFps: nonnegative(row.framesPerSecond) ?? rate(row, prior, framesField),
    decodeMs: frameTime(row, prior, 'totalDecodeTime', frames),
    framesDropped: delta(row, prior, 'framesDropped'),
    freezeCount: delta(row, prior, 'freezeCount'),
    freezeMs: milliseconds(delta(row, prior, 'totalFreezesDuration')),
    lossPercent: lossPercent(row, prior),
    rttMs: pathRtt,
    jitterMs: milliseconds(nonnegative(row.jitter)),
  })
}
