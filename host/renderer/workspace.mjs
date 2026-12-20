import {bindIdentitySlot} from './identity-slot.mjs'
import {createPanelControl} from './panel-control.mjs'
import {platformNavigation} from './platform-navigation.mjs'
import {createWorkspaceDock} from './workspace-dock-view.mjs'
import {
  activeSkinPackageId,
  activeSkinRef,
  coreSettingsPages,
  getShellIdleReleaseMs,
  mountCoreSettings,
  onShellAppearanceApplied,
  refreshSavedAppearance,
  selectActiveSkin,
  setSkinColorMode,
  shellSettingsValues,
  syncVerifiedAppearance,
  updateShellPreferences,
  verifiedSkinsSnapshot,
} from './shell-settings.mjs'
import {createDownloadProgressWidget,mountMarketUpdate} from './about-market-update.mjs'
import {
  SETTINGS_GROUP_ICONS,
  groupSettingsContributions,
  resolveSettingsRoute,
} from './settings-groups.mjs'
import {formatShellIpcError,shellText} from './ui-text.mjs'

const bridge=window.shiqiOS
const area=document.querySelector('main')
const SVG_NS='http://www.w3.org/2000/svg'
const WARM_KEEPALIVE_MS=20_000
let navigation=0
let surface
let closeSettingsMarket
let closeSettingsPlugins=[]
let activeSettings='general'
let settingsSearchQuery=''
let syncPluginFramesAppearance=null

// Route B: Lightweight dehydrated snapshots (< 2 KB) + single-slot 20s warm cache
const viewSnapshots=new Map()
const liveSlots=new Map()

const NAV_ICONS={
  general:['M4 6h16M4 12h16M4 18h10'],
  placements:['M3 5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z','M3 9.5h11','M14 4v16'],
  shortcuts:['M4 7h16v10H4zM8 11h.01M12 11h.01M16 11h.01M8 14h8'],
  storage:['M4 6c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3z','M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6','M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6'],
  diagnostics:['M3 12h4l3-7 4 14 3-7h4'],
  about:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01'],
  ...SETTINGS_GROUP_ICONS,
}

function navSvg(paths){
  const svg=document.createElementNS(SVG_NS,'svg')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('viewBox','0 0 24 24')
  for(const d of paths){
    const p=document.createElementNS(SVG_NS,'path')
    p.setAttribute('d',d)
    svg.append(p)
  }
  return svg
}

function el(tag,text,css){
  const node=document.createElement(tag)
  if(text)node.textContent=text
  if(css)node.className=css
  return node
}
function button(label,run,title=label,disabled=false){
  const node=el('button',label)
  node.type='button';node.title=title;node.disabled=disabled
  if(run)node.addEventListener('click',run)
  return node
}
function message(text,alert=false){
  const node=el('p',text)
  node.setAttribute('role',alert?'alert':'status')
  return node
}

function syncRailRunningIndicators(){
  const marketRail=document.querySelector('[data-market-rail="1"]')
  if(marketRail){
    if(liveSlots.get('market')?.isBusy?.())marketRail.dataset.running='true'
    else delete marketRail.dataset.running
  }
  const settingsRail=document.querySelector('#settings')
  if(settingsRail){
    if(liveSlots.get('settings')?.isBusy?.())settingsRail.dataset.running='true'
    else delete settingsRail.dataset.running
  }
}

function scheduleWarmRelease(slot){
  if(slot.warmTimer){
    clearTimeout(slot.warmTimer)
    slot.warmTimer=0
  }
  const idleMs=Math.max(0,Number(getShellIdleReleaseMs())||0)
  if(idleMs<=0){
    if(surface!==slot.id&&!slot.isBusy())slot.release()
    return
  }
  slot.warmTimer=setTimeout(()=>{
    slot.warmTimer=0
    if(surface===slot.id)return
    if(slot.isBusy()){
      syncRailRunningIndicators()
      scheduleWarmRelease(slot)
      return
    }
    slot.release()
  },idleMs)
}

function parkSlotsForTransition(prevView,nextView){
  if(prevView==='settings'&&liveSlots.has('settings')){
    viewSnapshots.set('settings',{
      page:activeSettings,
      scrollTop:Math.max(0,Math.round(area.scrollTop||0)),
    })
  }
  for(const [id,slot] of [...liveSlots]){
    if(id===nextView){
      if(slot.warmTimer){clearTimeout(slot.warmTimer);slot.warmTimer=0}
      continue
    }
    slot.container.hidden=true
    if(id===prevView){
      scheduleWarmRelease(slot)
    }else if(!slot.isBusy()){
      // Single-slot warm cache: evict older idle parked views immediately to keep memory minimal
      slot.release()
    }else{
      scheduleWarmRelease(slot)
    }
  }
  // Remove any non-slot transient elements left inside <main>
  for(const child of [...area.children]){
    if(!child.classList.contains('warm-surface-slot')&&!child.classList.contains('workspace-dock')){
      child.remove()
    }
  }
  syncRailRunningIndicators()
}

let marketController
const platform=platformNavigation({
  move,
  openMarketRoute:routeOpts=>move('market',routeOpts),
  runPluginAction,
  message,
  el,
  button,
})
const ambientZero=document.querySelector('#ambient-zero')
const centerBox=document.querySelector('.center')
const landingComposer=document.querySelector('#landing-composer')
const homeSlotToggles=document.querySelector('#home-slot-toggles')
const btnToggleLeft=document.querySelector('#toggle-home-left')
const btnToggleBottom=document.querySelector('#toggle-home-bottom')
const btnToggleRight=document.querySelector('#toggle-home-right')
let composerIdentity
let composerRuntimeController=null
let composerOpening=0
const panelControl=createPanelControl(localStorage)
let composerPanel=null
let settingsMode='expanded'
const settingsPanel={
  key:'settings',compact:true,defaultMode:'expanded',
  send(mode){
    if(!mode)return
    settingsMode=mode
    const layout=liveSlots.get('settings')?.container.querySelector('.settings-layout')
    if(layout)layout.dataset.left=mode
  },
}
function currentPanel(){
  if(surface)return surface==='settings'?settingsPanel:null
  if(homeDockState.onHomeTab)return homeDockState.hasMaximizedPane?null:composerPanel
  return homeDockState.leftPanel??null
}
let homeLeftSidebarState={available:false,open:false}
let homeDockState={
  visible:true,
  onHomeTab:true,
  rightOpen:false,
  bottomOpen:false,
  hasMaximizedPane:false,
  hasDockPanes:false,
  conversationRect:{x:0,y:0,width:100,height:100},
}

