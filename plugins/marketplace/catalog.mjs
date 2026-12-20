import {createPublicKey,verify} from 'node:crypto'
import {effectivePermissions} from '../sdk/schema.mjs'
import {AUTHOR_CONTRIBUTION_FILE,AUTHOR_SEARCH_FILE,AUTHOR_VIEW_FILE} from '../sdk/author-contribution.mjs'
import {AUTHOR_FRONTEND_FILE} from '../sdk/author-frontend.mjs'
import {AUTHOR_RUNTIME_ARCHIVE_BYTES,AUTHOR_RUNTIME_FILE} from '../sdk/author-runtime.mjs'
import {sha256,verifySignedStatement} from '../sdk/sign.mjs'
import {verifyArchive} from '../sdk/pack.mjs'
import {admitAuthorMarketRelease,authorArchiveAssetName,isApprovedPublicHttpsHost,isAuthorSkin} from './author-market-release.mjs'
import {fetchCommunity,isTransientNetworkError} from './community-network.mjs'
import {parseCatalogUtcTime} from './market-catalog-time.mjs'

export const MARKETPLACE='shiqi.marketplace'
export const CATALOG_LIMIT=256*1024
export const MARKETPLACE_ARCHIVE_LIMIT=256*1024
export const OFFICIAL_PLUGIN_ARCHIVE_LIMIT=AUTHOR_RUNTIME_ARCHIVE_BYTES
export const MARKETPLACE_UI_ENTRY='ui/market-view.mjs'
export const MARKETPLACE_STYLE_ENTRY='ui/market.css'
const MARKETPLACE_ALLOWED_FILES=new Set(['PLUGIN.md','README.md',MARKETPLACE_UI_ENTRY,MARKETPLACE_STYLE_ENTRY])
const DEFAULT_APPROVED_HOSTS=Object.freeze([
  'github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
])
const base64url=/^[A-Za-z0-9_-]+$/
const sameKeys=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).sort().join()===expected

export function resolveCatalogUrls(source){
  const list=[]
  if(Array.isArray(source?.catalogUrls)){
    for(const item of source.catalogUrls){
      if(typeof item==='string'&&item.trim()&&!list.includes(item.trim()))list.push(item.trim())
    }
  }
  if(typeof source?.catalogUrl==='string'&&source.catalogUrl.trim()&&!list.includes(source.catalogUrl.trim())){
    list.push(source.catalogUrl.trim())
  }
  return list
}

export function resolveDirectoryUrls(source){
  const list=[]
  if(Array.isArray(source?.directoryUrls)){
    for(const item of source.directoryUrls){
      if(typeof item==='string'&&item.trim()&&!list.includes(item.trim()))list.push(item.trim())
    }
  }
  if(typeof source?.directoryUrl==='string'&&source.directoryUrl.trim()&&!list.includes(source.directoryUrl.trim())){
    list.push(source.directoryUrl.trim())
  }
  return list
}

export function sourceApprovedHosts(source=null){
  const hosts=new Set(DEFAULT_APPROVED_HOSTS)
  if(!source||typeof source!=='object')return hosts
  const candidates=[
    ...resolveCatalogUrls(source),
    ...resolveDirectoryUrls(source),
    ...(Array.isArray(source.packageBaseUrls)?source.packageBaseUrls:[]),
    ...(Array.isArray(source.approvedOrigins)?source.approvedOrigins:[]),
  ]
  for(const raw of candidates){
    if(typeof raw!=='string')continue
    try{
      const sample=raw.replaceAll('{tag}','release')
      const parsed=new URL(sample)
      if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password&&!parsed.port&&
        isApprovedPublicHttpsHost(parsed.hostname)){
        hosts.add(parsed.hostname.toLowerCase())
      }
    }catch{}
  }
  return hosts
}

