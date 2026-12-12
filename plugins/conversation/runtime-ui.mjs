import {openConversationSession} from './index.mjs'
import {mountRemoteSessionsSlot} from './remote-sessions-slot.mjs'
import {convText,subscribeConversationLocale} from './ui-text.mjs'

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

async function mountSettingsView(root,host){
  const doc=root.ownerDocument
  let disposed=false
  let toastTimer=null
  let toastMsg=''

  const state={
    preferences:{
      'ui.sendKey':'Enter',
      'ui.timelineDensity':'Standard',
      'ui.contentWidth':'comfortable',
      'ui.steerQueue':'steer',
    },
    discovery:{
      providers:[],
      sessionsConnected:false,
      modelRoutingConnected:false,
    },
  }

  async function loadAll(){
    if(disposed)return
    try{
      const [prefRes,disc]=await Promise.all([
        host.callSelf('conversation.rpc',{id:'pref_get',method:'preferences.get',params:{}}),
        host.callSelf('runtime.discoverProviders',{}),
      ])
      if(disposed)return
      const vals=prefRes?.result?.values||{}
      state.preferences={
        'ui.sendKey':vals['ui.sendKey']||'Enter',
        'ui.timelineDensity':vals['ui.timelineDensity']||'Standard',
        'ui.contentWidth':vals['ui.contentWidth']||'comfortable',
        'ui.steerQueue':vals['ui.steerQueue']||'steer',
      }
      if(disc&&typeof disc==='object')state.discovery=disc
      render()
    }catch{}
  }

  async function updatePref(patch){
    state.preferences={...state.preferences,...patch}
    render()
    try{
      await host.callSelf('conversation.rpc',{
        id:`pref_upd_${Date.now()}`,
        method:'preferences.update',
        params:{values:patch},
      })
      showToast(convText('settings.savedToast'))
    }catch{}
  }

  const wrap=el(doc,'section','conv-settings-shell')
  wrap.setAttribute('aria-label',convText('settings.aria'))
  const inner=el(doc,'div','conv-settings-inner')
  const toastEl=el(doc,'div','conv-settings-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  wrap.append(inner,toastEl)
  root.replaceChildren(wrap)

  function showToast(msg){
    toastMsg=msg
    toastEl.hidden=!toastMsg
    toastEl.textContent=toastMsg
    if(msg&&host.surface==='settings')void host.notify?.(msg)?.catch?.(()=>{})
    clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>{
      toastMsg=''
      toastEl.hidden=true
    },2200)
  }

  function render(){
    if(disposed)return
    inner.replaceChildren()

    const header=el(doc,'header','conv-settings-head')
    header.append(
      el(doc,'span','conv-settings-eyebrow',convText('settings.eyebrow')),
      el(doc,'h1','conv-settings-title',convText('settings.title')),
      el(doc,'p','conv-settings-desc',convText('settings.subtitle')),
    )
    inner.append(header)

    // 1. Send Shortcut Card
    const sendCard=el(doc,'article','conv-settings-card')
    sendCard.append(
      el(doc,'h2','conv-settings-card-title',convText('settings.sendKeyLabel')),
      el(doc,'p','conv-settings-card-desc',convText('settings.sendKeyDesc')),
    )
    const sendRow=el(doc,'div','conv-settings-seg')
    for(const [val,lblKey,tipKey] of [
      ['Enter','settings.sendKeyEnter','settings.sendKeyEnterTip'],
      ['Ctrl+Enter','settings.sendKeyCtrlEnter','settings.sendKeyCtrlEnterTip'],
    ]){
      const b=el(doc,'button',`conv-settings-opt${state.preferences['ui.sendKey']===val?' is-active':''}`,convText(lblKey))
      b.type='button'
      b.title=convText(tipKey)
      b.addEventListener('click',()=>void updatePref({'ui.sendKey':val}))
      sendRow.append(b)
    }
    sendCard.append(sendRow)
    inner.append(sendCard)

    // 2. Timeline Density Card
    const densityCard=el(doc,'article','conv-settings-card')
    densityCard.append(
      el(doc,'h2','conv-settings-card-title',convText('settings.densityLabel')),
      el(doc,'p','conv-settings-card-desc',convText('settings.densityDesc')),
    )
    const densityRow=el(doc,'div','conv-settings-seg')
    for(const mode of ['Focus','Standard','Detailed']){
      const b=el(
        doc,
        'button',
        `conv-settings-opt${state.preferences['ui.timelineDensity']===mode?' is-active':''}`,
        convText(`density.${mode}`),
      )
      b.type='button'
      b.title=convText(`density.tip.${mode}`)
      b.addEventListener('click',()=>void updatePref({'ui.timelineDensity':mode}))
      densityRow.append(b)
    }
    densityCard.append(densityRow)
    inner.append(densityCard)

    // 2b. Reading Width Card (`紧凑 / 舒适 / 宽屏`)
    const widthCard=el(doc,'article','conv-settings-card')
    widthCard.append(
      el(doc,'h2','conv-settings-card-title',convText('settings.widthLabel')),
      el(doc,'p','conv-settings-card-desc',convText('settings.widthDesc')),
    )
    const widthRow=el(doc,'div','conv-settings-seg')
    for(const mode of ['compact','comfortable','wide']){
      const b=el(
        doc,
        'button',
        `conv-settings-opt${state.preferences['ui.contentWidth']===mode?' is-active':''}`,
        convText(`width.${mode}`),
      )
      b.type='button'
      b.title=convText(`width.tip.${mode}`)
      b.addEventListener('click',()=>void updatePref({'ui.contentWidth':mode}))
      widthRow.append(b)
    }
    widthCard.append(widthRow)
    inner.append(widthCard)

    // 3. Busy Follow-up Mode Card
    const busyCard=el(doc,'article','conv-settings-card')
    busyCard.append(
      el(doc,'h2','conv-settings-card-title',convText('settings.busyModeLabel')),
      el(doc,'p','conv-settings-card-desc',convText('settings.busyModeDesc')),
    )
    const busyRow=el(doc,'div','conv-settings-seg')
    for(const [val,lblKey,tipKey] of [
      ['steer','settings.busySteer','settings.busySteerTip'],
      ['queue','settings.busyQueue','settings.busyQueueTip'],
    ]){
      const b=el(doc,'button',`conv-settings-opt${state.preferences['ui.steerQueue']===val?' is-active':''}`,convText(lblKey))
      b.type='button'
      b.title=convText(tipKey)
      b.addEventListener('click',()=>void updatePref({'ui.steerQueue':val}))
      busyRow.append(b)
    }
    busyCard.append(busyRow)
    inner.append(busyCard)

    // 4. Connected Peer Plugin Capabilities Card
    const capCard=el(doc,'article','conv-settings-card')
    const capTop=el(doc,'div','conv-settings-cap-top')
    const capCopy=el(doc,'div')
    capCopy.append(
      el(doc,'h2','conv-settings-card-title',convText('settings.runtimeTitle')),
      el(doc,'p','conv-settings-card-desc',convText('settings.runtimeDesc')),
    )
    const scanBtn=el(doc,'button','conv-settings-scan-btn',convText('settings.scanBtn'))
    scanBtn.type='button'
    scanBtn.title=convText('settings.scanTip')
    scanBtn.addEventListener('click',async()=>{
      const disc=await host.callSelf('runtime.discoverProviders',{}).catch(()=>null)
      if(disc){
        state.discovery=disc
        render()
        showToast(convText('toast.providersRescanned',{count:(disc.providers||[]).length}))
      }
    })
    capTop.append(capCopy,scanBtn)
    capCard.append(capTop)

    const capList=el(doc,'div','conv-settings-cap-list')
    const agentCount=(state.discovery.providers||[]).length
    for(const [labelKey,statusText,isConnected] of [
      [
        'settings.capAgents',
        agentCount>0
          ?`${convText('settings.capConnectedCount',{count:agentCount})}（${state.discovery.providers.map(p=>p.title).join(' / ')}）`
          :convText('composer.agentEmptyTitle'),
        agentCount>0,
      ],
      [
        'settings.capSessions',
        state.discovery.sessionsConnected?convText('settings.capConnected'):convText('settings.capNotInstalled'),
        Boolean(state.discovery.sessionsConnected),
      ],
      [
        'settings.capModels',
        state.discovery.modelRoutingConnected?convText('settings.capConnected'):convText('settings.capOptionalNone'),
        Boolean(state.discovery.modelRoutingConnected),
      ],
    ]){
      const row=el(doc,'div','conv-settings-cap-row')
      row.append(
        el(doc,'span','conv-settings-cap-name',convText(labelKey)),
        el(doc,'span',`conv-settings-cap-badge${isConnected?' is-connected':''}`,statusText),
      )
      capList.append(row)
    }
    capCard.append(capList)
    inner.append(capCard)
  }

  const unsubLocale=subscribeConversationLocale(()=>render())
  await loadAll()
  return ()=>{
    disposed=true
    clearTimeout(toastTimer)
    unsubLocale()
  }
}

