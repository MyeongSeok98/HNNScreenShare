import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createApp} from '../server/app.mjs'
import {TokenVerifier} from 'livekit-server-sdk'

test('only same-origin users receive a fresh screen-only test room token', async t=>{
  const key='test-key',secret='1'.repeat(40)
  const server=createApp({key,secret}).listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const request=(from)=>fetch(origin+'/api/token',{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify({room:'override',name:'test'})})
  assert.equal((await request('https://other.example')).status,403)
  assert.equal((await request('null')).status,403)
  const verifier=new TokenVerifier(key,secret)
  async function token(){
    const res=await request(origin)
    assert.equal(res.status,200)
    assert.equal(res.headers.get('cache-control'),'no-store')
    const {url,token}=await res.json()
    assert.equal(url,'ws://127.0.0.1:7880')
    return verifier.verify(token)
  }
  const first=await token(),second=await token()
  assert.notEqual(first.sub,second.sub)
  assert.equal(first.video.room,'sideby-lab')
  assert.equal(first.video.roomJoin,true)
  assert.equal(first.video.canSubscribe,true)
  assert.equal(first.video.canPublishData,false)
  assert.deepEqual(first.video.canPublishSources,['screen_share','screen_share_audio'])
  assert.ok(first.exp-Date.now()/1000<=301)
})

