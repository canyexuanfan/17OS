import {CONTRIBUTION_RULES} from './host-contribution.mjs'
import {canonicalJson} from './sign.mjs'

export const AUTHOR_RUNTIME_FILE='host-runtime.v1.json'
export const AUTHOR_RUNTIME_SCHEMA='s17.desktop.runtime/1'
export const AUTHOR_RUNTIME_DELIVERY='author-runtime-v1'
export const AUTHOR_RUNTIME_BYTES=32*1024
export const AUTHOR_RUNTIME_ARCHIVE_BYTES=16*1024*1024
export const AUTHOR_RUNTIME_PACKAGES=32
export const AUTHOR_RUNTIME_VIEWS_LIMIT=16
export const AUTHOR_RUNTIME_EXPORTS_LIMIT=24
export const AUTHOR_RUNTIME_IMPORTS_LIMIT=24
export const AUTHOR_RUNTIME_METHODS_LIMIT=32

const ID_RE=/^[a-z0-9][a-z0-9._-]{0,79}$/
const METHOD_RE=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const CAPABILITY_RE=/^(provider|service):([a-z0-9][a-z0-9._-]{0,79})$/

const validId=value=>typeof value==='string'&&ID_RE.exec(value)?.[0]===value
const validMethod=value=>typeof value==='string'&&METHOD_RE.exec(value)?.[0]===value
const plainObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&
  (Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)

export function safeRuntimeAssetPath(value,allowedExts){
  if(typeof value!=='string'||!value||value.length>160||value.startsWith('/')||value.endsWith('/')||value.includes('\\'))
    return false
  const parts=value.split('/')
  if(parts.some(seg=>!seg||seg==='.'||seg==='..'||!/^[A-Za-z0-9._-]+$/.test(seg)))return false
  return allowedExts.some(ext=>value.endsWith(ext))
}

export function isSupportedRuntimeCapability(capability){
  const match=typeof capability==='string'?CAPABILITY_RE.exec(capability):null
  if(!match)return false
  const [,family,point]=match
  if(family==='provider'&&point==='market')return false
  return Boolean(Object.hasOwn(CONTRIBUTION_RULES,family)&&Object.hasOwn(CONTRIBUTION_RULES[family],point))
}

/**
 * Validates canonical `host-runtime.v1.json` inside a verified `.s17plugin` archive.
 * Pure structural & archive-integrity validation — zero business logic.
 */
export function admitAuthorRuntime(bytes,{entries=null,manifest=null}={}){
  const invalid=reason=>({status:'invalid',reason})
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<2||bytes.byteLength>AUTHOR_RUNTIME_BYTES)
    return invalid('byte-budget')
  let text,raw
  try{
    text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    raw=JSON.parse(text)
  }catch{
    return invalid('json-decode')
  }
  if(!plainObject(raw))return invalid('not-object')
  const topKeys=Object.keys(raw).sort().join(',')
  if(topKeys!=='exports,imports,schema,views,worker'||raw.schema!==AUTHOR_RUNTIME_SCHEMA)
    return invalid('top-keys')
  if(text!==canonicalJson(raw)+'\n')return invalid('non-canonical')

  if(!Array.isArray(raw.views)||raw.views.length>AUTHOR_RUNTIME_VIEWS_LIMIT)return invalid('views-limit')
  if(!Array.isArray(raw.exports)||raw.exports.length>AUTHOR_RUNTIME_EXPORTS_LIMIT)return invalid('exports-limit')
  if(!Array.isArray(raw.imports)||raw.imports.length>AUTHOR_RUNTIME_IMPORTS_LIMIT)return invalid('imports-limit')

  const filePaths=entries?new Set(entries.map(item=>item.path)):null
  const hasFile=relPath=>!filePaths||filePaths.has(relPath)

  const views=new Map()
  for(const item of raw.views){
    if(!plainObject(item)||!validId(item.id)||views.has(item.id)||
      typeof item.title!=='string'||!item.title.trim()||item.title.length>80)
      return invalid('view-header')
    const keys=Object.keys(item).sort().join(',')
    if(keys==='id,target,title'){
      if(!validId(item.target))return invalid('view-target')
      views.set(item.id,Object.freeze({id:item.id,title:item.title,target:item.target}))
    }else if(keys==='entry,id,styles,title'){
      if(!safeRuntimeAssetPath(item.entry,['.mjs'])||!hasFile(item.entry))return invalid('view-entry')
      if(!Array.isArray(item.styles)||item.styles.length>8||
        new Set(item.styles).size!==item.styles.length||
        item.styles.some(s=>!safeRuntimeAssetPath(s,['.css'])||!hasFile(s)))
        return invalid('view-styles')
      views.set(item.id,Object.freeze({
        id:item.id,
        title:item.title,
        entry:item.entry,
        styles:Object.freeze([...item.styles]),
      }))
    }else{
      return invalid('view-keys')
    }
  }

  let worker=null
  if(raw.worker!==null){
    if(!plainObject(raw.worker)||Object.keys(raw.worker).sort().join(',')!=='entry,maxConcurrency,timeoutMs')
      return invalid('worker-keys')
    const {entry,maxConcurrency,timeoutMs}=raw.worker
    if(!safeRuntimeAssetPath(entry,['.mjs','.cjs'])||!hasFile(entry))return invalid('worker-entry')
    if(!Number.isInteger(maxConcurrency)||maxConcurrency<1||maxConcurrency>32)return invalid('worker-concurrency')
    if(!Number.isInteger(timeoutMs)||timeoutMs<500||timeoutMs>120000)return invalid('worker-timeout')
    if(manifest&&!(manifest.package?.components??[]).some(c=>c?.transport==='stdio'))
      return invalid('worker-transport')
    worker=Object.freeze({entry,maxConcurrency,timeoutMs})
  }

  if(raw.exports.length>0&&!worker)return invalid('exports-without-worker')
  const exportsMap=new Map()
  const allMethods=new Set()
  for(const row of raw.exports){
    if(!plainObject(row)||Object.keys(row).sort().join(',')!=='id,methods'||!validId(row.id)||exportsMap.has(row.id))
      return invalid('export-header')
    if(!Array.isArray(row.methods)||row.methods.length<1||row.methods.length>AUTHOR_RUNTIME_METHODS_LIMIT)
      return invalid('export-methods')
    let prev=''
    for(const method of row.methods){
      if(!validMethod(method)||method<=prev||allMethods.has(method))return invalid('export-method-order')
      prev=method
      allMethods.add(method)
    }
    exportsMap.set(row.id,Object.freeze({id:row.id,methods:Object.freeze([...row.methods])}))
  }

  let prevCap=''
  const imports=[]
  for(const cap of raw.imports){
    if(!isSupportedRuntimeCapability(cap)||cap<=prevCap)return invalid('import-capability')
    prevCap=cap
    imports.push(cap)
  }

  if(!views.size&&!worker)return invalid('empty-runtime')

  return Object.freeze({
    status:'valid',
    views,
    worker,
    exports:exportsMap,
    imports:Object.freeze(imports),
  })
}
