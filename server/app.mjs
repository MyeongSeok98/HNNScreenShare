import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { AccessToken, TrackSource } from 'livekit-server-sdk'
import { createRooms, labRoom } from './rooms.mjs'

const staticRoot = fileURLToPath(new URL('../dist/', import.meta.url))
const input = (value, max) => typeof value === 'string' && value.trim().length <= max ? value.trim() : ''
const roomPassword = value => typeof value === 'string' && value.length<=64 && value.trim() ? value : ''

function limitRequests(max) {
  const clients = new Map()
  let sweep = 0
  return (req,res,next) => {
    const now = Date.now()
    if (now>=sweep) {
      for (const [ip,entry] of clients) if (entry.until<=now) clients.delete(ip)
      sweep = now+60_000
    }
    const ip = req.ip
    let entry = clients.get(ip)
    if (!entry || entry.until<=now) {
      entry = { count:0,until:now+60_000 }
      clients.set(ip,entry)
    }
    if (++entry.count > max) {
      res.set('Retry-After',String(Math.ceil((entry.until-now)/1000))).sendStatus(429)
    } else next()
  }
}

export function createApp({
  key, secret, roomService, idleSeconds, signalUrl = 'ws://127.0.0.1:7880',
  publicOrigin, diagnostics,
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
  }
  const app = express()
  if (publicDeployment) app.set('trust proxy','loopback')
  const rooms = roomService && createRooms(roomService, idleSeconds,secret)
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
  })
  if (diagnostics) app.post('/api/telemetry', express.json({ limit: '32kb' }), (req, res) => {
    const authorization = req.get('authorization')
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined
    res.sendStatus(diagnostics.submit(token, req.body?.samples))
  })
  app.use('/api', express.json({ limit: '2kb' }))

  async function credentials(room, name) {
    const identity = randomUUID()
    const access = new AccessToken(key, secret, {
      identity, name: name || '참여자 ' + identity.slice(0, 4), ttl: '5m',
    })
    access.addGrant({
      room, roomJoin: true, canSubscribe: true, canPublish: true, canUpdateOwnMetadata:true,
      canPublishData: false,
      canPublishSources: [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
    })
    return { url: signalUrl, token: await access.toJwt(),
      ...(diagnostics && { diagnosticsToken: diagnostics.issueToken(room, identity) }) }
  }
  app.get('/api/config', (_req, res) => res.json({ publicDeployment }))
  if (!publicDeployment) app.post('/api/token', async (req, res) => {
    await rooms?.ensureLab()
    res.json(await credentials(labRoom, input(req.body?.name, 24)))
  })
  app.get('/api/rooms', limitRequests(45), async (_req,res) => {
    if (!rooms) return res.sendStatus(503)
    res.json({ rooms:await rooms.list() })
  })
  app.post('/api/rooms', limitRequests(15), async (req, res) => {
    const title = input(req.body?.title, 40)
    const name = input(req.body?.name, 24)
    const password = roomPassword(req.body?.password)
    if (!title || !name || !password) return res.sendStatus(400)
    if (!rooms) return res.sendStatus(503)
    const room = await rooms.create(title,password)
    res.status(201).json({ room, ...await credentials(room.code, name) })
  })
  app.post('/api/rooms/:id/enter', limitRequests(20), async (req,res) => {
    const name = input(req.body?.name,24)
    const password = roomPassword(req.body?.password)
    if (!name || !password) return res.sendStatus(400)
    if (!rooms) return res.sendStatus(503)
    const result = await rooms.enter(req.params.id,password)
    if (result.status) return res.sendStatus(result.status)
    res.json({ room:result.room,...await credentials(result.room.code,name) })
  })
  app.get('/api/rooms/:code', async (req, res) => {
    if (!rooms) return res.sendStatus(503)
    const room = await rooms.get(req.params.code)
    if (!room) return res.sendStatus(404)
    res.json({ room })
  })
  app.post('/api/rooms/:code/join', limitRequests(45), async (req, res) => {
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
  app.get(['/', '/rooms', '/rooms/:id', '/r/:code'], (_req, res) => res.sendFile('index.html', { root:staticRoot }))
  app.use('/api', (err, _req, res, next) => {
    if (res.headersSent) return next(err)
    if (err.status >= 400 && err.status < 500) return res.sendStatus(err.status)
    console.error('Room API failed:', err.message)
    res.sendStatus(503)
  })
  return app
}

