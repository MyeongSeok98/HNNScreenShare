import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { TokenVerifier } from 'livekit-server-sdk'
import { createApp } from '../server/app.mjs'

const publicOrigin = 'https://share.example.test'
const signalUrl = 'wss://share.example.test'
const createCode = 'long-random-test-code'
const key = 'test-key'
const secret = 'o'.repeat(40)

async function publicApi(t) {
  const rooms = new Map()
  const roomService = {
    async createRoom(config) { rooms.set(config.name, config) },
    async listRooms(names) { return names.map(name => rooms.get(name)).filter(Boolean) },
  }
  const app = createApp({ key, secret, roomService, publicOrigin, signalUrl, createCode })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  return (path, { body, host = 'share.example.test', origin = publicOrigin, forwarded } = {}) =>
    new Promise((resolve, reject) => {
      const headers = { Host: host, Origin: origin }
      if (forwarded) headers['X-Forwarded-Host'] = forwarded
      if (body) headers['Content-Type'] = 'application/json'
      const req = request({ hostname:'127.0.0.1', port:server.address().port, path,
        method:body ? 'POST' : 'GET', headers }, async response => {
        try {
          let data = ''
          for await (const chunk of response) data += chunk
          resolve({ status:response.statusCode, data, headers:response.headers })
        } catch (error) { reject(error) }
      })
      req.on('error', reject)
      req.end(body && JSON.stringify(body))
    })
}

test('public room creation needs a code, while invited participants get scoped WSS credentials', async t => {
  const api = await publicApi(t)
  const config = await api('/api/config')
  assert.deepEqual(JSON.parse(config.data), { publicDeployment:true })
  const body = { title:'금요일 방', name:'방장' }
  assert.equal((await api('/api/rooms', { body })).status, 403)
  assert.equal((await api('/api/rooms', { body:{ ...body, createCode:'wrong' } })).status, 403)
  const created = await api('/api/rooms', { body:{ ...body, createCode } })
  assert.equal(created.status, 201)
  const { room } = JSON.parse(created.data)
  const joined = await api('/api/rooms/'+room.code+'/join', { body:{ name:'친구' } })
  assert.equal(joined.status, 200)
  assert.equal(joined.headers['cache-control'], 'no-store')
  const { url, token } = JSON.parse(joined.data)
  assert.equal(url, signalUrl)
  const { video } = await new TokenVerifier(key, secret).verify(token)
  assert.equal(video.room, room.code)
  assert.deepEqual(video.canPublishSources, ['screen_share', 'screen_share_audio'])
  assert.equal(video.canPublishData, false)
})

test('public mode uses its configured HTTPS origin and removes the lab entry points', async t => {
  const api = await publicApi(t)
  const body = { title:'test', name:'test', createCode }
  assert.equal((await api('/api/config', { host:'other.test', forwarded:'share.example.test' })).status, 403)
  assert.equal((await api('/api/rooms', { body, origin:'http://share.example.test' })).status, 403)
  assert.equal((await api('/api/rooms', { body, origin:'https://other.example.test' })).status, 403)
  assert.equal((await api('/api/token', { body })).status, 404)
  assert.equal((await api('/lab')).status, 404)
  assert.equal((await api('/sample%2ehtml')).status, 404)
})

test('public setup fails closed for an insecure endpoint or absent room creation code', () => {
  assert.throws(() => createApp({ key, secret, publicOrigin:'http://share.example.test', signalUrl, createCode }), /HTTPS/)
  assert.throws(() => createApp({ key, secret, publicOrigin, signalUrl:'ws://share.example.test', createCode }), /WSS/)
  assert.throws(() => createApp({ key, secret, publicOrigin, signalUrl }), /HNNSHARE_CREATE_CODE/)
})
