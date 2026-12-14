import {test} from 'node:test'
import assert from 'node:assert/strict'
import {audioAllowed, captureOptions, publishCapture} from '../src/capture.ts'

test('only browser-confirmed app or tab audio matches its surface',()=>{
  assert.equal(audioAllowed('browser','Tab audio'),true)
  assert.equal(audioAllowed('window','Application Audio'),false)
  assert.equal(audioAllowed('window','Application Audio',true),true)
  assert.equal(audioAllowed('window','System Audio',true),false)
  for(const kind of ['window','monitor',undefined,'browser']){
    for(const label of ['System Audio',undefined,'','system','Application Audio (unknown)']){
      assert.equal(audioAllowed(kind,label),false)
    }
  }
  assert.equal(audioAllowed('monitor','Application Audio'),false)
  assert.equal(audioAllowed('window','Tab audio'),false)
  assert.equal(audioAllowed('browser','Application Audio'),false)
  assert.equal(captureOptions(30).systemAudio,'exclude')
  assert.equal(captureOptions(60).windowAudio,'exclude')
})
test('music and game sounds are not passed through speech noise suppression',()=>{
  assert.deepEqual(captureOptions(30).audio,{echoCancellation:false,noiseSuppression:false,autoGainControl:false})
})
test('prefers tab audio and excludes browser window and system audio',()=>{
  for(const fps of [30,60]){
    const options=captureOptions(fps)
    assert.equal(options.audioSelection,'preferred')
    assert.equal(options.windowAudio,'exclude')
    assert.equal(options.systemAudio,'exclude')
  }
})
function source(label='Application Audio',surface='window'){
  const make=(kind:string,label:string)=>Object.assign(new EventTarget(),{
    kind,label,readyState:'live',muted:true,stop(){this.readyState='ended'},getSettings:()=>({displaySurface:surface})
  })
  const video=make('video','test'), audio=make('audio',label)
  const stream={getVideoTracks:()=>[video],getAudioTracks:()=>[audio],getTracks:()=>[audio,video]}
  return {video,audio,stream:stream as unknown as MediaStream}
}
test('unsafe audio stops before any publish, source end cleans up exactly once',async()=>{
  const {stream,video,audio}=source('System Audio')
  const events:string[]=[]
  const session=await publishCapture(stream, async track=>{
    assert.equal(audio.readyState,'ended')
    events.push(track.kind)
  },async track=>{events.push('off:'+track.kind)},()=>{events.push('ended')})
  assert.equal((await session.audio).status,'system-audio')
  video.dispatchEvent(new Event('ended'))
  await session.stop()
  assert.deepEqual(events,['video','off:video','ended'])
  assert.equal(video.readyState,'ended')
})
test('audio publish failure keeps the video broadcasting',async()=>{
  const {stream,video,audio}=source('Tab audio','browser')
  const removed:string[]=[]
  const session=await publishCapture(stream,async track=>{
    if(track.kind==='audio')throw Error('offline')
  },async track=>{removed.push(track.kind)},()=>{})
  assert.equal((await session.audio).status,'unavailable')
  assert.deepEqual(removed,[])
  assert.equal(video.readyState,'live')
  assert.equal(audio.readyState,'ended')
  await session.stop()
  assert.deepEqual(removed,['video'])
})
test('unverified browser window audio is dropped without delaying video',async()=>{
  const {stream,audio}=source()
  const events:string[]=[]
  const s=await publishCapture(stream,async t=>{events.push(t.kind)},async()=>{},()=>{})
  assert.equal(audio.readyState,'ended')
  assert.equal((await s.audio).status,'unknown-source')
  assert.deepEqual(events,['video'])
  await s.stop()
})

test('the installed desktop bridge can still provide its window audio on the stream',async()=>{
  const {stream,audio}=source()
  const s=await publishCapture(stream,async()=>{},async()=>{},()=>{},undefined,{legacyDesktop:true})
  assert.equal((await s.audio).track,audio)
  await s.stop()
})
test('video-only sharing distinguishes a missing browser audio track',async()=>{
  const {stream,video}=source()
  stream.getAudioTracks=()=>[]
  stream.getTracks=()=>[video as unknown as MediaStreamTrack]
  const result=await publishCapture(stream,async()=>{},async()=>{},()=>{})
  assert.equal((await result.audio).status,'no-track')
  await result.stop()
})

test('a silent tab track is published without waiting for sound',async()=>{
  const {stream,audio}=source('Tab audio','browser')
  const events:string[]=[]
  const s=await publishCapture(stream,async t=>{events.push(t.kind)},async()=>{},()=>{})
  assert.equal((await s.audio).track,audio)
  assert.deepEqual(events,['video','audio'])
  await s.stop()
})

test('video starts before native audio is ready and a late track is stopped on cancellation',async()=>{
  const {stream:sourceStream,video,audio}=source()
  const stream={ ...sourceStream, getTracks:()=>[video], getAudioTracks:()=>[] } as unknown as MediaStream
  const deferred=Promise.withResolvers<MediaStreamTrack | undefined>()
  const events:string[]=[]
  const s=await publishCapture(stream,async t=>{events.push(t.kind)},async t=>{events.push('off:'+t.kind)},
    ()=>{},undefined,{desktopAudio:deferred.promise})
  assert.deepEqual(events,['video'])
  await s.stop()
  assert.equal(audio.readyState,'live')
  deferred.resolve(audio as unknown as MediaStreamTrack)
  assert.equal((await s.audio).status,'ended')
  assert.equal(audio.readyState,'ended')
  assert.deepEqual(events,['video','off:video'])
})

test('a prepared silent native track joins the existing broadcast after video',async()=>{
  const {stream:sourceStream,video,audio}=source()
  const stream={ ...sourceStream, getTracks:()=>[video], getAudioTracks:()=>[] } as unknown as MediaStream
  const deferred=Promise.withResolvers<MediaStreamTrack | undefined>()
  const events:string[]=[]
  const s=await publishCapture(stream,async t=>{events.push(t.kind)},async t=>{events.push('off:'+t.kind)},
    ()=>{},undefined,{desktopAudio:deferred.promise})
  assert.deepEqual(events,['video'])
  deferred.resolve(audio as unknown as MediaStreamTrack)
  assert.equal((await s.audio).track,audio)
  assert.equal(audio.muted,true)
  assert.deepEqual(events,['video','audio'])
  await s.stop()
  assert.equal(audio.readyState,'ended')
  assert.deepEqual(events,['video','audio','off:video','off:audio'])
})
test('window closes during video publish without orphaned track or later audio',async()=>{
  const {stream,video,audio}=source()
  const events:string[]=[]
  await assert.rejects(publishCapture(stream,async track=>{
    events.push(track.kind);video.dispatchEvent(new Event('ended'))
  },async track=>{events.push('off:'+track.kind)},()=>{}))
  assert.deepEqual(events,['video','off:video'])
  assert.equal(audio.readyState,'ended')
})
