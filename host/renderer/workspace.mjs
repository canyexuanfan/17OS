import {platformNavigation} from './platform-navigation.mjs'
import {createWorkspaceDock} from './workspace-dock-view.mjs'
import {
  activeSkinPackageId,
  activeSkinRef,
  coreSettingsPages,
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
let syncPluginFramesAppearance=null

// Route B: Lightweight dehydrated snapshots (< 2 KB) + single-slot 20s warm cache
const viewSnapshots=new Map()
const liveSlots=new Map()

const NAV_ICONS={
  general:['M4 6h16M4 12h16M4 18h10'],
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
function buildViewHeader(title){
  const bar=el('div',undefined,'view-header')
  const left=el('div',undefined,'view-header-title-wrap')
  left.append(el('h1',title))
  const backBtn=button('返回工作台',()=>move(),'返回工作台 · Esc')
  backBtn.className='view-back-btn'
  bar.append(left,backBtn)
  return bar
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
  slot.warmTimer=setTimeout(()=>{
    slot.warmTimer=0
    if(surface===slot.id)return
    if(slot.isBusy()){
      syncRailRunningIndicators()
      scheduleWarmRelease(slot)
      return
    }
    slot.release()
  },WARM_KEEPALIVE_MS)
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

function show(title,content){
  const wrap=el('section',undefined,'warm-surface-slot')
  wrap.append(buildViewHeader(title),content)
  for(const child of [...area.children]){
    if(!child.classList.contains('warm-surface-slot')||!child.hidden){
      if(!liveSlots.values().some?.(s=>s.container===child)&&![...liveSlots.values()].some(s=>s.container===child)){
        child.remove()
      }
    }
  }
  area.append(wrap)
}

let marketController
const platform=platformNavigation({
  move,
  show,
  showSettings,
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
  if(homeSlotToggles)homeSlotToggles.hidden=!inWorkspace
  if(btnToggleLeft){
    const showLeft=onHome&&!homeDockState.hasMaximizedPane&&Boolean(homeLeftSidebarState.available)
    btnToggleLeft.hidden=!showLeft
    const leftOpen=Boolean(showLeft&&homeLeftSidebarState.open)
    btnToggleLeft.setAttribute('aria-pressed',String(leftOpen))
    const leftTip=shellText(leftOpen?'slot.leftCollapseTip':'slot.leftExpandTip')
    btnToggleLeft.title=leftTip
    btnToggleLeft.setAttribute('aria-label',leftTip)
  }
  if(btnToggleBottom){
    const bottomOpen=Boolean(inWorkspace&&homeDockState.bottomOpen)
    btnToggleBottom.setAttribute('aria-pressed',String(bottomOpen))
    const bottomTip=shellText(bottomOpen?'slot.bottomCollapseTip':'slot.bottomExpandTip')
    btnToggleBottom.title=bottomTip
    btnToggleBottom.setAttribute('aria-label',bottomTip)
  }
  if(btnToggleRight){
    const rightOpen=Boolean(inWorkspace&&homeDockState.rightOpen)
    btnToggleRight.setAttribute('aria-pressed',String(rightOpen))
    const rightTip=shellText(rightOpen?'slot.rightCollapseTip':'slot.rightExpandTip')
    btnToggleRight.title=rightTip
    btnToggleRight.setAttribute('aria-label',rightTip)
  }
  if(!ambientZero)return
  if(surface){
    centerBox?.classList.remove('has-home-dock-panes')
    ambientZero.hidden=false
    ambientZero.style.removeProperty('left')
    ambientZero.style.removeProperty('top')
    ambientZero.style.removeProperty('width')
    ambientZero.style.removeProperty('height')
    return
  }
  if(!homeDockState.onHomeTab||!homeDockState.conversationRect){
    centerBox?.classList.remove('has-home-dock-panes')
    ambientZero.hidden=true
    return
  }
  ambientZero.hidden=false
  if(homeDockState.hasDockPanes){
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
  openAboutSettings:()=>{move('settings');showSettings('about')},
  toggleMarket:()=>move(surface==='market'?undefined:'market'),
  isMarketActive:()=>surface==='market',
  onMarketChanged:active=>{
    platform.setMarketActive(Boolean(active))
    syncRailRunningIndicators()
  },
  onSettingsChanged:()=>{
    if(surface==='settings')showSettings(activeSettings)
    else if(liveSlots.has('settings')&&!liveSlots.get('settings').isBusy())liveSlots.get('settings').release()
  },
  onActionsChanged:actions=>platform.setPluginActions(actions),
  onComposerChanged:mountLandingComposer,
  onHomeGeometryChange:state=>{
    homeDockState=state
    syncHomeSpatialChrome()
  },
  runAction:runPluginAction,
  getAppearance:()=>appearanceApi,
  recordNotice:platform.record,
  onToggleRail:()=>document.querySelector('#rail-toggle')?.click(),
  el,
  button,
})

btnToggleLeft?.addEventListener('click',()=>{
  composerRuntimeController?.toggleHomeSidebar?.()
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
    move('settings')
    showSettings(target.panelId)
    return true
  }
  if(target.kind==='composer'){
    move(undefined)
    landingComposer.querySelector('textarea')?.focus()
    return true
  }
  return false
}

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
  marketController?.syncAppearance?.()
  syncPluginFramesAppearance?.()
})
refreshSavedAppearance(bridge)
bridge?.onDockChanged?.(()=>{
  refreshSavedAppearance(bridge)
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
  if(surface!=='market')return
  navigation++
  const content=el('div',undefined,'content')
  content.append(message('市场版本已更新。重新进入后即可使用。'),
    button('重新进入市场',()=>move('market'),'打开已安装的新版本'))
  show('插件市场',content)
})

function disposeComposerRuntime(){
  composerOpening++
  composerRuntimeController?.dispose()
  composerRuntimeController=null
  homeLeftSidebarState={available:false,open:false}
  ambientZero?.classList.remove('is-runtime-expanded')
  syncHomeSpatialChrome()
}

function mountLandingComposer(view){
  const identity=view?view.panelId+':'+view.lease.activation+':'+(view.delivery||''):undefined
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
      if(surface!=='settings')move('settings')
      showSettings(action.panelId)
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
  container.append(buildViewHeader('插件市场'),loading)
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
          platform.select('settings')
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
      container.replaceChildren(buildViewHeader('插件市场'),marketController.frame)
      syncRailRunningIndicators()
    }catch{
      opening=false
      if(liveSlots.get('market')===slot){
        loading.replaceChildren(
          message('暂时无法加载独立插件市场组件。',true),
          button('前往关于页检查市场安装',()=>{slot.release();move('settings');showSettings('about')},'打开关于和更新检查插件市场'),
        )
      }
    }
  })()
}

