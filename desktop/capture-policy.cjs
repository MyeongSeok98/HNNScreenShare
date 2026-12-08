const roomCode = /^[a-f0-9]{32}$/
const roomPath = /^\/r\/([a-f0-9]{32})\/?$/

function allowedPage(value, origin) {
  const url = URL.parse(value)
  return !!url && url.origin === origin && !url.username && !url.password &&
    (url.pathname === '/' || roomPath.test(url.pathname))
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

module.exports = { allowedPage, parseInvite, parseWindowSource }
