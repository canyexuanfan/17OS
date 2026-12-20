import * as electronModule from 'electron'
const {app,BrowserWindow,clipboard,dialog,ipcMain,protocol,session,shell}=electronModule
import {storageLayout} from './storage-layout.mjs'
import {prepareInitialDock} from './initial-dock.mjs'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {cp,lstat,mkdir,open,readFile,realpath,rename,statfs,unlink,writeFile} from 'node:fs/promises'
import {basename,dirname,isAbsolute,join,relative,sep} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {ControlStore} from './control-store.mjs'
import {NativeControlStore} from './native-control-store.mjs'
import {CommunityArchives} from './community-archives.mjs'
import {lazyOfficialPluginSources} from './official-plugin-sources.mjs'
import {MarketSearch} from './market-search.mjs'
import {HOST_TARGETS,admitHostUpdatePolicy,checkHostRelease,fetchHostReleaseManifest,openHostReleaseInstaller,resolveHostInstallerUrls,selectFastestInstallerUrls,verifyHostRelease} from './host-updates.mjs'
import {platformInfo} from './platform-info.mjs'
import {pluginInterface} from './plugin-interface.mjs'
import {PluginRuntime,confirmToolDelegation} from './plugin-runtime.mjs'
import {
  WEBVIEW_PROVIDER_CAPABILITY,
  WEBVIEW_PROVIDER_METHODS,
  WEBVIEW_PROVIDER_PACKAGE,
  WebviewSurfaceManager,
} from './webview-surfaces.mjs'
import {compareVersions} from '../plugins/sdk/semver.mjs'
import {admitCommunityCatalog,admitCommunitySkinCatalog} from '../plugins/marketplace/community-feed.mjs'
import {communityUrl} from '../plugins/marketplace/community-network.mjs'
import {directoryPageRequest} from '../plugins/marketplace/paged-directory.mjs'
protocol.registerSchemesAsPrivileged([
  {scheme:'s17-market',privileges:{standard:true,secure:true,corsEnabled:true,supportFetchAPI:true}},
  {scheme:'s17-plugin',privileges:{standard:true,secure:true,corsEnabled:true,supportFetchAPI:true}},
])

const root=fileURLToPath(new URL('../',import.meta.url))
const entry=fileURLToPath(new URL('./renderer/index.html',import.meta.url))
const version=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version
const args=process.argv.slice(app.isPackaged?1:2)
const profile=args.find(arg=>arg.startsWith('--profile='))?.slice(10)??'desktop'
if(!/^[a-z0-9][a-z0-9-]{0,47}$/.test(profile))throw Error('invalid desktop profile')
const native=app.isPackaged&&process.platform==='win32'
const hostTarget=`${process.platform}-${process.arch}`
const normPath=value=>process.platform==='win32'?value.toLowerCase():value
const samePath=(left,right)=>normPath(left)===normPath(right)
const userRoot=native?process.env.LOCALAPPDATA:app.getPath('appData')
if(!userRoot||!isAbsolute(userRoot))throw Error('invalid user data directory')
const installProgramRoot=!app.isPackaged?null
  :process.platform==='win32'?dirname(dirname(process.execPath))
  :process.platform==='darwin'?dirname(dirname(dirname(process.execPath)))
  :dirname(process.execPath)
const defaultDataBase=join(userRoot,'17OS')
function overlapsInstallRoot(candidate){
  if(!installProgramRoot)return false
  const a=normPath(candidate),b=normPath(installProgramRoot)
  if(a===b)return true
  const relA=relative(b,a),relB=relative(a,b)
  return (!!relA&&!isAbsolute(relA)&&!relA.startsWith('..'+sep)&&relA!=='..')||
    (!!relB&&!isAbsolute(relB)&&!relB.startsWith('..'+sep)&&relB!=='..')
}

const layout=storageLayout(defaultDataBase,overlapsInstallRoot)
if(app.isPackaged){
  const guard=join(defaultDataBase,'.instance')
  await mkdir(guard,{recursive:true})
  if(!samePath(await realpath(guard),guard))throw Error('instance directory redirected')
  app.setPath('userData',guard)
  if(!app.requestSingleInstanceLock())process.exit(0)
}
const {active:activeDataBase,warning}=app.isPackaged?await layout.boot():{active:join(root,'.workspace')}
const local=!app.isPackaged?join(activeDataBase,'runtime',profile):profile==='desktop'?join(activeDataBase,'desktop'):join(activeDataBase,'desktop-profiles',profile)
await mkdir(local,{recursive:true})
if(!samePath(await realpath(local),local))throw Error('profile directory redirected')
app.setPath('userData',local)
app.setPath('sessionData',join(local,'session'))
app.setName('十七°OS')
if(typeof app.userAgentFallback==='string'){
  app.userAgentFallback=app.userAgentFallback.replaceAll('十七°OS','17OS').replace(/[^\x20-\x7e]/g,'')
}
if(process.platform==='win32')app.setAppUserModelId?.('Shiqi.17OS')
app.enableSandbox()
app.disableHardwareAcceleration()
// The renderer only loads local resources. Downloads run in the main process.
app.commandLine.appendSwitch('disable-http-cache')
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
app.commandLine.appendSwitch('disk-cache-size','1')
app.commandLine.appendSwitch('media-cache-size','1')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-domain-reliability')
app.commandLine.appendSwitch('no-pings')
app.commandLine.appendSwitch('renderer-process-limit','3')
app.commandLine.appendSwitch('js-flags','--optimize-for-size --max-semi-space-size=2 --expose-gc')
app.commandLine.appendSwitch(
  'disable-features',
  'Translate,TranslateUI,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication,Prerender2,BackForwardCache,SpareRendererForSitePerProcess,CalculateNativeWinOcclusion,OptimizationHints,AudioServiceOutOfProcess',
)

let window
let generation=0
let closing=false
let updatePolicy
let market
let marketOpening
let marketViewRevision=0
let marketFrame
let marketFrameRequest=0
const routes=new Map()
const outstanding=new Set()
const store=native
  ?new NativeControlStore(join(dirname(dirname(process.execPath)),'17OS.exe'),profile)
  :new ControlStore(join(local,'plugin-control'))
async function readBounded(url,limit){
  const file=await open(url,'r')
  try{
    const buffer=Buffer.alloc(limit+1)
    let size=0
    while(size<buffer.length){
      const {bytesRead}=await file.read(buffer,size,buffer.length-size,size)
      if(!bytesRead)break
      size+=bytesRead
    }
    return buffer.subarray(0,size)
  }finally{await file.close()}
}
async function readCommunityCatalog(){
  return admitCommunityCatalog(await readBounded(new URL('../plugins/marketplace/community-catalog.json',import.meta.url),64*1024))
}
async function readCommunitySkinCatalog(){
  return admitCommunitySkinCatalog(await readBounded(new URL('../plugins/marketplace/community-skin-catalog.json',import.meta.url),64*1024))
}
function fileBlobCache(filePath){
  return {
    async read(){
      try{return await readBounded(filePath,64*1024)}catch{return null}
    },
    async write(bytes){
      const tmp=filePath+'.'+process.pid+'.tmp'
      try{
        await writeFile(tmp,bytes)
        await rename(tmp,filePath)
      }catch{await unlink(tmp).catch(()=>{})}
    },
  }
}
const catalogCache=fileBlobCache(join(local,'official-catalog-cache.json'))
const skinCatalogCache=fileBlobCache(join(local,'official-skin-catalog-cache.json'))
const officialPluginSources=lazyOfficialPluginSources((file,limit)=>
  readBounded(new URL('../plugins/marketplace/'+file,import.meta.url),limit))

