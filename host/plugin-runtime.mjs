import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {lstat,mkdir,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {isSupportedRuntimeCapability,safeRuntimeAssetPath} from '../plugins/sdk/author-runtime.mjs'
import {sha256} from '../plugins/sdk/sign.mjs'

export const MAX_PLUGIN_LEASES=64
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

export class PluginRuntime {
  #openMarketplace
  #cacheRoot
  #dataRoot
  #loadShellAssets
  #execPath
  #onRevoked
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
    systemProviders=null,
  }){
    this.#openMarketplace=openMarketplace
    this.#cacheRoot=cacheRoot
    this.#dataRoot=dataRoot
    this.#loadShellAssets=loadShellAssets
    this.#execPath=execPath
    this.#onRevoked=onRevoked
    this.#systemProviders=systemProviders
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
      this.#leases.delete(oldestKey)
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
    return this.#leases.delete(token)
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

    if(pathname==='/shell.css'||pathname==='/plugin-guest.mjs'){
      if(!this.#loadShellAssets)return new Response(null,{status:404})
      const {guestBytes,cssBytes}=await this.#loadShellAssets()
      if(this.#leases.get(url.hostname)!==lease)return new Response(null,{status:404})
      if(pathname==='/shell.css'){
        return new Response(Buffer.concat([cssBytes,Buffer.from(PLUGIN_FRAME_RESET,'utf8')]),{
          headers:subHeaders('text/css; charset=utf-8'),
        })
      }
      return new Response(guestBytes,{headers:subHeaders('text/javascript; charset=utf-8')})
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

    if(action==='callSelf'){
      if(!lease.hasWorker)throw Error('plugin has no backend worker')
      const method=payload?.method
      const params=payload?.params??null
      if(typeof method!=='string'||!METHOD_RE.test(method)||!serializedWithinBudget(params,MAX_RPC_PARAMS_BYTES))
        throw Error('invalid plugin worker request')
      return this.callPackageWorker(lease.packageId,method,params,{
        caller:{packageId:lease.packageId,kind:'self'},
        expectedSha256:lease.sha256,
        expectedActivation:lease.activation,
        depth:0,
        live,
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
        live,
      })
    }

    throw Error('unsupported plugin frame action')
  }

  async #invokeExportedProvider({callerPackageId,targetPackageId,capability,method,params,depth,live}){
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
    const target=await market.resolveRuntimePackage(targetPackageId,live)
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
      live,
    })
  }

  async callPackageWorker(packageId,method,params=null,{
    resolvedTarget=null,
    caller={packageId,kind:'self'},
    expectedSha256=null,
    expectedActivation=null,
    depth=0,
    live=()=>true,
  }={}){
    if(this.#closed||!live())throw Error('plugin runtime closed')
    if(typeof method!=='string'||!METHOD_RE.test(method)||!serializedWithinBudget(params,MAX_RPC_PARAMS_BYTES))
      throw Error('invalid plugin worker call')
    const market=await this.#openMarketplace()
    const resolved=resolvedTarget??await market.resolveRuntimePackage(packageId,live)
    if(!resolved||!resolved.runtime.worker||!live())throw Error('plugin worker unavailable')
    if(expectedSha256&&resolved.sha256!==expectedSha256)throw Error('plugin package digest changed')
    if(expectedActivation&&resolved.activation!==expectedActivation)throw Error('plugin activation lease changed')

    const handle=await this.#ensureWorker(resolved)
    if(!live()||handle.closing||handle.sha256!==resolved.sha256||handle.activation!==resolved.activation)
      throw Error('plugin worker lease revoked')
    if(handle.inFlight.size>=handle.spec.maxConcurrency)
      throw Error('plugin worker concurrency limit reached')

    const reqId=++handle.seq
    const line=JSON.stringify({id:reqId,type:'call',method,params,caller})+'\n'
    if(Buffer.byteLength(line,'utf8')>MAX_RPC_LINE_BYTES)throw Error('plugin worker request exceeded byte budget')

    return new Promise((resolvePromise,rejectPromise)=>{
      const timer=setTimeout(()=>{
        handle.inFlight.delete(reqId)
        rejectPromise(Error(`plugin worker call timed out (${method})`))
      },handle.spec.timeoutMs)
      handle.inFlight.set(reqId,{
        resolve:val=>{clearTimeout(timer);resolvePromise(val)},
        reject:err=>{clearTimeout(timer);rejectPromise(err)},
        depth,
      })
      try{
        handle.child.stdin.write(line,'utf8',err=>{
          if(err&&handle.inFlight.has(reqId)){
            const pending=handle.inFlight.get(reqId)
            handle.inFlight.delete(reqId)
            pending.reject(Error('plugin worker write failed'))
          }
        })
      }catch(err){
        handle.inFlight.delete(reqId)
        clearTimeout(timer)
        rejectPromise(err)
      }
    })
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
        const expectedEntry=resolved.entries.find(e=>e.path===workerSpec.entry)
        if(expectedEntry&&actualSha===sha256(expectedEntry.data)){
          return {targetDir,workerEntryPath}
        }
      }
      await rm(targetDir,{recursive:true,force:true}).catch(()=>{})
    }

    const stageDir=`${targetDir}.${randomUUID()}.tmp`
    await mkdir(stageDir,{recursive:true})
    try{
      for(const entry of resolved.entries){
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
      spec,
      child,
      seq:0,
      closing:false,
      inFlight:new Map(),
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
      handle.closing=true
      if(this.#workers.get(handle.packageId)===handle){
        this.#workers.delete(handle.packageId)
      }
      const tail=handle.stderrTail.trim()
      const reason=tail
        ?`plugin worker exited (${code??signal??'closed'}): ${tail.split(/\r?\n/).at(-1).slice(0,200)}`
        :`plugin worker exited (${code??signal??'closed'})`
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
      if(msg.type==='result'){
        pending.resolve(msg.result??null)
      }else{
        const errText=typeof msg.error==='string'?msg.error:(msg.error?.message||'plugin worker error')
        pending.reject(Error(String(errText).slice(0,400)))
      }
      return
    }

    if(msg.type==='host_call'&&(typeof msg.id==='string'||typeof msg.id==='number')){
      void this.#handleWorkerHostCall(handle,msg)
    }
  }

  async #handleWorkerHostCall(handle,msg){
    const reply=(ok,value)=>{
      if(handle.closing||!handle.child.stdin.writable)return
      const frame=ok
        ?JSON.stringify({id:msg.id,type:'host_result',result:value??null})+'\n'
        :JSON.stringify({id:msg.id,type:'host_error',error:{message:String(value?.message||value||'host call failed').slice(0,400)}})+'\n'
      if(Buffer.byteLength(frame,'utf8')<=MAX_RPC_LINE_BYTES){
        try{handle.child.stdin.write(frame,'utf8')}catch{}
      }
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
        const maxActiveDepth=[...handle.inFlight.values()].reduce((acc,item)=>Math.max(acc,item.depth||0),0)
        const res=await this.#invokeExportedProvider({
          callerPackageId:handle.packageId,
          targetPackageId,
          capability,
          method,
          params,
          depth:maxActiveDepth,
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
    handle.closing=true
    if(this.#workers.get(handle.packageId)===handle){
      this.#workers.delete(handle.packageId)
    }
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
        this.#leases.delete(token)
        revokedTokens.push(token)
      }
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
