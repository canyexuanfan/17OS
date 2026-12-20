import {
  tabPanels,
  closeWorkspacePanel,
  closeWorkspaceTab,
  computeHomeWorkbenchGeometry,
  conversationTab,
  findWorkspacePanelLocation,
  moveWorkspacePanel,
  moveWorkspacePanelToDropZone,
  openWorkspacePanel,
  openWorkspacePanelInTabArea,
  recoverWorkspaceDock,
  reorderWorkspaceTab,
  selectWorkspacePanel,
  selectWorkspaceTab,
  splitWorkspaceTabMain,
  updateWorkspaceTabMainSplitRatio,
} from './workspace-dock-model.mjs'
import {CentralPageRegistry,PageLifecycleController} from './central-pages.mjs'
import {
  resetAllPluginPlacements,
  resolveEffectivePlacement,
  subscribePluginPlacements,
  updatePluginPlacementOverride,
} from './plugin-placements.mjs'
import {shellText} from './ui-text.mjs'

const storageKey='s17.shell.dock.v1'
const uiStorageKey='s17.shell.dock.ui.v1'
const profileScope='user'
const dragType='application/x-shiqi-dock-panel'
const SVG_NS='http://www.w3.org/2000/svg'
const key=panel=>panel.packageId+':'+panel.panelId
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))

const DOCK_ICONS={
  plug:['M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4'],
  extension:['M10 3.5a2 2 0 1 1 4 0V5h3a2 2 0 0 1 2 2v3.2a1.8 1.8 0 1 0 0 3.6V17a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-3.2a1.8 1.8 0 1 1 0-3.6V7a2 2 0 0 1 2-2h3z'],
  plus:['M12 5v14','M5 12h14'],
  close:['M7 7l10 10','M17 7L7 17'],
  splitCols:['M4 5h16v14H4z','M12 5v14'],
  moveRight:['M4 5h16v14H4z','M14.5 5v14'],
  moveBottom:['M4 5h16v14H4z','M4 14h16'],
  moveTab:['M4 6h16v13H4z','M4 10h16','M10 6v4'],
  maximize:['M15 4h5v5','M20 4l-6 6','M9 20H4v-5','M4 20l6-6'],
  restore:['M4 9h5V4','M9 9L3 3','M20 15h-5v5','M15 15l6 6'],
}

