import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Copy, Check, Lock, Monitor, Users, X } from 'lucide-react'
import { Brand } from './room-ui'
import { ProfileControl, type Profile } from './profile'
import createScene from '../mockups/lobby-join-character.png'
import enterScene from '../mockups/lobby-create-character.png'
import fubuki from '../mockups/lobby-art-fubuki.jpg'
import okayu from '../mockups/lobby-art-okayu.png'
import korone from '../mockups/lobby-art-korone.png'
import './lobby.css'

export type Route = { kind:'home'|'lab'|'create'|'list' } | { kind:'invite', code:string } | { kind:'password', id:string }
export type RoomInfo = { code:string, title:string, id?:string }
export type Credentials = { url:string, token:string, room?:RoomInfo, diagnosticsToken?:string }
export type JoinRequest = { title?:string, password?:string }
type DirectoryRoom = { id:string, title:string, people:number, live:number }

export function readRoute(path:string):Route {
  const normalized=path.replace(/\/$/,'')
  if(normalized==='/lab')return {kind:'lab'}
  if(normalized==='/rooms/new')return {kind:'create'}
  if(normalized==='/rooms')return {kind:'list'}
  const invite=/^\/r\/([^/]+)$/.exec(normalized)
  if(invite)return {kind:'invite',code:invite[1]}
  const listed=/^\/rooms\/([^/]+)$/.exec(normalized)
  return listed?{kind:'password',id:listed[1]}:{kind:'home'}
}

export const invitePath = (code:string) => '/r/'+encodeURIComponent(code)
export const listedPath = (id:string) => '/rooms/'+encodeURIComponent(id)

function LobbyArtwork() {
  return <figure className="art" aria-hidden="true">
    <div className="art-frame" data-gallery="characters">
      <span className="sample-image sample-main"><img src={fubuki} alt="" loading="lazy"/></span>
      <span className="sample-image sample-top"><img src={okayu} alt="" loading="lazy"/></span>
      <span className="sample-image sample-bottom"><img src={korone} alt="" loading="lazy"/></span>
    </div>
  </figure>
}

function Home() {
  return <section className="view" aria-labelledby="home-title">
    <h1 id="home-title" className="sr-only">HNNShare</h1>
    <div className="home-actions">
      <a className="button primary home-card" href="/rooms/new">
        <span className="home-visual"><img className="character" src={createScene} alt="" width={1254} height={1254}/></span>
        <span className="home-card-label">방 만들기 <ArrowRight className="icon" aria-hidden/></span>
      </a>
      <a className="button secondary home-card" href="/rooms">
        <span className="home-visual"><img className="character" src={enterScene} alt="" width={1398} height={1125}/></span>
        <span className="home-card-label">방 들어가기 <ArrowRight className="icon" aria-hidden/></span>
      </a>
    </div>
  </section>
}

