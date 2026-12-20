import {bindSettingsText} from './settings-text.mjs'
import {shortcutError,shortcutIdentity,shortcutLabel,shortcutPlatform} from './shortcuts.mjs'
import {deriveShellCssVariables,SHELL_SKIN_CSS_PROPS,SHELL_SKIN_DATA_ATTRS} from '../../plugins/sdk/skin-contract.mjs'
import {shellText} from './ui-text.mjs'

export const coreSettingsPages=[
  ['general','常规'],['placements',shellText('settings.navCorePlacements')],['shortcuts','键盘快捷键'],['storage','存储管理'],['diagnostics','运行状态'],
]

const PAGE_META={
  general:['常规与外观','按主题色彩、排版动效与工作台分栏清晰分组，修改后立即生效。'],
  shortcuts:['键盘快捷键','点击右侧按键框后直接按下新的组合键即可修改，系统会自动避免与常用按键冲突。'],
  storage:['存储管理','查看本地数据与插件的保存目录，以及所在磁盘的剩余可用空间。'],
  diagnostics:['运行状态','查看当前窗口运行的后台进程数量与实时内存占用。'],
}

const groups={
  general:[
    ['ui.colorMode','皮肤明暗模式','自动',['自动','浅色','深色'],'在使用支持双模式的主题皮肤时选择明暗配色'],
    ['ui.density','信息密度','舒适',['舒适','紧凑'],'选择宽松舒适或紧凑高密度的界面排版'],
    ['ui.fontSize','界面字号',14,undefined,'调整界面与设置面板的基础文字大小（12–22 px）'],
    ['ui.highContrast','增强对比度',false,undefined,'开启后优先使用高对比度默认外观，暂停自定义皮肤'],
    ['ui.panelCycle',shellText('panel.policy'),shellText('panel.auto'),['auto','two','three'].map(k=>shellText('panel.'+k)),shellText('panel.policyTip')],
    ['ui.rememberPanels',shellText('panel.remember'),true,undefined,shellText('panel.rememberTip')],
    ['ui.pluginIdleRelease','插件空闲释放时长','20 秒',['立即释放','20 秒','60 秒','5 分钟'],'未点击插件零内存占用；切走面板或对话子标签后，超过此时长未再访问即自动销毁视图并释放后台进程'],
    ['ui.reduceMotion','减少动画',false,undefined,'关闭侧栏展开、页面切换等过渡动画'],
  ],
  shortcuts:[
    ['ui.shortcut.command','全局命令面板','Ctrl+K',undefined,'在任意界面快速呼出命令与页面跳转面板'],
    ['ui.shortcut.search','全局搜索','Ctrl+F',undefined,'快速打开全局搜索与跳转面板'],
  ],
}

const skinTitle='外观主题皮肤'
const skinHint='选择已安装并启用的签名皮肤；停用或卸载皮肤后会自动恢复默认暖白外观'
const resetLabel='恢复本页默认'

bindSettingsText(document.querySelector('#application-rail'),()=>[
  [650,'14 px','"JetBrains Mono", "Cascadia Code", Consolas, monospace',12.5],
  [600,[skinTitle,shellText('skin.default.label'),shellText('settings.navCoreAbout'),
    ...coreSettingsPages.map(([,label])=>label),
    ...groups.general.flatMap(([,name,,options])=>[name,...(options??[])])].join('')],
  [400,[PAGE_META.general[1],skinHint,...groups.general.map(([, , , ,hint])=>hint)].join(''),undefined,12.2],
  [700,PAGE_META.general[0]+coreSettingsPages[0][1]+shellText('settings.navSystemGroup')+shellText('settings.navPluginsGroup')],
  [600,resetLabel,undefined,12.5],
])

const storageKey='s17.shell.preferences.v1'
const SKIN_ID_RE=/^(?:default|[A-Za-z0-9][A-Za-z0-9._:/-]{0,120})$/
const defaults={
  'ui.skin':'default',
  ...Object.fromEntries(Object.values(groups).flat().map(([key,,value])=>[key,value])),
}
let values={...defaults}
let lastBridge=null
let verifiedSkinCache=[]
let activeAppliedSkin
let settingsSkinControl
let appearanceRequest=0
let skinSelectionRequest=0

