import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { RemoteTrack, Track } from 'livekit-client'
import { Volume2, VolumeX, Maximize, Minimize, Pin, PinOff } from 'lucide-react'
import type { StreamSound } from './listening'
import type { QualityPreference } from './quality'
import { Avatar } from './room-ui'

export function Preview({ track }: { track: MediaStreamTrack }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current!
    v.srcObject = new MediaStream([track])
    return () => {
      v.pause()
      v.srcObject = null
    }
  }, [track])
  return <video id="local" ref={ref} muted autoPlay playsInline />
}

function Sound({track,settings,silent,toggle,setLevel}: {
  track:RemoteTrack, settings:StreamSound, silent:boolean, toggle:()=>void, setLevel:(level:number)=>void,
}) {
  const ref=useRef<HTMLAudioElement>(null)
  const [blocked,setBlocked]=useState(false)
  const individualMute=settings.muted||settings.level===0
  const requestPlayback=useCallback(()=>{
    const element=ref.current
    const source=element?.srcObject
    if(!element||!source)return
    const report=()=>{
      if(ref.current===element&&element.srcObject===source)setBlocked(element.paused)
    }
    void element.play().then(report,report)
  },[])
  useLayoutEffect(()=>{
    if(!ref.current)return
    ref.current.volume=settings.level/100
    ref.current.muted=silent
  },[settings.level,silent,track])
  useEffect(()=>{
    const el=ref.current!
    // LiveKit's attach helper resets muted on audio elements. Playback here
    // belongs to the viewer so a newly subscribed track starts muted too.
    el.srcObject=new MediaStream([track.mediaStreamTrack])
    return ()=>{
      el.pause()
      el.srcObject=null
    }
  },[track])
  useEffect(()=>{
    if(ref.current?.paused)requestPlayback()
  },[track,silent,requestPlayback])
  return <div className="volume" data-silent={silent}>
    <audio className="remote-audio" muted={silent} ref={ref} autoPlay
      onPlaying={()=>setBlocked(false)}
      onPause={event=>{if(event.currentTarget.paused&&!event.currentTarget.muted&&event.currentTarget.srcObject)setBlocked(true)}}/>
    {blocked&&!silent&&<button type="button" onClick={requestPlayback}>소리 재생</button>}
    <button type="button" className="mute-control" aria-pressed={individualMute}
      aria-label={individualMute?'음소거 해제':'음소거'} title={individualMute?'이 화면 음소거 해제':'이 화면 음소거'}
      onClick={toggle}>{individualMute?<VolumeX/>:<Volume2/>}</button>
    <input type="range" aria-label="시청 음량" value={settings.level} onChange={e=>setLevel(Number(e.target.value))}/>
    <span>{settings.level}%</span>
  </div>
}

export type ScreenAudioStatus = 'none'|'connecting'|'muted'|'ready'

type FullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void
  webkitSupportsFullscreen?: boolean
  webkitDisplayingFullscreen?: boolean
}

