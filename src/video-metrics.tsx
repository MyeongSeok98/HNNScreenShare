import { useEffect, useState } from 'react'
import { summarizeVideo, type VideoSample } from './video-stats'

type MeasurableTrack = { getRTCStatsReport:()=>Promise<RTCStatsReport|undefined> }

function useVideoStats(track:MeasurableTrack|undefined, direction:'inbound-rtp'|'outbound-rtp') {
  const [latest,setLatest]=useState<{track:MeasurableTrack,values:ReturnType<typeof summarizeVideo>}>()
  useEffect(()=>{
    if(!track)return
    const source=track
    let prior:VideoSample[]=[]
    let timer:ReturnType<typeof setTimeout>
    let disposed=false

    async function sample() {
      const report=await source.getRTCStatsReport().catch(()=>undefined)
      if(disposed)return
      const entries:VideoSample[]=[]
      report?.forEach(row=>{
        if(row.type!==direction||(row.kind??row.mediaType)!=='video')return
        const bytes=direction==='inbound-rtp'?row.bytesReceived:row.bytesSent
        if(typeof bytes!=='number')return
        entries.push({
          id:row.id,timestamp:row.timestamp,bytes,width:row.frameWidth,height:row.frameHeight,
          fps:row.framesPerSecond,frames:direction==='inbound-rtp'?row.framesDecoded:row.framesEncoded,
          packetsLost:row.packetsLost,packetsReceived:row.packetsReceived,
        })
      })
      setLatest({track:source,values:summarizeVideo(entries,prior)})
      prior=entries
      timer=setTimeout(sample,1000)
    }
    void sample()
    return ()=>{disposed=true;clearTimeout(timer)}
  },[track,direction])
  return latest?.track===track?latest?.values:undefined
}

export function Stats({track}:{track:MeasurableTrack}) {
  const value=useVideoStats(track,'inbound-rtp')
  const fields=[
    ['수신 해상도',value?.width&&value.height?value.width+' × '+value.height:'측정 중'],
    ['프레임',value?.fps===undefined?'–':value.fps+' fps'],
    ['영상 비트레이트',value?.bitrate===undefined?'–':(value.bitrate/1e6).toFixed(2)+' Mbps'],
    ['누적 손실률',value?.loss===undefined?'–':value.loss.toFixed(2)+'%'],
  ]
  return <div id="stats" aria-label="주 화면 수신 상태">{fields.map(([title,measurement])=>
    <div key={title}><small>{title}</small><b>{measurement}</b></div>)}</div>
}

export function SenderStats({track}:{track?:MeasurableTrack}) {
  const value=useVideoStats(track,'outbound-rtp')
  const active=!!value?.activeLayers
  const detail=active&&value?.width&&value.height
    ?value.width+' × '+value.height+(value.fps===undefined?'':' · '+value.fps+' fps')
    :value?.bitrate===undefined?'측정 중':'전송 대기'
  return <div className="sender-stats" aria-label="영상 송출 통계">
    <small><span className="sender-stats-live"><i className="live-dot" aria-hidden="true"/>송출 중</span>{detail}</small>
    {value?.bitrate!==undefined&&<small>
      <strong>{(value.bitrate/1e6).toFixed(2)} Mbps</strong><span>영상 {value.activeLayers}개 계층</span>
    </small>}
  </div>
}
