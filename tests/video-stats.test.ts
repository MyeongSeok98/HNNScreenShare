import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeVideo } from '../src/video-stats.ts'

test('upload measures all active simulcast layers and shows the largest active resolution',()=>{
  const last=[
    {id:'q',timestamp:1000,bytes:1000,width:640,height:360},
    {id:'f',timestamp:1000,bytes:10000,width:1920,height:1080},
  ]
  const now=[
    {id:'q',timestamp:2000,bytes:41000,width:640,height:360,fps:15},
    {id:'f',timestamp:2000,bytes:210000,width:1920,height:1080,fps:30},
  ]
  assert.deepEqual(summarizeVideo(now,last),{
    bitrate:1_920_000, width:1920, height:1080, fps:30, activeLayers:2, loss:undefined,
  })
  const paused=now.map(s=>({...s,timestamp:3000,bytes:s.id==='q'?81000:s.bytes}))
  assert.deepEqual(summarizeVideo(paused,now),{
    bitrate:320_000, width:640, height:360, fps:15, activeLayers:1, loss:undefined,
  })
})

test('receiver does not show a false zero before measuring, or a bitrate spike after reset',()=>{
  const report={id:'in',timestamp:1000,bytes:80000,width:1280,height:720,fps:26,packetsReceived:200,packetsLost:2}
  assert.equal(summarizeVideo([report],[]).bitrate,undefined)
  const down={...report,timestamp:2000,bytes:1000,packetsLost:-1}
  assert.equal(summarizeVideo([down],[report]).bitrate,undefined)
  assert.equal(summarizeVideo([down],[report]).loss,0)
  assert.equal(summarizeVideo([report],[]).width,1280)
})
