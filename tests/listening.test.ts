import test from 'node:test'
import assert from 'node:assert/strict'
import { initialListening, updateListening, streamSound, isSilent } from '../src/listening.ts'

test('lifting master mute preserves per-screen mute and volume',()=>{
  let state=updateListening(initialListening,{type:'volume',id:'a',level:32})
  state=updateListening(state,{type:'volume',id:'b',level:52})
  state=updateListening(state,{type:'mute',id:'a'})
  state=updateListening(state,{type:'all'})
  assert.equal(isSilent(state, 'a'),true)
  assert.equal(isSilent(state, 'b'),true)
  assert.equal(isSilent(state, 'late'),true)
  state=updateListening(state,{type:'all'})
  assert.equal(isSilent(state, 'a'),true)
  assert.equal(isSilent(state, 'b'),false)
  assert.equal(streamSound(state, 'a').level,32)
  assert.equal(streamSound(state, 'b').level,52)
})

test('editing saved volume while muted does not lift either mute',()=>{
  let state=updateListening(initialListening,{type:'mute',id:'a'})
  state=updateListening(state,{type:'all'})
  state=updateListening(state,{type:'volume',id:'a',level:20})
  state=updateListening(state,{type:'volume',id:'b',level:35})
  assert.equal(isSilent(state, 'a'),true)
  assert.equal(isSilent(state, 'b'),true)
  state=updateListening(state,{type:'all'})
  assert.equal(isSilent(state, 'a'),true)
  assert.equal(isSilent(state, 'b'),false)
  assert.equal(streamSound(state, 'a').level,20)
})

test('an individual unmute at zero restores the last positive volume',()=>{
  let state=updateListening(initialListening,{type:'volume',id:'a',level:43})
  state=updateListening(state,{type:'volume',id:'a',level:0})
  assert.equal(isSilent(state, 'a'),true)
  state=updateListening(state,{type:'mute',id:'a'})
  assert.equal(streamSound(state, 'a').level,43)
  assert.equal(isSilent(state, 'a'),false)
  assert.equal(streamSound(initialListening, 'a').level,70)
})