export function resolveReleaseAssetUrls(release,assetName,source=null){
  const urls=[]
  const add=u=>{if(typeof u==='string'&&u&&!urls.includes(u))urls.push(u)}
  let tag=''
  try{
    const segs=new URL(release.source).pathname.split('/').filter(Boolean)
    tag=segs.at(-1)??''
  }catch{}
  if(Array.isArray(source?.packageBaseUrls)){
    for(const base of source.packageBaseUrls){
      if(typeof base!=='string'||!base.trim())continue
      const trimmed=base.trim()
      if(trimmed.includes('{tag}')){
        if(tag){
          const prefix=trimmed.replaceAll('{tag}',tag)
          add((prefix.endsWith('/')?prefix:prefix+'/')+assetName)
        }
      }else{
        const prefix=trimmed.endsWith('/')?trimmed:trimmed+'/'
        add(tag?`${prefix}${tag}/${assetName}`:`${prefix}${assetName}`)
      }
    }
  }
  if(Array.isArray(release.mirrors)){
    for(const m of release.mirrors)add(m+assetName)
  }
  add(release.source+assetName)
  return urls
}

export async function openApprovedDownload(url,signal,fetcher=fetchCommunity,allowedHosts=null){
  const hosts=allowedHosts??sourceApprovedHosts(null)
  let next=new URL(url)
  for(let hop=0;hop<=5;hop++){
    signal.throwIfAborted()
    if(next.protocol!=='https:'||next.username||next.password||!hosts.has(next.hostname.toLowerCase())||next.port)
      throw Error('unapproved market source')
    let response,lastErr
    const maxAttempts=fetcher===fetchCommunity?3:1
    for(let attempt=1;attempt<=maxAttempts;attempt++){
      signal.throwIfAborted()
      try{
        response=await fetcher(next.href,{redirect:'manual',credentials:'omit',cache:'no-store',signal})
        lastErr=undefined
        break
      }catch(err){
        lastErr=err
        if(attempt>=maxAttempts||signal.aborted||!isTransientNetworkError(err))throw err
        await new Promise(r=>setTimeout(r,300*attempt))
      }
    }
    if(lastErr)throw lastErr
    if(response.status>=300&&response.status<400){
      const location=response.headers.get('location')
      await response.body?.cancel()
      if(!location||hop===5)throw Error('invalid market redirect')
      next=new URL(location,next)
      continue
    }
    if(!response.ok||!response.body){await response.body?.cancel();throw Error('market source unavailable')}
    return response
  }
  throw Error('market redirect limit')
}

export async function download(url,limit,signal,fetcher=fetchCommunity,allowedHosts=null,maxBudget=MARKETPLACE_ARCHIVE_LIMIT,onProgress=null){
  if(!Number.isSafeInteger(limit)||limit<1||limit>maxBudget)throw Error('invalid byte budget')
  const response=await openApprovedDownload(url,signal,fetcher,allowedHosts)
  const rawLen=Number(response.headers?.get?.('content-length')||0)
  const totalBytes=Number.isFinite(rawLen)&&rawLen>0&&rawLen<=limit?rawLen:limit
  const chunks=[]
  let bytes=0
  onProgress?.({phase:'downloading',downloadedBytes:0,totalBytes,url})
  for await(const chunk of response.body){
    signal.throwIfAborted()
    bytes+=chunk.byteLength
    if(bytes>limit)throw Error('market download exceeded its byte budget')
    chunks.push(Buffer.from(chunk))
    onProgress?.({phase:'downloading',downloadedBytes:bytes,totalBytes,url})
  }
  return Buffer.concat(chunks,bytes)
}

