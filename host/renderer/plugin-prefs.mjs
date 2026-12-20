// 十七°OS 宿主通用插件轻量偏好存储（按 packageId 隔离，供插件市场与所有沙箱插件复用）
const STORAGE_PREFIX='s17.plugin.prefs.v1:'
const PACKAGE_ID_RE=/^[a-z0-9][a-z0-9._-]{0,120}$/i
const FORBIDDEN_KEYS=new Set(['__proto__','constructor','prototype'])

export const PLUGIN_PREFS_MAX_BYTES=16384
export const PLUGIN_PREFS_MAX_KEYS=64
const MAX_DEPTH=4
const MAX_ARRAY_LEN=64
const MAX_STRING_LEN=2048

function resolveStorage(storage){
  if(storage)return storage
  try{return globalThis.localStorage??null}catch{return null}
}

export function validatePluginPrefsPackageId(packageId){
  if(typeof packageId!=='string'||!PACKAGE_ID_RE.test(packageId)){
    throw Error('invalid plugin prefs packageId')
  }
  return packageId
}

function sanitizeValue(value,depth){
  if(depth>MAX_DEPTH)return undefined
  if(value===null||typeof value==='boolean')return value
  if(typeof value==='number')return Number.isFinite(value)?value:undefined
  if(typeof value==='string')return value.length>MAX_STRING_LEN?value.slice(0,MAX_STRING_LEN):value
  if(Array.isArray(value)){
    const out=[]
    const limit=Math.min(value.length,MAX_ARRAY_LEN)
    for(let i=0;i<limit;i++){
      const cleaned=sanitizeValue(value[i],depth+1)
      if(cleaned!==undefined)out.push(cleaned)
    }
    return out
  }
  if(typeof value==='object'){
    const out={}
    let count=0
    for(const [k,v] of Object.entries(value)){
      if(count>=PLUGIN_PREFS_MAX_KEYS)break
      if(FORBIDDEN_KEYS.has(k)||k.length===0||k.length>80)continue
      const cleaned=sanitizeValue(v,depth+1)
      if(cleaned!==undefined){
        out[k]=cleaned
        count++
      }
    }
    return out
  }
  return undefined
}

export function sanitizePluginPrefsObject(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return {}
  const cleaned=sanitizeValue(raw,0)
  return cleaned&&typeof cleaned==='object'&&!Array.isArray(cleaned)?cleaned:{}
}

function serializedBytes(obj){
  return new TextEncoder().encode(JSON.stringify(obj)).byteLength
}

export function readPluginPrefs(packageId,storage=null){
  const pkg=validatePluginPrefsPackageId(packageId)
  const store=resolveStorage(storage)
  if(!store)return {}
  try{
    const raw=store.getItem(STORAGE_PREFIX+pkg)
    if(!raw||raw.length>PLUGIN_PREFS_MAX_BYTES*2)return {}
    return sanitizePluginPrefsObject(JSON.parse(raw))
  }catch{
    return {}
  }
}

export function writePluginPrefs(packageId,patch,{replace=false,storage=null}={}){
  const pkg=validatePluginPrefsPackageId(packageId)
  if(!patch||typeof patch!=='object'||Array.isArray(patch)){
    throw Error('plugin prefs patch must be a plain object')
  }
  const current=replace?{}:readPluginPrefs(pkg,storage)
  const merged={...current}
  for(const [k,v] of Object.entries(patch)){
    if(FORBIDDEN_KEYS.has(k)||k.length===0||k.length>80)continue
    if(v===null||v===undefined){
      delete merged[k]
    }else{
      const cleaned=sanitizeValue(v,1)
      if(cleaned!==undefined)merged[k]=cleaned
    }
  }
  const next=sanitizePluginPrefsObject(merged)
  if(Object.keys(next).length>PLUGIN_PREFS_MAX_KEYS){
    throw Error('plugin prefs key limit exceeded')
  }
  const encoded=JSON.stringify(next)
  if(serializedBytes(next)>PLUGIN_PREFS_MAX_BYTES){
    throw Error('plugin prefs size limit exceeded')
  }
  const store=resolveStorage(storage)
  if(store){
    try{store.setItem(STORAGE_PREFIX+pkg,encoded)}catch{
      throw Error('plugin prefs storage unavailable')
    }
  }
  return next
}

export function clearPluginPrefs(packageId,storage=null){
  const pkg=validatePluginPrefsPackageId(packageId)
  const store=resolveStorage(storage)
  if(!store)return false
  try{
    store.removeItem(STORAGE_PREFIX+pkg)
    return true
  }catch{
    return false
  }
}