function syncHomeSpatialChrome(){
  const inWorkspace=!surface
  const onHome=inWorkspace&&Boolean(homeDockState.onHomeTab)
  platform.select(surface,onHome)
  const prefs=shellSettingsValues()
  const cycle=prefs['ui.panelCycle']
  const panel=panelControl.select(currentPanel(),{
    policy:cycle===shellText('panel.two')?'two':cycle===shellText('panel.three')?'three':'auto',
    remember:prefs['ui.rememberPanels']!==false,
  })
  if(homeSlotToggles)homeSlotToggles.hidden=!inWorkspace&&!panel
  if(btnToggleLeft){
    const legacy=onHome&&!homeDockState.hasMaximizedPane&&homeLeftSidebarState.available
    btnToggleLeft.hidden=!panel&&!legacy
    const leftOpen=Boolean(legacy&&homeLeftSidebarState.open)
    btnToggleLeft.setAttribute('aria-pressed',panel?.pressed??String(leftOpen))
    const leftTip=panel?shellText('panel.change',{
      current:shellText('panel.'+panel.mode),next:shellText('panel.'+panel.next),
    }):shellText(leftOpen?'slot.leftCollapseTip':'slot.leftExpandTip')
    btnToggleLeft.title=leftTip
    btnToggleLeft.setAttribute('aria-label',leftTip)
  }
  if(btnToggleBottom){
    btnToggleBottom.hidden=!inWorkspace
    const bottomOpen=Boolean(inWorkspace&&homeDockState.bottomOpen)
    btnToggleBottom.setAttribute('aria-pressed',String(bottomOpen))
    const bottomTip=shellText(bottomOpen?'slot.bottomCollapseTip':'slot.bottomExpandTip')
    btnToggleBottom.title=bottomTip
    btnToggleBottom.setAttribute('aria-label',bottomTip)
  }
  if(btnToggleRight){
    btnToggleRight.hidden=!inWorkspace
    const rightOpen=Boolean(inWorkspace&&homeDockState.rightOpen)
    btnToggleRight.setAttribute('aria-pressed',String(rightOpen))
    const rightTip=shellText(rightOpen?'slot.rightCollapseTip':'slot.rightExpandTip')
    btnToggleRight.title=rightTip
    btnToggleRight.setAttribute('aria-label',rightTip)
  }
  if(!ambientZero)return
  if(surface){
    centerBox?.classList.remove('has-home-dock-panes','has-home-tabbar')
    ambientZero.hidden=false
    ambientZero.style.removeProperty('left')
    ambientZero.style.removeProperty('top')
    ambientZero.style.removeProperty('width')
    ambientZero.style.removeProperty('height')
    return
  }
  if(!homeDockState.onHomeTab||!homeDockState.conversationRect){
    centerBox?.classList.remove('has-home-dock-panes','has-home-tabbar')
    ambientZero.hidden=true
    return
  }
  ambientZero.hidden=false
  centerBox?.classList.toggle('has-home-tabbar',Boolean(homeDockState.hasHomeTabBar))
  if(homeDockState.hasDockPanes||homeDockState.hasHomeTabBar){
    centerBox?.classList.add('has-home-dock-panes')
    const r=homeDockState.conversationRect
    ambientZero.style.left=r.x+'%'
    ambientZero.style.top=r.y+'%'
    ambientZero.style.width=r.width+'%'
    ambientZero.style.height=r.height+'%'
  }else{
    centerBox?.classList.remove('has-home-dock-panes')
    ambientZero.style.removeProperty('left')
    ambientZero.style.removeProperty('top')
    ambientZero.style.removeProperty('width')
    ambientZero.style.removeProperty('height')
  }
}

const dock=createWorkspaceDock({
  bridge,
  area,
  moveHome:()=>{if(surface)move()},
  openMarket:()=>move('market'),
  openAboutSettings:()=>move('settings',{page:'about'}),
  toggleMarket:()=>move(surface==='market'?undefined:'market'),
  isMarketActive:()=>surface==='market',
  isSurfaceActive:()=>Boolean(surface),
  onMarketChanged:active=>{
    platform.setMarketActive(Boolean(active))
    syncRailRunningIndicators()
  },
  onSettingsChanged:()=>{
    if(surface==='settings')showSettings(activeSettings,{restoreScrollTop:area.scrollTop})
    else if(liveSlots.has('settings')&&!liveSlots.get('settings').isBusy())liveSlots.get('settings').release()
  },
  onActionsChanged:actions=>platform.setPluginActions(actions),
  onComposerChanged:syncComposerLifetime,
  onPlacementsChanged:catalog=>{
    composerRuntimeController?.syncPlacements?.(catalog)
    for(const ctrl of closeSettingsPlugins)ctrl?.syncPlacements?.(catalog)
    reconcileSessionSubTabCatalog(catalog)
  },
  onHomeGeometryChange:state=>{
    homeDockState=state
    syncHomeSpatialChrome()
  },
  runAction:runPluginAction,
  getAppearance:()=>appearanceApi,
  getIdleReleaseMs:getShellIdleReleaseMs,
  recordNotice:platform.record,
  onToggleRail:()=>document.querySelector('#rail-toggle')?.click(),
  el,
  button,
})

btnToggleLeft?.addEventListener('click',()=>{
  if(currentPanel()){
    panelControl.toggle()
    syncHomeSpatialChrome()
  }else if(!surface&&homeDockState.onHomeTab)composerRuntimeController?.toggleHomeSidebar?.()
})
btnToggleBottom?.addEventListener('click',()=>{
  dock.toggleHomeArea('bottom')
})
btnToggleRight?.addEventListener('click',()=>{
  dock.toggleHomeArea('right')
})
syncHomeSpatialChrome()

const appearanceApi=Object.freeze({
  activeSkinPackageId,
  activeSkinRef,
  selectActiveSkin:async(target,live)=>{
    const res=await selectActiveSkin(target,bridge,live)
    marketController?.syncAppearance?.()
    syncPluginFramesAppearance?.()
    return res
  },
  syncVerifiedAppearance:()=>syncVerifiedAppearance(bridge),
  verifiedSkinsSnapshot,
  getColorMode:()=>shellSettingsValues()['ui.colorMode'],
  isHighContrast:()=>Boolean(shellSettingsValues()['ui.highContrast']),
  setColorMode:mode=>{
    const ok=setSkinColorMode(mode)
    marketController?.syncAppearance?.()
    syncPluginFramesAppearance?.()
    return ok
  },
})

async function computeAuthorProjectedPackageId(publisher,signingKey,packageId){
  const payload=JSON.stringify([publisher,signingKey,packageId])
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload))
  const hex=[...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('')
  return 'author-signed.'+hex
}

async function openInstalledPlugin({scope,packageId,publisher,signingKey},live=()=>true){
  const projectedId=scope==='official'
    ?packageId
    :await computeAuthorProjectedPackageId(publisher,signingKey,packageId)
  if(!live())return false
  const target=dock.openProjectedPackage(projectedId)
  if(!target)return false
  if(target.kind==='panel')return true
  if(target.kind==='settings'){
    move('settings',{page:target.panelId})
    return true
  }
  if(target.kind==='composer'){
    move(undefined)
    landingComposer.querySelector('textarea')?.focus()
    return true
  }
  return false
}

