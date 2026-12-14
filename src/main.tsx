import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ConnectionState, Room, RoomEvent, Track, VideoPreset, VideoQuality } from 'livekit-client'
import { Monitor, MonitorUp, Settings2 } from 'lucide-react'
import { captureOptions, publishCapture, type Capture, type CaptureAudio, type DesktopCapture } from './capture'
import { Preview } from './media'
import { Lobby, Invite, readRoute, listedPath, type Credentials, type JoinRequest, type RoomInfo } from './lobby'
import { RoomHeader, RoomHeading, RoomToolbar, RoomSidebar, EmptyViewer } from './room-ui'
import { avatarAttribute, readProfile, remoteAvatar, writeProfile, type Profile } from './profile'
import { Multiview, type WatchedScreen } from './multiview'
import { initialWatchLayout, updateWatchLayout, visibleScreens, type WatchAction, type WatchLayout } from './watch-layout'
import { initialListening, isSilent, streamSound, updateListening } from './listening'
import { requestedQuality, screenEncodings, type QualityPreference } from './quality'
import { SenderStats } from './video-metrics'
import { startRoomTelemetry } from './room-telemetry'
import './style.css'
import './room.css'
import './multiview.css'

const browser = navigator.userAgent.includes('Edg/') ? 'Edge' : 'Chrome'
const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints>1)
const V = Track.Source.ScreenShare, A = Track.Source.ScreenShareAudio
const captureUnavailable = '이 브라우저에서는 화면을 공유할 수 없어요. 다른 사람의 화면은 볼 수 있어요.'
const audioNotes: Record<CaptureAudio['status'], string> = {
  'shared': '공유하던 오디오 연결이 종료됐어요.',
  'no-track': '선택한 화면의 오디오 트랙을 받지 못했어요.',
  'system-audio': '브라우저가 전체 시스템 소리를 제공해서 오디오를 제외했어요.',
  'unknown-source': '브라우저가 제공한 소리의 출처를 확인할 수 없어 오디오를 제외했어요.',
  'unavailable': '앱 소리 캡처를 연결하지 못했어요.',
  'ended': '브라우저에서 제공한 오디오 연결이 종료됐어요.',
}

const qualityLevels={high:VideoQuality.HIGH,medium:VideoQuality.MEDIUM,low:VideoQuality.LOW}
type QualityPreferences=ReadonlyMap<string,QualityPreference>
function syncSubscriptions(room:Room, layout:WatchLayout, preferences:QualityPreferences, fullscreenId:string|null) {
  const visible = new Set(visibleScreens(layout))
  for(const peer of room.remoteParticipants.values()){
    const active=visible.has(peer.identity)
    for(const pub of peer.trackPublications.values()){
      if(pub.source!==V&&pub.source!==A)continue
      if(pub.isDesired!==active)pub.setSubscribed(active)
      if(active&&pub.source===V){
        const quality=requestedQuality(layout,peer.identity,preferences.get(peer.identity),fullscreenId)
        pub.setVideoQuality(qualityLevels[quality])
      }
    }
  }
}

