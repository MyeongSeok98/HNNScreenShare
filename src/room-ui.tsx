import { useState, type ReactNode } from 'react'
import { ArrowUpRight, Eye, Grid2X2, Link2, LogOut, Monitor, MonitorUp, PanelRight, PictureInPicture2, Plus, Square, Users, Volume2, VolumeX } from 'lucide-react'
import type { LayoutMode } from './watch-layout'
import logo from './assets/hnnshare-logo.webp'
import icon from './assets/hnnshare-icon.png'
import { ProfilePicture } from './profile'

export function Brand({ compact = false }: { compact?: boolean }) {
  return <picture className="brand">
    {compact&&<source media="(max-width: 490px)" srcSet={icon}/>}
    <img src={logo} alt="HNNShare"/>
  </picture>
}

export function LabLink() {
  return <a className="sample-link" href="/sample.html" target="_blank" rel="noopener">
    테스트 영상 열기 <ArrowUpRight/>
  </a>
}

export function RoomHeader({lab, connected, busy, sharing, invite, start, stop, leave}: {
  lab: boolean, connected: boolean, busy: boolean, sharing: boolean,
  invite?: () => void, start: () => void, stop: () => void, leave: () => void,
}) {
  return <header className="room-header">
    <div className="room-frame room-header-inner">
      <Brand/>
      <div className="room-actions">
        {lab&&<LabLink/>}
        {invite&&<button id="invite" className="room-button" onClick={invite} aria-label="초대하기" title="초대하기">
          <Link2/><span>초대하기</span>
        </button>}
        {sharing?
          <button id="stop" className="room-button stop-action" onClick={stop} title="공유 중지" aria-label="공유 중지">
            <Square/><span>공유 중지</span>
          </button>:
          <button id="share" className="room-button share-action" onClick={start} disabled={!connected||busy}
            aria-label={busy?'화면 연결 중':'화면 공유'} title={busy?'화면 연결 중':'화면 공유'}>
            <MonitorUp/><span>{busy?'화면 연결 중…':'화면 공유'}</span>
          </button>}
        <button id="leave" className="leave-action" title="나가기" aria-label="나가기" onClick={leave}><LogOut/></button>
      </div>
    </div>
  </header>
}

export function RoomHeading({title, sharing, participants, connected}:{
  title:string, sharing:number, participants:number, connected:boolean,
}) {
  return <div className="room-heading">
    <h1>{title}</h1>
    <div className="room-meta">
      <span className="room-live"><span className="online-dot" aria-hidden="true"/>공유 중 {sharing}</span>
      <span aria-hidden="true">·</span>
      <span>참여자 {participants}명</span>
      <span aria-hidden="true">·</span>
      <span id="connection" role="status" className={'connection'+(connected?'':' reconnecting')}>
        {connected?'연결됨':'재연결 중'}
      </span>
    </div>
  </div>
}

export type Person = { id:string, name:string, sharing:boolean, avatar?:string }

export function Avatar({avatar}:Pick<Person,'avatar'>) {
  return <span className="room-avatar" aria-hidden="true"><ProfilePicture photo={avatar}/></span>
}

export function RoomSidebar({people, local, watching, visible, panelOpen, choose, localSettings}: {
  people: Person[], local: Person, watching: readonly string[], visible: ReadonlySet<string>, panelOpen: boolean,
  choose: (id:string)=>void, localSettings: ReactNode,
}) {
  const [onlySharing,setOnlySharing]=useState(false)
  const sharing=people.filter(person=>person.sharing)
  const shownPeople=onlySharing?sharing:[...sharing,...people.filter(person=>!person.sharing)]
  const sharingCount=sharing.length+Number(local.sharing)
  return <aside id="participants-panel" className="room-sidebar" hidden={!panelOpen} aria-label="참여자">
    <div className="sidebar-heading">
      <h2><Users aria-hidden="true"/>참여자 <span>{people.length+1}명</span></h2>
      <div className="participant-filters" role="group" aria-label="참여자 필터">
        <button type="button" aria-pressed={!onlySharing} onClick={()=>setOnlySharing(false)}>전체 {people.length+1}</button>
        <button type="button" aria-pressed={onlySharing} onClick={()=>setOnlySharing(true)}>공유 중 {sharingCount}</button>
      </div>
    </div>
    <div className="sidebar-content">
      {shownPeople.map(person=>{
        if(!person.sharing)return <div className="participant" key={person.id}>
          <Avatar avatar={person.avatar}/><strong title={person.name}>{person.name}</strong>
        </div>
        const active=watching.includes(person.id)
        const label=active?'시청 중지':'시청하기'
        return <button type="button" key={person.id} data-watch={person.id}
          className="participant active-source" aria-pressed={active}
          aria-label={person.name+' '+label} title={person.name+' '+label} onClick={()=>choose(person.id)}>
          <Avatar avatar={person.avatar}/>
          <span className="participant-text"><strong>{person.name}</strong>
            <small>{active&&!visible.has(person.id)?'선택됨 · 숨김':'공유 중'}</small>
          </span>
          <span className="watch-action" aria-hidden="true">{active?<Eye/>:<Plus/>}</span>
        </button>
      })}
      {(!onlySharing||local.sharing)&&<div className="participant">
        <Avatar avatar={local.avatar}/>
        <span className="participant-text"><strong title={local.name}>{local.name} (나)</strong>{local.sharing&&<small>공유 중</small>}</span>
      </div>}
      {onlySharing&&!sharingCount&&<p className="roster-empty">아직 공유 중인 화면이 없어요.</p>}
      {localSettings}
    </div>
    <p className="sidebar-footer"><Eye aria-hidden="true"/>{watching.length}개 화면 선택됨</p>
  </aside>
}

