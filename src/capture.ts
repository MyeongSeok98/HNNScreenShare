// Chromium identifies tab audio by label. Window audio requires the desktop bridge.
export function audioAllowed(surface?: string, label?: string, desktop = false): boolean {
  return (desktop && surface === 'window' && label === 'Application Audio') ||
    (surface === 'browser' && label === 'Tab audio')
}

export function captureOptions(fps: number) {
  return {
    video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 },
      frameRate: { ideal: fps, max: fps }, displaySurface: 'window' },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    audioSelection: 'preferred',
    windowAudio: 'exclude',
    systemAudio: 'exclude',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
  } as const
}

type Action = (track: MediaStreamTrack) => Promise<unknown>
type AudioStatus = 'shared' | 'no-track' | 'system-audio' | 'unknown-source' | 'unavailable' | 'ended'
export type CaptureAudio = { track?: MediaStreamTrack, status: AudioStatus }
export type DesktopCapture = (options: ReturnType<typeof captureOptions>) => Promise<{
  stream: MediaStream, audio: Promise<MediaStreamTrack | undefined>,
}>
export type Capture = {
  video: MediaStreamTrack
  audio: Promise<CaptureAudio>
  stop: () => Promise<void>
}

function missingAudioStatus(tracks: MediaStreamTrack[]): AudioStatus {
  if (!tracks.length) return 'no-track'
  if (!tracks.some(track => track.readyState === 'live')) return 'ended'
  if (tracks.some(track => track.label === 'System Audio')) return 'system-audio'
  return 'unknown-source'
}

export async function publishCapture(stream: MediaStream, publish: Action, remove: Action,
  onEnd: () => void, signal?: AbortSignal,
  { desktopAudio, legacyDesktop = false }: {
    desktopAudio?: Promise<MediaStreamTrack | undefined>, legacyDesktop?: boolean,
  } = {}): Promise<Capture> {
  const [video] = stream.getVideoTracks()
  const surface = video?.getSettings().displaySurface
  const audioTracks = stream.getAudioTracks()
  const bundledAudio = audioTracks.find(track => track.readyState === 'live' &&
    audioAllowed(surface, track.label, legacyDesktop && Object.hasOwn(track, 'label')))
  const fallback = desktopAudio && surface === 'window' ? 'unavailable' : missingAudioStatus(audioTracks)

  const published: MediaStreamTrack[] = []
  const publishing: Promise<void>[] = []
  let stopped = false
  let cleaning: Promise<void> | undefined
  let ownedAudio = bundledAudio
  const pendingAudio = desktopAudio?.then(track => {
    if (!track) return
    if (stopped || surface !== 'window' || !audioAllowed(surface, track.label, true)) {
      track.stop()
      return
    }
    ownedAudio = track
    return track
  }, () => undefined)

  function send(track: MediaStreamTrack) {
    const task = Promise.resolve().then(async () => {
      if (stopped || track.readyState !== 'live') throw Error('화면 공유가 종료됐어요.')
      await publish(track)
      published.push(track)
    })
    publishing.push(task)
    return task
  }

  function stop() {
    if (!stopped) {
      stopped = true
      video?.removeEventListener('ended', stop)
      signal?.removeEventListener('abort', stop)
      stream.getTracks().forEach(track => track.stop())
      if (ownedAudio !== bundledAudio) ownedAudio?.stop()
    }
    // Wait only for publications that have actually started.
    return cleaning ??= Promise.allSettled(publishing)
      .then(() => Promise.allSettled(published.map(track => Promise.resolve().then(() => remove(track)))))
      .then(onEnd)
  }

  async function connectAudio(): Promise<CaptureAudio> {
    const track = pendingAudio ? await pendingAudio : bundledAudio
    if (stopped) return { status: 'ended' }
    if (!track) return { status: fallback }
    if (track.readyState !== 'live') return { status: 'ended' }
    try {
      await send(track)
      return !stopped && track.readyState === 'live' ? { track, status: 'shared' } : { status: 'ended' }
    } catch {
      track.stop()
      return { status: stopped ? 'ended' : 'unavailable' }
    }
  }

  video?.addEventListener('ended', stop)
  signal?.addEventListener('abort', stop)
  try {
    if (signal?.aborted || !video || video.readyState !== 'live') throw Error('화면 공유가 종료됐어요.')
    for (const track of stream.getTracks()) if (track !== video && track !== bundledAudio) track.stop()
    await send(video)
    if (stopped || video.readyState !== 'live') throw Error('화면 공유가 종료됐어요.')
    return { video, audio: connectAudio(), stop }
  } catch (err) {
    await stop()
    throw err
  }
}
