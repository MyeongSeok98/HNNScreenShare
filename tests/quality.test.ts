import test from 'node:test'
import assert from 'node:assert/strict'
import { requestedQuality, screenEncodings } from '../src/quality.ts'
import { initialWatchLayout } from '../src/watch-layout.ts'

test('auto quality follows layout, priority and fullscreen',()=>{
  const two={...initialWatchLayout,selected:['a','b']}
  assert.equal(requestedQuality({...two,selected:['a']},'a'),'high')
  assert.equal(requestedQuality(two,'a'),'medium')
  assert.equal(requestedQuality({...two,pinned:'a'},'a'),'high')
  const busy={...two,selected:['a','b','c','d','e']}
  assert.equal(requestedQuality(busy,'a'),'low')
  assert.equal(requestedQuality({...two,mode:'focus'},'a'),'high')
  assert.equal(requestedQuality({...two,mode:'focus'},'b'),'medium')
  assert.equal(requestedQuality({...two,mode:'theater'},'b'),'low')
  assert.equal(requestedQuality({...two,mode:'theater'},'b','auto','b'),'high')
  assert.equal(requestedQuality({...two,mode:'theater'},'b','low','b'),'low')
})

test('publish offers lower 360p and 720p renditions, respecting orientation and fps',()=>{
  const landscape=screenEncodings({width:1920,height:1080},60)
  assert.deepEqual(landscape.source,{maxBitrate:8_000_000,maxFramerate:60})
  assert.deepEqual(landscape.layers,[
    {width:640,height:360,maxBitrate:600_000,maxFramerate:15},
    {width:1280,height:720,maxBitrate:2_000_000,maxFramerate:30},
  ])
  const portrait=screenEncodings({width:720,height:1280},30)
  assert.equal(portrait.layers[1].width,480)
  assert.equal(portrait.layers[1].height,853)
  const tiny=screenEncodings({width:320,height:200},30)
  assert.equal(tiny.layers.length,0)
})