function Lab() {
  const [name,setName]=useState(browser)
  const [route,setRoute]=useState(()=>readRoute(location.pathname))
  const [profile,setProfile]=useState(readProfile)
  const [roomInfo,setRoomInfo]=useState<RoomInfo>()
  const [inviting,setInviting]=useState(false)
  const [panelOpen,setPanelOpen]=useState(true)
  const [previewEnabled,setPreviewEnabled]=useState(true)
  const [room,setRoom]=useState<Room>()
  const roomDiagnostics=useRef<string|undefined>(undefined)
  const [joining,setJoining]=useState(false)
  const joiningRef=useRef(false)
  const invited=useRef<string|null>(null)
  const [watch,setWatch]=useState(initialWatchLayout)
  const [listening,setListening]=useState(initialListening)
  const [qualities,setQualities]=useState<QualityPreferences>(()=>new Map())
  const qualityRef=useRef(qualities)
  const fullscreen=useRef<string|null>(null)
  const [error,setError]=useState('')
  const [fps,setFps]=useState(30)
  const [capturing,setCapturing]=useState(false)
  const [capture,setCapture]=useState<Capture>()
  const [captureAudio,setCaptureAudio]=useState<CaptureAudio>()
  const captureAbort=useRef<AbortController | null>(null)
  const [,redraw]=useState(0)
  const watchRef=useRef(initialWatchLayout)
  function cancelCapture() {
    const old=captureAbort.current
    captureAbort.current=null
    old?.abort()
    setCapture(undefined);setCapturing(false);setCaptureAudio(undefined)
  }
  const refresh=()=>redraw(n=>n+1)

  function changeWatch(r:Room,action:WatchAction) {
    const next=updateWatchLayout(watchRef.current,action)
    if(next!==watchRef.current){
      watchRef.current=next
      setWatch(next)
    }
    if(r.state===ConnectionState.Connected)syncSubscriptions(r,next,qualityRef.current,fullscreen.current)
  }

  function changeQuality(r:Room,id:string,quality:QualityPreference) {
    const next=new Map(qualityRef.current)
    if(quality==='auto')next.delete(id)
    else next.set(id,quality)
    qualityRef.current=next
    setQualities(next)
    if(r.state===ConnectionState.Connected)syncSubscriptions(r,watchRef.current,next,fullscreen.current)
  }

  const changeFullscreen=useCallback((id:string,active:boolean)=>{
    if(active===(fullscreen.current===id))return
    fullscreen.current=active?id:null
    if(room?.state===ConnectionState.Connected)syncSubscriptions(room,watchRef.current,qualityRef.current,fullscreen.current)
  },[room])

  function resetWatch() {
    setListening(initialListening)
    qualityRef.current=new Map()
    setQualities(qualityRef.current)
    fullscreen.current=null
    watchRef.current=initialWatchLayout
    setWatch(initialWatchLayout)
  }

  function saveProfile(updated:Profile) {
    writeProfile(updated)
    setProfile(updated)
  }

  useEffect(()=>{try{writeProfile(profile)}catch{}},[])

  useEffect(()=>{
    if(route.kind!=='invite'||invited.current===route.code)return
    invited.current=route.code
    void join({})
  },[route])

  async function join({title,password}:JoinRequest) {
    if(joiningRef.current)return
    joiningRef.current=true
    setJoining(true);setError('')
    const r=new Room({adaptiveStream:false,dynacast:true})
    const creating=route.kind==='create'
    const path=route.kind==='invite'?'/api/rooms/'+encodeURIComponent(route.code)+'/join':
      route.kind==='password'?'/api/rooms/'+encodeURIComponent(route.id)+'/enter':
        creating?'/api/rooms':'/api/token'
    try {
      const result=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:route.kind==='lab'?name:profile.name,title,password})})
      if(result.status===403&&route.kind==='password'){
        setError('방 비밀번호가 맞지 않아요.')
        return
      }
      if(result.status===429){
        setError('요청이 많아요. 잠시 후 다시 시도해 주세요.')
        return
      }
      if(result.status===404){
        setRoomInfo(undefined)
        setError('방이 없거나 초대 링크가 만료됐어요.')
        return
      }
      if(!result.ok)throw Error('room request failed')
      const {url,token,room:info,diagnosticsToken}:Credentials=await result.json()
      await r.connect(url,token,{autoSubscribe:false})
      const avatar=remoteAvatar(profile.photo)
      if(avatar)void r.localParticipant.setAttributes({[avatarAttribute]:avatar}).catch(()=>{})
      setRoomInfo(info)
      if(creating&&info?.id){
        history.replaceState(null,'',listedPath(info.id))
        setRoute({kind:'password',id:info.id})
      }
      roomDiagnostics.current=diagnosticsToken
      setPanelOpen(true)
      setRoom(r)
      if(creating)setInviting(true)
    } catch {
      await r.disconnect()
      setError('방에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {joiningRef.current=false;setJoining(false)}
  }

  useEffect(()=>{
    if(!room)return
    const stopTelemetry=roomDiagnostics.current ? startRoomTelemetry(room,roomDiagnostics.current) : undefined
    let disposed=false
    let syncPending=false
    const sync=()=>{
      if(room.state!==ConnectionState.Connected){refresh();return}
      const ids=[...room.remoteParticipants.values()].filter(peer=>peer.getTrackPublication(V)).map(peer=>peer.identity)
      changeWatch(room,{type:'available',ids})
      refresh()
    }
    // LiveKit clears remote participants before marking a full restart as
    // reconnecting. Read the room after that synchronous transition finishes.
    const scheduleSync=()=>{
      if(syncPending)return
      syncPending=true
      queueMicrotask(()=>{
        syncPending=false
        if(!disposed)sync()
      })
    }
    const disconnected=()=>{
      cancelCapture()
      setInviting(false)
      resetWatch()
      setRoom(undefined)
      setError('방 연결이 종료됐어요.')
    }
    const failed=()=>setError('화면을 수신하지 못했어요. 시청을 닫고 다시 선택해 주세요.')
    room.on(RoomEvent.Disconnected,disconnected).on(RoomEvent.TrackSubscriptionFailed,failed)
    const events=[RoomEvent.ParticipantConnected,RoomEvent.ParticipantDisconnected,RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,RoomEvent.TrackSubscribed,RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,RoomEvent.TrackUnmuted,RoomEvent.ParticipantAttributesChanged,
      RoomEvent.ConnectionStateChanged,RoomEvent.Reconnected] as const
    for(const event of events)room.on(event,scheduleSync)
    const unload=()=>{cancelCapture();void room.disconnect()}
    window.addEventListener('pagehide',unload)
    sync()
    return ()=>{
      disposed=true
      stopTelemetry?.()
      window.removeEventListener('pagehide',unload)
      for(const event of events)room.off(event,scheduleSync)
      room.off(RoomEvent.Disconnected,disconnected).off(RoomEvent.TrackSubscriptionFailed,failed)
    }
  },[room])

  async function start(r:Room){
    if(captureAbort.current)return
    if(typeof navigator.mediaDevices?.getDisplayMedia!=='function'){
      setError(captureUnavailable)
      return
    }
    const controller=new AbortController()
    captureAbort.current=controller
    setCapturing(true);setError('')
    const reset=()=>{
      if(captureAbort.current===controller){
        captureAbort.current=null
        setCapture(undefined);setCapturing(false);setCaptureAudio(undefined)
      }
    }
    try {
      const desktopWindow=window as Window & { hnnshareCapture?:DesktopCapture, hnnshareDesktopAudio?:object }
      const options=captureOptions(fps)
      const desktop=!mobile&&desktopWindow.hnnshareCapture
      const {stream,audio}=desktop?await desktop(options):{
        stream:await navigator.mediaDevices.getDisplayMedia(mobile?{video:true,audio:false}:options),audio:undefined,
      }
      const local=r.localParticipant
      const session=await publishCapture(stream,t=>{
        if(t.kind!=='video')return local.publishTrack(t,{source:A,dtx:false})
        const {source,layers}=screenEncodings(t.getSettings(),fps)
        return local.publishTrack(t,{
          source:V,videoCodec:'vp8',backupCodec:false,simulcast:layers.length>0,screenShareEncoding:source,
          screenShareSimulcastLayers:layers.map(layer=>new VideoPreset(layer)),
        })
      },t=>local.unpublishTrack(t),reset,controller.signal,{desktopAudio:audio,
        legacyDesktop:!desktop&&!!desktopWindow.hnnshareDesktopAudio})
      if(captureAbort.current===controller){
        setCapture(session);setCapturing(false)
        void session.audio.then(result=>{
          if(captureAbort.current!==controller)return
          const track=result.track
          setCaptureAudio(track?.readyState==='ended'?{status:'ended'}:result)
          track?.addEventListener('ended',()=>{
            if(captureAbort.current===controller)setCaptureAudio({status:'ended'})
          },{once:true})
        })
      }
    }catch(e){
      reset()
      if(controller.signal.aborted)return
      if(e instanceof DOMException && e.name==='NotSupportedError'){
        setError(captureUnavailable)
        return
      }
      setError(e instanceof DOMException && e.name==='NotAllowedError'
        ?'공유 선택을 취소했거나 허용하지 않았어요.':'공유를 시작하지 못했어요. 창이 열려 있는지 확인하고 다시 시도하세요.')
    }
  }
  const alert=error&&<p className="error" role="alert"><span>{error}</span></p>
  if(!room)return <Lobby route={route} profile={profile} saveProfile={saveProfile} labName={name} setLabName={setName}
    joining={joining} join={join} alert={alert}/>

  const connected=room.state===ConnectionState.Connected
  const people=[...room.remoteParticipants.values()].map(peer=>({
    id:peer.identity, name:peer.name||peer.identity, sharing:!!peer.getTrackPublication(V),
    avatar:remoteAvatar(peer.attributes[avatarAttribute]),
  }))
  const local={id:room.localParticipant.identity,name:room.localParticipant.name||profile.name,sharing:!!capture,avatar:profile.photo}
  const playing=new Set(visibleScreens(watch))
  const screens:WatchedScreen[]=Array.from(playing).flatMap(id=>{
    const peer=room.remoteParticipants.get(id)
    if(!peer)return []
    const audio=peer.getTrackPublication(A)
    const audioStatus=!audio?'none':audio.isMuted?'muted':audio.track?'ready':'connecting'
    return [{id,name:peer.name||id,video:peer.getTrackPublication(V)?.track,avatar:remoteAvatar(peer.attributes[avatarAttribute]),
      audio:audio?.track,audioStatus,settings:streamSound(listening,id),silent:isSilent(listening,id),
      quality:qualities.get(id)??'auto'}]
  })
  const live=captureAudio?.track?.readyState==='live'
  const surface=capture?.video.getSettings().displaySurface
  const invite=roomInfo?()=>setInviting(true):undefined
  function leave() {
    cancelCapture()
    setInviting(false)
    resetWatch()
    room?.removeAllListeners(RoomEvent.Disconnected)
    void room?.disconnect()
    setRoom(undefined);setRoomInfo(undefined);setError('')
    if(route.kind!=='lab'){
      history.replaceState(null,'','/rooms')
      setRoute({kind:'list'})
    }
  }
  const localSettings=<section className="self-settings" aria-label="내 화면 공유">
    <div className="self-settings-heading">
      <h3>{capture?<MonitorUp/>:<Settings2/>}{capture?'내 화면':'화면 공유 설정'}</h3>
      {capture&&<button type="button" className="preview-toggle" role="switch" aria-checked={previewEnabled}
        aria-controls="self-preview" onClick={()=>setPreviewEnabled(value=>!value)}>
        미리보기<span className="preview-toggle-track" aria-hidden="true"/>
      </button>}
    </div>
    {capture?<><div className="preview" id="self-preview">
      {previewEnabled?(panelOpen&&<Preview track={capture.video}/>):<div className="preview-off">
        <Monitor aria-hidden="true"/><strong>미리보기 꺼짐</strong><span>시청자에게는 계속 송출 중</span>
      </div>}
    </div>
      <p className="preview-note">{previewEnabled?'미리보기 켜짐 · 내 화면에서만 표시':null}</p>
      <SenderStats track={room.localParticipant.getTrackPublication(V)?.videoTrack}/></>:
      <div className="quality-setting"><label htmlFor="fps">목표 화질</label>
        <select disabled={capturing} id="fps" value={fps} onChange={e=>setFps(+e.target.value)}>
          <option value={30}>1080p · 30 fps</option><option value={60}>1080p · 60 fps</option>
        </select>
      </div>}
  </section>
  return <div className="room-shell">
    <RoomHeader lab={route.kind==='lab'} connected={connected}
      busy={capturing} sharing={!!capture} invite={invite} start={()=>void start(room)}
      stop={()=>void capture?.stop()} leave={leave}/>
    <main className="room-frame room-page">
      <RoomHeading title={roomInfo?.title??'로컬 시험방'} connected={connected}
        participants={people.length+1} sharing={people.filter(person=>person.sharing).length+Number(local.sharing)}/>
      <div className="room-body">
        <div className="room-main">
          <RoomToolbar panelOpen={panelOpen} togglePanel={()=>setPanelOpen(value=>!value)}
            mode={watch.mode} setMode={mode=>changeWatch(room,{type:'mode',mode})}
            allMuted={listening.allMuted} toggleAllMuted={()=>setListening(state=>updateListening(state,{type:'all'}))}/>
          {alert}
          {capture&&<div id="share-status" className="share-notice" role="status">
            <MonitorUp/><div><strong>{surface==='browser'?'탭':surface==='window'?'창':'화면'} · {live?(surface==='browser'?'탭 소리만 공유 중':'앱 소리만 공유 중'):'영상만 공유 중'}</strong>
              {!live&&!mobile&&<span>{surface==='monitor'?'전체 화면을 공유할 때는 소리를 보내지 않아요.':
                captureAudio?audioNotes[captureAudio.status]:'오디오 연결 중…'}</span>}
            </div>
          </div>}
          <section className="room-viewer" aria-label="시청 화면">
            {screens.length?<Multiview mode={watch.mode} screens={screens} pinned={watch.pinned}
              pin={id=>changeWatch(room,{type:'pin',id})} selectedCount={watch.selected.length}
              cycle={()=>changeWatch(room,{type:'cycle'})}
              toggleMute={id=>setListening(state=>updateListening(state,{type:'mute',id}))}
              setLevel={(id,level)=>setListening(state=>updateListening(state,{type:'volume',id,level}))}
              setQuality={(id,quality)=>changeQuality(room,id,quality)} onFullscreenChange={changeFullscreen}/>:
              <EmptyViewer connecting={playing.size>0} hasStreams={people.some(person=>person.sharing)}
                hasPeers={people.length>0} localSharing={local.sharing} invite={invite} openPanel={panelOpen?undefined:()=>setPanelOpen(true)}/>}
          </section>
        </div>
        <RoomSidebar people={people} local={local} watching={watch.selected} visible={playing} panelOpen={panelOpen}
          localSettings={localSettings} choose={id=>{
            setError('');changeWatch(room,{type:'toggle',id})
          }}/>
      </div>
    </main>
    {inviting&&roomInfo&&<Invite room={roomInfo} onClose={()=>setInviting(false)}/>}
  </div>
}
const root = createRoot(document.getElementById('root')!)
if (/^\/admin\/?$/.test(location.pathname)) {
  void import('./admin-dashboard').then(({ default: AdminDashboard }) => root.render(<AdminDashboard/>))
} else {
  root.render(<Lab/>)
}

