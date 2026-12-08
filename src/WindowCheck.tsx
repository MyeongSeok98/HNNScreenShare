import { useEffect, useRef, useState } from 'react'

export type Check = { audio: MediaStreamTrack, finish: (verified: boolean) => void }

export function WindowCheck({check, cancel}: {check: Check, cancel: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const meter = useRef<HTMLMeterElement>(null)
  const [heard, setHeard] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const context = new AudioContext()
    const source = context.createMediaStreamSource(new MediaStream([check.audio]))
    const analyser = context.createAnalyser()
    source.connect(analyser) // local measurements only, never play or publish the raw signal
    const samples = new Float32Array(analyser.fftSize)
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const peak = samples.reduce((max,x)=>Math.max(max,Math.abs(x)),0)
      if (meter.current) meter.current.value = Math.min(1,Math.sqrt(peak))
      if (peak > 0.002) setHeard(true)
    },80)
    return () => { clearInterval(timer);source.disconnect();void context.close() }
  },[check])
  return <dialog ref={dialog} className="check window-check-dialog" onCancel={cancel} aria-labelledby="window-check-title">
    <h2 id="window-check-title">창 소리 분리 확인</h2>
    <p>아직 전송하지 않아요. 게임 소리에 막대가 움직이는지 확인하세요. 다른 앱을 재생한 채 게임만 음소거하면 막대가 멈춰야 해요.</p>
    <meter ref={meter} aria-label="내 PC에서 측정한 소리 크기" min="0" max="1" value={0}/>
    <button disabled={!heard} className="primary" onClick={()=>check.finish(true)}>분리 확인 후 공유 시작</button>
    <button onClick={()=>check.finish(false)}>확인 불가 · 영상만 공유</button>
    <button onClick={cancel}>취소</button>
  </dialog>
}