export async function downloadFromMirrors(urls,limit,signalOrTimeoutMs,fetcher=fetchCommunity,allowedHosts=null,maxBudget=MARKETPLACE_ARCHIVE_LIMIT,onProgress=null){
  if(!Array.isArray(urls)||!urls.length)throw Error('market source unavailable')
  const externalSignal=typeof signalOrTimeoutMs==='object'&&signalOrTimeoutMs?signalOrTimeoutMs:null
  externalSignal?.throwIfAborted?.()
  if(urls.length===1){
    const singleCtrl=new AbortController()
    const sig=externalSignal?AbortSignal.any([externalSignal,singleCtrl.signal]):singleCtrl.signal
    return await download(urls[0],limit,sig,fetcher,allowedHosts,maxBudget,onProgress)
  }

  // Zero total wall-clock timeout! Give primary (GitHub) a 1.4s head-start:
  // If GitHub is fast (finishes or streams >= 384 KB/s within 1.4s), GitHub wins without touching COS.
  // If GitHub is slow or stalled, race Tencent COS (#2) immediately so the faster source wins!
  const racePair=urls.slice(0,2)
  const fallbackUrls=urls.slice(2)
  let primaryFast=false
  let primaryStartedAt=Date.now()
  let primaryBytes=0

  const raceWinner=await new Promise((resolve)=>{
    const ctrls=racePair.map(()=>new AbortController())
    let settled=false,pending=0,lastErr
    let backupTimer=null
    const finish=(ok,val)=>{
      if(settled)return
      settled=true
      if(backupTimer)clearTimeout(backupTimer)
      for(const c of ctrls)c.abort()
      resolve({ok,val})
    }
    const startCandidate=idx=>{
      if(settled||idx>=racePair.length)return
      pending++
      const sig=externalSignal?AbortSignal.any([externalSignal,ctrls[idx].signal]):ctrls[idx].signal
      const progressHook=idx===0
        ?ev=>{
            if(ev?.downloadedBytes>0){
              primaryBytes=ev.downloadedBytes
              const elapsed=Math.max(1,Date.now()-primaryStartedAt)
              if((primaryBytes*1000)/elapsed>=384*1024)primaryFast=true
            }
            onProgress?.(ev)
          }
        :onProgress
      download(racePair[idx],limit,sig,fetcher,allowedHosts,maxBudget,progressHook).then(
        buf=>finish(true,buf),
        err=>{
          lastErr=err
          pending--
          if(idx===0&&!settled&&backupTimer){
            clearTimeout(backupTimer)
            backupTimer=null
            startCandidate(1)
            return
          }
          if(pending===0)finish(false,lastErr)
        },
      )
    }
    primaryStartedAt=Date.now()
    startCandidate(0)
    backupTimer=setTimeout(()=>{
      backupTimer=null
      if(!settled&&!primaryFast)startCandidate(1)
    },1400)
  })

  if(raceWinner.ok)return raceWinner.val
  externalSignal?.throwIfAborted?.()

  let lastError=raceWinner.val
  for(const url of fallbackUrls){
    externalSignal?.throwIfAborted?.()
    onProgress?.({phase:'retrying',downloadedBytes:0,totalBytes:limit,url})
    const ctrl=new AbortController()
    const sig=externalSignal?AbortSignal.any([externalSignal,ctrl.signal]):ctrl.signal
    try{
      return await download(url,limit,sig,fetcher,allowedHosts,maxBudget,onProgress)
    }catch(error){
      lastError=error
      if(externalSignal?.aborted)throw error
    }
  }
  throw lastError??Error('market source unavailable')
}

export async function fetchVerifiedCatalog(source,_timeoutMs,admit=admitCatalog,fetcher=fetchCommunity,now=Date.now()){
  const urls=resolveCatalogUrls(source)
  if(!urls.length)throw Error('market source unavailable')
  const hosts=sourceApprovedHosts(source)
  const bytes=await downloadFromMirrors(urls,CATALOG_LIMIT,null,fetcher,hosts,CATALOG_LIMIT)
  return admit(bytes,source,now)
}

export function readSignedCatalog(bytes,source,limit=CATALOG_LIMIT){
  if(!Buffer.isBuffer(bytes)||bytes.length>limit)throw Error('invalid catalog length')
  const item=JSON.parse(bytes.toString('utf8'))
  if(!sameKeys(item,'keyId,payload,schema,signature')||item.schema!==2||typeof item.keyId!=='string'||
    typeof item.payload!=='string'||typeof item.signature!=='string'||
    !base64url.test(item.payload)||!base64url.test(item.signature)||!Object.hasOwn(source.catalogKeys,item.keyId))
    throw Error('invalid catalog envelope')
  const raw=Buffer.from(source.catalogKeys[item.keyId],'base64')
  const payload=Buffer.from(item.payload,'base64url'),signature=Buffer.from(item.signature,'base64url')
  const der=Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])
  if(raw.length!==32||signature.length!==64||!verify(null,payload,createPublicKey({key:der,format:'der',type:'spki'}),signature))
    throw Error('invalid catalog signature')
  return JSON.parse(payload.toString('utf8'))
}