function makePathsSvg(paths){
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

function dockSvg(name){
  return makePathsSvg(DOCK_ICONS[name]||DOCK_ICONS.extension)
}

function panelIconSvg(panelEntry,{rail=false}={}){
  const custom=rail?(panelEntry?.railIcon||panelEntry?.iconPaths):panelEntry?.iconPaths||panelEntry?.railIcon
  if(Array.isArray(custom)&&custom.length){
    return makePathsSvg(custom)
  }
  return dockSvg('extension')
}

function initialLayout(){
  try{
    const saved=localStorage.getItem(storageKey)
    if(saved&&saved.length<=65536)return recoverWorkspaceDock(JSON.parse(saved))
  }catch{}
  return recoverWorkspaceDock(null)
}

function sanitizeStashedList(list){
  if(!Array.isArray(list))return []
  const out=[]
  const seen=new Set()
  for(const item of list.slice(0,16)){
    if(!item||typeof item.packageId!=='string'||typeof item.panelId!=='string')continue
    const k=key(item)
    if(seen.has(k))continue
    seen.add(k)
    out.push({packageId:item.packageId,panelId:item.panelId})
  }
  return out
}

function sanitizeTabUiSlice(raw,fallback=null){
  const defRight=Number.isFinite(fallback?.rightRatio)?fallback.rightRatio:0.34
  const defBottom=Number.isFinite(fallback?.bottomRatio)?fallback.bottomRatio:0.32
  const defMax=typeof fallback?.maximizedGroupId==='string'?fallback.maximizedGroupId:''
  return {
    rightRatio:clamp(Number.isFinite(raw?.rightRatio)?raw.rightRatio:defRight,0.18,0.72),
    bottomRatio:clamp(Number.isFinite(raw?.bottomRatio)?raw.bottomRatio:defBottom,0.18,0.68),
    maximizedGroupId:typeof raw?.maximizedGroupId==='string'?raw.maximizedGroupId.slice(0,128):defMax,
  }
}

export function initialDockUi(storage=globalThis.localStorage){
  const defaultHomeUi=sanitizeTabUiSlice(null)
  const base={
    uiByTab:{
      [conversationTab]:{...defaultHomeUi},
    },
    emptyTabId:'',
    emptyRight:false,
    emptyBottom:false,
    emptyMainSplit:false,
    stashed:{
      right:{items:[],activeKey:''},
      bottom:{items:[],activeKey:''},
    },
    stashedByTab:{},
  }
  try{
    const raw=storage?.getItem?.(uiStorageKey)
    if(!raw||raw.length>16384)return base
    const parsed=JSON.parse(raw)
    if(!parsed||typeof parsed!=='object')return base
    const stashedByTab={}
    if(parsed.stashedByTab&&typeof parsed.stashedByTab==='object'){
      for(const [tabId,areas] of Object.entries(parsed.stashedByTab).slice(0,12)){
        if(!areas||typeof areas!=='object')continue
        stashedByTab[tabId]={
          right:{
            items:sanitizeStashedList(areas.right?.items),
            activeKey:typeof areas.right?.activeKey==='string'?areas.right.activeKey:'',
          },
          bottom:{
            items:sanitizeStashedList(areas.bottom?.items),
            activeKey:typeof areas.bottom?.activeKey==='string'?areas.bottom.activeKey:'',
          },
        }
      }
    }
    const legacyHome=sanitizeTabUiSlice(parsed)
    const uiByTab={
      [conversationTab]:sanitizeTabUiSlice(parsed.uiByTab?.[conversationTab],legacyHome),
    }
    if(parsed.uiByTab&&typeof parsed.uiByTab==='object'){
      for(const [tabId,slice] of Object.entries(parsed.uiByTab).slice(0,16)){
        if(!tabId||tabId===conversationTab||!slice||typeof slice!=='object')continue
        uiByTab[tabId]=sanitizeTabUiSlice(slice)
      }
    }
    return {
      uiByTab,
      emptyTabId:'',
      emptyRight:false,
      emptyBottom:false,
      emptyMainSplit:false,
      stashed:{
        right:{
          items:sanitizeStashedList(parsed.stashed?.right?.items),
          activeKey:typeof parsed.stashed?.right?.activeKey==='string'?parsed.stashed.right.activeKey:'',
        },
        bottom:{
          items:sanitizeStashedList(parsed.stashed?.bottom?.items),
          activeKey:typeof parsed.stashed?.bottom?.activeKey==='string'?parsed.stashed.bottom.activeKey:'',
        },
      },
      stashedByTab,
    }
  }catch{
    return base
  }
}

export function createWorkspaceDock({
  bridge,
  area,
  moveHome,
  openMarket,
  openAboutSettings=null,
  toggleMarket,
  isMarketActive,
  isSurfaceActive=()=>Boolean(isMarketActive?.()),
  onMarketChanged,
  onSettingsChanged,
  onActionsChanged,
  onComposerChanged,
  onPlacementsChanged=null,
  onHomeGeometryChange=null,
  runAction,
  getAppearance=null,
  getIdleReleaseMs=()=>20_000,
  recordNotice=null,
  onToggleRail=null,
  button,
  el,
}){
  const tabsSlot=document.querySelector('[data-slot=top]')
  const railSlot=document.querySelector('[data-slot=left]')
  const marketSlot=document.querySelector('#rail-market-slot')
  const frame=el('section',undefined,'workspace-dock')
  const homeTabBar=el('div',undefined,'dock-home-tabbar dock-panel-controls')
  homeTabBar.hidden=true
  const homeTabsStrip=el('div',undefined,'dock-pane-tabs')
  const homeActionsBar=el('div',undefined,'dock-pane-actions')
  const homeAddPopover=el('div',undefined,'dock-add-popover')
  homeAddPopover.hidden=true
  homeTabBar.append(homeTabsStrip,homeActionsBar,homeAddPopover)
  const panels=new Map()
  const emptyLaunchers=new Map()
  const splitterNodes=new Map()
  const registry=new CentralPageRegistry()
  let registered=new Set()
  let layout=initialLayout()
  let dockUi=initialDockUi()
  function tabUi(tabId=layout.active||conversationTab){
    const id=typeof tabId==='string'&&tabId?tabId:conversationTab
    if(!dockUi.uiByTab||typeof dockUi.uiByTab!=='object')dockUi.uiByTab={}
    let slice=dockUi.uiByTab[id]
    if(!slice){
      slice=sanitizeTabUiSlice(null)
      dockUi.uiByTab[id]=slice
    }
    return slice
  }
  Object.defineProperties(dockUi,{
    rightRatio:{
      enumerable:true,
      get(){return tabUi().rightRatio},
      set(v){tabUi().rightRatio=clamp(Number.isFinite(v)?v:0.34,0.18,0.72)},
    },
    bottomRatio:{
      enumerable:true,
      get(){return tabUi().bottomRatio},
      set(v){tabUi().bottomRatio=clamp(Number.isFinite(v)?v:0.32,0.18,0.68)},
    },
    maximizedGroupId:{
      enumerable:true,
      get(){return tabUi().maximizedGroupId},
      set(v){tabUi().maximizedGroupId=typeof v==='string'?v.slice(0,128):''},
    },
  })
  let signed=new Map()
  let settings=new Map()
  let subTabs=new Map()
  let composerView
  let hasMarket=false
  let visible=true
  let generation=0
  let openAddPopoverGroupId=''
  let activePointerDrag=null
  let suppressTabClickUntil=0
  let latestGeom=null,primaryInstance=null
  let lastHomeState={
    visible:true,
    onHomeTab:true,
    activePrimaryPackageId:null,
    isSoloSinglePane:false,
    rightOpen:false,
    bottomOpen:false,
    hasMaximizedPane:false,
    hasHomeTabBar:false,
    hasDockPanes:false,
    conversationRect:{x:0,y:0,width:100,height:100},
  }

  function mainGroupsOfTab(node,out=[]){
    if(!node)return out
    if(node.kind==='split'){
      mainGroupsOfTab(node.first,out)
      mainGroupsOfTab(node.second,out)
    }else if(node.kind==='group'){
      out.push(node)
    }
    return out
  }

  function renderHomeTabBar(geom){
    const isMaxHome=Boolean(geom.maximizedGroupId&&geom.maximizedTabs?.length>1)
    const homeGroup=geom.homeMainGroup
    const showHomeTabBar=Boolean(
      geom.onHomeTab&&geom.conversationRect&&
      (isMaxHome||(homeGroup?.panels?.length||0)>1),
    )
    if(!showHomeTabBar){
      homeTabBar.hidden=true
      homeAddPopover.hidden=true
      homeTabsStrip.replaceChildren()
      homeActionsBar.replaceChildren()
      homeAddPopover.replaceChildren()
      return false
    }
    if(!homeTabBar.isConnected)frame.append(homeTabBar)
    homeTabBar.hidden=false
    const r=geom.conversationRect
    homeTabBar.style.left=r.x+'%'
    homeTabBar.style.top=r.y+'%'
    homeTabBar.style.width=r.width+'%'

    const tabEntries=isMaxHome
      ?geom.maximizedTabs
      :(homeGroup?.panels||[]).map(p=>({
          groupId:homeGroup.id,
          area:'main',
          panel:p,
          isConversation:p.instance===conversationTab,
        }))

    homeTabsStrip.replaceChildren()
    for(const item of tabEntries){
      const isConv=Boolean(item.isConversation)
      const itemEntry=isConv?null:signed.get(key(item.panel))
      const itemTitle=isConv?shellText('dock.homeTab'):(itemEntry?.title??item.panel.panelId)
      const isActive=isConv
      const chip=el('div',undefined,'dock-pane-tab-chip'+(isActive?' is-active':''))
      const tabBtn=el('button',undefined,'dock-pane-tab-btn')
      tabBtn.type='button'
      tabBtn.title=itemTitle
      tabBtn.setAttribute('aria-label',itemTitle)
      if(isConv){
        tabBtn.append(dockSvg('plug'),el('span',itemTitle,'dock-pane-tab-label'))
      }else{
        tabBtn.append(panelIconSvg(itemEntry),el('span',itemTitle,'dock-pane-tab-label'))
      }
      tabBtn.addEventListener('click',()=>{
        openAddPopoverGroupId=''
        if(isActive)return
        if(isMaxHome){
          dockUi.maximizedGroupId=item.groupId
          persistDockUi()
        }
        const next=selectWorkspacePanel(layout,item.panel.instance)
        if(next)apply(next)
        else render()
      })
      chip.append(tabBtn)
      if(!isConv){
        const closeTabTip=shellText('dock.closeTabTip',{title:itemTitle})
        const closeTabBtn=el('button',undefined,'dock-pane-tab-close')
        closeTabBtn.type='button'
        closeTabBtn.title=closeTabTip
        closeTabBtn.setAttribute('aria-label',closeTabTip)
        closeTabBtn.append(dockSvg('close'))
        closeTabBtn.addEventListener('click',ev=>{
          ev.stopPropagation()
          openAddPopoverGroupId=''
          if(isMaxHome&&tabEntries.length<=2){
            dockUi.maximizedGroupId=''
            persistDockUi()
          }
          const next=closeWorkspacePanel(layout,item.panel.instance)
          if(next)apply(next)
        })
        chip.append(closeTabBtn)
      }
      homeTabsStrip.append(chip)
    }

    const homeGroupId=homeGroup?.id||'home-main'
    const addTabBtn=iconBtn(
      'plus',
      shellText('dock.addTabTip'),
      ev=>{
        ev.stopPropagation()
        openAddPopoverGroupId=openAddPopoverGroupId===homeGroupId?'':homeGroupId
        render()
        if(openAddPopoverGroupId===homeGroupId)homeAddPopover.querySelector('button')?.focus({preventScroll:true})
      },
      openAddPopoverGroupId===homeGroupId?'is-active':'',
    )
    addTabBtn.setAttribute('aria-expanded',String(openAddPopoverGroupId===homeGroupId))
    addTabBtn.dataset.addDockTab='1'
    homeTabsStrip.append(addTabBtn)

    const showPop=openAddPopoverGroupId===homeGroupId
    homeAddPopover.hidden=!showPop
    if(showPop){
      homeAddPopover.replaceChildren(el('div',shellText('dock.addPopoverTitle'),'dock-add-popover-head'))
      const inGroupKeys=new Set(tabEntries.filter(t=>!t.isConversation).map(t=>key(t.panel)))
      const candidates=workbenchPanelCandidates(layout.active).filter(c=>!inGroupKeys.has(key(c)))
      if(!candidates.length){
        homeAddPopover.append(el('p',shellText('dock.addPopoverEmpty'),'dock-add-empty'))
      }else{
        for(const cand of candidates){
          const opt=el('button',undefined,'dock-add-option')
          opt.type='button'
          opt.title=shellText('dock.emptyCardTip',{title:cand.title,version:cand.version})
          const optLeft=el('span',undefined,'dock-add-option-left')
          optLeft.append(panelIconSvg(cand),el('span',cand.title))
          opt.append(optLeft,el('span','v'+cand.version,'dock-add-option-ver'))
          opt.addEventListener('click',()=>{
            openAddPopoverGroupId=''
            openPanelInActiveTab(cand,'main',homeGroupId)
          })
          homeAddPopover.append(opt)
        }
      }
    }else{
      homeAddPopover.replaceChildren()
    }

    homeActionsBar.replaceChildren()
    if(isMaxHome){
      homeActionsBar.append(iconBtn(
        'restore',
        shellText('dock.restoreTip'),
        ()=>{
          dockUi.maximizedGroupId=''
          persistDockUi()
          render()
        },
        'is-active',
      ))
    }
    return true
  }

  function effectiveDockUiForActiveTab(){
    const activeTabId=layout.active||conversationTab
    const activeSlice=tabUi(activeTabId)
    const sameTab=dockUi.emptyTabId===activeTabId
    return {
      rightRatio:activeSlice.rightRatio,
      bottomRatio:activeSlice.bottomRatio,
      maximizedGroupId:activeSlice.maximizedGroupId,
      emptyRight:sameTab&&dockUi.emptyRight,
      emptyBottom:sameTab&&dockUi.emptyBottom,
      emptyMainSplit:sameTab&&dockUi.emptyMainSplit,
    }
  }

  function clearTransientEmptySlots(){
    dockUi.emptyTabId=''
    dockUi.emptyRight=false
    dockUi.emptyBottom=false
    dockUi.emptyMainSplit=false
  }

  function persistLayout(){
    try{localStorage.setItem(storageKey,JSON.stringify(layout))}catch{}
  }

  function pruneClosedTabUiState(currentLayout=layout){
    const liveTabIds=new Set((currentLayout?.tabs||[]).map(t=>t.id))
    liveTabIds.add(conversationTab)
    const cleanUiByTab={}
    for(const [id,slice] of Object.entries(dockUi.uiByTab||{})){
      if(!liveTabIds.has(id))continue
      cleanUiByTab[id]=sanitizeTabUiSlice(slice)
    }
    if(!cleanUiByTab[conversationTab])cleanUiByTab[conversationTab]=sanitizeTabUiSlice(null)
    dockUi.uiByTab=cleanUiByTab
    const cleanStashedByTab={}
    for(const [id,areas] of Object.entries(dockUi.stashedByTab||{})){
      if(id===conversationTab||!liveTabIds.has(id))continue
      cleanStashedByTab[id]=areas
    }
    dockUi.stashedByTab=cleanStashedByTab
  }

  function persistDockUi(){
    pruneClosedTabUiState(layout)
    const homeSlice=tabUi(conversationTab)
    try{
      localStorage.setItem(uiStorageKey,JSON.stringify({
        rightRatio:homeSlice.rightRatio,
        bottomRatio:homeSlice.bottomRatio,
        maximizedGroupId:homeSlice.maximizedGroupId,
        uiByTab:dockUi.uiByTab,
        stashed:dockUi.stashed,
        stashedByTab:dockUi.stashedByTab,
      }))
    }catch{}
  }

  function apply(next){
    if(!next)return false
    if(next.active!==layout.active&&dockUi.emptyTabId&&dockUi.emptyTabId!==next.active){
      clearTransientEmptySlots()
    }
    const tabCountChanged=next.tabs.length!==layout.tabs.length
    layout=next
    persistLayout()
    if(tabCountChanged)persistDockUi()
    render()
    return true
  }

  function openTopLevelPanel({packageId,panelId}){
    const fromOverlay=Boolean(isSurfaceActive?.())
    const existingLoc=findWorkspacePanelLocation(layout,{packageId,panelId})
    if(existingLoc){
      if(!fromOverlay&&layout.active===existingLoc.tabId){
        const slice=tabUi(existingLoc.tabId)
        if(slice.maximizedGroupId&&slice.maximizedGroupId!==existingLoc.groupId){
          slice.maximizedGroupId=existingLoc.groupId
          persistDockUi()
        }
        const next=selectWorkspacePanel(layout,existingLoc.panel.instance)
        if(next)apply(next)
        else render()
        moveHome()
        return
      }
      const switched=selectWorkspaceTab(layout,existingLoc.tabId)
      if(switched&&switched.active!==layout.active){
        apply(switched)
      }else{
        render()
      }
      moveHome()
      return
    }
    apply(openWorkspacePanel(layout,{packageId,panelId},crypto.randomUUID()))
    moveHome()
  }

  function openPanelInActiveTab({packageId,panelId},targetArea='right',targetGroupId=null){
    const targetTabId=layout.active||conversationTab
    if(dockUi.emptyTabId===targetTabId){
      if(targetArea==='right')dockUi.emptyRight=false
      if(targetArea==='bottom')dockUi.emptyBottom=false
      if(targetArea==='main')dockUi.emptyMainSplit=false
    }
    const next=openWorkspacePanelInTabArea(
      layout,
      {packageId,panelId},
      crypto.randomUUID(),
      targetArea,
      targetGroupId,
      targetTabId,
    )
    if(next){
      const placedLoc=findWorkspacePanelLocation(next,{packageId,panelId})
      if(placedLoc){
        const destSlice=tabUi(placedLoc.tabId)
        if(destSlice.maximizedGroupId&&destSlice.maximizedGroupId!==placedLoc.groupId){
          destSlice.maximizedGroupId=placedLoc.groupId
        }
      }
      persistDockUi()
      apply(next)
    }else{
      persistDockUi()
      render()
    }
    moveHome()
  }

  function openPanelSmart(entry){
    if(!entry)return
    if(entry.railTitle||entry.tabTitle){
      openTopLevelPanel(entry)
      return
    }
    const existingLoc=findWorkspacePanelLocation(layout,entry)
    if(existingLoc){
      const destSlice=tabUi(existingLoc.tabId)
      if(destSlice.maximizedGroupId&&destSlice.maximizedGroupId!==existingLoc.groupId){
        destSlice.maximizedGroupId=existingLoc.groupId
        persistDockUi()
      }
      const next=selectWorkspacePanel(layout,existingLoc.panel.instance)
      if(next)apply(next)
      else render()
      moveHome()
      return
    }
    openPanelInActiveTab(entry,'right')
  }

  function syncRailActiveStates(geom){
    if(!railSlot)return
    const activePkg=visible&&geom&&!geom.onHomeTab?geom.activePrimaryPackageId:null
    for(const btn of railSlot.querySelectorAll('button[data-rail-package]')){
      btn.setAttribute('aria-pressed',String(Boolean(activePkg&&btn.dataset.railPackage===activePkg)))
    }
  }

  function createRail(){
    railSlot.replaceChildren()
    marketSlot?.replaceChildren()
    for(const panel of signed.values()){
      const label=panel.railTitle
      if(!label)continue
      const tip='打开 '+label
      const entry=button('',()=>openTopLevelPanel(panel),tip)
      entry.removeAttribute('title')
      entry.dataset.tip=tip
      entry.dataset.railPackage=panel.packageId
      entry.setAttribute('aria-label',tip)
      entry.setAttribute('aria-pressed','false')
      entry.append(panelIconSvg(panel,{rail:true}))
      railSlot.append(entry)
    }
    if(hasMarket){
      const tip='插件市场与皮肤市场'
      const marketEntry=button('',()=>toggleMarket?toggleMarket():openMarket(),tip)
      marketEntry.removeAttribute('title')
      marketEntry.dataset.tip=tip
      marketEntry.dataset.marketRail='1'
      marketEntry.setAttribute('aria-label',tip)
      marketEntry.setAttribute('aria-pressed',String(Boolean(isMarketActive?.())))
      marketEntry.append(dockSvg('plug'))
      ;(marketSlot??railSlot).append(marketEntry)
    }
    if(latestGeom)syncRailActiveStates(latestGeom)
  }

  function isRailBackedTab(tabId){
    const rawTab=layout.tabs.find(t=>t.id===tabId)
    if(!rawTab)return false
    let firstMainGroup=rawTab.main
    while(firstMainGroup&&firstMainGroup.kind==='split')firstMainGroup=firstMainGroup.first
    const lead=firstMainGroup?.panels?.[0]
    if(!lead)return false
    return Boolean(signed.get(key(lead))?.railTitle)
  }

  function renderTabs(view){
    tabsSlot.replaceChildren()
    const destinations=[...signed.values()].filter(panel=>panel.tabTitle)
    const topOnlyTabs=view.tabs.filter(t=>t.id!==conversationTab&&!isRailBackedTab(t.id))
    // Rail-backed plugin pages and Home already have permanent icons & active indicators on the left navigation rail;
    // never duplicate them in the top titlebar even when multiple rail-backed pages have been opened.
    if(!destinations.length&&topOnlyTabs.length===0){
      return
    }
    if(topOnlyTabs.length){
      const nav=el('nav',undefined,'dock-tab-list')
      nav.setAttribute('role','tablist')
      nav.setAttribute('aria-label',shellText('dock.tabsAria'))
      const focusActive=()=>tabsSlot.querySelector('[aria-selected=true]')?.focus()
      for(const [index,{id,label}] of topOnlyTabs.entries()){
        const active=id===view.active
        const tabText=label??id
        const tab=button(tabText,()=>{apply(selectWorkspaceTab(layout,id));focusActive()},tabText)
        tab.setAttribute('role','tab')
        tab.setAttribute('aria-controls','active-surface')
        tab.setAttribute('aria-selected',String(active))
        tab.tabIndex=active?0:(index===0&&!topOnlyTabs.some(t=>t.id===view.active)?0:-1)
        tab.addEventListener('keydown',event=>{
          if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.ctrlKey||event.metaKey)return
          if(event.key==='Delete'){
            event.preventDefault()
            apply(closeWorkspaceTab(layout,id))
            focusActive()
            return
          }
          if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
          event.preventDefault()
          const offset=event.key==='ArrowLeft'?-1:1
          if(event.altKey){
            if(['ArrowLeft','ArrowRight'].includes(event.key))apply(reorderWorkspaceTab(layout,id,offset))
          }else{
            const next=event.key==='Home'?0:event.key==='End'?topOnlyTabs.length-1:
              (index+offset+topOnlyTabs.length)%topOnlyTabs.length
            apply(selectWorkspaceTab(layout,topOnlyTabs[next].id))
          }
          focusActive()
        })
        nav.append(tab)
        const closeTip=shellText('dock.closeGlobalTab',{label:tabText})
        const closeBtn=button('×',()=>{apply(closeWorkspaceTab(layout,id));focusActive()},closeTip)
        closeBtn.setAttribute('aria-label',closeTip)
        nav.append(closeBtn)
      }
      tabsSlot.append(nav)
    }
    if(destinations.length){
      const shortcuts=el('div',undefined,'dock-tab-list')
      for(const panel of destinations)shortcuts.append(button(panel.tabTitle,()=>openTopLevelPanel(panel),panel.tabTitle))
      tabsSlot.append(shortcuts)
    }
  }

  function iconBtn(iconName,tip,onClick,extraClass=''){
    const btn=el('button',undefined,['dock-icon-btn',extraClass].filter(Boolean).join(' '))
    btn.type='button'
    btn.title=tip
    btn.setAttribute('aria-label',tip)
    btn.append(dockSvg(iconName))
    btn.addEventListener('click',onClick)
    return btn
  }

  function buildPlacementCatalog(){
    const byPkg=new Map()
    let orderIdx=0
    const ensureEntry=entry=>{
      if(!entry||entry.dockable===false||entry.surface==='market'||entry.railTitle||entry.tabTitle)return null
      if(composerView&&entry.packageId===composerView.packageId)return null
      const pkgKey=entry.rawPackageId||entry.packageId
      let row=byPkg.get(pkgKey)
      if(!row){
        orderIdx+=10
        row={
          packageKey:pkgKey,
          packageId:entry.packageId,
          rawPackageId:entry.rawPackageId||entry.packageId,
          title:entry.title,
          packageTitle:entry.packageTitle||entry.title,
          summary:entry.packageSummary||'',
          category:entry.category||'',
          version:entry.version,
          iconPaths:entry.iconPaths||null,
          panelEntry:null,
          subTabEntry:null,
          hasConversationSettings:false,
          naturalOrder:orderIdx,
        }
        byPkg.set(pkgKey,row)
      }else{
        if(!row.summary&&entry.packageSummary)row.summary=entry.packageSummary
        if(!row.category&&entry.category)row.category=entry.category
        if(!row.packageTitle&&entry.packageTitle)row.packageTitle=entry.packageTitle
      }
      return row
    }
    for(const panel of signed.values()){
      const row=ensureEntry(panel)
      if(row&&!row.panelEntry){
        row.panelEntry=panel
        if(!row.iconPaths&&panel.iconPaths)row.iconPaths=panel.iconPaths
      }
    }
    for(const tab of subTabs.values()){
      const row=ensureEntry(tab)
      if(row&&!row.subTabEntry){
        row.subTabEntry=tab
        row.title=tab.title||row.title
        if(tab.iconPaths)row.iconPaths=tab.iconPaths
      }
    }
    for(const st of settings.values()){
      const pkgKey=st.rawPackageId||st.packageId
      const row=byPkg.get(pkgKey)
      if(row){
        if(!row.summary&&st.packageSummary)row.summary=st.packageSummary
        if(!row.category&&st.category)row.category=st.category
        if(st.settingsTarget==='cat:conversation'){
          row.hasConversationSettings=true
        }
      }
    }
    const items=[]
    for(const row of byPkg.values()){
      const viewTarget=row.subTabEntry||row.panelEntry
      if(!viewTarget||!viewTarget.contributionId)continue
      const eff=resolveEffectivePlacement({
        packageKey:row.packageKey,
        hasConversationTab:Boolean(row.subTabEntry),
        hasPanel:Boolean(row.panelEntry),
        hasConversationSettings:row.hasConversationSettings,
        naturalOrder:row.naturalOrder,
      })
      items.push({
        packageKey:row.packageKey,
        packageId:row.packageId,
        rawPackageId:row.rawPackageId,
        title:row.title,
        packageTitle:row.packageTitle||row.title,
        panelTitle:row.panelEntry?.title||row.title,
        subTabTitle:row.subTabEntry?.title||row.title,
        summary:row.summary||'',
        category:row.category||'',
        version:row.version,
        iconPaths:row.iconPaths,
        subTabContributionId:viewTarget.contributionId,
        leaseActivation:viewTarget.lease?.activation??'',
        panelId:row.panelEntry?.panelId||null,
        hasPanel:Boolean(row.panelEntry),
        hasConversationTab:Boolean(row.subTabEntry),
        hasConversationSettings:row.hasConversationSettings,
        ...eff,
      })
    }
    return items.sort((a,b)=>(a.order-b.order)||a.title.localeCompare(b.title,'zh-CN'))
  }

  function workbenchPanelCandidates(forTabId=layout.active){
    const onHome=forTabId===conversationTab
    const activeTab=layout.tabs.find(t=>t.id===forTabId)
    let primaryPkg=null
    if(!onHome&&activeTab){
      let leadGroup=activeTab.main
      while(leadGroup&&leadGroup.kind==='split')leadGroup=leadGroup.first
      primaryPkg=leadGroup?.panels?.[0]?.packageId??null
    }
    const dockAllowed=new Map(buildPlacementCatalog().map(item=>[item.packageId,item.showInDock]))
    // The contribution key already deduplicates instances. Keep declaration
    // order for ties and leave existing user layouts undisturbed.
    return [...signed.values()].filter(item=>
      item.dockable!==false&&
      item.packageId!==primaryPkg&&
      (item.railTitle||item.tabTitle||dockAllowed.get(item.packageId)!==false),
    ).sort((a,b)=>(a.dockPriority??2)-(b.dockPriority??2))
  }

  function closeEntireCell(cell){
    if(dockUi.maximizedGroupId===cell.id){
      dockUi.maximizedGroupId=''
    }
    if(cell.kind==='empty'){
      if(cell.area==='right')dockUi.emptyRight=false
      else if(cell.area==='bottom')dockUi.emptyBottom=false
      else if(cell.area==='main')dockUi.emptyMainSplit=false
      persistDockUi()
      render()
      return
    }
    if(cell.area==='right'||cell.area==='bottom'){
      stashAndCollapseActiveTabArea(cell.area)
      return
    }
    let next=layout
    for(const p of cell.panels||[]){
      next=closeWorkspacePanel(next,p.instance)||next
    }
    persistDockUi()
    apply(next)
  }

  function toggleMaximizeGroup(groupId){
    dockUi.maximizedGroupId=dockUi.maximizedGroupId===groupId?'':groupId
    openAddPopoverGroupId=''
    persistDockUi()
    render()
  }

  function resolvePointerDropZone(clientX,clientY,dragInfo){
    const areaRect=area.getBoundingClientRect()
    if(areaRect.width<80||areaRect.height<80)return null
    const relX=((clientX-areaRect.left)/areaRect.width)*100
    const relY=((clientY-areaRect.top)/areaRect.height)*100
    const geom=latestGeom
    const mainW=geom?.mainWidth??100
    const mainH=geom?.mainHeight??100

    // 1. Top titlebar / upper lip -> promote non-rail panel to independent global tab
    if(relY<0||(relY<=7&&relX>=12&&relX<=88)){
      const activeTab=layout.tabs.find(t=>t.id===layout.active)
      const totalPanelsInTab=activeTab
        ?(geom?.onHomeTab?1:0)+(geom?.panes?.reduce((n,c)=>n+(c.panels?.length||0),0)||0)
        :1
      if(!dragInfo?.entry?.railTitle&&(geom?.onHomeTab||totalPanelsInTab>1)){
        return {
          kind:'tab',
          label:shellText('dock.dropZone.tab'),
          preview:{x:2,y:1,width:96,height:10},
        }
      }
    }

    if(relX<-4||relX>104||relY<-12||relY>104)return null

    // 2. Directly hovering another pane's header bar -> merge as tab into that pane group
    for(const mount of panels.values()){
      if(!mount.node.isConnected||mount.header.hidden||mount.groupId===dragInfo.sourceGroupId)continue
      const hRect=mount.header.getBoundingClientRect()
      if(clientX>=hRect.left&&clientX<=hRect.right&&clientY>=hRect.top&&clientY<=hRect.bottom+8){
        const cell=geom?.panes?.find(c=>c.kind==='group'&&c.id===mount.groupId)
        if(cell){
          return {
            kind:'group',
            groupId:cell.id,
            area:cell.area,
            tabId:layout.active,
            label:shellText('dock.dropZone.group'),
            preview:{x:cell.x,y:cell.y,width:cell.width,height:cell.height},
          }
        }
      }
    }

    // 3. Bottom dock zone (bottom 23% of workspace)
    if(relY>=77){
      if(dragInfo.sourceArea==='bottom'&&(dragInfo.sourceCount||1)<=1&&!geom?.rightOpen)return null
      const previewH=Math.round((dockUi.bottomRatio||0.32)*100)
      return {
        kind:'area',
        area:'bottom',
        tabId:layout.active,
        label:shellText('dock.dropZone.bottom'),
        preview:{x:0,y:100-previewH,width:100,height:previewH},
      }
    }

    // 4. Right dock zone (right 22% of workspace)
    if(relX>=78){
      if(dragInfo.sourceArea==='right'&&(dragInfo.sourceCount||1)<=1)return null
      const previewW=Math.round((dockUi.rightRatio||0.34)*100)
      return {
        kind:'area',
        area:'right',
        tabId:layout.active,
        label:shellText('dock.dropZone.right'),
        preview:{x:100-previewW,y:0,width:previewW,height:mainH},
      }
    }

    // 5. Main stage split or group merge
    if(relX>=0&&relX<=mainW&&relY>=0&&relY<=mainH){
      const normX=relX/Math.max(1,mainW)
      const normY=relY/Math.max(1,mainH)
      if(normX<=0.24){
        return {
          kind:'split-main',
          side:'left',
          tabId:layout.active,
          label:shellText('dock.dropZone.left'),
          preview:{x:0,y:0,width:Number((mainW*0.5).toFixed(2)),height:mainH},
        }
      }
      if(normX>=0.76){
        return {
          kind:'split-main',
          side:'right',
          tabId:layout.active,
          label:shellText('dock.dropZone.mainRight'),
          preview:{x:Number((mainW*0.5).toFixed(2)),y:0,width:Number((mainW*0.5).toFixed(2)),height:mainH},
        }
      }
      if(normY<=0.24){
        return {
          kind:'split-main',
          side:'top',
          tabId:layout.active,
          label:shellText('dock.dropZone.top'),
          preview:{x:0,y:0,width:mainW,height:Number((mainH*0.5).toFixed(2))},
        }
      }
      if(normY>=0.76){
        return {
          kind:'split-main',
          side:'bottom',
          tabId:layout.active,
          label:shellText('dock.dropZone.mainBottom'),
          preview:{x:0,y:Number((mainH*0.5).toFixed(2)),width:mainW,height:Number((mainH*0.5).toFixed(2))},
        }
      }
      const hitCell=geom?.panes?.find(
        c=>c.kind==='group'&&c.id!==dragInfo.sourceGroupId&&
          relX>=c.x&&relX<=c.x+c.width&&relY>=c.y&&relY<=c.y+c.height,
      )
      if(hitCell){
        return {
          kind:'group',
          groupId:hitCell.id,
          area:hitCell.area,
          tabId:layout.active,
          label:shellText('dock.dropZone.group'),
          preview:{x:hitCell.x,y:hitCell.y,width:hitCell.width,height:hitCell.height},
        }
      }
      if(dragInfo.sourceArea!=='main'){
        return {
          kind:'split-main',
          side:'right',
          tabId:layout.active,
          label:shellText('dock.dropZone.mainRight'),
          preview:{x:Number((mainW*0.5).toFixed(2)),y:0,width:Number((mainW*0.5).toFixed(2)),height:mainH},
        }
      }
    }

    return null
  }

  function cancelActivePointerDrag(){
    if(!activePointerDrag)return
    activePointerDrag.cleanup()
    activePointerDrag=null
  }

  function bindPointerDockDrag(handleEl,getDragInfo){
    handleEl.addEventListener('pointerdown',ev=>{
      if(ev.button!==0)return
      if(ev.target!==handleEl&&ev.target?.closest?.('.dock-icon-btn, .dock-pane-tab-close, .dock-add-popover'))return
      const info=getDragInfo()
      if(!info?.instance||info.instance===conversationTab)return

      cancelActivePointerDrag()
      const startX=ev.clientX
      const startY=ev.clientY
      let dragging=false
      let currentZone=null
      let ghostEl=null
      let ghostHintEl=null
      let previewEl=null
      let previewBadgeEl=null

      const updateVisuals=(clientX,clientY)=>{
        if(!ghostEl)return
        ghostEl.style.left=Math.round(clientX+14)+'px'
        ghostEl.style.top=Math.round(clientY+12)+'px'
        currentZone=resolvePointerDropZone(clientX,clientY,info)
        if(currentZone){
          ghostHintEl.textContent=currentZone.label
          ghostHintEl.hidden=false
          previewEl.hidden=false
          previewEl.style.left=currentZone.preview.x+'%'
          previewEl.style.top=currentZone.preview.y+'%'
          previewEl.style.width=currentZone.preview.width+'%'
          previewEl.style.height=currentZone.preview.height+'%'
          previewBadgeEl.textContent=currentZone.label
        }else{
          ghostHintEl.hidden=true
          previewEl.hidden=true
        }
      }

      const onMove=moveEv=>{
        const dx=moveEv.clientX-startX
        const dy=moveEv.clientY-startY
        if(!dragging&&Math.hypot(dx,dy)>=5){
          dragging=true
          openAddPopoverGroupId=''
          document.body.classList.add('is-dock-dragging')
          ghostEl=el('div',undefined,'dock-drag-ghost')
          const ghostMain=el('div',undefined,'dock-drag-ghost-main')
          ghostMain.append(panelIconSvg(info.entry),el('span',info.title,'dock-drag-ghost-title'))
          ghostHintEl=el('div',undefined,'dock-drag-ghost-hint')
          ghostHintEl.hidden=true
          ghostEl.append(ghostMain,ghostHintEl)
          document.body.append(ghostEl)

          previewEl=el('div',undefined,'dock-drop-preview')
          previewEl.hidden=true
          previewBadgeEl=el('span',undefined,'dock-drop-preview-badge')
          previewEl.append(previewBadgeEl)
          area.append(previewEl)
        }
        if(dragging){
          moveEv.preventDefault()
          updateVisuals(moveEv.clientX,moveEv.clientY)
        }
      }

      const cleanup=()=>{
        window.removeEventListener('pointermove',onMove)
        window.removeEventListener('pointerup',onUp)
        window.removeEventListener('pointercancel',cleanup)
        window.removeEventListener('keydown',onKey,true)
        document.body.classList.remove('is-dock-dragging')
        ghostEl?.remove()
        previewEl?.remove()
        ghostEl=null
        previewEl=null
        if(activePointerDrag?.cleanup===cleanup)activePointerDrag=null
      }

      const onKey=keyEv=>{
        if(keyEv.key==='Escape'&&dragging){
          keyEv.preventDefault()
          keyEv.stopPropagation()
          cleanup()
        }
      }

      const onUp=upEv=>{
        const wasDragging=dragging
        const dropTarget=wasDragging?resolvePointerDropZone(upEv.clientX,upEv.clientY,info):null
        cleanup()
        if(!wasDragging)return
        suppressTabClickUntil=performance.now()+180
        if(!dropTarget)return
        dockUi.maximizedGroupId=''
        if(dockUi.emptyTabId===(dropTarget.tabId||layout.active)){
          if(dropTarget.area==='right')dockUi.emptyRight=false
          if(dropTarget.area==='bottom')dockUi.emptyBottom=false
          if(dropTarget.kind==='split-main'||dropTarget.area==='main')dockUi.emptyMainSplit=false
        }
        persistDockUi()
        const next=moveWorkspacePanelToDropZone(layout,info.instance,dropTarget)
        if(next)apply(next)
      }

      activePointerDrag={cleanup}
      window.addEventListener('pointermove',onMove)
      window.addEventListener('pointerup',onUp)
      window.addEventListener('pointercancel',cleanup)
      window.addEventListener('keydown',onKey,true)
    })
  }

  function createPanel(panel){
    const node=el('article',undefined,'dock-pane')
    node.dataset.dockInstance=panel.instance
    const header=el('div',undefined,'dock-panel-controls')
    header.setAttribute('aria-label',shellText('dock.paneControlsAria'))

    const tabsStrip=el('div',undefined,'dock-pane-tabs')
    const actionsBar=el('div',undefined,'dock-pane-actions')
    const addPopover=el('div',undefined,'dock-add-popover')
    addPopover.hidden=true
    header.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||addPopover.hidden)return
      event.preventDefault()
      event.stopPropagation()
      openAddPopoverGroupId=''
      render()
      header.querySelector('[data-add-dock-tab]')?.focus({preventScroll:true})
    })

    header.addEventListener('dragover',event=>{
      if(event.dataTransfer?.types.includes(dragType))event.preventDefault()
    })
    header.addEventListener('drop',event=>{
      const instance=event.dataTransfer?.getData(dragType)
      const targetArea=node.dataset.dockArea
      if(!instance||instance===panel.instance||!targetArea)return
      event.preventDefault()
      const next=moveWorkspacePanelToDropZone(layout,instance,{
        kind:'group',
        groupId:mountState.groupId,
        area:targetArea,
        tabId:layout.active,
      })
      if(next)apply(next)
    })

    header.append(tabsStrip,actionsBar,addPopover)

    const details=el('div',undefined,'dock-panel-details')
    const runtimeBox=el('div',undefined,'dock-panel-runtime')
    runtimeBox.hidden=true
    const heading=el('h2'),version=el('p'),body=el('p')
    const actions=el('div',undefined,'dock-panel-controls')
    details.append(heading,version,body)
    node.append(header)
    const unavailable=el('p',shellText('dock.panelUnavailable'),'dock-panel-details')
    unavailable.setAttribute('role','alert')

    const mountState={
      node,
      header,
      tabsStrip,
      actionsBar,
      addPopover,
      details,
      runtimeBox,
      heading,
      version,
      body,
      actions,
      groupId:'',
      cellArea:'main',
      choiceCount:1,
      activeInstance:panel.instance,
      activeTitle:'',
      activeEntry:null,
      runtimeKey:'',
      runtimeController:null,
      runtimeOpening:0,
      disposeRuntime(){
        mountState.leftPanel=null
        mountState.runtimeOpening++
        mountState.runtimeKey=''
        mountState.runtimeController?.dispose()
        mountState.runtimeController=null
        runtimeBox.replaceChildren()
        runtimeBox.hidden=true
      },
    }

    // Allow press-and-drag directly on blank header space to rearrange this pane
    bindPointerDockDrag(header,()=>{
      if(!mountState.activeInstance)return null
      return {
        instance:mountState.activeInstance,
        title:mountState.activeTitle||mountState.activeInstance,
        entry:mountState.activeEntry,
        sourceGroupId:mountState.groupId,
        sourceArea:mountState.cellArea,
        sourceCount:mountState.choiceCount,
      }
    })

    const controller=new PageLifecycleController(registry,async()=>({default:details}),{
      async grant(page,scope){
        if(scope===profileScope&&signed.has(panel.packageId+':'+panel.panelId)&&page.permissions.length===0)return {}
      },
      release(){mountState.disposeRuntime()},
    })
    controller.subscribe(()=>{
      const state=controller.snapshot()
      node.setAttribute('aria-busy',String(state?.status==='loading'))
      unavailable.remove()
      if(state?.status==='ready'){
        const activeEntry=signed.get(panel.packageId+':'+panel.panelId)
        if(activeEntry?.delivery==='author-runtime-v1'){
          details.remove()
          runtimeBox.hidden=false
          if(!runtimeBox.isConnected)node.append(runtimeBox)
        }else{
          mountState.disposeRuntime()
          if(!state.view.isConnected)node.append(state.view)
        }
      }else{
        details.remove()
        mountState.disposeRuntime()
      }
      if(state?.status==='error')node.append(unavailable)
    })
    mountState.controller=controller
    return mountState
  }

  function updatePanelHeaderControls(mount,cell,geom){
    const {active:panel,panels:choices,area:cellArea,id:groupId,maximized}=cell
    const activeEntry=signed.get(key(panel))
    const activeTitle=activeEntry?.title??panel.panelId
    mount.groupId=groupId
    mount.cellArea=cellArea
    mount.choiceCount=choices.length
    mount.activeInstance=panel.instance
    mount.activeTitle=activeTitle
    mount.activeEntry=activeEntry
    mount.node.classList.toggle('is-maximized-pane',Boolean(maximized))

    // Single-Page Clean Stage: hide inner pane header bar when only 1 solo page/pane is open!
    const hideSoloHeader=Boolean(geom?.isSoloSinglePane)&&openAddPopoverGroupId!==groupId&&!activePointerDrag
    mount.header.hidden=hideSoloHeader
    mount.node.classList.toggle('is-solo-pane',hideSoloHeader)
    mount.header.title=shellText('dock.dragHeaderTip',{title:activeTitle})
    if(hideSoloHeader){
      mount.addPopover.hidden=true
      return
    }

    // 1. Multi-tab strip + [+] add plugin tab button
    mount.tabsStrip.replaceChildren()
    const isUnifiedMax=Boolean(maximized&&Array.isArray(geom?.maximizedTabs)&&geom.maximizedTabs.length>1)
    const tabEntries=isUnifiedMax
      ?geom.maximizedTabs
      :choices.map(p=>({
          groupId,
          area:cellArea,
          panel:p,
          isConversation:p.instance===conversationTab,
        }))
    for(const tabItem of tabEntries){
      const item=tabItem.panel
      const isConv=Boolean(tabItem.isConversation)
      const itemEntry=isConv?null:signed.get(key(item))
      const itemTitle=isConv?shellText('dock.homeTab'):(itemEntry?.title??item.panelId)
      const isActive=item.instance===panel.instance
      const chip=el('div',undefined,'dock-pane-tab-chip'+(isActive?' is-active':''))

      const tabBtn=el('button',undefined,'dock-pane-tab-btn')
      tabBtn.type='button'
      tabBtn.title=isConv?itemTitle:shellText('dock.dragTabTip',{title:itemTitle})
      tabBtn.setAttribute('aria-label',itemTitle)
      if(isConv){
        tabBtn.append(dockSvg('plug'),el('span',itemTitle,'dock-pane-tab-label'))
      }else{
        tabBtn.append(panelIconSvg(itemEntry),el('span',itemTitle,'dock-pane-tab-label'))
      }
      tabBtn.addEventListener('click',ev=>{
        if(performance.now()<suppressTabClickUntil){
          ev.preventDefault()
          return
        }
        openAddPopoverGroupId=''
        if(isActive)return
        if(isUnifiedMax&&tabItem.groupId!==groupId){
          dockUi.maximizedGroupId=tabItem.groupId
          persistDockUi()
          const next=selectWorkspacePanel(layout,item.instance)
          if(next)apply(next)
          else render()
          return
        }
        apply(selectWorkspacePanel(layout,item.instance))
      })
      if(!isConv){
        bindPointerDockDrag(tabBtn,()=>({
          instance:item.instance,
          title:itemTitle,
          entry:itemEntry,
          sourceGroupId:tabItem.groupId,
          sourceArea:tabItem.area,
          sourceCount:tabItem.groupId===groupId?choices.length:1,
        }))
      }

      chip.append(tabBtn)
      if(!isConv){
        const closeTabTip=shellText('dock.closeTabTip',{title:itemTitle})
        const closeTabBtn=el('button',undefined,'dock-pane-tab-close')
        closeTabBtn.type='button'
        closeTabBtn.title=closeTabTip
        closeTabBtn.setAttribute('aria-label',closeTabTip)
        closeTabBtn.append(dockSvg('close'))
        closeTabBtn.addEventListener('click',ev=>{
          ev.stopPropagation()
          openAddPopoverGroupId=''
          if(isUnifiedMax){
            const remaining=tabEntries.filter(t=>t.panel.instance!==item.instance)
            if(remaining.length<=1){
              dockUi.maximizedGroupId=''
              persistDockUi()
            }else if(isActive&&choices.length===1){
              dockUi.maximizedGroupId=remaining[0].groupId
              persistDockUi()
            }
            apply(closeWorkspacePanel(layout,item.instance))
            return
          }
          if(choices.length===1&&(cellArea==='right'||cellArea==='bottom')){
            stashAndCollapseActiveTabArea(cellArea)
            return
          }
          if(choices.length===1&&dockUi.maximizedGroupId===groupId){
            dockUi.maximizedGroupId=''
            persistDockUi()
          }
          apply(closeWorkspacePanel(layout,item.instance))
        })
        chip.append(closeTabBtn)
      }
      mount.tabsStrip.append(chip)
    }

    const addTabBtn=iconBtn(
      'plus',
      shellText('dock.addTabTip'),
      ev=>{
        ev.stopPropagation()
        openAddPopoverGroupId=openAddPopoverGroupId===groupId?'':groupId
        render()
        if(openAddPopoverGroupId===groupId)mount.addPopover.querySelector('button')?.focus({preventScroll:true})
        else mount.tabsStrip.querySelector('[data-add-dock-tab]')?.focus({preventScroll:true})
      },
      openAddPopoverGroupId===groupId?'is-active':'',
    )
    addTabBtn.setAttribute('aria-expanded',String(openAddPopoverGroupId===groupId))
    addTabBtn.dataset.addDockTab='1'
    mount.tabsStrip.append(addTabBtn)

    // 2. Add-plugin popover
    const showPopover=openAddPopoverGroupId===groupId
    mount.addPopover.hidden=!showPopover
    if(showPopover){
      mount.addPopover.replaceChildren(el('div',shellText('dock.addPopoverTitle'),'dock-add-popover-head'))
      const inGroupKeys=new Set(choices.map(key))
      const candidates=workbenchPanelCandidates(layout.active).filter(c=>!inGroupKeys.has(key(c)))
      if(!candidates.length){
        mount.addPopover.append(el('p',shellText('dock.addPopoverEmpty'),'dock-add-empty'))
      }else{
        for(const cand of candidates){
          const opt=el('button',undefined,'dock-add-option')
          opt.type='button'
          opt.title=shellText('dock.emptyCardTip',{title:cand.title,version:cand.version})
          const optLeft=el('span',undefined,'dock-add-option-left')
          optLeft.append(panelIconSvg(cand),el('span',cand.title))
          opt.append(
            optLeft,
            el('span','v'+cand.version,'dock-add-option-ver'),
          )
          opt.addEventListener('click',()=>{
            openAddPopoverGroupId=''
            openPanelInActiveTab(cand,cellArea,groupId)
          })
          mount.addPopover.append(opt)
        }
      }
    }else{
      mount.addPopover.replaceChildren()
    }

    // 3. Right-side layout buttons: [◫ Split Equal Column] [Move Right/Bottom/Tab] [⤢/⤡ Maximize/Restore] [× Close Pane]
    mount.actionsBar.replaceChildren()
    const onHome=layout.active===conversationTab
    const effectiveUi=effectiveDockUiForActiveTab()

    mount.actionsBar.append(iconBtn('splitCols',shellText('dock.splitEqualTip'),()=>{
      openAddPopoverGroupId=''
      dockUi.maximizedGroupId=''
      if(cellArea!=='main'){
        persistDockUi()
        const next=moveWorkspacePanelToDropZone(layout,panel.instance,{
          kind:'split-main',
          side:'right',
          tabId:layout.active,
        })
        if(next)apply(next)
      }else{
        dockUi.emptyTabId=layout.active
        dockUi.emptyMainSplit=!effectiveUi.emptyMainSplit
        persistDockUi()
        render()
      }
    },cellArea==='main'&&effectiveUi.emptyMainSplit?'is-active':''))

    if(cellArea!=='right'){
      mount.actionsBar.append(iconBtn('moveRight',shellText('dock.moveRightTip'),()=>{
        openAddPopoverGroupId=''
        dockUi.maximizedGroupId=''
        persistDockUi()
        const next=moveWorkspacePanelToDropZone(layout,panel.instance,{
          kind:'area',
          area:'right',
          tabId:layout.active,
        })
        if(next)apply(next)
      }))
    }
    if(cellArea!=='bottom'){
      mount.actionsBar.append(iconBtn('moveBottom',shellText('dock.moveBottomTip'),()=>{
        openAddPopoverGroupId=''
        dockUi.maximizedGroupId=''
        persistDockUi()
        const next=moveWorkspacePanelToDropZone(layout,panel.instance,{
          kind:'area',
          area:'bottom',
          tabId:layout.active,
        })
        if(next)apply(next)
      }))
    }
    const activeTabObj=layout.tabs.find(t=>t.id===layout.active)
    const primaryMainGroup=mainGroupsOfTab(activeTabObj?.main)[0]||null
    if(primaryMainGroup&&(cellArea!=='main'||groupId!==primaryMainGroup.id)){
      mount.actionsBar.append(iconBtn('moveTab',shellText('dock.moveTabTip'),()=>{
        openAddPopoverGroupId=''
        dockUi.maximizedGroupId=''
        persistDockUi()
        const next=moveWorkspacePanelToDropZone(layout,panel.instance,{
          kind:'group',
          groupId:primaryMainGroup.id,
          area:'main',
          tabId:layout.active,
        })
        if(next)apply(next)
      }))
    }
    mount.actionsBar.append(iconBtn(
      maximized?'restore':'maximize',
      shellText(maximized?'dock.restoreTip':'dock.maximizeTip'),
      ()=>toggleMaximizeGroup(groupId),
      maximized?'is-active':'',
    ))

    mount.actionsBar.append(iconBtn('close',shellText('dock.closePaneTip'),()=>{
      openAddPopoverGroupId=''
      if(!onHome&&cellArea==='main'&&(geom?.panes?.length||0)<=1&&choices.length<=1){
        apply(closeWorkspaceTab(layout,layout.active))
        return
      }
      closeEntireCell(cell)
    },'is-close'))
  }

  function createOrUpdateEmptyLauncher(cell){
    let node=emptyLaunchers.get(cell.id)
    if(!node){
      node=el('article',undefined,'dock-pane is-empty-launcher')
      node.dataset.emptySlot=cell.area
      emptyLaunchers.set(cell.id,node)
    }
    node.classList.toggle('is-maximized-pane',Boolean(cell.maximized))
    node.style.left=cell.x+'%'
    node.style.top=cell.y+'%'
    node.style.width=cell.width+'%'
    node.style.height=cell.height+'%'

    const header=el('div',undefined,'dock-panel-controls')
    const titleKey=cell.area==='bottom'?'dock.emptyTitle.bottom':cell.area==='main'?'dock.emptyTitle.main':'dock.emptyTitle.right'
    header.append(el('strong',shellText(titleKey),'dock-drag-label'))
    const acts=el('div',undefined,'dock-pane-actions')
    acts.append(
      iconBtn(
        cell.maximized?'restore':'maximize',
        shellText(cell.maximized?'dock.restoreTip':'dock.maximizeTip'),
        ()=>toggleMaximizeGroup(cell.id),
        cell.maximized?'is-active':'',
      ),
      iconBtn('close',shellText('dock.closePaneTip'),()=>closeEntireCell(cell),'is-close'),
    )
    header.append(acts)

    const body=el('div',undefined,'dock-empty-body')
    const activeTabId=layout.active||conversationTab
    const candidates=workbenchPanelCandidates(activeTabId)
    if(candidates.length){
      body.append(el('p',shellText('dock.emptySub'),'dock-empty-sub'))
      const grid=el('div',undefined,'dock-empty-grid')
      for(const cand of candidates){
        const card=el('button',undefined,'dock-plugin-pick-card')
        card.type='button'
        card.title=shellText('dock.emptyCardTip',{title:cand.title,version:cand.version})
        const iconBox=el('span',undefined,'dock-plugin-pick-icon')
        iconBox.append(panelIconSvg(cand))
        const copy=el('span',undefined,'dock-plugin-pick-copy')
        const titleRow=el('span',undefined,'dock-plugin-pick-title')
        titleRow.append(el('span',cand.title),el('span','v'+cand.version,'dock-plugin-pick-ver'))
        copy.append(titleRow)
        if(cand.body){
          copy.append(el('span',cand.body,'dock-plugin-pick-desc'))
        }
        card.append(iconBox,copy)
        card.addEventListener('click',()=>{
          if(dockUi.maximizedGroupId===cell.id){
            dockUi.maximizedGroupId=cell.area==='right'
              ?activeTabId.slice(0,48)+'-right'
              :cell.area==='bottom'
              ?activeTabId.slice(0,48)+'-bottom'
              :''
          }
          if(cell.area==='main'){
            dockUi.emptyMainSplit=false
            persistDockUi()
            const splitNext=splitWorkspaceTabMain(
              layout,
              {packageId:cand.packageId,panelId:cand.panelId},
              crypto.randomUUID(),
              activeTabId,
              'right',
            )
            if(splitNext)apply(splitNext)
            else render()
            return
          }
          openPanelInActiveTab(cand,cell.area)
        })
        grid.append(card)
      }
      body.append(grid)
    }else{
      const zero=el('div',undefined,'dock-empty-zero')
      zero.append(
        el('strong',shellText('dock.emptyNoPluginsTitle')),
        el('p',shellText('dock.emptyNoPluginsDesc')),
      )
      if(hasMarket){
        const mBtn=button(shellText('dock.emptyOpenMarket'),()=>openMarket(),shellText('dock.emptyOpenMarketTip'))
        mBtn.className='btn-accent-solid'
        zero.append(mBtn)
      }else if(openAboutSettings){
        const aBtn=button(shellText('dock.emptyOpenAbout'),()=>openAboutSettings(),shellText('dock.emptyOpenAboutTip'))
        zero.append(aBtn)
      }
      body.append(zero)
    }

    node.replaceChildren(header,body)
    if(!node.isConnected)frame.append(node)
    return node
  }

  function bindSplitter(spec){
    let bar=splitterNodes.get(spec.id)
    if(!bar){
      bar=el('div',undefined,'dock-resizer')
      bar.setAttribute('role','separator')
      splitterNodes.set(spec.id,bar)
    }
    const isVert=spec.axis==='vertical'
    bar.className='dock-resizer '+(isVert?'is-vertical':'is-horizontal')
    bar.setAttribute('aria-orientation',isVert?'vertical':'horizontal')
    bar.title=spec.kind==='right'
      ?shellText('dock.resizerRightTip')
      :spec.kind==='bottom'
      ?shellText('dock.resizerBottomTip')
      :isVert
      ?shellText('dock.resizerMainColTip')
      :shellText('dock.resizerMainRowTip')

    bar.style.left=spec.x+'%'
    bar.style.top=spec.y+'%'
    if(isVert){
      bar.style.width=''
      bar.style.height=spec.height+'%'
    }else{
      bar.style.height=''
      bar.style.width=spec.width+'%'
    }

    bar.ondblclick=ev=>{
      ev.preventDefault()
      if(spec.kind==='right'){
        dockUi.rightRatio=0.34
        persistDockUi()
        render()
      }else if(spec.kind==='bottom'){
        dockUi.bottomRatio=0.32
        persistDockUi()
        render()
      }else if(spec.kind==='main'){
        const reset=updateWorkspaceTabMainSplitRatio(layout,layout.active,spec.splitPath,0.5)
        if(reset)apply(reset)
      }
    }

    bar.onpointerdown=ev=>{
      if(ev.button!==0)return
      ev.preventDefault()
      const containerRect=frame.getBoundingClientRect()
      if(containerRect.width<80||containerRect.height<80)return
      bar.classList.add('is-dragging')
      document.body.classList.add('is-dock-resizing')
      try{bar.setPointerCapture(ev.pointerId)}catch{}

      const onMove=moveEv=>{
        const relX=((moveEv.clientX-containerRect.left)/containerRect.width)*100
        const relY=((moveEv.clientY-containerRect.top)/containerRect.height)*100
        if(spec.kind==='right'){
          dockUi.rightRatio=Number(clamp((100-relX)/100,0.18,0.72).toFixed(4))
          render()
        }else if(spec.kind==='bottom'){
          dockUi.bottomRatio=Number(clamp((100-relY)/100,0.18,0.68).toFixed(4))
          render()
        }else if(spec.kind==='main'&&spec.parentRect){
          const p=spec.parentRect
          const ratio=isVert
            ?(relX-p.x)/Math.max(1,p.width)
            :(relY-p.y)/Math.max(1,p.height)
          const next=updateWorkspaceTabMainSplitRatio(layout,layout.active,spec.splitPath,ratio)
          if(next){
            layout=next
            render()
          }
        }
      }

      const finish=()=>{
        bar.classList.remove('is-dragging')
        document.body.classList.remove('is-dock-resizing')
        bar.removeEventListener('pointermove',onMove)
        bar.removeEventListener('pointerup',finish)
        bar.removeEventListener('pointercancel',finish)
        persistDockUi()
        persistLayout()
      }

      bar.addEventListener('pointermove',onMove)
      bar.addEventListener('pointerup',finish)
      bar.addEventListener('pointercancel',finish)
    }

    if(!bar.isConnected)frame.append(bar)
  }

  function mountRuntimeDockPanel(mount,entry){
    const targetKey=`${entry.rawPackageId}:${entry.contributionId}:${entry.lease?.activation??''}`
    if(mount.runtimeKey===targetKey)return
    mount.disposeRuntime()
    mount.runtimeKey=targetKey
    mount.runtimeBox.hidden=false
    if(!mount.runtimeBox.isConnected)mount.node.append(mount.runtimeBox)
    const reqId=++mount.runtimeOpening
    void Promise.all([
      import('./plugin-frame.mjs'),
      bridge.openPluginView?.(entry.rawPackageId,entry.contributionId),
    ]).then(([{createPluginFrame},ui])=>{
      if(mount.runtimeOpening!==reqId||!mount.node.isConnected){
        if(ui)void bridge.closePluginView?.(ui.token)?.catch(()=>{})
        return
      }
      if(!ui){
        mount.runtimeBox.replaceChildren(unavailableNotice())
        return
      }
      mount.runtimeController=createPluginFrame({
        ui,
        bridge,
        appearance:getAppearance?.()??null,
        record:recordNotice,
        onToggleRail,
        layoutBridge:{
          get:()=>getPresetSnapshot(),
          apply:preset=>applyPresetSnapshot(preset),
        },
        placementBridge:{
          list:()=>buildPlacementCatalog(),
          update:(packageKey,patch)=>{
            updatePluginPlacementOverride(packageKey,patch)
            return buildPlacementCatalog()
          },
          reset:()=>{
            resetAllPluginPlacements()
            return buildPlacementCatalog()
          },
          popOut:(packageKey,targetArea)=>{
            const hit=buildPlacementCatalog().find(item=>item.packageKey===packageKey||item.packageId===packageKey)
            if(!hit?.panelId)return false
            openPanelInActiveTab({packageId:hit.packageId,panelId:hit.panelId},targetArea==='bottom'?'bottom':'right')
            return true
          },
        },
        hostSurface:'dock-pane',
        resumeInstance:mount.activeInstance,
        presented:!mount.node.hidden,
        onLeftPanel:binding=>{
          if(mount.runtimeOpening!==reqId)return
          mount.leftPanel=binding&&{...binding,key:'dock:'+key(entry)}
          if(primaryInstance===mount.activeInstance)
            emitHomeState({...lastHomeState,leftPanel:mount.leftPanel})
          else binding?.send(null)
        },
      })
      mount.runtimeBox.replaceChildren(mount.runtimeController.frame)
    }).catch(()=>{
      if(mount.runtimeOpening===reqId&&mount.node.isConnected){
        mount.runtimeBox.replaceChildren(unavailableNotice())
      }
    })
  }

  function unavailableNotice(){
    const p=el('p',shellText('dock.panelUnavailable'),'dock-panel-details')
    p.setAttribute('role','alert')
    return p
  }

  function setTabStash(tabId,targetArea,payload){
    if(tabId===conversationTab){
      dockUi.stashed[targetArea]=payload
      return
    }
    if(!dockUi.stashedByTab[tabId]){
      dockUi.stashedByTab[tabId]={
        right:{items:[],activeKey:''},
        bottom:{items:[],activeKey:''},
      }
    }
    dockUi.stashedByTab[tabId][targetArea]=payload
  }

  function getTabStash(tabId,targetArea){
    if(tabId===conversationTab)return dockUi.stashed[targetArea]
    return dockUi.stashedByTab[tabId]?.[targetArea]??null
  }

  function stashAndCollapseActiveTabArea(targetArea){
    const activeTabId=layout.active||conversationTab
    const activeTab=layout.tabs.find(t=>t.id===activeTabId)
    const group=activeTab?.[targetArea]
    if(group?.panels?.length){
      const admittedItems=group.panels
        .filter(p=>signed.has(key(p)))
        .map(p=>({packageId:p.packageId,panelId:p.panelId}))
      const activePanel=group.panels.find(p=>p.instance===group.active)??group.panels[0]
      if(admittedItems.length){
        setTabStash(activeTabId,targetArea,{
          items:admittedItems,
          activeKey:activePanel?key(activePanel):'',
        })
      }
      if(dockUi.maximizedGroupId===group.id)dockUi.maximizedGroupId=''
      let next=layout
      for(const p of group.panels){
        next=closeWorkspacePanel(next,p.instance)||next
      }
      if(dockUi.emptyTabId===activeTabId){
        if(targetArea==='right')dockUi.emptyRight=false
        if(targetArea==='bottom')dockUi.emptyBottom=false
      }
      persistDockUi()
      apply(next)
      return
    }
    if(targetArea==='right'){
      if(dockUi.maximizedGroupId==='empty-slot-right')dockUi.maximizedGroupId=''
      if(dockUi.emptyTabId===activeTabId)dockUi.emptyRight=false
    }else if(targetArea==='bottom'){
      if(dockUi.maximizedGroupId==='empty-slot-bottom')dockUi.maximizedGroupId=''
      if(dockUi.emptyTabId===activeTabId)dockUi.emptyBottom=false
    }
    persistDockUi()
    render()
  }

  function toggleHomeArea(targetArea){
    if(targetArea!=='right'&&targetArea!=='bottom')return false
    moveHome()
    const activeTabId=layout.active||conversationTab
    const geom=computeHomeWorkbenchGeometry(
      layout,
      p=>signed.get(key(p))?.title,
      effectiveDockUiForActiveTab(),
    )
    const isOpen=targetArea==='right'?geom.rightOpen:geom.bottomOpen
    if(isOpen){
      stashAndCollapseActiveTabArea(targetArea)
      return false
    }

    // Restore stashed panels for this tab if still installed & enabled (and not currently the primary main view of this tab); otherwise open Empty-Pane Plugin Picker!
    const stashed=getTabStash(activeTabId,targetArea)
    const primaryPkg=geom.activePrimaryPackageId
    const validStashed=(stashed?.items||[]).filter(
      item=>signed.has(key(item))&&(!primaryPkg||item.packageId!==primaryPkg),
    )
    if(validStashed.length){
      let next=layout
      for(const item of validStashed){
        next=openWorkspacePanelInTabArea(next,item,crypto.randomUUID(),targetArea,null,activeTabId)||next
      }
      if(stashed.activeKey){
        const curTab=next.tabs.find(t=>t.id===activeTabId)
        const restoredActive=curTab?.[targetArea]?.panels?.find(p=>key(p)===stashed.activeKey)
        if(restoredActive){
          next=selectWorkspacePanel(next,restoredActive.instance)||next
        }
      }
      persistDockUi()
      apply(next)
      return true
    }

    if(dockUi.emptyTabId!==activeTabId){
      dockUi.emptyTabId=activeTabId
      dockUi.emptyRight=false
      dockUi.emptyBottom=false
      dockUi.emptyMainSplit=false
    }
    if(targetArea==='right')dockUi.emptyRight=true
    else dockUi.emptyBottom=true
    persistDockUi()
    render()
    return true
  }

  function emitHomeState(nextState){
    lastHomeState=nextState
    onHomeGeometryChange?.(nextState)
  }

  function discard(instance,item){
    clearTimeout(item.parkTimer)
    item.disposeRuntime()
    item.controller.dispose()
    item.node.remove()
    panels.delete(instance)
  }

  // Never detach a parked iframe. Removing it from the document destroys its context.
  function parkInactive(shown){
    const live=new Set(layout.tabs.flatMap(tabPanels).map(p=>p.instance))
    let warm=false
    for(const [instance,item] of panels){
      if(shown.has(instance)){
        clearTimeout(item.parkTimer)
        item.parkTimer=null
        item.node.hidden=false
        item.runtimeController?.setPresented(true)
        continue
      }
      const entry=item.activeEntry
      if(!live.has(instance)||!entry||!item.runtimeController||
        signed.get(key(entry))?.lease?.activation!==entry.lease?.activation||!signed.has(key(entry))){
        discard(instance,item)
        continue
      }
      const busy=item.runtimeController.isBusy()
      const idleMs=Math.max(0,Number(getIdleReleaseMs?.())||0)
      if(!busy&&(warm||idleMs<=0)){discard(instance,item);continue}
      warm ||= !busy
      item.node.hidden=true
      item.runtimeController.setPresented(false)
      if(!item.parkTimer){
        const waitMs=Math.max(1000,idleMs||20000)
        item.parkTimer=setTimeout(function release(){
          if(panels.get(instance)!==item||!item.node.hidden)return
          if(item.runtimeController?.isBusy())item.parkTimer=setTimeout(release,waitMs)
          else discard(instance,item)
        },waitMs)
      }
    }
  }

  function render(){
    if(!visible){
      primaryInstance=null
      onComposerChanged(composerView,false)
      cancelActivePointerDrag()
      tabsSlot.replaceChildren()
      parkInactive(new Set())
      frame.hidden=true
      homeTabBar.hidden=true
      for(const n of emptyLaunchers.values())n.remove()
      for(const n of splitterNodes.values())n.remove()
      emptyLaunchers.clear()
      splitterNodes.clear()
      syncRailActiveStates(null)
      emitHomeState({
        visible:false,
        onHomeTab:false,
        activePrimaryPackageId:null,
        isSoloSinglePane:false,
        rightOpen:false,
        bottomOpen:false,
        hasMaximizedPane:false,
        hasHomeTabBar:false,
        hasDockPanes:false,
        conversationRect:null,
      })
      return
    }

    const geom=computeHomeWorkbenchGeometry(
      layout,
      panel=>signed.get(key(panel))?.title,
      effectiveDockUiForActiveTab(),
    )
    latestGeom=geom
    onComposerChanged(composerView,Boolean(geom.onHomeTab&&geom.conversationRect))
    renderTabs(geom)
    syncRailActiveStates(geom)

    const groupCells=geom.panes.filter(cell=>cell.kind==='group')
    const emptyCells=geom.panes.filter(cell=>cell.kind==='empty')

    const shownInstances=new Set(groupCells.map(({active})=>active.instance))
    parkInactive(shownInstances)
    const hasHomeTabBar=renderHomeTabBar(geom)
    frame.hidden=!(geom.panes.length||hasHomeTabBar)

    const shownEmptyIds=new Set(emptyCells.map(c=>c.id))
    for(const [id,node] of emptyLaunchers){
      if(shownEmptyIds.has(id))continue
      node.remove()
      emptyLaunchers.delete(id)
    }

    const shownSplitIds=new Set(geom.splitters.map(s=>s.id))
    for(const [id,node] of splitterNodes){
      if(shownSplitIds.has(id))continue
      node.remove()
      splitterNodes.delete(id)
    }

    // Auxiliary frames never own the main page button, even on focus.
    primaryInstance=geom.onHomeTab?null:groupCells.find(cell=>cell.area==='main')?.active.instance
    emitHomeState({
      leftPanel:panels.get(primaryInstance)?.leftPanel,
      visible:true,
      onHomeTab:geom.onHomeTab,
      activePrimaryPackageId:geom.activePrimaryPackageId,
      isSoloSinglePane:geom.isSoloSinglePane,
      rightOpen:geom.rightOpen,
      bottomOpen:geom.bottomOpen,
      hasMaximizedPane:Boolean(geom.maximizedGroupId),
      hasHomeTabBar,
      hasDockPanes:geom.panes.length>0,
      conversationRect:geom.conversationRect,
    })

    if(!(geom.panes.length||hasHomeTabBar))return
    if(!frame.isConnected)area.append(frame)
    if(!geom.panes.length)return

    for(const cell of groupCells){
      const {active:panel,area:cellArea,x,y,width,height}=cell
      const entry=signed.get(key(panel))
      if(!entry)continue
      let mount=panels.get(panel.instance)
      if(!mount){
        mount=createPanel(panel)
        panels.set(panel.instance,mount)
        frame.append(mount.node)
      }
      mount.controller.select(panel.panelId,profileScope)
      mount.node.dataset.dockArea=cellArea
      mount.node.style.left=x+'%'
      mount.node.style.top=y+'%'
      mount.node.style.width=width+'%'
      mount.node.style.height=height+'%'
      updatePanelHeaderControls(mount,cell,geom)

      if(entry.delivery==='author-runtime-v1'){
        mount.details.remove()
        mountRuntimeDockPanel(mount,entry)
      }else{
        mount.disposeRuntime()
        mount.heading.textContent=entry.title
        mount.version.textContent=shellText('dock.versionPrefix',{version:entry.version})
        mount.body.hidden=entry.body===undefined
        mount.body.textContent=entry.body??''
        if(mount.actionEntry!==entry){
          mount.actionEntry=entry
          const buttons=(entry.actions??[]).map(action=>{
            const control=button(action.title,()=>runAction({...entry.lease,id:action.id},()=>control.isConnected))
            return control
          })
          mount.actions.replaceChildren(...buttons)
          if(buttons.length)mount.details.append(mount.actions)
          else mount.actions.remove()
        }
      }
    }

    for(const emptyCell of emptyCells){
      createOrUpdateEmptyLauncher(emptyCell)
    }

    for(const splitSpec of geom.splitters){
      bindSplitter(splitSpec)
    }
  }

  document.addEventListener('click',ev=>{
    if(!openAddPopoverGroupId)return
    if(!ev.target?.closest?.('.dock-add-popover, .dock-pane-tabs')) {
      openAddPopoverGroupId=''
      render()
    }
  })

  function registerProjection(result){
    hasMarket=result.some(panel=>panel.surface==='market'&&panel.dockable===false)
    const grouped=new Map()
    for(const panel of result){
      if(panel.kind==='action'||panel.kind==='composer'||panel.dockable===false)continue
      if(!grouped.has(panel.packageId))grouped.set(panel.packageId,[])
      grouped.get(panel.packageId).push(panel)
    }
    const available=new Map(),nextSettings=new Map(),nextSubTabs=new Map(),packages=new Set()
    for(const packageId of registered)if(!grouped.has(packageId))registry.unregister(packageId)
    for(const [packageId,entries] of grouped){
      try{
        registry.register(packageId,entries.map(({panelId,title,kind})=>({
          contract:1,packageId,pageId:panelId,title,icon:'plug',entry:'views/text',
          permissions:[],workspaces:'all',
          ...(kind==='settings'?{settings:[{key:panelId,title}]}:{}),
        })))
        packages.add(packageId)
        for(const panel of entries){
          if(panel.kind==='settings')nextSettings.set(panel.panelId,panel)
          else if(panel.kind==='conversation-tab')nextSubTabs.set(key(panel),panel)
          else if(panel.dockable??(!panel.kind||panel.kind==='panel'))available.set(key(panel),panel)
        }
      }catch{registry.unregister(packageId)}
    }
    registered=packages
    signed=available
    subTabs=nextSubTabs
    const changed=JSON.stringify([...settings.values()])!==JSON.stringify([...nextSettings.values()])
    settings=nextSettings
    composerView=result.find(row=>row.kind==='composer')
    onMarketChanged?.(hasMarket)
    if(changed)onSettingsChanged()
    onActionsChanged(result.filter(row=>row.kind==='action'))
    onPlacementsChanged?.(buildPlacementCatalog())
  }

  const DOCK_ID_RE=/^[a-z0-9][a-z0-9._-]{0,127}$/
  const isDockId=v=>typeof v==='string'&&DOCK_ID_RE.test(v)

  function serializeHomeNodeForPreset(node){
    if(!node||typeof node!=='object')return null
    if(node.kind==='split'){
      return {
        kind:'split',
        axis:node.axis==='vertical'?'vertical':'horizontal',
        ratio:clamp(Number.isFinite(node.ratio)?node.ratio:0.5,0.15,0.85),
        first:serializeHomeNodeForPreset(node.first),
        second:serializeHomeNodeForPreset(node.second),
      }
    }
    if(node.kind==='group'){
      return {
        kind:'group',
        id:node.id,
        active:node.active,
        panels:(node.panels||[]).map(p=>{
          if(p.instance===conversationTab){
            return {instance:conversationTab,packageId:'desktop.builtin.conversation',panelId:conversationTab}
          }
          const entry=signed.get(key(p))
          return {
            instance:p.instance,
            packageId:p.packageId,
            rawPackageId:entry?.rawPackageId??p.packageId,
            panelId:p.panelId,
            title:entry?.title??p.panelId,
          }
        }),
      }
    }
    return null
  }

  function serializeHomeTabForPreset(tab){
    if(!tab)return null
    const out={
      id:conversationTab,
      main:serializeHomeNodeForPreset(tab.main),
    }
    if(tab.right?.panels?.length)out.right=serializeHomeNodeForPreset(tab.right)
    if(tab.bottom?.panels?.length)out.bottom=serializeHomeNodeForPreset(tab.bottom)
    return out
  }

  function resolvePresetPanelSpec(spec){
    if(!spec||typeof spec!=='object')return null
    if(spec.instance===conversationTab||spec.packageId==='desktop.builtin.conversation'){
      return {isConversation:true,packageId:'desktop.builtin.conversation',panelId:conversationTab}
    }
    const rawPkg=typeof spec.rawPackageId==='string'&&spec.rawPackageId.trim()?spec.rawPackageId.trim():''
    const pkg=typeof spec.packageId==='string'&&spec.packageId.trim()?spec.packageId.trim():rawPkg
    const pnl=typeof spec.panelId==='string'&&spec.panelId.trim()?spec.panelId.trim():''
    if(pkg&&pnl&&signed.has(key({packageId:pkg,panelId:pnl}))){
      const exact=signed.get(key({packageId:pkg,panelId:pnl}))
      if(exact?.dockable!==false)return {packageId:exact.packageId,panelId:exact.panelId}
    }
    const targetRaw=rawPkg||pkg
    if(targetRaw&&signed.size>0){
      const candidates=[...signed.values()].filter(p=>
        p.dockable!==false&&(p.rawPackageId===targetRaw||p.packageId===targetRaw),
      )
      const matched=(pnl&&candidates.find(p=>p.panelId===pnl))||candidates[0]
      if(matched)return {packageId:matched.packageId,panelId:matched.panelId}
      return {skipped:targetRaw}
    }
    if(signed.size===0&&isDockId(pkg)&&isDockId(pnl)){
      return {packageId:pkg,panelId:pnl}
    }
    return targetRaw?{skipped:targetRaw}:null
  }

  function buildResolvedHomeTab(inputHome,reservedGroupIds,reservedInstances){
    const placedKeys=new Set()
    const skippedSet=new Set()
    let hasConv=false

    const allocGroupId=preferred=>{
      const base=isDockId(preferred)&&!reservedGroupIds.has(preferred)?preferred:'home-grp-'+crypto.randomUUID().slice(0,8)
      let candidate=base
      while(reservedGroupIds.has(candidate)){
        candidate='home-grp-'+crypto.randomUUID().slice(0,8)
      }
      reservedGroupIds.add(candidate)
      return candidate
    }

    const allocInstance=preferred=>{
      let candidate=isDockId(preferred)&&preferred!==conversationTab&&!reservedInstances.has(preferred)
        ?preferred
        :crypto.randomUUID()
      while(reservedInstances.has(candidate)||candidate===conversationTab){
        candidate=crypto.randomUUID()
      }
      reservedInstances.add(candidate)
      return candidate
    }

    const resolvePanelsList=(specs=[])=>{
      const out=[]
      for(const spec of Array.isArray(specs)?specs:[]){
        const res=resolvePresetPanelSpec(spec)
        if(!res)continue
        if(res.skipped){
          skippedSet.add(res.skipped)
          continue
        }
        if(res.isConversation){
          if(hasConv)continue
          hasConv=true
          reservedInstances.add(conversationTab)
          out.push({
            instance:conversationTab,
            packageId:'desktop.builtin.conversation',
            panelId:conversationTab,
          })
          continue
        }
        const pk=key(res)
        if(placedKeys.has(pk))continue
        placedKeys.add(pk)
        out.push({
          instance:allocInstance(spec.instance),
          packageId:res.packageId,
          panelId:res.panelId,
        })
      }
      return out
    }

    const resolveGroupNode=(groupNode,fallbackId)=>{
      if(!groupNode||typeof groupNode!=='object')return null
      const panels=resolvePanelsList(groupNode.panels)
      if(!panels.length)return null
      const id=allocGroupId(groupNode.id||fallbackId)
      const activeHit=panels.find(p=>p.instance===groupNode.active)
        ||panels.find(p=>groupNode.activePanelId&&p.panelId===groupNode.activePanelId)
        ||panels[0]
      return {
        kind:'group',
        id,
        active:activeHit.instance,
        panels,
      }
    }

    const resolveMainTree=node=>{
      if(!node||typeof node!=='object')return null
      if(node.kind==='split'){
        const first=resolveMainTree(node.first)
        const second=resolveMainTree(node.second)
        if(first&&second){
          return {
            kind:'split',
            axis:node.axis==='vertical'?'vertical':'horizontal',
            ratio:clamp(Number.isFinite(node.ratio)?node.ratio:0.5,0.15,0.85),
            first,
            second,
          }
        }
        return first||second
      }
      if(node.kind==='group'){
        return resolveGroupNode(node,'conversation-main')
      }
      return null
    }

    let main=null
    let right=null
    let bottom=null

    if(inputHome&&typeof inputHome==='object'){
      if(inputHome.main){
        main=resolveMainTree(inputHome.main)
      }else if(Array.isArray(inputHome.mainExtraPanels)){
        const extra=resolvePanelsList(inputHome.mainExtraPanels)
        hasConv=true
        reservedInstances.add(conversationTab)
        const convGroup={
          kind:'group',
          id:allocGroupId('conversation-main'),
          active:conversationTab,
          panels:[{instance:conversationTab,packageId:'desktop.builtin.conversation',panelId:conversationTab}],
        }
        if(extra.length){
          const extraGroup={
            kind:'group',
            id:allocGroupId('home-main-split'),
            active:extra[0].instance,
            panels:extra,
          }
          main={
            kind:'split',
            axis:inputHome.mainSplitAxis==='vertical'?'vertical':'horizontal',
            ratio:clamp(Number.isFinite(inputHome.mainSplitRatio)?inputHome.mainSplitRatio:0.52,0.15,0.85),
            first:convGroup,
            second:extraGroup,
          }
        }else{
          main=convGroup
        }
      }
      if(inputHome.right){
        right=resolveGroupNode(inputHome.right,'home-right')
      }else if(Array.isArray(inputHome.rightPanels)){
        right=resolveGroupNode({id:'home-right',panels:inputHome.rightPanels,activePanelId:inputHome.rightActivePanelId},'home-right')
      }
      if(inputHome.bottom){
        bottom=resolveGroupNode(inputHome.bottom,'home-bottom')
      }else if(Array.isArray(inputHome.bottomPanels)){
        bottom=resolveGroupNode({id:'home-bottom',panels:inputHome.bottomPanels,activePanelId:inputHome.bottomActivePanelId},'home-bottom')
      }
    }

    if(!main){
      hasConv=true
      reservedInstances.add(conversationTab)
      main={
        kind:'group',
        id:allocGroupId('conversation-main'),
        active:conversationTab,
        panels:[{instance:conversationTab,packageId:'desktop.builtin.conversation',panelId:conversationTab}],
      }
    }else if(!hasConv){
      reservedInstances.add(conversationTab)
      let lead=main
      while(lead.kind==='split')lead=lead.first
      lead.panels.unshift({instance:conversationTab,packageId:'desktop.builtin.conversation',panelId:conversationTab})
      if(!lead.active)lead.active=conversationTab
    }

    const homeTab={
      id:conversationTab,
      main,
      ...(right?{right}:{}),
      ...(bottom?{bottom}:{}),
    }
    return {homeTab,placedKeys,skippedPackages:[...skippedSet]}
  }

  function applyPluginPlacementsSnapshot(payload={}){
    if(!payload||typeof payload!=='object')return buildPlacementCatalog()
    if(payload.resetPlacements===true||payload.reset===true){
      resetAllPluginPlacements()
    }
    const rawPlacements=payload.placements
    if(rawPlacements&&typeof rawPlacements==='object'){
      const catalog=buildPlacementCatalog()
      const resolveKey=rawKey=>{
        const clean=String(rawKey||'').trim()
        if(!clean)return ''
        const hit=catalog.find(it=>it.packageKey===clean||it.rawPackageId===clean||it.packageId===clean)
        return hit?hit.packageKey:clean
      }
      if(Array.isArray(rawPlacements)){
        for(const entry of rawPlacements){
          if(!entry||typeof entry!=='object')continue
          const targetKey=resolveKey(entry.packageKey||entry.rawPackageId||entry.packageId)
          if(targetKey)updatePluginPlacementOverride(targetKey,entry)
        }
      }else{
        for(const [k,patch] of Object.entries(rawPlacements)){
          const targetKey=resolveKey(k)
          if(targetKey&&patch&&typeof patch==='object')updatePluginPlacementOverride(targetKey,patch)
        }
      }
    }
    return buildPlacementCatalog()
  }

  function getPresetSnapshot(){
    const rawHome=layout.tabs.find(t=>t.id===conversationTab)||null
    const homeSlice=tabUi(conversationTab)
    const catalog=buildPlacementCatalog()
    return {
      homeOnlySupported:true,
      homeTab:serializeHomeTabForPreset(rawHome),
      layout:JSON.parse(JSON.stringify(layout)),
      ui:{
        rightRatio:homeSlice.rightRatio,
        bottomRatio:homeSlice.bottomRatio,
        maximizedGroupId:homeSlice.maximizedGroupId,
      },
      placements:catalog.map(item=>({
        packageKey:item.packageKey,
        rawPackageId:item.rawPackageId,
        packageId:item.packageId,
        panelId:item.panelId,
        title:item.title,
        packageTitle:item.packageTitle,
        version:item.version,
        hasPanel:item.hasPanel,
        hasConversationTab:item.hasConversationTab,
        hasConversationSettings:item.hasConversationSettings,
        convMode:item.convMode,
        showInDock:item.showInDock,
        order:item.order,
        isCustomized:item.isCustomized,
      })),
      availablePanels:[...signed.values()].filter(p=>p.dockable!==false).map(p=>({
        packageId:p.packageId,
        rawPackageId:p.rawPackageId??p.packageId,
        panelId:p.panelId,
        contributionId:p.contributionId??null,
        title:p.title,
        version:p.version,
        railTitle:p.railTitle??null,
      })),
    }
  }

  function applyPresetSnapshot(preset){
    if(!preset||typeof preset!=='object')throw Error('invalid dock preset payload')
    if(preset.resetPlacements===true||preset.placements!==undefined){
      applyPluginPlacementsSnapshot(preset)
    }
    const isHomeScoped=preset.homeOnly===true||preset.homeTab!==undefined
    const applyUiSlice=slice=>{
      if(preset.ui&&typeof preset.ui==='object'){
        if(Number.isFinite(preset.ui.rightRatio)){
          slice.rightRatio=clamp(preset.ui.rightRatio,0.18,0.72)
        }
        if(Number.isFinite(preset.ui.bottomRatio)){
          slice.bottomRatio=clamp(preset.ui.bottomRatio,0.18,0.68)
        }
        if(typeof preset.ui.maximizedGroupId==='string'){
          slice.maximizedGroupId=preset.ui.maximizedGroupId.slice(0,128)
        }else{
          slice.maximizedGroupId=''
        }
      }else{
        slice.maximizedGroupId=''
      }
    }
    if(isHomeScoped){
      applyUiSlice(tabUi(conversationTab))
      if(dockUi.emptyTabId===conversationTab)clearTransientEmptySlots()
    }else{
      if(preset.uiByTab&&typeof preset.uiByTab==='object'){
        for(const [id,rawSlice] of Object.entries(preset.uiByTab).slice(0,16)){
          if(id&&rawSlice&&typeof rawSlice==='object')dockUi.uiByTab[id]=sanitizeTabUiSlice(rawSlice)
        }
      }
      applyUiSlice(tabUi(conversationTab))
      clearTransientEmptySlots()
    }

    let skippedPackages=[]
    if(isHomeScoped){
      dockUi.stashed={right:{items:[],activeKey:''},bottom:{items:[],activeKey:''}}
      if(dockUi.stashedByTab)delete dockUi.stashedByTab[conversationTab]
      persistDockUi()

      const sourceHome=preset.homeTab??preset.layout?.tabs?.find?.(t=>t?.id===conversationTab)??null
      const reservedGroupIds=new Set()
      const reservedInstances=new Set()
      const collectGroupIds=node=>{
        if(!node)return
        if(node.kind==='split'){collectGroupIds(node.first);collectGroupIds(node.second);return}
        if(node.kind==='group'){
          reservedGroupIds.add(node.id)
          for(const p of node.panels||[])reservedInstances.add(p.instance)
        }
      }
      for(const t of layout.tabs){
        if(t.id===conversationTab)continue
        collectGroupIds(t.main)
        if(t.right)collectGroupIds(t.right)
        if(t.bottom)collectGroupIds(t.bottom)
      }

      const resolved=buildResolvedHomeTab(sourceHome,reservedGroupIds,reservedInstances)
      skippedPackages=resolved.skippedPackages

      // Evict only panels now docked onto Home from non-Home tabs to satisfy global panelKey uniqueness,
      // leaving all unrelated non-Home pages/tabs 100% untouched.
      let staged=layout
      for(const t of staged.tabs){
        if(t.id===conversationTab)continue
        for(const p of tabPanels(t)){
          if(resolved.placedKeys.has(key(p))){
            staged=closeWorkspacePanel(staged,p.instance)||staged
          }
        }
      }
      const nextTabs=staged.tabs.some(t=>t.id===conversationTab)
        ?staged.tabs.map(t=>t.id===conversationTab?resolved.homeTab:t)
        :[resolved.homeTab,...staged.tabs]
      const focusHome=preset.focusHome!==false
      const targetActive=focusHome||!nextTabs.some(t=>t.id===staged.active)?conversationTab:staged.active
      const recovered=recoverWorkspaceDock({
        version:1,
        active:targetActive,
        tabs:nextTabs,
      })
      apply(recovered)
      if(focusHome)moveHome()
    }else if(preset.layout!==undefined){
      persistDockUi()
      const recovered=recoverWorkspaceDock(preset.layout)
      apply(recovered)
    }else{
      persistDockUi()
      render()
    }
    return {...getPresetSnapshot(),skippedPackages}
  }

  function selectHome({fromOverlay=false}={}){
    openAddPopoverGroupId=''
    if(fromOverlay||layout.active!==conversationTab){
      if(dockUi.emptyTabId&&dockUi.emptyTabId!==conversationTab){
        clearTransientEmptySlots()
      }
      if(layout.active!==conversationTab){
        apply(selectWorkspaceTab(layout,conversationTab)||layout)
      }else{
        render()
      }
      return
    }
    // Already viewing Home and clicked Home rail button again:
    // focus Home's conversation tab WITHOUT collapsing maximized multi-tab layout or resetting split ratios.
    const convLoc=findWorkspacePanelLocation(layout,conversationTab)
    const homeSlice=tabUi(conversationTab)
    if(convLoc&&homeSlice.maximizedGroupId&&homeSlice.maximizedGroupId!==convLoc.groupId){
      homeSlice.maximizedGroupId=convLoc.groupId
      persistDockUi()
    }
    const next=selectWorkspacePanel(layout,conversationTab)
    if(next)apply(next)
    else render()
  }

  async function refresh(){
    const current=++generation
    try{
      const result=await bridge.dockContributions()
      if(current!==generation)return
      registerProjection(result)
    }catch{
      if(current!==generation)return
      registerProjection([])
    }
    createRail()
    render()
  }
  subscribePluginPlacements(()=>{
    render()
    onPlacementsChanged?.(buildPlacementCatalog())
  })
  bridge.onDockChanged(()=>{void refresh()})
  void refresh()
  return {
    setVisible(value){visible=value;render()},
    selectHome,
    toggleHomeArea,
    getHomeState:()=>lastHomeState,
    getPresetSnapshot,
    applyPresetSnapshot,
    applyPluginPlacementsSnapshot,
    getPlacementCatalog:()=>buildPlacementCatalog(),
    resolvePlacementTarget(packageKey){
      return buildPlacementCatalog().find(item=>item.packageKey===packageKey||item.packageId===packageKey)||null
    },
    updatePlacement(packageKey,patch){
      updatePluginPlacementOverride(packageKey,patch)
      return buildPlacementCatalog()
    },
    resetPlacements(){
      resetAllPluginPlacements()
      return buildPlacementCatalog()
    },
    popOutToDock(packageKey,targetArea='right'){
      const hit=buildPlacementCatalog().find(item=>item.packageKey===packageKey||item.packageId===packageKey)
      if(!hit?.panelId)return false
      openPanelInActiveTab({packageId:hit.packageId,panelId:hit.panelId},targetArea==='bottom'?'bottom':'right')
      return true
    },
    settings(){return registry.registeredSettings(profileScope).map(({key:k})=>settings.get(k))},
    open(packageId,panelId){
      const panel=signed.get(key({packageId,panelId}))
      if(panel)openPanelSmart(panel)
    },
    openProjectedPackage(projectedPackageId){
      const matches=p=>p?.packageId===projectedPackageId||p?.rawPackageId===projectedPackageId
      const firstPanel=[...signed.values()].find(matches)
      if(firstPanel){
        openPanelSmart(firstPanel)
        return {kind:'panel',panelId:firstPanel.panelId}
      }
      const firstSetting=registry.registeredSettings(profileScope)
        .map(({key:k})=>settings.get(k))
        .find(matches)
      if(firstSetting)return {kind:'settings',panelId:firstSetting.panelId}
      if(matches(composerView))return {kind:'composer'}
      return null
    },
  }
}
