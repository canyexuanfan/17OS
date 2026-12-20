const rail=document.querySelector('#application-rail')
const logo=document.querySelector('#rail-toggle')
const pluginSlot=rail?.querySelector('[data-slot="left"]')
const marketSlot=rail?.querySelector('#rail-market-slot')
const floatingTip=document.querySelector('#rail-floating-tip')

let activeTipTarget=null
let wheelTarget=0
let wheelAnimating=false
let wheelRaf=0
let settleTimer=0

function isReducedMotion(){
  return document.documentElement.dataset.shellReduceMotion==='true'||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

function hideFloatingTip(){
  activeTipTarget=null
  if(floatingTip)delete floatingTip.dataset.open
}

function positionFloatingTip(target=activeTipTarget){
  if(!floatingTip||!rail||rail.inert||!target||!target.isConnected){
    hideFloatingTip()
    return
  }
  const text=target.dataset.tip
  if(!text){
    hideFloatingTip()
    return
  }
  const railRect=rail.getBoundingClientRect()
  const btnRect=target.getBoundingClientRect()
  const centerY=btnRect.top+btnRect.height/2
  if(pluginSlot?.contains(target)){
    const slotRect=pluginSlot.getBoundingClientRect()
    if(centerY<slotRect.top+2||centerY>slotRect.bottom-2){
      hideFloatingTip()
      return
    }
  }
  activeTipTarget=target
  floatingTip.textContent=text
  floatingTip.style.top=`${Math.round(centerY-railRect.top)}px`
  floatingTip.dataset.open='true'
}

function syncOverflowFade(){
  if(!pluginSlot)return
  const maxScroll=Math.max(0,pluginSlot.scrollHeight-pluginSlot.clientHeight)
  const overflowing=maxScroll>1
  pluginSlot.dataset.railOverflow=String(overflowing)
  if(!overflowing){
    pluginSlot.dataset.railFade='none'
    return
  }
  const top=pluginSlot.scrollTop
  pluginSlot.dataset.railFade=top<=1?'bottom':top>=maxScroll-1?'top':'both'
}

function stopWheelAnimation(){
  if(wheelRaf)cancelAnimationFrame(wheelRaf)
  wheelRaf=0
  wheelAnimating=false
}

function stepWheelAnimation(){
  if(!pluginSlot){
    stopWheelAnimation()
    return
  }
  const maxScroll=Math.max(0,pluginSlot.scrollHeight-pluginSlot.clientHeight)
  if(wheelTarget>maxScroll)wheelTarget=maxScroll
  if(wheelTarget<0)wheelTarget=0
  const current=pluginSlot.scrollTop
  const diff=wheelTarget-current
  if(Math.abs(diff)<=0.6||isReducedMotion()){
    pluginSlot.scrollTop=wheelTarget
    stopWheelAnimation()
    syncOverflowFade()
    if(activeTipTarget)positionFloatingTip(activeTipTarget)
    return
  }
  const delta=Math.abs(diff*0.28)<0.75?Math.sign(diff)*Math.min(Math.abs(diff),1):diff*0.28
  pluginSlot.scrollTop=current+delta
  syncOverflowFade()
  if(activeTipTarget)positionFloatingTip(activeTipTarget)
  if(Math.abs(pluginSlot.scrollTop-current)<0.05){
    pluginSlot.scrollTop=wheelTarget
    stopWheelAnimation()
    return
  }
  wheelRaf=requestAnimationFrame(stepWheelAnimation)
}

function navigationReady(){
  if(!rail.inert)rail.dispatchEvent(new Event('rail-ready'))
}

// The last entry lands at a different time for every plugin count.
// Keep the original animation cleanup as a fallback for absent events.
rail?.addEventListener('animationend',event=>{
  if(event.animationName==='navigation-land'&&event.target.id==='settings')navigationReady()
})

logo.addEventListener('click',()=>{
  const expanded=rail.inert
  clearTimeout(settleTimer)
  if(!expanded)rail.dispatchEvent(new Event('rail-collapse'))
  delete rail.dataset.railSettled
  if(!expanded){
    hideFloatingTip()
    if(rail.contains(document.activeElement))logo.focus()
  }
  rail.inert=!expanded
  logo.setAttribute('aria-expanded',String(expanded))
  const label=expanded?'收起左侧导航':'展开左侧导航'
  logo.setAttribute('aria-label',label)
  logo.title=label+' · Ctrl B'
  if(expanded){
    requestAnimationFrame(syncOverflowFade)
    if(isReducedMotion())navigationReady()
    settleTimer=setTimeout(()=>{
      if(rail.inert)return
      rail.dataset.railSettled='true'
      navigationReady()
    },580)
  }
})

if(rail){
  rail.addEventListener('pointerover',event=>{
    const btn=event.target?.closest?.('button[data-tip]')
    if(btn&&rail.contains(btn))positionFloatingTip(btn)
  })
  rail.addEventListener('pointerout',event=>{
    const btn=event.target?.closest?.('button[data-tip]')
    if(!btn)return
    const related=event.relatedTarget
    if(related&&btn.contains(related))return
    if(activeTipTarget===btn)hideFloatingTip()
  })
  rail.addEventListener('focusin',event=>{
    const btn=event.target?.closest?.('button[data-tip]')
    if(!btn||!rail.contains(btn))return
    if(pluginSlot?.contains(btn)){
      btn.scrollIntoView({block:'nearest',behavior:isReducedMotion()?'auto':'smooth'})
    }
    positionFloatingTip(btn)
  })
  rail.addEventListener('focusout',event=>{
    const btn=event.target?.closest?.('button[data-tip]')
    if(btn&&activeTipTarget===btn)hideFloatingTip()
  })
}

if(pluginSlot){
  pluginSlot.addEventListener('scroll',()=>{
    if(!wheelAnimating)wheelTarget=pluginSlot.scrollTop
    syncOverflowFade()
    if(activeTipTarget)positionFloatingTip(activeTipTarget)
  },{passive:true})

  pluginSlot.addEventListener('wheel',event=>{
    const maxScroll=Math.max(0,pluginSlot.scrollHeight-pluginSlot.clientHeight)
    if(maxScroll<=1||event.ctrlKey||event.deltaY===0)return
    event.preventDefault()
    const rawDelta=event.deltaMode===1?event.deltaY*40:
      event.deltaMode===2?event.deltaY*pluginSlot.clientHeight:event.deltaY
    if(isReducedMotion()||(event.deltaMode===0&&Math.abs(rawDelta)<12&&!wheelAnimating)){
      stopWheelAnimation()
      pluginSlot.scrollTop=Math.max(0,Math.min(maxScroll,pluginSlot.scrollTop+rawDelta))
      wheelTarget=pluginSlot.scrollTop
      syncOverflowFade()
      if(activeTipTarget)positionFloatingTip(activeTipTarget)
      return
    }
    if(!wheelAnimating)wheelTarget=pluginSlot.scrollTop
    wheelTarget=Math.max(0,Math.min(maxScroll,wheelTarget+rawDelta))
    if(!wheelAnimating){
      wheelAnimating=true
      wheelRaf=requestAnimationFrame(stepWheelAnimation)
    }
  },{passive:false})

  if(typeof ResizeObserver==='function'){
    const ro=new ResizeObserver(()=>{
      syncOverflowFade()
      if(activeTipTarget)positionFloatingTip(activeTipTarget)
    })
    ro.observe(rail)
    ro.observe(pluginSlot)
  }
  if(typeof MutationObserver==='function'){
    const mo=new MutationObserver(()=>{
      requestAnimationFrame(syncOverflowFade)
    })
    mo.observe(pluginSlot,{childList:true})
    if(marketSlot)mo.observe(marketSlot,{childList:true})
  }
  syncOverflowFade()
}