if(/^win/i.test(navigator.platform??''))document.documentElement.dataset.platform='win32'
if(/mac/i.test(navigator.platform??'')){
  document.documentElement.dataset.platform='darwin'
  const searchKbd=document.querySelector('#top-search kbd')
  if(searchKbd)searchKbd.textContent='⌘ K'
  const topSearch=document.querySelector('#top-search')
  if(topSearch)topSearch.title='全局命令与搜索 · ⌘ K'
  const railToggle=document.querySelector('#rail-toggle')
  if(railToggle)railToggle.title='展开左侧导航 · ⌘ B'
  const railSearch=document.querySelector('#rail-search')
  if(railSearch)railSearch.dataset.tip='命令面板 · ⌘ K'
  const railSettings=document.querySelector('#settings')
  if(railSettings)railSettings.dataset.tip='设置 · ⌘ ,'
}
onShellAppearanceApplied(()=>{
  syncHomeSpatialChrome()
  marketController?.syncAppearance?.()
  syncPluginFramesAppearance?.()
})
const identitySlot=bindIdentitySlot({
  bridge,
  openAccountSettings:()=>move('settings',{page:'cat:account'}),
  openMarket:()=>move('market'),
  recordNotice:platform.record,
  el,
})
refreshSavedAppearance(bridge)
bridge?.onDockChanged?.(()=>{
  refreshSavedAppearance(bridge)
  identitySlot.refreshIfActive?.()
  setTimeout(()=>{
    marketController?.syncAppearance?.()
    syncPluginFramesAppearance?.()
  },80)
})
bridge?.onPluginViewChanged?.(payload=>{
  void import('./plugin-frame.mjs').then(({revokeMountedPluginFrames})=>{
    revokeMountedPluginFrames(payload?.tokens??null,payload?.packageId??null)
  }).catch(()=>{})
})
bridge?.onMarketViewChanged?.(available=>{
  const warmMarket=liveSlots.get('market')
  if(warmMarket)warmMarket.release()
  if(!available){
    viewSnapshots.delete('market')
    if(surface==='market')move()
    return
  }
  if(surface!=='market'||!warmMarket)return
  navigation++
  const content=el('div',undefined,'content')
  content.append(message('市场版本已更新。重新进入后即可使用。'),
    button('重新进入市场',()=>move('market'),'打开已安装的新版本'))
  area.append(content)
})

let sessionSubTabState={
  packageKey:'',
  identityKey:'',
  controller:null,
  box:null,
  opening:0,
  warmTimer:0,
  presented:false,
}

function clearSessionSubTabTimer(){
  if(sessionSubTabState.warmTimer){
    clearTimeout(sessionSubTabState.warmTimer)
    sessionSubTabState.warmTimer=0
  }
}

function disposeSessionSubTab(){
  clearSessionSubTabTimer()
  sessionSubTabState.opening++
  sessionSubTabState.controller?.dispose()
  sessionSubTabState.controller=null
  sessionSubTabState.box?.remove()
  sessionSubTabState.box=null
  sessionSubTabState.packageKey=''
  sessionSubTabState.identityKey=''
  sessionSubTabState.presented=false
}

function parkOrReleaseSessionSubTab(){
  if(!sessionSubTabState.controller&&!sessionSubTabState.box)return
  if(sessionSubTabState.box)sessionSubTabState.box.hidden=true
  if(sessionSubTabState.presented){
    sessionSubTabState.presented=false
    sessionSubTabState.controller?.setPresented?.(false)
  }
  const idleMs=Math.max(0,Number(getShellIdleReleaseMs())||0)
  if(idleMs<=0&&!sessionSubTabState.controller?.isBusy?.()){
    disposeSessionSubTab()
    return
  }
  if(sessionSubTabState.warmTimer)return
  sessionSubTabState.warmTimer=setTimeout(function checkSubTabRelease(){
    sessionSubTabState.warmTimer=0
    if(sessionSubTabState.presented)return
    if(sessionSubTabState.controller?.isBusy?.()){
      sessionSubTabState.warmTimer=setTimeout(checkSubTabRelease,Math.max(400,getShellIdleReleaseMs()||400))
      return
    }
    disposeSessionSubTab()
  },Math.max(idleMs,250))
}

function reconcileSessionSubTabCatalog(catalog){
  if(!sessionSubTabState.packageKey)return
  const items=Array.isArray(catalog)?catalog:dock.getPlacementCatalog()
  const hit=items.find(item=>item.packageKey===sessionSubTabState.packageKey)
  if(!hit||`${hit.rawPackageId}:${hit.subTabContributionId}:${hit.leaseActivation}`!==sessionSubTabState.identityKey){
    disposeSessionSubTab()
  }
}

function syncSessionSubTabViewport({activePackageKey,visible,occluded,rect}){
  if(!activePackageKey||!visible||!rect||surface||!homeDockState.onHomeTab){
    parkOrReleaseSessionSubTab()
    return
  }
  const target=dock.resolvePlacementTarget(activePackageKey)
  if(!target){
    disposeSessionSubTab()
    return
  }
  const targetIdentity=`${target.rawPackageId}:${target.subTabContributionId}:${target.leaseActivation}`
  // Single-slot warm cache: switching from Sub-Tab A -> Sub-Tab B immediately disposes A!
  if(sessionSubTabState.identityKey&&sessionSubTabState.identityKey!==targetIdentity){
    disposeSessionSubTab()
  }
  clearSessionSubTabTimer()
  let box=sessionSubTabState.box
  if(!box){
    box=el('div',undefined,'session-subtab-overlay')
    sessionSubTabState.box=box
  }
  if(!box.isConnected&&landingComposer)landingComposer.append(box)
  box.hidden=false
  box.classList.toggle('is-occluded',Boolean(occluded))
  box.style.left=`${rect.left}px`
  box.style.top=`${rect.top}px`
  box.style.width=`${rect.width}px`
  box.style.height=`${rect.height}px`

  if(sessionSubTabState.identityKey===targetIdentity&&sessionSubTabState.controller){
    if(!sessionSubTabState.presented){
      sessionSubTabState.presented=true
      sessionSubTabState.controller.setPresented?.(true)
    }
    return
  }

  sessionSubTabState.packageKey=target.packageKey
  sessionSubTabState.identityKey=targetIdentity
  sessionSubTabState.presented=true
  const reqId=++sessionSubTabState.opening
  box.replaceChildren(message(shellText('plugin.loading')))
  void Promise.all([
    import('./plugin-frame.mjs'),
    bridge.openPluginView?.(target.rawPackageId,target.subTabContributionId),
  ]).then(([{createPluginFrame,syncAllPluginFramesAppearance},ui])=>{
    syncPluginFramesAppearance=syncAllPluginFramesAppearance
    if(sessionSubTabState.opening!==reqId||!box.isConnected){
      if(ui)void bridge.closePluginView?.(ui.token)?.catch(()=>{})
      return
    }
    if(!ui){
      box.replaceChildren(message(shellText('plugin.revoked'),true))
      return
    }
    const ctrl=createPluginFrame({
      ui,
      bridge,
      appearance:appearanceApi,
      record:platform.record,
      onToggleRail:()=>document.querySelector('#rail-toggle')?.click(),
      layoutBridge:{
        get:()=>dock.getPresetSnapshot(),
        apply:preset=>dock.applyPresetSnapshot(preset),
      },
      hostSurface:'conversation-tab',
      presented:sessionSubTabState.presented,
    })
    sessionSubTabState.controller=ctrl
    box.replaceChildren(ctrl.frame)
  }).catch(()=>{
    if(sessionSubTabState.opening===reqId&&box.isConnected){
      box.replaceChildren(message(shellText('plugin.loadFailed'),true))
    }
  })
}