function emitDownloadProgress(payload){
  if(!closing&&window&&!window.isDestroyed()){
    try{window.webContents.send('os:download:progress',payload)}catch{}
  }
}

function openMarketplace(){
  return marketOpening??=Promise.all([import('./marketplace.mjs'),officialPluginSources()])
    .then(([{Marketplace},{source,skinSource}])=>{
      market=new Marketplace({store,source,skinSource,communityCatalog:readCommunityCatalog,
        communitySkinCatalog:readCommunitySkinCatalog,catalogCache,skinCatalogCache,
        onDownloadProgress:emitDownloadProgress,
        archives:new CommunityArchives(join(local,'community-archives')),
        marketArchives:new CommunityArchives(join(local,'market-archives'))})
      return market
    })
}
const marketSearch=new MarketSearch()
const authorSearch=new MarketSearch('17 OS Author Search')
const ticket=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function route(name,accepted,perform){
  routes.set(name,{accepted,perform})
  ipcMain.handle(name,async(event,...args)=>{
    if(closing||!window||window.isDestroyed()||event.sender!==window.webContents||
      event.senderFrame!==window.webContents.mainFrame||event.senderFrame.url!==pathToFileURL(entry).href)
      throw Error('invalid frame')
    if(!accepted(args))throw Error('invalid request')
    const expected=generation
    const live=()=>!closing&&expected===generation&&!!window&&!window.isDestroyed()
    const task=Promise.resolve().then(()=>perform(args,live))
    outstanding.add(task)
    try{const result=await task;if(!live())throw Error('frame closed');return result}
    finally{outstanding.delete(task)}
  })
}
function pluginRoute(name,accepted,perform){
  const marketView=name.startsWith('os:market:')
  route(name,accepted,async(args,live)=>{
    const revision=marketViewRevision
    const service=await openMarketplace()
    if(!live()||marketView&&revision!==marketViewRevision)throw Error('plugin view closed')
    return perform(args,live,service)
  })
}

const noArgs=args=>args.length===0
const frontendBinding=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===3&&
  typeof value.digest==='string'&&/^sha256:[a-f0-9]{64}$/.exec(value.digest)?.[0]===value.digest&&
  typeof value.activation==='string'&&ticket.test(value.activation)&&
  typeof value.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/.exec(value.id)?.[0]===value.id
function hostUpdatePolicy(){
  if(!HOST_TARGETS.includes(hostTarget))return Promise.resolve({source:null,invalid:false})
  if(hostTarget==='win32-x64'){
    return updatePolicy??=Promise.all([
      readBounded(new URL('./windows-release-source.json',import.meta.url),16*1024),
      officialPluginSources(),
    ]).then(([bytes,{catalogKeys}])=>admitHostUpdatePolicy(bytes,catalogKeys),()=>({source:null,invalid:true}))
  }
  return updatePolicy??=Promise.all([
    readBounded(new URL('./posix-release-sources.json',import.meta.url),16*1024),
    officialPluginSources(),
  ]).then(([bytes,{catalogKeys}])=>{
    const table=JSON.parse(bytes.toString('utf8'))
    const entry=table&&typeof table==='object'&&Object.hasOwn(table,hostTarget)?table[hostTarget]:null
    return admitHostUpdatePolicy(Buffer.from(JSON.stringify(entry)),catalogKeys)
  },()=>({source:null,invalid:true}))
}
const hexColor=value=>typeof value==='string'&&value.length===7&&/^#[0-9a-f]{6}$/i.test(value)
const defaultTitleBar='#f3f2ed/#172624'
let titleBarPairs=new Set([defaultTitleBar])
let appearanceRequest=0
pluginRoute('os:skin:verified',noArgs,async(_,live,market)=>{
  const request=++appearanceRequest
  const result=await market.verifiedSkins(live)
  if(request===appearanceRequest&&live()){
    titleBarPairs=new Set([defaultTitleBar])
    if(result.settled)for(const skin of result.skins){
      for(const palette of [skin.light,skin.dark]){
        titleBarPairs.add(palette.soft+'/'+palette.ink)
        titleBarPairs.add(palette.paper+'/'+palette.ink)
      }
    }
  }
  return result
})
route('os:window:titlebar',args=>args.length===2&&hexColor(args[0])&&hexColor(args[1]),([color,symbolColor])=>{
  const pair=color.toLowerCase()+'/'+symbolColor.toLowerCase()
  if(!titleBarPairs.has(pair))throw Error('title bar skin is not verified')
  if((process.platform==='win32'||process.platform==='linux')&&window&&!window.isDestroyed()&&
    typeof window.setTitleBarOverlay==='function'){
    try{window.setTitleBarOverlay({color:color.toLowerCase(),symbolColor:symbolColor.toLowerCase(),height:34})}catch{}
  }
  return true
})
let initialDock
pluginRoute('os:dock:contributions',noArgs,(_,live,market)=>{
  const pending=initialDock
  initialDock=undefined
  return pending?pending.take(market,live):market.dockContributions(live)
})
route('os:plugin:contract',noArgs,()=>pluginInterface)
pluginRoute('os:plugin:frontend-action',args=>args.length===1&&frontendBinding(args[0]),
  ([binding],live,market)=>market.runAuthorAction(binding,live))
pluginRoute('os:plugin:settings-read',args=>args.length===1&&frontendBinding(args[0]),
  ([binding],live,market)=>market.readAuthorSettings(binding,live))
pluginRoute('os:plugin:settings-save',args=>args.length===3&&frontendBinding(args[0])&&
  Number.isSafeInteger(args[1])&&args[1]>=0,([binding,revision,values],live,market)=>
  market.saveAuthorSettings(binding,revision,values,live))
route('os:platform:info',args=>args.length===1&&['storage','diagnostics'].includes(args[0]),
  async([page])=>{
    const info=await platformInfo(page,local,app)
    if(page!=='storage')return info
    return {
      ...info,
      dataBase:activeDataBase,
      defaultDataBase,
      isCustomLocation:app.isPackaged&&!samePath(activeDataBase,defaultDataBase),
      canRelocate:app.isPackaged,
    }
  })
