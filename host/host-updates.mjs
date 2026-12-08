import {createPublicKey,verify} from 'node:crypto'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {compareVersions} from '../plugins/sdk/semver.mjs'
import {download,openApprovedDownload} from '../plugins/marketplace/catalog.mjs'
import {downloadHttpsBounded} from '../plugins/marketplace/community-feed.mjs'
import {communityUrl,openPublicDownload} from '../plugins/marketplace/community-network.mjs'
import {parseCatalogUtcTime} from '../plugins/marketplace/market-catalog-time.mjs'

export const HOST_RELEASE='s17.desktop.host-release/1'
export const HOST_SOURCE='s17.desktop.host-source/1'
export const HOST_CATALOG='s17.desktop.host-catalog/1'
const repository=/^[A-Za-z0-9_-]{1,70}\/[A-Za-z0-9_.-]{1,70}$/
const reference=/^[A-Za-z0-9_.-]{1,100}$/
const version=/^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/
const sha=/^[a-f0-9]{64}$/
const base64url=/^[A-Za-z0-9_-]+$/
const keys=(value,sorted)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join()===sorted
const match=(regex,value)=>typeof value==='string'&&regex.exec(value)?.[0]===value
const validVersion=value=>match(version,value)&&value.split('.').every(part=>Number(part)<=65535)
const validAsset=value=>validVersion(value.version)&&match(sha,value.sha256)&&
  Number.isSafeInteger(value.bytes)&&value.bytes>0&&value.bytes<=1024**3
const releaseUrl=value=>typeof value==='string'&&value.length<=768&&match(/^[!-~]+$/,value)?communityUrl(value)?.href:undefined

export function hostReleaseSource(value){
  if(value===null)return null
  if(!value||!match(reference,value.keyId)||
    typeof value.publicKey!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(value.publicKey))
    throw Error('invalid host release trust')
  let manifestUrl
  if(keys(value,'keyId,manifestUrl,publicKey,schema')&&value.schema===HOST_SOURCE)
    manifestUrl=releaseUrl(value.manifestUrl)
  else if(keys(value,'branch,keyId,publicKey,repository')&&match(repository,value.repository)&&
    match(reference,value.branch)&&!['.','..'].includes(value.branch)&&
    !value.repository.split('/').some(part=>['.','..'].includes(part)))
    manifestUrl='https://raw.githubusercontent.com/'+value.repository+'/'+value.branch+'/host-win32-x64.json'
  if(!manifestUrl)throw Error('invalid host release trust')
  const raw=Buffer.from(value.publicKey,'base64')
  if(raw.length!==32||raw.toString('base64')!==value.publicKey)throw Error('invalid host release key')
  return Object.freeze({...value,publicKey:createPublicKey({format:'der',type:'spki',
    key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])}),
    manifestUrl})
}

export function admitHostUpdatePolicy(bytes,marketKeys){
  try{
    if(!Buffer.isBuffer(bytes)||bytes.length>16384)throw Error('invalid host release trust size')
    const config=JSON.parse(bytes.toString('utf8'))
    if(config&&marketKeys.includes(config.publicKey))throw Error('market trust cannot sign a host update')
    return {source:hostReleaseSource(config),invalid:false}
  }catch{
    return {source:null,invalid:true}
  }
}

export function verifyHostRelease(envelope,source,current,now=Date.now()){
  if(!source||!Buffer.isBuffer(envelope)||envelope.length>16384||!validVersion(current))
    throw Error('invalid host update input')
  const item=JSON.parse(envelope.toString('utf8'))
  const schema=source.schema===HOST_SOURCE?HOST_CATALOG:HOST_RELEASE
  if(!keys(item,'keyId,payload,schema,signature')||item.schema!==schema||item.keyId!==source.keyId||
    !match(base64url,item.payload)||!match(base64url,item.signature))throw Error('invalid host release envelope')
  const payload=Buffer.from(item.payload,'base64url'),signature=Buffer.from(item.signature,'base64url')
  if(payload.toString('base64url')!==item.payload||signature.toString('base64url')!==item.signature||
    signature.length!==64||!verify(null,payload,source.publicKey,signature))throw Error('host release signature rejected')
  const signed=JSON.parse(payload.toString('utf8'))
  if(signed?.schema!==schema||signed.target!=='win32-x64'||signed.contract!==HOST_CONTRIBUTION)
    throw Error('incompatible host release')
  const issued=parseCatalogUtcTime(signed.issuedAt),expires=parseCatalogUtcTime(signed.expiresAt)
  if(issued===undefined||expires===undefined||now<issued||now>=expires||expires-issued>30*24*60*60*1000)
    throw Error('host release expired or not yet valid')
  if(schema===HOST_CATALOG)return selectCatalogRelease(signed,current)
  if(!keys(signed,'bytes,contract,expiresAt,issuedAt,repository,schema,sha256,tag,target,version')||
    signed.repository!==source.repository||!validAsset(signed)||!match(reference,signed.tag)||['.','..'].includes(signed.tag))
    throw Error('incompatible host release')
  if(compareVersions(signed.version,current)<=0)return {status:'current',version:current}
  return {status:'available',version:signed.version,bytes:signed.bytes,sha256:signed.sha256,
    url:'https://github.com/'+signed.repository+'/releases/download/'+signed.tag+'/17-OS-'+signed.version+'-x64-setup.exe'}
}

function selectCatalogRelease(catalog,current){
  if(!keys(catalog,'contract,expiresAt,issuedAt,releases,schema,target')||!Array.isArray(catalog.releases)||
    catalog.releases.length>16)throw Error('invalid host release catalog')
  const seen=new Set()
  let newest={status:'current',version:current}
  for(const item of catalog.releases){
    const url=releaseUrl(item?.url)
    if(!keys(item,'bytes,sha256,url,version')||!validAsset(item)||!url||seen.has(item.version))
      throw Error('invalid or duplicate host catalog release')
    seen.add(item.version)
    if(compareVersions(item.version,newest.version)>0)newest={...item,url,status:'available'}
  }
  return newest
}

export function fetchHostReleaseManifest(source,fetcher){
  const receive=source.schema===HOST_SOURCE?downloadHttpsBounded:download
  return receive(source.manifestUrl,16384,AbortSignal.timeout(10000),fetcher)
}

export function openHostReleaseInstaller(source,url,signal,fetcher){
  const open=source.schema===HOST_SOURCE?openPublicDownload:openApprovedDownload
  return open(url,signal,fetcher)
}

export async function checkHostRelease(source,current,fetcher){
  if(!source)return {status:'unconfigured'}
  return verifyHostRelease(await fetchHostReleaseManifest(source,fetcher),source,current)
}