function disposeComposerRuntime(){
  disposeSessionSubTab()
  composerOpening++
  composerRuntimeController?.dispose()
  composerRuntimeController=null
  composerPanel=null
  homeLeftSidebarState={available:false,open:false}
  ambientZero?.classList.remove('is-runtime-expanded')
  syncHomeSpatialChrome()
}

let composerTimer
function syncComposerLifetime(view,visible){
  const key=view?view.packageId+':'+view.panelId+':'+view.lease.activation+':'+(view.delivery||''):undefined
  if(visible||composerIdentity!==key){
    clearTimeout(composerTimer)
    composerTimer=null
    mountLandingComposer(visible?view:null)
    return
  }
  parkOrReleaseSessionSubTab()
  if(!composerIdentity||composerTimer)return
  const idleMs=Math.max(0,Number(getShellIdleReleaseMs())||0)
  if(idleMs<=0){
    if(!composerRuntimeController?.isBusy())mountLandingComposer(null)
    return
  }
  composerTimer=setTimeout(function release(){
    if(composerRuntimeController?.isBusy()){
      composerTimer=setTimeout(release,Math.max(1000,getShellIdleReleaseMs()||20000))
      return
    }
    composerTimer=null
    mountLandingComposer(null)
  },idleMs)
}

function mountLandingComposer(view){
  const identity=view?view.packageId+':'+view.panelId+':'+view.lease.activation+':'+(view.delivery||''):undefined
  if(identity===composerIdentity)return
  composerIdentity=identity
  disposeComposerRuntime()
  const focused=landingComposer.contains(document.activeElement)
  landingComposer.replaceChildren()
  landingComposer.hidden=!view
  if(view&&view.delivery==='author-runtime-v1'){
    const reqId=++composerOpening
    const pending=message(shellText('plugin.loading'))
    landingComposer.append(pending)
    void Promise.all([
      import('./plugin-frame.mjs'),
      bridge.openPluginView?.(view.rawPackageId,view.contributionId),
    ]).then(([{createPluginFrame,syncAllPluginFramesAppearance},ui])=>{
      syncPluginFramesAppearance=syncAllPluginFramesAppearance
      if(composerOpening!==reqId){
        if(ui)void bridge.closePluginView?.(ui.token)?.catch(()=>{})
        return
      }
      if(!ui){
        landingComposer.replaceChildren()
        landingComposer.hidden=true
        return
      }
      composerRuntimeController=createPluginFrame({
        ui,
        bridge,
        appearance:appearanceApi,
        record:platform.record,
        onToggleRail:()=>document.querySelector('#rail-toggle')?.click(),
        onStageExpanded:expanded=>{
          ambientZero?.classList.toggle('is-runtime-expanded',Boolean(expanded))
        },
        onLeftPanel:binding=>{
          if(composerOpening!==reqId)return
          composerPanel=binding&&{...binding,key:'home:'+view.packageId+':'+view.panelId}
          syncHomeSpatialChrome()
        },
        onHomeSidebarState:state=>{
          homeLeftSidebarState={
            available:Boolean(state?.available),
            open:Boolean(state?.available&&state?.open),
          }
          syncHomeSpatialChrome()
        },
        layoutBridge:{
          get:()=>dock.getPresetSnapshot(),
          apply:preset=>dock.applyPresetSnapshot(preset),
        },
        placementBridge:{
          list:()=>dock.getPlacementCatalog(),
          update:(packageKey,patch)=>dock.updatePlacement(packageKey,patch),
          reset:()=>dock.resetPlacements(),
          popOut:(packageKey,targetArea)=>dock.popOutToDock(packageKey,targetArea),
          onViewport:vp=>syncSessionSubTabViewport(vp),
        },
        frameClass:'is-composer-frame',
      })
      landingComposer.replaceChildren(composerRuntimeController.frame)
    }).catch(()=>{
      if(composerOpening===reqId){
        landingComposer.replaceChildren()
        landingComposer.hidden=true
      }
    })
    return
  }
  if(view){
    const editor=el('textarea',undefined,'landing-composer-input')
    editor.rows=2
    editor.maxLength=50000
    editor.placeholder=view.body
    editor.title=view.body
    editor.setAttribute('aria-label',view.title)
    landingComposer.append(editor)
  }
  if(focused)(landingComposer.firstElementChild??document.querySelector('#top-search')).focus()
}

async function runPluginAction(binding,mounted=()=>true){
  const expected=navigation
  try{
    const action=await bridge.runPluginAction(binding)
    if(expected!==navigation||!mounted())return
    if(action.kind==='panel')dock.open(action.packageId,action.panelId)
    else if(action.kind==='settings'&&dock.settings().some(page=>page.panelId===action.panelId)){
      platform.closeOverlays()
      if(surface==='settings')showSettings(action.panelId)
      else move('settings',{page:action.panelId})
    }else if(action.kind==='notice')platform.record(action.text)
  }catch{if(expected===navigation&&mounted())platform.record('该插件已停用或卸载，暂时无法执行此操作。')}
}

let hostUpdateBusy=false
function disposeSettingsPlugins(){
  for(const ctrl of closeSettingsPlugins){
    try{ctrl?.dispose?.()}catch{}
  }
  closeSettingsPlugins=[]
}