try{
  const saved=JSON.parse(localStorage.getItem(storageKey))
  if(typeof saved?.['ui.skin']==='string'&&SKIN_ID_RE.test(saved['ui.skin'])){
    values['ui.skin']=saved['ui.skin']
  }
  for(const [key,,value,options] of Object.values(groups).flat()){
    const stored=saved?.[key]
    if(acceptValue(stored,value,options))values[key]=stored
  }
}catch{}

const root=document.documentElement
const systemDarkMedia=typeof window.matchMedia==='function'?window.matchMedia('(prefers-color-scheme: dark)'):null
const appearanceAppliedListeners=new Set()

export function onShellAppearanceApplied(listener){
  if(typeof listener!=='function')return ()=>{}
  appearanceAppliedListeners.add(listener)
  return ()=>appearanceAppliedListeners.delete(listener)
}

export function getShellIdleReleaseMs(source=values){
  const raw=source?.['ui.pluginIdleRelease']??values['ui.pluginIdleRelease']
  if(raw==='立即释放')return 0
  if(raw==='60 秒')return 60_000
  if(raw==='5 分钟')return 300_000
  return 20_000
}

function notifyAppearanceApplied(){
  for(const fn of [...appearanceAppliedListeners]){
    try{fn()}catch{}
  }
}

function restoreDefaultAppearance(bridge=lastBridge){
  activeAppliedSkin=undefined
  delete root.dataset.shellSkin
  root.dataset.shellScheme='light'
  root.style.removeProperty('color-scheme')
  for(const prop of SHELL_SKIN_CSS_PROPS)root.style.removeProperty(prop)
  for(const attr of SHELL_SKIN_DATA_ATTRS)delete root.dataset[attr]
  void bridge?.syncTitleBar?.('#f3f2ed','#172624')?.catch?.(()=>{})
  notifyAppearanceApplied()
}

function applyVerifiedSkinFromCache(bridge=lastBridge){
  if(values['ui.highContrast']||!values['ui.skin']||values['ui.skin']==='default'){
    restoreDefaultAppearance(bridge)
    return
  }
  const matched=verifiedSkinCache.find(s=>s.ref===values['ui.skin'])
  if(!matched){
    restoreDefaultAppearance(bridge)
    return
  }
  const mode=values['ui.colorMode']
  const preferDark=mode==='深色'?true:mode==='浅色'?false:
    (matched.defaultScheme==='dark'||Boolean(systemDarkMedia?.matches))
  const schemeSlot=preferDark?'dark':'light'
  const palette=preferDark?matched.dark:matched.light
  try{
    const derived=deriveShellCssVariables(palette,matched.style,{
      schemeSlot,
      wallpapers:matched.wallpapers,
    })
    activeAppliedSkin=matched
    root.dataset.shellSkin=matched.packageId
    root.dataset.shellScheme=derived.scheme
    root.style.setProperty('color-scheme',derived.scheme)
    for(const [prop,val] of Object.entries(derived.variables)){
      root.style.setProperty(prop,val)
    }
    for(const [attr,val] of Object.entries(derived.attributes)){
      root.dataset[attr]=val
    }
    void bridge?.syncTitleBar?.(derived.titleBar.color,derived.titleBar.symbolColor)?.catch?.(()=>{})
    notifyAppearanceApplied()
  }catch{
    restoreDefaultAppearance(bridge)
  }
}

function resolveSkin(target,skins){
  const exact=skins.find(skin=>skin.ref===target)
  if(exact)return exact
  const legacy=skins.filter(skin=>skin.packageId===target)
  return legacy.length===1?legacy[0]:undefined
}

export async function syncVerifiedAppearance(bridge=lastBridge){
  if(bridge)lastBridge=bridge
  const request=++appearanceRequest
  let verified
  try{
    if(bridge?.verifiedSkins){
      verified=await bridge.verifiedSkins()
      if(request===appearanceRequest&&verified?.settled===false)verified=await bridge.verifiedSkins()
    }
  }catch{}
  if(request!==appearanceRequest)return undefined
  const settled=verified?.settled===true&&Array.isArray(verified.skins)
  verifiedSkinCache=settled?verified.skins:[]
  if(settled&&values['ui.skin']!=='default'){
    const target=resolveSkin(values['ui.skin'],verifiedSkinCache)?.ref??'default'
    if(target!==values['ui.skin'])persist({...values,'ui.skin':target})
  }
  applyVerifiedSkinFromCache(bridge)
  if(settingsSkinControl?.select.isConnected)settingsSkinControl.populate(verifiedSkinCache)
  else settingsSkinControl=undefined
  return verifiedSkinCache
}

