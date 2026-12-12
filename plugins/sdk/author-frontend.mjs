import {readDockLayout} from './workspace-dock-layout.mjs'
import {validSkinStyleObject} from './skin-contract.mjs'

export const AUTHOR_FRONTEND_FILE='host-frontend.v1.json'
export const AUTHOR_FRONTEND='s17.desktop.frontend/1'
export const AUTHOR_SETTINGS_BYTES=4096

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value))
const exact=(value,keys)=>record(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
const matches=(pattern,value)=>typeof value==='string'&&pattern.exec(value)?.[0]===value
const id=value=>matches(/^[a-z0-9][a-z0-9._-]{0,79}$/,value)
const text=(value,limit)=>typeof value==='string'&&value.length<=limit&&value.trim().length>0
const integer=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max
const list=(value,limit,valid)=>Array.isArray(value)&&value.length<=limit&&value.every(valid)
const unique=values=>new Set(values).size===values.length

const actionTypes=['open-view','notice']
const fields=['id','label','type','default']
const choices=['value','label']

function fieldValue(field,value){
  switch(field.type){
    case 'text':return typeof value==='string'&&value.length<=field.maxLength&&(!field.required||value.trim().length>0)
    case 'boolean':return typeof value==='boolean'
    case 'integer':return integer(value,field.min,field.max)
    case 'select':return field.options.some(option=>option.value===value)
    default:return false
  }
}

function validField(field){
  if(!record(field)||!id(field.id)||!text(field.label,80))return false
  const range=field.type==='integer'&&exact(field,[...fields,'min','max'])&&
    integer(field.min,-1_000_000,1_000_000)&&integer(field.max,field.min,1_000_000)
  const enterText=field.type==='text'&&exact(field,[...fields,'required','maxLength'])&&
    typeof field.required==='boolean'&&integer(field.maxLength,1,256)
  const select=field.type==='select'&&exact(field,[...fields,'options'])&&
    list(field.options,12,option=>exact(option,choices)&&id(option.value)&&text(option.label,80))&&
    unique(field.options.map(option=>option.value))
  return Boolean((range||enterText||select||field.type==='boolean'&&exact(field,fields))&&fieldValue(field,field.default))
}

export function validateAuthorSettings(fields,values){
  if(!record(values)||Object.keys(values).length>fields.length||
    Object.keys(values).some(key=>!fields.some(field=>field.id===key)))return {status:'invalid',fields:[]}
  const invalid=fields.filter(field=>!Object.hasOwn(values,field.id)||!fieldValue(field,values[field.id])).map(field=>field.id)
  if(invalid.length)return {status:'invalid',fields:invalid}
  return {status:'valid',values:Object.fromEntries(fields.map(field=>[field.id,values[field.id]]))}
}

const dictionary=(value,limit,valid)=>record(value)&&Object.keys(value).length<=limit&&
  Object.entries(value).every(([key,item])=>id(key)&&valid(item))

function validDeclaration({kind,data}){
  switch(kind){
    case 'skin':return record(data)&&Object.hasOwn(data,'tokens')&&
      Object.keys(data).every(k=>k==='tokens'||k==='style')&&
      dictionary(data.tokens,16,token=>matches(/^#[a-f0-9]{6}$/i,token))&&
      (data.style===undefined||validSkinStyleObject(data.style))
    case 'layout':
    case 'workspace-preset':return exact(data,['title','layout'])&&text(data.title,80)&&Boolean(readDockLayout(data.layout))
    case 'language':return exact(data,['locale','messages'])&&matches(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/,data.locale)&&
      dictionary(data.messages,128,value=>text(value,160))
    case 'keymap':return exact(data,['bindings'])&&list(data.bindings,24,item=>exact(item,['shortcut','action'])&&
      text(item.shortcut,48)&&id(item.action))
    case 'mode':return exact(data,['title','summary'])&&text(data.title,80)&&text(data.summary,160)
    default:return false
  }
}

const validView=view=>exact(view,['id','actions'])&&id(view.id)&&list(view.actions,8,id)&&unique(view.actions)
const validAction=action=>exact(action,['id','title','kind','target'])&&id(action.id)&&text(action.title,80)&&
  actionTypes.includes(action.kind)&&(action.kind==='open-view'?id(action.target):text(action.target,160))
const validForm=form=>exact(form,['id','view','version','fields'])&&id(form.id)&&id(form.view)&&
  integer(form.version,1,65535)&&list(form.fields,12,validField)&&form.fields.length>0&&unique(form.fields.map(field=>field.id))
const validPreset=item=>exact(item,['id','kind','data'])&&id(item.id)&&validDeclaration(item)

export function admitAuthorFrontend(value){
  return exact(value,['schema','views','actions','forms','declarations'])&&value.schema===AUTHOR_FRONTEND&&
    list(value.views,24,validView)&&list(value.actions,24,validAction)&&list(value.forms,8,validForm)&&
    list(value.declarations,24,validPreset)&&['views','actions','forms','declarations'].every(key=>
      unique(value[key].map(row=>row.id)))&&unique(value.forms.map(form=>form.view))
}
