// Public page and background declarations. Admission snapshots data and grants nothing.
export const PAGE_CONTRACT_VERSION = 1
export const PAGE_PERMISSIONS = Object.freeze(['workspace.read','files.read','agent.invoke','artifacts.read','bridge.read'])
export const PAGE_ICONS = Object.freeze(['plug','file','history','panel','inbox','archive','settings'])

const ID=/^[a-z0-9][a-z0-9._-]{0,127}$/
const ENTRY=/^(?!.*\.\.)(?![\\/])[A-Za-z0-9_][A-Za-z0-9_./-]{0,255}$/
const matches=(pattern,value)=>typeof value==='string'&&pattern.exec(value)?.[0]===value
const text=value=>typeof value==='string'&&value.trim().length>0&&value.length<=128
const field=(object,key)=>{
  const own=Object.getOwnPropertyDescriptor(object,key)
  return own?.enumerable&&Object.hasOwn(own,'value')?own:undefined
}

function readRecord(value,required,optional=[]){
  if(!value||typeof value!=='object'||Array.isArray(value))return
  const prototype=Object.getPrototypeOf(value)
  if(prototype!==null&&prototype!==Object.prototype)return
  const keys=Reflect.ownKeys(value)
  if(keys.some(key=>!required.includes(key)&&!optional.includes(key))||
    !required.every(key=>Object.hasOwn(value,key)))return
  const result={}
  for(const key of [...required,...optional]){
    if(!Object.hasOwn(value,key))continue
    const own=field(value,key)
    if(!own)return
    result[key]=own.value
  }
  return result
}

function readList(value,read,max=Infinity){
  if(!Array.isArray(value)||value.length>max||Reflect.ownKeys(value).length!==value.length+1)return
  const list=[]
  for(let i=0;i<value.length;i++){
    const own=field(value,i)
    if(!own)return
    const item=read(own.value)
    if(item===undefined)return
    list.push(item)
  }
  return Object.freeze(list)
}

function permissions(value){
  const list=readList(value,item=>PAGE_PERMISSIONS.includes(item)?item:undefined,PAGE_PERMISSIONS.length)
  if(list&&new Set(list).size===list.length)return list
}

export function admitPageContribution(value){
  const page=readRecord(value,['contract','pageId','packageId','title','icon','entry','permissions','workspaces'],['settings'])
  if(!page||page.contract!==PAGE_CONTRACT_VERSION||!matches(ID,page.pageId)||!matches(ID,page.packageId)||
    !text(page.title)||!PAGE_ICONS.includes(page.icon)||!matches(ENTRY,page.entry))return
  const allowed=permissions(page.permissions)
  if(!allowed)return
  const workspaces=page.workspaces==='all'?'all':readList(page.workspaces,item=>text(item)?item:undefined)
  if(!workspaces||workspaces!=='all'&&(!workspaces.length||new Set(workspaces).size!==workspaces.length))return
  const {settings:declaredSettings,...fields}=page
  const admitted={...fields,permissions:allowed,workspaces}
  if(declaredSettings!==undefined){
    const settings=readList(declaredSettings,item=>{
      const setting=readRecord(item,['key','title'])
      if(setting&&matches(ID,setting.key)&&text(setting.title))return Object.freeze(setting)
    })
    if(!settings||new Set(settings.map(item=>item.key)).size!==settings.length)return
    admitted.settings=settings
  }
  return Object.freeze(admitted)
}

// A background contribution has its own admission and activation lifecycle.
export function admitBackgroundContribution(value){
  const service=readRecord(value,['contract','serviceId','packageId','entry','permissions'])
  if(!service||service.contract!==PAGE_CONTRACT_VERSION||!matches(ID,service.serviceId)||
    !matches(ID,service.packageId)||!matches(ENTRY,service.entry))return
  const allowed=permissions(service.permissions)
  if(allowed)return Object.freeze({...service,permissions:allowed})
}
