// Chromium's DesktopCaptureDevicesUtil assigns these labels from the chosen
// audio source. Never fall back to trusting the presence of an audio track.
export function audioAllowed(surface?: string, label?: string, verified = false): boolean {
  return (verified && surface === 'window' && label === 'Application Audio') ||
    (surface === 'browser' && label === 'Tab audio')
}

export function captureOptions(fps: number) {
  return {
    video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 },
      frameRate: { ideal: fps, max: fps }, displaySurface: 'window' },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    audioSelection: 'preferred',
    windowAudio: 'window',
    systemAudio: 'exclude',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
  } as const
}

type Action = (track: MediaStreamTrack) => Promise<unknown>
type AudioStatus = 'shared' | 'no-track' | 'system-audio' | 'unknown-source' | 'unverified' | 'ended'
export type Capture = {
  video: MediaStreamTrack
  audio?: MediaStreamTrack
  audioStatus: AudioStatus
  stop: () => Promise<void>
}

function getAudioStatus(tracks: MediaStreamTrack[], candidate: MediaStreamTrack | undefined,
  audio: MediaStreamTrack | undefined): AudioStatus {
  if (audio) return 'shared'
  if (!tracks.length) return 'no-track'
  if (!tracks.some(track => track.readyState === 'live')) return 'ended'
  if (candidate) return 'unverified'
  if (tracks.some(track => track.label === 'System Audio')) return 'system-audio'
  return 'unknown-source'
}

export async function publishCapture(stream: MediaStream, publish: Action, remove: Action,
  onEnd: () => void, signal?: AbortSignal,
  verify?: (audio: MediaStreamTrack, cancel: AbortSignal) => Promise<boolean>): Promise<Capture> {
  const [video] = stream.getVideoTracks()
  const check = new AbortController()

  const published: MediaStreamTrack[] = []
  let stopped = false
  let cleaning: Promise<void> | undefined
  let ready = false
  function stop() {
    if (!stopped) {
      stopped = true
      check.abort()
      video?.removeEventListener('ended', stop)
      signal?.removeEventListener('abort', stop)
      stream.getTracks().forEach(track => track.stop())
    }
    // If a publish is in flight its promise must settle before unpublishing.
    if (!ready) return Promise.resolve()
    return cleaning ??= Promise.allSettled(published.map(remove)).then(onEnd)
  }
  video?.addEventListener('ended', stop)
  signal?.addEventListener('abort', stop)
  try {
    if (signal?.aborted || !video || video.readyState !== 'live') throw Error('화면 공유가 종료됐어요.')
    const surface=video.getSettings().displaySurface
    const audioTracks=stream.getAudioTracks()
    const candidate=audioTracks.find(t=>t.readyState==='live' && audioAllowed(surface,t.label,true))
    const verified=surface==='window' && candidate && verify ? await verify(candidate,check.signal) : false
    if(stopped) throw Error('화면 공유가 종료됐어요.')
    const audio=candidate && candidate.readyState==='live' &&
      audioAllowed(video.getSettings().displaySurface,candidate.label,verified) ? candidate : undefined
    const audioStatus=getAudioStatus(audioTracks,candidate,audio)
    for (const t of stream.getTracks()) if (t !== video && t !== audio) t.stop()
    for (const track of audio ? [video, audio] : [video]) {
      await publish(track)
      published.push(track)
      if (stopped || video.readyState !== 'live') throw Error('화면 공유가 종료됐어요.')
    }
    ready = true
    return { video, audio, audioStatus, stop }
  } catch (err) {
    ready = true
    await stop()
    throw err
  }
}
