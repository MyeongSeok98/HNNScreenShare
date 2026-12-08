export type StreamSound = { level:number, lastAudibleLevel:number, muted:boolean }

type Listening = { allMuted:boolean, streams:ReadonlyMap<string,StreamSound> }

export type ListeningAction =
  | { type:'all' }
  | { type:'mute', id:string }
  | { type:'volume', id:string, level:number }

const defaultSound:StreamSound={ level:70, lastAudibleLevel:70, muted:false }
export const initialListening:Listening={ allMuted:false, streams:new Map() }

export function streamSound(state:Listening, id:string):StreamSound {
  return state.streams.get(id) ?? defaultSound
}

export function isSilent(state:Listening, id:string) {
  const sound=streamSound(state,id)
  return state.allMuted || sound.muted || sound.level===0
}

export function updateListening(state:Listening, action:ListeningAction):Listening {
  if(action.type==='all')return {...state,allMuted:!state.allMuted}

  const previous=streamSound(state,action.id)
  let sound:StreamSound
  if(action.type==='volume'){
    if(!Number.isFinite(action.level))return state
    const level=Math.round(Math.max(0,Math.min(100,action.level)))
    if(level===previous.level)return state
    sound={...previous,level,lastAudibleLevel:level || previous.lastAudibleLevel}
  }else if(previous.level===0){
    sound={...previous,level:previous.lastAudibleLevel,muted:false}
  }else{
    sound={...previous,muted:!previous.muted}
  }
  const streams=new Map(state.streams)
  streams.set(action.id,sound)
  return {...state,streams}
}
