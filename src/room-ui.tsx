import type { ReactNode } from 'react'
import { ArrowUpRight, ChevronRight, Eye, Grid2X2, Link2, LogOut, Monitor, MonitorUp, PanelRight, PictureInPicture2, Square, Volume2, VolumeX } from 'lucide-react'
import type { LayoutMode } from './watch-layout'
import logo from './assets/hnnshare-logo.webp'
import icon from './assets/hnnshare-icon.png'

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

export function RoomHeader({title, lab, connected, busy, sharing, invite, start, stop, leave}: {
  title: string, lab: boolean, connected: boolean, busy: boolean, sharing: boolean,
  invite?: () => void, start: () => void, stop: () => void, leave: () => void,
}) {
  return <header className="room-header">
    <div className="room-identity">
      <Brand compact/>
      <span className="room-divider" aria-hidden="true"/>
      <h1 title={title}>{title}</h1>
    </div>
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
  </header>
}

export type Person = { id: string, name: string, sharing: boolean }
const avatarColors = ['lilac','peach','blue','mint','rose','gold'] as const

export function Avatar({name, id}: Pick<Person,'name'|'id'>) {
  const tone = [...id].reduce((hash,c)=>(hash*31 + (c.codePointAt(0)??0))>>>0, 0)
  const label = Array.from(name.trim())[0] || '?'
  return <span className={'room-avatar '+avatarColors[tone%avatarColors.length]} aria-hidden="true">{label}</span>
}

export function RoomSidebar({people, local, watching, visible, panelOpen, choose, localSettings}: {
  people: Person[], local: Person, watching: readonly string[], visible: ReadonlySet<string>, panelOpen: boolean,
  choose: (id:string)=>void, localSettings: ReactNode,
}) {
  const sharing = people.filter(person=>person.sharing)
  const waiting = people.filter(person=>!person.sharing)
  return <aside id="participants-panel" className="room-sidebar" hidden={!panelOpen} aria-label="참여자">
    <div className="sidebar-heading">
      <h2>참여자 <span className="count-chip">{people.length+1}</span></h2>
    </div>
    <div className="sidebar-content">
      {(sharing.length>0||local.sharing)&&<div className="people-group">
        <h3><span className="live-dot"/>화면 공유 중 <span>{sharing.length+Number(local.sharing)}</span></h3>
        {sharing.map(person=>{
          const active=watching.includes(person.id)
          const label=active?'시청 중지':'시청하기'
          return <button type="button" key={person.id} data-watch={person.id}
            className={'participant active-source'+(active?' active':'')} aria-pressed={active}
            aria-label={person.name+' '+label} title={person.name+' '+label} onClick={()=>choose(person.id)}>
            <Avatar {...person}/>
            <span className="participant-text"><strong>{person.name}</strong>
              <small>{active?(visible.has(person.id)?'시청 중':'선택됨 · 숨김'):'화면 공유 중'}</small>
            </span>
            <span className="watch-action" aria-hidden="true">{active?<Eye/>:<ChevronRight/>}</span>
          </button>
        })}
        {local.sharing&&<div className="participant">
          <Avatar {...local}/>
          <span className="participant-text"><strong title={local.name}>{local.name}</strong><small>내 화면</small></span>
        </div>}
      </div>}
      {waiting.length>0&&<div className="people-group">
        <h3>참여 중 <span>{waiting.length}</span></h3>
        {waiting.map(person=><div className="participant" key={person.id}>
          <Avatar {...person}/>
          <span className="participant-text"><strong title={person.name}>{person.name}</strong><small>대기 중</small></span>
        </div>)}
      </div>}
      {!people.length&&!local.sharing&&<p className="roster-empty">아직 다른 참여자가 없어요.</p>}
      {localSettings}
    </div>
    <div className="room-self">
      <Avatar {...local}/>
      <div className="participant-text"><div className="self-name">
        <strong title={local.name}>{local.name}</strong><span>나</span>
      </div><small><span className={local.sharing?'live-dot':'online-dot'}/>{local.sharing?'화면 공유 중':'온라인'}</small></div>
    </div>
  </aside>
}

const layouts = [
  { mode:'grid', label:'모아 보기', Icon:Grid2X2 },
  { mode:'focus', label:'집중 보기', Icon:PanelRight },
  { mode:'theater', label:'극장 모드', Icon:PictureInPicture2 },
] as const

export function RoomToolbar({panelOpen, togglePanel, connected, mode, setMode, allMuted, toggleAllMuted}:{
  panelOpen:boolean, togglePanel:()=>void, connected:boolean, mode:LayoutMode,
  setMode:(mode:LayoutMode)=>void, allMuted:boolean, toggleAllMuted:()=>void,
}) {
  const muteLabel=allMuted?'전체 음소거 해제':'전체 음소거'
  return <div className="room-toolbar">
    <div className="layout-tabs" role="group" aria-label="화면 배치">
      {layouts.map(({mode:layout,label,Icon})=><button key={layout} type="button" data-layout-option={layout}
        aria-pressed={mode===layout} onClick={()=>setMode(layout)}><Icon/><span>{label}</span></button>)}
    </div>
    <div className="room-toolbar-actions">
      <span id="connection" role="status" className={'connection '+(connected?'online':'reconnecting')}>
        <span aria-hidden="true"/>{connected?'연결됨':'재연결 중'}
      </span>
      <button type="button" className="room-button master-mute"
        aria-pressed={allMuted} aria-label={muteLabel} title={muteLabel} onClick={toggleAllMuted}>
        {allMuted?<VolumeX/>:<Volume2/>}<span>{allMuted?'전체 음소거 중':'전체 음소거'}</span>
      </button>
      <button type="button" id="participants-toggle" className="room-button panel-toggle"
        aria-expanded={panelOpen} aria-controls="participants-panel" onClick={togglePanel}
        aria-label={panelOpen?'참여자 목록 접기':'참여자 목록 열기'} title={panelOpen?'참여자 목록 접기':'참여자 목록 열기'}>
        <PanelRight/><span>{panelOpen?'참여자 목록 접기':'참여자 목록 열기'}</span>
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
    <div className="screen-symbol" aria-hidden="true">
      <span className="screen-shadow"/><span className="screen-frame"><Monitor/></span><span className="screen-light"/>
    </div>
    <h2>{title}</h2>
    <p>{description}</p>
    {!connecting&&!hasPeers&&invite&&<button type="button" className="room-button" onClick={invite}><Link2/>초대 링크 보기</button>}
    {!connecting&&hasStreams&&openPanel&&<button type="button" className="room-button" onClick={openPanel}><PanelRight/>참여자 목록 열기</button>}
  </div>
}
