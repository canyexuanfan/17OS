import {
  closeWorkspacePanel,
  closeWorkspaceTab,
  computeHomeWorkbenchGeometry,
  conversationTab,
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

function initialDockUi(){
  const base={
    rightRatio:0.34,
    bottomRatio:0.32,
    maximizedGroupId:'',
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
    const raw=localStorage.getItem(uiStorageKey)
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
    return {
      rightRatio:clamp(Number.isFinite(parsed.rightRatio)?parsed.rightRatio:0.34,0.18,0.72),
      bottomRatio:clamp(Number.isFinite(parsed.bottomRatio)?parsed.bottomRatio:0.32,0.18,0.68),
      maximizedGroupId:typeof parsed.maximizedGroupId==='string'?parsed.maximizedGroupId.slice(0,128):'',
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
  onMarketChanged,
  onSettingsChanged,
  onActionsChanged,
  onComposerChanged,
  onHomeGeometryChange=null,
  runAction,
  getAppearance=null,
  recordNotice=null,
  onToggleRail=null,
  button,
  el,
}){
  const tabsSlot=document.querySelector('[data-slot=top]')
  const railSlot=document.querySelector('[data-slot=left]')
  const marketSlot=document.querySelector('#rail-market-slot')
  const frame=el('section',undefined,'workspace-dock')
  const panels=new Map()
  const emptyLaunchers=new Map()
  const splitterNodes=new Map()
  const registry=new CentralPageRegistry()
  let registered=new Set()
  let layout=initialLayout()
  let dockUi=initialDockUi()
  let signed=new Map()
  let settings=new Map()
  let composerView
  let hasMarket=false
  let visible=true
  let generation=0
  let openAddPopoverGroupId=''
  let activePointerDrag=null
  let suppressTabClickUntil=0
  let latestGeom=null
  let lastHomeState={
    visible:true,
    onHomeTab:true,
    activePrimaryPackageId:null,
    isSoloSinglePane:false,
    rightOpen:false,
    bottomOpen:false,
    hasMaximizedPane:false,
    hasDockPanes:false,
    conversationRect:{x:0,y:0,width:100,height:100},
  }

  function effectiveDockUiForActiveTab(){
    const sameTab=dockUi.emptyTabId===layout.active
    return {
      rightRatio:dockUi.rightRatio,
      bottomRatio:dockUi.bottomRatio,
      maximizedGroupId:dockUi.maximizedGroupId,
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

  function persistDockUi(){
    try{
      localStorage.setItem(uiStorageKey,JSON.stringify({
        rightRatio:dockUi.rightRatio,
        bottomRatio:dockUi.bottomRatio,
        maximizedGroupId:dockUi.maximizedGroupId,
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
    layout=next
    persistLayout()
    render()
    return true
  }

  function openTopLevelPanel({packageId,panelId}){
    moveHome()
    dockUi.maximizedGroupId=''
    clearTransientEmptySlots()
    persistDockUi()
    apply(openWorkspacePanel(layout,{packageId,panelId},crypto.randomUUID()))
  }

  function openPanelInActiveTab({packageId,panelId},targetArea='right',targetGroupId=null){
    moveHome()
    const targetTabId=layout.active||conversationTab
    if(dockUi.emptyTabId===targetTabId){
      if(targetArea==='right')dockUi.emptyRight=false
      if(targetArea==='bottom')dockUi.emptyBottom=false
      if(targetArea==='main')dockUi.emptyMainSplit=false
    }
    persistDockUi()
    const next=openWorkspacePanelInTabArea(
      layout,
      {packageId,panelId},
      crypto.randomUUID(),
      targetArea,
      targetGroupId,
      targetTabId,
    )
    if(next)apply(next)
    else render()
  }

  function openPanelSmart(entry){
    if(!entry)return
    if(entry.railTitle||entry.tabTitle){
      openTopLevelPanel(entry)
    }else{
      openPanelInActiveTab(entry,'right')
    }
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
    const nonHomeTabs=view.tabs.filter(t=>t.id!==conversationTab)
    // Single-Page Clean Stage: when 0 plugin tabs are open, or only 1 rail-backed plugin page is open
    // (already directly reachable & highlighted on the left navigation rail alongside Home), do not show redundant top tabs.
    if(!destinations.length&&(nonHomeTabs.length===0||(nonHomeTabs.length===1&&isRailBackedTab(nonHomeTabs[0].id)))){
      return
    }
    const nav=el('nav',undefined,'dock-tab-list')
    nav.setAttribute('role','tablist')
    nav.setAttribute('aria-label',shellText('dock.tabsAria'))
    const focusActive=()=>tabsSlot.querySelector('[aria-selected=true]')?.focus()
    for(const [index,{id,label}] of view.tabs.entries()){
      const active=id===view.active
      const tabText=label??shellText('dock.homeTab')
      const tab=button(tabText,()=>{apply(selectWorkspaceTab(layout,id));focusActive()},tabText)
      tab.setAttribute('role','tab')
      tab.setAttribute('aria-controls','active-surface')
      tab.setAttribute('aria-selected',String(active))
      tab.tabIndex=active?0:-1
      tab.addEventListener('keydown',event=>{
        if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.ctrlKey||event.metaKey)return
        if(event.key==='Delete'&&id!==conversationTab){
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
          const next=event.key==='Home'?0:event.key==='End'?view.tabs.length-1:
            (index+offset+view.tabs.length)%view.tabs.length
          apply(selectWorkspaceTab(layout,view.tabs[next].id))
        }
        focusActive()
      })
      nav.append(tab)
      if(id!==conversationTab){
        const closeTip=shellText('dock.closeGlobalTab',{label:tabText})
        const closeBtn=button('×',()=>{apply(closeWorkspaceTab(layout,id));focusActive()},closeTip)
        closeBtn.setAttribute('aria-label',closeTip)
        nav.append(closeBtn)
      }
    }
    tabsSlot.append(nav)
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

  function workbenchPanelCandidates(forTabId=layout.active){
    const onHome=forTabId===conversationTab
    const activeTab=layout.tabs.find(t=>t.id===forTabId)
    let primaryPkg=null
    if(!onHome&&activeTab){
      let leadGroup=activeTab.main
      while(leadGroup&&leadGroup.kind==='split')leadGroup=leadGroup.first
      primaryPkg=leadGroup?.panels?.[0]?.packageId??null
    }
    const list=[...signed.values()].filter(item=>{
      if(item.packageId==='shiqi.marketplace')return false
      // On Home, shiqi.conversation is already the primary #ambient-zero stage; on professional plugin pages, expose it so Agent can be summoned in any pane!
      if(onHome&&item.rawPackageId==='shiqi.conversation')return false
      if(primaryPkg&&item.packageId===primaryPkg)return false
      return true
    })
    list.sort((a,b)=>{
      const aConv=a.rawPackageId==='shiqi.conversation'?0:1
      const bConv=b.rawPackageId==='shiqi.conversation'?0:1
      if(aConv!==bConv)return aConv-bConv
      const aTerm=a.rawPackageId==='shiqi.terminal'?0:1
      const bTerm=b.rawPackageId==='shiqi.terminal'?0:1
      if(aTerm!==bTerm)return aTerm-bTerm
      return 0
    })
    return list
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

    // 1. Top titlebar / upper lip -> promote to independent global tab
    if(relY<0||(relY<=7&&relX>=12&&relX<=88)){
      const activeTab=layout.tabs.find(t=>t.id===layout.active)
      const totalPanelsInTab=activeTab
        ?(geom?.onHomeTab?1:0)+(geom?.panes?.reduce((n,c)=>n+(c.panels?.length||0),0)||0)
        :1
      if(geom?.onHomeTab||totalPanelsInTab>1){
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
    for(const item of choices){
      const itemEntry=signed.get(key(item))
      const itemTitle=itemEntry?.title??item.panelId
      const isActive=item.instance===panel.instance
      const chip=el('div',undefined,'dock-pane-tab-chip'+(isActive?' is-active':''))

      const tabBtn=el('button',undefined,'dock-pane-tab-btn')
      tabBtn.type='button'
      tabBtn.title=shellText('dock.dragTabTip',{title:itemTitle})
      tabBtn.setAttribute('aria-label',itemTitle)
      tabBtn.append(panelIconSvg(itemEntry),el('span',itemTitle,'dock-pane-tab-label'))
      tabBtn.addEventListener('click',ev=>{
        if(performance.now()<suppressTabClickUntil){
          ev.preventDefault()
          return
        }
        openAddPopoverGroupId=''
        if(!isActive)apply(selectWorkspacePanel(layout,item.instance))
      })
      bindPointerDockDrag(tabBtn,()=>({
        instance:item.instance,
        title:itemTitle,
        entry:itemEntry,
        sourceGroupId:groupId,
        sourceArea:cellArea,
        sourceCount:choices.length,
      }))

      const closeTabTip=shellText('dock.closeTabTip',{title:itemTitle})
      const closeTabBtn=el('button',undefined,'dock-pane-tab-close')
      closeTabBtn.type='button'
      closeTabBtn.title=closeTabTip
      closeTabBtn.setAttribute('aria-label',closeTabTip)
      closeTabBtn.append(dockSvg('close'))
      closeTabBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        openAddPopoverGroupId=''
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

      chip.append(tabBtn,closeTabBtn)
      mount.tabsStrip.append(chip)
    }

    const addTabBtn=iconBtn(
      'plus',
      shellText('dock.addTabTip'),
      ev=>{
        ev.stopPropagation()
        openAddPopoverGroupId=openAddPopoverGroupId===groupId?'':groupId
        render()
      },
      openAddPopoverGroupId===groupId?'is-active':'',
    )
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
    if(onHome||(geom?.panes?.length||0)>1||choices.length>1){
      mount.actionsBar.append(iconBtn('moveTab',shellText('dock.moveTabTip'),()=>{
        openAddPopoverGroupId=''
        dockUi.maximizedGroupId=''
        persistDockUi()
        apply(moveWorkspacePanel(layout,panel.instance,'tab'))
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
        hostSurface:'dock-pane',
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

  function render(){
    if(!visible){
      cancelActivePointerDrag()
      tabsSlot.replaceChildren()
      frame.remove()
      for(const item of panels.values()){
        item.disposeRuntime?.()
        item.controller.dispose()
      }
      panels.clear()
      emptyLaunchers.clear()
      splitterNodes.clear()
      frame.replaceChildren()
      syncRailActiveStates(null)
      emitHomeState({
        visible:false,
        onHomeTab:false,
        activePrimaryPackageId:null,
        isSoloSinglePane:false,
        rightOpen:false,
        bottomOpen:false,
        hasMaximizedPane:false,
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
    renderTabs(geom)
    syncRailActiveStates(geom)

    const groupCells=geom.panes.filter(cell=>cell.kind==='group')
    const emptyCells=geom.panes.filter(cell=>cell.kind==='empty')

    const shownInstances=new Set(groupCells.map(({active})=>active.instance))
    for(const [instance,item] of panels){
      if(shownInstances.has(instance))continue
      item.disposeRuntime?.()
      item.controller.dispose()
      item.node.remove()
      panels.delete(instance)
    }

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

    emitHomeState({
      visible:true,
      onHomeTab:geom.onHomeTab,
      activePrimaryPackageId:geom.activePrimaryPackageId,
      isSoloSinglePane:geom.isSoloSinglePane,
      rightOpen:geom.rightOpen,
      bottomOpen:geom.bottomOpen,
      hasMaximizedPane:Boolean(geom.maximizedGroupId),
      hasDockPanes:geom.panes.length>0,
      conversationRect:geom.conversationRect,
    })

    if(!geom.panes.length){
      frame.remove()
      return
    }
    if(!frame.isConnected)area.append(frame)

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
    hasMarket=result.some(panel=>panel.packageId==='shiqi.marketplace')
    const grouped=new Map()
    for(const panel of result){
      if(panel.kind==='action'||panel.kind==='composer'||panel.packageId==='shiqi.marketplace')continue
      if(!grouped.has(panel.packageId))grouped.set(panel.packageId,[])
      grouped.get(panel.packageId).push(panel)
    }
    const available=new Map(),nextSettings=new Map(),packages=new Set()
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
          else available.set(key(panel),panel)
        }
      }catch{registry.unregister(packageId)}
    }
    registered=packages
    signed=available
    const changed=JSON.stringify([...settings.values()])!==JSON.stringify([...nextSettings.values()])
    settings=nextSettings
    composerView=result.find(row=>row.kind==='composer')
    onMarketChanged?.(hasMarket)
    if(changed)onSettingsChanged()
    onActionsChanged(result.filter(row=>row.kind==='action'))
    onComposerChanged(composerView)
  }

  function getPresetSnapshot(){
    return {
      layout:JSON.parse(JSON.stringify(layout)),
      ui:{
        rightRatio:dockUi.rightRatio,
        bottomRatio:dockUi.bottomRatio,
        maximizedGroupId:dockUi.maximizedGroupId,
      },
      availablePanels:workbenchPanelCandidates(layout.active).map(p=>({
        packageId:p.packageId,
        rawPackageId:p.rawPackageId??p.packageId,
        panelId:p.panelId,
        contributionId:p.contributionId??null,
        title:p.title,
        version:p.version,
      })),
    }
  }

  function applyPresetSnapshot(preset){
    if(!preset||typeof preset!=='object')throw Error('invalid dock preset payload')
    if(preset.ui&&typeof preset.ui==='object'){
      if(Number.isFinite(preset.ui.rightRatio)){
        dockUi.rightRatio=clamp(preset.ui.rightRatio,0.18,0.72)
      }
      if(Number.isFinite(preset.ui.bottomRatio)){
        dockUi.bottomRatio=clamp(preset.ui.bottomRatio,0.18,0.68)
      }
      if(typeof preset.ui.maximizedGroupId==='string'){
        dockUi.maximizedGroupId=preset.ui.maximizedGroupId.slice(0,128)
      }
    }
    clearTransientEmptySlots()
    persistDockUi()
    if(preset.layout!==undefined){
      const recovered=recoverWorkspaceDock(preset.layout)
      apply(recovered)
    }else{
      render()
    }
    return getPresetSnapshot()
  }

  function selectHome(){
    dockUi.maximizedGroupId=''
    clearTransientEmptySlots()
    persistDockUi()
    if(layout.active!==conversationTab){
      apply(selectWorkspaceTab(layout,conversationTab)||layout)
    }else{
      render()
    }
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
  bridge.onDockChanged(()=>{void refresh()})
  void refresh()
  return {
    setVisible(value){visible=value;render()},
    selectHome,
    toggleHomeArea,
    getHomeState:()=>lastHomeState,
    getPresetSnapshot,
    applyPresetSnapshot,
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
