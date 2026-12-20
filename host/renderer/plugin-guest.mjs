import {createGuestClose} from './close-lifecycle.mjs'
let closeBridge
import {relayEdgeTips} from './guest-tooltip.mjs'
// Runs inside the isolated s17-plugin://<leaseToken>/ sandbox frame.
// All capabilities flow exclusively through the Shell-provided MessagePort.
const pending=new Map()
const appearanceListeners=new Set()
const placementListeners=new Set()
let leftBinding=null,leftSequence=0
function bindLeftPanel(options,listener){
  if(typeof listener!=='function')throw TypeError('listener required')
  const token=++leftSequence
  leftBinding={token,listener}
  port.postMessage({kind:'left-panel-bind',token,compact:options?.compact===true,
    preferCompact:options?.preferCompact!==false,defaultMode:options?.defaultMode})
  return ()=>{
    if(leftBinding?.token!==token)return
    leftBinding=null
    port.postMessage({kind:'left-panel-unbind',token})
  }
}
const homeSidebarToggleListeners=new Set()
let port=null
let nextId=0
let appearanceState={scheme:'light',highContrast:false,css:{}}
let cleanupView=null
let cleanupAutoHeight=null

function request(action,payload=null){
  if(!port)return Promise.reject(Error('plugin bridge disconnected'))
  if(pending.size>=32)return Promise.reject(Error('plugin request limit reached'))
  const id=++nextId
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject})
    port.postMessage({id,action,payload})
  })
}

function applyAppearance(state){
  if(!state||typeof state!=='object')return
  appearanceState=state
  const root=document.documentElement
  for(const [key,value] of Object.entries(state.css||{})){
    if(value)root.style.setProperty(key,value)
    else root.style.removeProperty(key)
  }
  for(const [attr,value] of Object.entries(state.attributes||{})){
    if(value)root.dataset[attr]=value
    else delete root.dataset[attr]
  }
  root.dataset.shellScheme=state.scheme||'light'
  root.dataset.shellContrast=String(Boolean(state.highContrast))
  root.dataset.shellReduceMotion=String(Boolean(state.reduceMotion))
  for(const fn of [...appearanceListeners]){
    try{fn({scheme:appearanceState.scheme,highContrast:Boolean(appearanceState.highContrast)})}catch{}
  }
}

function renderStatus(root,text,isAlert=false){
  const wrap=document.createElement('div')
  wrap.className='content'
  const p=document.createElement('p')
  p.setAttribute('role',isAlert?'alert':'status')
  p.textContent=text
  wrap.append(p)
  root.replaceChildren(wrap)
}

function acceptHandshake(event){
  if(event.source!==parent||event.data?.kind!=='plugin-start'||event.ports.length!==1)return
  window.removeEventListener('message',acceptHandshake)
  port=event.ports[0]
  closeBridge=createGuestClose(port)
  const stopTips=relayEdgeTips(port)
  applyAppearance(event.data.appearance)

  port.onmessage=({data})=>{
    if(!data)return
    if(data.kind==='plugin-close')return closeBridge.receive(data)
    if(data.kind==='plugin-appearance'){
      applyAppearance(data.appearance)
      return
    }
    if(data.kind==='left-panel-mode'){
      if(leftBinding?.token===data.token)leftBinding.listener(data.mode)
      return
    }
    if(data.kind==='plugin-toggle-home-sidebar'){
      for(const fn of [...homeSidebarToggleListeners]){
        try{fn()}catch{}
      }
      return
    }
    if(data.kind==='plugin-merged-peers'){
      document.documentElement.dataset.mergedPeers=String(Math.max(1,Number(data.mergedPeers)||1))
      return
    }
    if(data.kind==='plugin-placements-changed'){
      const items=Array.isArray(data.catalog)?data.catalog:[]
      for(const fn of [...placementListeners]){
        try{fn(items)}catch{}
      }
      return
    }
    if(data.kind==='plugin-dispose'){
      closeBridge.dispose()
      stopTips()
      try{cleanupAutoHeight?.()}catch{}
      cleanupAutoHeight=null
      try{cleanupView?.()}catch{}
      cleanupView=null
      leftBinding=null
      homeSidebarToggleListeners.clear()
      placementListeners.clear()
      for(const [,item] of pending)item.reject(Error('plugin view disposed'))
      pending.clear()
      return
    }
    const item=pending.get(data.id)
    if(!item)return
    pending.delete(data.id)
    if(data.appearance)applyAppearance(data.appearance)
    if(data.ok)item.resolve(data.value)
    else item.reject(Error(data.error||'plugin call failed'))
  }

  void mountGuest(event.data).catch(err=>{
    const root=document.querySelector('#plugin-root')
    if(root){
      renderStatus(root,event.data.errorCopy||String(err?.message||err||''),true)
    }
  })
}

window.addEventListener('message',acceptHandshake)

