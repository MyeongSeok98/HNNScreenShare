import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { DisconnectReason, LeaveRequest, LeaveRequest_Action, SignalResponse } from '@livekit/protocol'
import { createLobbyRoom, seedLobbyProfile } from './lobby-fixture.mjs'

const base=process.env.SIDEBY_TEST_ORIGIN || 'http://127.0.0.1:5173'
const capturePreviews=process.argv.includes('--screenshots')
const sessions=[]
const errors=[]

async function browser(channel) {
  const b=await chromium.launch({channel})
  sessions.push(b)
  return b
}
async function page(b,url,name,viewing=false) {
  const page=await b.newPage({viewport:{width:1440,height:960}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>errors.push(err.message))
  await seedLobbyProfile(page,name)
  if(viewing)await page.addInitScript(()=>{
    window.testPeerConnections=[]
    window.testSignalSockets=[]
    window.RTCPeerConnection=class extends RTCPeerConnection {
      constructor(...args){super(...args);window.testPeerConnections.push(this)}
    }
    window.WebSocket=class extends WebSocket {
      constructor(...args){super(...args);window.testSignalSockets.push(this)}
    }
  })
  await page.goto(url)
  return page
}
async function share(p,name,hue) {
  await p.evaluate(({name,hue})=>{
    navigator.mediaDevices.getDisplayMedia=async ()=>{
      const canvas=document.createElement('canvas')
      canvas.width=640; canvas.height=360
      const g=canvas.getContext('2d')
      const stream=canvas.captureStream(24)
      const video=stream.getVideoTracks()[0]
      const getSettings=video.getSettings.bind(video)
      video.getSettings=()=>({...getSettings(),displaySurface:'browser'})
      const audio=new AudioContext()
      const output=audio.createMediaStreamDestination()
      const oscillator=audio.createOscillator()
      const volume=audio.createGain()
      volume.gain.value=0.03
      oscillator.frequency.value=220+hue
      oscillator.connect(volume).connect(output)
      oscillator.start()
      await audio.resume()
      const [track]=output.stream.getAudioTracks()
      Object.defineProperty(track,'label',{value:'Tab audio'})
      stream.addTrack(track)
      const t0=performance.now()
      const paint=()=>{
        const t=(performance.now()-t0)/1000
        const fill=g.createLinearGradient(0,0,640,360)
        fill.addColorStop(0,'hsl('+hue+' 48% 15%)')
        fill.addColorStop(1,'hsl('+(hue+50)+' 61% 32%)')
        g.fillStyle=fill;g.fillRect(0,0,640,360)
        g.lineWidth=2
        for(let i=0;i<12;i++){
          g.strokeStyle='hsl('+(hue+70+i*3)+' 90% 76% / .55)'
          g.beginPath()
          g.ellipse(422+84*Math.sin(t+i*.2),189+42*Math.cos(t+i*.16),28+i*7,57+i*4,
            (t+i/8)/3,0,Math.PI*2)
          g.stroke()
        }
        g.fillStyle='#f6f0ff';g.font='bold 42px sans-serif';g.fillText(name,48,85)
        g.fillStyle='#ddd1e8';g.font='19px monospace';g.fillText(t.toFixed(2)+' s',50,320)
      }
      paint()
      const timer=setInterval(()=>{
        if(video.readyState==='ended'){clearInterval(timer);void audio.close()}
        else paint()
      },40)
      return stream
    }
  },{name,hue})
  await p.locator('#share').click()
  await p.locator('#local').waitFor()
}
function tile(p,name){return p.getByRole('article',{name:name+' 화면',exact:true})}
function select(p,name){return p.getByRole('button',{name:name+' 시청하기',exact:true})}
async function ready(p,count){
  await p.waitForFunction(n=>{
    const videos=[...document.querySelectorAll('.remote-video')]
    return videos.length===n && videos.every(v=>v.videoWidth>0 && v.currentTime>0.12)
  },count)
  await p.waitForFunction(n=>document.querySelectorAll('.remote-audio').length===n,count)
}
async function stats(p,trackIds) {
  return p.evaluate(async ids=>{
    const totals=Object.fromEntries(ids.map(id=>[id,0]))
    for(const pc of window.testPeerConnections){
      const report=await pc.getStats()
      for(const s of report.values()){
        if(s.type==='inbound-rtp'&&Object.hasOwn(totals,s.trackIdentifier))totals[s.trackIdentifier]+=s.packetsReceived
      }
    }
    return totals
  },trackIds)
}

async function checkMobileViewer(browser,url,viewer){
  const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
    userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1'})
  phone.setDefaultTimeout(10000)
  phone.on('pageerror',err=>errors.push(err.message))
  await seedLobbyProfile(phone,'모바일 시청자')
  await phone.goto(url)
  for(const name of ['하루','모카'])await select(phone,name).click()
  await phone.getByRole('button',{name:'극장 모드',exact:true}).click()
  await ready(phone,2).catch(async error=>{
    const videos=await phone.locator('.remote-video').evaluateAll(elements=>elements.map(element=>({
      sender:element.closest('article').getAttribute('aria-label'),width:element.videoWidth,time:element.currentTime,paused:element.paused,
    })))
    throw new Error('Mobile theater videos: '+JSON.stringify(videos),{cause:error})
  })

  const pip=phone.locator('.stream-pip')
  const before=await pip.boundingBox()
  const video=await pip.locator('video').boundingBox()
  const cdp=await phone.context().newCDPSession(phone)
  const x=Math.round(video.x+video.width/2),y=Math.round(video.y+video.height/2)
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
  for(const delta of [20,45,80]){
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-delta,y:y-delta}]})
  }
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  const moved=await pip.boundingBox()
  assert.ok(moved.x<before.x-50 && moved.y<before.y-20,'touch dragging the small video must move it')

  await phone.setViewportSize({width:844,height:390})
  const board=await phone.locator('.screen-board').boundingBox()
  const rotated=await pip.boundingBox()
  assert.ok(rotated.x>=board.x-1 && rotated.y>=board.y-1)
  assert.ok(rotated.x+rotated.width<=board.x+board.width+1 && rotated.y+rotated.height<=board.y+board.height+1)

  const fullscreen=pip.getByRole('button',{name:'영상 전체 화면'})
  await pip.locator('video').evaluate(element=>{
    element.requestFullscreen=()=>Promise.reject(new TypeError('Fullscreen blocked by host browser'))
    element.webkitEnterFullscreen=undefined
  })
  await fullscreen.click()
  const exit=phone.getByRole('button',{name:'영상 전체 화면 닫기'})
  await exit.waitFor()
  const expanded=await pip.locator('video').boundingBox()
  assert.ok(expanded.width>800 && expanded.height>360,'in-page fullscreen must fill the landscape viewport')
  assert.equal(await pip.locator('video').evaluate(element=>element.paused),false)
  await exit.click()
  assert.equal(await exit.count(),0)
  assert.ok((await pip.boundingBox()).width<300)

  await pip.locator('video').evaluate(element=>{
    element.requestFullscreen=undefined
    element.webkitEnterFullscreen=()=>{
      element.dataset.nativeFullscreenCalled='true'
      element.dispatchEvent(new Event('webkitbeginfullscreen'))
    }
  })
  await fullscreen.click()
  assert.equal(await pip.locator('video').getAttribute('data-native-fullscreen-called'),'true')
  await pip.locator('video').evaluate(element=>element.dispatchEvent(new Event('webkitendfullscreen')))
  assert.equal(await exit.count(),0,'native video fullscreen should avoid the in-page fallback')

  await phone.evaluate(()=>{
    Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:undefined,writable:true})
  })
  await phone.locator('#share').click()
  const unavailable=phone.getByRole('alert').filter({hasText:'다른 사람의 화면은 볼 수 있어요.'})
  await unavailable.waitFor({timeout:3000})
  assert.equal(await phone.getByRole('dialog').count(),0)

  await phone.evaluate(()=>{
    navigator.mediaDevices.getDisplayMedia=async()=>{
      throw new DOMException('This browser cannot capture the screen','NotSupportedError')
    }
  })
  await phone.locator('#share').click()
  await unavailable.waitFor()
  await ready(phone,2)

  await phone.evaluate(()=>{
    navigator.mediaDevices.getDisplayMedia=async options=>{
      window.testMobileCaptureOptions=options
      const canvas=document.createElement('canvas')
      canvas.width=360;canvas.height=640
      const context=canvas.getContext('2d')
      let frame=0
      function paint(){
        context.fillStyle=`hsl(${frame++ % 360} 75% 50%)`
        context.fillRect(0,0,canvas.width,canvas.height)
      }
      paint()
      const stream=canvas.captureStream(15)
      const [video]=stream.getVideoTracks()
      const settings=video.getSettings.bind(video)
      video.getSettings=()=>({...settings(),displaySurface:'monitor'})
      const timer=setInterval(()=>video.readyState==='ended'?clearInterval(timer):paint(),66)
      return stream
    }
  })
  await phone.locator('#share').click()
  await phone.locator('#local').waitFor()
  assert.deepEqual(await phone.evaluate(()=>window.testMobileCaptureOptions),{video:true,audio:false})
  assert.match(await phone.locator('#share-status').innerText(),/영상만 공유 중/)
  await select(viewer,'모바일 시청자').click()
  const mobileTile=tile(viewer,'모바일 시청자')
  await viewer.waitForFunction(()=>{
    const video=document.querySelector('article[aria-label="모바일 시청자 화면"] video')
    return video?.videoWidth>0 && video.currentTime>0
  })
  assert.equal(await mobileTile.locator('audio').count(),0)
  await phone.locator('#stop').click()
  await mobileTile.waitFor({state:'detached'})
  await phone.close()
}