export function admitCatalog(bytes,source,now=Date.now()){
  const catalog=readSignedCatalog(bytes,source)
  if(!sameKeys(catalog,'expiresAt,issuedAt,releases,schema,sequence')||catalog.schema!==2||
    !Number.isSafeInteger(catalog.sequence)||catalog.sequence<1||!Array.isArray(catalog.releases)||catalog.releases.length>256)
    throw Error('invalid catalog metadata')
  const issued=parseCatalogUtcTime(catalog.issuedAt), expires=parseCatalogUtcTime(catalog.expiresAt)
  if(issued===undefined||expires===undefined||now<issued||now>=expires)throw Error('catalog expired or not yet valid')
  const hosts=sourceApprovedHosts(source)
  const entries=new Map()
  for(const row of catalog.releases){
    const release=admitAuthorMarketRelease(row,hosts)
    if(!release||!source.trustedPublishers.includes(release.publisher))continue
    const key=release.packageId+'@'+release.version
    if(entries.has(key))throw Error('duplicate signed release')
    entries.set(key,release)
  }
  return {bytes,sequence:catalog.sequence,hash:sha256(bytes),expires,entries}
}

export function admitCatalogArchive(release,archive,signature){
  if(archive.length!==release.archiveBytes||signature.length!==release.signatureBytes||
    sha256(archive)!==release.packageSha256||sha256(signature)!==release.signatureSha256)
    throw Error('market package identity changed')
  const parsed=verifyArchive(archive)
  const signed=JSON.parse(signature.toString('utf8'))
  if(!parsed.ok||!verifySignedStatement(signed,release.signingKey).ok)throw Error('market package signature failed')
  const {manifest}=parsed, {statement}=signed
  if(statement.schema!=='s17.release-statement/0-candidate'||statement.publisher!==release.authorPublisher||
    statement.packageId!==release.packageId||statement.version!==release.version||
    statement.archiveSha256!==parsed.archiveSha256||statement.manifestSha256!==parsed.manifestSha256||
    manifest.publisher.id!==release.authorPublisher||manifest.publisher.signingKey!==release.signingKey||
    manifest.package.packageId!==release.packageId||manifest.package.version!==release.version)
    throw Error('market package signature identity changed')
  return parsed
}

export function admitMarketplace(release,archive,signature){
  if(release.packageId!==MARKETPLACE)throw Error('market package identity changed')
  const parsed=admitCatalogArchive(release,archive,signature)
  const {manifest,entries}=parsed
  const component=manifest.package.components[0]
  if(manifest.publisher.id!=='shiqi'||
    manifest.compatibility.hostContract.min!==1||manifest.compatibility.hostContract.max!==1||
    !manifest.compatibility.platforms.includes('win32-x64')||manifest.package.components.length!==1||
    component?.kind!=='app'||component.transport!=='none'||component.requestedPermissions.length||
    component.requiresConnection||component.requiresAuthentication||manifest.package.dependencies.length||
    manifest.package.requestedPermissions.length||manifest.contributions.tools.length||
    manifest.contributions.views.length||manifest.contributions.templates?.length||
    manifest.extensions?.extends?.length||
    entries.some(entry=>!MARKETPLACE_ALLOWED_FILES.has(entry.path)))throw Error('unsupported marketplace capabilities')
  const uiEntry=entries.find(entry=>entry.path===MARKETPLACE_UI_ENTRY)
  const styleEntry=entries.find(entry=>entry.path===MARKETPLACE_STYLE_ENTRY)
  if(Boolean(uiEntry)!==Boolean(styleEntry))throw Error('unsupported marketplace view')
  const views=manifest.extensions?.provides??[]
  if(!views.some(view=>view.id==='desktop.marketplace.cards')||
    views.some(view=>!['desktop.marketplace.cards','desktop.marketplace.search'].includes(view.id)||
      view.version!=='1.0.0'||view.contributionKinds.join()!=='views'))throw Error('unsupported marketplace view')
  return {
    version:release.version,
    sha256:release.packageSha256,
    search:views.some(view=>view.id==='desktop.marketplace.search'),
    uiFiles:uiEntry&&styleEntry?{entryBytes:uiEntry.data,styleBytes:styleEntry.data}:null,
  }
}