function ensureSettingsSlot(){
  let slot=liveSlots.get('settings')
  if(slot)return slot
  const container=el('section',undefined,'warm-surface-slot is-settings-slot')
  slot={
    id:'settings',
    container,
    warmTimer:0,
    isBusy:()=>Boolean(hostUpdateBusy||closeSettingsMarket?.isBusy?.()||closeSettingsPlugins.some(c=>c?.isBusy?.())),
    release(){
      if(slot.warmTimer){clearTimeout(slot.warmTimer);slot.warmTimer=0}
      closeSettingsMarket?.()
      closeSettingsMarket=undefined
      disposeSettingsPlugins()
      container.remove()
      liveSlots.delete('settings')
      syncRailRunningIndicators()
    },
  }
  liveSlots.set('settings',slot)
  area.append(container)
  return slot
}

function mountMarketSlot(generation,initialRoute){
  const existing=liveSlots.get('market')
  if(existing){
    existing.container.hidden=false
    area.scrollTop=0
    marketController?.syncAppearance?.()
    if(initialRoute)marketController?.navigateRoute?.(initialRoute)
    return
  }

  const container=el('section',undefined,'warm-surface-slot is-market-slot')
  const loading=el('div',undefined,'content')
  loading.append(message('正在核验并加载独立插件市场…'))
  container.append(loading)
  let opening=true
  const slot={
    id:'market',
    container,
    warmTimer:0,
    isBusy:()=>Boolean(marketController?.isBusy?.()),
    release(){
      if(slot.warmTimer){clearTimeout(slot.warmTimer);slot.warmTimer=0}
      opening=false
      const finalSnap=marketController?.getSnapshot?.()
      if(finalSnap)viewSnapshots.set('market',finalSnap)
      marketController?.dispose()
      marketController=undefined
      container.remove()
      liveSlots.delete('market')
      syncRailRunningIndicators()
    },
  }
  liveSlots.set('market',slot)
  area.append(container)
  area.scrollTop=0

  const savedState=initialRoute?null:(viewSnapshots.get('market')??null)
  void (async()=>{
    try{
      const [{createMarketFrame},ui]=await Promise.all([import('./market-panel.mjs'),bridge.marketUi()])
      if(!opening||liveSlots.get('market')!==slot){
        if(ui)void bridge.closeMarketView(ui.token).catch(()=>{})
        return
      }
      opening=false
      if(!ui){
        slot.release()
        if(surface==='market'&&navigation===generation){
          surface='settings'
          syncHomeSpatialChrome()
          showSettings('about')
        }
        return
      }
      marketController=createMarketFrame({
        ui,
        bridge,
        initialRoute,
        initialState:savedState,
        appearance:appearanceApi,
        openInstalledPlugin,
        record:platform.record,
        leave:()=>move(),
        onStateChange:({snapshot})=>{
          if(snapshot)viewSnapshots.set('market',snapshot)
          syncRailRunningIndicators()
        },
      })
      container.replaceChildren(marketController.frame)
      syncRailRunningIndicators()
    }catch{
      opening=false
      if(liveSlots.get('market')===slot){
        loading.replaceChildren(
          message('暂时无法加载独立插件市场组件。',true),
          button('前往关于页检查市场安装',()=>{slot.release();move('settings',{page:'about'})},'打开关于和更新检查插件市场'),
        )
      }
    }
  })()
}

function move(view,routeArg=false){
  const prevView=surface
  const generation=++navigation
  const wasAwayFromHome=Boolean(prevView&&composerTimer)
  surface=view
  if(view&&!prevView)dock.setVisible(false)
  parkSlotsForTransition(prevView,view)

  if(view==='market'){
    const initialRoute=routeArg===true?{kind:'plugin',tab:'community',drawer:true}:(routeArg||null)
    mountMarketSlot(generation,initialRoute)
  }else if(view==='settings'){
    const existing=liveSlots.get('settings')
    // A directed open must not mount (or briefly expose) the previous page.
    if(routeArg?.page){
      showSettings(routeArg.page)
    }else if(existing&&existing.container.childElementCount>0){
      existing.container.hidden=false
      const savedScroll=viewSnapshots.get('settings')?.scrollTop??0
      area.scrollTop=savedScroll
    }else{
      const saved=viewSnapshots.get('settings')
      showSettings(saved?.page??activeSettings,{restoreScrollTop:saved?.scrollTop??0})
    }
  }else if(view){
    area.scrollTop=0
    platform.render(view)
  }else{
    area.scrollTop=0
    if(routeArg?.forceHome)dock.selectHome({fromOverlay:Boolean(prevView)})
    dock.setVisible(true)
  }
  // After the destination is known, keep only the most recently hidden idle page.
  if(wasAwayFromHome&&prevView!==view&&composerTimer&&composerRuntimeController&&!composerRuntimeController.isBusy()){
    clearTimeout(composerTimer)
    composerTimer=null
    mountLandingComposer(null)
  }
  syncHomeSpatialChrome()
  syncRailRunningIndicators()
}

window.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&surface&&!event.isComposing){
    event.preventDefault()
    move()
  }
})

function aboutVersionRow(label,version){
  const row=el('div',undefined,'about-version')
  const line=el('div',undefined,'about-version-line')
  const facts=el('dl')
  const versionCell=el('dd',version)
  facts.append(el('dt',label),versionCell)
  line.append(facts)
  row.append(line)
  return {row,line,versionCell}
}

function mountSinglePluginSettingsSection(selected,sectionEl,mergedCount){
  if(selected.delivery==='author-runtime-v1'){
    const pending=message(shellText('plugin.loading'))
    sectionEl.append(pending)
    let activeMount=true
    const placeholder={sectionEl,dispose(){activeMount=false},isBusy:()=>false}
    closeSettingsPlugins.push(placeholder)
    void Promise.all([
      import('./plugin-frame.mjs'),
      bridge.openPluginView?.(selected.rawPackageId,selected.contributionId),
    ]).then(([{createPluginFrame,syncAllPluginFramesAppearance},ui])=>{
      syncPluginFramesAppearance=syncAllPluginFramesAppearance
      if(!activeMount||!sectionEl.isConnected){
        if(ui)void bridge.closePluginView?.(ui.token)?.catch(()=>{})
        return
      }
      if(!ui){
        pending.textContent=shellText('plugin.revoked')
        return
      }
      const runtimeCtrl=createPluginFrame({
        ui,
        bridge,
        appearance:appearanceApi,
        record:platform.record,
        onStateChange:()=>syncRailRunningIndicators(),
        layoutBridge:{
          get:()=>dock.getPresetSnapshot(),
          apply:preset=>dock.applyPresetSnapshot(preset),
        },
        placementBridge:{
          list:()=>dock.getPlacementCatalog(),
          update:(packageKey,patch)=>dock.updatePlacement(packageKey,patch),
          reset:()=>dock.resetPlacements(),
          popOut:(packageKey,targetArea)=>dock.popOutToDock(packageKey,targetArea),
        },
        frameClass:'is-settings-frame',
        hostSurface:'settings',
        mergedPeers:mergedCount,
      })
      const idx=closeSettingsPlugins.indexOf(placeholder)
      runtimeCtrl.sectionEl=sectionEl
      if(idx>=0)closeSettingsPlugins[idx]=runtimeCtrl
      else closeSettingsPlugins.push(runtimeCtrl)
      pending.replaceWith(runtimeCtrl.frame)
    }).catch(()=>{
      if(activeMount&&sectionEl.isConnected)pending.textContent=shellText('plugin.loadFailed')
    })
    return
  }

  sectionEl.append(el('h2',selected.title),el('p',selected.body))
  for(const action of selected.actions??[]){
    const control=button(action.title,()=>runPluginAction({...selected.lease,id:action.id},()=>control.isConnected))
    sectionEl.append(control)
  }
  if(selected.form){
    const pending=message('正在读取插件设置…')
    sectionEl.append(pending)
    void import('./author-settings.mjs').then(({mountAuthorSettings})=>{
      if(!sectionEl.isConnected)return
      pending.remove()
      mountAuthorSettings(selected,sectionEl,{bridge,el,button,message})
    }).catch(()=>{if(sectionEl.isConnected)pending.textContent='暂时无法打开插件设置。'})
  }
}