try {
  const [chrome, edge]=await Promise.all([browser('chrome'),browser('msedge')])
  const viewer=await page(chrome,base,'시청자',true)
  const url=await createLobbyRoom(viewer,'친구들과 화면 공유')
  await viewer.getByRole('button',{name:'닫기'}).click()
  const [a,b,c]=await Promise.all([page(chrome,url,'하루'),page(edge,url,'도윤'),page(edge,url,'모카')])
  await Promise.all([share(a,'하루',245),share(b,'도윤',168),share(c,'모카',328)])
  await select(viewer,'하루').click()
  await ready(viewer,1)
  const board=await viewer.locator('.screen-board').boundingBox()
  const single=await tile(viewer,'하루').boundingBox()
  assert.ok(Math.abs(single.width-board.width)<1,'one selected screen should fill the desktop board')
  await select(viewer,'도윤').click()
  await ready(viewer,2)
  const firstTile=tile(viewer,'하루')
  const secondTile=tile(viewer,'도윤')
  const thirdTile=tile(viewer,'모카')
  const [left,right]=await Promise.all([firstTile.boundingBox(),secondTile.boundingBox()])
  assert.ok(left.y===right.y&&Math.abs(left.width-right.width)<1&&left.x+left.width<right.x,
    'two selected screens should split the desktop board into equal columns')
  await firstTile.locator('input[type="range"]').fill('38')
  await firstTile.getByRole('button',{name:'음소거',exact:true}).click()
  await secondTile.locator('input[type="range"]').fill('54')
  await select(a,'도윤').click()
  await ready(a,1)
  const master=viewer.getByRole('button',{name:'전체 음소거',exact:true})
  await master.click()
  await viewer.waitForFunction(()=>[...document.querySelectorAll('.remote-audio')].every(el=>el.muted))
  assert.equal(await tile(a,'도윤').locator('audio').evaluate(el=>el.muted),false)
  await select(viewer,'모카').click()
  await ready(viewer,3)
  await viewer.waitForFunction(()=>[...document.querySelectorAll('.remote-audio')].every(el=>el.muted))
  await secondTile.locator('input[type="range"]').fill('47')
  assert.equal(await secondTile.locator('audio').evaluate(el=>el.muted),true)
  // Model a browser pausing playback during the mute transition.
  const pausedTime=await secondTile.locator('audio').evaluate(el=>{el.pause();return el.currentTime})
  await viewer.getByRole('button',{name:'전체 음소거 해제',exact:true}).click()
  assert.equal(await firstTile.locator('audio').evaluate(el=>el.muted),true)
  assert.equal(await firstTile.locator('audio').evaluate(el=>el.volume),0.38)
  assert.equal(await secondTile.locator('audio').evaluate(el=>el.muted),false)
  assert.equal(await secondTile.locator('audio').evaluate(el=>el.volume),0.47)
  await secondTile.locator('audio').evaluate(async (el,start)=>{
    const deadline=performance.now()+1800
    while((el.paused||el.currentTime<start+0.1)&&performance.now()<deadline){
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    if(el.paused||el.currentTime<start+0.1)throw Error('audio stayed paused after master unmute')
  },pausedTime)
  assert.equal(await thirdTile.locator('audio').evaluate(el=>el.muted),false)
  await firstTile.getByRole('button',{name:'음소거 해제',exact:true}).click()
  const muted=tile(viewer,'모카')
  const trackIds=await muted.locator('video,audio').evaluateAll(elements=>elements.map(el=>el.srcObject.getTracks()[0].id))
  const active=await stats(viewer,trackIds)
  assert.ok(trackIds.every(id=>active[id]>0),'expected decoded media packets before theater')
  await muted.locator('input[type="range"]').fill('32')
  await muted.getByRole('button',{name:'음소거',exact:true}).click()

  if(capturePreviews){
    mkdirSync('.runtime',{recursive:true})
    await viewer.screenshot({path:'.runtime/multiview-grid.png'})
  }
  await viewer.getByRole('button',{name:'집중 보기',exact:true}).click()
  await tile(viewer,'도윤').locator('video').click()
  assert.equal(await tile(viewer,'도윤').evaluate(el=>el.classList.contains('stream-main')),true)
  assert.equal(await muted.locator('audio').evaluate(el=>el.muted),true)
  if(capturePreviews)await viewer.screenshot({path:'.runtime/multiview-focus.png'})

  await viewer.getByRole('button',{name:'극장 모드',exact:true}).click()
  await ready(viewer,2)
  assert.equal(await muted.count(),0)
  assert.equal(await viewer.locator('.stream-pip').getAttribute('aria-label'),'하루 화면')
  assert.equal(await viewer.getByRole('button',{name:'모카 시청 중지',exact:true}).getAttribute('aria-pressed'),'true')

  // Wait for the old RTP packets in flight, then check both audio and video have stopped.
  await viewer.waitForTimeout(850)
  const after=await stats(viewer,trackIds)
  await viewer.waitForTimeout(1150)
  assert.deepEqual(await stats(viewer,trackIds),after)

  const pip=viewer.locator('.stream-pip')
  const handle=pip.getByRole('button',{name:'작은 화면 이동'})
  const before=await pip.boundingBox()
  const grip=await handle.boundingBox()
  await viewer.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2)
  await viewer.mouse.down()
  await viewer.mouse.move(grip.x-155,grip.y-90,{steps:6})
  await viewer.mouse.up()
  const afterDrag=await pip.boundingBox()
  assert.ok(afterDrag.x<before.x-90 && afterDrag.y<before.y-50)
  await handle.press('ArrowLeft')
  assert.ok((await pip.boundingBox()).x<afterDrag.x-20)
  if(capturePreviews)await viewer.screenshot({path:'.runtime/multiview-theater.png'})

  await master.click()
  await viewer.getByRole('button',{name:'작은 화면 바꾸기'}).click()
  await tile(viewer,'모카').locator('audio').waitFor({state:'attached'})
  await ready(viewer,2)
  assert.equal(await tile(viewer,'모카').locator('audio').evaluate(el=>el.muted),true)
  assert.equal(await tile(viewer,'모카').locator('audio').evaluate(el=>el.volume),0.32)
  assert.equal(await tile(viewer,'하루').count(),0)
  await viewer.waitForFunction(()=>[...document.querySelectorAll('.remote-audio')].every(el=>el.muted))
  await viewer.getByRole('button',{name:'전체 음소거 해제',exact:true}).click()
  assert.equal(await tile(viewer,'도윤').locator('audio').evaluate(el=>el.muted),false)
  assert.equal(await muted.locator('audio').evaluate(el=>el.muted),true)
  await viewer.getByRole('button',{name:'모아 보기',exact:true}).click()
  await ready(viewer,3)
  await viewer.setViewportSize({width:390,height:844})
  assert.equal(await viewer.evaluate(()=>document.documentElement.scrollWidth),390)
  const mobileBoard=await viewer.locator('.screen-board').boundingBox()
  const mobileTiles=await viewer.locator('.stream-tile').evaluateAll(elements=>
    elements.map(element=>({width:element.getBoundingClientRect().width,top:element.getBoundingClientRect().top})))
  assert.ok(mobileTiles.every(({width,top},index)=>Math.abs(width-mobileBoard.width)<1&&(!index||top>mobileTiles[index-1].top)),
    'mobile grid should show one full-width screen per row')
  await viewer.setViewportSize({width:1440,height:960})
  await viewer.getByRole('button',{name:'하루 시청 중지',exact:true}).click()
  await ready(viewer,2)
  assert.equal(await muted.locator('audio').evaluate(el=>el.muted),true,'closing another stream must not undo mute')
  await master.click()
  const leave=new SignalResponse({message:{case:'leave',value:new LeaveRequest({
    action:LeaveRequest_Action.RECONNECT,reason:DisconnectReason.STATE_MISMATCH,
  })}}).toBinary()
  const socketCount=await viewer.evaluate(data=>{
    const sockets=window.testSignalSockets
    sockets.findLast(socket=>socket.readyState===WebSocket.OPEN).dispatchEvent(
      new MessageEvent('message',{data:Uint8Array.from(data).buffer}))
    return sockets.length
  },Array.from(leave))
  await viewer.waitForFunction(count=>window.testSignalSockets.slice(count).some(ws=>ws.readyState===WebSocket.OPEN),socketCount)
  await viewer.waitForFunction(()=>document.querySelector('#connection').textContent==='연결됨')
  await ready(viewer,2)
  assert.equal(await viewer.locator('.stream-main').getAttribute('aria-label'),'도윤 화면')
  assert.equal(await muted.locator('audio').evaluate(el=>el.muted),true,'full reconnect must preserve mute')
  assert.equal(await secondTile.locator('audio').evaluate(el=>el.muted),true,'new elements must obey master mute')
  await viewer.getByRole('button',{name:'전체 음소거 해제',exact:true}).click()
  assert.equal(await secondTile.locator('audio').evaluate(el=>el.volume),0.47)
  assert.equal(await secondTile.locator('audio').evaluate(el=>el.muted),false)
  assert.equal(await muted.locator('audio').evaluate(el=>el.muted),true)
  await b.locator('#stop').click()
  await ready(viewer,1)
  assert.equal(await viewer.locator('.stream-main').getAttribute('aria-label'),'모카 화면')
  await checkMobileViewer(chrome,url,viewer)
  assert.deepEqual(errors,[])
  console.log('PASS: SFU multiview, audio controls, drag and fullscreen, mobile browser video sharing and unsupported capture, reconnect and stop')
} finally {
  await Promise.all(sessions.map(b=>b.close()))
}
