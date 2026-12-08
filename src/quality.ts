import type { WatchLayout } from './watch-layout'

export type QualityLevel = 'high'|'medium'|'low'
export type QualityPreference = 'auto'|QualityLevel

export function requestedQuality(layout:WatchLayout, id:string, preference:QualityPreference='auto',
  fullscreenId?:string|null):QualityLevel {
  if(preference!=='auto')return preference
  if(id===fullscreenId||id===layout.pinned||layout.selected.length<=1)return 'high'
  if(layout.mode!=='grid' && id===layout.selected[0] && !layout.pinned)return 'high'
  if(layout.mode==='theater'||(layout.mode==='grid'&&layout.selected.length>=5))return 'low'
  return 'medium'
}

export function screenEncodings(settings:MediaTrackSettings, fps:number) {
  const width=settings.width||1920
  const height=settings.height||1080
  const sourceFps=Math.min(fps,settings.frameRate||fps)
  const layer=(scale:number,maxBitrate:number,maxFramerate:number)=>({
    width:Math.max(1,Math.round(width*scale)),
    height:Math.max(1,Math.round(height*scale)),
    maxBitrate,maxFramerate:Math.min(sourceFps,maxFramerate),
  })
  // LiveKit enables a second layer at a 480 px long edge and a third at 960.
  const size=Math.max(width,height)
  const layers=size<480?[]:[layer(1/3,600_000,15)]
  if(size>=960)layers.push(layer(2/3,2_000_000,30))
  return { source:{maxBitrate:fps===60?8_000_000:5_000_000,maxFramerate:sourceFps},layers }
}
