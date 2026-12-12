import {SHELL_SKIN_CSS_PROPS,SHELL_SKIN_DATA_ATTRS} from '../../plugins/sdk/skin-contract.mjs'
import {shellText} from './ui-text.mjs'

const mountedFrames=new Set()
const shellActions=new Set([
  'copyText',
  'notice',
  'toggleRail',
  'setStageExpanded',
  'getHomeDockLayout',
  'applyHomeDockLayout',
])
const rpcActions=new Set(['check','callSelf','listProviders','callProvider'])

export function syncAllPluginFramesAppearance(){
  for(const controller of mountedFrames){
    controller.syncAppearance()
  }
}

export function revokeMountedPluginFrames(revokedTokens=null,revokedPackageId=null){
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
  onHomeSidebarState=null,
  onStateChange=null,
  layoutBridge=null,
  frameClass='',
  hostSurface='',
  mergedPeers=1,
}){
  const frame=document.createElement('iframe')
  frame.className=['plugin-sandbox-frame',frameClass].filter(Boolean).join(' ')
  frame.title=ui.title||ui.packageId
  frame.setAttribute('sandbox','allow-scripts')
  frame.src=ui.url

  const channel=new MessageChannel()
  let open=true
  let pending=0
  let guestBusy=false

  const isBusy=()=>open&&(guestBusy||pending>0)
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
    throw Error('invalid plugin shell action')
  }

  frame.addEventListener('load',()=>{
    if(!open)return
    frame.contentWindow?.postMessage({
      kind:'plugin-start',
      packageId:ui.packageId,
      version:ui.version,
      contributionId:ui.contributionId,
      entryPath:ui.entryPath,
      canManageLayout:Boolean(ui.canManageLayout&&layoutBridge),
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
    if(data.kind==='plugin-home-sidebar'){
      onHomeSidebarState?.({
        available:Boolean(data.available),
        open:Boolean(data.available&&data.open),
      })
      return
    }
    if(!Number.isSafeInteger(data.id)||data.id<1||typeof data.action!=='string')return
    const {id,action,payload}=data
    if(pending>=32){
      channel.port1.postMessage({id,ok:false,error:'plugin request limit reached'})
      return
    }
    pending++
    emitState()
    try{
      let value
      if(shellActions.has(action)){
        value=await runShellAction(action,payload)
      }else if(rpcActions.has(action)){
        value=await bridge.callPluginView(ui.token,action,payload??null)
      }else{
        throw Error('unsupported plugin request')
      }
      if(open)channel.port1.postMessage({id,ok:true,value})
    }catch(error){
      if(open)channel.port1.postMessage({id,ok:false,error:String(error?.message??error)})
    }finally{
      pending--
      emitState()
    }
  }

  const controller={
    token:ui.token,
    packageId:ui.packageId,
    contributionId:ui.contributionId,
    frame,
    isBusy,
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
    dispose(){
      if(!open)return
      open=false
      guestBusy=false
      mountedFrames.delete(controller)
      try{channel.port1.postMessage({kind:'plugin-dispose'})}catch{}
      channel.port1.close()
      channel.port2.close()
      frame.remove()
      onStageExpanded?.(false)
      onHomeSidebarState?.({available:false,open:false})
      void bridge.closePluginView(ui.token).catch(()=>{})
      emitState()
    },
  }

  mountedFrames.add(controller)
  return controller
}
