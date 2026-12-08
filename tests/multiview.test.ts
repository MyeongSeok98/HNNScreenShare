import test from 'node:test'
import assert from 'node:assert/strict'
import { initialWatchLayout, visibleScreens, updateWatchLayout } from '../src/watch-layout.ts'

function three() {
  return ['a','b','c'].reduce((state,id)=>updateWatchLayout(state,{type:'toggle',id}),initialWatchLayout)
}

test('selecting a second screen preserves the first and toggling removes only that screen',()=>{
  const state=three()
  assert.deepEqual(visibleScreens(state),['a','b','c'])
  assert.deepEqual(visibleScreens(updateWatchLayout(state,{type:'toggle',id:'b'})),['a','c'])
})

test('theater keeps the selection while showing only main and small screens',()=>{
  let state=updateWatchLayout(three(),{type:'mode',mode:'theater'})
  assert.deepEqual(visibleScreens(state),['a','b'])
  state=updateWatchLayout(state,{type:'cycle'})
  assert.deepEqual(visibleScreens(state),['a','c'])
  assert.deepEqual(visibleScreens(updateWatchLayout(state,{type:'mode',mode:'focus'})),['a','b','c'])
  assert.deepEqual(visibleScreens(updateWatchLayout(state,{type:'cycle'})),['a','b'])
})

test('pinning a small screen switches the main and keeps the previous main as the small screen',()=>{
  let state=updateWatchLayout(three(),{type:'mode',mode:'theater'})
  state=updateWatchLayout(state,{type:'pin',id:'b'})
  assert.deepEqual(visibleScreens(state),['b','a'])
  state=updateWatchLayout(state,{type:'mode',mode:'focus'})
  assert.deepEqual(visibleScreens(state),['b','a','c'])
  assert.deepEqual(visibleScreens(updateWatchLayout(state,{type:'pin',id:'b'})),['a','b','c'])
})

test('finished shares are pruned and the next available screen fills an empty slot',()=>{
  let state=updateWatchLayout(three(),{type:'mode',mode:'theater'})
  state=updateWatchLayout(state,{type:'pin',id:'b'})
  assert.equal(updateWatchLayout(state,{type:'available',ids:['a','b','c','d']}),state)
  state=updateWatchLayout(state,{type:'available',ids:['a','c','d']})
  assert.deepEqual(visibleScreens(state),['a','c'])
  state=updateWatchLayout(state,{type:'available',ids:['d']})
  assert.deepEqual(visibleScreens(state),[])
})
