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
export const HOST_TARGETS=Object.freeze(['win32-x64','darwin-arm64','darwin-x64','linux-x64','linux-arm64'])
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
  let manifestUrl,manifestUrls
  if(value.schema===HOST_SOURCE&&(keys(value,'keyId,manifestUrl,publicKey,schema')||
    keys(value,'keyId,manifestUrl,manifestUrls,publicKey,schema'))){
    manifestUrl=releaseUrl(value.manifestUrl)
    if(Object.hasOwn(value,'manifestUrls')){
      if(!Array.isArray(value.manifestUrls)||value.manifestUrls.length<1||value.manifestUrls.length>6)
        throw Error('invalid host release trust')
      const parsed=value.manifestUrls.map(releaseUrl)
      if(parsed.some(u=>!u))throw Error('invalid host release trust')
      manifestUrls=Object.freeze([...new Set([manifestUrl,...parsed].filter(Boolean))])
    }else if(manifestUrl){
      manifestUrls=Object.freeze([manifestUrl])
    }
  }else if(keys(value,'branch,keyId,publicKey,repository')&&match(repository,value.repository)&&
    match(reference,value.branch)&&!['.','..'].includes(value.branch)&&
    !value.repository.split('/').some(part=>['.','..'].includes(part))){
    manifestUrl='https://raw.githubusercontent.com/'+value.repository+'/'+value.branch+'/host-win32-x64.json'
    manifestUrls=Object.freeze([manifestUrl])
  }
  if(!manifestUrl||!manifestUrls?.length)throw Error('invalid host release trust')
  const raw=Buffer.from(value.publicKey,'base64')
  if(raw.length!==32||raw.toString('base64')!==value.publicKey)throw Error('invalid host release key')
  return Object.freeze({...value,publicKey:createPublicKey({format:'der',type:'spki',
    key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])}),
    manifestUrl,manifestUrls})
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

