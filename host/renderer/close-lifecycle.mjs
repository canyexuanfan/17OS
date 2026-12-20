// Per-document registries. Each guest owns its own listeners and MessagePort.
export function createGuestClose(port){
  let active=null
  const listeners=new Set()
  function onBeforeClose(listener){
    if(typeof listener!=='function')throw TypeError('close listener required')
    listeners.add(listener)
    return ()=>listeners.delete(listener)
  }
  function receive({phase,requestId}){
    if(typeof requestId!=='string'||!requestId)return
    if(phase==='cancel'){
      if(active?.requestId!==requestId)return
      const round=active
      active=null
      for(const fn of round.listeners){
        try{void Promise.resolve(fn({phase,requestId})).catch(()=>{})}catch{}
      }
      return
    }
    if(phase!=='prepare'||active)return
    const round={requestId,listeners:[...listeners]}
    active=round
    void Promise.all(round.listeners.map(async fn=>(await fn({phase,requestId}))?.ready===true))
      .then(results=>results.every(Boolean)&&round.listeners.length===listeners.size&&
        round.listeners.every(fn=>listeners.has(fn)),()=>false)
      .then(ready=>{
        if(active===round)port.postMessage({kind:'plugin-close-result',requestId,ready})
      })
  }
  return {onBeforeClose,receive,dispose(){active=null;listeners.clear()}}
}

const participants=new Set()
let active=null,epoch=0
export function registerCloseFrame(port){
  let waiting=null
  const participant={
    prepare(requestId){
      return new Promise(resolve=>{
        waiting={requestId,resolve}
        try{port.postMessage({kind:'plugin-close',phase:'prepare',requestId})}
        catch{resolve(false)}
      })
    },
    cancel(requestId){
      if(waiting?.requestId!==requestId)return
      waiting.resolve(false)
      waiting=null
      try{port.postMessage({kind:'plugin-close',phase:'cancel',requestId})}catch{}
    }
  }
  return {
    start(){participants.add(participant);epoch++},
    receive(data){
      if(waiting&&waiting.requestId===data.requestId)waiting.resolve(data.ready===true)
    },
    dispose(){
      waiting?.resolve(false)
      waiting=null
      if(participants.delete(participant))epoch++
    }
  }
}

export async function closePluginFrames({phase,requestId}){
  if(typeof requestId!=='string'||!requestId)return {ready:false}
  if(phase==='cancel'){
    if(active?.id===requestId){
      const round=active
      active=null
      for(const frame of round.frames)frame.cancel(requestId)
    }
    return {ready:true}
  }
  if(phase!=='prepare'||active)return {ready:false}
  const round={id:requestId,frames:[...participants],epoch}
  active=round
  const ok=await Promise.all(round.frames.map(frame=>frame.prepare(requestId)))
  return {ready:active===round&&ok.every(Boolean)&&epoch===round.epoch}
}
