import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { RoomServiceClient } from 'livekit-server-sdk'
import { createApp } from './app.mjs'
import { startDiagnosticsRuntime } from './diagnostics-runtime.mjs'

const exe = fileURLToPath(new URL('../.runtime/livekit-server.exe', import.meta.url))
if (!existsSync(exe)) throw Error('먼저 npm run setup을 실행하세요.')
const key = 'sideby' + randomBytes(6).toString('hex')
const secret = randomBytes(32).toString('hex')
function port(name, fallback) {
  const n = Number(process.env[name] ?? fallback)
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw Error('Invalid ' + name)
  return n
}
const webPort = port('SIDEBY_PORT', 5173)
const adminPort = port('SIDEBY_ADMIN_PORT', 5182)
const rtcPort = port('SIDEBY_LIVEKIT_PORT', 7880)
const udpPort = port('SIDEBY_UDP_PORT', 7882)
if (new Set([webPort, adminPort, rtcPort, udpPort]).size !== 4) throw Error('HNNShare ports must be distinct')
const signalOrigin = 'http://127.0.0.1:' + rtcPort
const signalUrl = 'ws://127.0.0.1:' + rtcPort
const idleSeconds = Number(process.env.SIDEBY_ROOM_TTL_SECONDS ?? 600)
if (!Number.isInteger(idleSeconds) || idleSeconds < 1) throw Error('Invalid SIDEBY_ROOM_TTL_SECONDS')
const roomService = new RoomServiceClient(signalOrigin, key, secret)
const config = `port: ${rtcPort}
bind_addresses: ["127.0.0.1"]
room:
  auto_create: false
rtc:
  node_ip: 127.0.0.1
  enable_loopback_candidate: true
  ips:
    includes: ["127.0.0.1/32"]
  tcp_port: 0
  udp_port: ${udpPort}
logging:
  level: warn
keys:
  ${key}: ${secret}
`
const sfu = spawn(exe, [], { windowsHide: true, stdio: 'inherit',
  env: { ...process.env, LIVEKIT_CONFIG: config } })
let http, diagnosticsRuntime, closing = false
function shutdown(code) {
  if (closing) return
  closing = true
  process.exitCode = code
  http?.close()
  http?.closeAllConnections()
  diagnosticsRuntime?.close()
  sfu.kill()
}
sfu.on('error', err => { console.error(err.message); shutdown(1) })
sfu.on('exit', () => {
  if (!closing) { console.error('LiveKit 서버가 종료됐어요. 사용 중인 포트를 확인하세요.', rtcPort, udpPort); shutdown(1) }
})
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => shutdown(0))
for (let i=0; i<80 && !closing; i++) {
  await delay(150)
  const res = await fetch(signalOrigin + '/', {signal: AbortSignal.timeout(500)}).catch(()=>null)
  if (res?.ok && !closing) {
    diagnosticsRuntime = startDiagnosticsRuntime({ secret, port: adminPort, databasePath: ':memory:' })
    http = createApp({key,secret,roomService,signalUrl,idleSeconds,diagnostics:diagnosticsRuntime.diagnostics}).listen(webPort, '127.0.0.1', () =>
      console.log('HNNShare   http://127.0.0.1:' + webPort + '   (Ctrl+C 종료)'))
    http.on('error', err => { console.error(err.message); shutdown(1) })
    break
  }
}
if (!http && !closing) { console.error('LiveKit 시작 시간 초과'); shutdown(1) }