export async function mountPluginView(root,host){
  if(host.contributionId==='conversation.settings'){
    return mountSettingsView(root,host)
  }

  // Expand #landing-composer seamlessly to fill the Unified Home & Conversation Stage
  await host.setStageExpanded?.(true)?.catch(()=>{})

  let disposed=false
  let disposeRemoteSessions=null
  let lastExternalSelectSeq=0

  const transport=request=>host.callSelf('conversation.rpc',request)
  const initialDiscovery=await host.callSelf('runtime.discoverProviders',{}).catch(()=>({
    providers:[],
    externalModelCatalog:[],
    sessionsConnected:false,
    externalSelect:{seq:0,selectedId:''},
  }))
  lastExternalSelectSeq=initialDiscovery?.externalSelect?.seq||0

  let sessionHandle=null

  async function syncDiscoveredCapabilities(){
    if(disposed)return null
    const disc=await host.callSelf('runtime.discoverProviders',{}).catch(()=>null)
    if(disposed||!disc||!sessionHandle)return disc

    sessionHandle.setRuntimeCatalog({
      providers:disc.providers||[],
      externalModelCatalog:disc.externalModelCatalog||[],
    })

    const hasSessions=Boolean(disc.sessionsConnected)
    if(hasSessions&&!disposeRemoteSessions){
      disposeRemoteSessions=mountRemoteSessionsSlot(sessionHandle.workbench)
      await Promise.all([
        sessionHandle.controller.refreshProjects(),
        sessionHandle.controller.refreshAllCatalogs(),
      ]).catch(()=>{})
    }else if(!hasSessions&&disposeRemoteSessions){
      disposeRemoteSessions()
      disposeRemoteSessions=null
      await Promise.all([
        sessionHandle.controller.refreshProjects(),
        sessionHandle.controller.refreshAllCatalogs(),
      ]).catch(()=>{})
    }else if(hasSessions){
      await Promise.all([
        sessionHandle.controller.refreshProjects(),
        sessionHandle.controller.refreshAllCatalogs(),
      ]).catch(()=>{})
    }

    if(disc.externalSelect?.seq>lastExternalSelectSeq&&disc.externalSelect.selectedId){
      lastExternalSelectSeq=disc.externalSelect.seq
      await sessionHandle.controller.selectConversation(disc.externalSelect.selectedId).catch(()=>{})
    }
    return disc
  }

  const logoUrl=new URL('../assets/desktop-mark-256.png',import.meta.url).href
  sessionHandle=await openConversationSession(root,{
    providers:initialDiscovery?.providers||[],
    externalModelCatalog:initialDiscovery?.externalModelCatalog||[],
    transport,
    stylesheetHref:'',
    brandLogoSrc:logoUrl,
    startOnNewTask:!(initialDiscovery?.externalSelect?.selectedId),
    productionMode:true,
    defaultSidebarOpen:false,
    hostHandlesHomeSidebar:Boolean(host.hostHandlesHomeSidebar),
    onHomeSidebarStateChange:state=>host.reportHomeSidebarState?.(state),
    onToggleHostRail:()=>void host.toggleRail?.()?.catch(()=>{}),
    onRefreshProviders:syncDiscoveredCapabilities,
    copyText:text=>host.copyText?.(String(text??'').slice(0,2048)),
  })
  const unsubHostSidebarToggle=host.onToggleHomeSidebar?.(()=>{
    sessionHandle?.workbench?.toggleSidebar?.()
  })??null

  if(initialDiscovery?.sessionsConnected){
    disposeRemoteSessions=mountRemoteSessionsSlot(sessionHandle.workbench)
    await Promise.all([
      sessionHandle.controller.refreshProjects(),
      sessionHandle.controller.refreshAllCatalogs(),
    ]).catch(()=>{})
  }
  if(initialDiscovery?.externalSelect?.selectedId){
    await sessionHandle.controller.selectConversation(initialDiscovery.externalSelect.selectedId).catch(()=>{})
  }

  // Track busy state so Host warm-cache lifecycle never evicts an active run or unsaved flush
  const unsubBusy=sessionHandle.controller.subscribe(st=>{
    const running=Boolean(st.activeRun)||['running','queued','cancelling','recovering'].includes(st.activeTimeline?.state)
    const unsaved=!sessionHandle.controller.isCloseReady()
    host.setBusy?.(running||unsaved)
  })

  // Event-driven capability rescan when returning to Home from Settings / Marketplace / Dock (zero background polling!)
  const win=root.ownerDocument?.defaultView
  const onFocusOrVisible=()=>{
    if(disposed)return
    if(root.ownerDocument?.visibilityState==='hidden')return
    void syncDiscoveredCapabilities()
  }
  win?.addEventListener?.('focus',onFocusOrVisible)
  root.ownerDocument?.addEventListener?.('visibilitychange',onFocusOrVisible)
  let wasVisible=true
  const io=typeof win?.IntersectionObserver==='function'
    ?new win.IntersectionObserver(entries=>{
        const nowVisible=entries.some(e=>e.isIntersecting)
        if(nowVisible&&!wasVisible&&!disposed)void syncDiscoveredCapabilities()
        wasVisible=nowVisible
      })
    :null
  io?.observe(root)

  return ()=>{
    disposed=true
    io?.disconnect()
    unsubHostSidebarToggle?.()
    win?.removeEventListener?.('focus',onFocusOrVisible)
    root.ownerDocument?.removeEventListener?.('visibilitychange',onFocusOrVisible)
    unsubBusy()
    host.setBusy?.(false)
    if(disposeRemoteSessions){
      disposeRemoteSessions()
      disposeRemoteSessions=null
    }
    void sessionHandle.flushForClose().catch(()=>{}).finally(()=>{
      sessionHandle.dispose()
    })
  }
}

export default mountPluginView