function move(view,routeArg=false){
  const prevView=surface
  const generation=++navigation
  surface=view
  if(view)dock.setVisible(false)
  parkSlotsForTransition(prevView,view)
  platform.select(view,Boolean(homeDockState.onHomeTab))

  if(view==='market'){
    const initialRoute=routeArg===true?{kind:'plugin',tab:'community',drawer:true}:(routeArg||null)
    mountMarketSlot(generation,initialRoute)
  }else if(view==='settings'){
    const existing=liveSlots.get('settings')
    if(existing&&existing.container.childElementCount>0){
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
    dock.setVisible(true)
    if(routeArg&&typeof routeArg==='object'&&routeArg.forceHome){
      dock.selectHome()
    }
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
    const placeholder={dispose(){activeMount=false},isBusy:()=>false}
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
        frameClass:'is-settings-frame',
        hostSurface:'settings',
        mergedPeers:mergedCount,
      })
      const idx=closeSettingsPlugins.indexOf(placeholder)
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

function mountSettingsSections(grp,content,focusPanelId){
  const isMulti=grp.items.length>1
  let activeFilter='all'
  const sectionNodes=new Map()

  const title=grp.core?shellText('settings.navPluginsGroup'):grp.label
  if(grp.core&&!isMulti)content.append(el('h2',title,'settings-merged-title'))
  if(isMulti){
    const bar=el('div',undefined,'settings-merged-bar')
    const copy=el('div',undefined,'settings-merged-copy')
    copy.append(
      el('h2',title,'settings-merged-title'),
      el('p',shellText(grp.core?'settings.mergedAttachedDesc':'settings.mergedDesc',{count:grp.items.length}),'settings-merged-desc'),
    )
    const pills=el('div',undefined,'settings-merged-pills')
    const syncFilterPills=()=>{
      for(const btn of pills.querySelectorAll('.settings-merged-pill')){
        btn.classList.toggle('is-active',btn.dataset.filterId===activeFilter)
      }
      for(const [panelId,sec] of sectionNodes){
        sec.hidden=activeFilter!=='all'&&activeFilter!==panelId
      }
    }
    const allBtn=button(
      shellText('settings.mergedAll',{count:grp.items.length}),
      ()=>{activeFilter='all';syncFilterPills()},
      shellText('settings.mergedAllTip'),
    )
    allBtn.className='settings-merged-pill is-active'
    allBtn.dataset.filterId='all'
    pills.append(allBtn)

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
    bar.append(copy,pills)
    content.append(bar)
  }

  const stack=el('div',undefined,'settings-merged-stack')
  for(const item of grp.items){
    const sec=el('section',undefined,`settings-merged-section${isMulti?' is-multi':''}`)
    sec.dataset.settingsPanelId=item.panelId
    sec.dataset.settingsPackageId=item.rawPackageId||item.packageId
    sectionNodes.set(item.panelId,sec)
    mountSinglePluginSettingsSection(item,sec,grp.items.length)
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
  nav.append(el('div',shellText('settings.navSystemGroup'),'setting-nav-group-label'))
  for(const [id,label] of corePages){
    const item=button('',()=>showSettings(id),label)
    item.append(navSvg(NAV_ICONS[id]||NAV_ICONS.general),el('span',label,'setting-nav-label'))
    if(page===id)item.setAttribute('aria-current','page')
    nav.append(item)
  }

  if(pluginGroups.length>0){
    nav.append(el('div',shellText('settings.navPluginsGroup'),'setting-nav-group-label is-sub-group'))
    for(const grp of pluginGroups){
      const itemNames=grp.items.map(v=>v.title||v.packageTitle||v.rawPackageId).join('、')
      const tip=grp.items.length>1
        ?shellText('settings.navMergedTip',{label:grp.label,count:grp.items.length,items:itemNames})
        :shellText('settings.navSingleTip',{label:grp.label,item:itemNames})
      const item=button('',()=>showSettings(grp.id),tip)
      item.append(navSvg(NAV_ICONS[grp.icon]||NAV_ICONS.plug),el('span',grp.label,'setting-nav-label'))
      if(grp.items.length>1){
        item.append(el('span',String(grp.items.length),'setting-nav-count'))
      }
      if(page===grp.id)item.setAttribute('aria-current','page')
      nav.append(item)
    }
  }

  const content=el('div',undefined,'content settings-pane')
  frame.append(nav,content)

  if(page==='about')mountAboutSettings(content)
  else mountCoreSettings(page,content,{bridge,el,button,message})
  if(route.group)mountSettingsSections(route.group,content,route.focusPanelId)
  slot.container.replaceChildren(buildViewHeader('设置'),frame)
  area.scrollTop=scrollTarget
  if(!scrollTarget)nav.querySelector('[aria-current]')?.focus()
}

function mountAboutSettings(content){
  const head=el('div',undefined,'settings-head')
  const headText=el('div')
  headText.append(el('h2',shellText('about.title')),el('p',shellText('about.subtitle'),'settings-sub'))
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
      move('settings')
      showSettings(targetPage)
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
