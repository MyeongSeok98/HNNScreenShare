const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, session, systemPreferences } = require('electron')
const { execFile, spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { promisify } = require('node:util')
const { allowedPage, parseInvite, parseWindowSource, nativeWindowAudio } = require('./capture-policy.cjs')

const origin = process.env.HNNSHARE_DESKTOP_ORIGIN || 'https://hnnshare.duckdns.org'
const publicUrl = URL.parse(origin)
if (publicUrl?.protocol !== 'https:' || publicUrl.origin !== origin) {
  throw Error('HNNSHARE_DESKTOP_ORIGIN must be an HTTPS origin')
}
const isMac = process.platform === 'darwin'
const icon = app.isPackaged ? path.join(__dirname, 'hnnshare-icon.png')
  : path.join(__dirname, '..', 'src', 'assets', 'hnnshare-icon.png')
const audioExe = isMac && app.isPackaged
  ? path.join(process.resourcesPath, 'HNNShare.Audio')
  : path.join(__dirname, 'audio', 'dist', isMac ? 'HNNShare.Audio' : 'HNNShare.Audio.exe')
const runHelper = promisify(execFile)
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

function startAudio(event, requestId) {
  const selected = pending
  if (!fromApp(event) || !selected || selected.frame !== event.senderFrame || Date.now() > selected.expires) return null
  pending = undefined
  stopCapture()
  const child = spawn(audioExe, selected.audio.args, {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  recording = { id: selected.id, child, frame: selected.frame, requestId }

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
      if (isMac) trace('Mac audio helper', chunk.toString('utf8').trim())
      if (ready || recording?.id !== selected.id) return
      status = (status + chunk.toString('utf8')).slice(-1024)
      if (!status.split(/\r?\n/).includes('READY')) return
      ready = true
      clearTimeout(timeout)
      resolve({ id: selected.id, sampleRate: selected.audio.sampleRate })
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
    parent: mainWindow, modal: true, show: false, resizable: false, autoHideMenuBar: true, icon,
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
  const isCurrentFrame = () => !frame.detached && frame === mainWindow?.webContents.mainFrame &&
    allowedPage(frame.url, origin)
  try {
    if (isMac && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      const allowed = await runHelper(audioExe, ['--request-permission'], { timeout: 60000 })
        .then(() => true, error => {
          trace('macOS screen recording permission', { code: error.code })
          return false
        })
      if (!isCurrentFrame() || !allowed) {
        if (!frame.detached) callback(null)
        if (isCurrentFrame()) void dialog.showMessageBox(mainWindow, {
          type: 'info', title: '화면 기록 권한 필요',
          message: '시스템 설정의 개인정보 보호 및 보안에서 HNNShare의 화면 기록 권한을 허용해 주세요.',
          detail: '권한을 변경한 뒤 HNNShare를 종료하고 다시 열어 주세요.',
        }).catch(() => {})
        return
      }
    }
    const ownHandles = process.platform === 'win32'
      ? new Set(BrowserWindow.getAllWindows().map(window => window.getNativeWindowHandle().readBigInt64LE(0).toString()))
      : new Set()
    const sources = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }))
      .filter(source => {
        const handle = parseWindowSource(source.id)
        return handle && !ownHandles.has(handle) && source.name.trim() &&
          nativeWindowAudio(source.id, process.platform, process.pid)
      })
    const choice = isCurrentFrame() ? await prompt('capture', sources) : null
    if (!choice || !isCurrentFrame()) {
      if (!frame.detached) callback(null)
      return
    }
    stopCapture()
    pending = { id: randomUUID(), audio: nativeWindowAudio(choice.id, process.platform, process.pid),
      frame, expires: Date.now() + 10000 }
    callback({ video: choice })
  } catch {
    stopCapture()
    if (!frame.detached) callback(null)
  } finally {
    selecting = false
  }
}

function createMainWindow(appSession, url = origin) {
  mainWindow = new BrowserWindow({
    title: 'HNNShare', icon, width: 1360, height: 900, minWidth: 420, minHeight: 500,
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
  void mainWindow.loadURL(url).catch(() => {})
}

app.whenReady().then(() => {
  if (isMac) {
    app.setAboutPanelOptions({ applicationName: app.name, applicationVersion: app.getVersion() })
    if (!app.isPackaged) app.dock.setIcon(icon)
  }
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
  ipcMain.on('capture:stop-audio', (event, id, requestId) => {
    if (!fromApp(event) || !recording || recording.frame !== event.senderFrame) return
    if (recording.id === id || (typeof requestId === 'string' && recording.requestId === requestId)) {
      stopCapture(recording.id)
    }
  })

  const initial = process.argv.map(argument => parseInvite(argument, origin)).find(Boolean)
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }, { role: 'editMenu' }] : []),
    { label: '방', submenu: [
      { label: '초대 링크로 입장…', accelerator: 'CommandOrControl+L', click: async () => {
        if (!mainWindow) createMainWindow(appSession)
        const invite = await prompt('invite')
        if (invite && mainWindow) void mainWindow.loadURL(invite).catch(() => {})
      } },
      { label: '방 만들기 화면', click: () => {
        if (mainWindow) void mainWindow.loadURL(origin).catch(() => {})
        else createMainWindow(appSession)
      } },
      ...(isMac ? [] : [{ type: 'separator' }, { label: '종료', role: 'quit' }]),
    ] },
    ...(!isMac ? [{ label: '도움말', submenu: [
      { label: 'HNNShare 정보', click: () => {
        if (mainWindow) void dialog.showMessageBox(mainWindow, {
          type: 'info', title: 'HNNShare 정보', message: 'HNNShare', detail: '앱 버전 ' + app.getVersion(),
        })
      } },
    ] }] : []),
  ]))
  createMainWindow(appSession, initial)
  app.on('activate', () => { if (!mainWindow) createMainWindow(appSession) })
})

app.on('window-all-closed', () => { if (!isMac) app.quit() })
app.on('before-quit', () => stopCapture())