route('os:storage:relocate',args=>args.length<=1&&(args[0]===undefined||args[0]==='pick'||args[0]==='default'),
  async([mode='pick'],live)=>{
    if(!app.isPackaged)throw Error('仅正式安装版支持迁移全局数据存储目录')
    let nextBase=defaultDataBase
    if(mode==='pick'){
      if(!window||window.isDestroyed())throw Error('window unavailable')
      const picked=await dialog.showOpenDialog(window,{
        title:'选择十七°OS 数据与插件存储位置',
        buttonLabel:'选定此目录',
        defaultPath:activeDataBase,
        properties:['openDirectory','createDirectory'],
      })
      if(!live()||picked.canceled||!picked.filePaths?.[0])return {status:'cancelled'}
      let raw=picked.filePaths[0].trim().replace(/[\\/]+$/,'')
      if(/^[A-Za-z]:$/.test(raw))raw+='\\'
      const leaf=basename(raw).toLowerCase()
      nextBase=(leaf==='17 os data'||leaf==='17os')?raw:join(raw,'17 OS Data')
    }
    if(!isAbsolute(nextBase)||(process.platform==='win32'&&!/^[A-Za-z]:\\/.test(nextBase)))
      throw Error('请选择有效的本地磁盘路径')
    if(overlapsInstallRoot(nextBase))
      throw Error('数据存储目录不能选在程序安装目录内部，以免覆盖升级时影响数据安全')
    if(samePath(nextBase,activeDataBase)){
      await layout.cancel()
      return {status:'unchanged',targetDirectory:local,targetBase:activeDataBase}
    }
    await mkdir(nextBase,{recursive:true})
    if(!samePath(await realpath(nextBase),nextBase))
      throw Error('所选目录包含符号链接或重定向，已拒绝迁入')
    const disk=await statfs(nextBase)
    if(disk.bsize*disk.bavail<64*1024*1024)
      throw Error('目标磁盘剩余空间不足 64 MiB，请选择其他磁盘分区')
    await layout.schedule(activeDataBase,nextBase)
    return {status:'queued',targetBase:nextBase,isDefault:samePath(nextBase,defaultDataBase)}
  })
