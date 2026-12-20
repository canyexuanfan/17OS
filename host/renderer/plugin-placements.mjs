const PLACEMENT_STORAGE_KEY='s17.shell.placements.v1'
const VALID_CONV_MODES=new Set(['pinned','overflow','hidden'])
const KEY_RE=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,160}$/

const listeners=new Set()

function loadOverrides(){
  const map=new Map()
  try{
    const raw=localStorage.getItem(PLACEMENT_STORAGE_KEY)
    if(!raw||raw.length>32768)return map
    const parsed=JSON.parse(raw)
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return map
    for(const [k,v] of Object.entries(parsed).slice(0,96)){
      if(!KEY_RE.test(k)||!v||typeof v!=='object'||Array.isArray(v))continue
      const item={}
      if(VALID_CONV_MODES.has(v.convMode))item.convMode=v.convMode
      if(typeof v.showInDock==='boolean')item.showInDock=v.showInDock
      if(Number.isFinite(v.order))item.order=Math.max(1,Math.min(9999,Math.round(v.order)))
      if(Object.keys(item).length)map.set(k,item)
    }
  }catch{}
  return map
}

let overrides=loadOverrides()

function persistOverrides(){
  try{
    if(!overrides.size){
      localStorage.removeItem(PLACEMENT_STORAGE_KEY)
      return
    }
    const obj={}
    for(const [k,v] of overrides)obj[k]=v
    localStorage.setItem(PLACEMENT_STORAGE_KEY,JSON.stringify(obj))
  }catch{}
}

function notifyPlacementListeners(){
  for(const fn of [...listeners]){
    try{fn()}catch{}
  }
}

/**
 * Capability-driven default placement (zero hardcoded package IDs):
 * - Declares `view:conversation-tab` -> pinned in Conversation header sub-tab bar, hidden from Dock picker by default.
 * - Declares `view:panel` + `cat:conversation` settings -> overflow (`⋯`) in Conversation header, hidden from Dock picker by default.
 * - Declares `view:panel` (engineering workbench tools) -> hidden from Conversation header, shown in Right/Bottom Dock picker by default.
 */
export function computeDefaultPlacement({
  hasConversationTab=false,
  hasPanel=false,
  hasConversationSettings=false,
  naturalOrder=500,
}={}){
  if(hasConversationTab){
    return {
      convMode:'pinned',
      showInDock:false,
      defaultOrder:naturalOrder,
    }
  }
  if(hasPanel&&hasConversationSettings){
    return {
      convMode:'overflow',
      showInDock:false,
      defaultOrder:naturalOrder+200,
    }
  }
  return {
    convMode:'hidden',
    showInDock:Boolean(hasPanel),
    defaultOrder:naturalOrder+400,
  }
}

export function resolveEffectivePlacement(summary){
  const pkgKey=String(summary?.packageKey||'')
  const def=computeDefaultPlacement(summary)
  const ov=pkgKey?overrides.get(pkgKey):undefined
  const convMode=ov?.convMode&&VALID_CONV_MODES.has(ov.convMode)?ov.convMode:def.convMode
  const showInDock=typeof ov?.showInDock==='boolean'?ov.showInDock:def.showInDock
  const order=Number.isFinite(ov?.order)?ov.order:def.defaultOrder
  const isCustomized=convMode!==def.convMode||showInDock!==def.showInDock||Number.isFinite(ov?.order)
  return {
    convMode,
    showInDock,
    order,
    isCustomized,
    defaultConvMode:def.convMode,
    defaultShowInDock:def.showInDock,
  }
}

export function updatePluginPlacementOverride(packageKey,patch={}){
  const cleanKey=String(packageKey||'').trim()
  if(!KEY_RE.test(cleanKey)||!patch||typeof patch!=='object')return false
  const prev=overrides.get(cleanKey)||{}
  const next={...prev}
  if(patch.reset===true){
    overrides.delete(cleanKey)
    persistOverrides()
    notifyPlacementListeners()
    return true
  }
  if(VALID_CONV_MODES.has(patch.convMode))next.convMode=patch.convMode
  if(typeof patch.showInDock==='boolean')next.showInDock=patch.showInDock
  if(Number.isFinite(patch.order))next.order=Math.max(1,Math.min(9999,Math.round(patch.order)))
  if(patch.order===null)delete next.order
  overrides.set(cleanKey,next)
  persistOverrides()
  notifyPlacementListeners()
  return true
}

export function resetAllPluginPlacements(){
  overrides.clear()
  persistOverrides()
  notifyPlacementListeners()
  return true
}

export function subscribePluginPlacements(listener){
  if(typeof listener!=='function')return ()=>{}
  listeners.add(listener)
  return ()=>listeners.delete(listener)
}
