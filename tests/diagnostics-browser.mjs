import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createLobbyRoom, seedLobbyProfile } from './lobby-fixture.mjs'

const web = process.env.SIDEBY_TEST_ORIGIN ?? 'http://127.0.0.1:5173'
const admin = process.env.SIDEBY_TEST_ADMIN_ORIGIN ?? 'http://127.0.0.1:5182'
const browser = await chromium.launch({ channel: 'chrome' })

async function participant(url, name, title) {
  const page = await browser.newPage()
  page.setDefaultTimeout(15_000)
  await seedLobbyProfile(page,name)
  await page.goto(url)
  if (title) await createLobbyRoom(page,title)
  await page.locator('#share').waitFor()
  return page
}

try {
  const publisher = await participant(web, '송출 테스트', '통계 검증방')
  const invite = await publisher.locator('#invite-link').inputValue()
  await publisher.getByRole('button', { name: '닫기', exact: true }).click()
  const viewer = await participant(invite, '시청 테스트')
  await publisher.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const context = canvas.getContext('2d')
      const stream = canvas.captureStream(30)
      const [track] = stream.getVideoTracks()
      let frame = 0
      const timer = setInterval(() => {
        if (track.readyState === 'ended') return clearInterval(timer)
        context.fillStyle = '#171d35'
        context.fillRect(0, 0, 640, 360)
        context.fillStyle = '#c4a5ff'
        context.fillRect(frame++ % 640, 60, 150, 240)
      }, 33)
      return stream
    }
  })
  await publisher.locator('#share').click()
  await viewer.getByRole('button', { name: '송출 테스트 시청하기', exact: true }).click()
  await viewer.waitForFunction(() => document.querySelector('.remote-video')?.currentTime > .2)

  const dashboard = await browser.newPage({ acceptDownloads: true })
  dashboard.setDefaultTimeout(18_000)
  const incremental = dashboard.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/diagnostics' && url.searchParams.has('after')
  })
  await dashboard.goto(admin + '/admin')
  await dashboard.getByRole('heading', { name: '관리자 통계' }).waitFor()
  await incremental
  await dashboard.waitForFunction(async () => {
    const result = await fetch('/api/diagnostics?minutes=5')
    if (!result.ok) return false
    const data = await result.json()
    return data.host.some(row => row.metrics.cpuPercent !== undefined && row.metrics.uploadBps !== undefined) &&
      data.tracks.some(row => row.direction === 'outbound' && row.metrics.bitrateBps > 0 && row.metrics.encodeFps > 0) &&
      data.tracks.some(row => row.direction === 'inbound' && row.metrics.receiveWidth > 0 && row.metrics.receiveFps > 0)
  }, undefined, { timeout: 25_000, polling: 500 })
  await dashboard.getByRole('button', { name: '송출자', exact: true }).click()
  await dashboard.getByRole('heading', { name: '캡처 및 인코딩 프레임률' }).waitFor()
  await dashboard.getByRole('button', { name: '시청자', exact: true }).click()
  await dashboard.getByRole('heading', { name: '수신 해상도' }).waitFor()
  await dashboard.getByRole('button', { name: '네트워크', exact: true }).click()
  await dashboard.getByRole('heading', { name: '왕복 지연 (RTT)' }).waitFor()

  for (const [minutes, label] of [[5, '5분'], [30, '30분'], [60, '1시간']]) {
    await dashboard.getByRole('button', { name: label, exact: true }).click()
    const [download] = await Promise.all([
      dashboard.waitForEvent('download'),
      dashboard.getByRole('link', { name: `최근 ${label} 통계 JSON 내보내기` }).click(),
    ])
    assert.match(download.suggestedFilename(), new RegExp(`diagnostics-${minutes}m-.*\\.json$`))
    const raw = await readFile(await download.path(), 'utf8')
    const payload = JSON.parse(raw)
    assert.equal(payload.durationMinutes, minutes)
    assert.equal(Date.parse(payload.to) - Date.parse(payload.from), minutes * 60_000)
    const sent = payload.tracks.find(row => row.direction === 'outbound')
    const received = payload.tracks.find(row => row.direction === 'inbound')
    assert.equal(sent.track, received.track)
    assert.notEqual(sent.participant, received.participant)
    assert.ok(payload.host.some(row => row.metrics.cpuPercent !== undefined))
    assert.doesNotMatch(raw, /통계 검증방|송출 테스트|시청 테스트|127\.0\.0\.1|TR_/)
  }
  if (process.argv.includes('--screenshot')) {
    await dashboard.getByRole('button', { name: '서버', exact: true }).click()
    await dashboard.getByRole('button', { name: '5분', exact: true }).click()
    await dashboard.getByRole('heading', { name: 'CPU 사용률' }).waitFor()
    await dashboard.screenshot({ path: '.runtime/diagnostics-dashboard.png', fullPage: true })
  }
  console.log('PASS: independent local dashboard, live browser media telemetry, and all three anonymous JSON downloads')
} finally {
  await browser.close()
}