export function refreshSavedAppearance(bridge){
  lastBridge=bridge
  if(values['ui.skin']!=='default'||settingsSkinControl?.select.isConnected){
    void syncVerifiedAppearance(bridge)
  }
}

export const activeSkinPackageId=()=>activeAppliedSkin?.packageId??'default'
export const activeSkinRef=()=>activeAppliedSkin?.ref??'default'
export const verifiedSkinsSnapshot=()=>verifiedSkinCache

export function setSkinColorMode(mode){
  if(!['自动','浅色','深色'].includes(mode))return false
  if(values['ui.colorMode']===mode)return true
  return persist({...values,'ui.colorMode':mode})
}

export async function selectActiveSkin(target,bridge=lastBridge,live=()=>true){
  if(!live())return activeAppliedSkin?.ref??'default'
  const request=++skinSelectionRequest
  if(target==='default'){
    persist({...values,'ui.skin':'default'})
  }else{
    const skins=await syncVerifiedAppearance(bridge)
    const match=skins&&resolveSkin(target,skins)
    if(request===skinSelectionRequest&&match&&live())persist({...values,'ui.skin':match.ref})
  }
  return activeAppliedSkin?.ref??'default'
}

systemDarkMedia?.addEventListener?.('change',()=>{
  if(values['ui.colorMode']==='自动'&&activeAppliedSkin){
    applyVerifiedSkinFromCache(lastBridge)
  }
})

function apply(){
  root.dataset.shellDensity=values['ui.density']==='紧凑'?'compact':'comfortable'
  root.dataset.shellContrast=String(values['ui.highContrast'])
  root.dataset.shellReduceMotion=String(values['ui.reduceMotion'])
  root.style.setProperty('--shell-font-size',values['ui.fontSize']+'px')
  const badgeLabel=shortcutLabel(values['ui.shortcut.command'],'Ctrl+K')||'Ctrl K'
  const topKbd=document.querySelector('#top-search kbd')
  if(topKbd)topKbd.textContent=badgeLabel
  applyVerifiedSkinFromCache(lastBridge)
}

function acceptValue(candidate,value,options){
  if(options)return options.includes(candidate)
  if(typeof value==='number')return Number.isInteger(candidate)&&candidate>=12&&candidate<=22
  if(typeof value==='boolean')return typeof candidate==='boolean'
  return typeof candidate==='string'&&!shortcutError(candidate)
}

apply()
export const shellSettingsValues=()=>({...values})

export function updateShellPreferences(patch={}){
  if(!patch||typeof patch!=='object'||Array.isArray(patch))return {...values}
  const next={...values}
  let changed=false
  for(const [key,,def,options] of groups.general){
    if(Object.hasOwn(patch,key)&&acceptValue(patch[key],def,options)&&next[key]!==patch[key]){
      next[key]=patch[key]
      changed=true
    }
  }
  if(changed)persist(next)
  return {...values}
}

function persist(next,statusNode,msg='已自动保存'){
  try{
    localStorage.setItem(storageKey,JSON.stringify(next))
    values=next
    apply()
    if(statusNode){
      statusNode.setAttribute('role','status')
      statusNode.textContent=msg
    }
    return true
  }catch{
    if(statusNode){
      statusNode.setAttribute('role','alert')
      statusNode.textContent='保存设置失败，请检查本地磁盘权限。'
    }
    return false
  }
}

function renderKeycaps(container,binding,el){
  container.replaceChildren()
  const parts=String(binding||'').split('+').map(s=>s.trim()).filter(Boolean)
  if(!parts.length){
    container.append(el('span','未绑定'))
    return
  }
  parts.forEach((part,idx)=>{
    if(idx>0)container.append(el('span','+'))
    container.append(el('kbd',part))
  })
}

