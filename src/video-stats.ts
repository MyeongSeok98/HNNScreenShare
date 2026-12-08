export type VideoSample = {
  id:string, timestamp:number, bytes:number,
  width?:number, height?:number, fps?:number, frames?:number,
  packetsReceived?:number, packetsLost?:number,
}

export function summarizeVideo(samples:readonly VideoSample[], previous:readonly VideoSample[]) {
  const old=new Map(previous.map(sample=>[sample.id,sample]))
  const readings=samples.map(sample=>{
    const before=old.get(sample.id)
    const elapsed=before?sample.timestamp-before.timestamp:0
    const delta=before?sample.bytes-before.bytes:-1
    return {
      sample,
      bitrate:elapsed>0&&delta>=0?8000*delta/elapsed:undefined,
      fps:sample.fps??(elapsed>0&&sample.frames!==undefined&&before?.frames!==undefined
        ?Math.round(1000*Math.max(0,sample.frames-before.frames)/elapsed):undefined),
    }
  })
  const measured=readings.filter(reading=>reading.bitrate!==undefined)
  const active=measured.filter(reading=>reading.bitrate!>0)
  const largest=[...(active.length?active:readings)].sort((a,b)=>
    (b.sample.width??0)*(b.sample.height??0)-(a.sample.width??0)*(a.sample.height??0))[0]
  const sample=largest?.sample
  const lost=Math.max(0,sample?.packetsLost??0)
  const packets=(sample?.packetsReceived??0)+lost
  return {
    bitrate:measured.length?measured.reduce((sum,reading)=>sum+reading.bitrate!,0):undefined,
    width:sample?.width,height:sample?.height,fps:largest?.fps,
    activeLayers:active.length,loss:packets?lost/packets*100:undefined,
  }
}