function RoomFields({creating,room,joining,join,alert}:{
  creating:boolean, room?:DirectoryRoom, joining:boolean, join:(request:JoinRequest)=>void, alert:ReactNode,
}) {
  const [title,setTitle]=useState('')
  const [password,setPassword]=useState('')
  const [invalid,setInvalid]=useState(false)
  const titleInput=useRef<HTMLInputElement>(null)
  const secretInput=useRef<HTMLInputElement>(null)
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(joining)return
    const needsTitle=creating&&!title.trim()
    if(needsTitle||!password.trim()){
      setInvalid(true)
      const target=needsTitle?titleInput:secretInput
      target.current?.focus()
      return
    }
    join({title,password})
  }
  return <form className="form-panel" onSubmit={submit} noValidate>
    {creating&&<div className="field">
      <label className="form-label" htmlFor="room-name">방 제목</label>
      <input className="text-input" id="room-name" ref={titleInput} maxLength={40} value={title} onChange={event=>setTitle(event.target.value)}
        placeholder="금요일 밤 게임방" required aria-invalid={invalid&&!title.trim()} aria-describedby="room-name-error"/>
      <p className="form-error" id="room-name-error" role="alert">{invalid&&!title.trim()?'방 제목을 입력해 주세요.':''}</p>
    </div>}
    <div className="field">
      <label className="form-label" htmlFor="room-password">방 비밀번호</label>
      <input className="text-input" id="room-password" ref={secretInput} maxLength={64} type="password" required
        autoComplete={creating?'new-password':'current-password'} value={password} onChange={event=>setPassword(event.target.value)}
        aria-invalid={invalid&&!password.trim()} aria-describedby={creating?'room-password-help room-password-error':'room-password-error'}/>
      {creating&&<p className="field-help" id="room-password-help">방 목록에서 들어올 때 사용해요. 초대 링크로는 바로 입장할 수 있어요.</p>}
      <p className="form-error" id="room-password-error" role="alert">{invalid&&!password.trim()?'방 비밀번호를 입력해 주세요.':''}</p>
    </div>
    {alert}
    <button className="button primary" type="submit" id="join" disabled={joining||(!creating&&!room)}>
      {joining?'연결 중…':creating?'방 만들기':'입장'}<ArrowRight className="icon" aria-hidden/>
    </button>
  </form>
}

function useDirectory(active:boolean,live:boolean) {
  const [rooms,setRooms]=useState<DirectoryRoom[]>()
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    if(!active)return
    const controller=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    async function refresh() {
      try{
        const response=await fetch('/api/rooms',{signal:controller.signal})
        if(!response.ok)throw Error('directory')
        const data:{rooms:DirectoryRoom[]}=await response.json()
        if(!controller.signal.aborted){setRooms(data.rooms);setError(false)}
      }catch{
        if(!controller.signal.aborted)setError(true)
      }finally{
        if(live&&!controller.signal.aborted)timer=setTimeout(refresh,6000)
      }
    }
    void refresh()
    return ()=>{controller.abort();clearTimeout(timer)}
  },[active,live,retry])
  return {rooms,error,retry:()=>setRetry(value=>value+1)}
}