route('os:app:relaunch',noArgs,()=>{
  return requestWindowClose(()=>app.relaunch())
})
route('os:about',noArgs,async()=>{
  const [state,policy]=await Promise.all([
    openMarketplace().then(service=>service.status()).catch(()=>undefined),hostUpdatePolicy(),
  ])
  return {version,contract:pluginInterface.contract,platform:process.platform,arch:process.arch,packaged:app.isPackaged,
    nativeControl:native&&!!state,marketVersion:state?.installed?.version??null,
    marketUiAvailable:state?.marketUiAvailable??false,enabled:state?.enabled??false,hostUpdateConfigured:!!policy.source}
})
route('os:host:check-update',noArgs,async()=>{
  const policy=await hostUpdatePolicy()
  return policy.invalid?{status:'invalid-configuration'}:checkHostRelease(policy.source,version,undefined,hostTarget)
})
function hostInstallerFileName(ver){
  if(process.platform==='win32')return `17-OS-${ver}-x64-setup.exe`
  if(process.platform==='darwin')return `17-OS-${ver}-${process.arch==='arm64'?'arm64':'x64'}.dmg`
  return `17-OS-${ver}-${process.arch==='arm64'?'arm64':'x86_64'}.AppImage`
}
let hostUpdating=false
async function sha256File(filePath,expectedBytes){
  const file=await open(filePath,'r')
  try{
    const hash=createHash('sha256')
    const buf=Buffer.alloc(256*1024)
    let total=0
    while(true){
      const {bytesRead}=await file.read(buf,0,buf.length,total)
      if(!bytesRead)break
      total+=bytesRead
      if(total>expectedBytes)throw Error('安装包体积超出签名声明上限')
      hash.update(buf.subarray(0,bytesRead))
    }
    return {bytes:total,sha256:hash.digest('hex')}
  }finally{
    await file.close()
  }
}
route('os:host:install-update',noArgs,async(_,live)=>{
  if(!app.isPackaged||!HOST_TARGETS.includes(hostTarget))throw Error('当前运行形态不支持在线安装更新')
  if(hostUpdating)throw Error('系统更新已在下载中，请稍候')
  const policy=await hostUpdatePolicy()
  if(policy.invalid||!policy.source)throw Error('当前未配置有效的宿主更新签名源')
  hostUpdating=true
  try{
    const {net}=await import('electron').catch(()=>({}))
    const chromiumFetcher=typeof net?.fetch==='function'
      ?(url,init)=>net.fetch(url,init)
      :undefined
    let manifest
    try{
      manifest=await fetchHostReleaseManifest(policy.source,chromiumFetcher)
    }catch{
      manifest=await fetchHostReleaseManifest(policy.source)
    }
    const release=verifyHostRelease(manifest,policy.source,version,Date.now(),hostTarget)
    if(release.status!=='available')return {status:release.status,version:release.version}
    const updatesDir=join(local,'updates')
    await mkdir(updatesDir,{recursive:true})
    if(!samePath(await realpath(updatesDir),updatesDir))
      throw Error('更新缓存目录被重定向，已拒绝写入')
    const disk=await statfs(updatesDir,{bigint:true})
    if(disk.bavail*disk.bsize<2n*BigInt(release.bytes))
      throw Error('本地磁盘可用空间不足，无法下载更新安装包')
    const fileName=hostInstallerFileName(release.version)
    const finalInstaller=join(updatesDir,fileName)
    const partFile=finalInstaller+'.'+process.pid+'.part'
    await unlink(partFile).catch(()=>{})
    const startedAt=Date.now()
    let lastProgressAt=0
    const reportHostProgress=(phase,doneBytes,force=false)=>{
      const nowMs=Date.now()
      if(!force&&phase==='downloading'&&nowMs-lastProgressAt<90)return
      lastProgressAt=nowMs
      const elapsedMs=Math.max(1,nowMs-startedAt)
      const speedBps=elapsedMs>=80&&doneBytes>0?Math.round((doneBytes*1000)/elapsedMs):0
      const percent=release.bytes>0?Math.min(100,Math.round((doneBytes/release.bytes)*100)):null
      emitDownloadProgress({
        scope:'host-update',
        packageId:'17os.host',
        version:release.version,
        phase,
        downloadedBytes:doneBytes,
        totalBytes:release.bytes,
        percent,
        speedBps,
      })
    }
    reportHostProgress('starting',0,true)
    let bytes=0,completed=false,lastNetErr
    const handle=await open(partFile,'w+',0o600)
    try{
      const baseUrls=policy.source.schema==='s17.desktop.host-source/1'
        ?resolveHostInstallerUrls(release,fileName)
        :[release.url]
      // Speed-probe GitHub vs Tencent COS: pick faster source; if both are fast, prefer GitHub!
      const installerUrls=baseUrls.length>1
        ?await selectFastestInstallerUrls(policy.source,baseUrls,chromiumFetcher).catch(()=>baseUrls)
        :baseUrls
      const attempts=[]
      for(const u of installerUrls){
        if(chromiumFetcher)attempts.push({url:u,fetcher:chromiumFetcher})
        attempts.push({url:u,fetcher:undefined})
      }
      for(const u of installerUrls){
        if(chromiumFetcher)attempts.push({url:u,fetcher:chromiumFetcher})
      }
      for(let attempt=0;attempt<attempts.length;attempt++){
        if(!live())break
        const {url:candidateUrl,fetcher:attemptFetcher}=attempts[attempt]
        // Zero total download timeout! Only switch mirror if completely dead (0 bytes for 30s while backup mirrors remain).
        const hasMoreAttempts=attempt+1<attempts.length
        const stallCtrl=new AbortController()
        let stallTimer=hasMoreAttempts
          ?setTimeout(()=>stallCtrl.abort(Error('下载连接无响应，自动切换更快线路')),30000)
          :null
        const resetStall=()=>{
          if(stallTimer)clearTimeout(stallTimer)
          stallTimer=hasMoreAttempts
            ?setTimeout(()=>stallCtrl.abort(Error('下载连接中断，自动切换备用线路')),30000)
            :null
        }
        const attemptSignal=stallCtrl.signal
        const rangeHeaders=bytes>0?{range:`bytes=${bytes}-`}:undefined
        if(attempt>0)reportHostProgress(bytes>0?'resuming':'retrying',bytes,true)
        try{
          const response=await openHostReleaseInstaller(policy.source,candidateUrl,attemptSignal,attemptFetcher,rangeHeaders)
          resetStall()
          const contentRange=response.headers?.get?.('content-range')||''
          if(bytes>0&&response.status===206&&contentRange.startsWith(`bytes ${bytes}-`)){
            reportHostProgress('resuming',bytes,true)
          }else if(response.status===200){
            if(bytes>0){
              await handle.truncate(0)
              bytes=0
            }
          }else{
            await response.body?.cancel?.().catch(()=>{})
            throw Error('下载更新安装包响应不完整')
          }
          if(!response.body)throw Error('下载更新安装包响应不完整')
          for await(const chunk of response.body){
            attemptSignal.throwIfAborted()
            resetStall()
            const buf=Buffer.from(chunk)
            if(bytes+buf.length>release.bytes)throw Error('安装包体积超出签名声明上限')
            await handle.write(buf,0,buf.length,bytes)
            bytes+=buf.length
            reportHostProgress('downloading',bytes,bytes===release.bytes)
          }
          if(bytes===release.bytes){
            completed=true
            break
          }
          lastNetErr=Error('下载连接提前断开')
        }catch(err){
          lastNetErr=err
          if(/超出签名声明上限|校验未通过|被重定向|可用空间不足/.test(String(err?.message||'')))throw err
          if(attempt+1<attempts.length){
            await new Promise(r=>setTimeout(r,350))
            continue
          }
        }finally{
          clearTimeout(stallTimer)
        }
      }
      if(!completed){
        const rawMsg=String(lastNetErr?.message||lastNetErr||'')
        if(/disconnected before secure TLS|ECONNRESET|ETIMEDOUT|socket|fetch failed|提前断开/i.test(rawMsg)){
          throw Error('下载更新包时网络连接或 TLS 握手中断（已自动重试仍未完成），请检查网络或代理状态后再次点击更新')
        }
        throw lastNetErr||Error('下载系统更新失败，请稍后重试')
      }
      await handle.sync()
    }finally{
      await handle.close()
    }
    reportHostProgress('verifying',release.bytes,true)
    const verifiedDisk=await sha256File(partFile,release.bytes)
    if(verifiedDisk.bytes!==release.bytes||verifiedDisk.sha256!==release.sha256){
      await unlink(partFile).catch(()=>{})
      throw Error('安装包 SHA-256 或长度校验未通过，已自动丢弃')
    }
    verifyHostRelease(manifest,policy.source,version,Date.now(),hostTarget)
    await unlink(finalInstaller).catch(()=>{})
    await rename(partFile,finalInstaller)
    reportHostProgress('completed',release.bytes,true)
    if(!live())return {status:'staged',version:release.version}
    if(process.platform==='win32'){
      const started=await requestWindowClose(()=>spawn(finalInstaller,[],{detached:true,stdio:'ignore',windowsHide:false}).unref())
      return {status:started?'launching':'staged',version:release.version}
    }
    if(process.platform==='linux'){
      const {chmod}=await import('node:fs/promises')
      const {shell}=await import('electron')
      await chmod(finalInstaller,0o755)
      const currentAppImage=process.env.APPIMAGE
      if(currentAppImage&&isAbsolute(currentAppImage)){
        try{
          const stageAppImage=currentAppImage+'.'+process.pid+'.next'
          await cp(finalInstaller,stageAppImage,{force:true})
          await chmod(stageAppImage,0o755)
          await rename(stageAppImage,currentAppImage)
          const started=await requestWindowClose(()=>spawn(currentAppImage,[],{detached:true,stdio:'ignore'}).unref())
          return {status:started?'launching':'staged',version:release.version}
        }catch{}
      }
      shell.showItemInFolder(finalInstaller)
      return {status:'mounted',version:release.version,fileName}
    }
    const {shell}=await import('electron')
    await shell.openPath(finalInstaller)
    return {status:'mounted',version:release.version,fileName}
  }catch(err){
    throw err
  }finally{
    hostUpdating=false
  }
})
const marketMethods=Object.freeze({
  check:null,marketStatus:'os:market:status',catalog:'os:market:catalog',directoryPage:'os:market:directory-page',prepare:'os:market:prepare',
  inspectCommunity:'os:market:community-inspect',inspectCommunityListing:'os:market:community-listing',
  prepareCommunity:'os:market:community-prepare',apply:'os:market:apply',search:'os:market:search',
  verifiedSkins:'os:skin:verified',cancel:'os:market:cancel',copyText:'os:clipboard:write',
})
let cachedShellMarketAssets=null
function loadShellMarketAssets(){
  return cachedShellMarketAssets??=Promise.all(['market-guest.mjs','styles.css','guest-tooltip.mjs','close-lifecycle.mjs'].map(file=>
    readBounded(new URL('./renderer/'+file,import.meta.url),64*1024))).catch(error=>{
      cachedShellMarketAssets=null
      throw error
    })
}
let cachedShellPluginAssets=null
function loadShellPluginAssets(){
  return cachedShellPluginAssets??=Promise.all(['plugin-guest.mjs','styles.css','guest-tooltip.mjs','close-lifecycle.mjs'].map(file=>
    readBounded(new URL('./renderer/'+file,import.meta.url),64*1024)))
    .then(([guestBytes,cssBytes,tooltipBytes,closeBytes])=>({guestBytes,cssBytes,tooltipBytes,closeBytes}))
    .catch(error=>{
      cachedShellPluginAssets=null
      throw error
    })
}
const MARKET_PROVIDER_METHODS=Object.freeze([
  'market.catalog',
  'market.directoryPage',
  'market.disable',
  'market.downgrade',
  'market.enable',
  'market.install',
  'market.rollback',
  'market.search',
  'market.skins.list',
  'market.skins.select',
  'market.skins.setColorMode',
  'market.status',
  'market.uninstall',
])
const WORKSPACE_PROVIDER_METHODS=Object.freeze([
  'workspace.applyDockLayout',
  'workspace.applyPluginPlacements',
  'workspace.getDockLayout',
  'workspace.getPluginPlacements',
  'workspace.openHome',
  'workspace.openPlugin',
  'workspace.openSettings',
])
const SETTINGS_PROVIDER_METHODS=Object.freeze([
  'settings.getPreferences',
  'settings.updatePreferences',
])

import {guardWindowClose} from './window-close.mjs'
let requestWindowClose

const pendingShellCommands=new Map()
let shellCmdSeq=0
route('os:shell:command-reply',args=>args.length===3&&typeof args[0]==='string'&&typeof args[1]==='boolean',
  ([reqId,ok,value])=>{
    const hit=pendingShellCommands.get(reqId)
    if(!hit)return false
    pendingShellCommands.delete(reqId)
    clearTimeout(hit.timer)
    if(ok)hit.resolve(value)
    else hit.reject(Error(typeof value==='string'&&value?value:'shell command failed'))
    return true
  })

