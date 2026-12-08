import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const base = process.env.SIDEBY_TEST_ORIGIN || 'http://127.0.0.1:5173'
const expires = process.argv.includes('--expire')
const screenshots = process.argv.includes('--screenshots')
const relay = process.argv.includes('--relay')
const createCode = process.env.HNNSHARE_CREATE_CODE
const localTls = process.argv.includes('--local-tls')
if (localTls) assert.equal(new URL(base).hostname, 'localhost')
const browsers = []
const errors = []
const secureSignals = new Set()
const timeout = 12000

async function client(channel, path = '/') {
  const browser = await chromium.launch({ channel })
  browsers.push(browser)
  const page = await browser.newPage({ ignoreHTTPSErrors:localTls })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', socket => {
    if (new URL(socket.url()).protocol === 'wss:') secureSignals.add(page)
  })
  if (relay) await page.addInitScript(() => {
    window.relayConnections = []
    const relayConfig = config => ({ ...config, iceTransportPolicy:'relay' })
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        super(relayConfig(config))
        window.relayConnections.push(this)
      }
      setConfiguration(config) { return super.setConfiguration(relayConfig(config)) }
    }
  })
  await page.goto(new URL(path, base).href)
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      if (window.cancelScreenShare) {
        window.cancelScreenShare = false
        throw new DOMException('Picker cancelled', 'NotAllowedError')
      }
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const context = canvas.getContext('2d')
      let frames = 0
      const draw = () => {
        context.fillStyle = 'hsl(' + frames++ + ' 80% 50%)'
        context.fillRect(0, 0, 640, 360)
      }
      draw()
      const stream = canvas.captureStream(30)
      const [track] = stream.getVideoTracks()
      const timer = setInterval(() => {
        if (track.readyState === 'ended') clearInterval(timer)
        else draw()
      }, 33)
      return stream
    }
  })
  return page
}

