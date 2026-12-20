// Font resolution on Windows can dominate first layout. Use the built-in
// labels only, in short idle slices. Never construct a page or start a plugin.
export function bindSettingsText(rail,labels,env=globalThis){
  if(!rail||typeof env.requestIdleCallback!=='function'||typeof env.OffscreenCanvas!=='function')return
  const {document}=env
  let idle,queue,ctx,familyName,done=false,interacting=false
  function cancel(){
    if(idle!==undefined)env.cancelIdleCallback(idle)
    idle=undefined
    ctx=undefined
    familyName=undefined
  }
  function schedule(retries=1){
    if(interacting||done||idle!==undefined||rail.inert||document.documentElement.dataset.platform!=='win32')return
    idle=env.requestIdleCallback(deadline=>{
      idle=undefined
      if(rail.inert||document.hidden||document.getElementById('settings')?.getAttribute('aria-pressed')==='true')return cancel()
      if(deadline.timeRemaining()<8){
        if(retries)return schedule(retries-1)
        return cancel()
      }
      try{
        queue??=labels().flatMap(([weight,text,family,size=13])=>{
          const chars=[...new Set(text)].slice(0,256)
          const batches=[]
          for(let i=0;i<chars.length;){
            // Keep the first CJK fallback lookup small and bound longer hints.
            const end=i+(i===0&&weight===600?8:24)
            batches.push([weight,chars.slice(i,end).join(''),family,size])
            i=end
          }
          return batches
        })
        const [weight,text,family,size]=queue.shift()
        ctx??=new env.OffscreenCanvas(1,1).getContext('2d')
        if(!ctx){done=true;return}
        familyName??=env.getComputedStyle(document.body).fontFamily
        ctx.font=weight+' '+size+'px '+(family||familyName)
        ctx.measureText(text)
        done=!queue.length
        if(!done)schedule()
        else cancel()
      }catch{done=true;cancel()} // Standard browser layout remains the fallback.
    })
  }
  rail.addEventListener('rail-ready',()=>schedule())
  // aria-pressed changes on click, leaving a gap after pointerdown where
  // an idle callback (or the rail settle timer) could compete with input.
  function interrupt(){
    interacting=true
    cancel()
  }
  const button=document.getElementById('settings')
  button?.addEventListener('pointerdown',interrupt)
  button?.addEventListener('keydown',event=>{
    if(event.key==='Enter'||event.key===' ')interrupt()
  })
  rail.addEventListener('rail-collapse',()=>{
    interacting=false
    cancel()
  })
}
