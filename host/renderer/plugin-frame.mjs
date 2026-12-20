import {registerCloseFrame} from './close-lifecycle.mjs'
import {bindFrameTips} from './frame-tooltip.mjs'
import {readPluginPrefs,writePluginPrefs} from './plugin-prefs.mjs'
import {SHELL_SKIN_CSS_PROPS,SHELL_SKIN_DATA_ATTRS} from '../../plugins/sdk/skin-contract.mjs'
import {shellText} from './ui-text.mjs'

const mountedFrames=new Set()
const shellActions=new Set([
  'copyText',
  'openExternalUrl',
  'notice',
  'toggleRail',
  'setStageExpanded',
  'getHomeDockLayout',
  'applyHomeDockLayout',
  'getPlacementCatalog',
  'updatePluginPlacement',
  'resetPluginPlacements',
  'popOutSubTabToDock',
  'getPrefs',
  'setPrefs',
])
const rpcActions=new Set(['check','callSelf','listProviders','callProvider'])

export function syncAllPluginFramesAppearance(){
  for(const controller of mountedFrames){
    controller.syncAppearance()
  }
}

// Renderer memory only. No form scraping, no persistence across activations.
const resumeStates=new Map()
const owners=new Map()
// Scoped to this document. Never restore object references from view-state storage.
const selections=new Map()
function visibleSelections(sender){
  const result=[]
  for(const [token,{frame,value}] of selections){
    if(token===sender||!frame.isConnected||!frame.getClientRects().length||
      frame.closest('[hidden],[inert],[aria-hidden="true"]')||getComputedStyle(frame).visibility!=='visible')continue
    result.push({token,...value})
    if(result.length>8)return []
  }
  return result
}
export function revokeMountedPluginFrames(revokedTokens=null,revokedPackageId=null){
  for(const [key,item] of resumeStates){
    if(item.packageId===revokedPackageId||revokedTokens?.includes(item.token))resumeStates.delete(key)
  }
  for(const controller of [...mountedFrames]){
    if((Array.isArray(revokedTokens)&&revokedTokens.includes(controller.token))||
      (revokedPackageId&&controller.packageId===revokedPackageId)){
      controller.dispose()
    }
  }
}

