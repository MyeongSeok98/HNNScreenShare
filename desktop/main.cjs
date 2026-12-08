const { app, BrowserWindow, desktopCapturer, ipcMain, Menu, session } = require('electron')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { allowedPage, parseInvite, parseWindowSource } = require('./capture-policy.cjs')

const origin = process.env.HNNSHARE_DESKTOP_ORIGIN || 'https://hnnshare.duckdns.org'
const publicUrl = URL.parse(origin)
if (publicUrl?.protocol !== 'https:' || publicUrl.origin !== origin) {
  throw Error('HNNSHARE_DESKTOP_ORIGIN must be an HTTPS origin')
}
const audioExe = path.join(__dirname, 'audio', 'dist', 'HNNShare.Audio.exe')
const appPermissions = new Set(['display-capture', 'clipboard-sanitized-write', 'fullscreen'])
let mainWindow, promptWindow, pending, recording
let selecting = false
const trace = (event, details) => {
  if (process.env.HNNSHARE_DESKTOP_DEBUG === '1') console.error('[HNNShare]', event, details)
}

function fromApp(event) {
  const web = mainWindow?.webContents
  return event.sender === web && event.senderFrame === web?.mainFrame &&
    !!event.senderFrame && allowedPage(event.senderFrame.url, origin)
}

function stopCapture(id) {
  if (!id || pending?.id === id) pending = undefined
  if (!recording || (id && recording.id !== id)) return
  const active = recording
  recording = undefined
  active.child.kill()
}

function startAudio(event) {
  const selected = pending
  if (!fromApp(event) || !selected || selected.frame !== event.senderFrame || Date.now() > selected.expires) return null
  pending = undefined
  stopCapture()
  const child = spawn(audioExe, [selected.handle, String(process.pid)], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  recording = { id: selected.id, child }

  return new Promise(resolve => {
    let ready = false
    let status = ''
    let leftover = Buffer.alloc(0)
    const timeout = setTimeout(() => {
      stopCapture(selected.id)
      resolve(null)
    }, 5000)

    function notify(channel, data) {
      const frame = selected.frame
      if (!frame.detached && frame === mainWindow?.webContents.mainFrame &&
          allowedPage(frame.url, origin)) frame.send(channel, selected.id, data)
    }

    child.stderr.on('data', chunk => {
      if (ready || recording?.id !== selected.id) return
      status = (status + chunk.toString('utf8')).slice(-1024)
      if (!status.split(/\r?\n/).includes('READY')) return
      ready = true
      clearTimeout(timeout)
      resolve({ id: selected.id })
    })
    child.stdout.on('data', chunk => {
      if (!ready || recording?.id !== selected.id) return
      const data = leftover.length ? Buffer.concat([leftover, chunk]) : chunk
      const length = data.length - data.length % 8
      leftover = Buffer.from(data.subarray(length))
      if (length) notify('capture:pcm', Uint8Array.from(data.subarray(0, length)))
    })
    function finished() {
      clearTimeout(timeout)
      if (recording?.id === selected.id) recording = undefined
      if (ready) notify('capture:ended')
      else resolve(null)
    }
    child.once('error', finished)
    child.once('close', finished)
  })
}

function prompt(mode, sources = []) {
  if (promptWindow || !mainWindow || mainWindow.isDestroyed()) return Promise.resolve(null)
  const modal = new BrowserWindow({
    parent: mainWindow, modal: true, show: false, resizable: false, autoHideMenuBar: true,
    width: mode === 'capture' ? 580 : 470, height: mode === 'capture' ? 490 : 245,
    title: mode === 'capture' ? '공유할 앱 선택' : '초대 링크로 입장',
    webPreferences: { preload: path.join(__dirname, 'prompt-preload.cjs'), sandbox: true },
  })
  promptWindow = modal
  const web = modal.webContents
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', event => event.preventDefault())
  modal.once('ready-to-show', () => modal.show())

  return new Promise(resolve => {
    let choice = null
    web.ipc.handle('prompt:options', () => ({
      mode,
      sources: sources.map(({ id, name }) => ({ id, name })),
    }))
    web.ipc.handle('prompt:submit', (_event, input) => {
      if (input === null) {
        modal.close()
        return true
      }
      const valid = mode === 'capture' ? sources.find(source => source.id === input) : parseInvite(input, origin)
      if (!valid) return false
      choice = valid
      setImmediate(() => { if (!modal.isDestroyed()) modal.close() })
      return true
    })
    modal.once('closed', () => {
      promptWindow = undefined
      resolve(choice)
    })
    modal.loadFile(path.join(__dirname, 'prompt.html')).catch(() => modal.close())
  })
}

async function selectWindow(request, callback) {
  const frame = request.frame
  trace('capture request', { hasGesture:request.userGesture, video:request.videoRequested,
    audio:request.audioRequested, origin:request.securityOrigin, isTop:frame === mainWindow?.webContents.mainFrame })
  if (!request.userGesture || !request.videoRequested || request.audioRequested || selecting ||
      URL.parse(request.securityOrigin)?.origin !== origin || !frame || frame !== mainWindow?.webContents.mainFrame ||
      !allowedPage(frame.url, origin)) {
    callback(null)
    return
  }
  selecting = true
  try {
    const ownHandles = new Set(BrowserWindow.getAllWindows().map(window =>
      window.getNativeWindowHandle().readBigInt64LE(0).toString()))
    const sources = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }))
      .filter(source => {
        const handle = parseWindowSource(source.id)
        return handle && !ownHandles.has(handle) && source.name.trim()
      })
    const choice = await prompt('capture', sources)
    if (!choice || frame.detached || frame !== mainWindow?.webContents.mainFrame ||
        !allowedPage(frame.url, origin)) {
      if (!frame.detached) callback(null)
      return
    }
    stopCapture()
    pending = { id: randomUUID(), handle: parseWindowSource(choice.id), frame, expires: Date.now() + 10000 }
    callback({ video: choice })
  } catch {
    stopCapture()
    if (!frame.detached) callback(null)
  } finally {
    selecting = false
  }
}