function invokeShellCommand(command,params={},timeoutMs=8000){
  if(closing||!window||window.isDestroyed())return Promise.reject(Error('shell window unavailable'))
  const id=`shell_cmd_${++shellCmdSeq}`
  return new Promise((resolveCmd,rejectCmd)=>{
    const timer=setTimeout(()=>{
      pendingShellCommands.delete(id)
      rejectCmd(Error(`shell command timed out (${command})`))
    },timeoutMs)
    pendingShellCommands.set(id,{resolve:resolveCmd,reject:rejectCmd,timer})
    try{
      window.webContents.send('os:shell:command',{id,command,params})
    }catch(err){
      clearTimeout(timer)
      pendingShellCommands.delete(id)
      rejectCmd(err)
    }
  })
}

let marketRpcChain=Promise.resolve()
function enqueueMarketRpc(taskFn){
  const run=marketRpcChain.then(taskFn,taskFn)
  marketRpcChain=run.then(()=>{},()=>{})
  return run
}

async function commitMarketPlan(service,planId,live){
  const state=await service.commit(planId,live)
  marketFrameRequest++
  if(marketFrame&&(!state.enabled||!state.marketUiAvailable||marketFrame.sha256!==state.installed?.sha256)){
    marketFrame=null
    releaseView()
    if(window&&!window.isDestroyed())window.webContents.send('os:market:view-changed',Boolean(state.enabled&&state.marketUiAvailable))
  }
  appearanceRequest++
  titleBarPairs=new Set([defaultTitleBar])
  if(!state.search)marketSearch.close()
  authorSearch.close('plugin service grant changed')
  await pluginRuntime.syncWithMarketplace()
  if(window&&!window.isDestroyed())window.webContents.send('os:dock:changed')
  return state
}

async function ensureMarketProviderActive(live=()=>true){
  const service=await openMarketplace()
  const st=await service.status(false)
  if(!live())throw Error('plugin runtime closed')
  if(!st?.enabled||!st?.marketUiAvailable){
    throw Error('插件市场当前未安装或未启用，请先在「设置 → 关于和更新」启用插件市场')
  }
  return service
}

function findInstalledRecord(statusSnap,packageId){
  for(const item of statusSnap?.officialPlugins||[]){
    if(item.packageId===packageId)return {item,scope:'official',kind:'plugin'}
  }
  for(const item of statusSnap?.skins||[]){
    if(item.packageId===packageId)return {item,scope:'official',kind:'skin'}
  }
  for(const item of statusSnap?.community||[]){
    if(item.packageId===packageId)return {item,scope:'community',kind:'plugin'}
  }
  for(const item of statusSnap?.communitySkins||[]){
    if(item.packageId===packageId)return {item,scope:'community',kind:'skin'}
  }
  return null
}

const webviewSurfaces=new WebviewSurfaceManager({
  getWindow:()=>window,
  openMarketplace,
  electronModule,
})

