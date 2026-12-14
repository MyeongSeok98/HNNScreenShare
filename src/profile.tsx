import { useEffect, useRef, useState, type PointerEvent, type FormEvent } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, Pencil, X } from 'lucide-react'
import defaultAvatar from '../mockups/lobby-default-profile.png'
import alternateAvatar from './assets/profile-default-2.webp'

const profileKey='hnnshare-lobby-profile'
const raster=/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i
const alternatePreset='preset:2'
const presets=[
  {photo:'',src:defaultAvatar,label:'기본 사진 1'},
  {photo:alternatePreset,src:alternateAvatar,label:'기본 사진 2'},
] as const
export const avatarAttribute='hnnshare.avatar'
const maxAvatarLength=56_000
export type Profile = { name:string, photo:string }

export function readProfile():Profile {
  try {
    const saved=JSON.parse(localStorage.getItem(profileKey)??'null')
    if(typeof saved?.name==='string'&&saved.name.trim()&&saved.name.length<=24){
      const photo=typeof saved.photo==='string'&&(saved.photo===alternatePreset||raster.test(saved.photo))?saved.photo:''
      return {name:saved.name,photo}
    }
  } catch { /* Local profiles also work for the current visit without storage. */ }
  return {name:'게스트 '+Math.floor(1000+Math.random()*9000),photo:''}
}

export function writeProfile(profile:Profile) {
  localStorage.setItem(profileKey,JSON.stringify(profile))
}

export function remoteAvatar(value:string|undefined) {
  return value&&value.length<=maxAvatarLength&&(value===alternatePreset||raster.test(value))?value:undefined
}

export function ProfilePicture({photo}:{photo?:string}) {
  const [failed,setFailed]=useState('')
  const source=photo&&photo!==failed?photo:''
  const preset=presets.find(choice=>choice.photo===source)
  return <img className={preset?'default-avatar':undefined} src={preset?.src??source} alt=""
    onError={()=>{if(photo)setFailed(photo)}}/>
}

const size=320
const stageWidth=420, stageHeight=344
const left=(stageWidth-size)/2, top=(stageHeight-size)/2
const arrows=[
  ['ArrowLeft','왼쪽으로',ArrowLeft,-16,0], ['ArrowUp','위로',ArrowUp,0,-16],
  ['ArrowDown','아래로',ArrowDown,0,16], ['ArrowRight','오른쪽으로',ArrowRight,16,0],
] as const

