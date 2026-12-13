import { createHmac, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import express from 'express'

const minute = 60_000
const retention = 60 * minute
const sampleIntervalMs = 5000
const timestamps = value => new Date(value).toISOString()
const units = {
  cpuPercent: '%', memoryUsedBytes: 'bytes', memoryTotalBytes: 'bytes',
  uploadBps: 'bps', downloadBps: 'bps', uploadUtilizationPercent: '%',
  captureFps: 'fps', encodeFps: 'fps', bitrateBps: 'bps', encodeMs: 'ms/frame',
  qualityLimitationReason: 'category', availableUploadBps: 'bps',
  receiveWidth: 'px', receiveHeight: 'px', receiveFps: 'fps', decodeMs: 'ms/frame',
  framesDropped: 'frames/interval', freezeCount: 'freezes/interval', freezeMs: 'ms/interval',
  lossPercent: '%', rttMs: 'ms', jitterMs: 'ms',
}
const hostFields = ['cpuPercent', 'memoryUsedBytes', 'memoryTotalBytes', 'uploadBps', 'downloadBps', 'uploadUtilizationPercent']
const networkFields = ['bitrateBps', 'lossPercent', 'rttMs', 'jitterMs']
const trackFields = {
  outbound: [...networkFields, 'captureFps', 'encodeFps', 'encodeMs', 'qualityLimitationReason', 'availableUploadBps'],
  inbound: [...networkFields, 'receiveWidth', 'receiveHeight', 'receiveFps', 'decodeMs', 'framesDropped', 'freezeCount', 'freezeMs'],
}
const reasons = new Set(['none', 'cpu', 'bandwidth', 'other'])
const staticRoot = fileURLToPath(new URL('../dist/', import.meta.url))
const trackId = /^[a-zA-Z0-9_-]{4,100}$/

function measurements(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const values = {}
  for (const field of fields) {
    if (!Object.hasOwn(input, field)) continue
    const value = input[field]
    if (field === 'qualityLimitationReason') {
      if (reasons.has(value)) values[field] = value
      continue
    }
    const ceiling = ['cpuPercent', 'lossPercent'].includes(field) ? 100 : Number.MAX_SAFE_INTEGER
    if (Number.isFinite(value) && value >= 0 && value <= ceiling) values[field] = value
  }
  return values
}

export function createDiagnostics({ databasePath = ':memory:', secret, uploadCapacityMbps, now = Date.now }) {
  if (!secret) throw Error('Diagnostics need a server secret')
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true })
  const database = new DatabaseSync(databasePath)
  database.exec(`
    CREATE TABLE IF NOT EXISTS observations (
      sampled_at INTEGER NOT NULL, direction TEXT NOT NULL,
      room TEXT, participant TEXT, track TEXT, metrics TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS observations_time ON observations(sampled_at);
  `)
  const insert = database.prepare('INSERT INTO observations VALUES (?, ?, ?, ?, ?, ?)')
  const deleteExpired = database.prepare('DELETE FROM observations WHERE sampled_at < ?')
  const select = database.prepare('SELECT * FROM observations WHERE sampled_at BETWEEN ? AND ? ORDER BY sampled_at, rowid')
  const latestSubmission = new Map()
  let nextPrune = -Infinity
  const sign = payload => createHmac('sha256', secret).update(payload).digest()
  const anonymous = (kind, id) => sign(`diagnostics/${kind}/${id}`).toString('base64url').slice(0, 16)

  function prune(time) {
    if (time < nextPrune) return
    nextPrune = time + minute
    deleteExpired.run(time - retention)
    for (const [id, at] of latestSubmission) if (at < time - minute) latestSubmission.delete(id)
  }
  prune(now())

  function issueToken(room, identity) {
    const payload = Buffer.from(JSON.stringify({
      room: anonymous('room', room), participant: anonymous('participant', identity), expires: now() + 24 * retention,
    })).toString('base64url')
    return payload + '.' + sign('diagnostics-token/' + payload).toString('base64url')
  }

  function validateToken(token, time) {
    if (typeof token !== 'string' || token.length > 512 || !/^[\w-]+\.[\w-]{43}$/.test(token)) return
    const [payload, signature] = token.split('.')
    if (!timingSafeEqual(Buffer.from(signature, 'base64url'), sign('diagnostics-token/' + payload))) return
    try {
      const identity = JSON.parse(Buffer.from(payload, 'base64url').toString())
      if (identity.expires > time && typeof identity.room === 'string' && typeof identity.participant === 'string') return identity
    } catch {}
  }

  function submit(token, samples) {
    const time = now()
    const identity = validateToken(token, time)
    if (!identity) return 401
    if (!Array.isArray(samples) || samples.length === 0 || samples.length > 32) return 400
    prune(time)
    if (time - (latestSubmission.get(identity.participant) ?? -Infinity) < 2_500) return 429
    const accepted = new Map()
    for (const sample of samples) {
      const direction = sample?.direction
      if ((direction !== 'outbound' && direction !== 'inbound') ||
          typeof sample.track !== 'string' || !trackId.test(sample.track)) continue
      const fields = measurements(sample.metrics, trackFields[direction])
      if (!Object.keys(fields).length) continue
      const track = anonymous('track', identity.room + '/' + sample.track)
      accepted.set(direction + '/' + track, [direction, track, fields])
    }
    if (!accepted.size) return 400
    database.exec('BEGIN')
    try {
      for (const [direction, track, fields] of accepted.values()) {
        insert.run(time, direction, identity.room, identity.participant, track, JSON.stringify(fields))
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    latestSubmission.set(identity.participant, time)
    return 204
  }

  function recordHost(sample) {
    const time = now()
    prune(time)
    const fields = measurements(sample, hostFields)
    if (Object.keys(fields).length) insert.run(time, 'host', null, null, null, JSON.stringify(fields))
  }

  function report(minutes, after) {
    if (![5, 30, 60].includes(minutes)) throw RangeError('Unsupported diagnostics window')
    const time = now()
    const from = time - minutes * minute
    const queryFrom = after === undefined ? from : Math.max(from, Math.min(after, time) - sampleIntervalMs)
    prune(time)
    const host = []
    const tracks = []
    for (const row of select.iterate(queryFrom, time)) {
      const series = { timestamp: timestamps(row.sampled_at), metrics: JSON.parse(row.metrics) }
      if (row.direction === 'host') host.push(series)
      else tracks.push({ ...series, direction: row.direction, room: row.room, participant: row.participant, track: row.track })
    }
    return { schemaVersion: 1, generatedAt: timestamps(time), from: timestamps(from), to: timestamps(time),
      durationMinutes: minutes, sampleIntervalMs, uploadCapacityMbps: uploadCapacityMbps ?? null,
      units, host, tracks }
  }

  return { issueToken, submit, recordHost, report, close: () => database.close() }
}

export function createDiagnosticsApp(diagnostics) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    const expectedHost = '127.0.0.1:' + req.socket.localPort
    if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== expectedHost ||
        req.get('sec-fetch-site') === 'cross-site' ||
        (req.get('origin') && req.get('origin') !== 'http://' + expectedHost)) return res.sendStatus(403)
    res.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    })
    next()
  })
  app.use('/assets', express.static(join(staticRoot, 'assets'), { index: false, cacheControl: false }))
  app.get(['/pretendard.woff2', '/OFL.txt'], (req, res) => res.sendFile(req.path.slice(1), { root: staticRoot }))
  app.get('/', (_req, res) => res.redirect('/admin'))
  app.get('/admin', (_req, res) => res.sendFile('index.html', { root: staticRoot }))
  app.get(['/api/diagnostics', '/api/diagnostics/export'], (req, res) => {
    const minutes = req.query.minutes ?? '5'
    if (!['5', '30', '60'].includes(minutes)) return res.sendStatus(400)
    const downloading = req.path.endsWith('/export')
    const after = downloading ? undefined : req.query.after
    if (after !== undefined && (typeof after !== 'string' || !/^\d{1,15}$/.test(after))) return res.sendStatus(400)
    const report = diagnostics.report(Number(minutes), after === undefined ? undefined : Number(after))
    if (downloading) {
      const stamp = report.generatedAt.replaceAll(':', '-')
      res.attachment(`hnnshare-diagnostics-${minutes}m-${stamp}.json`)
    }
    return res.json(report)
  })
  return app
}
