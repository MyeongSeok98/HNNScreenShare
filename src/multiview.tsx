import { useRef, useState, type CSSProperties } from 'react'
import type { RemoteTrack } from 'livekit-client'
import { Grip, Repeat2 } from 'lucide-react'
import { Viewer, type ScreenAudioStatus } from './media'
import { Stats } from './video-metrics'
import type { StreamSound } from './listening'
import type { QualityPreference } from './quality'
import type { LayoutMode } from './watch-layout'

export type WatchedScreen = {
  id: string
  name: string
  video?: RemoteTrack
  audio?: RemoteTrack
  audioStatus: ScreenAudioStatus
  settings: StreamSound
  silent: boolean
  quality: QualityPreference
}

const clamp = (value:number) => Math.max(0,Math.min(1,value))

export function Multiview({mode, screens, pinned, pin, selectedCount, cycle, toggleMute, setLevel,setQuality}:{
  mode:LayoutMode, screens:WatchedScreen[], pinned:string|null,
  pin:(id:string)=>void, selectedCount:number, cycle:()=>void,
  toggleMute:(id:string)=>void, setLevel:(id:string,level:number)=>void,
  setQuality:(id:string,quality:QualityPreference)=>void,
}) {
  const board=useRef<HTMLDivElement>(null)
  const drag=useRef<{x:number,y:number,left:number,top:number,width:number,height:number}|null>(null)
  const [position,setPosition]=useState({x:0.96,y:0.93})
  const columns=screens.length>=5?3:screens.length>=2?2:1
  const rows=mode==='focus'?Math.max(1,screens.length-1):Math.ceil(screens.length/columns)
  const main=screens[0]
  const canCycle=mode==='theater'&&selectedCount>2

  return <div className="multiview" data-mode={mode}>
    {canCycle&&<div className="theater-switch">
      <span>{screens.length}개 표시 · {selectedCount}개 선택</span>
      <button type="button" className="room-button" onClick={cycle}><Repeat2/>작은 화면 바꾸기</button>
    </div>}
    <div ref={board} className={'screen-board'+(screens.length===1?' single':'')}
      style={{'--tile-cols':columns,'--tile-rows':rows} as CSSProperties}>
      {screens.map((screen,index)=>{
        const small=mode==='theater'&&index===1
        const style=small?{
          left:position.x*100+'%',top:position.y*100+'%',
          transform:'translate('+(-position.x*100)+'%, '+(-position.y*100)+'%)',
        }:undefined
        const grip=small?<button type="button" className="pip-handle tile-button" aria-label="작은 화면 이동"
            title="작은 화면 이동 · 드래그 또는 방향키"
            onPointerDown={event=>{
              if(event.button!==0||!board.current)return
              const rect=event.currentTarget.closest('article')!.getBoundingClientRect()
              drag.current={
                x:event.clientX,y:event.clientY,left:position.x,top:position.y,
                width:Math.max(1,board.current.clientWidth-rect.width),
                height:Math.max(1,board.current.clientHeight-rect.height),
              }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event=>{
              if(!drag.current)return
              const start=drag.current
              setPosition({x:clamp(start.left+(event.clientX-start.x)/start.width),
                y:clamp(start.top+(event.clientY-start.y)/start.height)})
            }}
            onLostPointerCapture={()=>{drag.current=null}}
            onKeyDown={event=>{
              const offsets:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
              const offset=offsets[event.key]
              if(!offset)return
              event.preventDefault()
              setPosition(point=>({x:clamp(point.x+offset[0]*0.08),y:clamp(point.y+offset[1]*0.08)}))
            }}><Grip/></button>:undefined
        return <article key={screen.id} data-stream-id={screen.id}
          className={'stream-tile'+(index===0?' stream-main':'')+(small?' stream-pip':'')}
          aria-label={screen.name+' 화면'} style={style}>
          <Viewer video={screen.video} audio={screen.audio} audioStatus={screen.audioStatus}
            name={screen.name} settings={screen.settings} silent={screen.silent}
            toggleMute={()=>toggleMute(screen.id)} setLevel={level=>setLevel(screen.id,level)}
            pinned={pinned===screen.id} pin={()=>pin(screen.id)} promote={mode==='focus'&&index>0?()=>pin(screen.id):undefined}
            quality={screen.quality} setQuality={quality=>setQuality(screen.id,quality)} overlay={grip}/>
        </article>
      })}
    </div>
    {main?.video&&<Stats key={main.video.sid} track={main.video}/>}
  </div>
}