function openInvite(url) {
  const invite = parseInvite(url, origin)
  if (invite && mainWindow && !mainWindow.isDestroyed()) void mainWindow.loadURL(invite).catch(() => {})
}

app.whenReady().then(() => {
  const appSession = session.fromPartition('persist:hnnshare')
  appSession.setPermissionCheckHandler((web, permission, requestOrigin, details) => {
    if (permission === 'display-capture') trace('permission check', { requestOrigin, main:details.isMainFrame })
    return web === mainWindow?.webContents && appPermissions.has(permission) &&
      URL.parse(requestOrigin)?.origin === origin && details.isMainFrame
  })
  appSession.setPermissionRequestHandler((web, permission, callback, details) => {
    if (permission === 'display-capture') trace('permission request',
      { allowedPage:allowedPage(details.requestingUrl, origin), main:details.isMainFrame })
    callback(web === mainWindow?.webContents && appPermissions.has(permission) &&
      details.isMainFrame && allowedPage(details.requestingUrl, origin))
  })
  appSession.setDisplayMediaRequestHandler(selectWindow)
  ipcMain.handle('capture:start-audio', startAudio)
  ipcMain.on('capture:discard-selection', event => {
    if (fromApp(event) && pending?.frame === event.senderFrame) pending = undefined
  })
  ipcMain.on('capture:stop-audio', (event, id) => {
    if (fromApp(event) && typeof id === 'string') stopCapture(id)
  })

  mainWindow = new BrowserWindow({
    title: 'HNNShare', width: 1360, height: 900, minWidth: 420, minHeight: 500,
    backgroundColor: '#101115',
    webPreferences: {
      session: appSession, preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  })
  const web = mainWindow.webContents
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  for (const eventName of ['will-navigate', 'will-redirect']) {
    web.on(eventName, (event, url) => { if (!allowedPage(url, origin)) event.preventDefault() })
  }
  web.on('did-start-navigation', (_event, details, isInPlace, isMainFrame) => {
    if (typeof details === 'string' ? isMainFrame && !isInPlace : details.isMainFrame && !details.isSameDocument) {
      stopCapture()
      promptWindow?.close()
    }
  })
  web.on('render-process-gone', () => stopCapture())
  mainWindow.once('closed', () => { stopCapture(); mainWindow = undefined })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '방', submenu: [
      { label: '초대 링크로 입장…', accelerator: 'Ctrl+L', click: async () => {
        const invite = await prompt('invite')
        if (invite && mainWindow) void mainWindow.loadURL(invite).catch(() => {})
      } },
      { label: '방 만들기 화면', click: () => { if (mainWindow) void mainWindow.loadURL(origin).catch(() => {}) } },
      { type: 'separator' },
      { label: '종료', role: 'quit' },
    ] },
  ]))
  const initial = process.argv.map(argument => parseInvite(argument, origin)).find(Boolean)
  if (initial) openInvite(initial)
  else void mainWindow.loadURL(origin).catch(() => {})
})

app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => stopCapture())
