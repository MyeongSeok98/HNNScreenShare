import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from '../server/app.mjs'
import { createDiagnostics, createDiagnosticsApp } from '../server/diagnostics.mjs'

const minute = 60_000
const config = { key: 'test', secret: 'admission-test-secret-123456789012345' }
const sent = { direction: 'outbound', track: 'TR_example', metrics: {
  encodeFps: 60, bitrateBps: 5_000_000, qualityLimitationReason: 'bandwidth',
  lossPercent: 104, name: 'personal-name', ip: '192.0.2.1',
} }

function requestStatus(server, path, { method, headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers }, res => {
      res.resume()
      resolve(res.statusCode)
    })
    req.once('error', reject)
    req.end(body)
  })
}

test('diagnostics preserve recent readings across restarts and export only anonymous fields', () => {
  const directory = mkdtempSync(join(tmpdir(), 'hnnshare-diagnostics-'))
  const databasePath = join(directory, 'test.sqlite')
  let now = Date.UTC(2026, 11, 13, 10)
  const options = { databasePath, now: () => now, secret: config.secret, uploadCapacityMbps: 150 }
  let diagnostics = createDiagnostics(options)
  try {
    diagnostics.recordHost({ cpuPercent: 2 })
    now += 31 * minute
    diagnostics.recordHost({ cpuPercent: 5 })
    now += 20 * minute
    const token = diagnostics.issueToken('private-invite-code', 'private-identity')
    assert.equal(diagnostics.submit(token, [sent]), 204)
    assert.equal(diagnostics.submit(token, [sent]), 429)
    assert.equal(diagnostics.submit(token + 'bad', [sent]), 401)
    const viewerToken = diagnostics.issueToken('private-invite-code', 'private-viewer')
    assert.equal(diagnostics.submit(viewerToken, [{direction: 'inbound', track: sent.track, metrics: {receiveFps: 54, rttMs: 12}}]), 204)
    now += 4 * minute
    diagnostics.recordHost({ cpuPercent: 9 })
    diagnostics.close()
    diagnostics = createDiagnostics(options)
    assert.deepEqual([5,30,60].map(n => diagnostics.report(n).host.length), [1,2,3])
    const report = diagnostics.report(5)
    assert.equal(report.durationMinutes, 5)
    assert.equal(report.uploadCapacityMbps, 150)
    assert.equal(report.units.bitrateBps, 'bps')
    assert.equal(report.tracks.length, 2)
    assert.equal(report.tracks[0].track, report.tracks[1].track)
    assert.equal(report.tracks[0].room, report.tracks[1].room)
    assert.notEqual(report.tracks[0].participant, report.tracks[1].participant)
    assert.deepEqual(report.tracks.find(row => row.direction === 'outbound').metrics,
      { encodeFps: 60, bitrateBps: 5_000_000, qualityLimitationReason: 'bandwidth' })
    assert.doesNotMatch(JSON.stringify(report), /private-|personal-name|192\.0\.2\.1|TR_example/)
    const incremental = diagnostics.report(60, now - 60_000)
    assert.equal(incremental.from, diagnostics.report(60).from)
    assert.deepEqual(incremental.host.map(row => row.metrics.cpuPercent), [9])
    assert.equal(incremental.tracks.length, 0)
    now += 61 * minute
    diagnostics.recordHost({ cpuPercent: 12 })
    assert.deepEqual(diagnostics.report(60).host.map(row => row.metrics.cpuPercent), [12])
    assert.equal(diagnostics.report(60).tracks.length, 0)
  } finally {
    diagnostics.close()
    rmSync(databasePath, { force: true })
    rmdirSync(directory)
  }
})

test('public origin receives signed samples and only the loopback listener exposes results', async () => {
  const diagnostics = createDiagnostics({ secret: config.secret })
  const app = createApp({ ...config, diagnostics, publicOrigin: 'https://share.example.org',
    signalUrl: 'wss://share.example.org', createCode: 'create-test-code-1234' })
  const web = app.listen(0, '127.0.0.1')
  const admin = createDiagnosticsApp(diagnostics).listen(0, '127.0.0.1')
  try {
    await Promise.all([once(web, 'listening'), once(admin, 'listening')])
    const url = server => 'http://127.0.0.1:' + server.address().port
    const webHeaders = { Host: 'share.example.org', Origin: 'https://share.example.org', 'Content-Type': 'application/json' }
    const push = headers => requestStatus(web, '/api/telemetry', {
      method: 'POST', headers: { ...webHeaders, ...headers }, body: JSON.stringify({ samples: [sent] }),
    })
    const token = diagnostics.issueToken('room', 'publisher')
    assert.equal(await push({}), 401)
    assert.equal(await push({ Origin: 'https://other.example.org', Authorization: 'Bearer ' + token }), 403)
    assert.equal(await push({ Authorization: 'Bearer ' + token }), 204)
    assert.equal(await requestStatus(web, '/api/diagnostics?minutes=5', { headers: webHeaders }), 404)
    assert.equal(await requestStatus(admin, '/api/diagnostics', { headers: { Host: 'untrusted.example.org' } }), 403)
    assert.equal((await fetch(url(admin) + '/api/diagnostics?minutes=8')).status, 400)
    assert.equal((await fetch(url(admin) + '/api/diagnostics?minutes=5&after=invalid')).status, 400)
    const graph = await fetch(url(admin) + '/api/diagnostics?minutes=5')
    assert.equal(graph.status, 200)
    assert.equal(graph.headers.get('cache-control'), 'no-store')
    const payload = await graph.json()
    assert.equal(payload.tracks.length, 1)
    const exported = await fetch(url(admin) + '/api/diagnostics/export?minutes=5')
    assert.equal(exported.status, 200)
    assert.match(exported.headers.get('content-disposition'), /attachment.*hnnshare-diagnostics-5m.*\.json/)
    assert.deepEqual((await exported.json()).tracks, payload.tracks)
  } finally {
    web.closeAllConnections(); admin.closeAllConnections()
    await Promise.all([new Promise(resolve => web.close(resolve)), new Promise(resolve => admin.close(resolve))])
    diagnostics.close()
  }
})
