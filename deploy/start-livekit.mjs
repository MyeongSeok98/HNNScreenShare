import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const key = process.env.LIVEKIT_API_KEY
const secret = process.env.LIVEKIT_API_SECRET
if (!/^[A-Za-z0-9_-]+$/.test(key ?? '') || !secret || secret.length < 32 || /\s/.test(secret)) {
  throw Error('Set the LiveKit key and a secret of at least 32 non-whitespace characters')
}

const binary = process.env.LIVEKIT_SERVER_BINARY ?? (process.platform === 'win32'
  ? fileURLToPath(new URL('../.runtime/livekit-server.exe', import.meta.url))
  : 'livekit-server')
const config = fileURLToPath(new URL('./livekit.yaml', import.meta.url))
const sfu = spawn(binary, ['--config', config], {
  windowsHide:true,
  stdio:'inherit',
  env:{ ...process.env, LIVEKIT_KEYS:key + ': ' + JSON.stringify(secret) },
})
sfu.on('error', error => {
  console.error('LiveKit 실행 실패', error.message)
  process.exitCode = 1
})
sfu.on('exit', (code, signal) => {
  if (!signal) process.exitCode = code ?? 1
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => sfu.kill(signal))
}