const hostSystemProviders={
  async list(capability,live=()=>true){
    if(!live())return []
    if(capability===WEBVIEW_PROVIDER_CAPABILITY){
      return [{
        packageId:WEBVIEW_PROVIDER_PACKAGE,
        version,
        publisher:'shiqi',
        title:'十七°OS 受控网页视口协议总线',
        contributionId:'host.webview.bus',
        capability:WEBVIEW_PROVIDER_CAPABILITY,
        scope:'user',
        methods:[...WEBVIEW_PROVIDER_METHODS],
      }]
    }
    if(capability==='provider:market'){
      const service=await openMarketplace().catch(()=>null)
      const st=await service?.status(false).catch(()=>null)
      if(!st?.enabled||!st?.marketUiAvailable)return []
      return [{
        packageId:'shiqi.marketplace',
        version:st.installed?.version||'0.2.5',
        publisher:'shiqi',
        title:'插件市场',
        contributionId:'marketplace.bus',
        capability:'provider:market',
        scope:'user',
        methods:[...MARKET_PROVIDER_METHODS],
      }]
    }
    if(capability==='provider:workspace'){
      return [{
        packageId:'shiqi.host.workspace',
        version,
        publisher:'shiqi',
        title:'十七°OS 工作台调度总线',
        contributionId:'host.workspace.bus',
        capability:'provider:workspace',
        scope:'user',
        methods:[...WORKSPACE_PROVIDER_METHODS],
      }]
    }
    if(capability==='provider:settings'){
      return [{
        packageId:'shiqi.host.settings',
        version,
        publisher:'shiqi',
        title:'十七°OS 外观与基础偏好总线',
        contributionId:'host.settings.bus',
        capability:'provider:settings',
        scope:'user',
        methods:[...SETTINGS_PROVIDER_METHODS],
      }]
    }
    return []
  },
  handles(packageId,capability){
    return (
      (capability==='provider:market'&&packageId==='shiqi.marketplace')||
      (capability==='provider:workspace'&&packageId==='shiqi.host.workspace')||
      (capability==='provider:settings'&&packageId==='shiqi.host.settings')||
      (capability===WEBVIEW_PROVIDER_CAPABILITY&&packageId===WEBVIEW_PROVIDER_PACKAGE)
    )
  },
  async call({callerPackageId,packageId,capability,method,params={},live=()=>true}){
    if(capability===WEBVIEW_PROVIDER_CAPABILITY&&packageId===WEBVIEW_PROVIDER_PACKAGE){
      return webviewSurfaces.handleProviderCall({callerPackageId,method,params,live})
    }
    if(capability==='provider:workspace'&&packageId==='shiqi.host.workspace'){
      if(!WORKSPACE_PROVIDER_METHODS.includes(method))throw Error('provider method not exported')
      if(method==='workspace.getDockLayout')return invokeShellCommand('dock-get',{})
      if(method==='workspace.applyDockLayout')return invokeShellCommand('dock-apply',{preset:params?.preset??params})
      if(method==='workspace.getPluginPlacements')return invokeShellCommand('placements-get',{})
      if(method==='workspace.applyPluginPlacements')return invokeShellCommand('placements-apply',params||{})
      if(method==='workspace.openPlugin')return invokeShellCommand('open-plugin',params||{})
      if(method==='workspace.openSettings')return invokeShellCommand('open-settings',params||{})
      if(method==='workspace.openHome')return invokeShellCommand('open-home',{})
    }
    if(capability==='provider:settings'&&packageId==='shiqi.host.settings'){
      if(!SETTINGS_PROVIDER_METHODS.includes(method))throw Error('provider method not exported')
      if(method==='settings.getPreferences')return invokeShellCommand('prefs-get',{})
      if(method==='settings.updatePreferences')return invokeShellCommand('prefs-update',{patch:params?.patch??params})
    }
    if(capability==='provider:market'&&packageId==='shiqi.marketplace'){
      if(!MARKET_PROVIDER_METHODS.includes(method))throw Error('provider method not exported')
      const service=await ensureMarketProviderActive(live)
      if(method==='market.status')return service.status(true)
      if(method==='market.search'){
        const query=typeof params?.query==='string'?params.query.slice(0,120):''
        return service.search(query,marketSearch,live)
      }
      if(method==='market.skins.list'){
        const [verified,shellSkin]=await Promise.all([
          service.verifiedSkins(live),
          invokeShellCommand('skin-state',{}).catch(()=>null),
        ])
        return {verified,shellSkin}
      }
      if(method==='market.skins.select'){
        return invokeShellCommand('skin-select',{target:params?.target??params?.packageId??'default'})
      }
      if(method==='market.skins.setColorMode'){
        return invokeShellCommand('skin-color-mode',{mode:params?.mode})
      }
      return enqueueMarketRpc(async()=>{
        await ensureMarketProviderActive(live)
        if(method==='market.catalog'){
          return service.catalog(live)
        }
        if(method==='market.directoryPage'){
          if(!directoryPageRequest(params))throw Error('invalid market directory request')
          return service.directoryPage(params,live)
        }
        if(method==='market.install'||method==='market.downgrade'){
          const targetPkg=typeof params?.packageId==='string'?params.packageId.trim():''
          const sourceUrl=typeof params?.sourceUrl==='string'?params.sourceUrl.trim():''
          const kind=params?.kind==='skin'?'skin':'plugin'
          const downgrade=method==='market.downgrade'
          if(downgrade&&(!targetPkg||sourceUrl||!params?.version||params.upgrade!==undefined||
            (params.scope!==undefined&&params.scope!=='official')||
            (params.kind!==undefined&&!['skin','plugin'].includes(params.kind))))
            throw Error('请选择官方插件或主题及要恢复的具体版本。')
          if(sourceUrl){
            const plan=await service.inspectCommunity(sourceUrl,live,kind)
            await commitMarketPlan(service,plan.id,live)
            return {ok:true,status:plan.action,packageId:plan.packageId,version:plan.after}
          }
          if(!targetPkg)throw Error('missing target packageId')
          const version=params?.version
          if(version!==undefined&&(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)||
            version.length>64||params?.scope==='community'))throw Error('invalid target version')
          const curStatus=await service.status(true)
          const found=findInstalledRecord(curStatus,targetPkg)
          if(!downgrade&&found&&(version?version===found.item.version:params?.upgrade!==true)){
            if(found.item.enabled!==false){
              return {ok:true,status:'already-active',packageId:targetPkg,version:found.item.version}
            }
            const enablePlan=found.scope==='community'
              ?await service.prepareCommunity('enable',targetPkg)
              :await service.prepare('enable',targetPkg)
            await commitMarketPlan(service,enablePlan.id,live)
            return {ok:true,status:'enabled',packageId:targetPkg,version:found.item.version}
          }
          if(params?.scope==='community'){
            const cPlan=await service.inspectCommunityListing(targetPkg,live,kind)
            await commitMarketPlan(service,cPlan.id,live)
            return {ok:true,status:cPlan.action,packageId:cPlan.packageId,version:cPlan.after}
          }
          let best=kind==='skin'?undefined:await service.findDirectoryRelease(targetPkg,version,live)
          if(!best){
            const cat=await service.catalog(live)
            best=[...(cat.pluginReleases||[]),...(cat.skinReleases||[])]
              .filter(r=>r.packageId===targetPkg&&r.supported!==false&&(!version||r.version===version))
              .sort((a,b)=>compareVersions(b.version,a.version))[0]
          }
          if(!best)throw Error(`官方插件市场目录中未找到 ${targetPkg}`)
          if(downgrade){
            if(best.packageId!==targetPkg||best.version!==version)throw Error('请重新选择目标版本。')
            const selected=await service.prepare('downgrade',best.id)
            if(selected.packageId!==targetPkg||selected.after!==version)
              throw Error('版本已变化，请刷新后重新选择。')
            await commitMarketPlan(service,selected.id,live)
            return {ok:true,status:selected.action,packageId:targetPkg,version:selected.after}
          }
          if(found&&compareVersions(best.version,found.item.version)<=0){
            if(version&&version!==found.item.version)throw Error('此版本低于已安装版本，请使用回退功能')
            if(found.item.enabled===false){
              const enablePlan=await service.prepare('enable',targetPkg)
              await commitMarketPlan(service,enablePlan.id,live)
              return {ok:true,status:'enabled',packageId:targetPkg,version:found.item.version}
            }
            return {ok:true,status:'already-active',packageId:targetPkg,version:found.item.version}
          }
          const plan=await service.prepare('install',best.id)
          await commitMarketPlan(service,plan.id,live)
          return {ok:true,status:plan.action,packageId:targetPkg,version:best.version}
        }
        const lifecycleMap={
          'market.enable':'enable',
          'market.disable':'disable',
          'market.uninstall':'uninstall',
          'market.rollback':'rollback',
        }
        const act=lifecycleMap[method]
        if(act){
          const targetPkg=typeof params?.packageId==='string'?params.packageId.trim():''
          if(!targetPkg)throw Error('missing target packageId')
          const curStatus=await service.status(true)
          const found=findInstalledRecord(curStatus,targetPkg)
          if(!found)throw Error(`未找到已安装的扩展包：${targetPkg}`)
          if(act==='enable'&&found.item.enabled!==false){
            return {ok:true,status:'already-enabled',packageId:targetPkg,version:found.item.version}
          }
          if(act==='disable'&&found.item.enabled===false){
            return {ok:true,status:'already-disabled',packageId:targetPkg,version:found.item.version}
          }
          const plan=found.scope==='community'
            ?await service.prepareCommunity(act,targetPkg)
            :await service.prepare(act,targetPkg)
          await commitMarketPlan(service,plan.id,live)
          return {ok:true,status:act,packageId:targetPkg,version:plan.after}
        }
        throw Error('provider method not exported')
      })
    }
    throw Error('target provider plugin unavailable')
  },
}

const pluginRuntime=new PluginRuntime({
  openMarketplace,
  cacheRoot:join(local,'plugin-runtime-cache'),
  dataRoot:join(activeDataBase,'plugin-data'),
  loadShellAssets:loadShellPluginAssets,
  systemProviders:hostSystemProviders,
  confirmDelegation:confirmToolDelegation(()=>window,dialog,()=>app.getLocale()),
  onLeaseClosed:({token})=>{
    webviewSurfaces.releaseLease(token)
  },
  onRevoked:payload=>{
    if(payload?.packageId)webviewSurfaces.revokePackage(payload.packageId)
    if(window&&!window.isDestroyed())window.webContents.send('os:plugin:view-changed',payload)
  },
})

function marketAsset(requestUrl){
  const url=new URL(requestUrl)
  return marketFrame&&url.protocol==='s17-market:'&&url.hostname===marketFrame.token&&
    !url.port&&!url.username&&!url.password&&!url.search?url.pathname:undefined
}

const MARKET_FRAME_RESET='\nhtml,body{display:block!important;width:100%;height:100%;margin:0;overflow:hidden;background:var(--paper)}'+
  '#market-root{display:block!important;grid-row:auto!important;grid-column:auto!important;width:100%;height:100%;overflow-y:auto;overflow-x:hidden}'

