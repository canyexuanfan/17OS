import {platformNavigation} from './platform-navigation.mjs'
import {createWorkspaceDock} from './workspace-dock-view.mjs'
import {
  activeSkinPackageId,
  activeSkinRef,
  coreSettingsPages,
  mountCoreSettings,
  refreshSavedAppearance,
  selectActiveSkin,
  setSkinColorMode,
  shellSettingsValues,
  syncVerifiedAppearance,
  verifiedSkinsSnapshot,
} from './shell-settings.mjs'
import {mountMarketUpdate} from './about-market-update.mjs'

const bridge=window.shiqiOS
const area=document.querySelector('main')
const SVG_NS='http://www.w3.org/2000/svg'
let navigation=0
let surface
let closeSettingsMarket
let activeSettings='general'

const NAV_ICONS={
  general:['M4 6h16M4 12h16M4 18h10'],
  shortcuts:['M4 7h16v10H4zM8 11h.01M12 11h.01M16 11h.01M8 14h8'],
  storage:['M4 6c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3z','M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6','M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6'],
  diagnostics:['M3 12h4l3-7 4 14 3-7h4'],
  about:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01'],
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
function show(title,content){
  const bar=el('div',undefined,'view-header')
  const left=el('div',undefined,'view-header-title-wrap')
  left.append(el('h1',title))
  const backBtn=button('返回工作台',()=>move(),'返回工作台 · Esc')
  backBtn.className='view-back-btn'
  bar.append(left,backBtn)
  area.replaceChildren(bar,content)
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
const landingComposer=document.querySelector('#landing-composer')
let composerIdentity

const dock=createWorkspaceDock({
  bridge,
  area,
  moveHome:()=>{if(surface)move()},
  openMarket:()=>move('market'),
  toggleMarket:()=>move(surface==='market'?undefined:'market'),
  isMarketActive:()=>surface==='market',
  onMarketChanged:active=>platform.setMarketActive(Boolean(active)),
  onSettingsChanged:()=>{if(surface==='settings')showSettings(activeSettings)},
  onActionsChanged:actions=>platform.setPluginActions(actions),
  onComposerChanged:mountLandingComposer,
  runAction:runPluginAction,
  el,
  button,
})

const appearanceApi=Object.freeze({
  activeSkinPackageId,
  activeSkinRef,
  selectActiveSkin:(target,live)=>selectActiveSkin(target,bridge,live),
  syncVerifiedAppearance:()=>syncVerifiedAppearance(bridge),
  verifiedSkinsSnapshot,
  getColorMode:()=>shellSettingsValues()['ui.colorMode'],
  isHighContrast:()=>Boolean(shellSettingsValues()['ui.highContrast']),
  setColorMode:mode=>setSkinColorMode(mode),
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

refreshSavedAppearance(bridge)
bridge?.onDockChanged?.(()=>refreshSavedAppearance(bridge))
bridge?.onMarketViewChanged?.(available=>{
  if(surface!=='market')return
  if(!available){move();return}
  navigation++
  marketController?.dispose()
  marketController=undefined
  const content=el('div',undefined,'content')
  content.append(message('市场版本已更新。重新进入后即可使用。'),
    button('重新进入市场',()=>move('market'),'打开已安装的新版本'))
  show('插件市场',content)
})

function mountLandingComposer(view){
  const identity=view?view.panelId+':'+view.lease.activation:undefined
  if(identity===composerIdentity)return
  composerIdentity=identity
  const focused=landingComposer.contains(document.activeElement)
  landingComposer.replaceChildren()
  landingComposer.hidden=!view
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
function move(view,routeArg=false){
  const generation=++navigation
  surface=view
  closeSettingsMarket=undefined
  if(view)dock.setVisible(false)
  marketController?.dispose()
  marketController=undefined
  platform.select(view)
  void bridge.cancel().catch(()=>{})
  if(view==='market'){
    const isActiveView=()=>surface==='market'&&navigation===generation
    const initialRoute=routeArg===true?{kind:'plugin',tab:'community',drawer:true}:(routeArg||null)
    const loading=el('div',undefined,'content')
    loading.append(message('正在核验并加载独立插件市场…'))
    show('插件市场',loading)
    void (async()=>{
      try{
        const [{createMarketFrame},ui]=await Promise.all([import('./market-panel.mjs'),bridge.marketUi()])
        if(!isActiveView()){
          if(ui)void bridge.closeMarketView(ui.token).catch(()=>{})
          return
        }
        if(!ui){
          surface='settings'
          platform.select('settings')
          showSettings('about')
          return
        }
        marketController=createMarketFrame({ui,bridge,initialRoute,appearance:appearanceApi,openInstalledPlugin,
          record:platform.record,leave:()=>move()})
        show('插件市场',marketController.frame)
      }catch{
        if(isActiveView()){
          loading.replaceChildren(
            message('暂时无法加载独立插件市场组件。',true),
            button('前往关于页检查市场安装',()=>{move('settings');showSettings('about')},'打开关于和更新检查插件市场'),
          )
        }
      }
    })()
  }else if(view==='settings'){
    showSettings('general')
  }else if(view){
    platform.render(view)
  }else{
    area.replaceChildren()
    dock.setVisible(true)
  }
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

function showSettings(page){
  closeSettingsMarket?.()
  closeSettingsMarket=undefined
  const frame=el('div',undefined,'settings-layout')
  const nav=el('nav',undefined,'setting-nav')
  const pluginPages=dock.settings()
  const pages=[...coreSettingsPages,['about','关于和更新'],...pluginPages.map(view=>[view.panelId,view.title])]
  if(!pages.some(([id])=>id===page))page='general'
  activeSettings=page
  nav.setAttribute('aria-label','设置页面')
  nav.append(el('div','系统设置','setting-nav-group-label'))
  for(const [id,label] of pages){
    const item=button('',()=>showSettings(id),label)
    item.append(navSvg(NAV_ICONS[id]||NAV_ICONS.general),el('span',label))
    if(page===id)item.setAttribute('aria-current','page')
    nav.append(item)
  }
  const content=el('div',undefined,'content settings-pane')
  frame.append(nav,content)
  if(!mountCoreSettings(page,content,{bridge,el,button,message})){
    const selected=pluginPages.find(view=>view.panelId===page)
    if(selected){
      content.append(el('h2',selected.title),el('p',selected.body))
      for(const action of selected.actions??[]){
        const control=button(action.title,()=>runPluginAction({...selected.lease,id:action.id},()=>control.isConnected))
        content.append(control)
      }
      if(selected.form){
        const pending=message('正在读取插件设置…')
        content.append(pending)
        void import('./author-settings.mjs').then(({mountAuthorSettings})=>{
          if(!content.isConnected)return
          pending.remove()
          mountAuthorSettings(selected,content,{bridge,el,button,message})
        }).catch(()=>{if(content.isConnected)pending.textContent='暂时无法打开插件设置。'})
      }
    }
    else mountAboutSettings(content)
  }
  show('设置',frame)
  nav.querySelector('[aria-current]')?.focus()
}

function mountAboutSettings(content){
  const head=el('div',undefined,'settings-head')
  const headText=el('div')
  headText.append(el('h2','关于和更新'),el('p','查看当前极简核心版本，或在此独立安装、启用与更新插件市场。','settings-sub'))
  head.append(headText)
  content.append(head,message('正在读取版本信息…'))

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

    const host=aboutVersionRow('当前系统版本',snapshot.version)
    const market=aboutVersionRow('插件市场版本',snapshot.marketVersion??'未安装')
    const updateMessage=message('')
    let downloadLink
    const check=button('检查系统更新',async()=>{
      check.disabled=true
      downloadLink?.remove()
      downloadLink=undefined
      updateMessage.textContent='正在检查更新…'
      try{
        const result=await bridge.checkHostUpdate()
        updateMessage.textContent=result.status==='available'?'发现新版本 '+result.version
          :result.status==='current'?'当前已是最新版本。'
          :result.status==='invalid-configuration'?'更新地址配置有误。':'当前版本暂未配置在线更新地址。'
        if(content.isConnected&&result.status==='available'){
          downloadLink=button('复制下载地址',async()=>{
            try{
              await bridge.copyText(result.url)
              updateMessage.textContent='已复制 '+result.version+' 安装包的下载地址。'
            }catch{updateMessage.textContent='暂时无法复制下载地址。'}
          },'复制新版本安装包下载地址')
          host.line.append(downloadLink)
        }
      }catch{updateMessage.textContent='检查更新失败，请稍后重试。'}
      finally{check.disabled=false}
    },'检查是否有新的签名安装包')
    host.line.append(check)
    host.row.append(updateMessage)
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
  }).catch(()=>{if(content.isConnected)content.replaceChildren(head,message('无法读取版本。',true))})
}
