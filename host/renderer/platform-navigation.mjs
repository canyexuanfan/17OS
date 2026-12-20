import {shellShortcutAction,shortcutLabel} from './shortcuts.mjs'
import {shellSettingsValues} from './shell-settings.mjs'

const byId=id=>document.querySelector('#'+id)
const SVG_NS='http://www.w3.org/2000/svg'

function makeIcon(paths){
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

export function platformNavigation({move,openMarketRoute,runPluginAction,message,el,button}){
  const rail=byId('application-rail'),logo=byId('rail-toggle')
  const topSearch=byId('top-search'),railSearch=byId('rail-search')
  const bell=byId('notifications'),noticeDot=byId('notice-dot')
  const notices=[]
  let unreadCount=0
  let current
  let marketEnabled=false

  // Build floating Command Palette & Notification Popover overlays once
  const paletteBackdrop=el('div',undefined,'shell-overlay-backdrop')
  paletteBackdrop.hidden=true
  const paletteDialog=el('div',undefined,'command-palette')
  paletteDialog.setAttribute('role','dialog')
  paletteDialog.setAttribute('aria-modal','true')
  paletteDialog.setAttribute('aria-label','全局命令面板')

  const inputBar=el('div',undefined,'command-input-bar')
  inputBar.append(makeIcon(['M10.5 5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z','m15 15 4 4']))
  const paletteInput=el('input',undefined,'command-input')
  paletteInput.type='text'
  paletteInput.maxLength=120
  paletteInput.placeholder='搜索功能、插件或设置页面…'
  paletteInput.setAttribute('aria-label','搜索功能与页面')
  const escHint=el('kbd','Esc')
  inputBar.append(paletteInput,escHint)

  const paletteList=el('div',undefined,'command-list')
  paletteList.setAttribute('role','listbox')

  const paletteFoot=el('div',undefined,'command-footer')
  const footLeft=el('span','快捷跳转')
  const footRight=el('div',undefined,'command-footer-hints')
  const navHint=el('span')
  navHint.append(el('kbd','↑↓'),document.createTextNode(' 选择'))
  const runHint=el('span')
  runHint.append(el('kbd','Enter'),document.createTextNode(' 执行'))
  footRight.append(navHint,runHint)
  paletteFoot.append(footLeft,footRight)

  paletteDialog.append(inputBar,paletteList,paletteFoot)
  paletteBackdrop.append(paletteDialog)
  document.body.append(paletteBackdrop)

  // Notification Popover
  const noticeBackdrop=el('div',undefined,'notice-popover-backdrop')
  noticeBackdrop.hidden=true
  const noticePopover=el('div',undefined,'notice-popover')
  noticePopover.setAttribute('role','dialog')
  noticePopover.setAttribute('aria-modal','true')
  noticePopover.setAttribute('aria-label','通知中心')
  const noticeHead=el('div',undefined,'notice-popover-head')
  const noticeTitle=el('strong','通知中心')
  const clearBtn=button('清空',()=>{
    notices.length=0
    unreadCount=0
    syncNoticeDot()
    renderNoticeContent()
  },'清空全部通知')
  clearBtn.className='notice-clear-btn'
  noticeHead.append(noticeTitle,clearBtn)
  const noticeBody=el('div')
  noticePopover.append(noticeHead,noticeBody)
  noticeBackdrop.append(noticePopover)
  document.body.append(noticeBackdrop)

  let paletteReturnFocus=null
  let noticeReturnFocus=null
  let activeIndex=0
  let activeEntries=[]
  let pluginActions=[]

  const ICONS={
    market:['M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4'],
    link:['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71','M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
    settings:['M10 3h4l.5 2.6 1.7 1 2.5-.9 2 3.4-2 1.8v2.2l2 1.8-2 3.4-2.5-.9-1.7 1-.5 2.6h-4l-.5-2.6-1.7-1-2.5.9-2-3.4 2-1.8v-2.2l-2-1.8 2-3.4 2.5.9 1.7-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
    key:['M4 7h16v10H4zM8 11h.01M12 11h.01M16 11h.01M8 14h8'],
    storage:['M4 6c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3z','M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6','M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6'],
    pulse:['M3 12h4l3-7 4 14 3-7h4'],
    info:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01'],
    rail:['M4 4h16v16H4zM9 4v16'],
    bell:['M5 16h14l-2-3V9a5 5 0 0 0-10 0v4zm5 3a2 2 0 0 0 4 0'],
    home:['m3 10 9-7 9 7v10H3zM9 20v-6h6v6'],
  }

  function commandEntries(){
    const prefs=shellSettingsValues()
    const cmdKey=shortcutLabel(prefs['ui.shortcut.command'],'Ctrl+K')||'Ctrl K'
    const marketCommands=marketEnabled?[
      {title:'插件市场 · 浏览与管理插件',sub:'浏览官方插件、第三方插件与打开我的插件',icon:ICONS.market,keywords:'market plugin 插件市场 官方 扩展 我的插件',run:()=>openMarketRoute?.({kind:'plugin',tab:'official'})},
      {title:'插件市场 · 我的插件',sub:'打开、启用、停用或卸载本机已安装插件',icon:ICONS.market,keywords:'mine installed 我的插件 打开 已安装',run:()=>openMarketRoute?.({kind:'plugin',tab:'mine'})},
      {title:'皮肤市场 · 主题与我的皮肤',sub:'浏览主题皮肤或一键切换当前使用的皮肤配色',icon:ICONS.market,keywords:'skin theme 皮肤市场 主题 我的皮肤 切换',run:()=>openMarketRoute?.({kind:'skin',tab:'mine'})},
      {title:'插件市场 · 从网址安装第三方插件',sub:'粘贴 GitHub 仓库或发布清单网址，一键验签安装',icon:ICONS.link,keywords:'community url github 第三方 网址 开源 闭源',run:()=>openMarketRoute?.({kind:'plugin',tab:'community',drawer:true})},
    ]:[]
    return [
      ...marketCommands,
      {title:'设置 · 常规外观',sub:'调整界面密度、文字大小、对比度与动画效果',icon:ICONS.settings,kbd:'Ctrl ,',keywords:'settings general 设置 常规 密度 字号 动画',run:()=>move('settings',{page:'general'})},
      {title:'设置 · 键盘快捷键',sub:`修改命令面板（${cmdKey}）与搜索快捷键`,icon:ICONS.key,keywords:'shortcuts keymap 键盘 快捷键 热键',run:()=>move('settings',{page:'shortcuts'})},
      {title:'设置 · 存储管理',sub:'查看本地数据目录位置与磁盘可用空间',icon:ICONS.storage,keywords:'storage disk 存储 空间 目录',run:()=>move('settings',{page:'storage'})},
      {title:'设置 · 运行状态',sub:'查看当前进程数量与实时内存占用',icon:ICONS.pulse,keywords:'trace diagnostics memory 运行状态 诊断 内存 进程',run:()=>move('settings',{page:'diagnostics'})},
      {title:'设置 · 关于和更新',sub:marketEnabled?'查看当前版本信息，检查系统与插件市场更新':'查看系统版本，或在此一键安装官方插件市场',icon:ICONS.info,keywords:'about update version market 关于 更新 版本 内核 安装插件市场',run:()=>move('settings',{page:'about'})},
      {title:rail.inert?'展开左侧导航栏':'收起左侧导航栏',sub:'显示或收起左侧导航图标栏',icon:ICONS.rail,kbd:'Ctrl B',keywords:'sidebar rail 导航 侧栏',run:()=>logo.click()},
      {title:'打开通知中心',sub:'查看插件安装、升级与系统提示记录',icon:ICONS.bell,keywords:'notifications notice 通知 消息',run:()=>openNotices(bell)},
      {title:'返回首页工作台',sub:'回到主界面与 AI 对话工作台',icon:ICONS.home,keywords:'home 首页 主页 起始台 工作台 返回',run:()=>move(undefined,{forceHome:true})},
      ...pluginActions.filter(action=>action.point==='command'||action.point==='search'&&paletteInput.value.trim())
        .map(action=>({title:action.title,sub:'插件功能',icon:ICONS.market,keywords:'',
          run:()=>runPluginAction({...action.lease,id:action.id})})),
    ]
  }

  function renderPaletteList(){
    const q=paletteInput.value.trim().toLowerCase()
    const all=commandEntries()
    activeEntries=q
      ?all.filter(item=>(item.title+' '+item.sub+' '+item.keywords).toLowerCase().includes(q))
      :all
    if(activeIndex>=activeEntries.length)activeIndex=0
    paletteList.replaceChildren()
    if(!activeEntries.length){
      paletteList.append(el('div','没有找到匹配的功能或页面。','command-empty'))
      return
    }
    activeEntries.forEach((item,idx)=>{
      const row=el('button',undefined,'command-item'+(idx===activeIndex?' is-selected':''))
      row.type='button'
      row.setAttribute('role','option')
      row.setAttribute('aria-selected',String(idx===activeIndex))
      const left=el('div',undefined,'command-item-left')
      const iconBox=el('span',undefined,'command-item-icon')
      iconBox.append(makeIcon(item.icon))
      const textWrap=el('span',undefined,'command-item-text')
      textWrap.append(el('span',item.title,'command-item-title'),el('span',item.sub,'command-item-sub'))
      left.append(iconBox,textWrap)
      row.append(left)
      if(item.kbd){
        const right=el('span',undefined,'command-item-right')
        for(const part of item.kbd.split(' '))right.append(el('kbd',part))
        row.append(right)
      }
      row.addEventListener('mouseenter',()=>{
        if(activeIndex===idx)return
        activeIndex=idx
        syncPaletteSelection()
      })
      row.addEventListener('click',()=>{
        closePalette(false)
        item.run()
      })
      paletteList.append(row)
    })
  }

  function syncPaletteSelection(){
    const nodes=[...paletteList.querySelectorAll('.command-item')]
    nodes.forEach((node,idx)=>{
      node.classList.toggle('is-selected',idx===activeIndex)
      node.setAttribute('aria-selected',String(idx===activeIndex))
      if(idx===activeIndex)node.scrollIntoView({block:'nearest'})
    })
  }

  function openPalette(trigger){
    closeNotices(false)
    if(!paletteBackdrop.hidden){
      paletteInput.focus()
      paletteInput.select()
      return
    }
    paletteReturnFocus=trigger instanceof HTMLElement?trigger:(document.activeElement instanceof HTMLElement?document.activeElement:topSearch)
    paletteBackdrop.hidden=false
    topSearch.setAttribute('aria-expanded','true')
    railSearch.setAttribute('aria-pressed','true')
    paletteInput.value=''
    activeIndex=0
    renderPaletteList()
    paletteInput.focus()
  }

  function closePalette(restoreFocus=true){
    if(paletteBackdrop.hidden)return
    paletteBackdrop.hidden=true
    topSearch.setAttribute('aria-expanded','false')
    railSearch.setAttribute('aria-pressed','false')
    if(restoreFocus&&paletteReturnFocus?.isConnected)paletteReturnFocus.focus()
    paletteReturnFocus=null
  }

  paletteInput.addEventListener('input',()=>{
    activeIndex=0
    renderPaletteList()
  })

  paletteDialog.addEventListener('keydown',event=>{
    if(event.isComposing)return
    if(event.key==='ArrowDown'){
      event.preventDefault()
      if(activeEntries.length){
        activeIndex=(activeIndex+1)%activeEntries.length
        syncPaletteSelection()
      }
    }else if(event.key==='ArrowUp'){
      event.preventDefault()
      if(activeEntries.length){
        activeIndex=(activeIndex-1+activeEntries.length)%activeEntries.length
        syncPaletteSelection()
      }
    }else if(event.key==='Enter'){
      const chosen=activeEntries[activeIndex]
      if(chosen){
        event.preventDefault()
        closePalette(false)
        chosen.run()
      }
    }
  })

  paletteBackdrop.addEventListener('click',event=>{
    if(event.target===paletteBackdrop)closePalette(true)
  })

  function syncNoticeDot(){
    if(noticeDot)noticeDot.hidden=unreadCount===0
  }

  function renderNoticeContent(){
    noticeBody.replaceChildren()
    clearBtn.hidden=notices.length===0
    const actions=pluginActions.filter(action=>action.point==='notification')
    if(!notices.length&&!actions.length){
      const empty=el('div',undefined,'notice-empty')
      empty.append(makeIcon(ICONS.bell),el('span','目前没有新通知'))
      noticeBody.append(empty)
      return
    }
    const list=el('ul',undefined,'notice-list')
    for(const entry of notices){
      const item=el('li',undefined,'notice-item')
      item.append(el('span',entry.text),el('span',entry.time,'notice-item-time'))
      list.append(item)
    }
    for(const action of actions){
      const item=el('li',undefined,'notice-item')
      item.append(button(action.title,()=>runPluginAction({...action.lease,id:action.id})))
      list.append(item)
    }
    noticeBody.append(list)
  }

  function openNotices(trigger){
    closePalette(false)
    if(!noticeBackdrop.hidden){
      closeNotices(true)
      return
    }
    noticeReturnFocus=trigger instanceof HTMLElement?trigger:bell
    unreadCount=0
    syncNoticeDot()
    renderNoticeContent()
    noticeBackdrop.hidden=false
    bell.setAttribute('aria-expanded','true')
    bell.setAttribute('aria-pressed','true')
    ;(clearBtn.hidden?noticePopover:clearBtn).focus?.()
  }

  function closeNotices(restoreFocus=true){
    if(noticeBackdrop.hidden)return
    noticeBackdrop.hidden=true
    bell.setAttribute('aria-expanded','false')
    bell.setAttribute('aria-pressed','false')
    if(restoreFocus&&noticeReturnFocus?.isConnected)noticeReturnFocus.focus()
    noticeReturnFocus=null
  }

  noticeBackdrop.addEventListener('click',event=>{
    if(event.target===noticeBackdrop)closeNotices(true)
  })

  // Primary Minimal Core surface routes (Home, Settings)
  const pageRoutes=[['home',byId('home')],['settings',byId('settings')]]
  let onHomeStage=true
  for(const [name,...controls] of pageRoutes){
    for(const control of controls){
      if(!control)continue
      control.addEventListener('click',()=>{
        closePalette(false)
        closeNotices(false)
        if(name==='home'){
          move(undefined,{forceHome:true})
          return
        }
        move(name===current?undefined:name)
      })
    }
  }

  // Search and notification triggers
  topSearch.addEventListener('click',()=>openPalette(topSearch))
  railSearch.addEventListener('click',()=>openPalette(railSearch))
  bell.addEventListener('click',()=>openNotices(bell))

  window.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing)return
    if(!paletteBackdrop.hidden){
      event.preventDefault()
      event.stopImmediatePropagation()
      closePalette(true)
      return
    }
    if(!noticeBackdrop.hidden){
      event.preventDefault()
      event.stopImmediatePropagation()
      closeNotices(true)
      return
    }
    // Let the open pane menu handle Escape and return focus before closing the rail.
    if(event.target?.closest?.('.dock-panel-controls')?.querySelector('.dock-add-popover:not([hidden])'))return
    if(rail.inert)return
    if(document.activeElement?.closest('[aria-modal="true"]'))return
    event.preventDefault()
    event.stopImmediatePropagation()
    logo.click()
    logo.focus()
  },{capture:true})

  window.addEventListener('keydown',event=>{
    const action=shellShortcutAction(event,shellSettingsValues())
    if(!['search','settings','sidebar'].includes(action))return
    event.preventDefault()
    if(action==='sidebar')logo.click()
    else if(action==='search')openPalette(document.activeElement)
    else{
      closePalette(false)
      closeNotices(false)
      move('settings')
    }
  })

  function select(view,isOnHomeTab=onHomeStage){
    current=view
    onHomeStage=Boolean(isOnHomeTab)
    for(const [name,...controls] of pageRoutes){
      for(const control of controls){
        if(!control)continue
        const pressed=name==='home'
          ?(!view&&onHomeStage)
          :(name===view)
        control.setAttribute('aria-pressed',String(Boolean(pressed)))
      }
    }
    const marketRail=document.querySelector('[data-market-rail="1"]')
    if(marketRail)marketRail.setAttribute('aria-pressed',String(view==='market'))
  }
  select(undefined)

  return {
    select,
    setMarketActive(active){
      marketEnabled=Boolean(active)
      if(!paletteBackdrop.hidden)renderPaletteList()
      select(current)
    },
    setPluginActions(actions){
      pluginActions=actions
      if(!paletteBackdrop.hidden)renderPaletteList()
      if(!noticeBackdrop.hidden)renderNoticeContent()
    },
    openCommandPalette:()=>openPalette(topSearch),
    closeOverlays:()=>{closePalette(false);closeNotices(false)},
    record(text){
      const now=new Date()
      const time=now.toLocaleTimeString('zh-CN',{hour12:false})
      notices.unshift({text,time})
      if(notices.length>20)notices.pop()
      if(noticeBackdrop.hidden){
        unreadCount++
        syncNoticeDot()
      }else{
        renderNoticeContent()
      }
    },
    render(view){
      if(view==='search')openPalette(topSearch)
      else if(view==='notifications')openNotices(bell)
    },
  }
}
