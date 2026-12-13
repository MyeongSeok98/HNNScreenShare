import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeDiagnostics, timelineSegments, trackScope, type Diagnostics, type TrackSample } from '../src/admin-dashboard-data.ts'

const start = Date.parse('2026-12-13T10:00:00Z')
const timestamp = (seconds: number) => new Date(start + seconds * 1000).toISOString()

test('the timeline leaves gaps for missing values and skipped samples while drawing a measured zero', () => {
  const samples = [
    { timestamp: timestamp(25), metrics: { fps: 30 } },
    { timestamp: timestamp(0), metrics: { fps: 0 } },
    { timestamp: timestamp(5), metrics: {} },
    { timestamp: timestamp(10), metrics: { fps: 20 } },
    { timestamp: timestamp(15), metrics: { fps: 24 } },
  ]
  assert.deepEqual(timelineSegments(samples, sample => sample.metrics.fps, 5000), [
    [{ time: start, value: 0 }],
    [{ time: start + 10_000, value: 20 }, { time: start + 15_000, value: 24 }],
    [{ time: start + 25_000, value: 30 }],
  ])
})

test('the viewer filter keeps one room, shared stream and receiving participant', () => {
  const base = { timestamp: timestamp(0), room: 'room-a', track: 'screen-a', direction: 'inbound', metrics: {} } as const
  const first = { ...base, participant: 'viewer-a' }
  const selected = { ...base, participant: 'viewer-b' }
  const rows: TrackSample[] = [
    first, selected, { ...first, track: 'screen-b' }, { ...selected, room: 'room-b' },
    { ...base, participant: 'sender-a', direction: 'outbound' },
  ]
  const scope = trackScope(rows, 'inbound', { room: 'room-a', track: 'screen-a', participant: 'viewer-b' })
  assert.deepEqual(scope.rooms, ['room-a', 'room-b'])
  assert.deepEqual(scope.tracks, ['screen-a', 'screen-b'])
  assert.deepEqual(scope.participants, ['viewer-a', 'viewer-b'])
  assert.deepEqual(scope.samples, [selected])
})

test('a hidden or expired selection falls back to an available sender without mixing streams', () => {
  const sender = { timestamp: timestamp(0), room: 'room-a', track: 'screen-a', direction: 'outbound', participant: 'sender-a', metrics: {} } as const
  const scope = trackScope([sender], 'outbound', { room: 'room-b', track: 'screen-b', participant: 'viewer-a' })
  assert.deepEqual(scope.selection, { room: 'room-a', track: 'screen-a', participant: 'sender-a' })
  assert.deepEqual(scope.samples, [sender])
})

test('an overlapping refresh replaces revised samples, retains distinct tracks, and removes expired history', () => {
  const expired = { timestamp: timestamp(0), metrics: { cpuPercent: 10 } }
  const withinWindow = { timestamp: timestamp(5), metrics: { cpuPercent: 20 } }
  const priorHost = { timestamp: timestamp(10), metrics: { cpuPercent: 30 } }
  const revisedHost = { ...priorHost, metrics: { cpuPercent: 40 } }
  const newHost = { timestamp: timestamp(15), metrics: { cpuPercent: 50 } }
  const priorTrack: TrackSample = { timestamp: timestamp(10), room: 'room-a', track: 'track-a', participant: 'viewer-a', direction: 'inbound', metrics: { receiveFps: 20 } }
  const revisedTrack = { ...priorTrack, metrics: { receiveFps: 30 } }
  const secondTrack = { ...priorTrack, track: 'track-b' }
  const secondViewer = { ...priorTrack, participant: 'viewer-b' }
  const sender = { ...priorTrack, direction: 'outbound' } as const
  const otherRoom = { ...priorTrack, room: 'room-b' }
  const previous: Diagnostics = { schemaVersion: 1, generatedAt: timestamp(10), from: timestamp(0), to: timestamp(10), durationMinutes: 5, sampleIntervalMs: 5000,
    uploadCapacityMbps: null, host: [expired, withinWindow, priorHost], tracks: [priorTrack, secondTrack, secondViewer, sender, otherRoom] }
  const refresh: Diagnostics = { ...previous, generatedAt: timestamp(15), from: timestamp(5), to: timestamp(15), host: [revisedHost, newHost], tracks: [revisedTrack] }
  assert.deepEqual(mergeDiagnostics(previous, refresh), {
    ...refresh,
    host: [withinWindow, revisedHost, newHost],
    tracks: [revisedTrack, secondTrack, secondViewer, sender, otherRoom],
  })
})