function formatChordFromEvent(event){
  const mods=[]
  const isMac=shortcutPlatform()==='mac'
  if(event.ctrlKey)mods.push('Ctrl')
  if(event.metaKey)mods.push(isMac?'Cmd':'Meta')
  if(event.altKey)mods.push('Alt')
  if(event.shiftKey)mods.push('Shift')
  const raw=event.key
  if(['Control','Shift','Alt','Meta'].includes(raw))return null
  const key=raw===' '?'Space':raw.length===1?raw.toUpperCase():raw
  return [...mods,key].join('+')
}

function platformInspection(page,content,{bridge,el,button,message}){
  const storage=page==='storage'
  const [heading,subtitle]=PAGE_META[page]
  const head=el('div',undefined,'settings-head is-bordered')
  const headText=el('div',undefined,'settings-head-copy')
  headText.append(
    el('div',shellText('settings.eyebrowSystem'),'settings-eyebrow'),
    el('h2',heading),
    el('p',subtitle,'settings-sub'),
  )
  const reload=button('刷新数据',()=>void loadData(),'刷新当前磁盘与内存状态')
  reload.className='place-ghost-btn'
  head.append(headText,reload)
  content.append(head)

  const bodyWrap=el('div')
  const status=message('正在读取…')
  status.className='settings-toast'
  content.append(bodyWrap,status)

  const fmtGiB=v=>Number.isFinite(v)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(v/1024**3)+' GiB':'未获取'
  const fmtMiB=v=>Number.isFinite(v)?new Intl.NumberFormat('zh-CN',{minimumFractionDigits:1,maximumFractionDigits:1}).format(v/1024**2)+' MiB':'未获取'

  let diagPollTimer=null
  let diagnosticsDetails
  let inFlightLoad=false

  function scheduleDiagnosticsSync(){
    clearTimeout(diagPollTimer)
    diagPollTimer=null
    if(storage||!content.isConnected)return
    diagPollTimer=setTimeout(()=>{
      if(!content.isConnected)return
      if(content.closest('[hidden]')||document.hidden)return scheduleDiagnosticsSync()
      void loadData({silent:true})
    },2000)
  }

  async function loadData({silent=false}={}){
    if(inFlightLoad)return
    inFlightLoad=true
    if(!silent){
      reload.disabled=true
      status.setAttribute('role','status')
      status.textContent='正在读取…'
    }
    try{
      const result=await bridge.platformInfo(page)
      if(!content.isConnected)return
      if(storage)bodyWrap.replaceChildren()
      if(storage){
        const total=Number(result.totalBytes)||0
        const avail=Number(result.availableBytes)||0
        const used=Math.max(0,total-avail)
        const pct=total>0?Math.min(100,Math.max(1,Math.round((used/total)*100))):0

        const metrics=el('div',undefined,'bento-metrics')
        for(const [lbl,val,sub] of [
          ['磁盘可用空间',fmtGiB(avail),'本地数据与插件均保存在此磁盘'],
          ['磁盘总容量',fmtGiB(total),`当前磁盘已使用 ${pct}%`],
        ]){
          const m=el('div',undefined,'bento-metric-card')
          m.append(el('span',lbl,'bento-metric-label'),el('strong',val,'bento-metric-value'),el('span',sub,'bento-metric-sub'))
          metrics.append(m)
        }

        const card=el('section',undefined,'section')
        card.append(el('h2','本地数据保存位置'))
        const prog=el('progress',undefined,'storage-progress')
        prog.max=100
        prog.value=pct
        card.append(prog,el('p',`已使用 ${fmtGiB(used)} · 剩余可用 ${fmtGiB(avail)}`))

        const pathBox=el('div',undefined,'storage-path-box')
        const storageRoot=result.dataBase||result.directory
        pathBox.append(el('code',storageRoot))
        const pathActions=el('div',undefined,'storage-path-actions')
        const copyBtn=button('复制路径',async()=>{
          try{
            await bridge.copyText(storageRoot)
            copyBtn.textContent='已复制'
            setTimeout(()=>{if(copyBtn.isConnected)copyBtn.textContent='复制路径'},1400)
          }catch{}
        },'复制当前本地数据保存目录路径')
        pathActions.append(copyBtn)

        const migrateBanner=el('div',undefined,'storage-migrate-banner')
        migrateBanner.hidden=true

        const runRelocate=async(mode,triggerBtn)=>{
          if(!bridge.relocateStorage)return
          triggerBtn.disabled=true
          status.setAttribute('role','status')
          status.textContent=mode==='default'?'正在迁移回默认用户目录…':'请选择目标磁盘目录并等待数据迁移完成…'
          try{
            const res=await bridge.relocateStorage(mode)
            if(!content.isConnected)return
            if(res?.status==='cancelled'){
              status.textContent=''
              return
            }
            if(res?.status==='unchanged'){
              status.textContent='所选目录已是当前使用的数据存储目录。'
              return
            }
            if(res?.status==='migrated'||res?.status==='queued'){
              status.textContent=''
              migrateBanner.hidden=false
              migrateBanner.replaceChildren()
              const infoCol=el('div',undefined,'storage-migrate-text')
              infoCol.append(
                el('strong','重启后迁移桌面与插件数据，原目录将保留'),
                el('span',`新位置：${res.targetBase||res.targetDirectory}`),
              )
              const restartBtn=button('立即重启生效',()=>{
                restartBtn.disabled=true
                void bridge.relaunchApp?.()
              },'立即重启十七°OS 并启用新的数据存储目录')
              restartBtn.className='btn-accent-solid'
              migrateBanner.append(infoCol,restartBtn)
            }
          }catch(err){
            if(!content.isConnected)return
            status.setAttribute('role','alert')
            status.textContent=String(err?.message||err||'迁移存储目录失败').replace(/^Error:\s*/,'').replace(/^.*?:\s*(?=请选择|数据存储|所选目录|目标磁盘|仅正式)/,'')
          }finally{
            triggerBtn.disabled=false
          }
        }

        if(result.canRelocate&&bridge.relocateStorage){
          const changeBtn=button('更改位置…',()=>void runRelocate('pick',changeBtn),'选择 D/E/F 等其他磁盘分区并自动迁移本地数据与插件包')
          pathActions.append(changeBtn)
          if(result.isCustomLocation){
            const resetLocBtn=button('恢复默认',()=>void runRelocate('default',resetLocBtn),'将数据存储位置迁回系统默认 AppData 目录')
            pathActions.append(resetLocBtn)
          }
        }
        pathBox.append(pathActions)
        card.append(pathBox,migrateBanner)
        bodyWrap.append(metrics,card)
      }else{
        const metrics=el('div',undefined,'bento-metrics')
        const addCard=(parent,key,value,hint=key+'Hint')=>{
          const m=el('div',undefined,'bento-metric-card')
          m.title=shellText('settings.diagnostic'+hint)
          m.append(el('span',shellText('settings.diagnostic'+key),'bento-metric-label'),
            el('strong',value,'bento-metric-value'),el('span',m.title,'bento-metric-sub'))
          parent.append(m)
        }
        const count=n=>shellText('settings.diagnosticCount',{count:n})
        const waiting=shellText('settings.diagnosticWaiting')
        addCard(metrics,'Memory',fmtMiB(result.privateWorkingSetBytes).replace(' MiB',' MB'),result.partialMemory?'Partial':'MemoryHint')
        addCard(metrics,'Cpu',Number.isFinite(result.cpuPercent)?result.cpuPercent.toFixed(1)+'%':waiting,
          result.partialCpu&&Number.isFinite(result.cpuPercent)?'Partial':'CpuHint')
        addCard(metrics,'Processes',count(result.processes))
        if(!diagnosticsDetails){
          diagnosticsDetails=el('details',undefined,'diagnostic-advanced')
          const toggle=el('summary',shellText('settings.diagnosticAdvanced'))
          toggle.title=shellText('settings.diagnosticAdvancedTip')
          diagnosticsDetails.append(toggle)
          bodyWrap.append(metrics,diagnosticsDetails)
        }else bodyWrap.firstElementChild.replaceWith(metrics)
        const refreshDetails=()=>{
          diagnosticsDetails.querySelector('.bento-metrics')?.remove()
          if(!diagnosticsDetails.open)return
          const extra=el('div',undefined,'bento-metrics')
          addCard(extra,'WorkingSet',fmtMiB(result.workingSetBytes))
          addCard(extra,'PrivateCommit',fmtMiB(result.privateBytes))
          addCard(extra,'Tree',count(result.treeProcesses??result.processes))
          diagnosticsDetails.append(extra)
        }
        diagnosticsDetails.ontoggle=refreshDetails
        refreshDetails()
      }
      if(!silent)status.textContent=''
    }catch{
      if(!silent){
        status.setAttribute('role','alert')
        status.textContent='暂时无法读取本机状态，请点击右上角刷新重试。'
      }
    }finally{
      inFlightLoad=false
      if(!silent)reload.disabled=false
      if(!storage&&content.isConnected)scheduleDiagnosticsSync()
    }
  }

  void loadData({silent:false})

}

