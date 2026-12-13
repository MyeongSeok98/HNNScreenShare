import { RoomServiceClient } from 'livekit-server-sdk'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.mjs'
import { startDiagnosticsRuntime } from './diagnostics-runtime.mjs'

const {
  HNNSHARE_PUBLIC_ORIGIN: publicOrigin,
  LIVEKIT_URL: signalUrl,
  LIVEKIT_API_URL: apiUrl,
  LIVEKIT_API_KEY: key,
  LIVEKIT_API_SECRET: secret,
} = process.env

if (!publicOrigin || !signalUrl || !key || !secret) {
  throw Error('Set HNNSHARE_PUBLIC_ORIGIN, LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET')
}

const mediaApi = URL.parse(apiUrl ?? signalUrl.replace(/^wss:/, 'https:'))
if (!mediaApi || (
  mediaApi.protocol !== 'https:' &&
  !(mediaApi.protocol === 'http:' && mediaApi.hostname === '127.0.0.1')
)) {
  throw Error('LIVEKIT_API_URL must use HTTPS or loopback HTTP')
}
const port = Number(process.env.HNNSHARE_PORT ?? 5180)
const adminPort = Number(process.env.HNNSHARE_ADMIN_PORT ?? 5181)
const idleSeconds = Number(process.env.SIDEBY_ROOM_TTL_SECONDS ?? 600)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid HNNSHARE_PORT')
if (!Number.isInteger(adminPort) || adminPort < 1024 || adminPort > 65535 || adminPort === port) throw Error('Invalid HNNSHARE_ADMIN_PORT')

const roomService = new RoomServiceClient(mediaApi.href, key, secret)
const runtime = startDiagnosticsRuntime({ secret, port: adminPort,
  databasePath: fileURLToPath(new URL('../.runtime/diagnostics.sqlite', import.meta.url)) })
const app = createApp({ key, secret, roomService, idleSeconds, publicOrigin, signalUrl,
  diagnostics: runtime.diagnostics })
const server = app.listen(port, '127.0.0.1', () => {
  console.log('HNNShare origin http://127.0.0.1:' + port + ' → ' + publicOrigin)
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close()
    server.closeAllConnections()
    runtime.close()
  })
}
