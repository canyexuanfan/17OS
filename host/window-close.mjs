import {randomUUID} from 'node:crypto'

// Only the main process commits a close. Keep the window and all leases until then.
export function guardWindowClose(frame, generation, invoke){
  let current=null
  function cancel(round,notify=true){
    if(!round||current!==round)return
    current=null
    if(notify&&!frame.isDestroyed()&&generation()===round.generation){
      void invoke('window-close',{phase:'cancel',requestId:round.id},1500).catch(()=>{})
    }
    round.resolve(false)
  }
  function request(afterClose){
    if(current||frame.isDestroyed())return Promise.resolve(false)
    return new Promise(resolve=>{
      const round={id:randomUUID(),generation:generation(),afterClose,resolve,committing:false}
      current=round
      void invoke('window-close',{phase:'prepare',requestId:round.id},8000).then(reply=>{
        if(current!==round)return
        if(reply?.ready!==true||frame.isDestroyed()||generation()!==round.generation)return cancel(round)
        round.committing=true
        frame.close()
      }).catch(()=>cancel(round))
    })
  }
  frame.webContents.on('will-prevent-unload',()=>cancel(current))
  frame.webContents.on('render-process-gone',()=>cancel(current,false))
  frame.on('close',event=>{
    if(current?.committing)return
    event.preventDefault()
    if(!current)void request()
  })
  frame.once('closed',()=>{
    const round=current
    current=null
    if(!round)return
    try{
      if(round.committing)round.afterClose?.()
      round.resolve(round.committing)
    }catch{round.resolve(false)}
  })
  return request
}