async function serveMarketAsset(request){
  const lease=marketFrame
  const pathname=marketAsset(request.url)
  if(request.method!=='GET'||!lease||!pathname)return new Response(null,{status:404})
  const subHeaders=type=>({'content-type':type,'cache-control':'no-store','access-control-allow-origin':'*'})
  if(pathname==='/market-view.mjs')return new Response(lease.uiFiles.entryBytes,{headers:subHeaders('text/javascript; charset=utf-8')})
  if(pathname==='/market.css')return new Response(lease.uiFiles.styleBytes,{headers:subHeaders('text/css; charset=utf-8')})
  const [guest,css,tooltip,closeBytes]=await loadShellMarketAssets()
  if(guest.length>64*1024||css.length>64*1024||marketFrame!==lease)return new Response(null,{status:404})
  if(pathname==='/shell.css'){
    return new Response(Buffer.concat([css,Buffer.from(MARKET_FRAME_RESET,'utf8')]),{headers:subHeaders('text/css; charset=utf-8')})
  }
  if(pathname==='/close-lifecycle.mjs')return new Response(closeBytes,{headers:subHeaders('text/javascript; charset=utf-8')})
  if(pathname==='/guest-tooltip.mjs')return new Response(tooltip,{headers:subHeaders('text/javascript; charset=utf-8')})
  if(pathname==='/market-guest.mjs')return new Response(guest,{headers:subHeaders('text/javascript; charset=utf-8')})
  if(pathname!=='/index.html')return new Response(null,{status:404})
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<link rel="stylesheet" href="/shell.css">'+
    '<link rel="stylesheet" href="/market.css" data-market-style="1">'+
    '</head><body>'+
    '<main id="market-root"><div class="content"><p role="status">正在加载插件市场与皮肤市场…</p></div></main>'+
    '<script type="module" src="/market-guest.mjs"></script></body></html>'
  return new Response(html,{headers:{
    'content-type':'text/html; charset=utf-8','cache-control':'no-store',
    'content-security-policy':"sandbox allow-scripts; default-src 'none'; script-src s17-market:; style-src s17-market:; img-src data:; base-uri 'none'; form-action 'none'",
  }})
}

pluginRoute('os:market:ui',noArgs,async(_,live,market)=>{
  const request=++marketFrameRequest
  const verified=await market.resolveMarketUi(live)
  if(!verified||request!==marketFrameRequest||!live())return null
  const token=randomUUID()
  marketFrame={token,sha256:verified.sha256,uiFiles:verified.uiFiles}
  return {token,version:verified.version,sha256:verified.sha256,url:'s17-market://'+token+'/index.html'}
})
route('os:market:view-close',args=>args.length===1&&typeof args[0]==='string'&&ticket.test(args[0]),([token])=>{
  if(marketFrame?.token===token){
    marketFrame=null
    releaseView()
  }
})
route('os:market:frame-call',args=>args.length===3&&typeof args[0]==='string'&&ticket.test(args[0])&&
  typeof args[1]==='string'&&Object.hasOwn(marketMethods,args[1])&&Array.isArray(args[2])&&args[2].length<=2,
  async([token,method,args],live)=>{
    const lease=marketFrame
    if(!lease||lease.token!==token||!live())throw Error('market view closed')
    if(method==='check'){
      if(args.length)throw Error('invalid market view request')
      return true
    }
    const selected=routes.get(marketMethods[method])
    if(!selected.accepted(args))throw Error('invalid market view request')
    const result=await selected.perform(args,()=>live()&&marketFrame===lease)
    if(marketFrame!==lease&&method!=='apply')throw Error('market view closed')
    return result
  })
route('os:plugin:view-open',args=>args.length===2&&typeof args[0]==='string'&&args[0].length>0&&args[0].length<=120&&
  typeof args[1]==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/.test(args[1]),
  ([packageId,contributionId],live)=>pluginRuntime.openViewLease(packageId,contributionId,live))
route('os:plugin:view-close',args=>args.length===1&&typeof args[0]==='string'&&ticket.test(args[0]),
  ([token])=>pluginRuntime.closeViewLease(token))
route('os:plugin:frame-call',args=>args.length===3&&typeof args[0]==='string'&&ticket.test(args[0])&&
  typeof args[1]==='string'&&['check','callSelf','listProviders','callProvider','viewContext'].includes(args[1]),
  ([token,action,payload],live)=>pluginRuntime.handleFrameCall(token,action,payload,live))
route('os:plugin:webview-viewport',args=>args.length===2&&typeof args[0]==='string'&&ticket.test(args[0])&&
  Boolean(args[1])&&typeof args[1]==='object'&&!Array.isArray(args[1]),
  ([token,viewport])=>{
    const meta=pluginRuntime.getViewLeaseMeta(token)
    if(!meta){
      webviewSurfaces.releaseLease(token)
      return false
    }
    return webviewSurfaces.updateLeaseViewport(meta,viewport)
  })
pluginRoute('os:market:status',noArgs,(_,__,market)=>market.status(true))
pluginRoute('os:market:catalog',noArgs,(_,live,market)=>market.catalog(live))
pluginRoute('os:market:directory-page',args=>args.length===1&&directoryPageRequest(args[0]),
  ([request],live,market)=>market.directoryPage(request,live))
pluginRoute('os:market:prepare',args=>args.length===2&&['install','downgrade','enable','disable','rollback','uninstall'].includes(args[0])&&
  (args[1]===null||typeof args[1]==='string'&&args[1].length<=180),([action,id],_,market)=>market.prepare(action,id))
const marketKind=value=>value===undefined||value==='plugin'||value==='skin'
pluginRoute('os:market:community-inspect',args=>(args.length===1||args.length===2&&marketKind(args[1]))&&
  typeof args[0]==='string'&&args[0].length>0&&args[0].length<=512,
  ([url,kind],live,market)=>market.inspectCommunity(url,live,kind))
pluginRoute('os:market:community-listing',args=>(args.length===1||args.length===2&&marketKind(args[1]))&&
  typeof args[0]==='string'&&args[0].length>0&&args[0].length<=120,
  ([id,kind],live,market)=>market.inspectCommunityListing(id,live,kind))
pluginRoute('os:market:community-prepare',args=>args.length===2&&['enable','disable','uninstall','rollback'].includes(args[0])&&
  typeof args[1]==='string'&&args[1].length>0&&args[1].length<=160,([action,id],_,market)=>market.prepareCommunity(action,id))
pluginRoute('os:market:apply',args=>args.length===1&&typeof args[0]==='string'&&ticket.test(args[0]),
  ([id],live,market)=>commitMarketPlan(market,id,live))
pluginRoute('os:market:search',args=>args.length===1&&typeof args[0]==='string'&&args[0].length<=120,
  ([query],live,market)=>market.search(query,marketSearch,live))
pluginRoute('os:plugin:search',args=>args.length===3&&typeof args[0]==='string'&&args[0].length<=160&&
  typeof args[1]==='string'&&args[1].length<=80&&typeof args[2]==='string'&&args[2].length<=120,
  ([packageId,id,query],live,market)=>market.searchAuthorService(packageId,id,query,async(records,input)=>{
    try{return await authorSearch.search(records,input)}
    finally{authorSearch.close('plugin service complete')}
  },live))
route('os:market:cancel',noArgs,releaseView)
const IDENTITY_SLOT_METHODS=Object.freeze([
  'account.getSession',
  'account.refresh',
  'account.beginWebLogin',
  'account.pollWebLogin',
  'account.logout',
])
route('os:shell:open-external',args=>args.length===1&&typeof args[0]==='string'&&args[0].length>0&&args[0].length<=1024,
  async([rawUrl])=>{
    let validHref=communityUrl(rawUrl)?.href
    if(!validHref&&!app.isPackaged){
      try{
        const parsed=new URL(rawUrl)
        if(parsed.protocol==='http:'&&(parsed.hostname==='localhost'||parsed.hostname==='127.0.0.1')&&!parsed.username&&!parsed.password){
          validHref=parsed.href
        }
      }catch{}
    }
    if(!validHref)throw Error('仅允许在系统浏览器中打开受信任的 HTTPS 外部网页')
    await shell.openExternal(validHref)
    return true
  })
