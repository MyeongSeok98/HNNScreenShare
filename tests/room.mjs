import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const base=process.env.SIDEBY_TEST_ORIGIN || 'http://127.0.0.1:5173'
const browsers=[]
const real=process.argv.includes('--tab')
const fps=process.argv.includes('--60')?'60':'30'
const click=(p,s)=>p.locator(s).first().click()
const play=p=>p.waitForFunction(()=>document.querySelector('.remote-video')?.videoWidth>0 &&
  document.querySelector('.remote-video').currentTime>0.15)
async function client(channel) {
  const browser=await chromium.launch({channel,headless:!real,
    args:real?['--window-position=-3500,20','--disable-features=CalculateNativeWinOcclusion',
      '--auto-select-tab-capture-source-by-title=HNNShare Motion Lab','--enable-usermedia-screen-capturing']:[]})
  browsers.push(browser)
  const context=await browser.newContext({viewport:{width:1440,height:900}})
  const p=await context.newPage()
  if(!real)await p.addInitScript(()=>{
    window.labSockets=[]
    window.WebSocket=class extends WebSocket {
      constructor(...args){super(...args);window.labSockets.push(this)}
    }
  })
  p.setDefaultTimeout(12000)
  p.on('pageerror',e=>{console.error(channel,e.message);process.exitCode=1})
  p.on('console',m=>{if(m.type()==='error')console.error(channel,m.text().slice(0,180))})
  const res=await p.goto(base+'/lab')
  assert.equal(res.status(),200,'test page should load')
  await p.evaluate(()=>document.fonts.ready)
  if(channel==='chrome')await p.screenshot({path:'.runtime/lobby.png'})
  if(real){
    const sample=await context.newPage()
    await sample.setViewportSize({width:1920,height:1080})
    await sample.goto(base+'/sample.html')
    await click(sample,'button')
    await p.bringToFront()
    // An independent 880 Hz source in the unshared room tab.
    await p.evaluate(()=>{
      const get=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getDisplayMedia=async opts=>{
        window.captured=await get(opts)
        return window.captured
      }
      document.addEventListener('click', async()=>{
        const ac=new AudioContext(),osc=ac.createOscillator(),gain=ac.createGain()
        osc.frequency.value=880;gain.gain.value=0.025
        osc.connect(gain).connect(ac.destination)
        await ac.resume();osc.start()
        window.otherTone=ac
      },{once:true})
    })
  }else await p.evaluate(()=>{
    // Substitute only the picker in isolated profiles. All WebRTC signalling,
    // encoding, SFU delivery and playback run through the live application.
    navigator.mediaDevices.getDisplayMedia=async options=>{
      if(window.holdPicker)await new Promise(done=>window.finishPicker=done)
      if(options.systemAudio!=='exclude'||options.windowAudio!=='exclude'||options.audioSelection!=='preferred'){
        throw Error('bad capture options')
      }
      if(window.cancelNext){window.cancelNext=false;throw new DOMException('Denied','NotAllowedError')}
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
      canvas.width=640;canvas.height=360
      let i=0
      const paint=setInterval(()=>{ctx.fillStyle='hsl('+(i++%360)+' 80% 55%)';ctx.fillRect(0,0,640,360)},33)
      const stream=canvas.captureStream(30), v=stream.getVideoTracks()[0]
      const settings=v.getSettings.bind(v)
      v.getSettings=()=>({...settings(),displaySurface:window.unsafe?'monitor':window.appTest?'window':'browser'})
      const ac=new AudioContext(),osc=ac.createOscillator(),gain=ac.createGain(),out=ac.createMediaStreamDestination()
      gain.gain.value=window.silentStart?0:1
      osc.connect(gain).connect(out);osc.start();await ac.resume()
      window.testGain=gain
      const [a]=out.stream.getAudioTracks()
      Object.defineProperty(a,'label',{value:window.unsafe?'System Audio':window.appTest?'Application Audio':'Tab audio'})
      stream.addTrack(a)
      window.testVideo=v
      const timer=setInterval(()=>{if(v.readyState==='ended'){clearInterval(paint);clearInterval(timer);ac.close()}},80)
      return stream
    }
  })
  await p.locator('#name').fill(channel)
  await click(p,'#join')
  await p.locator('#share').waitFor()
  await p.locator('#fps').selectOption(fps)
  if(real)await p.waitForFunction(()=>window.otherTone?.state==='running')
  return p
}
async function frequencies(p,local=false){
  const levels=await p.evaluate(async local=>{
    const ac=new AudioContext()
    await ac.resume()
    const meter=ac.createAnalyser()
    meter.fftSize=4096
    meter.smoothingTimeConstant=0
    const stream=local?window.captured:document.querySelector('.remote-audio').srcObject
    const source=ac.createMediaStreamSource(stream)
    source.connect(meter)
    const silent=ac.createGain();silent.gain.value=0;meter.connect(silent).connect(ac.destination)
    const fft=new Float32Array(meter.frequencyBinCount)
    const peak=hz=>{
      const index=Math.round(hz*meter.fftSize/ac.sampleRate)
      return Math.max(...fft.slice(index-2,index+3),-150)
    }
    let selected=-150,other=-150
    for(let i=0;i<10;i++){
      await new Promise(resolve=>setTimeout(resolve,100))
      meter.getFloatFrequencyData(fft)
      selected=Math.max(peak(440),selected)
      other=Math.max(peak(880),other)
    }
    source.disconnect()
    await ac.close()
    return {selected,other,local,muted:stream.getAudioTracks()[0].muted,enabled:stream.getAudioTracks()[0].enabled}
  },local)
  console.log('received peaks (440 / 880 Hz)',levels)
  if(local)return
  assert.ok(levels.selected>-65 && levels.other<levels.selected-30,'isolated test tone missing or competing tone detected')
}
async function watch(p,withSound=true){
  await click(p,'button[data-watch]:not(.active)')
  await play(p)
  if(withSound){
    await p.waitForFunction(()=>document.querySelector('.remote-audio')?.srcObject?.getAudioTracks().length===1)
    await p.waitForFunction(()=>document.querySelector('.remote-audio').currentTime>0.1)
  }else assert.equal(await p.locator('.remote-audio').count(),0)
  await p.waitForFunction(()=>document.querySelector('#stats')?.textContent.includes('×'))
  if(!real)console.log('decoded',await p.locator('#stats b').first().innerText())
}
try{
  const a=await client('chrome')
  assert.equal(await a.getByText('다른 브라우저에서 같은 시험방 주소로 입장하세요.').count(),1)
  await a.screenshot({path:'.runtime/room.png'})
  if(!real){
    await a.evaluate(()=>window.holdPicker=true)
    await click(a,'#share')
    await click(a,'#leave')
    await click(a,'#join')
    await a.evaluate(()=>{window.holdPicker=false;window.cancelNext=true})
    await click(a,'#share')
    await a.locator('[role="alert"]').waitFor({timeout:2500})
    await a.evaluate(()=>window.finishPicker())
    await a.waitForFunction(()=>window.testVideo?.readyState==='ended')
    await a.evaluate(()=>window.cancelNext=true);await click(a,'#share')
    await a.locator('[role="alert"]').waitFor()
    assert.equal(await a.locator('#local').count(),0)
  }
  if(!real)await a.evaluate(()=>{window.silentStart=true})
  await click(a,'#share')
  await a.locator('#local').waitFor()
  const b=await client('msedge')
  await watch(b)
  if(!real){
    const originalAudio=await b.locator('.remote-audio').evaluate(audio=>audio.srcObject.getAudioTracks()[0].id)
    await a.evaluate(()=>{window.testGain.gain.value=1;window.silentStart=false})
    await frequencies(b)
    assert.equal(await b.locator('.remote-audio').evaluate(audio=>audio.srcObject.getAudioTracks()[0].id),originalAudio)
    console.log('the audio track connects in silence and broadcasts later sound on the same track')
    const preview=a.getByRole('switch',{name:'미리보기',exact:true})
    const localVideo=await a.locator('#local').elementHandle()
    assert.equal(await preview.getAttribute('aria-checked'),'true')
    const before=await b.locator('.remote-video').evaluate(video=>video.currentTime)
    await preview.press('Space')
    await a.locator('#local').waitFor({state:'detached'})
    assert.equal(await preview.getAttribute('aria-checked'),'false')
    assert.equal(await localVideo.evaluate(video=>video.paused&&video.srcObject===null),true)
    assert.equal(await a.evaluate(()=>window.testVideo.readyState),'live')
    await a.getByText('미리보기 꺼짐',{exact:true}).waitFor()
    await a.getByLabel('영상 송출 통계').getByText('송출 중',{exact:true}).waitFor()
    await b.waitForFunction(time=>document.querySelector('.remote-video')?.currentTime>time+0.3,before)
    await preview.click()
    await a.waitForFunction(()=>{
      const video=document.querySelector('#local')
      return video?.srcObject?.getVideoTracks()[0]===window.testVideo && video.currentTime>0.1
    })
    assert.equal(await preview.getAttribute('aria-checked'),'true')
    await localVideo.dispose()
    console.log('local preview detaches and restarts without interrupting the remote stream')
  }
  await click(b,'#share');await watch(a)
  if(!real){
    const third=await client('chrome')
    await watch(third)
    await click(b,'.mute-control')
    assert.equal(await third.locator('.remote-audio').evaluate(el=>el.muted),false)
    await play(third)
    const previous=await b.evaluate(()=>{
      const ws=window.labSockets.find(s=>s.readyState===1)
      const n=window.labSockets.length
      ws.close(4100,'test interruption')
      return n
    })
    await b.waitForFunction(n=>window.labSockets.slice(n).some(s=>s.readyState===1),previous)
    await b.waitForFunction(()=>document.querySelector('#connection')?.textContent==='연결됨')
    await play(b)
    assert.equal(await b.locator('.remote-audio').evaluate(el=>el.muted),true)
    await click(b,'[data-watch]')
    await b.locator('.remote-video').waitFor({state:'detached'})
    await watch(b)
    assert.equal(await b.locator('.remote-audio').evaluate(el=>el.muted),true,'mute lost on resubscribe')
    await click(b,'.mute-control')
    await click(third,'#leave')
  }
  if(real){
    await a.waitForFunction(()=>parseFloat(document.querySelectorAll('#stats b')[2].textContent)>0)
    await a.screenshot({path:'.runtime/live.png'})
    const load=promisify(execFile)('powershell.exe',['-NoProfile','-Command',
      "$env:PSModulePath = \"$PSHOME\\Modules;\" + $env:PSModulePath; $cpu=(Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter \"Name='_Total'\").PercentProcessorTime; $gpu=(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Measure-Object UtilizationPercentage -Maximum).Maximum; Write-Output \"CPU total $cpu%, busiest process GPU engine $gpu%\""
    ],{windowsHide:true}).catch(()=>null)
    await Promise.all([frequencies(a,true),frequencies(b,true)])
    for(const p of [a,b]){
      console.log(p===a?'Edge -> Chrome':'Chrome -> Edge',await p.locator('#stats').innerText())
      await frequencies(p)
    }
    console.log((await load)?.stdout || 'system counters unavailable')
  }
  for(const p of [a,b]){
    assert.equal(await p.locator('#local').evaluate(v=>v.muted),true)
    await click(p,'.mute-control')
    assert.equal(await p.locator('.remote-audio').evaluate(v=>v.muted),true)
    await click(p,'.mute-control')
    assert.equal(await p.locator('.remote-audio').evaluate(v=>v.muted),false)
  }
  console.log('bidirectional decode, audio playback, mute OK')
  if(!real){
    await a.evaluate(()=>window.testVideo.dispatchEvent(new Event('ended')))
    await b.locator('[data-watch]').waitFor({state:'detached'})
    await a.locator('#share').waitFor()
    for(let i=0;i<3;i++){
      await a.evaluate(x=>{window.unsafe=x===1;window.appTest=x===2},i)
      await click(a,'#share')
      await a.locator('#local').waitFor()
      assert.equal(await a.getByRole('dialog',{name:'창 소리 분리 확인'}).count(),0)
      await watch(b,i===0)
      assert.equal(await b.locator('audio').count(),i===0?1:0)
      await click(a,'#stop')
      await b.locator('[data-watch]').waitFor({state:'detached'})
      await b.locator('.remote-video').waitFor({state:'detached'})
      assert.equal(await b.locator('audio').count(),0)
      await play(a)
    }
    console.log('cancel, source ended, 3 restarts, monitor and unverified window audio excluded OK')
  }
  await click(b,'#leave')
  await a.locator('.remote-video').waitFor({state:'detached'})
  await click(a,'#leave')
  console.log('PASS',real?'native tab':'synthetic input','over LiveKit')
} catch(e){
  for(const br of browsers)for(const p of br.contexts().flatMap(c=>c.pages()))console.error((await p.locator('body').innerText().catch(()=>'' )).slice(0,400))
  throw e
}finally{await Promise.all(browsers.map(b=>b.close()))}

