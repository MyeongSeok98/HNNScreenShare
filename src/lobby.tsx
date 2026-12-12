import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Copy, Check, X } from 'lucide-react'
import { version } from '../package.json'
import { Brand } from './room-ui'

export type Route = { kind: 'new' } | { kind: 'lab' } | { kind: 'invite', code: string }
export type RoomInfo = { code: string, title: string }
export type Credentials = { url: string, token: string, room?: RoomInfo }

export function readRoute(path: string): Route {
  if (path === '/lab' || path === '/lab/') return { kind:'lab' }
  const invite = /^\/r\/([^/]+)\/?$/.exec(path)
  return invite ? { kind:'invite', code:invite[1] } : { kind:'new' }
}

export function invitePath(code: string) {
  return '/r/' + encodeURIComponent(code)
}

export function Lobby({route, roomInfo, name, setName, publicDeployment, joining, join, alert}: {
  route: Route, roomInfo?: RoomInfo, name: string, setName: (name:string)=>void,
  publicDeployment?: boolean, joining: boolean, join: (title:string,createCode?:string)=>void, alert: ReactNode,
}) {
  const [title,setTitle]=useState('')
  const [createCode,setCreateCode]=useState('')
  const creating=route.kind==='new'
  const lab=route.kind==='lab'
  const heading=creating?'방 만들기':lab?'화면 공유 테스트':roomInfo?.title ?? '초대받은 방'
  const description=creating?'방을 만든 뒤 초대 링크를 친구에게 보내세요.':
    lab?'Chrome과 Edge에서 같은 시험방에 입장하세요.':'닉네임을 정하고 공유방에 입장하세요.'
  const disabled=joining || !name.trim() || (creating && (
    !title.trim() || publicDeployment===undefined || (publicDeployment && !createCode)
  )) || (route.kind==='invite' && !roomInfo)
  return <main className="lobby">
    <div className="illustration"><div className="wall"><div className="moon"/><div className="mountain"/><div className="mountain near"/></div>
      <div className="window"><div className="planet"/><div className="orbit"/></div>
      <div className="chip"><Brand/></div>
    </div>
    <form onSubmit={e=>{e.preventDefault();if(!disabled)join(title,publicDeployment&&creating?createCode:undefined)}}>
      <h1>{heading}</h1>
      <p>{description}</p>
      {creating&&<><label htmlFor="room-name">방 이름</label>
        <input id="room-name" maxLength={40} value={title} onChange={e=>setTitle(e.target.value)} placeholder="예: 금요일 밤 게임방" required/></>}
      <label htmlFor="name">닉네임</label>
      <input id="name" maxLength={24} value={name} onChange={e=>setName(e.target.value)} required/>
      {creating&&publicDeployment&&<><label htmlFor="create-code">방 생성 코드</label>
        <input id="create-code" type="password" autoComplete="off" maxLength={128}
          value={createCode} onChange={e=>setCreateCode(e.target.value)} required/></>}
      <button className="primary" disabled={disabled} id="join">
        {joining?'연결 중…':creating?'방 만들기':'방 입장'}<ChevronRight/>
      </button>
      {alert}
      {creating?publicDeployment===false&&<a className="lab-link" href="/lab">기존 화면 공유 시험방</a>:
        <a className="lab-link" href="/">새 방 만들기</a>}
      <small>웹 버전 {version}</small>
    </form>
  </main>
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
    <small>{location.protocol==='https:'?'이 링크를 브라우저에서 열면 방에 입장할 수 있어요.':
      '이 로컬 주소는 지금 사용하는 PC에서 열 수 있어요.'}</small>
  </dialog>
}

