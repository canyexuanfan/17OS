// Keep the plugin's own delay, menu guards, title ownership and in-pane styling.
// A sandbox cannot paint beyond its iframe, even with position:fixed or a popover.
export function relayEdgeTips(port){
  let shown=null,owner=null
  // A control can be replaced without pointerleave. Watch its ancestor chain
  // only while visible, without observing unrelated changes in the subtree.
  const lifetime=new MutationObserver(()=>{
    if(shown&&(!shown.isConnected||!owner?.isConnected||!owner.hasAttribute('data-held-title')))clear()
  })
  function clear(){
    if(!shown)return
    shown=owner=null
    lifetime.disconnect()
    port.postMessage({kind:'frame-tooltip',text:''})
  }
  function update(tip){
    if(tip.hidden||!tip.isConnected){
      if(shown===tip)clear()
      tip.removeAttribute('data-shell-tip')
      return
    }
    tip.removeAttribute('data-shell-tip')
    const text=tip.textContent
    if(!text?.trim()||text.length>2048)return
    const anchor=[...document.querySelectorAll('[data-held-title]:hover,[data-held-title]:focus-within')]
      .find(control=>control.dataset.heldTitle===text)
    if(!anchor)return
    const r=anchor.getBoundingClientRect()
    const b=tip.getBoundingClientRect()
    if(!r.width||!r.height||!b.width||!b.height)return
    const nearEdge=b.left<10||b.top<10||b.right>innerWidth-10||b.bottom>innerHeight-10||
      r.left+r.width/2<160||r.right-r.width/2>innerWidth-160||
      r.bottom+Math.max(b.height,40)+10>innerHeight||b.width<tip.scrollWidth-2||
      document.documentElement.dataset.hostSurface==='settings'
    if(!nearEdge)return
    lifetime.disconnect()
    owner=anchor
    shown=tip
    lifetime.observe(anchor,{attributes:true,attributeFilter:['data-held-title']})
    for(const node of [anchor,tip]){
      for(let parent=node.parentElement;parent;parent=parent.parentElement){
        lifetime.observe(parent,{childList:true})
      }
    }
    tip.setAttribute('data-shell-tip','')
    port.postMessage({kind:'frame-tooltip',text,left:r.left,top:r.top,right:r.right,bottom:r.bottom,
      side:tip.classList.contains('is-side-tip')})
  }
  const observer=new MutationObserver(records=>{
    for(const target of new Set(records.map(record=>record.target))){
      if(target.matches('[role="tooltip"],[class$="-tooltip-bubble"]'))update(target)
    }
  })
  observer.observe(document.body,{attributes:true,subtree:true,attributeFilter:['hidden']})
  const events=new AbortController()
  const options={capture:true,signal:events.signal}
  for(const name of ['scroll','pointerdown','resize','blur','pagehide']){
    window.addEventListener(name,clear,options)
  }
  document.documentElement.addEventListener('pointerleave',clear,{signal:events.signal})
  window.addEventListener('keydown',e=>{if(e.key==='Escape')clear()},options)
  return ()=>{clear();observer.disconnect();events.abort()}
}