const settingsFilters=new Map()
function mountSettingsSections(grp,content,focusPanelId){
  const isMulti=grp.items.length>1
  const saved=settingsFilters.get(grp.id)
  let activeFilter=focusPanelId||(saved==='all'||grp.items.some(v=>v.panelId===saved)?saved:grp.items[0].panelId)
  const mounted=new Set()
  const load=item=>{
    if(mounted.has(item.panelId))return
    mounted.add(item.panelId)
    mountSinglePluginSettingsSection(item,sectionNodes.get(item.panelId),grp.items.length)
  }
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting||!target.isConnected||target.hidden||surface!=='settings')continue
      const item=grp.items.find(v=>v.panelId===target.dataset.settingsPanelId)
      if(item){observer.unobserve(target);load(item)}
    }
  })
  const timers=new Map()
  function park(panelId,sec){
    clearTimeout(timers.get(sec))
    if(!sec.hidden||!mounted.has(panelId))return
    timers.set(sec,setTimeout(()=>{
      if(!sec.hidden||!sec.isConnected)return
      const idx=closeSettingsPlugins.findIndex(ctrl=>ctrl.sectionEl===sec)
      if(idx<0)return
      if(closeSettingsPlugins[idx].isBusy())return park(panelId,sec)
      closeSettingsPlugins.splice(idx,1)[0].dispose()
      sec.replaceChildren()
      mounted.delete(panelId)
      timers.delete(sec)
    },WARM_KEEPALIVE_MS))
  }
  closeSettingsPlugins.push({dispose(){
    observer.disconnect()
    for(const timer of timers.values())clearTimeout(timer)
  }})
  const sectionNodes=new Map()

  const title=grp.core?shellText('settings.navPluginsGroup'):grp.label
  if(!grp.core){
    const head=el('div',undefined,'settings-head is-bordered')
    const headCopy=el('div',undefined,'settings-head-copy')
    headCopy.append(
      el('div',shellText('settings.eyebrowPlugins'),'settings-eyebrow'),
      el('h2',title),
      el('p',shellText(isMulti?'settings.mergedDesc':'settings.mergedAttachedDesc',{count:grp.items.length}),'settings-sub'),
    )
    head.append(headCopy)
    content.append(head)
  }else if(!isMulti){
    content.append(el('h2',title,'settings-merged-title'))
  }

  if(isMulti){
    if(grp.core){
      const bar=el('div',undefined,'settings-merged-bar')
      const copy=el('div',undefined,'settings-merged-copy')
      copy.append(
        el('h2',title,'settings-merged-title'),
        el('p',shellText('settings.mergedAttachedDesc',{count:grp.items.length}),'settings-merged-desc'),
      )
      bar.append(copy)
      content.append(bar)
    }
    const pills=el('div',undefined,'settings-merged-subtabs')
    const syncFilterPills=()=>{
      for(const btn of pills.querySelectorAll('.settings-merged-pill')){
        const act=btn.dataset.filterId===activeFilter
        btn.classList.toggle('is-active',act)
        btn.setAttribute('aria-pressed',String(act))
      }
      settingsFilters.set(grp.id,activeFilter)
      for(const [panelId,sec] of sectionNodes){
        sec.hidden=activeFilter!=='all'&&activeFilter!==panelId
        sec.classList.toggle('is-multi',activeFilter==='all')
        park(panelId,sec)
        if(!sec.hidden)observer.observe(sec)
      }
    }

    for(const item of grp.items){
      const itemTitle=item.title||item.packageTitle||item.rawPackageId
      const pBtn=button(
        itemTitle,
        ()=>{activeFilter=item.panelId;syncFilterPills()},
        shellText('settings.mergedFocusTip',{title:itemTitle}),
      )
      pBtn.className='settings-merged-pill'
      pBtn.dataset.filterId=item.panelId
      pills.append(pBtn)
    }
    const allBtn=button(
      shellText('settings.mergedAll',{count:grp.items.length}),
      ()=>{activeFilter='all';syncFilterPills()},
      shellText('settings.mergedAllTip'),
    )
    allBtn.className='settings-merged-pill'
    allBtn.dataset.filterId='all'
    pills.append(allBtn)
    content.append(pills)
    queueMicrotask(syncFilterPills)
  }

  const stack=el('div',undefined,'settings-merged-stack')
  for(const item of grp.items){
    const sec=el('section',undefined,`settings-merged-section${isMulti&&activeFilter==='all'?' is-multi':''}`)
    sec.dataset.settingsPanelId=item.panelId
    sec.dataset.settingsPackageId=item.rawPackageId||item.packageId
    sectionNodes.set(item.panelId,sec)
    sec.hidden=activeFilter!=='all'&&activeFilter!==item.panelId
    if(!sec.hidden){
      if(!grp.core&&activeFilter===item.panelId)load(item)
      else observer.observe(sec)
    }
    stack.append(sec)
  }
  content.append(stack)

  if(focusPanelId&&sectionNodes.has(focusPanelId)){
    setTimeout(()=>{
      const targetSec=sectionNodes.get(focusPanelId)
      if(targetSec?.isConnected)targetSec.scrollIntoView({block:'start',behavior:'smooth'})
    },160)
  }
}

