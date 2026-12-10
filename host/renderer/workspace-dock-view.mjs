import {
  closeWorkspacePanel,closeWorkspaceTab,conversationTab,isConversation,moveWorkspacePanel,
  openWorkspacePanel,panelLocations,recoverWorkspaceDock,reorderWorkspaceTab,
  selectWorkspacePanel,selectWorkspaceTab,workspaceDockPresentation,
} from './workspace-dock-model.mjs'
import {CentralPageRegistry,PageLifecycleController} from './central-pages.mjs'

const storageKey='s17.shell.dock.v1'
const profileScope='user'
const dragType='application/x-shiqi-dock-panel'
const destination={tab:'独立标签',main:'主区分栏',right:'右栏',bottom:'底栏'}
const key=panel=>panel.packageId+':'+panel.panelId

function initialLayout(){
  try{
    const saved=localStorage.getItem(storageKey)
    if(saved&&saved.length<=65536)return recoverWorkspaceDock(JSON.parse(saved))
  }catch{}
  return recoverWorkspaceDock(null)
}

export function createWorkspaceDock({bridge,area,moveHome,openMarket,toggleMarket,isMarketActive,onMarketChanged,
  onSettingsChanged,onActionsChanged,onComposerChanged,runAction,getAppearance=null,recordNotice=null,
  onToggleRail=null,button,el}){
  const tabsSlot=document.querySelector('[data-slot=top]')
  const railSlot=document.querySelector('[data-slot=left]')
  const marketSlot=document.querySelector('#rail-market-slot')
  const frame=el('section',undefined,'workspace-dock')
  const panels=new Map()
  const registry=new CentralPageRegistry()
  let registered=new Set()
  let layout=initialLayout()
  let signed=new Map()
  let settings=new Map()
  let composerView
  let hasMarket=false
  let visible=true
  let generation=0

  function apply(next){
    if(!next)return false
    layout=next
    try{localStorage.setItem(storageKey,JSON.stringify(layout))}
    catch{/* The active window can still arrange its current layout. */}
    render()
    return true
  }
  function openPanel({packageId,panelId}){
    moveHome()
    apply(openWorkspacePanel(layout,{packageId,panelId},crypto.randomUUID()))
  }
  function appendPlugSvg(entry){
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg'), plug=document.createElementNS(ns,'path')
    svg.setAttribute('aria-hidden','true')
    svg.setAttribute('viewBox','0 0 24 24')
    plug.setAttribute('d','M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4')
    svg.append(plug)
    entry.append(svg)
  }
  function createRail(){
    railSlot.replaceChildren()
    marketSlot?.replaceChildren()
    for(const panel of signed.values()){
      const label=panel.railTitle
      if(!label)continue
      const tip='打开 '+label
      const entry=button('',()=>openPanel(panel),tip)
      entry.removeAttribute('title')
      entry.dataset.tip=tip
      entry.dataset.railPackage=panel.packageId
      entry.setAttribute('aria-label',tip)
      appendPlugSvg(entry)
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
      appendPlugSvg(marketEntry)
      ;(marketSlot??railSlot).append(marketEntry)
    }
  }
  function renderTabs(view){
    tabsSlot.replaceChildren()
    const destinations=[...signed.values()].filter(panel=>panel.tabTitle)
    if(view.tabs.length<=1&&!destinations.length)return
    const nav=el('nav',undefined,'dock-tab-list')
    nav.setAttribute('role','tablist')
    nav.setAttribute('aria-label','主界面标签')
    const focusActive=()=>tabsSlot.querySelector('[aria-selected=true]')?.focus()
    for(const [index,{id,label}] of view.tabs.entries()){
      const active=id===view.active
      const tab=button(label??'首页',()=>{apply(selectWorkspaceTab(layout,id));focusActive()},label??'首页')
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
        nav.append(button('×',()=>{apply(closeWorkspaceTab(layout,id));focusActive()},'关闭标签 '+label))
        nav.lastElementChild.setAttribute('aria-label','关闭标签 '+label)
      }
    }
    tabsSlot.append(nav)
    if(destinations.length){
      const shortcuts=el('div',undefined,'dock-tab-list')
      for(const panel of destinations)shortcuts.append(button(panel.tabTitle,()=>openPanel(panel),panel.tabTitle))
      tabsSlot.append(shortcuts)
    }
  }

  function createPanel(panel){
    const node=el('article',undefined,'dock-pane')
    node.dataset.dockInstance=panel.instance
    const header=el('div',undefined,'dock-panel-controls')
    header.setAttribute('aria-label','调整插件面板位置')
    const title=el('strong',undefined,'dock-drag-label')
    title.draggable=true
    title.title='拖动以移动插件面板'
    title.addEventListener('dragstart',event=>{
      if(!event.dataTransfer)return
      event.dataTransfer.setData(dragType,panel.instance)
      event.dataTransfer.effectAllowed='move'
    })
    const choices=el('select')
    choices.setAttribute('aria-label','在当前分栏切换面板')
    choices.addEventListener('change',()=>apply(selectWorkspacePanel(layout,choices.value)))
    header.append(title,choices)
    for(const location of panelLocations){
      const target=button(destination[location],()=>apply(moveWorkspacePanel(layout,panel.instance,location)),
        '移到'+destination[location])
      target.addEventListener('dragover',event=>{
        if(event.dataTransfer?.types.includes(dragType))event.preventDefault()
      })
      target.addEventListener('drop',event=>{
        const instance=event.dataTransfer?.getData(dragType)
        if(!instance||!panels.has(instance))return
        event.preventDefault()
        apply(moveWorkspacePanel(layout,instance,location))
      })
      header.append(target)
    }
    header.append(button('关闭',()=>apply(closeWorkspacePanel(layout,panel.instance)),'关闭插件面板'))
    const details=el('div',undefined,'dock-panel-details')
    const runtimeBox=el('div',undefined,'dock-panel-runtime')
    runtimeBox.hidden=true
    const heading=el('h2'), version=el('p'), body=el('p')
    const actions=el('div',undefined,'dock-panel-controls')
    details.append(heading,version,body)
    node.append(header)
    const unavailable=el('p','该插件面板已停用或不可用。','dock-panel-details')
    unavailable.setAttribute('role','alert')
    const mountState={
      node,details,runtimeBox,title,heading,version,body,actions,choices,
      runtimeKey:'',runtimeController:null,runtimeOpening:0,
      disposeRuntime(){
        mountState.runtimeOpening++
        mountState.runtimeKey=''
        mountState.runtimeController?.dispose()
        mountState.runtimeController=null
        runtimeBox.replaceChildren()
        runtimeBox.hidden=true
      },
    }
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
      })
      mount.runtimeBox.replaceChildren(mount.runtimeController.frame)
    }).catch(()=>{
      if(mount.runtimeOpening===reqId&&mount.node.isConnected){
        mount.runtimeBox.replaceChildren(unavailableNotice())
      }
    })
  }

  function unavailableNotice(){
    const p=el('p','该插件面板已停用或不可用。','dock-panel-details')
    p.setAttribute('role','alert')
    return p
  }

  function render(){
      if(!visible){
      tabsSlot.replaceChildren()
      frame.remove()
      for(const item of panels.values()){
        item.disposeRuntime?.()
        item.controller.dispose()
      }
      frame.replaceChildren()
      panels.clear()
      return
    }
    const view=workspaceDockPresentation(layout,panel=>signed.get(key(panel))?.title)
    const cells=view.cells.filter(cell=>!isConversation(cell.active))
    renderTabs(view)
    const shown=new Set(cells.map(({active})=>active.instance))
    for(const [instance,item] of panels){
      if(shown.has(instance))continue
      item.disposeRuntime?.()
      item.controller.dispose()
      item.node.remove()
      panels.delete(instance)
    }
    if(!cells.length){frame.remove();return}
    if(!frame.isConnected)area.append(frame)
    for(const {active:panel,panels:choices,area,x,y,width,height} of cells){
      const entry=signed.get(key(panel))
      let mount=panels.get(panel.instance)
      if(!mount){
        mount=createPanel(panel)
        panels.set(panel.instance,mount)
        frame.append(mount.node)
      }
      mount.controller.select(panel.panelId,profileScope)
      mount.node.dataset.dockArea=area
      mount.node.style.left=x+'%'
      mount.node.style.top=y+'%'
      mount.node.style.width=width+'%'
      mount.node.style.height=height+'%'
      mount.title.textContent=entry.title
      if(entry.delivery==='author-runtime-v1'){
        mount.details.remove()
        mountRuntimeDockPanel(mount,entry)
      }else{
        mount.disposeRuntime()
        mount.heading.textContent=entry.title
        mount.version.textContent='版本 v'+entry.version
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
      mount.choices.hidden=choices.length<2
      if(choices.length>1){
        mount.choices.replaceChildren(...choices.map(item=>{
          const option=el('option',signed.get(key(item))?.title??'首页')
          option.value=item.instance
          return option
        }))
        mount.choices.value=panel.instance
      }
    }
  }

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
    settings(){return registry.registeredSettings(profileScope).map(({key})=>settings.get(key))},
    open(packageId,panelId){
      const panel=signed.get(key({packageId,panelId}))
      if(panel)openPanel(panel)
    },
    openProjectedPackage(projectedPackageId){
      const matches=p=>p?.packageId===projectedPackageId||p?.rawPackageId===projectedPackageId
      const firstPanel=[...signed.values()].find(matches)
      if(firstPanel){
        openPanel(firstPanel)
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