export function verifyHostRelease(envelope,source,current,now=Date.now(),expectedTarget='win32-x64'){
  if(!source||!Buffer.isBuffer(envelope)||envelope.length>16384||!validVersion(current)||!HOST_TARGETS.includes(expectedTarget))
    throw Error('invalid host update input')
  const item=JSON.parse(envelope.toString('utf8'))
  const schema=source.schema===HOST_SOURCE?HOST_CATALOG:HOST_RELEASE
  if(!keys(item,'keyId,payload,schema,signature')||item.schema!==schema||item.keyId!==source.keyId||
    !match(base64url,item.payload)||!match(base64url,item.signature))throw Error('invalid host release envelope')
  const payload=Buffer.from(item.payload,'base64url'),signature=Buffer.from(item.signature,'base64url')
  if(payload.toString('base64url')!==item.payload||signature.toString('base64url')!==item.signature||
    signature.length!==64||!verify(null,payload,source.publicKey,signature))throw Error('host release signature rejected')
  const signed=JSON.parse(payload.toString('utf8'))
  if(signed?.schema!==schema||signed.target!==expectedTarget||signed.contract!==HOST_CONTRIBUTION)
    throw Error('incompatible host release')
  const issued=parseCatalogUtcTime(signed.issuedAt),expires=parseCatalogUtcTime(signed.expiresAt)
  const maxValidity=schema===HOST_CATALOG?732*24*60*60*1000:30*24*60*60*1000
  if(issued===undefined||expires===undefined||now<issued||now>=expires||expires-issued>maxValidity)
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

export async function fetchHostReleaseManifest(source,fetcher){
  const receive=source.schema===HOST_SOURCE?downloadHttpsBounded:download
  const urls=source.manifestUrls??[source.manifestUrl]
  if(urls.length<=1){
    const ctrl=new AbortController()
    return await receive(urls[0],16384,ctrl.signal,fetcher)
  }
  // Prefer GitHub when fast; launch fast backup mirror after 1.2s head-start if primary hasn't completed
  return await new Promise((resolve,reject)=>{
    const ctrls=urls.map(()=>new AbortController())
    const timers=[]
    let settled=false,pending=0,lastErr
    const finish=(ok,val)=>{
      if(settled)return
      settled=true
      for(const t of timers)clearTimeout(t)
      for(const c of ctrls)c.abort()
      ok?resolve(val):reject(val)
    }
    const launch=idx=>{
      if(settled||idx>=urls.length)return
      pending++
      receive(urls[idx],16384,ctrls[idx].signal,fetcher).then(
        bytes=>finish(true,bytes),
        err=>{
          lastErr=err
          pending--
          if(idx+1<urls.length&&pending===0)launch(idx+1)
          else if(pending===0&&idx+1>=urls.length)finish(false,lastErr??Error('host release source unavailable'))
        },
      )
    }
    launch(0)
    for(let i=1;i<urls.length;i++){
      timers.push(setTimeout(()=>{if(!settled)launch(i)},1200*i))
    }
  })
}

export const OFFICIAL_COS_ORIGIN='https://17os-1373237692.cos.ap-shanghai.myqcloud.com'
export const GITHUB_FAST_THRESHOLD_BPS=2*1024*1024 // 2.0 MB/s: when both sources are fast, prefer GitHub

export function isGithubDownloadUrl(rawUrl){
  try{
    const h=new URL(rawUrl).hostname.toLowerCase()
    return h==='github.com'||h.endsWith('.githubusercontent.com')
  }catch{
    return false
  }
}

export function resolveHostInstallerUrls(release,fileName){
  const list=[]
  const add=raw=>{
    const clean=releaseUrl(raw)
    if(clean&&!list.includes(clean))list.push(clean)
  }
  const hasAsset=validVersion(release?.version)&&typeof fileName==='string'&&/^[A-Za-z0-9._-]+$/.test(fileName)
  if(hasAsset){
    add(`https://github.com/canyexuanfan/17OS/releases/download/v${release.version}/${fileName}`)
    add(`${OFFICIAL_COS_ORIGIN}/core/${release.version}/${fileName}`)
  }
  add(release?.url)
  if(hasAsset){
    add(`https://17os.hnwen17.top/dl/core/${release.version}/${fileName}`)
  }
  return list
}

export async function probeInstallerSpeed(source,url,fetcher,probeBytes=524288,windowMs=2600){
  const ctrl=new AbortController()
  const started=Date.now()
  let bytes=0
  const timer=setTimeout(()=>ctrl.abort(),windowMs)
  try{
    const res=await openHostReleaseInstaller(source,url,ctrl.signal,fetcher,{range:`bytes=0-${probeBytes-1}`})
    if(!res?.body)return {url,ok:false,bytes:0,bps:0}
    for await(const chunk of res.body){
      bytes+=chunk.byteLength
      if(bytes>=probeBytes){
        ctrl.abort()
        break
      }
    }
  }catch{
    // Aborted at windowMs or probeBytes completion — compute actual throughput from bytes received so far
  }finally{
    clearTimeout(timer)
    ctrl.abort()
  }
  const elapsedMs=Math.max(15,Date.now()-started)
  const bps=bytes>0?Math.round((bytes*1000)/elapsedMs):0
  return {url,ok:bytes>0,bytes,bps}
}

export function rankProbedInstallerUrls(urls,probes,fastThresholdBps=GITHUB_FAST_THRESHOLD_BPS){
  if(!Array.isArray(urls)||urls.length<=1)return [...(urls??[])]
  const scoreMap=new Map(probes.map(p=>[p.url,p]))
  const ghUrl=urls.find(isGithubDownloadUrl)
  const ghBps=ghUrl?(scoreMap.get(ghUrl)?.bps??0):0
  const fastestNonGh=Math.max(0,...urls.filter(u=>u!==ghUrl).map(u=>scoreMap.get(u)?.bps??0))
  // Rule: Prefer fastest source; if BOTH are fast (GitHub >= fastThresholdBps and >= 55% of fastest mirror, or within 15%), prefer GitHub!
  const preferGithub=Boolean(
    ghUrl&&ghBps>0&&(
      ghBps>=fastestNonGh*0.85||
      (ghBps>=fastThresholdBps&&ghBps>=fastestNonGh*0.55)
    ),
  )
  return [...urls].sort((a,b)=>{
    if(preferGithub){
      if(a===ghUrl)return -1
      if(b===ghUrl)return 1
    }
    const diff=(scoreMap.get(b)?.bps??-1)-(scoreMap.get(a)?.bps??-1)
    return diff!==0?diff:urls.indexOf(a)-urls.indexOf(b)
  })
}

export async function selectFastestInstallerUrls(source,urls,fetcher,{probeBytes=524288,windowMs=2600}={}){
  if(!Array.isArray(urls)||urls.length<=1)return [...(urls??[])]
  const candidates=urls.slice(0,2)
  const probes=await Promise.all(candidates.map(u=>probeInstallerSpeed(source,u,fetcher,probeBytes,windowMs)))
  return rankProbedInstallerUrls(urls,probes)
}

export function openHostReleaseInstaller(source,url,signal,fetcher,extraHeaders){
  if(source.schema===HOST_SOURCE)return openPublicDownload(url,signal,fetcher,extraHeaders)
  return openApprovedDownload(url,signal,fetcher)
}

export async function checkHostRelease(source,current,fetcher,expectedTarget='win32-x64'){
  if(!source)return {status:'unconfigured'}
  return verifyHostRelease(await fetchHostReleaseManifest(source,fetcher),source,current,Date.now(),expectedTarget)
}