route('os:identity:call',args=>(args.length===1||args.length===2)&&typeof args[0]==='string'&&IDENTITY_SLOT_METHODS.includes(args[0]),
  async([method,params],live)=>{
    const marketSvc=await openMarketplace().catch(()=>null)
    if(!marketSvc)return {ok:true,providerAvailable:false,defaultLoginUrl:'https://17os.hnwen17.top/login'}
    const providers=await marketSvc.listRuntimeProviders('service:service',live).catch(()=>[])
    const hit=(Array.isArray(providers)?providers:[]).find(p=>Array.isArray(p?.methods)&&p.methods.includes(method))
    if(!hit)return {ok:true,providerAvailable:false,defaultLoginUrl:'https://17os.hnwen17.top/login'}
    const res=await pluginRuntime.callPackageWorker(hit.packageId,method,params??{},{
      caller:{packageId:'shiqi.host.identity',kind:'peer',capability:'service:service'},
      live,
    })
    return {...(res&&typeof res==='object'?res:{}),providerAvailable:true,packageId:hit.packageId}
  })
route('os:clipboard:write',args=>args.length===1&&typeof args[0]==='string'&&args[0].length<=2048,([text])=>{
  clipboard.writeText(text)
  return true
})

function releaseView(){
  marketViewRevision++
  market?.cancel()
  marketSearch.close()
  authorSearch.close('plugin service released')
}

if(!app.isPackaged&&!app.requestSingleInstanceLock())app.exit(0)
else void app.whenReady().then(openWindow).catch(error=>{
  process.stderr.write(String(error)+'\n')
  app.exit(1)
})

async function openWindow(){
  const web=session.defaultSession
  if(typeof web.getUserAgent==='function'&&typeof web.setUserAgent==='function'){
    web.setUserAgent(web.getUserAgent().replaceAll('十七°OS','17OS').replace(/[^\x20-\x7e]/g,''))
  }
  web.setPermissionCheckHandler(()=>false)
  web.setPermissionRequestHandler((_contents,_permission,complete)=>complete(false))
  web.on('will-download',event=>event.preventDefault())
  web.protocol.handle('s17-market',serveMarketAsset)
  web.protocol.handle('s17-plugin',request=>pluginRuntime.serveAsset(request))
  web.webRequest.onBeforeRequest((details,callback)=>{
    const scheme=new URL(details.url).protocol
    const shellFile=scheme==='file:'&&details.resourceType!=='subFrame'&&!details.frame?.parent
    const inlineImage=scheme==='data:'&&details.resourceType==='image'
    callback({cancel:!shellFile&&!inlineImage&&!marketAsset(details.url)&&!pluginRuntime.isAssetUrl(details.url)})
  })
  const winIconPath=fileURLToPath(new URL('./assets/desktop-mark.ico',import.meta.url))
  const linuxIconPath=fileURLToPath(new URL('./assets/desktop-mark-256.png',import.meta.url))
  const chromeOptions=process.platform==='darwin'
    ?{titleBarStyle:'hidden',trafficLightPosition:{x:12,y:9}}
    :process.platform==='linux'
    ?{icon:linuxIconPath,titleBarStyle:'hidden',
      titleBarOverlay:{color:'#f3f2ed',symbolColor:'#172624',height:34}}
    :{icon:winIconPath,titleBarStyle:'hidden',
      titleBarOverlay:{color:'#f3f2ed',symbolColor:'#172624',height:34}}
  const frame=new BrowserWindow({
    title:'十七°OS',width:1220,height:790,minWidth:680,minHeight:520,
    show:false,backgroundColor:'#f3f2ed',...chromeOptions,
    webPreferences:{preload:fileURLToPath(new URL('./preload.cjs',import.meta.url)),sandbox:true,contextIsolation:true,
      nodeIntegration:false,webviewTag:false,webSecurity:true,spellcheck:false,enableWebSQL:false,v8CacheOptions:'none',
      backgroundThrottling:!args.includes('--hidden')},
  })
  window=frame
  if(process.platform==='win32'){
    try{frame.setIcon?.(winIconPath)}catch{}
    try{
      const launcherExe=installProgramRoot?join(installProgramRoot,'17OS.exe'):null
      frame.setAppDetails?.({
        appId:'Shiqi.17OS',
        appIconPath:winIconPath,
        appIconIndex:0,
        ...(launcherExe?{relaunchCommand:`"${launcherExe}"`}:{}),
        relaunchDisplayName:'十七°OS',
      })
    }catch{}
  }
  requestWindowClose=guardWindowClose(frame,()=>generation,invokeShellCommand)
  frame.setMenu(null)
  frame.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  frame.webContents.on('will-navigate',event=>event.preventDefault())
  frame.webContents.on('will-attach-webview',event=>event.preventDefault())
  frame.webContents.on('render-process-gone',()=>{
    initialDock?.cancel()
    initialDock=undefined
    generation++;marketFrame=null;releaseView()
    webviewSurfaces.closeAll()
    void pluginRuntime.syncWithMarketplace().catch(()=>{})
    if(!closing&&!frame.isDestroyed())void frame.loadFile(entry)
  })
  frame.on('closed',()=>{
    initialDock?.cancel()
    initialDock=undefined
    generation++;closing=true;window=undefined;marketFrame=null;releaseView()
    webviewSurfaces.closeAll()
    void Promise.allSettled([...outstanding,pluginRuntime.closeAll()]).finally(()=>app.exit(0))
  })
  const reveal=!args.includes('--hidden')
  let finishPaint, paintTimeout
  const firstPaint=reveal?new Promise(resolve=>{finishPaint=resolve}):undefined
  if(firstPaint){
    frame.once('ready-to-show',finishPaint)
    frame.once('closed',finishPaint)
  }
  try{
    const epoch=generation
    const navigation=frame.loadFile(entry)
    if(native)initialDock=prepareInitialDock(store,()=>!closing&&generation===epoch&&!frame.isDestroyed())
    await navigation
    // A loaded document can still be waiting for Chromium's initial frame.
    if(firstPaint&&!frame.isDestroyed()){
      await Promise.race([firstPaint,new Promise(resolve=>{paintTimeout=setTimeout(resolve,800)})])
    }
  }finally{
    clearTimeout(paintTimeout)
    if(finishPaint){
      frame.removeListener('ready-to-show',finishPaint)
      frame.removeListener('closed',finishPaint)
    }
  }
  if(frame.isDestroyed())return
  if(reveal){
    if(warning)void dialog.showMessageBox(frame,{type:'warning',message:warning})
    if(args.includes('--show-inactive'))frame.showInactive()
    else frame.show()
  }
  setTimeout(()=>{try{globalThis.gc?.()}catch{}},3500).unref()
  if(args.includes('--probe')){
    const proof=await frame.webContents.executeJavaScript(`JSON.stringify({
      slots:document.querySelectorAll('[data-slot]').length,settings:!!document.querySelector('#settings'),
      empty:document.querySelector('[data-slot=main]').childElementCount===0,noNode:typeof require==='undefined'
    })`)
    process.stdout.write(proof+'\n')
    frame.close()
  }
}
