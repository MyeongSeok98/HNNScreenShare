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
  assert.equal(captureOptions(60).windowAudio,'window')
})
test('music and game sounds are not passed through speech noise suppression',()=>{
  assert.deepEqual(captureOptions(30).audio,{echoCancellation:false,noiseSuppression:false,autoGainControl:false})
})
test('prefers starting with app audio enabled and excludes system audio',()=>{
  for(const fps of [30,60]){
    const options=captureOptions(fps)
    assert.equal(options.audioSelection,'preferred')
    assert.equal(options.windowAudio,'window')
    assert.equal(options.systemAudio,'exclude')
  }
})
function source(label='Application Audio'){
  const make=(kind:string,label:string)=>Object.assign(new EventTarget(),{
    kind,label,readyState:'live',stop(){this.readyState='ended'},getSettings:()=>({displaySurface:'window'})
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
  assert.equal(session.audioStatus,'system-audio')
  video.dispatchEvent(new Event('ended'))
  await session.stop()
  assert.deepEqual(events,['video','off:video','ended'])
  assert.equal(video.readyState,'ended')
})
test('partial failure rolls back video and stops all capture',async()=>{
  const {stream,video,audio}=source()
  const removed:string[]=[]
  await assert.rejects(publishCapture(stream,async track=>{
    if(track.kind==='audio')throw Error('offline')
  },async track=>{removed.push(track.kind)},()=>{},undefined,async()=>true),/offline/)
  assert.ok(removed.includes('video'))
  assert.equal(video.readyState,'ended')
  assert.equal(audio.readyState,'ended')
})
test('no transmission before local window check and no audio when it fails',async()=>{
  const {stream,audio}=source()
  const events:string[]=[]
  const s=await publishCapture(stream,async t=>{events.push(t.kind)},async()=>{},()=>{},undefined,async t=>{
    assert.equal(t.label,'Application Audio')
    assert.deepEqual(events,[])
    return false
  })
  assert.equal(audio.readyState,'ended')
  assert.equal(s.audioStatus,'unverified')
  assert.deepEqual(events,['video'])
  await s.stop()
})
test('video-only sharing distinguishes a missing browser audio track',async()=>{
  const {stream,video}=source()
  stream.getAudioTracks=()=>[]
  stream.getTracks=()=>[video as unknown as MediaStreamTrack]
  const result=await publishCapture(stream,async()=>{},async()=>{},()=>{})
  assert.equal(result.audioStatus,'no-track')
  await result.stop()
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
