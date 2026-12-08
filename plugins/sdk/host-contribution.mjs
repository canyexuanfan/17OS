/** Shared author and host vocabulary. Declaring an address never enables it or grants permission. */
export const HOST_CONTRIBUTION = 's17.desktop.contribution/1'
export const CONTRIBUTION_SCOPES = Object.freeze(['window','user','workspace','session','task','run'])

const rules = {
  view: {
    rail:'user workspace',
    'global-tab':'window user workspace session task',
    panel:'window user workspace session task run',
    settings:'user workspace',
    'conversation-tab':'workspace session task run',
    composer:'workspace session task',
    artifact:'workspace session task run',
    'open-file':'window workspace',
  },
  action: {
    command:'window user workspace session task run',
    search:'user workspace session',
    'task-menu':'session task run',
    notification:'window user workspace session task run',
    status:'window user workspace session task run',
    editor:'workspace session task',
  },
  declaration: {
    skin:'window user workspace',
    layout:'window user workspace',
    language:'window user',
    keymap:'user workspace',
    form:'user workspace session task run',
    mode:'user workspace session task',
    'workspace-preset':'user workspace',
  },
  provider: {
    conversation:'workspace session task',
    sessions:'user workspace session',
    workspace:'user workspace',
    'file-ledger':'workspace',
    settings:'user workspace',
    configuration:'user workspace session task run',
    credentials:'user workspace',
    context:'workspace session task run',
    memory:'user workspace session',
    agent:'user workspace session task run',
    harness:'workspace session task run',
    'model-routing':'user workspace session task run',
    market:'user',
  },
  service: {
    tool:'workspace session task run',
    skill:'user workspace session task run',
    mcp:'user workspace session task run',
    connector:'user workspace session task run',
    hook:'user workspace session task run',
    workflow:'user workspace session task run',
    automation:'user workspace',
    service:'user workspace session task run',
    job:'workspace session task run',
    runner:'user workspace session task run',
  },
  distribution: {
    catalog:'user',
    'package-source':'user',
    'package-recovery':'user',
    'sub-plugin':'user workspace',
  },
}

export const CONTRIBUTION_RULES = Object.freeze(Object.fromEntries(
  Object.entries(rules).map(([family,points])=>[family,Object.freeze(Object.fromEntries(
    Object.entries(points).map(([point,scopes])=>[point,Object.freeze(scopes.split(' '))]),
  ))]),
))
export const CONTRIBUTION_POINTS = Object.freeze(Object.fromEntries(
  Object.entries(CONTRIBUTION_RULES).map(([family,points])=>[family,Object.freeze(Object.keys(points))]),
))

export function isContributionScope({family,point},scope){
  return Object.hasOwn(CONTRIBUTION_RULES,family)&&Object.hasOwn(CONTRIBUTION_RULES[family],point)&&
    CONTRIBUTION_RULES[family][point].includes(scope)
}

const identifier=/^[a-z0-9][a-z0-9._-]{0,79}$/
const keys=['contract','id','family','point','scope','required','permissions']
const validId=value=>typeof value==='string'&&identifier.exec(value)?.[0]===value
const ownData=(object,key)=>Object.getOwnPropertyDescriptor(object,key)

function readPermissions(value){
  if(!Array.isArray(value)||value.length>16||Reflect.ownKeys(value).length!==value.length+1)return
  const permissions=new Set()
  for(let index=0;index<value.length;index++){
    const field=ownData(value,index)
    if(!field||!field.enumerable||!Object.hasOwn(field,'value')||!validId(field.value)||permissions.has(field.value))return
    permissions.add(field.value)
  }
  return Object.freeze([...permissions])
}

/** Negotiates the declaration only. The host owns the supported address predicate and runtime authorization. */
export function admitHostContribution(value,supports){
  if(!value||typeof value!=='object'||Array.isArray(value)||Reflect.ownKeys(value).length!==keys.length)
    return {status:'invalid'}
  const prototype=Object.getPrototypeOf(value)
  if(prototype!==null&&prototype!==Object.prototype)return {status:'invalid'}
  const row={}
  for(const key of keys){
    const field=ownData(value,key)
    if(!field||!field.enumerable||!Object.hasOwn(field,'value'))return {status:'invalid'}
    row[key]=field.value
  }
  const {contract,id,family,point,scope,required}=row
  const permissions=readPermissions(row.permissions)
  if(typeof contract!=='string'||!validId(id)||!validId(family)||!validId(point)||
    !CONTRIBUTION_SCOPES.includes(scope)||typeof required!=='boolean'||!permissions)return {status:'invalid'}
  const address=Object.freeze({family,point})
  if(contract!==HOST_CONTRIBUTION||!isContributionScope(address,scope)||supports(address,scope)!==true)
    return {status:required?'required-unavailable':'optional-unavailable'}
  return {status:'supported',declaration:Object.freeze({contract,id,family,point,scope,required,permissions})}
}