export async function acquireMarketplace(release,signal,fetcher=fetch,source=null,onProgress=null){
  const name=authorArchiveAssetName(release.packageId,release.version)
  if(!name||release.archiveBytes>MARKETPLACE_ARCHIVE_LIMIT)throw Error('marketplace package exceeds the host budget')
  const hosts=sourceApprovedHosts(source)
  const archiveUrls=resolveReleaseAssetUrls(release,name,source)
  const sigUrls=resolveReleaseAssetUrls(release,name+'.sig.json',source)
  const archive=await downloadFromMirrors(archiveUrls,release.archiveBytes,signal,fetcher,hosts,MARKETPLACE_ARCHIVE_LIMIT,onProgress)
  const signature=await downloadFromMirrors(sigUrls,release.signatureBytes,signal,fetcher,hosts)
  onProgress?.({phase:'verifying',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
  const projection=admitMarketplace(release,archive,signature)
  return {archive,signature,projection}
}

export function admitOfficialPluginArchive(release,archive,signature){
  if(release.packageId===MARKETPLACE||isAuthorSkin(release.packageId)||release.authorPublisher!=='shiqi')
    throw Error('official plugin identity changed')
  const parsed=admitCatalogArchive(release,archive,signature)
  const {manifest,entries}=parsed
  if(manifest.compatibility.hostContract.min>1||manifest.compatibility.hostContract.max<1)
    throw Error('official plugin host contract incompatible')
  return {
    packageId:manifest.package.packageId,
    version:manifest.package.version,
    publisher:manifest.publisher.id,
    publisherName:manifest.publisher.name||'十七°OS 官方',
    signingKey:manifest.publisher.signingKey,
    requestedPermissions:effectivePermissions(manifest.package),
    sha256:parsed.archiveSha256,
    envelope:{
      archive,
      signature,
      manifest,
      entries,
      contributionBytes:entries.find(entry=>entry.path===AUTHOR_CONTRIBUTION_FILE)?.data,
      viewBytes:entries.find(entry=>entry.path===AUTHOR_VIEW_FILE)?.data,
      searchBytes:entries.find(entry=>entry.path===AUTHOR_SEARCH_FILE)?.data,
      frontendBytes:entries.find(entry=>entry.path===AUTHOR_FRONTEND_FILE)?.data,
      runtimeBytes:entries.find(entry=>entry.path===AUTHOR_RUNTIME_FILE)?.data,
    },
  }
}

export async function acquireOfficialPlugin(release,signal,fetcher=fetch,source=null,onProgress=null){
  const name=authorArchiveAssetName(release.packageId,release.version)
  if(!name||release.archiveBytes>OFFICIAL_PLUGIN_ARCHIVE_LIMIT)throw Error('official plugin exceeds the host budget')
  const hosts=sourceApprovedHosts(source)
  const archiveUrls=resolveReleaseAssetUrls(release,name,source)
  const sigUrls=resolveReleaseAssetUrls(release,name+'.sig.json',source)
  const archive=await downloadFromMirrors(archiveUrls,release.archiveBytes,signal,fetcher,hosts,OFFICIAL_PLUGIN_ARCHIVE_LIMIT,onProgress)
  const signature=await downloadFromMirrors(sigUrls,release.signatureBytes,signal,fetcher,hosts,OFFICIAL_PLUGIN_ARCHIVE_LIMIT)
  onProgress?.({phase:'verifying',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
  const verified=admitOfficialPluginArchive(release,archive,signature)
  return {archive,signature,verified}
}