function showSettings(page,opts={}){
  closeSettingsMarket?.()
  closeSettingsMarket=undefined
  disposeSettingsPlugins()
  const slot=ensureSettingsSlot()
  slot.container.hidden=surface!=='settings'
  const frame=el('div',undefined,'settings-layout')
  frame.dataset.left=settingsMode
  const nav=el('nav',undefined,'setting-nav')
  const pluginPages=dock.settings().filter(Boolean)
  const corePages=[...coreSettingsPages,['about',shellText('settings.navCoreAbout')]]
  const coreIds=corePages.map(([id])=>id)
  const groups=groupSettingsContributions(pluginPages,shellText)
  const pluginGroups=groups.filter(group=>!group.core)
  const route=resolveSettingsRoute(page,coreIds,groups)
  page=route.pageId
  activeSettings=page
  const scrollTarget=Number.isFinite(opts.restoreScrollTop)?opts.restoreScrollTop:0
  viewSnapshots.set('settings',{page:activeSettings,scrollTop:scrollTarget})

  nav.setAttribute('aria-label',shellText('settings.ariaNav'))
  const navTop=el('div',undefined,'setting-nav-top')
  navTop.append(el('div',shellText('settings.navHeading'),'setting-nav-heading'))
  const searchBox=el('label',undefined,'setting-nav-search')
  searchBox.title=shellText('settings.navSearchTip')
  const searchIcon=navSvg(['M10.5 16a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z','m15 15 4 4'])
  const searchInput=el('input')
  searchInput.type='text'
  searchInput.value=settingsSearchQuery
  searchInput.placeholder=shellText('settings.navSearchPlaceholder')
  searchInput.title=shellText('settings.navSearchTip')
  searchInput.setAttribute('aria-label',shellText('settings.navSearchTip'))
  searchBox.append(searchIcon,searchInput)
  navTop.append(searchBox)
  nav.append(navTop)

  const navEntries=[]
  const sysLabel=el('div',shellText('settings.navSystemGroup'),'setting-nav-group-label')
  nav.append(sysLabel)
  for(const [id,label] of corePages){
    const item=button('',()=>showSettings(id),label)
    item.setAttribute('aria-label',label)
    const iconWrap=el('span',undefined,'setting-nav-icon')
    iconWrap.append(navSvg(NAV_ICONS[id]||NAV_ICONS.general))
    item.append(iconWrap,el('span',label,'setting-nav-label'))
    if(page===id)item.setAttribute('aria-current','page')
    navEntries.push({node:item,group:'sys',id,hay:`${label} ${id}`.toLowerCase()})
    nav.append(item)
  }

  let plugLabel=null
  if(pluginGroups.length>0){
    plugLabel=el('div',shellText('settings.navPluginsGroup'),'setting-nav-group-label is-sub-group')
    nav.append(plugLabel)
    for(const grp of pluginGroups){
      const itemNames=grp.items.map(v=>v.title||v.packageTitle||v.rawPackageId).join('、')
      const tip=grp.items.length>1
        ?shellText('settings.navMergedTip',{label:grp.label,count:grp.items.length,items:itemNames})
        :shellText('settings.navSingleTip',{label:grp.label,item:itemNames})
      const item=button('',()=>showSettings(grp.id),tip)
      item.setAttribute('aria-label',grp.label)
      const iconWrap=el('span',undefined,'setting-nav-icon')
      iconWrap.append(navSvg(NAV_ICONS[grp.icon]||NAV_ICONS.plug))
      item.append(iconWrap,el('span',grp.label,'setting-nav-label'))
      if(grp.items.length>1){
        item.append(el('span',String(grp.items.length),'setting-nav-count'))
      }
      if(page===grp.id)item.setAttribute('aria-current','page')
      navEntries.push({node:item,group:'plug',id:grp.id,hay:`${grp.label} ${itemNames}`.toLowerCase()})
      nav.append(item)
    }
  }

  const navEmpty=el('div',shellText('settings.navSearchEmpty'),'setting-nav-empty')
  navEmpty.hidden=true
  nav.append(navEmpty)

  let placementCtrl=null
  const applyNavFilter=()=>{
    const q=settingsSearchQuery.trim().toLowerCase()
    let sysVis=0,plugVis=0
    for(const entry of navEntries){
      const vis=!q||entry.id===page||entry.hay.includes(q)
      entry.node.hidden=!vis
      if(vis){
        if(entry.group==='sys')sysVis+=1
        else plugVis+=1
      }
    }
    sysLabel.hidden=sysVis===0
    if(plugLabel)plugLabel.hidden=plugVis===0
    navEmpty.hidden=(sysVis+plugVis)>0
    placementCtrl?.refresh?.()
  }
  searchInput.addEventListener('input',()=>{
    settingsSearchQuery=searchInput.value
    applyNavFilter()
  })
  if(settingsSearchQuery)applyNavFilter()

  const content=el('div',undefined,'content settings-pane')
  frame.append(nav,content)

  if(page==='about'){
    mountAboutSettings(content)
  }else if(page==='placements'){
    let alive=true
    const placeholder={dispose(){alive=false},isBusy:()=>false}
    closeSettingsPlugins.push(placeholder)
    void import('./placement-settings.mjs').then(({mountPlacementSettings})=>{
      if(!alive||!content.isConnected)return
      placementCtrl=mountPlacementSettings(content,{
        el,
        button,
        message,
        getCatalog:()=>dock.getPlacementCatalog(),
        updatePlacement:(packageKey,patch)=>dock.updatePlacement(packageKey,patch),
        resetPlacements:()=>dock.resetPlacements(),
        getSearchQuery:()=>settingsSearchQuery,
      })
      const idx=closeSettingsPlugins.indexOf(placeholder)
      if(idx>=0)closeSettingsPlugins[idx]=placementCtrl
      else closeSettingsPlugins.push(placementCtrl)
      if(route.group)mountSettingsSections(route.group,placementCtrl?.attachedSlot||content,route.focusPanelId)
    })
  }else{
    mountCoreSettings(page,content,{
      bridge,
      el,
      button,
      message,
      openPage:targetPage=>showSettings(targetPage),
    })
  }
  if(page!=='placements'&&route.group)mountSettingsSections(route.group,content,route.focusPanelId)
  slot.container.replaceChildren(frame)
  area.scrollTop=scrollTarget
  if(!scrollTarget&&!opts.keepSearchFocus)nav.querySelector('[aria-current]')?.focus()
}