async function create(page, title, nick) {
  await page.locator('#room-name').fill(title)
  await page.locator('#name').fill(nick)
  if (createCode) await page.locator('#create-code').fill(createCode)
  await page.locator('#join').click()
  await page.locator('#invite-link').waitFor()
  const link = await page.locator('#invite-link').inputValue()
  assert.equal(page.url(), link)
  assert.match(new URL(link).pathname, /^\/r\/[a-f0-9]{32}$/)
  await page.locator('#copy-invite').click()
  await page.waitForFunction(() =>
    /링크를 복사했어요/.test(document.querySelector('#copy-invite').textContent) ||
    document.activeElement?.id === 'invite-link')
  await page.getByRole('button',{name:'닫기'}).click()
  return link
}
async function join(page, title, nick) {
  await page.getByRole('heading',{name:title,exact:true}).waitFor()
  await page.locator('#name').fill(nick)
  await page.locator('#join').click()
  await page.locator('#share').waitFor()
}
try {
  const host = await client('chrome')
  if (createCode) {
    assert.equal(await host.evaluate(() => isSecureContext), true)
    await host.locator('#room-name').fill('공유 테스트 A')
    await host.locator('#create-code').fill('invalid-test-code')
    await host.locator('#join').click()
    await host.getByRole('alert').getByText('방 생성 코드를 확인해 주세요.').waitFor()
    assert.equal(await host.getByRole('link', { name:'기존 화면 공유 시험방' }).count(), 0)
  }
  const invite = await create(host, '공유 테스트 A', '방장')
  assert.equal(await host.locator('header h1').innerText(),'공유 테스트 A')
  assert.equal(await host.locator('header #share').count(),1)
  await host.locator('#participants-toggle').click()
  assert.equal(await host.locator('#participants-panel').isVisible(),false)
  await host.locator('#participants-toggle').click()
  assert.equal(await host.locator('#participants-panel').isVisible(),true)
  if(screenshots)await host.screenshot({path:'.runtime/room-1-3-empty.png',animations:'disabled'})
  const other = await client('chrome')
  const otherInvite = await create(other, '공유 테스트 B', '별도방')
  assert.notEqual(invite,otherInvite)

  const friend = await client('msedge',invite)
  await join(friend, '공유 테스트 A', '친구')
  await friend.evaluate(()=>window.cancelScreenShare=true)
  await friend.locator('#share').click()
  await friend.getByRole('alert').getByText('공유 선택을 취소했거나 허용하지 않았어요.').waitFor()
  assert.equal(await host.locator('[data-watch]').count(),0)
  await friend.locator('#share').click()
  await friend.locator('#local').waitFor()
  await friend.locator('header #stop').waitFor()
  await friend.locator('#share-status').getByText(/영상만 공유 중/).waitFor()
  await friend.getByRole('heading',{name:'다른 참여자의 화면을 기다리고 있어요',exact:true}).waitFor({timeout:2500})
  await friend.locator('#participants-panel').getByRole('heading',{name:/화면 공유 중\s*1/}).waitFor()
  assert.equal(await friend.locator('[data-watch]').count(),0)
  await host.getByRole('button',{name:/친구.*시청하기/}).click()
  await host.waitForFunction(()=>document.querySelector('.remote-video')?.currentTime>0.3)
  if(createCode) assert.ok(secureSignals.has(host) && secureSignals.has(friend), 'both clients should signal over WSS')
  if(relay) {
    const transports = await host.evaluate(async () => {
      const videoTransports = []
      for (const pc of window.relayConnections) {
        const stats = await pc.getStats()
        const candidates = [...stats.values()]
        for (const row of candidates) {
          if (row.type !== 'inbound-rtp' || row.kind !== 'video' || !(row.bytesReceived > 0)) continue
          const transport = stats.get(row.transportId)
          const pair = stats.get(transport?.selectedCandidatePairId)
          const selected = stats.get(pair?.localCandidateId)
          // A relay can appear as a peer-reflexive candidate when the SFU sees
          // the internal address of the same TURN allocation behind NAT.
          const usesTurn = selected?.candidateType === 'relay' ||
            (selected?.candidateType === 'prflx' && typeof selected.port === 'number' && candidates.some(candidate =>
              candidate.type === 'local-candidate' && candidate.candidateType === 'relay' &&
              candidate.port === selected.port && candidate.protocol === selected.protocol))
          videoTransports.push({ policy:pc.getConfiguration().iceTransportPolicy,
            received:row.bytesReceived, candidate:selected?.candidateType, usesTurn })
        }
      }
      return videoTransports
    })
    assert.ok(transports.some(row=>row.policy==='relay' && row.usesTurn),
      'the player must receive video through TURN: '+JSON.stringify(transports))
    console.log('TURN video transport:',JSON.stringify(transports))
  }
  await host.getByText('오디오 없음',{exact:true}).waitFor()
  if(screenshots)await host.screenshot({path:'.runtime/room-1-3-viewing.png',animations:'disabled'})
  await host.getByRole('button',{name:/친구.*시청 중지/}).click()
  await host.locator('.remote-video').waitFor({state:'detached'})
  await host.getByRole('button',{name:/친구.*시청하기/}).click()
  await host.waitForFunction(()=>document.querySelector('.remote-video')?.currentTime>0.3)
  await host.setViewportSize({width:390,height:844})
  assert.equal(await host.evaluate(()=>document.documentElement.scrollWidth),390)
  assert.equal(await host.locator('#participants-toggle').isVisible(),true)
  if(screenshots)await host.screenshot({path:'.runtime/room-1-3-narrow.png',animations:'disabled'})
  await host.setViewportSize({width:1280,height:720})
  assert.equal(await other.locator('[data-watch]').count(),0)
  assert.equal(await other.locator('#participants-panel .count-chip').innerText(),'1')
  assert.doesNotMatch(await friend.locator('aside').innerText(),/별도방/)

  await host.locator('#leave').click()
  assert.equal(await friend.locator('#local').count(),1)
  await join(host, '공유 테스트 A', '재입장')
  await host.getByRole('button',{name:/친구.*시청하기/}).click()
  await host.waitForFunction(()=>document.querySelector('.remote-video')?.currentTime>0.3)
  await host.locator('#leave').click()
  await friend.locator('#leave').click()
  await other.locator('#leave').click()

  const invalid = await client('msedge','/r/'+'0'.repeat(32))
  await invalid.getByRole('alert').waitFor()
  assert.equal(await invalid.locator('#join').isDisabled(),true)
  if(expires) {
    const endpoint = new URL('/api/rooms/'+invite.split('/').pop(),base)
    const end = Date.now()+40000
    let status
    do {
      status = (await fetch(endpoint)).status
      if(status!==404) await new Promise(resolve=>setTimeout(resolve,500))
    } while(status!==404 && Date.now()<end)
    assert.equal(status,404)
    await host.reload()
    await host.getByRole('alert').waitFor()
    assert.equal(await host.locator('#join').isDisabled(),true)
  }
  assert.deepEqual(errors,[])
  console.log('PASS: room creation, invite copy and entry, SFU media isolation, host departure, invalid invites'+
    (expires?', idle-expiry':'')+(createCode?', HTTPS/WSS':'')+(relay?', TURN relay':''))
} finally {
  await Promise.all(browsers.map(browser=>browser.close()))
}