export function createPluginFrame({
  ui,
  bridge,
  appearance,
  record,
  onToggleRail=null,
  onStageExpanded=null,
  onLeftPanel=null,
  onHomeSidebarState=null,
  onStateChange=null,
  layoutBridge=null,
  placementBridge=null,
  frameClass='',
  hostSurface='',
  resumeInstance='',
  presented=true,
  mergedPeers=1,
}){
  const frame=document.createElement('iframe')
  frame.className=['plugin-sandbox-frame',frameClass].filter(Boolean).join(' ')
  frame.title=ui.title||ui.packageId
  frame.setAttribute('sandbox','allow-scripts')
  frame.src=ui.url

  let leftToken=0
  const channel=new MessageChannel()
  const closeFrame=registerCloseFrame(channel.port1)
  const tips=bindFrameTips(frame)
  let open=true
  let pending=0
  let activeRequests=0
  let guestBusy=false
  let lastWebviewSlot=null
  let webviewWatchBound=false
  let webviewObserver=null
  let webviewRaf=0

  function isFrameOccludedInShell(rx,ry,rw,rh){
    if(rw<24||rh<24||typeof document.elementFromPoint!=='function')return false
    const pts=[
      [rx+Math.floor(rw/2),ry+Math.floor(rh/2)],
      [rx+8,ry+8],
      [rx+rw-8,ry+8],
      [rx+8,ry+rh-8],
      [rx+rw-8,ry+rh-8],
    ]
    for(const [px,py] of pts){
      if(px<0||py<0||px>=window.innerWidth||py>=window.innerHeight)continue
      const hit=document.elementFromPoint(px,py)
      if(hit&&hit!==frame&&!frame.contains(hit))return true
    }
    return false
  }

  function flushWebviewViewport(){
    webviewRaf=0
    if(!bridge?.reportWebviewViewport)return
    if(!open||!lastWebviewSlot||!presented||!frame.isConnected||
      frame.closest('[hidden],[inert],[aria-hidden="true"]')||
      getComputedStyle(frame).visibility!=='visible'){
      void bridge.reportWebviewViewport(ui.token,{tabId:'',visible:false,occluded:true,rect:null}).catch(()=>{})
      return
    }
    const r=lastWebviewSlot.rect
    const fr=frame.getBoundingClientRect()
    if(!lastWebviewSlot.visible||lastWebviewSlot.occluded||!lastWebviewSlot.tabId||
      !r||!Number.isFinite(r.left)||!Number.isFinite(r.top)||!Number.isFinite(r.width)||!Number.isFinite(r.height)||
      fr.width<24||fr.height<24){
      void bridge.reportWebviewViewport(ui.token,{tabId:'',visible:false,occluded:true,rect:null}).catch(()=>{})
      return
    }
    const left=Math.max(Math.round(fr.left),Math.round(fr.left+r.left))
    const top=Math.max(Math.round(fr.top),Math.round(fr.top+r.top))
    const right=Math.min(Math.round(fr.right),Math.round(fr.left+r.left+r.width))
    const bottom=Math.min(Math.round(fr.bottom),Math.round(fr.top+r.top+r.height))
    const width=Math.max(0,right-left)
    const height=Math.max(0,bottom-top)
    const shellOccluded=isFrameOccludedInShell(left,top,width,height)
    void bridge.reportWebviewViewport(ui.token,{
      tabId:String(lastWebviewSlot.tabId).slice(0,80),
      visible:width>=24&&height>=24&&!shellOccluded,
      occluded:shellOccluded,
      rect:{x:left,y:top,width,height},
    }).catch(()=>{})
  }

  function scheduleWebviewViewport(){
    if(!lastWebviewSlot||webviewRaf)return
    webviewRaf=requestAnimationFrame(flushWebviewViewport)
  }

  function ensureWebviewWatchers(){
    if(webviewWatchBound)return
    webviewWatchBound=true
    window.addEventListener('resize',scheduleWebviewViewport,{passive:true})
    window.addEventListener('scroll',scheduleWebviewViewport,{capture:true,passive:true})
    if(typeof MutationObserver==='function'){
      webviewObserver=new MutationObserver(scheduleWebviewViewport)
      webviewObserver.observe(document.body,{attributes:true,subtree:true,attributeFilter:['hidden','inert','open','class','aria-hidden']})
    }
  }

  function teardownWebviewWatchers(){
    if(webviewRaf){cancelAnimationFrame(webviewRaf);webviewRaf=0}
    if(webviewWatchBound){
      webviewWatchBound=false
      window.removeEventListener('resize',scheduleWebviewViewport)
      window.removeEventListener('scroll',scheduleWebviewViewport,true)
    }
    webviewObserver?.disconnect()
    webviewObserver=null
    lastWebviewSlot=null
  }

  const isBusy=()=>open&&(guestBusy||activeRequests>0)
  function emitState(){
    try{onStateChange?.({busy:isBusy()})}catch{}
  }

  function snapshotAppearance(){
    const root=document.documentElement
    const css=Object.fromEntries([...SHELL_SKIN_CSS_PROPS,'--shell-font-size']
      .map(key=>[key,root.style.getPropertyValue(key)]))
    const attributes=Object.fromEntries(SHELL_SKIN_DATA_ATTRS.map(key=>[key,root.dataset[key]??'']))
    return {
      packageId:appearance?.activeSkinPackageId?.()??'default',
      ref:appearance?.activeSkinRef?.()??'default',
      mode:appearance?.getColorMode?.()??shellText('skin.modeAuto'),
      highContrast:Boolean(appearance?.isHighContrast?.()),
      reduceMotion:root.dataset.shellReduceMotion==='true',
      css,
      attributes,
      scheme:root.dataset.shellScheme??'light',
    }
  }

  async function runShellAction(action,payload){
    await bridge.callPluginView(ui.token,'check',null)
    if(!open)throw Error('plugin view closed')
    if(action==='copyText'&&typeof payload?.text==='string'&&payload.text.length<=2048){
      return bridge.copyText(payload.text)
    }
    if(action==='openExternalUrl'&&typeof payload?.url==='string'&&payload.url.length<=1024){
      return bridge.openExternalUrl?.(payload.url)
    }
    if(action==='notice'&&typeof payload?.text==='string'&&payload.text.length<=512){
      record?.(payload.text)
      return true
    }
    if(action==='toggleRail'){
      onToggleRail?.()
      return true
    }
    if(action==='setStageExpanded'){
      onStageExpanded?.(Boolean(payload?.expanded))
      return true
    }
    if(action==='getHomeDockLayout'){
      if(!ui.canManageLayout||!layoutBridge?.get)throw Error('plugin layout preset permission denied')
      return layoutBridge.get()
    }
    if(action==='applyHomeDockLayout'){
      if(!ui.canManageLayout||!layoutBridge?.apply)throw Error('plugin layout preset permission denied')
      return layoutBridge.apply(payload)
    }
    if(action==='getPlacementCatalog'){
      return placementBridge?.list?placementBridge.list():[]
    }
    if(action==='updatePluginPlacement'){
      if(!placementBridge?.update)throw Error('placement bridge unavailable')
      return placementBridge.update(String(payload?.packageKey||''),payload?.patch||{})
    }
    if(action==='resetPluginPlacements'){
      if(!placementBridge?.reset)throw Error('placement bridge unavailable')
      return placementBridge.reset()
    }
    if(action==='popOutSubTabToDock'){
      if(!placementBridge?.popOut)throw Error('placement bridge unavailable')
      return placementBridge.popOut(String(payload?.packageKey||''),payload?.area==='bottom'?'bottom':'right')
    }
    if(action==='getPrefs'){
      return readPluginPrefs(ui.packageId)
    }
    if(action==='setPrefs'){
      if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('invalid plugin prefs payload')
      const patch=payload.patch&&typeof payload.patch==='object'&&!Array.isArray(payload.patch)?payload.patch:payload
      return writePluginPrefs(ui.packageId,patch,{replace:payload.replace===true})
    }
    throw Error('invalid plugin shell action')
  }

  const resumeKey=JSON.stringify([ui.packageId,ui.activation,ui.sha256,ui.contributionId,hostSurface,resumeInstance])
  owners.set(resumeKey,ui.token)
  let page=null
  function publish(){
    const current=presented&&owners.get(resumeKey)===ui.token?page:null
    if(current)selections.set(ui.token,{frame,value:current})
    else selections.delete(ui.token)
    // Never include a reference in a lifetime notification or in a snapshot.
    void bridge.callPluginView(ui.token,'viewContext',current?
      {provider:current.provider,method:current.method}:null).catch(()=>{})
  }
  frame.addEventListener('load',()=>{
    if(!open)return
    closeFrame.start()
    frame.contentWindow?.postMessage({
      kind:'plugin-start',
      resumeState:owners.get(resumeKey)===ui.token?resumeStates.get(resumeKey)?.value??'':'',
      packageId:ui.packageId,
      version:ui.version,
      contributionId:ui.contributionId,
      entryPath:ui.entryPath,
      canManageLayout:Boolean(ui.canManageLayout&&layoutBridge),
      supportsPlacementCatalog:Boolean(placementBridge),
      canBindLeftPanel:Boolean(onLeftPanel),
      hostHandlesHomeSidebar:Boolean(onHomeSidebarState),
      hostSurface,
      mergedPeers,
      appearance:snapshotAppearance(),
      loadingCopy:shellText('plugin.loading'),
      errorCopy:shellText('plugin.loadFailed'),
    },'*',[channel.port2])
  },{once:true})

  channel.port1.onmessage=async({data})=>{
    if(!open||!data)return
    if(data.kind==='plugin-close-result'){
      closeFrame.receive(data)
      return
    }
    if(data.kind==='page-context'){
      const previous=page
      page=null
      const v=data.value
      if(v?.version===1&&typeof v.provider==='string'&&typeof v.method==='string'&&typeof v.reference==='string'&&
        /^[a-z0-9][a-z0-9._:/-]{0,95}$/i.test(v.provider)&&/^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(v.method)&&/^[a-f0-9]{32}$/.test(v.reference)){
        page={version:1,provider:v.provider,method:v.method,reference:v.reference}
      }
      if(page||previous)publish()
      return
    }
    if(data.kind==='frame-tooltip')return tips.receive(data)
    if(data.kind==='plugin-resume'){
      if(owners.get(resumeKey)===ui.token&&typeof data.value==='string'&&data.value.length<=8192){
        resumeStates.delete(resumeKey)
        if(data.value)resumeStates.set(resumeKey,{packageId:ui.packageId,token:ui.token,value:data.value})
        if(resumeStates.size>64)resumeStates.delete(resumeStates.keys().next().value)
      }
      return
    }
    if(data.kind==='plugin-state'){
      guestBusy=Boolean(data.busy)
      emitState()
      return
    }
    if(data.kind==='plugin-content-height'&&hostSurface==='settings'){
      const h=Number(data.height)
      if(Number.isFinite(h)&&h>0){
        frame.style.height=`${Math.max(120,Math.min(Math.ceil(h),60000))}px`
      }
      return
    }
    if(onLeftPanel&&data.kind==='left-panel-bind'){
      const {token}=data
      if(!Number.isSafeInteger(token)||token<=leftToken)return
      leftToken=token
      onLeftPanel({
        compact:data.compact===true,preferCompact:data.preferCompact!==false,
        defaultMode:['hidden','compact'].includes(data.defaultMode)?data.defaultMode:'expanded',
        send(mode){
          if(open&&leftToken===token)channel.port1.postMessage({kind:'left-panel-mode',token,mode})
        },
      })
      return
    }
    if(onLeftPanel&&data.kind==='left-panel-unbind'){
      if(data.token===leftToken)onLeftPanel(null)
      return
    }
    if(data.kind==='plugin-home-sidebar'){
      onHomeSidebarState?.({
        available:Boolean(data.available),
        open:Boolean(data.available&&data.open),
      })
      return
    }
    if(data.kind==='plugin-webview-viewport'){
      lastWebviewSlot={
        tabId:typeof data.tabId==='string'?data.tabId.slice(0,80):'',
        visible:Boolean(data.visible),
        occluded:Boolean(data.occluded),
        rect:data.rect&&typeof data.rect==='object'?data.rect:null,
      }
      if(lastWebviewSlot.tabId&&lastWebviewSlot.visible)ensureWebviewWatchers()
      flushWebviewViewport()
      return
    }
    if(data.kind==='plugin-subtab-viewport'&&placementBridge?.onViewport){
      const r=data.rect
      const cleanRect=r&&Number.isFinite(r.left)&&Number.isFinite(r.top)&&Number.isFinite(r.width)&&Number.isFinite(r.height)
        ?{
            left:Math.max(0,Math.round(r.left)),
            top:Math.max(0,Math.round(r.top)),
            width:Math.max(0,Math.round(r.width)),
            height:Math.max(0,Math.round(r.height)),
          }
        :null
      placementBridge.onViewport({
        activePackageKey:typeof data.activePackageKey==='string'?data.activePackageKey.slice(0,160):'',
        visible:Boolean(data.visible&&cleanRect&&cleanRect.width>=40&&cleanRect.height>=40),
        occluded:Boolean(data.occluded),
        rect:cleanRect,
      })
      return
    }
    if(!Number.isSafeInteger(data.id)||data.id<1||typeof data.action!=='string')return
    const {id,action,payload}=data
    if(pending>=32){
      channel.port1.postMessage({id,ok:false,error:'plugin request limit reached'})
      return
    }
    const isPassiveWait=action==='callSelf'&&typeof payload?.method==='string'&&/(?:^|\.)waitChange$/.test(payload.method)
    pending++
    if(!isPassiveWait){
      activeRequests++
      emitState()
    }
    try{
      let value
      if(shellActions.has(action)){
        value=await runShellAction(action,payload)
      }else if(rpcActions.has(action)){
        if(action==='callSelf'&&payload&&Object.hasOwn(payload,'pageContext')){
          payload.pageContext=payload.pageContext===true?visibleSelections(ui.token):[]
        }
        value=await bridge.callPluginView(ui.token,action,payload??null)
      }else{
        throw Error('unsupported plugin request')
      }
      if(open)channel.port1.postMessage({id,ok:true,value})
    }catch(error){
      if(open)channel.port1.postMessage({id,ok:false,error:String(error?.message??error)})
    }finally{
      pending--
      if(!isPassiveWait){
        activeRequests--
        emitState()
      }
    }
  }

  const controller={
    token:ui.token,
    packageId:ui.packageId,
    contributionId:ui.contributionId,
    frame,
    isBusy,
    setPresented(value){
      if(!open||presented===value)return
      presented=value
      if(page)publish()
      if(lastWebviewSlot)flushWebviewViewport()
    },
    toggleHomeSidebar(){
      if(open){
        try{channel.port1.postMessage({kind:'plugin-toggle-home-sidebar'})}catch{}
      }
    },
    syncAppearance(){
      if(open){
        try{channel.port1.postMessage({kind:'plugin-appearance',appearance:snapshotAppearance()})}catch{}
      }
    },
    syncPlacements(catalog){
      if(open){
        try{channel.port1.postMessage({kind:'plugin-placements-changed',catalog})}catch{}
      }
    },
    dispose(){
      if(!open)return
      selections.delete(ui.token)
      if(owners.get(resumeKey)===ui.token)owners.delete(resumeKey)
      page=null
      closeFrame.dispose()
      open=false
      if(leftToken)onLeftPanel(null)
      guestBusy=false
      mountedFrames.delete(controller)
      try{channel.port1.postMessage({kind:'plugin-dispose'})}catch{}
      channel.port1.close()
      channel.port2.close()
      tips.dispose()
      frame.remove()
      onStageExpanded?.(false)
      onHomeSidebarState?.({available:false,open:false})
      placementBridge?.onViewport?.({activePackageKey:'',visible:false,occluded:false,rect:null})
      if(lastWebviewSlot&&bridge?.reportWebviewViewport){
        void bridge.reportWebviewViewport(ui.token,{tabId:'',visible:false,occluded:true,rect:null}).catch(()=>{})
      }
      teardownWebviewWatchers()
      void bridge.closePluginView(ui.token).catch(()=>{})
      emitState()
    },
  }

  mountedFrames.add(controller)
  return controller
}
