import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const base=process.env.SIDEBY_TEST_ORIGIN || 'http://127.0.0.1:5173'
const browsers=[]
const errors=[]

async function browser(channel) {
  const browser=await chromium.launch({channel})
  browsers.push(browser)
  return browser
}
async function open(browser,url) {
  const page=await browser.newPage({viewport:{width:1440,height:920}})
  page.setDefaultTimeout(18000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.addInitScript(()=>{
    window.testPeerConnections=[]
    window.RTCPeerConnection=class extends RTCPeerConnection {
      constructor(...args){super(...args);window.testPeerConnections.push(this)}
    }
  })
  await page.goto(url)
  return page
}
async function publish(page,nick,hue) {
  await page.evaluate(hue=>{
    navigator.mediaDevices.getDisplayMedia=async ()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1920;canvas.height=1080
      const ctx=canvas.getContext('2d')
      let frame=0
      function draw(){
        const bg=ctx.createLinearGradient(0,0,1920,1080)
        bg.addColorStop(0,'hsl('+hue+' 59% 22%)')
        bg.addColorStop(1,'hsl('+(hue+44)+' 55% 32%)')
        ctx.fillStyle=bg;ctx.fillRect(0,0,1920,1080)
        const t=frame++
        for(let i=0;i<180;i++){
          const x=(i*107+t*(2+i%5))%1920
          const y=(i*29+t*(3+i%7))%1080
          ctx.fillStyle='hsl('+(hue+i*11)%360+' 73% 60%)'
          ctx.fillRect(x,y,10+(i%18)*3,10+(i%12)*4)
        }
        ctx.fillStyle='#f0f0fb';ctx.font='56px monospace'
        ctx.fillText('HNNShare • '+(frame/30).toFixed(1)+' s',54,102)
      }
      draw()
      const stream=canvas.captureStream(30)
      const video=stream.getVideoTracks()[0]
      const interval=setInterval(()=>{
        if(video.readyState==='ended')clearInterval(interval)
        else draw()
      },33)
      return stream
    }
  },hue)
  await page.locator('#name').fill(nick)
  await page.locator('#join').click()
  await page.locator('#share').click()
  await page.locator('#local').waitFor()
}
const tile=(page,nick)=>page.getByRole('article',{name:nick+' 화면',exact:true})
const screen=(page,nick)=>tile(page,nick).locator('.remote-video')
const selector=(page,nick)=>page.getByRole('combobox',{name:nick+' 수신 화질',exact:true})
const watch=(page,nick)=>page.getByRole('button',{name:nick+' 시청하기',exact:true}).click()

async function waitWidth(page,nick,width) {
  await screen(page,nick).waitFor()
  await page.waitForFunction(({nick,width})=>{
    return [...document.querySelectorAll('article')].some(tile=>{
      const video=tile.querySelector('video')
      return tile.getAttribute('aria-label')===nick+' 화면'&&Math.abs((video?.videoWidth??0)-width)<=8
    })
  },{nick,width},{timeout:20000})
}
async function sampleInbound(page,nick) {
  const id=await screen(page,nick).evaluate(el=>el.srcObject.getVideoTracks()[0].id)
  return page.evaluate(async id=>{
    let bytes=0
    let packets=0
    for(const pc of window.testPeerConnections){
      for(const row of (await pc.getStats()).values()){
        if(row.type!=='inbound-rtp'||row.kind!=='video'||row.trackIdentifier!==id)continue
        bytes+=row.bytesReceived??0
        packets+=row.packetsReceived??0
      }
    }
    return {bytes,packets,at:performance.now()}
  },id)
}
async function incomingRates(page,nick) {
  const before=await sampleInbound(page,nick)
  await delay(2600)
  const after=await sampleInbound(page,nick)
  const seconds=(after.at-before.at)/1000
  return {bps:(after.bytes-before.bytes)*8/seconds,pps:(after.packets-before.packets)/seconds}
}
function readOutgoing(page) {
  return page.evaluate(async ()=>{
    const outgoing={}
    for(const pc of window.testPeerConnections){
      for(const row of (await pc.getStats()).values()){
        if(row.type==='outbound-rtp'&&row.kind==='video'&&row.rid)outgoing[row.rid]=row.bytesSent
      }
    }
    return outgoing
  })
}

// Dynacast keeps an unused layer briefly so rapid layout changes do not restart its encoder.
function waitForActiveLayers(page,expected) {
  return page.waitForFunction(expected=>{
    return window.testPeerConnections.some(pc=>pc.getSenders().some(sender=>{
      if(sender.track?.kind!=='video')return false
      const encodings=sender.getParameters().encodings
      return encodings.length===3 && encodings.every(encoding=>encoding.active===expected.includes(encoding.rid))
    }))
  },expected,{timeout:15000})
}

