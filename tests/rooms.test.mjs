import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {TokenVerifier} from 'livekit-server-sdk'
import {createApp} from '../server/app.mjs'

async function api(t) {
  const key='test-key', secret='k'.repeat(40), rooms=new Map(), configs=[]
  const roomService={
    async createRoom(config) {
      configs.push(config)
      const value={name:config.name, metadata:config.metadata}
      rooms.set(config.name,value)
      return value
    },
    async listRooms(names) { return names.map(name=>rooms.get(name)).filter(Boolean) },
  }
  const app=createApp({key,secret,roomService})
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const post=(path,body,from=origin)=>fetch(origin+path,{
    method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)
  })
  return {origin,post,rooms,configs,verifier:new TokenVerifier(key,secret)}
}

test('random invites lead to distinct rooms with scoped screen-only tokens',async t=>{
  const {origin,post,configs,verifier}=await api(t)
  const create=async title=>{
    const res=await post('/api/rooms',{title,name:'방장'})
    assert.equal(res.status,201)
    assert.equal(res.headers.get('cache-control'),'no-store')
    return res.json()
  }
  const first=await create('금요일 게임'),second=await create('금요일 게임')
  assert.match(first.room.code,/^[a-f0-9]{32}$/)
  assert.notEqual(first.room.code,second.room.code)
  assert.equal(configs[0].emptyTimeout,600)
  assert.equal(configs[0].departureTimeout,600)
  const invite='/api/rooms/'+first.room.code
  const preview=await fetch(origin+invite)
  assert.equal(preview.headers.get('cache-control'),'no-store')
  assert.deepEqual(await preview.json(),{room:first.room})
  const join=await post(invite+'/join',{name:'친구',room:second.room.code})
  assert.equal(join.status,200)
  const friend=await verifier.verify((await join.json()).token)
  const owner=await verifier.verify(first.token)
  assert.equal(friend.name,'친구')
  assert.notEqual(friend.sub,owner.sub)
  assert.equal(friend.video.room,owner.video.room)
  assert.notEqual(friend.video.room,(await verifier.verify(second.token)).video.room)
  assert.deepEqual(friend.video.canPublishSources,['screen_share','screen_share_audio'])
  assert.equal(friend.video.canPublishData,false)
  assert.ok(friend.exp-Date.now()/1000<=301)
})

test('rejects invalid input, foreign origins and rooms that expired in LiveKit',async t=>{
  const {origin,post,rooms}=await api(t)
  assert.equal((await post('/api/rooms',{title:'A',name:'B'},'https://outside.example')).status,403)
  assert.equal((await post('/api/rooms',{title:' ',name:'B'})).status,400)
  assert.equal((await post('/api/rooms',{title:'A',name:'a'.repeat(25)})).status,400)
  assert.equal((await post('/api/rooms/sideby-lab/join',{name:'B'})).status,404)
  assert.equal((await post('/api/rooms/'+'a'.repeat(32)+'/join',{name:'B'})).status,404)
  const created=await (await post('/api/rooms',{title:'A',name:'B'})).json()
  rooms.clear()
  const path='/api/rooms/'+created.room.code
  assert.equal((await fetch(origin+path)).status,404)
  assert.equal((await post(path+'/join',{name:'B'})).status,404)
})

