import {randomUUID} from 'node:crypto'
import {lstat,mkdir,open,realpath,rename,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {OFFICIAL_SKIN,isAuthorSkin} from '../plugins/marketplace/author-market-release.mjs'

export const controlStateLimit=512*1024
export const initialControlState=()=>({revision:0,enabled:true,active:null,previous:null,watermark:null})
const missing=error=>error?.code==='ENOENT'
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b

function validSettings(settings){
  return settings&&typeof settings==='object'&&!Array.isArray(settings)&&Object.keys(settings).length<=16&&
    Object.values(settings).every(row=>row&&Number.isSafeInteger(row.revision)&&row.revision>0&&
      Number.isInteger(row.version)&&row.version>0&&row.version<=65535&&
      row.values&&typeof row.values==='object'&&!Array.isArray(row.values)&&Object.keys(row.values).length<=12&&
      Object.values(row.values).every(value=>typeof value==='boolean'||Number.isSafeInteger(value)||
        typeof value==='string'&&value.length<=256))
}

function validCommunityList(list){
  if(!Array.isArray(list)||list.length>128)return false
  const seen=new Set()
  for(const item of list){
    if(!item||typeof item!=='object'||Array.isArray(item)||
      typeof item.packageId!=='string'||!item.packageId||seen.has(item.packageId)||
      typeof item.version!=='string'||typeof item.signingKey!=='string'||
      typeof item.sourceUrl!=='string'||!['open-source','proprietary'].includes(item.licenseType)||
      typeof item.enabled!=='boolean'||!Array.isArray(item.requestedPermissions)||
      item.uiSettings!==undefined&&!validSettings(item.uiSettings))return false
    if(isAuthorSkin(item.packageId)&&(!validSkinWitness(item)||
      item.previous!==undefined&&(!validSkinWitness(item.previous)||item.previous.packageId!==item.packageId||
        item.previous.previous!==undefined)))return false
    seen.add(item.packageId)
  }
  return true
}

const SHA256_DIGEST=/^sha256:[a-f0-9]{64}$/

function validSkinWitness(row){
  if(!row||typeof row!=='object'||Array.isArray(row)||row.delivery!==OFFICIAL_SKIN||
    typeof row.releaseId!=='string'||typeof row.version!=='string'||row.releaseId.length>150||
    row.releaseId!==row.packageId+'@'+row.version||
    !Number.isSafeInteger(row.installedAt)||row.installedAt<0||
    typeof row.signature!=='string'||row.signature.length===0)return false
  const hasInline=typeof row.catalog==='string'&&row.catalog.length>0&&
    typeof row.archive==='string'&&row.archive.length>0
  const hasCas=typeof row.catalogDigest==='string'&&SHA256_DIGEST.test(row.catalogDigest)&&
    typeof row.sha256==='string'&&SHA256_DIGEST.test(row.sha256)
  return hasInline||hasCas
}

export function parseControlState(bytes){
  const value=JSON.parse(bytes.toString('utf8'))
  const keys=value&&typeof value==='object'&&!Array.isArray(value)?Object.keys(value).sort().join():''
  const validKeys=keys==='active,enabled,previous,revision,watermark'||
    keys==='active,community,enabled,previous,revision,watermark'&&validCommunityList(value.community)
  if(!validKeys||
    !Number.isSafeInteger(value.revision)||value.revision<0||typeof value.enabled!=='boolean'||
    (value.watermark!==null&&(!value.watermark||!Number.isSafeInteger(value.watermark.sequence)||
      typeof value.watermark.hash!=='string'||
      value.watermark.skin!==undefined&&(!value.watermark.skin||!Number.isSafeInteger(value.watermark.skin.sequence)||
        value.watermark.skin.sequence<1||typeof value.watermark.skin.hash!=='string'||
        !/^sha256:[a-f0-9]{64}$/.test(value.watermark.skin.hash)))))
    throw Error('invalid plugin state schema')
  return value
}

export class ControlStore {
  #root
  constructor(root){this.#root=root}
  async #file(){
    await mkdir(this.#root,{recursive:true})
    if(!samePath(await realpath(this.#root),this.#root))throw Error('control directory redirected')
    return join(this.#root,'plugin-control.json')
  }
  async read(){
    const path=await this.#file()
    const entry=await lstat(path).catch(error=>{if(!missing(error))throw error})
    if(!entry)return initialControlState()
    if(!entry.isFile()||entry.nlink!==1||entry.size>controlStateLimit)throw Error('invalid plugin control state')
    const file=await open(path,'r')
    try{
      const before=await file.stat()
      const bytes=Buffer.alloc(entry.size+1)
      const {bytesRead}=await file.read(bytes)
      const after=await lstat(path)
      if(before.ino!==entry.ino||before.dev!==entry.dev||bytesRead!==entry.size||
        after.ino!==entry.ino||after.dev!==entry.dev||after.size!==entry.size||after.mtimeMs!==entry.mtimeMs)
        throw Error('plugin state changed during read')
      return parseControlState(bytes.subarray(0,bytesRead))
    }finally{await file.close()}
  }
  async write(value){
    const path=await this.#file(),temp=path+'.'+randomUUID()+'.part'
    const bytes=Buffer.from(JSON.stringify(value))
    if(bytes.length>controlStateLimit)throw Error('plugin state exceeds its byte budget')
    const file=await open(temp,'wx')
    try{
      try{await file.writeFile(bytes);await file.sync()}finally{await file.close()}
      await rename(temp,path)
    }catch(error){await unlink(temp).catch(()=>{});throw error}
  }
}