export function Viewer({id,video,audio,audioStatus,name,avatar,settings,silent,toggleMute,setLevel,primary,pinned,pin,promote,
  quality,setQuality,overlay,onFullscreenChange}:{
  id:string, onFullscreenChange:(id:string,active:boolean)=>void,
  video?:RemoteTrack, audio?:RemoteTrack, audioStatus:ScreenAudioStatus, name:string, avatar?:string, settings:StreamSound,
  silent:boolean, toggleMute:()=>void, setLevel:(level:number)=>void, primary:boolean, pinned:boolean, pin:()=>void,
  promote?:()=>void, quality:QualityPreference, setQuality:(quality:QualityPreference)=>void, overlay?:ReactNode,
}) {
  const ref=useRef<FullscreenVideo>(null)
  const openFullscreen=useRef<HTMLButtonElement>(null)
  const closeFullscreen=useRef<HTMLButtonElement>(null)
  const [expandedTrack,setExpandedTrack]=useState<RemoteTrack|null>(null)
  const expanded=!!video&&expandedTrack===video
  const [size,setSize]=useState<{track:RemoteTrack,width:number,height:number}>()
  function readSize(element:HTMLVideoElement){
    if(video&&element.videoWidth&&element.videoHeight){
      setSize({track:video,width:element.videoWidth,height:element.videoHeight})
    }
  }
  useEffect(()=>{
    if(!video)return
    const el=ref.current!
    video.attach(el)
    const fullscreenChanged=()=>onFullscreenChange(id,document.fullscreenElement===el||el.webkitDisplayingFullscreen===true)
    const enterNative=()=>onFullscreenChange(id,true)
    const exitNative=()=>onFullscreenChange(id,false)
    el.addEventListener('fullscreenchange',fullscreenChanged)
    el.addEventListener('webkitbeginfullscreen',enterNative)
    el.addEventListener('webkitendfullscreen',exitNative)
    return ()=>{
      el.removeEventListener('fullscreenchange',fullscreenChanged)
      el.removeEventListener('webkitbeginfullscreen',enterNative)
      el.removeEventListener('webkitendfullscreen',exitNative)
      exitNative()
      video.detach(el)
    }
  },[video,id,onFullscreenChange])

  useEffect(()=>{
    if(!expanded)return
    const close=closeFullscreen.current
    close?.focus({preventScroll:true})
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Tab'){
        event.preventDefault()
        close?.focus({preventScroll:true})
      }else if(event.key==='Escape'){
        event.preventDefault()
        close?.click()
      }
    }
    document.addEventListener('keydown',onKey)
    return ()=>{
      document.removeEventListener('keydown',onKey)
      openFullscreen.current?.focus({preventScroll:true})
    }
  },[expanded])

  async function enterFullscreen(){
    const element=ref.current
    if(!video||!element)return
    try {
      if(document.fullscreenEnabled&&element.requestFullscreen){
        await element.requestFullscreen()
        return
      }
    }catch{
      // An embedded browser can deny fullscreen even when it exposes the API.
    }
    if(ref.current!==element||document.fullscreenElement===element||element.webkitDisplayingFullscreen)return
    try {
      if(element.webkitEnterFullscreen&&element.webkitSupportsFullscreen!==false){
        element.webkitEnterFullscreen()
        return
      }
    }catch{
      // WebKit can reject native fullscreen for a live video.
    }
    setExpandedTrack(video)
    onFullscreenChange(id,true)
  }

  return <>
    <div className="screen" data-expanded={expanded||undefined} role={expanded?'dialog':undefined}
      aria-modal={expanded||undefined} aria-label={expanded?name+' 영상 전체 화면':undefined}>
      {video?<video className="remote-video" autoPlay muted playsInline ref={ref} onClick={expanded?undefined:promote}
        onResize={event=>readSize(event.currentTarget)} onLoadedMetadata={event=>readSize(event.currentTarget)}
        title={!expanded&&promote?'클릭해서 주 화면으로 전환':undefined}/>:<div className="stream-loading" role="status">화면 연결 중…</div>}
      {expanded?<button ref={closeFullscreen} className="tile-button close-fullscreen" type="button"
        aria-label="영상 전체 화면 닫기" title="전체 화면 닫기" onClick={()=>{
          setExpandedTrack(null)
          onFullscreenChange(id,false)
        }}><Minimize/></button>:<>
        <div className="tile-badges">
          <span className="stream-live"><i className="live-dot" aria-hidden="true"/>LIVE</span>
          {primary&&<span className="main-indicator"><Pin aria-hidden="true"/>{pinned?'주 화면 고정':'주 화면'}</span>}
        </div>
        {overlay}
      </>}
    </div>
    <div className="tile-footer">
      <div className="tile-profile"><Avatar avatar={avatar}/><strong title={name}>{name}</strong></div>
      <div className="tile-controls">
        {video&&audio?.source===Track.Source.ScreenShareAudio&&<Sound track={audio} settings={settings}
          silent={silent||audioStatus==='muted'} toggle={toggleMute} setLevel={setLevel}/>}
        {!video?<small>수신 대기 중</small>:
          audioStatus==='none'?<small className="tile-audio-status"><VolumeX/>오디오 없음</small>:
          audioStatus==='connecting'?<small className="tile-audio-status">오디오 연결 중…</small>:
          audioStatus==='muted'?<small className="tile-audio-status"><VolumeX/>송출 오디오 음소거 중</small>:null}
        <div className="tile-quality">
          {size&&size.track===video&&<output title="실제로 받는 영상 해상도" aria-label="수신 해상도">{size.width}×{size.height}</output>}
          <select aria-label={name+' 수신 화질'} title="수신 화질 상한" value={quality}
            onChange={event=>setQuality(event.target.value as QualityPreference)}>
            <option value="auto">자동</option>
            <option value="high">높음</option>
            <option value="medium">중간</option>
            <option value="low">낮음</option>
          </select>
        </div>
        <button className="tile-button" type="button" aria-pressed={pinned} onClick={pin}
          aria-label={pinned?'주 화면 고정 해제':'주 화면으로 고정'} title={pinned?'주 화면 고정 해제':'주 화면으로 고정'}>
          {pinned?<PinOff/>:<Pin/>}
        </button>
        {video&&<button ref={openFullscreen} className="tile-button" type="button" aria-label="영상 전체 화면" title="전체 화면"
          onClick={()=>void enterFullscreen()}><Maximize/></button>}
      </div>
    </div>
  </>
}