try{
  const [chrome,edge]=await Promise.all([browser('chrome'),browser('msedge')])
  const viewer=await open(edge,base)
  await viewer.locator('#room-name').fill('화질과 네트워크 시험')
  await viewer.locator('#name').fill('시청자')
  await viewer.locator('#join').click()
  const invitation=viewer.locator('#invite-link')
  await invitation.waitFor()
  const invite=await invitation.inputValue()
  await viewer.getByRole('button',{name:'닫기',exact:true}).click()

  const a=await open(chrome,invite)
  await publish(a,'하루',260)
  await watch(viewer,'하루')
  await waitWidth(viewer,'하루',1920)
  const high=await incomingRates(viewer,'하루')
  assert.ok(high.bps>0 && high.pps>0,'expected real incoming video at full resolution')
  await selector(viewer,'하루').selectOption('low')
  await waitWidth(viewer,'하루',640)
  await tile(viewer,'하루').getByLabel('수신 해상도',{exact:true}).getByText('640×360').waitFor()
  await waitForActiveLayers(a,['q'])
  const outboundBefore=await readOutgoing(a)
  const low=await incomingRates(viewer,'하루')
  const outboundAfter=await readOutgoing(a)
  assert.ok(low.bps>0 && low.bps<high.bps*0.8,'expected low < 80% of high, got '+low.bps+' / '+high.bps)
  assert.ok(low.pps>0 && low.pps<high.pps,'expected fewer received packets at low quality')
  assert.ok(outboundAfter.q>outboundBefore.q && outboundBefore.f>0,'expected active low and formerly active high publisher layers')
  assert.equal(outboundAfter.f,outboundBefore.f,'high layer must stop sending with only a low-quality viewer')
  assert.equal(outboundAfter.h,outboundBefore.h,'middle layer must stay idle with only a low-quality viewer')
  console.log('Chrome → Edge actual video rates:',{
    highKbps:Math.round(high.bps/1000),lowKbps:Math.round(low.bps/1000),
    highPacketsPerSecond:Math.round(high.pps),lowPacketsPerSecond:Math.round(low.pps),
    bitrateRatio:Number((low.bps/high.bps).toFixed(3)),
  })

  await selector(viewer,'하루').selectOption('high')
  await waitWidth(viewer,'하루',1920)
  const b=await open(chrome,invite)
  await publish(b,'도윤',168)
  await watch(viewer,'도윤')
  await waitWidth(viewer,'도윤',1280)
  assert.equal(await screen(viewer,'하루').evaluate(video=>video.videoWidth),1920)
  await selector(viewer,'하루').selectOption('auto')
  await waitWidth(viewer,'하루',1280)

  await viewer.getByRole('button',{name:'집중 보기',exact:true}).click()
  await waitWidth(viewer,'하루',1920)
  await waitWidth(viewer,'도윤',1280)
  await tile(viewer,'도윤').locator('video').click()
  await waitWidth(viewer,'하루',1280)
  await waitWidth(viewer,'도윤',1920)
  await viewer.getByRole('button',{name:'극장 모드',exact:true}).click()
  await waitWidth(viewer,'하루',640)
  await tile(viewer,'하루').getByRole('button',{name:'영상 전체 화면',exact:true}).click()
  await viewer.waitForFunction(()=>document.fullscreenElement?.tagName==='VIDEO')
  await waitWidth(viewer,'하루',1920)
  await viewer.evaluate(()=>document.exitFullscreen())
  await waitWidth(viewer,'하루',640)
  if(process.argv.includes('--screenshots'))await viewer.screenshot({path:'.runtime/quality-theater.png'})

  await viewer.getByRole('button',{name:'하루 시청 중지',exact:true}).click()
  await tile(viewer,'하루').waitFor({state:'detached'})
  await waitForActiveLayers(a,[])
  const idle1=await readOutgoing(a)
  await delay(1100)
  const idle2=await readOutgoing(a)
  assert.deepEqual(idle1,idle2,'sender video layers must stop growing after last viewer leaves')
  await a.getByLabel('영상 송출 통계').getByText('0.00 Mbps',{exact:true}).waitFor()
  console.log('Dynacast idled sender with no viewers:',idle2)
  await watch(viewer,'하루')
  await waitWidth(viewer,'하루',640)
  assert.deepEqual(errors,[])
  console.log('PASS: actual high/mid/low layers, per-view cap, layout/pin changes, fullscreen, offscreen and sender pause')
} finally {
  await Promise.all(browsers.map(browser=>browser.close()))
}
