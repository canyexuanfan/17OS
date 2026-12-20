// Private renderer plumbing only. The frame supplies text and local bounds,
// never HTML, host coordinates, styles or commands.
const clamp=(n,min,max)=>Math.max(min,Math.min(n,max))
export function placeFrameTip(anchor,size,viewport,side=false){
  const edge=8,gap=7
  const {left,right,top,bottom}=anchor
  const {width,height}=size
  let x=(left+right-width)/2
  let y=bottom+gap
  if(side&&(right+10+width<=viewport.width-edge||left-10-width>=edge)){
    x=right+10+width<=viewport.width-edge?right+10:left-width-10
    y=(top+bottom-height)/2
  }else if(y+height>viewport.height-edge&&top>viewport.height-bottom){
    y=top-height-gap
  }
  return {x:clamp(x,edge,viewport.width-width-edge),y:clamp(y,edge,viewport.height-height-edge)}
}

let active=null
export function bindFrameTips(frame){
  let scheduled=0,latest=null
  function hide(){
    if(scheduled)cancelAnimationFrame(scheduled)
    scheduled=0
    latest=null
    if(active?.frame!==frame)return
    active.events.abort()
    active.resize.disconnect()
    active.bubble.remove()
    active=null
  }
  function render(){
    scheduled=0
    const data=latest
    latest=null
    // The sandbox verifies hover/focus on the control. Chromium can report
    // :hover=false on its parent iframe while the child really is hovered.
    if(!frame.isConnected||document.activeElement?.closest('[aria-modal="true"]'))return hide()
    const r=frame.getBoundingClientRect()
    const w=frame.clientWidth,h=frame.clientHeight
    if(!w||!h||!r.width||!r.height||frame.closest('[hidden],[inert]'))return hide()
    const sx=r.width/frame.offsetWidth,sy=r.height/frame.offsetHeight
    const x=n=>r.left+(frame.clientLeft+clamp(n,0,w))*sx
    const y=n=>r.top+(frame.clientTop+clamp(n,0,h))*sy
    const left=x(data.left),right=x(data.right),top=y(data.top),bottom=y(data.bottom)
    if(left>=right||top>=bottom||document.elementFromPoint((left+right)/2,(top+bottom)/2)!==frame)return hide()
    active?.hide()
    const bubble=document.createElement('div')
    bubble.className='shell-frame-tooltip'
    // Assistive technology keeps the original tooltip in its own document.
    bubble.setAttribute('aria-hidden','true')
    bubble.textContent=data.text
    document.body.append(bubble)
    if(bubble.scrollHeight>bubble.clientHeight+1)bubble.style.maxWidth="calc(100vw - 16px)"
    const pos=placeFrameTip({left,right,top,bottom},bubble.getBoundingClientRect(),
      {width:document.documentElement.clientWidth,height:document.documentElement.clientHeight},data.side===true)
    bubble.style.left=pos.x+'px'
    bubble.style.top=pos.y+'px'
    const events=new AbortController()
    const options={capture:true,signal:events.signal}
    for(const type of ['resize','scroll','blur','pointerdown','keydown'])window.addEventListener(type,hide,options)
    window.addEventListener('pointermove',e=>{if(e.target!==frame)hide()},options)
    window.addEventListener('focusin',e=>{if(e.target!==frame)hide()},options)
    frame.addEventListener('pointerleave',hide,{signal:events.signal})
    const resize=new ResizeObserver(()=>{
      const next=frame.getBoundingClientRect()
      if(next.width!==r.width||next.height!==r.height||next.x!==r.x||next.y!==r.y)hide()
    })
    active={frame,bubble,events,resize,hide}
    resize.observe(frame)
  }
  function receive(data){
    if(typeof data.text!=='string'||!data.text.trim()||data.text.length>2048||
      ![data.left,data.right,data.top,data.bottom].every(Number.isFinite))return hide()
    latest=data
    if(!scheduled)scheduled=requestAnimationFrame(render)
  }
  return {receive,dispose:hide}
}
