const roomCode = /^[a-f0-9]{32}$/
const roomPath = /^\/r\/([a-f0-9]{32})\/?$/
const lobbyPath = /^\/rooms(?:\/(?:new|[a-f0-9]{32}))?\/?$/

function allowedPage(value, origin) {
  const url = URL.parse(value)
  return !!url && url.origin === origin && !url.username && !url.password &&
    (url.pathname === '/' || lobbyPath.test(url.pathname) || roomPath.test(url.pathname))
}

function parseInvite(value, origin) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (roomCode.test(text)) return origin + '/r/' + text
  const url = URL.parse(text)
  if (!url || url.username || url.password || url.search || url.hash) return null
  const code = url.origin === origin ? roomPath.exec(url.pathname)?.[1] :
    url.protocol === 'hnnshare:' && url.host === 'join' ? url.pathname.slice(1) : ''
  return roomCode.test(code ?? '') ? origin + '/r/' + code : null
}

function parseWindowSource(id) {
  return /^window:([1-9]\d{0,17}):0$/.exec(id)?.[1] ?? null
}

function nativeWindowAudio(id, platform, parentPid) {
  const windowId = parseWindowSource(id)
  if (!windowId) return null
  const args = [windowId, String(parentPid)]
  if (platform === 'win32') return { args, sampleRate: 44100 }
  // CGWindowID is a UInt32. Unlike Windows, the native BrowserWindow handle is an NSView pointer.
  if (platform === 'darwin' && Number(windowId) <= 0xffffffff) return { args, sampleRate: 48000 }
  return null
}

module.exports = { allowedPage, parseInvite, parseWindowSource, nativeWindowAudio }