async function mountGuest({
  packageId,
  version,
  contributionId,
  entryPath,
  canManageLayout=false,
  supportsPlacementCatalog=false,
  canBindLeftPanel=false,
  hostHandlesHomeSidebar=false,
  hostSurface='',resumeState='',
  mergedPeers=1,
  loadingCopy,
  errorCopy,
}){
  const root=document.querySelector('#plugin-root')
  if(!root)return
  if(hostSurface){
    document.documentElement.dataset.hostSurface=String(hostSurface)
    document.documentElement.dataset.mergedPeers=String(Math.max(1,Number(mergedPeers)||1))
  }
  if(loadingCopy)renderStatus(root,loadingCopy,false)

  const mod=await import(entryPath)
  const mountFn=typeof mod.mountPluginView==='function'
    ?mod.mountPluginView
    :(typeof mod.default==='function'?mod.default:null)
  if(!mountFn)throw Error(errorCopy||'missing mountPluginView export')

  root.replaceChildren()

  if(hostSurface==='settings'){
    let lastReportedHeight=0
    let rafId=0
    const measureAndReport=()=>{
      rafId=0
      if(!port)return
      const childEl=root.firstElementChild
      const rawH=childEl
        ?Math.max(childEl.scrollHeight,Math.ceil(childEl.getBoundingClientRect().height))
        :Math.max(root.scrollHeight,Math.ceil(root.getBoundingClientRect().height))
      const nextH=Math.max(120,Math.ceil(rawH))
      if(Math.abs(nextH-lastReportedHeight)>=1){
        lastReportedHeight=nextH
        try{port.postMessage({kind:'plugin-content-height',height:nextH})}catch{}
      }
    }
    const scheduleMeasure=()=>{
      if(!rafId)rafId=requestAnimationFrame(measureAndReport)
    }
    const ro=typeof ResizeObserver==='function'?new ResizeObserver(scheduleMeasure):null
    ro?.observe(root)
    const mo=typeof MutationObserver==='function'?new MutationObserver(()=>{
      if(root.firstElementChild)ro?.observe(root.firstElementChild)
      scheduleMeasure()
    }):null
    mo?.observe(root,{childList:true,subtree:true,attributes:true})
    window.addEventListener('resize',scheduleMeasure)
    cleanupAutoHeight=()=>{
      if(rafId)cancelAnimationFrame(rafId)
      ro?.disconnect()
      mo?.disconnect()
      window.removeEventListener('resize',scheduleMeasure)
    }
    scheduleMeasure()
  }

  const host=Object.freeze({
    packageId,
    version,
    contributionId,
    surface:hostSurface||'default',
    resumeState,
    saveViewState(value){
      if(typeof value==='string'&&value.length<=8192)port.postMessage({kind:'plugin-resume',value})
    },
    getMergedPeers:()=>Math.max(1,Number(document.documentElement.dataset.mergedPeers)||1),
    canManageLayout:Boolean(canManageLayout),
    ...(canBindLeftPanel?{bindLeftPanel}:{}),
    hostHandlesHomeSidebar:Boolean(hostHandlesHomeSidebar),
    publishPageContext:value=>port.postMessage({kind:'page-context',value}),
    callSelf:(method,params=null,options)=>request('callSelf',{method,params,
      ...(options?.pageContext===true?{pageContext:true}:{})}),
    listProviders:capability=>request('listProviders',{capability}),
    callProvider:({packageId:targetPkg,capability,method,params=null})=>
      request('callProvider',{packageId:targetPkg,capability,method,params}),
    copyText:text=>request('copyText',{text}),
    openExternalUrl:url=>request('openExternalUrl',{url}),
    notify:text=>request('notice',{text}),
    getPrefs:()=>request('getPrefs',null).catch(()=>({})),
    setPrefs:(patch,options=null)=>request('setPrefs',options?.replace===true?{patch,replace:true}:patch),
    toggleRail:()=>request('toggleRail',null),
    setStageExpanded:expanded=>request('setStageExpanded',{expanded:Boolean(expanded)}),
    getHomeDockLayout:()=>request('getHomeDockLayout',null),
    applyHomeDockLayout:preset=>request('applyHomeDockLayout',preset),
    supportsPlacementCatalog:Boolean(supportsPlacementCatalog),
    getPlacementCatalog:()=>request('getPlacementCatalog',null).catch(()=>[]),
    updatePluginPlacement:(packageKey,patch)=>request('updatePluginPlacement',{packageKey,patch}),
    resetPluginPlacements:()=>request('resetPluginPlacements',null),
    popOutSubTabToDock:(packageKey,area='right')=>request('popOutSubTabToDock',{packageKey,area}),
    reportSubTabViewport:state=>{
      try{
        port?.postMessage({
          kind:'plugin-subtab-viewport',
          activePackageKey:String(state?.activePackageKey||''),
          visible:Boolean(state?.visible),
          occluded:Boolean(state?.occluded),
          rect:state?.rect||null,
        })
      }catch{}
    },
    reportWebviewViewport:state=>{
      try{
        port?.postMessage({
          kind:'plugin-webview-viewport',
          tabId:String(state?.tabId||''),
          visible:Boolean(state?.visible),
          occluded:Boolean(state?.occluded),
          rect:state?.rect||null,
        })
      }catch{}
    },
    onPlacementsChange:listener=>{
      if(typeof listener!=='function')return ()=>{}
      placementListeners.add(listener)
      return ()=>placementListeners.delete(listener)
    },
    reportHomeSidebarState:state=>{
      try{
        port?.postMessage({
          kind:'plugin-home-sidebar',
          available:Boolean(state?.available),
          open:Boolean(state?.available&&state?.open),
        })
      }catch{}
    },
    onToggleHomeSidebar:listener=>{
      if(typeof listener!=='function')return ()=>{}
      homeSidebarToggleListeners.add(listener)
      return ()=>homeSidebarToggleListeners.delete(listener)
    },
    onBeforeClose:closeBridge.onBeforeClose,
    setBusy:busy=>{
      try{port?.postMessage({kind:'plugin-state',busy:Boolean(busy)})}catch{}
    },
    getAppearance:()=>({
      scheme:appearanceState.scheme||'light',
      highContrast:Boolean(appearanceState.highContrast),
    }),
    onAppearanceChange:listener=>{
      if(typeof listener!=='function')return ()=>{}
      appearanceListeners.add(listener)
      return ()=>appearanceListeners.delete(listener)
    },
  })

  const result=await mountFn(root,host)
  if(typeof result==='function'){
    cleanupView=result
  }else if(result&&typeof result.dispose==='function'){
    cleanupView=()=>result.dispose()
  }
}
