import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { AccessToken, TrackSource } from 'livekit-server-sdk'
import { createRooms, labRoom } from './rooms.mjs'

const staticRoot = fileURLToPath(new URL('../dist/', import.meta.url))
const input = (value, max) => typeof value === 'string' && value.trim().length <= max ? value.trim() : ''
const digest = value => createHash('sha256').update(value).digest()

export function createApp({
  key, secret, roomService, idleSeconds, signalUrl = 'ws://127.0.0.1:7880',
  publicOrigin, createCode,
}) {
  const publicDeployment = publicOrigin !== undefined
  const publicUrl = publicDeployment ? URL.parse(publicOrigin) : null
  if (publicDeployment) {
    if (publicUrl?.protocol !== 'https:' || publicUrl.origin !== publicOrigin) {
      throw Error('HNNSHARE_PUBLIC_ORIGIN must be an HTTPS origin with no trailing slash')
    }
    const signal = URL.parse(signalUrl)
    if (signal?.protocol !== 'wss:' || signal.username || signal.password || signal.search || signal.hash) {
      throw Error('LIVEKIT_URL must be a WSS endpoint')
    }
    if (typeof createCode !== 'string' || createCode.length < 16 || createCode.length > 128) {
      throw Error('HNNSHARE_CREATE_CODE must contain 16–128 characters')
    }
  }
  const codeDigest = publicDeployment ? digest(createCode) : null
  const app = express()
  const rooms = roomService && createRooms(roomService, idleSeconds)
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    // Restrict Host as well as Origin to block DNS rebinding into the test room.
    const allowedHosts = publicUrl ? [publicUrl.host] :
      ['127.0.0.1:' + req.socket.localPort, 'localhost:' + req.socket.localPort]
    if (!allowedHosts.includes(req.headers.host)) {
      return res.sendStatus(403)
    }
    res.set('Permissions-Policy', 'camera=(), microphone=(), display-capture=(self)')
    res.set('Content-Security-Policy', "frame-ancestors 'none'")
    res.set('Referrer-Policy', 'no-referrer')
    if (publicDeployment) res.set('Strict-Transport-Security', 'max-age=86400')
    next()
  })
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const origin = publicOrigin ?? 'http://' + req.headers.host
    if (req.method === 'POST' && (req.get('origin') !== origin || !req.is('application/json'))) {
      return res.sendStatus(403)
    }
    next()
  }, express.json({ limit: '2kb' }))

  async function credentials(room, name) {
    const identity = randomUUID()
    const access = new AccessToken(key, secret, {
      identity, name: name || '참여자 ' + identity.slice(0, 4), ttl: '5m',
    })
    access.addGrant({
      room, roomJoin: true, canSubscribe: true, canPublish: true,
      canPublishData: false,
      canPublishSources: [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
    })
    return { url: signalUrl, token: await access.toJwt() }
  }
  app.get('/api/config', (_req, res) => res.json({ publicDeployment }))
  if (!publicDeployment) app.post('/api/token', async (req, res) => {
    await rooms?.ensureLab()
    res.json(await credentials(labRoom, input(req.body?.name, 24)))
  })
  app.post('/api/rooms', async (req, res) => {
    if (codeDigest && (typeof req.body?.createCode !== 'string' ||
        !timingSafeEqual(digest(req.body.createCode), codeDigest))) {
      return res.sendStatus(403)
    }
    const title = input(req.body?.title, 40)
    const name = input(req.body?.name, 24)
    if (!title || !name) return res.sendStatus(400)
    if (!rooms) return res.sendStatus(503)
    const room = await rooms.create(title)
    res.status(201).json({ room, ...await credentials(room.code, name) })
  })
  app.get('/api/rooms/:code', async (req, res) => {
    if (!rooms) return res.sendStatus(503)
    const room = await rooms.get(req.params.code)
    if (!room) return res.sendStatus(404)
    res.json({ room })
  })
  app.post('/api/rooms/:code/join', async (req, res) => {
    const name = input(req.body?.name, 24)
    if (!name) return res.sendStatus(400)
    if (!rooms) return res.sendStatus(503)
    const room = await rooms.get(req.params.code)
    if (!room) return res.sendStatus(404)
    res.json({ room, ...await credentials(room.code, name) })
  })
  if (publicDeployment) {
    app.use('/assets', express.static(join(staticRoot, 'assets'), { index:false }))
    app.get(['/pretendard.woff2', '/OFL.txt'], (req, res) => res.sendFile(req.path.slice(1), { root:staticRoot }))
  } else {
    app.use(express.static(staticRoot))
    app.get('/lab', (_req, res) => res.sendFile('index.html', { root:staticRoot }))
  }
  app.get(['/', '/r/:code'], (_req, res) => res.sendFile('index.html', { root:staticRoot }))
  app.use('/api', (err, _req, res, next) => {
    if (res.headersSent) return next(err)
    if (err.status >= 400 && err.status < 500) return res.sendStatus(err.status)
    console.error('Room API failed:', err.message)
    res.sendStatus(503)
  })
  return app
}

