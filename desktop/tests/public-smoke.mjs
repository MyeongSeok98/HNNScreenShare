import { chromium, _electron } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLobbyRoom, seedLobbyProfile } from '../../tests/lobby-fixture.mjs'

const origin = process.env.HNNSHARE_PUBLIC_ORIGIN
assert.ok(origin, 'load the public deployment environment')
const appDir = resolve(fileURLToPath(new URL('../', import.meta.url)))
const packagedExe = process.env.HNNSHARE_DESKTOP_EXE
const isMac = process.platform === 'darwin'
assert.ok(!isMac || packagedExe, 'set HNNSHARE_DESKTOP_EXE to HNNShare.app/Contents/MacOS/HNNShare on Mac')
const clientName = isMac ? 'Mac 앱' : 'Windows 앱'
const roomName = `${clientName} 공유 검증`
const executablePath = packagedExe ??
  fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const selectedTitle = 'HNNShare Capture Probe ' + process.pid
const otherTitle = 'HNNShare Outside Audio ' + process.pid
const players = []

const server = createServer((req, res) => {
  const selected = req.url === '/selected'
  res.setHeader('Content-Type', 'text/html; charset=UTF-8')
  res.end(`<title>${selected ? selectedTitle : otherTitle}</title><button>테스트 음 켜기</button>
  <script>document.querySelector("button").onclick=async () => {
    if (window.gain) { window.gain.gain.value = 0; return }
    const context = new AudioContext(), tone = context.createOscillator(), gain = context.createGain()
    tone.frequency.value = ${selected ? 440 : 880}
    gain.gain.value = .05
    tone.connect(gain).connect(context.destination)
    tone.start()
    await context.resume()
    window.gain = gain
  }</script>`)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const testOrigin = 'http://127.0.0.1:' + server.address().port

async function browserPage(channel, headless) {
  const browser = await chromium.launch({ channel, headless })
  players.push(browser)
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  return page
}

async function measure(page) {
  return page.evaluate(async () => {
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 4096
    analyser.smoothingTimeConstant = 0
    const sink = context.createGain()
    sink.gain.value = 0
    const element = document.querySelector('.remote-audio')
    context.createMediaStreamSource(element.srcObject).connect(analyser).connect(sink).connect(context.destination)
    await context.resume()
    const spectrum = new Float32Array(analyser.frequencyBinCount)
    const peak = frequency => {
      const bin = Math.round(frequency * analyser.fftSize / context.sampleRate)
      return Math.max(...spectrum.slice(bin - 2, bin + 3))
    }
    let selected = -150, other = -150
    for (let i=0; i<8; i++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      analyser.getFloatFrequencyData(spectrum)
      selected = Math.max(selected, peak(440))
      other = Math.max(other, peak(880))
    }
    await context.close()
    return { selected, other }
  })
}

let desktop
try {
  const selected = await browserPage('chrome', false)
  await selected.goto(testOrigin + '/selected')
  const other = await browserPage('msedge', false)
  await other.goto(testOrigin + '/other')
  await other.getByRole('button').click()
  await other.waitForFunction(() => window.gain?.gain.value > 0)

  desktop = await _electron.launch({
    executablePath,
    args: packagedExe ? [] : [appDir],
    env: { ...process.env, HNNSHARE_DESKTOP_ORIGIN: origin, HNNSHARE_DESKTOP_DEBUG: '1' },
  })
  desktop.process().stderr?.on('data', data => {
    if (data.toString().includes('[HNNShare]')) console.error(data.toString().trim())
  })
  const host = await desktop.firstWindow()
  host.setDefaultTimeout(15000)
  host.on('pageerror', error => console.error('Desktop page:', error.message))
  host.on('console', item => { if (item.type() === 'error') console.error('Desktop:', item.text().slice(0, 200)) })
  assert.equal(await host.evaluate(() => !!window.hnnshareDesktopAudio), true, 'desktop audio preload loaded')
  await host.getByRole('button',{name:/프로필 수정$/}).click()
  await host.getByLabel('닉네임',{exact:true}).fill(clientName)
  await host.getByRole('button',{name:'저장',exact:true}).click()
  const invite = await createLobbyRoom(host,roomName)
  await host.getByRole('button', { name: '닫기', exact: true }).click()

  const viewer = await browserPage('msedge', true)
  await seedLobbyProfile(viewer,'웹 시청자')
  await viewer.goto(invite)
  await viewer.locator('#share').waitFor()
  const pickerOpening = desktop.waitForEvent('window')
  await host.locator('#share').click()
  const picker = await pickerOpening
  await picker.getByRole('button', { name: new RegExp(selectedTitle) }).click()
  await picker.getByRole('button', { name: '공유 시작', exact: true }).click()
  await host.getByText('창 · 앱 소리만 공유 중', { exact: true }).waitFor()
  assert.equal(await host.getByRole('dialog', { name: '창 소리 분리 확인' }).count(), 0)

  await viewer.getByRole('button', { name: `${clientName} 시청하기`, exact: true }).click()
  await viewer.waitForFunction(() => document.querySelector('video.remote-video')?.currentTime > 0.2 &&
    document.querySelector('.remote-audio')?.srcObject?.getAudioTracks()?.length === 1)
  const silence = await measure(viewer)
  assert.ok(silence.selected < -75 && silence.other < -75, JSON.stringify(silence))
  const trackId = await viewer.locator('.remote-audio').evaluate(audio => audio.srcObject.getAudioTracks()[0].id)
  await selected.getByRole('button').click()
  const playing = await measure(viewer)
  assert.ok(playing.selected > -65 && playing.other < playing.selected - 24, JSON.stringify(playing))
  assert.equal(await viewer.locator('.remote-audio').evaluate(audio => audio.srcObject.getAudioTracks()[0].id), trackId)
  await selected.getByRole('button').click()
  await new Promise(resolve => setTimeout(resolve, 500))
  const muted = await measure(viewer)
  assert.ok(muted.selected < -75 && muted.other < -75, JSON.stringify(muted))
  await host.locator('#stop').click()
  await viewer.locator('.remote-video').waitFor({ state: 'detached' })
  console.log(`PASS: ${clientName} → web viewer, silent start and isolated playback:`, { silence, playing, muted })

  await host.evaluate(() => {
    window.originalAudioContext = AudioContext
    window.AudioContext = class { constructor() { throw Error('test audio initialization failure') } }
  })
  const fallbackPickerOpening = desktop.waitForEvent('window')
  await host.locator('#share').click()
  const fallbackPicker = await Promise.race([
    fallbackPickerOpening,
    host.getByRole('alert').waitFor({ timeout: 5000 }).then(async () => {
      throw Error(await host.getByRole('alert').innerText())
    }).catch(error => {
      if (error.name !== 'TimeoutError') throw error
      return fallbackPickerOpening
    }),
  ])
  await fallbackPicker.getByRole('button', { name: new RegExp(selectedTitle) }).click()
  await fallbackPicker.getByRole('button', { name: '공유 시작', exact: true }).click()
  await host.getByText('창 · 영상만 공유 중', { exact: true }).waitFor()
  await host.locator('#stop').click()
  await host.evaluate(() => { window.AudioContext = window.originalAudioContext })
  console.log(`PASS: ${clientName} keeps sharing video when Web Audio setup fails`)

  await viewer.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 180
      const context = canvas.getContext('2d')
      let hue = 0
      const draw = () => {
        context.fillStyle = 'hsl(' + hue++ + ' 80% 50%)'
        context.fillRect(0, 0, canvas.width, canvas.height)
      }
      draw()
      const stream = canvas.captureStream(24)
      const timer = setInterval(() => {
        if (stream.active) draw()
        else clearInterval(timer)
      }, 40)
      return stream
    }
  })
  await viewer.locator('#share').click()
  await viewer.locator('#stop').waitFor()
  await host.getByRole('button', { name: '웹 시청자 시청하기', exact: true }).click()
  await host.waitForFunction(() => document.querySelector('video.remote-video')?.currentTime > 0.2)
  await host.getByRole('button', { name: '영상 전체 화면', exact: true }).click()
  await host.waitForFunction(() => document.fullscreenElement?.tagName === 'VIDEO')
  await host.evaluate(() => document.exitFullscreen())
  await viewer.locator('#stop').click()
  console.log(`PASS: web sender → ${clientName} playback and fullscreen`)

  const inviteOpening = desktop.waitForEvent('window')
  await desktop.evaluate(({ Menu }) => {
    Menu.getApplicationMenu().items.find(item => item.label === '방').submenu.items[0].click()
  })
  const inviteDialog = await inviteOpening
  await inviteDialog.getByRole('textbox', { name: '초대 링크 또는 방 코드' }).fill(invite)
  await inviteDialog.getByRole('button', { name: '방 열기' }).click()
  await host.getByRole('heading', { name: roomName, exact: true }).waitFor()
  await host.locator('#share').waitFor()
  console.log('PASS: pasted invite and desktop room entry')
} finally {
  if (desktop) await desktop.close()
  await Promise.all(players.map(player => player.close()))
  server.close()
}
