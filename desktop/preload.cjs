const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('hnnshareDesktopAudio', {
  start: requestId => ipcRenderer.invoke('capture:start-audio', requestId),
  discard: () => ipcRenderer.send('capture:discard-selection'),
  stop: (id, requestId) => ipcRenderer.send('capture:stop-audio', id, requestId),
  subscribe(onPcm, onEnd) {
    const pcm = (_event, id, bytes) => onPcm(id, bytes)
    const end = (_event, id) => onEnd(id)
    ipcRenderer.on('capture:pcm', pcm)
    ipcRenderer.on('capture:ended', end)
    return () => {
      ipcRenderer.off('capture:pcm', pcm)
      ipcRenderer.off('capture:ended', end)
    }
  },
})

contextBridge.executeInMainWorld({ func: () => {
  const media = navigator.mediaDevices
  if (!media?.getDisplayMedia) return
  const getDisplayMedia = media.getDisplayMedia.bind(media)
  const nativeAudio = window.hnnshareDesktopAudio

  async function capture(options = {}) {
    let context
    if (options.audio) {
      try {
        context = new AudioContext()
        void context.resume().catch(() => {})
      } catch {
        if (context) void context.close().catch(() => {})
        context = undefined
      }
    }
    let stream
    try {
      stream = await getDisplayMedia({ ...options, audio: false })
    } catch (error) {
      nativeAudio.discard()
      if (context) void context.close().catch(() => {})
      if (error.name === 'AbortError') throw new DOMException('Window selection was cancelled', 'NotAllowedError')
      throw error
    }
    const video = stream.getVideoTracks()[0]
    if (!context || video?.getSettings().displaySurface !== 'window') {
      nativeAudio.discard()
      if (context) void context.close().catch(() => {})
      return { stream, audio: Promise.resolve(undefined) }
    }
    let destination, silence
    try {
      destination = context.createMediaStreamDestination()
      silence = context.createConstantSource()
      silence.offset.value = 0
      silence.connect(destination)
      silence.start()
    } catch {
      nativeAudio.discard()
      void context.close().catch(() => {})
      return { stream, audio: Promise.resolve(undefined) }
    }
    const track = destination.stream.getAudioTracks()[0]
    const stopTrack = track.stop.bind(track)
    const stopVideo = video.stop.bind(video)
    const requestId = crypto.randomUUID()
    let stopped = false
    let subscription
    let captureId
    let sampleRate
    const earlyEnds = new Set()
    let scheduledUntil = 0

    function stop() {
      if (stopped) return
      stopped = true
      subscription?.()
      nativeAudio.stop(captureId, requestId)
      stopTrack()
      silence.stop()
      void context.close().catch(() => {})
    }

    video.stop = () => { stop(); stopVideo() }
    video.addEventListener('ended', stop, { once: true })
    track.stop = stop
    subscription = nativeAudio.subscribe((id, bytes) => {
      if (stopped || id !== captureId || context.state !== 'running') return
      const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
      const frames = samples.length / 2
      const now = context.currentTime
      if (!frames || scheduledUntil > now + 0.2) return
      const audio = context.createBuffer(2, frames, sampleRate)
      for (let channel = 0; channel < 2; channel += 1) {
        const data = audio.getChannelData(channel)
        for (let frame = 0; frame < frames; frame += 1) data[frame] = samples[frame * 2 + channel]
      }
      const source = context.createBufferSource()
      source.buffer = audio
      source.connect(destination)
      const start = scheduledUntil >= now ? scheduledUntil : now + 0.035
      source.start(start)
      scheduledUntil = start + audio.duration
    }, id => {
      if (!captureId) earlyEnds.add(id)
      if (stopped || id !== captureId) return
      stop()
      track.dispatchEvent(new Event('ended'))
    })

    const audio = nativeAudio.start(requestId).catch(() => null).then(native => {
      if (!native || (native.sampleRate !== 44100 && native.sampleRate !== 48000) ||
          stopped || earlyEnds.has(native.id) || video.readyState !== 'live') {
        if (native) nativeAudio.stop(native.id)
        stop()
        return
      }
      sampleRate = native.sampleRate
      captureId = native.id
      // The destination provides silence until the helper sends the selected app's samples.
      Object.defineProperty(track, 'label', { value: 'Application Audio' })
      return track
    })
    return { stream, audio }
  }

  Object.defineProperty(window, 'hnnshareCapture', { value: capture })

  // Keep the standard stream shape for the web UI in older deployments.
  media.getDisplayMedia = async options => {
    const { stream, audio } = await capture(options)
    const track = await audio
    if (track?.readyState === 'live') stream.addTrack(track)
    return stream
  }
} })