export function mountCoreSettings(page,content,view){
  const meta=PAGE_META[page]
  if(!meta)return false
  content.classList.add('settings-pane')
  const {el,button,message}=view
  const fields=groups[page]
  if(!fields){
    platformInspection(page,content,view)
    return true
  }

  const [heading,subtitle]=meta
  const head=el('div',undefined,'settings-head is-bordered')
  const headText=el('div',undefined,'settings-head-copy')
  headText.append(
    el('div',shellText('settings.eyebrowSystem'),'settings-eyebrow'),
    el('h2',heading),
    el('p',subtitle,'settings-sub'),
  )
  head.append(headText)
  content.append(head)

  const status=message('')
  status.className='settings-toast'
  const refreshers=[]
  const rowsByKey=new Map()

  let skinRow=null
  if(page==='general'){
    skinRow=el('div',undefined,'shell-setting-row')
    const skinInfo=el('div',undefined,'setting-row-info')
    skinInfo.append(
      el('span',skinTitle,'setting-row-title'),
      el('span',skinHint,'setting-row-desc'),
    )
    const select=el('select',undefined,'setting-skin-select')
    select.setAttribute('aria-label',skinTitle)
    select.title=skinHint

    let previousOptions
    const populateSkinOptions=skins=>{
      const builtinPkg=shellText('skin.builtinPackageId')
      const nonBuiltin=skins.filter(skin=>skin.packageId!==builtinPkg)
      const counts=new Map()
      for(const {packageId} of nonBuiltin)counts.set(packageId,(counts.get(packageId)??0)+1)
      const options=[['default',shellText('skin.default.label')],...nonBuiltin.map(skin=>{
        const detail=counts.get(skin.packageId)>1?' · '+skin.id:''
        return [skin.ref,`${skin.title}${detail} (${skin.scope==='official'?'官方':'第三方'})`]
      })]
      const signature=JSON.stringify(options)
      if(signature!==previousOptions){
        previousOptions=signature
        select.replaceChildren(...options.map(([value,label])=>{
          const option=el('option',label)
          option.value=value
          return option
        }))
      }
      select.value=resolveSkin(values['ui.skin'],nonBuiltin)?.ref??'default'
    }

    settingsSkinControl={select,populate:populateSkinOptions}
    populateSkinOptions(verifiedSkinCache)
    void syncVerifiedAppearance(view.bridge).then(skins=>{
      if(skins&&select.isConnected)populateSkinOptions(skins)
    })

    select.addEventListener('change',async()=>{
      const chosen=select.value
      const label=select.selectedOptions[0]?.textContent||shellText('skin.default.short')
      const active=await selectActiveSkin(chosen,view.bridge)
      if(!select.isConnected)return
      populateSkinOptions(verifiedSkinCache)
      status.setAttribute('role','status')
      status.textContent=chosen==='default'&&active==='default'?shellText('skin.default.restored'):
        active===chosen?shellText('skin.switched',{label}):
        values['ui.highContrast']&&values['ui.skin']===chosen?shellText('skin.savedHighContrast'):shellText('skin.applyFailed')
    })

    refreshers.push(()=>populateSkinOptions(verifiedSkinCache))
    skinRow.append(skinInfo,select)
  }

  for(const [key,name,initial,options,desc] of fields){
    const row=el('div',undefined,'shell-setting-row')
    const info=el('div',undefined,'setting-row-info')
    info.append(el('span',name,'setting-row-title'))
    if(desc)info.append(el('span',desc,'setting-row-desc'))
    row.append(info)
    if(key==='ui.panelCycle')row.classList.add('panel-cycle-row')

    if(options){
      const seg=el('div',undefined,'seg-control')
      seg.setAttribute('role','radiogroup')
      seg.setAttribute('aria-label',name)
      const btns=options.map(opt=>{
        const b=button(opt,()=>{
          if(values[key]===opt)return
          if(persist({...values,[key]:opt},status,name+'已切换为「'+opt+'」'))syncSeg()
        },name+'：'+opt)
        b.className='seg-btn'
        b.setAttribute('role','radio')
        seg.append(b)
        return [opt,b]
      })
      const syncSeg=()=>{
        for(const [opt,b] of btns){
          const active=values[key]===opt
          b.classList.toggle('is-active',active)
          b.setAttribute('aria-checked',String(active))
        }
      }
      syncSeg()
      refreshers.push(syncSeg)
      row.append(seg)
    }else if(typeof initial==='number'){
      const step=el('div',undefined,'stepper-control')
      const minus=button('A-',()=>{
        const candidate=Math.max(12,Number(values[key])-1)
        if(candidate!==values[key]&&persist({...values,[key]:candidate},status,`界面字号已调整为 ${candidate}px`))syncNum()
      },'减小界面字号')
      minus.className='stepper-btn'
      const valSpan=el('span',undefined,'stepper-value')
      const plus=button('A+',()=>{
        const candidate=Math.min(22,Number(values[key])+1)
        if(candidate!==values[key]&&persist({...values,[key]:candidate},status,`界面字号已调整为 ${candidate}px`))syncNum()
      },'增大界面字号')
      plus.className='stepper-btn'
      const syncNum=()=>{
        const cur=Number(values[key])
        valSpan.textContent=cur+' px'
        minus.disabled=cur<=12
        plus.disabled=cur>=22
      }
      syncNum()
      refreshers.push(syncNum)
      step.append(minus,valSpan,plus)
      row.append(step)
    }else if(typeof initial==='boolean'){
      const toggle=button('',()=>{
        const nextVal=!values[key]
        if(persist({...values,[key]:nextVal},status,name+(nextVal?'已开启':'已关闭')))syncBool()
      },name)
      toggle.className='toggle-switch'
      toggle.setAttribute('role','switch')
      toggle.setAttribute('aria-label',name)
      const syncBool=()=>{
        toggle.setAttribute('aria-checked',String(Boolean(values[key])))
      }
      syncBool()
      refreshers.push(syncBool)
      row.append(toggle)
    }else{
      // Interactive Keycap Recorder
      const rec=el('button',undefined,'keycap-recorder')
      rec.type='button'
      rec.title='点击后直接按下新的组合键'
      rec.setAttribute('aria-label',name+' 快捷键录制')
      let recording=false

      const stopRecording=()=>{
        recording=false
        rec.classList.remove('is-recording')
        renderKeycaps(rec,values[key],el)
      }

      rec.addEventListener('click',()=>{
        if(recording){stopRecording();return}
        recording=true
        rec.classList.add('is-recording')
        rec.replaceChildren(el('span','请按下组合键… (Esc 取消)'))
      })

      rec.addEventListener('blur',()=>{if(recording)stopRecording()})

      rec.addEventListener('keydown',event=>{
        if(!recording||event.isComposing)return
        event.preventDefault()
        event.stopPropagation()
        if(event.key==='Escape'&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.shiftKey){
          stopRecording()
          status.textContent=''
          return
        }
        const chord=formatChordFromEvent(event)
        if(!chord)return
        const err=shortcutError(chord)
        if(err){
          status.setAttribute('role','alert')
          status.textContent=err
          stopRecording()
          return
        }
        const next={...values,[key]:chord}
        const command=shortcutIdentity(next['ui.shortcut.command'])
        const search=shortcutIdentity(next['ui.shortcut.search'])
        const reserved=['Ctrl+B','Ctrl+,'].map(v=>shortcutIdentity(v))
        if((command&&command===search)||[command,search].some(v=>v&&reserved.includes(v))){
          status.setAttribute('role','alert')
          status.textContent='快捷键与现有全局热键冲突，请换一组按键。'
          stopRecording()
          return
        }
        persist(next,status,`${name}快捷键已更新为 ${chord}`)
        stopRecording()
      })

      const syncKey=()=>renderKeycaps(rec,values[key],el)
      syncKey()
      refreshers.push(syncKey)
      row.append(rec)
    }
    rowsByKey.set(key,row)
  }

  if(page==='general'){
    const appendGroup=(titleKey,subKey,rowNodes)=>{
      const valid=rowNodes.filter(Boolean)
      if(!valid.length)return
      const grp=el('section',undefined,'setting-section-group')
      const gHead=el('div',undefined,'setting-section-head')
      gHead.append(
        el('h3',shellText(titleKey),'setting-section-title'),
        el('span',shellText(subKey),'setting-section-sub'),
      )
      const gCard=el('div',undefined,'shell-setting-card')
      gCard.append(...valid)
      grp.append(gHead,gCard)
      content.append(grp)
    }

    appendGroup('settings.generalGroupTheme','settings.generalGroupThemeSub',[
      skinRow,
      rowsByKey.get('ui.colorMode'),
      rowsByKey.get('ui.highContrast'),
    ])

    appendGroup('settings.generalGroupType','settings.generalGroupTypeSub',[
      rowsByKey.get('ui.density'),
      rowsByKey.get('ui.fontSize'),
      rowsByKey.get('ui.reduceMotion'),
    ])

    let jumpRow=null
    if(typeof view.openPage==='function'){
      jumpRow=el('div',undefined,'shell-setting-row')
      const jumpInfo=el('div',undefined,'setting-row-info')
      const jumpDesc=el('span','','setting-row-desc')
      const syncJumpDesc=()=>{
        jumpDesc.textContent=shellText('settings.generalJumpPlacementsDesc',{
          idle:values['ui.pluginIdleRelease']||'20 秒',
        })
      }
      syncJumpDesc()
      refreshers.push(syncJumpDesc)
      jumpInfo.append(
        el('span',shellText('settings.generalJumpPlacementsTitle'),'setting-row-title'),
        jumpDesc,
      )
      const jumpBtn=button(
        shellText('settings.generalJumpPlacementsBtn'),
        ()=>view.openPage('placements'),
        shellText('settings.generalJumpPlacementsTip'),
      )
      jumpBtn.className='place-ghost-btn'
      jumpRow.append(jumpInfo,jumpBtn)
    }

    appendGroup('settings.generalGroupDock','settings.generalGroupDockSub',[
      rowsByKey.get('ui.panelCycle'),
      rowsByKey.get('ui.rememberPanels'),
      rowsByKey.get('ui.pluginIdleRelease'),
      jumpRow,
    ])
  }else{
    const card=el('section',undefined,'shell-setting-card')
    for(const r of rowsByKey.values())card.append(r)
    if(page==='shortcuts'){
      for(const [title,desc,keys] of [
        ['切换左侧导航栏','展开或收起最左侧的导航栏（固定快捷键）',['Ctrl','B']],
        ['打开设置','快速打开系统与插件设置页面（固定快捷键）',['Ctrl',',']],
      ]){
        const row=el('div',undefined,'shell-setting-row')
        const info=el('div',undefined,'setting-row-info')
        info.append(el('span',title,'setting-row-title'),el('span',desc,'setting-row-desc'))
        const right=el('span',undefined,'keycap-static')
        right.title=`${title}：${keys.join(' + ')}`
        keys.forEach((k,i)=>{
          if(i>0)right.append(el('span','+'))
          right.append(el('kbd',k))
        })
        row.append(info,right)
        card.append(row)
      }
    }
    content.append(card)
  }

  const footer=el('div',undefined,'settings-footer-bar')
  const resetBtn=button(resetLabel,()=>{
    const next={...values}
    if(page==='general')next['ui.skin']='default'
    for(const [key,,def] of fields)next[key]=def
    if(persist(next,status,'已恢复默认设置')){
      for(const fn of refreshers)fn()
    }
  },resetLabel)
  resetBtn.className='place-ghost-btn'
  footer.append(status,resetBtn)
  content.append(footer)
  return true
}
