import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {lstat,mkdir,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises'
import {dirname,join,isAbsolute} from 'node:path'
import {isSupportedRuntimeCapability,safeRuntimeAssetPath} from '../plugins/sdk/author-runtime.mjs'
import {sha256} from '../plugins/sdk/sign.mjs'

export const MAX_PLUGIN_LEASES=64
// Some stdio readers also split on Unicode line and paragraph separators.
// Escape only at the wire boundary so JSON.parse restores the exact value.
function workerFrame(message){
  return JSON.stringify(message).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')+'\n'
}

export const MAX_RPC_LINE_BYTES=512*1024
export const MAX_RPC_PARAMS_BYTES=256*1024
export const MAX_RPC_DEPTH=8

const ID_RE=/^[a-z0-9][a-z0-9._-]{0,79}$/
const METHOD_RE=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const PKG_ID_RE=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b

const MIME_BY_EXT=Object.freeze([
  ['.mjs','text/javascript; charset=utf-8'],
  ['.js','text/javascript; charset=utf-8'],
  ['.css','text/css; charset=utf-8'],
  ['.json','application/json; charset=utf-8'],
  ['.svg','image/svg+xml'],
  ['.png','image/png'],
  ['.jpg','image/jpeg'],
  ['.jpeg','image/jpeg'],
  ['.webp','image/webp'],
  ['.woff2','font/woff2'],
])

const ALLOWED_STATIC_EXTS=MIME_BY_EXT.map(([ext])=>ext)

const PLUGIN_FRAME_RESET='\nhtml,body{display:block!important;width:100%;height:100%;margin:0;overflow:hidden;background:var(--paper);color:var(--ink)}'+
  '#plugin-root{display:block!important;grid-row:auto!important;grid-column:auto!important;width:100%;height:100%;overflow-y:auto;overflow-x:hidden}'+
  '#plugin-root header,#plugin-root header *{-webkit-app-region:no-drag}'+
  'html[data-host-surface="settings"],html[data-host-surface="settings"] body,html[data-host-surface="settings"] #plugin-root{height:auto!important;min-height:0!important;overflow:visible!important;background:transparent!important}'+
  '.content{opacity:1!important;translate:none!important;animation:none!important}'

const PASSTHROUGH_ENV_KEYS=[
  'PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','SYSTEMDRIVE',
  'USERPROFILE','APPDATA','LOCALAPPDATA','PROGRAMDATA','PROGRAMFILES',
  'HOME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','LANG','LC_ALL',
  'SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS',
  'HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','https_proxy','http_proxy','all_proxy','no_proxy',
]

function mimeForPath(pathname){
  const lower=pathname.toLowerCase()
  for(const [ext,mime] of MIME_BY_EXT){
    if(lower.endsWith(ext))return mime
  }
  return null
}

function safePackageDirName(packageId){
  const slug=packageId.replace(/[^A-Za-z0-9._-]/g,'_').slice(0,64)
  return `${slug}-${sha256(packageId).slice(7,19)}`
}

function buildWorkerEnv(resolved,dataDir,tmpDir,baseEnv=process.env){
  const env={}
  for(const key of PASSTHROUGH_ENV_KEYS){
    if(typeof baseEnv[key]==='string')env[key]=baseEnv[key]
  }
  env.ELECTRON_RUN_AS_NODE='1'
  env.NODE_OPTIONS='--max-semi-space-size=2 --max-old-space-size=96'
  env.TMP=tmpDir
  env.TEMP=tmpDir
  env.TMPDIR=tmpDir
  env.S17_PLUGIN_ID=resolved.packageId
  env.S17_PLUGIN_VERSION=resolved.version
  env.S17_PLUGIN_PUBLISHER=resolved.publisher
  env.S17_PLUGIN_SHA256=resolved.sha256
  env.S17_PLUGIN_DATA_DIR=dataDir
  env.S17_GRANTED_PERMISSIONS=JSON.stringify(resolved.requestedPermissions??[])
  return env
}

function serializedWithinBudget(value,maxBytes){
  try{
    const text=JSON.stringify(value??null)
    return typeof text==='string'&&Buffer.byteLength(text,'utf8')<=maxBytes
  }catch{
    return false
  }
}

const toolLabels={
  zh:{deny:'拒绝',allow:'仅允许这一次',title:'确认插件操作',message:'允许本次操作，并将结果返回当前会话和助手？'},
  en:{deny:'Deny',allow:'Allow once',title:'Confirm plugin action',message:'Allow this operation and share its result with this conversation and assistant?'}
}
export function confirmToolDelegation(windowFor,dialog,locale){
  return async({issuer,recipient,method,parameters,cwd,conversation,signal})=>{
    const labels=String(typeof locale==='function'?locale():locale).toLowerCase().startsWith('zh')?toolLabels.zh:toolLabels.en
    const win=windowFor()
    if(!win||win.isDestroyed()||!win.isVisible()||!win.isFocused())return false
    const detail=[issuer+' → '+recipient,method,JSON.stringify(conversation),cwd,JSON.stringify(parameters)].join('\n')
    const {response}=await dialog.showMessageBox(win,{type:'question',title:labels.title,
      buttons:[labels.deny,labels.allow],defaultId:0,cancelId:0,noLink:true,
      message:labels.message,detail,signal})
    return response===1&&!signal?.aborted&&windowFor()===win&&!win.isDestroyed()
  }
}

const visible=value=>typeof value==='string'&&value.length>0&&value.length<=512&&
  !/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/u.test(value)
async function directoryIdentity(path){
  if(!visible(path)||!isAbsolute(path)||/^[\\/]{2}/.test(path)||!samePath(path,await realpath(path)))
    throw Error('invalid delegation directory')
  const info=await lstat(path,{bigint:true})
  if(!info.isDirectory()||info.isSymbolicLink()||!info.ino)throw Error('invalid delegation directory')
  return JSON.stringify([path,String(info.dev),String(info.ino),String(info.birthtimeNs)])
}
function grant(row,method,parameters){
  const {instance,issuer,recipient,scope,conversation,cwd,expiresAt}=row
  return {version:1,instance,issuer,recipient,scope,conversation,cwd,expiresAt,method,
    parameters,approved:true,sequence:++row.sequence}
}

export class PluginRuntime {
  #confirmDelegation
  #scopes=new Set()
  #prompt=null

  #withdraw(match){
    if(this.#prompt&&match(this.#prompt))this.#prompt.abort.abort()
    const pending=[]
    for(const row of this.#scopes){
      if(!match(row))continue
      this.#scopes.delete(row)
      clearTimeout(row.timer)
      const {peer,recipient,issuer,revokeMethod}=row
      if(this.#closed||peer.closing||this.#workers.get(recipient)!==peer)continue
      const caller={packageId:issuer,kind:'peer',capability:'service:tool',delegation:grant(row,revokeMethod,{})}
      // A cancellation never starts a replacement or reaches a different instance.
      pending.push(this.callPackageWorker(recipient,revokeMethod,{},{
        resolvedTarget:row.target,onlyWorker:peer,caller,depth:1,
        live:()=>!peer.closing&&this.#workers.get(recipient)===peer,
      }).then(result=>result?.revoked===true,()=>false))
    }
    return Promise.all(pending)
  }

  // Private receipts for each signed consumer's own approval UI. These
  // never confer a capability or replace independent system prompts.
  #operationConsent(handle,payload,packages){
    const {request,scope,session,recipient,version}=payload
    const row=[...handle.inFlight.values()].find(x=>request&&x.consent?.request===request)
    const lease=row?.consent?.lease
    if(version!==1||!lease||this.#leases.get(lease.token)!==lease||
       handle.epoch!==row.consent.epoch||!row.consent.live()||row.consent.used||
       ![scope,session].every(s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)))
      throw Error('invalid consent request')
    const op=row.consent.operation
    row.consent.used=true
    let target=''
    if(recipient!==undefined){
      const pkg=packages.get(recipient)
      if(!pkg||!PKG_ID_RE.test(recipient)||!pkg.activation||!pkg.sha256)
        throw Error('consent recipient unavailable')
      target=JSON.stringify([recipient,pkg.activation,pkg.sha256])
    }
    if(lease.consents?.session!==session)lease.consents={session,grants:new Map()}
    const {grants}=lease.consents
    if(op==='match'){
      const matched=grants.get(scope)===target
      if(!matched)grants.delete(scope)
      return {allowed:matched}
    }
    if(op==='allow_session'){
      if(grants.size>=64)grants.delete(grants.keys().next().value)
      grants.set(scope,target)
    }else grants.delete(scope)
    return {allowed:op!=='deny'}
  }

  async #delegate(source,payload){
    const d=payload.delegation,{packageId:recipient,method,params={}}=payload
    const entry=[...source.inFlight.values()].find(e=>e.request&&e.request===d?.request)
    const lease=entry?.lease,issuer=source.packageId,capability='service:tool'
    if(!this.#confirmDelegation||!lease||!source.signingKey||!source.publisher||
       d?.version!==1||payload.capability!==capability||issuer===recipient||
       !source.allowedImports.has(capability)||!PKG_ID_RE.test(recipient)||!METHOD_RE.test(method))
      throw Error('delegation unavailable')
    const current=()=>!this.#closed&&!source.closing&&entry.live()&&
      this.#leases.get(lease.token)===lease&&entry.epoch===source.epoch&&
      source.inFlight.get(entry.id)===entry
    if(!current())throw Error('delegation expired')
    const market=await this.#openMarketplace()
    const target=await market.resolveRuntimePackage(recipient,current,{includeEntries:false})
    const methods=target?.contributions.filter(c=>c.kind==='runtime-capability'&&c.capability===capability).flatMap(c=>c.methods)
    const discovery='tools.describeForAgent'
    if(!current()||!target?.runtime.worker||target.packageId!==recipient||
       target.publisher!==source.publisher||target.signingKey!==source.signingKey||
       !methods.includes(method)||!methods.includes(discovery))
      throw Error('delegation not authorized')
    const peer=await this.#ensureWorker(target)
    const live=()=>current()&&!peer.closing&&this.#workers.get(recipient)===peer&&
      peer.activation===target.activation&&peer.sha256===target.sha256
    const origin={worker:source}
    const base={packageId:issuer,kind:'peer',capability,delegationVersion:1}
    const desc=await this.callPackageWorker(recipient,discovery,{},{
      caller:base,resolvedTarget:target,onlyWorker:peer,live,depth:1,origin})
    if(!live())throw Error('delegation expired')
    if(method===discovery)return desc
    const {instance,revokeMethod,tools}=desc??{}
    if(!visible(instance)||instance!==d.instance||typeof revokeMethod!=='string'||
       !METHOD_RE.test(revokeMethod)||methods.includes(revokeMethod)||!Array.isArray(tools)||
       !tools.some(t=>t?.method===method&&t.delegated===true)||
       !visible(d.conversation)||!visible(d.generation)||!params||Array.isArray(params)||
       typeof params!=='object'||!visible(JSON.stringify(params))||this.#prompt)
      throw Error('invalid delegation request')
    const directory=await directoryIdentity(d.cwd)
    if(!live()||this.#prompt)throw Error('delegation busy or revoked')
    const key=JSON.stringify([d.conversation,d.generation,directory])
    const abort=new AbortController()
    const prompt={lease,source,peer,task:d.conversation,abort}
    this.#prompt=prompt
    const timeout=setTimeout(()=>abort.abort(),90000)
    let row
    try{
      await this.#withdraw(r=>r!==prompt&&r.lease===lease&&(r.key!==key||
        r.peer===peer&&(r.instance!==instance||r.revokeMethod!==revokeMethod)))
      if(!live()||abort.signal.aborted)throw Error('delegation expired')
      row=[...this.#scopes].find(r=>r.lease===lease&&r.source===source&&r.peer===peer&&r.key===key)
      if(!row&&this.#scopes.size>=64)throw Error('delegation capacity reached')
      const accepted=await this.#confirmDelegation({issuer,recipient,method,
        parameters:structuredClone(params),cwd:d.cwd,conversation:d.conversation,signal:abort.signal})
      if(accepted!==true)throw Error('delegation permission denied')
      const {packages}=await market.activeRuntimeSnapshots()
      const valid=h=>{
        const active=packages.get(h.packageId)
        return active?.sha256===h.sha256&&active.activation===h.activation&&
          active.signingKey===h.signingKey&&active.publisher===h.publisher
      }
      if(!valid(source)||!valid(peer)||directory!==await directoryIdentity(d.cwd)||
        !live()||abort.signal.aborted||row&&(!this.#scopes.has(row)||row.expiresAt<=Date.now()))
        throw Error('delegation expired')
      if(!row){
        row={lease,source,peer,target:{...target,entries:[]},key,issuer,recipient,instance,revokeMethod,
          task:d.conversation,conversation:randomUUID(),scope:randomUUID(),cwd:d.cwd,
          expiresAt:Date.now()+900000,sequence:0}
        row.timer=setTimeout(()=>this.#scopes.delete(row),900000)
        row.timer.unref()
        this.#scopes.add(row)
      }
    }finally{
      clearTimeout(timeout)
      if(this.#prompt===prompt)this.#prompt=null
    }
    const allowed=()=>live()&&this.#scopes.has(row)&&row.expiresAt>Date.now()
    const caller={...base,delegation:grant(row,method,params)}
    const answer=await this.callPackageWorker(recipient,method,params,{
      resolvedTarget:target,onlyWorker:peer,caller,depth:1,origin,live:allowed})
    if(!allowed())throw Error('delegation revoked')
    return answer
  }


  #queuedBytes=0
  #queuedCount=0
  #openMarketplace
  #cacheRoot
  #dataRoot
  #loadShellAssets
  #execPath
  #onRevoked
  #onLeaseClosed
  #systemProviders
  #leases=new Map()
  #workers=new Map()
  #spawning=new Map()
  #closed=false

  constructor({
    openMarketplace,
    cacheRoot,
    dataRoot,
    loadShellAssets=null,
    execPath=process.execPath,
    onRevoked=null,
    onLeaseClosed=null,
    systemProviders=null,
    confirmDelegation=null,
  }){
    this.#openMarketplace=openMarketplace
    this.#cacheRoot=cacheRoot
    this.#dataRoot=dataRoot
    this.#loadShellAssets=loadShellAssets
    this.#execPath=execPath
    this.#onRevoked=onRevoked
    this.#onLeaseClosed=onLeaseClosed
    this.#systemProviders=systemProviders
    this.#confirmDelegation=confirmDelegation
  }

  activeWorkerCount(){
    return this.#workers.size
  }

  activeLeaseCount(){
    return this.#leases.size
  }

  activeWorkerPid(packageId){
    return this.#workers.get(packageId)?.child?.pid??null
  }

  getViewLeaseMeta(token){
    if(this.#closed||typeof token!=='string')return null
    const lease=this.#leases.get(token)
    if(!lease)return null
    return {
      token:lease.token,
      packageId:lease.packageId,
      version:lease.version,
      sha256:lease.sha256,
      activation:lease.activation,
      contributionId:lease.contributionId,
    }
  }

  isAssetUrl(requestUrl){
    try{
      const url=new URL(requestUrl)
      return url.protocol==='s17-plugin:'&&this.#leases.has(url.hostname)&&
        !url.port&&!url.username&&!url.password&&!url.search
    }catch{
      return false
    }
  }

  async openViewLease(packageId,contributionId,live=()=>true){
    if(this.#closed)throw Error('plugin runtime closed')
    if(typeof packageId!=='string'||!PKG_ID_RE.test(packageId)||
      typeof contributionId!=='string'||!ID_RE.test(contributionId))
      throw Error('invalid plugin view request')
    const market=await this.#openMarketplace()
    const resolved=await market.resolveRuntimePackage(packageId,live)
    if(!resolved||!live())return null
    const view=resolved.runtime.views.get(contributionId)
    if(!view||!view.entry)return null

    while(this.#leases.size>=MAX_PLUGIN_LEASES){
      const oldestKey=this.#leases.keys().next().value
      if(!oldestKey)break
      this.closeViewLease(oldestKey)
    }

    const filesMap=new Map()
    for(const entry of resolved.entries){
      if(safeRuntimeAssetPath(entry.path,ALLOWED_STATIC_EXTS)){
        filesMap.set('/'+entry.path,entry.data)
      }
    }
    if(!filesMap.has('/'+view.entry))return null

    const token=randomUUID()
    const canManageLayout=resolved.contributions.some(item=>item.kind==='layout-grant')
    const lease={
      token,
      packageId:resolved.packageId,
      version:resolved.version,
      publisher:resolved.publisher,
      signingKey:resolved.signingKey,
      sha256:resolved.sha256,
      activation:resolved.activation,
      contributionId,
      title:view.title,
      entryPath:'/'+view.entry,
      styles:view.styles.map(s=>'/'+s),
      filesMap,
      hasWorker:Boolean(resolved.runtime.worker),
      canManageLayout,
      allowedImports:new Set(resolved.runtime.imports),
    }
    this.#leases.set(token,lease)
    return {
      token,
      packageId:lease.packageId,
      version:lease.version,
      sha256:lease.sha256,
      activation:lease.activation,
      contributionId:lease.contributionId,
      title:lease.title,
      entryPath:lease.entryPath,
      styles:lease.styles,
      hasWorker:lease.hasWorker,
      canManageLayout:lease.canManageLayout,
      url:`s17-plugin://${token}/index.html`,
    }
  }

  closeViewLease(token){
    const lease=this.#leases.get(token)
    if(!lease)return false
    this.#leases.delete(token)
    lease.filesMap?.clear?.()
    if(typeof this.#onLeaseClosed==='function'){
      try{this.#onLeaseClosed({token:lease.token,packageId:lease.packageId})}catch{}
    }
    void this.#withdraw(r=>r.lease===lease)
    this.#setViewOwner(lease,null)
    for(const handle of this.#workers.values()){
      this.#cancelQueued(handle,'plugin view closed',item=>
        item.origin?.lease===lease||item.origin?.contexts?.includes(lease))
    }
    this.#scheduleIdle(this.#workers.get(lease.packageId),1000)
    setTimeout(()=>{try{globalThis.gc?.()}catch{}},1200).unref()
    return true
  }

  // A view may currently display a result provided by a different worker.
  // Only the existing, same-signer process can be retained. Never start one,
  // transfer permissions or keep an activation alive across replacement.
  #setViewOwner(lease,descriptor){
    const previous=lease.owner
    const candidate=this.#workers.get(descriptor?.provider)
    lease.owner=candidate&&!candidate.closing&&lease.publisher&&lease.signingKey&&
      candidate.publisher===lease.publisher&&candidate.signingKey===lease.signingKey&&
      candidate.exports.has(descriptor.method)?candidate:null
    if(previous&&previous!==lease.owner)this.#scheduleIdle(previous)
    if(lease.owner)clearTimeout(lease.owner.idleTimer)
    return Boolean(lease.owner)
  }

  #scheduleIdle(handle,delay){
    if(!handle)return
    const hasView=()=>Array.from(this.#leases.values()).some(lease=>lease.packageId===handle.packageId||lease.owner===handle)
    const reclaimable=()=>handle.idleSafe&&!handle.closing&&!handle.inFlight.size&&!handle.waiting.length&&!handle.hostCalls&&
      this.#workers.get(handle.packageId)===handle&&!hasView()
    clearTimeout(handle.idleTimer)
    if(!reclaimable())return
    const effectiveDelay=delay!==undefined?delay:2_000
    handle.idleTimer=setTimeout(()=>{
      if(reclaimable())void this.#terminateWorker(handle,'plugin worker idle')
    },effectiveDelay)
    handle.idleTimer.unref()
  }

  async serveAsset(request){
    if(request.method!=='GET'||!this.isAssetUrl(request.url)){
      return new Response(null,{status:404})
    }
    const url=new URL(request.url)
    const lease=this.#leases.get(url.hostname)
    if(!lease)return new Response(null,{status:404})
    const pathname=decodeURIComponent(url.pathname)
    const subHeaders=type=>({'content-type':type,'cache-control':'no-store','access-control-allow-origin':'*'})

    if(pathname==='/index.html'){
      const styleLinks=lease.styles
        .map(href=>`<link rel="stylesheet" href="${href}" data-plugin-style="1">`)
        .join('')
      const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
        '<link rel="stylesheet" href="/shell.css">'+
        styleLinks+
        '</head><body>'+
        '<main id="plugin-root"></main>'+
        '<script type="module" src="/plugin-guest.mjs"></script></body></html>'
      return new Response(html,{headers:{
        'content-type':'text/html; charset=utf-8',
        'cache-control':'no-store',
        'content-security-policy':"sandbox allow-scripts; default-src 'none'; script-src s17-plugin:; style-src s17-plugin:; img-src s17-plugin: data:; font-src s17-plugin: data:; connect-src 'none'; base-uri 'none'; form-action 'none'",
      }})
    }

    if(pathname==='/shell.css'||pathname==='/plugin-guest.mjs'||pathname==='/guest-tooltip.mjs'||pathname==='/close-lifecycle.mjs'){
      if(!this.#loadShellAssets)return new Response(null,{status:404})
      const {guestBytes,cssBytes,tooltipBytes,closeBytes}=await this.#loadShellAssets()
      if(this.#leases.get(url.hostname)!==lease)return new Response(null,{status:404})
      if(pathname==='/shell.css'){
        return new Response(Buffer.concat([cssBytes,Buffer.from(PLUGIN_FRAME_RESET,'utf8')]),{
          headers:subHeaders('text/css; charset=utf-8'),
        })
      }
      if(pathname==='/close-lifecycle.mjs')return closeBytes?new Response(closeBytes,{headers:subHeaders('text/javascript; charset=utf-8')}):new Response(null,{status:404})
      if(pathname==='/guest-tooltip.mjs'&&!tooltipBytes)return new Response(null,{status:404})
      return new Response(pathname==='/guest-tooltip.mjs'?tooltipBytes:guestBytes,{headers:subHeaders('text/javascript; charset=utf-8')})
    }

    const fileBytes=lease.filesMap.get(pathname)
    const mime=fileBytes?mimeForPath(pathname):null
    if(!fileBytes||!mime)return new Response(null,{status:404})
    return new Response(fileBytes,{headers:subHeaders(mime)})
  }

  async handleFrameCall(token,action,payload,live=()=>true){
    if(this.#closed||!live())throw Error('plugin runtime closed')
    const lease=this.#leases.get(token)
    if(!lease)throw Error('plugin view closed')
    // Private, trusted renderer signal only. No data returned from the worker.
    if(action==='viewContext')return this.#setViewOwner(lease,payload)

    const market=await this.#openMarketplace()
    const {packages}=await market.activeRuntimeSnapshots()
    const snap=packages.get(lease.packageId)
    if(!snap||snap.sha256!==lease.sha256||snap.activation!==lease.activation||!live()){
      await this.revokePackage(lease.packageId,'plugin view lease revoked')
      throw Error('plugin view lease revoked')
    }

    if(action==='check'){
      return {ok:true,packageId:lease.packageId,version:lease.version}
    }

    const frame={lease,contexts:[]}
    const viewLive=()=>!this.#closed&&this.#leases.get(token)===lease&&live()
    if(action==='callSelf'){
      if(!lease.hasWorker)throw Error('plugin has no backend worker')
      const method=payload?.method
      const params=payload?.params??null
      if(typeof method!=='string'||!METHOD_RE.test(method)||!serializedWithinBudget(params,MAX_RPC_PARAMS_BYTES))
        throw Error('invalid plugin worker request')
      const caller={packageId:lease.packageId,kind:'self'}
      const operation=params?.operationConsent
      if(lease.signingKey&&lease.publisher&&lease.allowedImports.size&&
         ['match','allow_once','allow_session','deny'].includes(operation)){
        caller.consentRequest=randomUUID()
        frame.consent={operation,request:caller.consentRequest}
      }
      if(this.#confirmDelegation&&lease.allowedImports.has('service:tool'))caller.delegationRequest=randomUUID()
      if(Array.isArray(payload.pageContext)&&payload.pageContext.length<=8&&lease.allowedImports.has('service:tool')){
        const contexts=[]
        for(const row of payload.pageContext){
          const origin=this.#leases.get(row?.token)
          if(row?.version!==1||!origin||origin===lease||!origin.publisher||origin.publisher!==lease.publisher)continue
          const current=packages.get(origin.packageId),provider=packages.get(row.provider)
          if(!current||current.sha256!==origin.sha256||current.activation!==origin.activation||
            typeof row.reference!=='string'||!/^[a-f0-9]{32}$/.test(row.reference)||
            typeof row.provider!=='string'||!PKG_ID_RE.test(row.provider)||
            typeof row.method!=='string'||!METHOD_RE.test(row.method)||!lease.signingKey||
            origin.signingKey!==lease.signingKey||provider?.publisher!==lease.publisher||
            provider.signingKey!==lease.signingKey)continue
          frame.contexts.push(origin)
          contexts.push({version:1,provider:row.provider,method:row.method,reference:row.reference,source:origin.packageId})
        }
        if(contexts.length)caller.pageContext=contexts
      }
      return this.callPackageWorker(lease.packageId,method,params,{
        caller,
        expectedSha256:lease.sha256,
        expectedActivation:lease.activation,
        depth:0,
        origin:frame,
        live:viewLive,
      })
    }

    if(action==='listProviders'){
      const capability=payload?.capability
      if(!isSupportedRuntimeCapability(capability)||!lease.allowedImports.has(capability))
        throw Error('plugin capability import not authorized')
      const [sysProviders,runtimeProviders]=await Promise.all([
        this.#systemProviders?.list?.(capability,live)??[],
        market.listRuntimeProviders(capability,live),
      ])
      return [...sysProviders,...runtimeProviders]
    }

    if(action==='callProvider'){
      const targetPackageId=payload?.packageId
      const capability=payload?.capability
      const method=payload?.method
      const params=payload?.params??null
      if(!isSupportedRuntimeCapability(capability)||!lease.allowedImports.has(capability))
        throw Error('plugin capability import not authorized')
      if(typeof targetPackageId!=='string'||!PKG_ID_RE.test(targetPackageId)||
        typeof method!=='string'||!METHOD_RE.test(method)||!serializedWithinBudget(params,MAX_RPC_PARAMS_BYTES))
        throw Error('invalid provider call request')
      return this.#invokeExportedProvider({
        callerPackageId:lease.packageId,
        targetPackageId,
        capability,
        method,
        params,
        depth:0,
        origin:frame,
        live:viewLive,
      })
    }

    throw Error('unsupported plugin frame action')
  }

  async #invokeExportedProvider({callerPackageId,targetPackageId,capability,method,params,depth,live,origin}){
    if(depth>=MAX_RPC_DEPTH)throw Error('plugin RPC call depth exceeded')
    const handledBySystem=typeof this.#systemProviders?.handles==='function'
      ?this.#systemProviders.handles(targetPackageId,capability)
      :(Array.isArray(await this.#systemProviders?.list?.(capability,live))
          ?(await this.#systemProviders.list(capability,live)).some(p=>p?.packageId===targetPackageId)
          :false)
    if(handledBySystem){
      return this.#systemProviders.call({
        callerPackageId,
        packageId:targetPackageId,
        capability,
        method,
        params,
        depth:depth+1,
        live,
      })
    }
    const market=await this.#openMarketplace()
    const target=await market.resolveRuntimePackage(targetPackageId,live,{includeEntries:false})
    if(!target||!target.runtime.worker||!live())throw Error('target provider plugin unavailable')
    const exported=target.contributions.some(item=>
      item.kind==='runtime-capability'&&
      item.capability===capability&&
      item.methods.includes(method)
    )
    if(!exported)throw Error('provider method not exported')
    return this.callPackageWorker(target.packageId,method,params,{
      resolvedTarget:target,
      caller:{packageId:callerPackageId,kind:'peer',capability},
      expectedSha256:target.sha256,
      expectedActivation:target.activation,
      depth:depth+1,
      origin,
      live,
    })
  }

  async callPackageWorker(packageId,method,params=null,{
    resolvedTarget=null,onlyWorker=null,
    caller={packageId,kind:'self'},
    expectedSha256=null,
    expectedActivation=null,
    depth=0,
    origin=null,
    live=()=>true,
  }={}){
    if(this.#closed||!live())throw Error('plugin runtime closed')
    if(typeof method!=='string'||!METHOD_RE.test(method)||!serializedWithinBudget(params,MAX_RPC_PARAMS_BYTES))
      throw Error('invalid plugin worker call')
    const market=await this.#openMarketplace()
    const resolved=resolvedTarget??await market.resolveRuntimePackage(packageId,live,{includeEntries:false})
    if(!resolved||!resolved.runtime.worker||!live())throw Error('plugin worker unavailable')
    if(expectedSha256&&resolved.sha256!==expectedSha256)throw Error('plugin package digest changed')
    if(expectedActivation&&resolved.activation!==expectedActivation)throw Error('plugin activation lease changed')

    const handle=onlyWorker??await this.#ensureWorker(resolved)
    if(onlyWorker&&this.#workers.get(packageId)!==handle)throw Error('plugin worker replaced')
    if(this.#closed||!live()||handle.closing||handle.sha256!==resolved.sha256||handle.activation!==resolved.activation)
      throw Error('plugin worker lease revoked')
    const reqId=++handle.seq
    const line=workerFrame({id:reqId,type:'call',method,params,caller})
    const bytes=Buffer.byteLength(line,'utf8')
    if(bytes>MAX_RPC_LINE_BYTES)throw Error('plugin worker request exceeded byte budget')

    return new Promise((resolve,reject)=>{
      const request={reqId,line,bytes,method,depth,live,origin,resolve,reject,epoch:handle.epoch,
        request:depth===0&&origin?.lease&&caller.kind==='self'?caller.delegationRequest:null}
      if(!handle.waiting.length&&handle.inFlight.size<handle.spec.maxConcurrency){
        this.#send(handle,request)
        return
      }
      // Bound retained payloads across workers as well as per plugin. No RPC is replayed.
      if(handle.waiting.length>=Math.max(4,handle.spec.maxConcurrency)||
         this.#queuedCount>=128||this.#queuedBytes+bytes>8*1024*1024){
        reject(Error('plugin worker concurrency limit reached'))
        return
      }
      const now=performance.now()
      const wait=Math.min(depth?500:2000,Math.floor(handle.spec.timeoutMs/2))
      request.expires=now+wait
      request.deadline=now+handle.spec.timeoutMs
      request.timer=setTimeout(()=>{
        if(this.#dequeue(handle,request)){
          reject(Error('plugin worker concurrency limit reached'))
          this.#scheduleIdle(handle)
        }
      },wait)
      handle.waiting.push(request)
      this.#queuedCount++
      this.#queuedBytes+=bytes
    })
  }

  #dequeue(handle,item){
    const index=handle.waiting.indexOf(item)
    if(index<0)return false
    handle.waiting.splice(index,1)
    this.#queuedCount--
    this.#queuedBytes-=item.bytes
    clearTimeout(item.timer)
    return true
  }

  #cancelQueued(handle,reason,match=()=>true){
    for(const item of handle.waiting.slice()){
      if(match(item)&&this.#dequeue(handle,item))item.reject(Error(reason))
    }
  }

  async #drain(handle){
    if(handle.draining||handle.closing||this.#closed||!handle.waiting.length||
       handle.inFlight.size>=handle.spec.maxConcurrency)return
    handle.draining=true
    try{
      // Only the original batch can use this snapshot. New arrivals need a fresh check.
      const batch=new Set(handle.waiting)
      const market=await this.#openMarketplace()
      const {packages}=await market.activeRuntimeSnapshots()
      const valid=ref=>{
        const snap=packages.get(ref.packageId)
        return snap&&snap.activation===ref.activation&&snap.sha256===ref.sha256
      }
      if(this.#closed||handle.closing||this.#workers.get(handle.packageId)!==handle||!valid(handle)){
        this.#cancelQueued(handle,'plugin worker lease revoked')
        return
      }
      while(handle.inFlight.size<handle.spec.maxConcurrency){
        // Only a real frame lease confers priority. Serve a background request after three views.
        const ready=handle.waiting.filter(item=>batch.has(item))
        if(!ready.length)break
        const foreground=handle.viewStreak<3
        const item=ready.find(row=>Boolean(row.origin?.lease)===foreground)??ready[0]
        this.#dequeue(handle,item)
        const origin=item.origin
        try{
          if(!item.live()||(origin&&!valid(origin.lease??origin.worker))||
             origin?.contexts?.some(ref=>this.#leases.get(ref.token)!==ref||!valid(ref))){
            item.reject(Error('plugin worker lease revoked'))
          }else if(performance.now()>=item.expires){
            item.reject(Error('plugin worker concurrency limit reached'))
          }else{
            handle.viewStreak=origin?.lease?Math.min(3,handle.viewStreak+1):0
            this.#send(handle,item)
          }
        }catch(err){item.reject(err)}
      }
    }catch(err){
      this.#cancelQueued(handle,'plugin worker admission unavailable')
    }finally{
      handle.draining=false
      this.#scheduleIdle(handle)
      if(handle.waiting.length)void this.#drain(handle)
    }
  }

  #send(handle,{reqId,line,method,depth,deadline,resolve,reject,origin,request,live,epoch}){
    clearTimeout(handle.idleTimer)
    handle.idleSafe=false
    const timer=setTimeout(()=>{
      // A timed-out write might still be running. Its permit belongs to the worker
      // until a matching response or teardown, never to a retry.
      const pending=handle.inFlight.get(reqId)
      if(!pending)return
      handle.inFlight.set(reqId,{depth,resolve:()=>{},reject:()=>{}})
      reject(Error(`plugin worker call timed out (${method})`))
    },deadline===undefined?handle.spec.timeoutMs:Math.max(1,deadline-performance.now()))
    handle.inFlight.set(reqId,{
      ...(request?{id:reqId,lease:origin.lease,request,live,epoch}:{}),
      ...(origin?.consent?{consent:{...origin.consent,lease:origin.lease,live,epoch}}:{}),
      resolve:val=>{clearTimeout(timer);resolve(val)},
      reject:err=>{clearTimeout(timer);reject(err)},
      depth,
    })
    const failed=err=>{
      if(!err||!handle.inFlight.delete(reqId))return
      clearTimeout(timer)
      reject(Error('plugin worker write failed'))
      void this.#drain(handle)
    }
    try{handle.child.stdin.write(line,'utf8',failed)}catch(err){failed(err)}
  }

  async #ensureWorker(resolved){
    const current=this.#workers.get(resolved.packageId)
    if(current&&!current.closing){
      if(current.sha256===resolved.sha256&&current.activation===resolved.activation){
        return current
      }
      await this.#terminateWorker(current,'plugin version or activation changed')
    }
    const inflightSpawn=this.#spawning.get(resolved.packageId)
    if(inflightSpawn)return inflightSpawn

    const promise=this.#spawnVerifiedWorker(resolved).finally(()=>{
      if(this.#spawning.get(resolved.packageId)===promise){
        this.#spawning.delete(resolved.packageId)
      }
    })
    this.#spawning.set(resolved.packageId,promise)
    return promise
  }

  async #materializePackage(resolved){
    await mkdir(this.#cacheRoot,{recursive:true})
    if(!samePath(await realpath(this.#cacheRoot),this.#cacheRoot)){
      throw Error('plugin runtime cache directory redirected')
    }
    const hex=resolved.sha256.slice(7)
    const targetDir=join(this.#cacheRoot,hex)
    const markerFile=join(targetDir,'.s17-ready')
    const workerSpec=resolved.runtime.worker
    const workerEntryPath=join(targetDir,...workerSpec.entry.split('/'))

    if(existsSync(markerFile)&&existsSync(workerEntryPath)){
      const marker=(await readFile(markerFile,'utf8').catch(()=>'')).trim()
      const entryStat=await lstat(workerEntryPath).catch(()=>null)
      if(marker===resolved.sha256&&entryStat?.isFile()&&!entryStat.isSymbolicLink()){
        const actualSha=sha256(await readFile(workerEntryPath))
        const expectedSha=resolved.workerEntrySha256||
          (Array.isArray(resolved.entries)&&resolved.entries.length
            ?(()=>{const hit=resolved.entries.find(e=>e.path===workerSpec.entry);return hit?sha256(hit.data):null})()
            :null)
        if(expectedSha&&actualSha===expectedSha){
          return {targetDir,workerEntryPath}
        }
      }
      await rm(targetDir,{recursive:true,force:true}).catch(()=>{})
    }

    let entriesToWrite=resolved.entries
    if(!Array.isArray(entriesToWrite)||!entriesToWrite.length){
      const market=await this.#openMarketplace()
      const full=await market.resolveRuntimePackage(resolved.packageId,()=>!this.#closed,{includeEntries:true})
      if(!full||full.sha256!==resolved.sha256||!Array.isArray(full.entries)||!full.entries.length){
        throw Error('plugin archive entries unavailable')
      }
      entriesToWrite=full.entries
    }

    const stageDir=`${targetDir}.${randomUUID()}.tmp`
    await mkdir(stageDir,{recursive:true})
    try{
      for(const entry of entriesToWrite){
        const parts=entry.path.split('/')
        if(parts.some(seg=>!seg||seg==='.'||seg==='..'||seg.includes('\\')))
          throw Error('unsafe archive entry path')
        const dest=join(stageDir,...parts)
        await mkdir(dirname(dest),{recursive:true})
        await writeFile(dest,entry.data,{mode:0o600})
      }
      await writeFile(join(stageDir,'.s17-ready'),resolved.sha256+'\n',{mode:0o600})
      try{
        await rename(stageDir,targetDir)
      }catch(err){
        if(!existsSync(join(targetDir,'.s17-ready')))throw err
        await rm(stageDir,{recursive:true,force:true}).catch(()=>{})
      }
    }catch(err){
      await rm(stageDir,{recursive:true,force:true}).catch(()=>{})
      throw err
    }
    return {targetDir,workerEntryPath}
  }

  async #prepareDataDir(packageId){
    await mkdir(this.#dataRoot,{recursive:true})
    if(!samePath(await realpath(this.#dataRoot),this.#dataRoot)){
      throw Error('plugin data directory redirected')
    }
    const pkgDataDir=join(this.#dataRoot,safePackageDirName(packageId))
    const pkgTmpDir=join(pkgDataDir,'.tmp')
    await mkdir(pkgTmpDir,{recursive:true})
    if(!samePath(await realpath(pkgDataDir),pkgDataDir)){
      throw Error('plugin package data directory redirected')
    }
    return {pkgDataDir,pkgTmpDir}
  }

  async #spawnVerifiedWorker(resolved){
    if(this.#closed)throw Error('plugin runtime closed')
    const {workerEntryPath}=await this.#materializePackage(resolved)
    const {pkgDataDir,pkgTmpDir}=await this.#prepareDataDir(resolved.packageId)
    const spec=resolved.runtime.worker

    const child=spawn(this.#execPath,[workerEntryPath],{
      cwd:pkgDataDir,
      windowsHide:true,
      stdio:['pipe','pipe','pipe'],
      env:buildWorkerEnv(resolved,pkgDataDir,pkgTmpDir),
    })

    let exited=false
    let exitResolve
    const exitPromise=new Promise(r=>{exitResolve=r})

    const handle={
      packageId:resolved.packageId,
      version:resolved.version,
      sha256:resolved.sha256,
      activation:resolved.activation,
      allowedImports:new Set(resolved.runtime.imports),
      publisher:resolved.publisher,signingKey:resolved.signingKey,
      exports:new Set(resolved.contributions.filter(c=>c.kind==='runtime-capability'&&c.capability==='service:tool').flatMap(c=>c.methods)),
      spec,
      child,
      seq:0,epoch:0,
      closing:false,
      waiting:[],draining:false,viewStreak:0,
      inFlight:new Map(),hostCalls:0,idleSafe:false,
      stderrTail:'',
      exitPromise,
    }

    let stdoutBuf=Buffer.alloc(0)
    child.stdout.on('data',chunk=>{
      if(handle.closing)return
      stdoutBuf=Buffer.concat([stdoutBuf,Buffer.from(chunk)])
      while(true){
        const nl=stdoutBuf.indexOf(10)
        if(nl<0){
          if(stdoutBuf.length>MAX_RPC_LINE_BYTES){
            stdoutBuf=Buffer.alloc(0)
            void this.#terminateWorker(handle,'plugin worker output exceeded byte budget')
          }
          break
        }
        const lineBytes=stdoutBuf.subarray(0,nl)
        stdoutBuf=stdoutBuf.subarray(nl+1)
        if(lineBytes.length>MAX_RPC_LINE_BYTES){
          void this.#terminateWorker(handle,'plugin worker line exceeded byte budget')
          break
        }
        const rawLine=lineBytes.toString('utf8').trim()
        if(!rawLine)continue
        this.#handleWorkerLine(handle,rawLine)
      }
    })

    child.stderr.on('data',chunk=>{
      const piece=Buffer.from(chunk).toString('utf8')
      handle.stderrTail=(handle.stderrTail+piece).slice(-8192)
    })

    const cleanupOnExit=(code,signal)=>{
      if(exited)return
      exited=true
      void this.#withdraw(r=>r.source===handle||r.peer===handle)
      clearTimeout(handle.idleTimer)
      handle.closing=true
      if(this.#workers.get(handle.packageId)===handle){
        this.#workers.delete(handle.packageId)
      }
      for(const lease of this.#leases.values())if(lease.owner===handle)lease.owner=null
      const tail=handle.stderrTail.trim()
      const reason=tail
        ?`plugin worker exited (${code??signal??'closed'}): ${tail.split(/\r?\n/).at(-1).slice(0,200)}`
        :`plugin worker exited (${code??signal??'closed'})`
      this.#cancelQueued(handle,reason)
      for(const [,pending] of handle.inFlight){
        pending.reject(Error(reason))
      }
      handle.inFlight.clear()
      exitResolve()
    }

    child.once('error',err=>cleanupOnExit(err?.code||'spawn_error',null))
    child.once('exit',(code,signal)=>cleanupOnExit(code,signal))
    child.once('close',(code,signal)=>cleanupOnExit(code,signal))

    this.#workers.set(resolved.packageId,handle)
    return handle
  }

  #handleWorkerLine(handle,rawLine){
    let msg
    try{msg=JSON.parse(rawLine)}catch{return}
    if(!msg||typeof msg!=='object')return

    if(msg.type==='result'||msg.type==='error'){
      const pending=handle.inFlight.get(msg.id)
      if(!pending)return
      handle.inFlight.delete(msg.id)
      handle.idleSafe=msg.idleSafe===true
      void this.#drain(handle)
      this.#scheduleIdle(handle)
      if(msg.type==='result'){
        pending.resolve(msg.result??null)
      }else{
        const errText=typeof msg.error==='string'?msg.error:(msg.error?.message||'plugin worker error')
        pending.reject(Error(String(errText).slice(0,400)))
      }
      return
    }

    if(msg.type==='host_call'&&(typeof msg.id==='string'||typeof msg.id==='number')){
      handle.hostCalls++
      void this.#handleWorkerHostCall(handle,msg).finally(()=>{
        handle.hostCalls--
        this.#scheduleIdle(handle)
      })
    }
  }

  async #handleWorkerHostCall(handle,msg){
    const reply=(ok,value)=>{
      if(handle.closing||!handle.child.stdin.writable)return
      const errorFrame=message=>workerFrame({id:msg.id,type:'host_error',error:{message}})
      let frame=ok
        ?workerFrame({id:msg.id,type:'host_result',result:value??null})
        :errorFrame(String(value?.message||value||'host call failed').slice(0,400))
      // A completed operation must never be replayed just because the encoded
      // result cannot fit. Never include the response body in the fallback.
      if(Buffer.byteLength(frame,'utf8')>MAX_RPC_LINE_BYTES){
        frame=errorFrame('plugin worker response exceeded byte budget (outcome unknown)')
        if(Buffer.byteLength(frame,'utf8')>MAX_RPC_LINE_BYTES){
          void this.#terminateWorker(handle,'plugin worker response id exceeded byte budget')
          return
        }
      }
      const failed=err=>{
        if(err&&!handle.closing)void this.#terminateWorker(handle,'plugin worker response write failed')
      }
      try{handle.child.stdin.write(frame,'utf8',failed)}catch(err){failed(err)}
    }
    try{
      if(this.#closed||handle.closing)throw Error('plugin worker closing')
      const market=await this.#openMarketplace()
      const {packages}=await market.activeRuntimeSnapshots()
      const snap=packages.get(handle.packageId)
      if(!snap||snap.sha256!==handle.sha256||snap.activation!==handle.activation){
        await this.revokePackage(handle.packageId,'plugin worker lease revoked')
        throw Error('plugin worker lease revoked')
      }
      const action=msg.action
      const payload=msg.payload??{}
      if(action==='operationConsent'){
        reply(true,this.#operationConsent(handle,payload,packages))
        return
      }
      if(action==='revokeDelegation'){
        if(payload.version!==1||!visible(payload.conversation)||!handle.allowedImports.has('service:tool'))
          throw Error('invalid delegation revocation')
        handle.epoch++
        const results=await this.#withdraw(r=>r.source===handle&&r.task===payload.conversation)
        if(results.some(ok=>!ok))throw Error('delegation cleanup unconfirmed')
        reply(true,{revoked:true})
        return
      }
      if(action==='listProviders'){
        const capability=payload.capability
        if(!isSupportedRuntimeCapability(capability)||!handle.allowedImports.has(capability))
          throw Error('plugin capability import not authorized')
        const liveCheck=()=>!handle.closing&&!this.#closed
        const [sysProviders,runtimeProviders]=await Promise.all([
          this.#systemProviders?.list?.(capability,liveCheck)??[],
          market.listRuntimeProviders(capability,liveCheck),
        ])
        reply(true,[...sysProviders,...runtimeProviders])
        return
      }
      if(action==='callProvider'){
        const capability=payload.capability
        const targetPackageId=payload.packageId
        const method=payload.method
        const params=payload.params??null
        if(!isSupportedRuntimeCapability(capability)||!handle.allowedImports.has(capability))
          throw Error('plugin capability import not authorized')
        if(typeof targetPackageId!=='string'||!PKG_ID_RE.test(targetPackageId)||
          typeof method!=='string'||!METHOD_RE.test(method)||!serializedWithinBudget(params,MAX_RPC_PARAMS_BYTES))
          throw Error('invalid provider call request')
        if(Object.hasOwn(payload,'delegation')){
          reply(true,await this.#delegate(handle,payload))
          return
        }
        const maxActiveDepth=[...handle.inFlight.values()].reduce((acc,item)=>Math.max(acc,item.depth||0),0)
        const res=await this.#invokeExportedProvider({
          callerPackageId:handle.packageId,
          targetPackageId,
          capability,
          method,
          params,
          depth:maxActiveDepth,
          origin:{worker:handle},
          live:()=>!handle.closing&&!this.#closed,
        })
        reply(true,res)
        return
      }
      throw Error('unsupported worker host_call action')
    }catch(err){
      reply(false,err)
    }
  }

  async #terminateWorker(handle,reason='plugin worker terminated'){
    if(!handle)return
    clearTimeout(handle.idleTimer)
    handle.closing=true
    void this.#withdraw(r=>r.source===handle||r.peer===handle)
    if(this.#workers.get(handle.packageId)===handle){
      this.#workers.delete(handle.packageId)
    }
    this.#cancelQueued(handle,reason)
    for(const [,pending] of handle.inFlight){
      pending.reject(Error(reason))
    }
    handle.inFlight.clear()
    try{handle.child.stdin.end()}catch{}
    const pid=handle.child.pid
    if(handle.child.exitCode===null&&handle.child.signalCode===null){
      try{handle.child.kill('SIGTERM')}catch{}
      let forceTimer
      const exitedQuickly=await Promise.race([
        handle.exitPromise.then(()=>true),
        new Promise(r=>{forceTimer=setTimeout(()=>r(false),160)}),
      ]).finally(()=>clearTimeout(forceTimer))
      if(!exitedQuickly&&handle.child.exitCode===null){
        if(process.platform==='win32'&&pid){
          await new Promise(resolveKill=>{
            const killer=spawn('taskkill',['/PID',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
            killer.once('exit',()=>resolveKill())
            killer.once('error',()=>resolveKill())
          })
        }else{
          try{handle.child.kill('SIGKILL')}catch{}
        }
        let hardTimer
        await Promise.race([
          handle.exitPromise,
          new Promise(r=>{hardTimer=setTimeout(r,1200)}),
        ]).finally(()=>clearTimeout(hardTimer))
      }
    }
  }

  async revokePackage(packageId,reason='plugin revoked'){
    const revokedTokens=[]
    for(const [token,lease] of this.#leases.entries()){
      if(lease.packageId===packageId){
        this.closeViewLease(token)
        revokedTokens.push(token)
      }
    }
    for(const target of this.#workers.values()){
      this.#cancelQueued(target,reason,item=>item.origin?.worker?.packageId===packageId)
    }
    const handle=this.#workers.get(packageId)
    if(handle){
      await this.#terminateWorker(handle,reason)
    }
    if(revokedTokens.length&&typeof this.#onRevoked==='function'){
      try{this.#onRevoked({packageId,tokens:revokedTokens})}catch{}
    }
  }

  async syncWithMarketplace(){
    if(this.#closed)return
    const market=await this.#openMarketplace()
    const {packages}=await market.activeRuntimeSnapshots()
    const revokedPackages=new Set()

    for(const [,lease] of this.#leases.entries()){
      const snap=packages.get(lease.packageId)
      if(!snap||snap.sha256!==lease.sha256||snap.activation!==lease.activation){
        revokedPackages.add(lease.packageId)
      }
    }
    for(const [pkgId,handle] of this.#workers.entries()){
      const snap=packages.get(pkgId)
      if(!snap||snap.sha256!==handle.sha256||snap.activation!==handle.activation){
        revokedPackages.add(pkgId)
      }
    }
    await Promise.all([...revokedPackages].map(pkgId=>this.revokePackage(pkgId,'plugin state changed')))
  }

  async closeAll(reason='host shutting down'){
    this.#closed=true
    this.#leases.clear()
    const active=[...this.#workers.values()]
    this.#workers.clear()
    await Promise.allSettled(active.map(handle=>this.#terminateWorker(handle,reason)))
  }
}