function mountAboutSettings(content){
  const head=el('div',undefined,'settings-head is-bordered')
  const headText=el('div',undefined,'settings-head-copy')
  headText.append(
    el('div',shellText('settings.eyebrowSystem'),'settings-eyebrow'),
    el('h2',shellText('about.title')),
    el('p',shellText('about.subtitle'),'settings-sub'),
  )
  head.append(headText)
  content.append(head,message(shellText('about.loading')))

  void bridge.about().then(snapshot=>{
    if(!content.isConnected)return
    const hero=el('section',undefined,'about-brand-hero')
    const heroLeft=el('div',undefined,'about-brand-left')
    const logo=el('img',undefined,'about-brand-logo')
    logo.src='../assets/desktop-mark.png'
    logo.alt='十七°OS'
    const heroInfo=el('div')
    const titleLine=el('h3',undefined,'about-brand-title')
    titleLine.append(el('span','十七°OS'),el('span','v'+snapshot.version,'about-ver-pill'))
    const chips=el('div',undefined,'about-meta-chips')
    for(const text of [
      `平台 ${snapshot.platform} · ${snapshot.arch}`,
      snapshot.packaged?'正式版':'开发预览版',
      `插件规范 ${snapshot.contract}`,
    ])chips.append(el('span',text,'about-meta-chip'))
    heroInfo.append(titleLine,chips)
    heroLeft.append(logo,heroInfo)
    hero.append(heroLeft)

    const host=aboutVersionRow(shellText('about.hostRow'),snapshot.version)
    const market=aboutVersionRow(shellText('about.marketRow'),snapshot.marketVersion??shellText('about.uninstalled'))
    const hostProgress=createDownloadProgressWidget(el)
    const updateMessage=message('')
    let actionGroup
    const check=button(shellText('about.checkBtn'),async()=>{
      check.disabled=true
      actionGroup?.remove()
      actionGroup=undefined
      hostProgress.reset()
      updateMessage.textContent=shellText('about.checking')
      try{
        const result=await bridge.checkHostUpdate()
        updateMessage.textContent=result.status==='available'?shellText('about.available',{version:result.version})
          :result.status==='current'?shellText('about.current')
          :result.status==='invalid-configuration'?shellText('about.invalidConfig'):shellText('about.unconfigured')
        if(content.isConnected&&result.status==='available'){
          actionGroup=el('div',undefined,'about-version-actions')
          if(snapshot.packaged&&bridge.installHostUpdate){
            const installBtn=button(shellText('about.installBtn'),async()=>{
              if(hostUpdateBusy)return
              hostUpdateBusy=true
              syncRailRunningIndicators()
              installBtn.disabled=true
              check.disabled=true
              updateMessage.textContent=shellText('about.downloading',{version:result.version})
              hostProgress.update({phase:'starting',downloadedBytes:0,totalBytes:0,percent:0},`v${result.version}`)
              const unsubHostProg=bridge.onDownloadProgress?.(ev=>{
                if(ev?.scope==='host-update'&&content.isConnected){
                  hostProgress.update(ev,`v${ev.version||result.version}`)
                }
              })??null
              try{
                const res=await bridge.installHostUpdate()
                if(!content.isConnected)return
                hostProgress.reset()
                if(res?.status==='launching'){
                  updateMessage.textContent=shellText('about.launching',{version:result.version})
                }else if(res?.status==='mounted'){
                  updateMessage.textContent=shellText('about.mounted',{version:result.version,fileName:res.fileName})
                }else{
                  updateMessage.textContent=shellText('about.current')
                }
              }catch(err){
                if(content.isConnected){
                  hostProgress.reset()
                  updateMessage.textContent=formatShellIpcError(err,'about.downloadFailed')
                  installBtn.disabled=false
                  check.disabled=false
                }
              }finally{
                unsubHostProg?.()
                hostUpdateBusy=false
                syncRailRunningIndicators()
              }
            },shellText('about.installTip'))
            installBtn.className='btn-accent-solid'
            actionGroup.append(installBtn)
          }
          const downloadLink=button(shellText('about.copyBtn'),async()=>{
            try{
              await bridge.copyText(result.url)
              updateMessage.textContent=shellText('about.copied',{version:result.version})
            }catch{updateMessage.textContent=shellText('about.copyFailed')}
          },shellText('about.copyTip'))
          actionGroup.append(downloadLink)
          host.line.append(actionGroup)
        }
      }catch(err){updateMessage.textContent=formatShellIpcError(err,'about.checkFailed')}
      finally{if(!hostUpdateBusy)check.disabled=false}
    },shellText('about.checkTip'))
    host.line.append(check)
    host.row.append(hostProgress.node,updateMessage)
    closeSettingsMarket=mountMarketUpdate(market,{
      bridge,
      el,
      button,
      message,
      record:platform.record,
      snapshot,
      openMarket:()=>move('market'),
    })
    const card=el('section',undefined,'section')
    card.append(host.row,market.row)
    content.replaceChildren(head,hero,card)
  }).catch(()=>{if(content.isConnected)content.replaceChildren(head,message(shellText('about.loadFailed'),true))})
}

bridge?.onShellCommand?.(async(command,params={})=>{
  if(command==='window-close'){
    const {closePluginFrames}=await import('./close-lifecycle.mjs')
    return closePluginFrames(params)
  }
  switch(command){
    case 'skin-state':
      return {
        activePackageId:activeSkinPackageId(),
        activeRef:activeSkinRef(),
        colorMode:shellSettingsValues()['ui.colorMode'],
        highContrast:Boolean(shellSettingsValues()['ui.highContrast']),
        skins:verifiedSkinsSnapshot(),
      }
    case 'skin-select':{
      const target=typeof params?.target==='string'&&params.target.trim()?params.target.trim():'default'
      const ref=await selectActiveSkin(target,bridge)
      return {ok:true,activeRef:ref,activePackageId:activeSkinPackageId()}
    }
    case 'skin-color-mode':{
      const mode=params?.mode
      const ok=setSkinColorMode(mode)
      if(!ok)throw Error('unsupported skin color mode')
      return {ok:true,colorMode:shellSettingsValues()['ui.colorMode']}
    }
    case 'dock-get':
      return dock.getPresetSnapshot()
    case 'dock-apply':
      return dock.applyPresetSnapshot(params?.preset??params)
    case 'placements-get':
      return {
        placements:dock.getPlacementCatalog(),
        idleRelease:shellSettingsValues()['ui.pluginIdleRelease'],
      }
    case 'placements-apply':{
      if(typeof params?.idleRelease==='string'&&params.idleRelease.trim()){
        updateShellPreferences({'ui.pluginIdleRelease':params.idleRelease.trim()})
      }
      const placements=dock.applyPluginPlacementsSnapshot(params)
      return {
        ok:true,
        placements,
        idleRelease:shellSettingsValues()['ui.pluginIdleRelease'],
      }
    }
    case 'open-plugin':{
      const scope=params?.scope==='community'?'community':'official'
      const packageId=String(params?.packageId||'').trim()
      if(!packageId)throw Error('missing packageId')
      const opened=await openInstalledPlugin({
        scope,
        packageId,
        publisher:params?.publisher,
        signingKey:params?.signingKey,
      })
      return {ok:opened,packageId}
    }
    case 'open-settings':{
      const targetPage=typeof params?.page==='string'&&params.page.trim()?params.page.trim():'general'
      move('settings',{page:targetPage})
      return {ok:true,page:activeSettings}
    }
    case 'open-home':
      move(undefined)
      return {ok:true}
    case 'prefs-get':
      return shellSettingsValues()
    case 'prefs-update':
      return updateShellPreferences(params?.patch??params)
    default:
      throw Error('unsupported shell command')
  }
})