const layouts = [
  { mode:'focus', label:'집중 보기', Icon:PanelRight },
  { mode:'grid', label:'모아 보기', Icon:Grid2X2 },
  { mode:'theater', label:'극장 모드', Icon:PictureInPicture2 },
] as const

export function RoomToolbar({panelOpen, togglePanel, mode, setMode, allMuted, toggleAllMuted}:{
  panelOpen:boolean, togglePanel:()=>void, mode:LayoutMode,
  setMode:(mode:LayoutMode)=>void, allMuted:boolean, toggleAllMuted:()=>void,
}) {
  const muteLabel=allMuted?'전체 음소거 해제':'전체 음소거'
  return <div className="room-toolbar">
    <div className="layout-tabs" role="group" aria-label="화면 배치">
      {layouts.map(({mode:layout,label,Icon})=><button key={layout} type="button" data-layout-option={layout}
        aria-pressed={mode===layout} onClick={()=>setMode(layout)}><Icon/><span>{label}</span></button>)}
    </div>
    <div className="room-toolbar-actions">
      <button type="button" className="room-button master-mute"
        aria-pressed={allMuted} aria-label={muteLabel} title={muteLabel} onClick={toggleAllMuted}>
        {allMuted?<Volume2/>:<VolumeX/>}<span>{muteLabel}</span>
      </button>
      <button type="button" id="participants-toggle" className="room-button panel-toggle"
        aria-expanded={panelOpen} aria-controls="participants-panel" onClick={togglePanel}
        aria-label={panelOpen?'참여자 목록 접기':'참여자 목록 열기'} title={panelOpen?'참여자 목록 접기':'참여자 목록 열기'}>
        <PanelRight/>
      </button>
    </div>
  </div>
}

export function EmptyViewer({connecting, hasStreams, hasPeers, localSharing, invite, openPanel}:{
  connecting:boolean, hasStreams:boolean, hasPeers:boolean, localSharing:boolean, invite?:()=>void, openPanel?:()=>void
}) {
  let title:string, description:string
  if(connecting){
    title='화면을 연결하고 있어요'
    description='연결되면 여기에 영상이 표시돼요.'
  }else if(hasStreams){
    title='시청할 화면을 선택하세요'
    description='참여자 목록에서 공유 중인 친구를 선택하세요.'
  }else if(hasPeers){
    title=localSharing?'다른 참여자의 화면을 기다리고 있어요':'아직 공유 중인 화면이 없어요'
    description='친구가 화면을 공유하면 목록에 표시돼요.'
  }else if(invite){
    title='친구를 초대해 화면을 같이 보세요'
    description='초대 링크로 들어온 친구가 참여자 목록에 표시돼요.'
  }else{
    title='다른 참여자를 기다리고 있어요'
    description='다른 브라우저에서 같은 시험방 주소로 입장하세요.'
  }
  return <div className="room-empty" aria-busy={connecting||undefined}>
    <div className="screen-symbol" aria-hidden="true"><Monitor/></div>
    <h2>{title}</h2>
    <p>{description}</p>
    {!connecting&&!hasPeers&&invite&&<button type="button" className="room-button" onClick={invite}><Link2/>초대 링크 보기</button>}
    {!connecting&&hasStreams&&openPanel&&<button type="button" className="room-button" onClick={openPanel}><PanelRight/>참여자 목록 열기</button>}
  </div>
}