function Crop({image,accept,cancel}:{image:HTMLImageElement,accept:(url:string)=>void,cancel:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  const model=useRef({x:0,y:0,zoom:100})
  const drag=useRef<{id:number,x:number,y:number}|null>(null)
  const [zoom,setZoom]=useState(100)
  const [error,setError]=useState('')

  function placement() {
    const value=model.current
    const scale=size*value.zoom/100/Math.min(image.naturalWidth,image.naturalHeight)
    const width=image.naturalWidth*scale, height=image.naturalHeight*scale
    const limitX=Math.max(0,(width-size)/2), limitY=Math.max(0,(height-size)/2)
    value.x=Math.max(-limitX,Math.min(limitX,value.x))
    value.y=Math.max(-limitY,Math.min(limitY,value.y))
    return {x:value.x-limitX,y:value.y-limitY,width,height}
  }

  function paint() {
    const ctx=canvas.current?.getContext('2d')
    if(!ctx)return
    const {x,y,width,height}=placement()
    ctx.clearRect(0,0,stageWidth,stageHeight)
    ctx.drawImage(image,x+left,y+top,width,height)
    ctx.beginPath()
    ctx.rect(0,0,stageWidth,stageHeight)
    ctx.rect(left,top,size,size)
    ctx.fillStyle='#110c19a8'
    ctx.fill('evenodd')
    ctx.strokeStyle='#f2e8ef'
    ctx.lineWidth=2
    ctx.strokeRect(left,top,size,size)
    ctx.beginPath()
    for(const line of [size/3,size*2/3]){
      ctx.moveTo(left+line,top);ctx.lineTo(left+line,top+size)
      ctx.moveTo(left,top+line);ctx.lineTo(left+size,top+line)
    }
    ctx.strokeStyle='#f2e8ef65'
    ctx.lineWidth=1
    ctx.stroke()
  }

  useEffect(()=>{
    dialog.current?.showModal()
    paint()
    const surface=canvas.current
    const preventGesture=(event:TouchEvent)=>event.preventDefault()
    surface?.addEventListener('touchstart',preventGesture,{passive:false})
    return ()=>surface?.removeEventListener('touchstart',preventGesture)
  },[])

  function move(x:number,y:number) {
    model.current.x+=x
    model.current.y+=y
    paint()
  }

  function endDrag(event:PointerEvent<HTMLCanvasElement>) {
    if(drag.current?.id!==event.pointerId)return
    drag.current=null
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function finish() {
    const output=document.createElement('canvas')
    output.width=output.height=size
    const ctx=output.getContext('2d')
    if(!ctx)return
    const {x,y,width,height}=placement()
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(image,x,y,width,height)
    for(const quality of [.8,.55,.32,.15]){
      const photo=output.toDataURL('image/webp',quality)
      if(remoteAvatar(photo)){accept(photo);return}
    }
    ctx.globalCompositeOperation='destination-over'
    ctx.fillStyle='#241c2b'
    ctx.fillRect(0,0,size,size)
    const photo=output.toDataURL('image/jpeg',.4)
    if(remoteAvatar(photo))accept(photo)
    else setError('사진을 저장할 수 없어요. 다른 이미지를 선택해 주세요.')
  }

  return <dialog className="profile-dialog crop-dialog" ref={dialog} aria-labelledby="crop-title" onCancel={event=>{event.preventDefault();cancel()}}>
    <div className="profile-dialog-heading"><h2 id="crop-title">프로필 사진 자르기</h2>
      <button className="button profile-close" type="button" aria-label="닫기" onClick={cancel}><X/></button>
    </div>
    <p className="crop-description">사진을 확대하거나 움직여 정사각형 안에 맞추세요.</p>
    <div className="crop-stage">
      <canvas ref={canvas} width={stageWidth} height={stageHeight} tabIndex={0} aria-label="사진 미리보기. 방향키로 이동"
        onKeyDown={event=>{const direction=arrows.find(([key])=>key===event.key);if(direction){event.preventDefault();move(direction[3],direction[4])}}}
        onPointerDown={event=>{
          if(drag.current||event.button!==0)return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current={id:event.pointerId,x:event.clientX,y:event.clientY}
        }}
        onPointerMove={event=>{
          const point=drag.current
          if(point?.id!==event.pointerId)return
          const bounds=event.currentTarget.getBoundingClientRect()
          move((event.clientX-point.x)*stageWidth/bounds.width,(event.clientY-point.y)*stageHeight/bounds.height)
          point.x=event.clientX;point.y=event.clientY
        }} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}/>
      <span className="crop-size">320 × 320 px</span>
    </div>
    <div className="crop-zoom">
      <label htmlFor="crop-scale">확대</label>
      <input id="crop-scale" type="range" min={100} max={300} value={zoom} onChange={event=>{
        const next=Number(event.target.value), value=model.current
        value.x*=next/value.zoom;value.y*=next/value.zoom;value.zoom=next
        setZoom(next);paint()
      }}/>
      <output htmlFor="crop-scale">{zoom}%</output>
    </div>
    <div className="crop-movement" role="group" aria-label="사진 이동">
      {arrows.map(([key,label,Icon,x,y])=><button key={key} className="button secondary" type="button"
        aria-label={'사진 '+label+' 이동'} onClick={()=>move(x,y)}><Icon/></button>)}
    </div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="profile-actions">
      <button className="button secondary" type="button" onClick={cancel}>취소</button>
      <button className="button primary" type="button" onClick={finish}>이대로 자르기</button>
    </div>
  </dialog>
}

export function ProfileControl({profile,save}:{profile:Profile,save:(profile:Profile)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const nickname=useRef<HTMLInputElement>(null)
  const request=useRef(0)
  const [photo,setPhoto]=useState('')
  const [presetsOpen,setPresetsOpen]=useState(false)
  const [image,setImage]=useState<HTMLImageElement>()
  const [reading,setReading]=useState(false)
  const [photoError,setPhotoError]=useState('')
  const [nameError,setNameError]=useState('')
  const [saveError,setSaveError]=useState('')

  function edit() {
    setPhoto(profile.photo);setPhotoError('');setNameError('');setSaveError('')
    setPresetsOpen(false)
    if(nickname.current)nickname.current.value=profile.name
    dialog.current?.showModal()
  }

  async function choose(selected:File|undefined) {
    if(!selected)return
    const id=++request.current
    if(!/^image\/(jpeg|png|webp)$/.test(selected.type)||selected.size>2*1024*1024){
      setReading(false);setPhotoError('2MB 이하의 JPG, PNG, WebP 파일을 선택해 주세요.');return
    }
    setReading(true);setPhotoError('')
    const url=URL.createObjectURL(selected)
    try {
      const loaded=new Image()
      loaded.src=url
      await loaded.decode()
      if(request.current===id&&dialog.current?.open)setImage(loaded)
    } catch {
      if(request.current===id)setPhotoError('사진을 읽을 수 없어요. 다른 파일을 선택해 주세요.')
    } finally {
      URL.revokeObjectURL(url)
      if(request.current===id)setReading(false)
    }
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(reading)return
    const name=nickname.current?.value.trim()??''
    if(!name){setNameError('닉네임을 입력해 주세요.');nickname.current?.focus();return}
    try { save({name,photo});dialog.current?.close() }
    catch { setSaveError('이 브라우저에 프로필을 저장할 수 없어요.') }
  }

  return <>
    <button type="button" className="button profile-trigger" aria-haspopup="dialog" aria-controls="profile-dialog"
      aria-label={profile.name+' 프로필 수정'} onClick={edit}>
      <span className="avatar"><ProfilePicture photo={profile.photo}/></span>
      <span className="profile-name">{profile.name}</span><Pencil className="icon" aria-hidden/>
    </button>
    <dialog className="profile-dialog" id="profile-dialog" ref={dialog} aria-labelledby="profile-dialog-title"
      onClose={()=>{request.current++;setImage(undefined);setReading(false)}}>
      <div className="profile-dialog-heading"><h2 id="profile-dialog-title">프로필 수정</h2>
        <button className="button profile-close" type="button" aria-label="닫기" onClick={()=>dialog.current?.close()}><X/></button>
      </div>
      <form noValidate onSubmit={submit}>
        <div className="profile-photo">
          <span className="avatar"><ProfilePicture photo={photo}/></span>
          <div>
            <div className="photo-actions" role="group" aria-label="프로필 사진">
              <button className="button secondary" type="button" onClick={()=>file.current?.click()}>사진 변경</button>
              <button className="button secondary preset-toggle" type="button" disabled={reading}
                aria-expanded={presetsOpen} aria-controls="profile-presets" onClick={()=>setPresetsOpen(open=>!open)}>
                기본 프로필로 설정<ChevronDown className="icon" aria-hidden="true"/>
              </button>
            </div>
            <input ref={file} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>{
              const selected=event.target.files?.[0]
              event.target.value=''
              void choose(selected)
            }}/>
            <p className="field-help">JPG, PNG, WebP · 최대 2MB</p>
            {photoError&&<p className="form-error" role="alert">{photoError}</p>}
          </div>
        </div>
        <fieldset className="profile-presets" id="profile-presets" hidden={!presetsOpen} disabled={reading}>
          <legend>기본 프로필 사진 선택</legend>
          <div className="profile-preset-options">
            {presets.map(preset=><label className="profile-preset" key={preset.photo}>
              <input type="radio" name="profile-preset" value={preset.photo} checked={photo===preset.photo}
                onChange={()=>{setPhoto(preset.photo);setPhotoError('')}}/>
              <span className="avatar"><ProfilePicture photo={preset.photo}/></span>
              <span>{preset.label}</span>
              <Check className="preset-check" aria-hidden="true"/>
            </label>)}
          </div>
        </fieldset>
        <label className="form-label" htmlFor="profile-nickname">닉네임</label>
        <input className="text-input" id="profile-nickname" ref={nickname} maxLength={24} autoComplete="nickname"
          aria-invalid={!!nameError} aria-describedby={nameError?'nickname-error':undefined} required onChange={()=>setNameError('')}/>
        {nameError&&<p className="form-error" id="nickname-error" role="alert">{nameError}</p>}
        {saveError&&<p className="form-error" role="alert">{saveError}</p>}
        <div className="profile-actions">
          <button className="button secondary" type="button" onClick={()=>dialog.current?.close()}>취소</button>
          <button className="button primary" disabled={reading} type="submit">저장</button>
        </div>
      </form>
    </dialog>
    {image&&<Crop image={image} accept={url=>{setPhoto(url);setImage(undefined)}} cancel={()=>setImage(undefined)}/>}
  </>
}

