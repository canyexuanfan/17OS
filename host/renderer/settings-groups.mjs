import {SETTINGS_CATEGORY_TARGETS,SYSTEM_SETTINGS_TARGETS} from '../../plugins/sdk/settings-placement.mjs'

// Open-ended category grouping & semantic geometric SVG icons for Settings (`view:settings`).
// Same-type plugins automatically merge onto one left-hand Settings tab and stack seamlessly on that page,
// while new plugin categories dynamically create their own tab without locking the left sidebar.

export const SETTINGS_GROUP_ICONS=Object.freeze({
  account:Object.freeze([
    'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    'M5 20a7 7 0 0 1 14 0',
    'M17.5 11.5l1.5 1.5 3-3',
  ]),
  runtime:Object.freeze([
    'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
    'm7.5 10 3 2.5-3 2.5',
    'M12.5 15h4',
  ]),
  agent:Object.freeze([
    'M7 7h10v10H7z',
    'M10 10h4v4h-4z',
    'M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  ]),
  conversation:Object.freeze([
    'M20 5H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3.5L11 20.5 14.5 17H20a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z',
    'M8 9.5h8',
    'M8 13h5',
  ]),
  devtools:Object.freeze([
    'm8 8-4 4 4 4',
    'm16 8 4 4-4 4',
    'm13.5 6-3 12',
  ]),
  presets:Object.freeze([
    'M4 7h9M17 7h3',
    'M15 5v4',
    'M4 12h3M11 12h9',
    'M9 10v4',
    'M4 17h11M19 17h1',
    'M17 15v4',
  ]),
  network:Object.freeze([
    'M6 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    'M18 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    'M18 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    'm8.3 9.1 7.3-1.9',
    'm8.2 10.9 7.6 5.3',
  ]),
  security:Object.freeze([
    'M12 3 5 6v5.5C5 16.5 8 20 12 21c4-1 7-4.5 7-9.5V6z',
    'm9 12 2.2 2.2L15.5 10',
  ]),
  extension:Object.freeze([
    'M4 4.5h6.5V11H4z',
    'M13.5 4.5H20V11h-6.5z',
    'M4 13.5h6.5V20H4z',
    'M13.5 13.5H20V20h-6.5z',
  ]),
  plug:Object.freeze([
    'M8 3v5M16 3v5',
    'M5 8h14v3a7 7 0 0 1-14 0z',
    'M12 18v3',
  ]),
})

const GENERIC_CATEGORY_LABELS=new Set(['','官方插件','第三方插件','核心扩展','official','community'])

function groupCategory(id,textFn){
  const key=id.slice(4)
  return {
    id,
    label:textFn('settings.group.'+key),
    icon:key==='extensions'?'plug':key,
    order:key==='extensions'?90:(SETTINGS_CATEGORY_TARGETS.indexOf(id)+1)*10,
  }
}

export function classifySettingsContribution(view,textFn=k=>k){
  const rawCat=String(view?.category??'').trim()
  const catLower=rawCat.toLowerCase()
  const pkg=String(view?.rawPackageId??view?.packageId??'').toLowerCase()

  if(
    catLower.includes('账号')||
    catLower.includes('内测')||
    catLower==='account'||
    pkg==='shiqi.account'||
    pkg.endsWith('.account')
  ){
    return groupCategory('cat:account',textFn)
  }

  if(
    catLower.includes('运行环境')||
    catLower.includes('基础环境')||
    catLower==='runtime'||
    pkg.startsWith('shiqi.env.')||
    pkg.includes('.env.')
  ){
    return groupCategory('cat:runtime',textFn)
  }

  if(
    catLower.includes('agent')||
    catLower.includes('模型')||
    (catLower.includes('核心')&&!pkg.includes('marketplace'))||
    pkg.includes('agent')||
    pkg.includes('harness')||
    pkg.includes('model')||
    pkg.includes('credential')
  ){
    return groupCategory('cat:agent',textFn)
  }

  if(
    catLower.includes('对话')||
    catLower.includes('会话')||
    pkg.includes('conversation')||
    pkg.includes('session')||
    pkg.includes('context')||
    pkg.includes('usage')||
    pkg.includes('trace')
  ){
    return groupCategory('cat:conversation',textFn)
  }

  if(
    catLower.includes('开发')||
    catLower.includes('创作')||
    catLower.includes('终端')||
    catLower.includes('git')||
    pkg.includes('git')||
    pkg.includes('terminal')||
    pkg.includes('ide')||
    pkg.includes('create')||
    pkg.includes('workspace')
  ){
    return groupCategory('cat:devtools',textFn)
  }

  if(
    catLower.includes('预设')||
    catLower.includes('效率')||
    catLower.includes('自动化')||
    pkg.includes('preset')||
    pkg.includes('routine')||
    pkg.includes('cron')||
    pkg.includes('cleaner')||
    pkg.includes('quick-launcher')
  ){
    return groupCategory('cat:presets',textFn)
  }

  if(
    catLower.includes('网络')||
    catLower.includes('通道')||
    catLower.includes('多端')||
    catLower.includes('互联')||
    pkg.includes('channel')||
    pkg.includes('mesh')||
    pkg.includes('net-guard')
  ){
    return groupCategory('cat:network',textFn)
  }

  if(
    catLower.includes('安全')||
    catLower.includes('权限')||
    catLower.includes('钩子')||
    catLower.includes('策略')||
    pkg.includes('hook')||
    pkg.includes('permission')||
    pkg.includes('security')
  ){
    return groupCategory('cat:security',textFn)
  }

  if(!GENERIC_CATEGORY_LABELS.has(rawCat)&&!GENERIC_CATEGORY_LABELS.has(catLower)){
    return {
      id:`cat:custom:${catLower}`,
      label:rawCat.slice(0,32),
      icon:'extension',
      order:80,
    }
  }


  return groupCategory('cat:extensions',textFn)
}

export function groupSettingsContributions(pluginPages=[],textFn=k=>k){
  const pages=(Array.isArray(pluginPages)?pluginPages:[]).filter(view=>view?.panelId)
  const entries=pages.map(view=>({view,automatic:classifySettingsContribution(view,textFn)}))
  const customTargets=new Map(entries
    .filter(({view,automatic})=>!view.settingsTarget||view.settingsTarget===automatic.id)
    .filter(({automatic})=>automatic.id.startsWith('cat:custom:'))
    .map(({automatic})=>[automatic.id,automatic]))
  const groups=new Map()

  for(const {view,automatic} of entries){
    const target=view.settingsTarget
    let meta=automatic
    if(SYSTEM_SETTINGS_TARGETS.includes(target)){
      meta={id:target,core:true,order:0}
    }else if(SETTINGS_CATEGORY_TARGETS.includes(target)){
      meta=groupCategory(target,textFn)
    }else if(customTargets.has(target)){
      meta=customTargets.get(target)
    }
    if(!groups.has(meta.id))groups.set(meta.id,{...meta,items:[]})
    groups.get(meta.id).items.push(view)
  }

  return [...groups.values()].sort((a,b)=>a.order-b.order)
}

export function resolveSettingsRoute(requestedId,coreIds,groups){
  const group=groups.find(item=>item.id===requestedId)??null
  if(group||coreIds.includes(requestedId)){
    return {pageId:requestedId,group,focusPanelId:''}
  }
  for(const grp of groups){
    const hit=grp.items.find(item=>item.panelId===requestedId)
    if(hit)return {pageId:grp.id,group:grp,focusPanelId:hit.panelId}
  }
  const fallback=coreIds[0]||'general'
  return {pageId:fallback,group:groups.find(item=>item.id===fallback)??null,focusPanelId:''}
}