export function Lobby({route,profile,saveProfile,labName,setLabName,joining,join,alert}:{
  route:Route, profile:Profile, saveProfile:(profile:Profile)=>void,
  labName:string, setLabName:(name:string)=>void, joining:boolean, join:(request:JoinRequest)=>void, alert:ReactNode,
}) {
  const directory=useDirectory(route.kind==='list'||route.kind==='password',route.kind==='list')
  const selected=route.kind==='password'?directory.rooms?.find(room=>room.id===route.id):undefined
  const goBack=route.kind==='password'?'/rooms':'/'
  const showArt=route.kind==='create'||route.kind==='list'
  const directoryNotice=directory.error?<div className="directory-notice" role="status">
    <p>열린 방을 불러오지 못했어요.</p><button className="button secondary" onClick={directory.retry}>다시 시도</button>
  </div>:!directory.rooms?<p className="room-to-join" role="status">열린 방을 불러오는 중…</p>:null
  return <div className="lobby-shell">
    <header className="site-header">
      <div className="header-inner">
        <a href="/" aria-label="HNNShare 홈"><Brand/></a>
        <ProfileControl profile={profile} save={saveProfile}/>
      </div>
    </header>
    <main className="shell" data-page={route.kind==='list'?'rooms':route.kind}>
      <div className="flow">
        {route.kind==='home'?<Home/>:
          <section className="view" aria-labelledby="lobby-title">
            <a className="back" href={goBack}><ArrowLeft className="icon" aria-hidden/>{route.kind==='password'?'열린 방 목록':'처음으로'}</a>
            <h1 className="subheading" id="lobby-title">{
              route.kind==='create'?'방 만들기':route.kind==='list'?'열린 방':route.kind==='lab'?'화면 공유 테스트':
                route.kind==='invite'?'초대받은 방':'방 들어가기'}</h1>
            {route.kind==='create'&&<RoomFields creating joining={joining} join={join} alert={alert}/>}
            {route.kind==='list'&&<>
              {directoryNotice}
              {directory.rooms&&<>
                <p className="room-count" aria-live="polite">열린 방 {directory.rooms.length}개</p>
                <div className="directory">{directory.rooms.length?<ul className="room-list">
                  {directory.rooms.map(room=><li className="room-row" key={room.id}>
                    <span className="room-icon"><Monitor className="icon" aria-hidden/></span>
                    <div className="room-info"><h2 className="room-name">{room.title}</h2>
                      <p className="room-meta"><Users className="icon" aria-hidden/>참여자 {room.people}명 <span aria-hidden>·</span>
                        <span className="broadcasting">공유 중 {room.live}</span>
                        <span className="room-private"><Lock className="icon" aria-hidden/>비밀번호 필요</span>
                      </p>
                    </div>
                    <a className="button secondary" href={listedPath(room.id)} aria-label={room.title+' 입장'}>입장 <ArrowRight className="icon" aria-hidden/></a>
                  </li>)}
                </ul>:<p className="empty">아직 열린 방이 없어요.</p>}</div>
              </>}
            </>}
            {route.kind==='password'&&<>
              {directoryNotice}
              {selected?<><p className="room-to-join">{selected.title}</p>
                <RoomFields creating={false} room={selected} joining={joining} join={join} alert={alert}/></>:
                directory.rooms&&!directory.error&&<p className="room-to-join">열려 있는 방을 찾을 수 없어요.</p>}
            </>}
            {route.kind==='invite'&&<div className="form-panel">
              {joining?<p role="status">초대받은 방에 연결 중…</p>:<>
                {alert}
                <button className="button primary" type="button" id="join" onClick={()=>join({})}>방 입장</button>
              </>}
            </div>}
            {route.kind==='lab'&&<form className="form-panel" onSubmit={event=>{event.preventDefault();if(!joining)join({})}}>
              <label className="form-label" htmlFor="name">닉네임</label>
              <input id="name" className="text-input" value={labName} maxLength={24} required onChange={event=>setLabName(event.target.value)}/>
              {alert}
              <button type="submit" className="button primary" disabled={joining||!labName.trim()} id="join">방 입장</button>
            </form>}
          </section>}
      </div>
      {showArt&&<LobbyArtwork/>}
    </main>
  </div>
}


export function Invite({room, onClose}: {room:RoomInfo, onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const [copy,setCopy]=useState<'idle'|'copied'|'select'>('idle')
  const link=location.origin+invitePath(room.code)
  useEffect(()=>{dialog.current!.showModal()},[])
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setCopy('copied')
    } catch {
      input.current?.focus()
      input.current?.select()
      setCopy('select')
    }
  }
  return <dialog className="invite-dialog" ref={dialog} onClose={onClose} aria-labelledby="invite-title">
    <div className="row"><h2 id="invite-title">친구 초대</h2>
      <button type="button" aria-label="닫기" onClick={()=>dialog.current?.close()}><X/></button></div>
    <p>{room.title}</p>
    <label className="invite-label" htmlFor="invite-link">초대 링크</label>
    <input id="invite-link" ref={input} value={link} readOnly onFocus={e=>e.currentTarget.select()}/>
    <button id="copy-invite" className="primary" type="button" onClick={copyLink}>
      {copy==='copied'?<Check/>:<Copy/>}{copy==='copied'?'링크를 복사했어요':'초대 링크 복사'}
    </button>
    {copy==='select'&&<small role="status">Ctrl+C로 선택한 링크를 복사하세요.</small>}
    <small>{location.protocol==='https:'?'이 링크를 열면 방 비밀번호 없이 입장할 수 있어요.':
      '같은 PC에서 이 링크를 열면 방 비밀번호 없이 입장할 수 있어요.'}</small>
  </dialog>
}
