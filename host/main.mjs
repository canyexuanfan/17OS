import {app,BrowserWindow,clipboard,ipcMain,protocol,session} from 'electron'
import {randomUUID} from 'node:crypto'
import {mkdir,open,readFile,realpath,rename,unlink,writeFile} from 'node:fs/promises'
import {dirname,isAbsolute,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {ControlStore} from './control-store.mjs'
import {NativeControlStore} from './native-control-store.mjs'
import {CommunityArchives} from './community-archives.mjs'
import {Marketplace} from './marketplace.mjs'
import {MarketSearch} from './market-search.mjs'
import {admitHostUpdatePolicy,checkHostRelease} from './host-updates.mjs'
import {platformInfo} from './platform-info.mjs'
import {pluginInterface} from './plugin-interface.mjs'
import {admitCommunityCatalog,admitCommunitySkinCatalog} from '../plugins/marketplace/community-feed.mjs'
protocol.registerSchemesAsPrivileged([{scheme:'s17-market',privileges:{standard:true,secure:true}}])

const root=fileURLToPath(new URL('../',import.meta.url))
const entry=fileURLToPath(new URL('./renderer/index.html',import.meta.url))
const source=JSON.parse(await readFile(new URL('../plugins/marketplace/source.json',import.meta.url),'utf8'))
const skinSource=JSON.parse(await readFile(new URL('../plugins/marketplace/skin-source.json',import.meta.url),'utf8').catch(()=>'null'))
const version=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version
const args=process.argv.slice(app.isPackaged?1:2)
const profile=args.find(arg=>arg.startsWith('--profile='))?.slice(10)??'desktop'
if(!/^[a-z0-9][a-z0-9-]{0,47}$/.test(profile))throw Error('invalid desktop profile')
const native=app.isPackaged&&process.platform==='win32'
const userRoot=native?process.env.LOCALAPPDATA:app.getPath('appData')
if(!userRoot||!isAbsolute(userRoot))throw Error('invalid user data directory')
const managed=app.isPackaged?join(userRoot,'17OS','desktop'):join(root,'.workspace','runtime')
const local=join(managed,profile)
await mkdir(local,{recursive:true})
if((await realpath(local)).toLowerCase()!==local.toLowerCase())throw Error('profile directory redirected')
app.setPath('userData',local)
app.setPath('sessionData',join(local,'session'))
app.setName('十七°OS')
app.enableSandbox()
app.disableHardwareAcceleration()
// The renderer only loads local resources. Downloads run in the main process.
app.commandLine.appendSwitch('disable-http-cache')

let window
let generation=0
let closing=false
let updatePolicy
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
const market=new Marketplace({store,source,skinSource,communityCatalog:readCommunityCatalog,
  communitySkinCatalog:readCommunitySkinCatalog,catalogCache,skinCatalogCache,
  archives:new CommunityArchives(join(local,'community-archives')),
  marketArchives:new CommunityArchives(join(local,'market-archives'))})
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
const noArgs=args=>args.length===0
const frontendBinding=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===3&&
  typeof value.digest==='string'&&/^sha256:[a-f0-9]{64}$/.exec(value.digest)?.[0]===value.digest&&
  typeof value.activation==='string'&&ticket.test(value.activation)&&
  typeof value.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/.exec(value.id)?.[0]===value.id
function hostUpdatePolicy(){
  if(process.platform!=='win32'||process.arch!=='x64')return {source:null,invalid:false}
  return updatePolicy??=readBounded(new URL('./windows-release-source.json',import.meta.url),16*1024)
    .then(bytes=>admitHostUpdatePolicy(bytes,Object.values(source.catalogKeys)),()=>({source:null,invalid:true}))
}
const hexColor=value=>typeof value==='string'&&value.length===7&&/^#[0-9a-f]{6}$/i.test(value)
const defaultTitleBar='#f3f2ed/#172624'
let titleBarPairs=new Set([defaultTitleBar])
let appearanceRequest=0
route('os:skin:verified',noArgs,async(_,live)=>{
  const request=++appearanceRequest
  const result=await market.verifiedSkins(live)
  if(request===appearanceRequest&&live()){
    titleBarPairs=new Set([defaultTitleBar])
    if(result.settled)for(const skin of result.skins){
      for(const palette of [skin.light,skin.dark])titleBarPairs.add(palette.soft+'/'+palette.ink)
    }
  }
  return result
})
route('os:window:titlebar',args=>args.length===2&&hexColor(args[0])&&hexColor(args[1]),([color,symbolColor])=>{
  const pair=color.toLowerCase()+'/'+symbolColor.toLowerCase()
  if(!titleBarPairs.has(pair))throw Error('title bar skin is not verified')
  if(process.platform==='win32'&&window&&!window.isDestroyed()){
    window.setTitleBarOverlay({color:color.toLowerCase(),symbolColor:symbolColor.toLowerCase(),height:34})
  }
  return true
})
route('os:dock:contributions',noArgs,(_,live)=>market.dockContributions(live))
route('os:plugin:contract',noArgs,()=>pluginInterface)
route('os:plugin:frontend-action',args=>args.length===1&&frontendBinding(args[0]),
  ([binding],live)=>market.runAuthorAction(binding,live))
route('os:plugin:settings-read',args=>args.length===1&&frontendBinding(args[0]),
  ([binding],live)=>market.readAuthorSettings(binding,live))
route('os:plugin:settings-save',args=>args.length===3&&frontendBinding(args[0])&&
  Number.isSafeInteger(args[1])&&args[1]>=0,([binding,revision,values],live)=>
  market.saveAuthorSettings(binding,revision,values,live))
route('os:platform:info',args=>args.length===1&&['storage','diagnostics'].includes(args[0]),
  ([page])=>platformInfo(page,local,app))
route('os:about',noArgs,async()=>{
  const [state,policy]=await Promise.all([market.status().catch(()=>undefined),hostUpdatePolicy()])
  return {version,contract:pluginInterface.contract,platform:process.platform,arch:process.arch,packaged:app.isPackaged,
    nativeControl:native&&!!state,marketVersion:state?.installed?.version??null,
    marketUiAvailable:state?.marketUiAvailable??false,enabled:state?.enabled??false,hostUpdateConfigured:!!policy.source}
})
route('os:host:check-update',noArgs,async()=>{
  const policy=await hostUpdatePolicy()
  return policy.invalid?{status:'invalid-configuration'}:checkHostRelease(policy.source,version)
})
const marketMethods=Object.freeze({
  check:null,marketStatus:'os:market:status',catalog:'os:market:catalog',prepare:'os:market:prepare',
  inspectCommunity:'os:market:community-inspect',inspectCommunityListing:'os:market:community-listing',
  prepareCommunity:'os:market:community-prepare',apply:'os:market:apply',search:'os:market:search',
  verifiedSkins:'os:skin:verified',cancel:'os:market:cancel',copyText:'os:clipboard:write',
})
function marketAsset(requestUrl){
  const url=new URL(requestUrl)
  return marketFrame&&url.protocol==='s17-market:'&&url.hostname===marketFrame.token&&
    !url.port&&!url.username&&!url.password&&!url.search?url.pathname:undefined
}

async function serveMarketAsset(request){
  const lease=marketFrame
  if(request.method!=='GET'||marketAsset(request.url)!=='/index.html')return new Response(null,{status:404})
  const [guest,css]=await Promise.all(['market-guest.mjs','styles.css'].map(file=>
    readBounded(new URL('./renderer/'+file,import.meta.url),64*1024)))
  if(guest.length>64*1024||css.length>64*1024||marketFrame!==lease)return new Response(null,{status:404})
  const nonce=randomUUID()
  const assets=JSON.stringify({nonce,shell:css.toString('base64'),
    entry:lease.uiFiles.entryBytes.toString('base64'),style:lease.uiFiles.styleBytes.toString('base64')})
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>'+
    '<main id="market-root"></main><script id="market-assets" type="application/json">'+assets+'</script>'+
    '<script type="module" nonce="'+nonce+'">'+guest.toString('utf8')+'</script></body></html>'
  return new Response(html,{headers:{
    'content-type':'text/html; charset=utf-8','cache-control':'no-store',
    'content-security-policy':"sandbox allow-scripts; default-src 'none'; script-src 'nonce-"+nonce+"' blob:; style-src 'nonce-"+nonce+"' blob:; img-src data:; base-uri 'none'; form-action 'none'",
  }})
}

route('os:market:ui',noArgs,async(_,live)=>{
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
route('os:market:status',noArgs,()=>market.status(true))
route('os:market:catalog',noArgs,(_,live)=>market.catalog(live))
route('os:market:prepare',args=>args.length===2&&['install','enable','disable','rollback','uninstall'].includes(args[0])&&
  (args[1]===null||typeof args[1]==='string'&&args[1].length<=180),([action,id])=>market.prepare(action,id))
const marketKind=value=>value===undefined||value==='plugin'||value==='skin'
route('os:market:community-inspect',args=>(args.length===1||args.length===2&&marketKind(args[1]))&&
  typeof args[0]==='string'&&args[0].length>0&&args[0].length<=512,
  ([url,kind],live)=>market.inspectCommunity(url,live,kind))
route('os:market:community-listing',args=>(args.length===1||args.length===2&&marketKind(args[1]))&&
  typeof args[0]==='string'&&args[0].length>0&&args[0].length<=120,
  ([id,kind],live)=>market.inspectCommunityListing(id,live,kind))
route('os:market:community-prepare',args=>args.length===2&&['enable','disable','uninstall','rollback'].includes(args[0])&&
  typeof args[1]==='string'&&args[1].length>0&&args[1].length<=160,([action,id])=>market.prepareCommunity(action,id))
route('os:market:apply',args=>args.length===1&&typeof args[0]==='string'&&ticket.test(args[0]),async([id],live)=>{
  const state=await market.commit(id,live)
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
  if(window&&!window.isDestroyed())window.webContents.send('os:dock:changed')
  return state
})
route('os:market:search',args=>args.length===1&&typeof args[0]==='string'&&args[0].length<=120,
  ([query],live)=>market.search(query,marketSearch,live))
route('os:plugin:search',args=>args.length===3&&typeof args[0]==='string'&&args[0].length<=160&&
  typeof args[1]==='string'&&args[1].length<=80&&typeof args[2]==='string'&&args[2].length<=120,
  ([packageId,id,query],live)=>market.searchAuthorService(packageId,id,query,async(records,input)=>{
    try{return await authorSearch.search(records,input)}
    finally{authorSearch.close('plugin service complete')}
  },live))
route('os:market:cancel',noArgs,releaseView)
route('os:clipboard:write',args=>args.length===1&&typeof args[0]==='string'&&args[0].length<=2048,([text])=>{
  clipboard.writeText(text)
  return true
})

function releaseView(){
  market.cancel()
  marketSearch.close()
  authorSearch.close('plugin service released')
}

if(!app.requestSingleInstanceLock())app.exit(0)
else void app.whenReady().then(openWindow).catch(error=>{
  process.stderr.write(String(error)+'\n')
  app.exit(1)
})

async function openWindow(){
  const web=session.defaultSession
  web.setPermissionCheckHandler(()=>false)
  web.setPermissionRequestHandler((_contents,_permission,complete)=>complete(false))
  web.on('will-download',event=>event.preventDefault())
  web.protocol.handle('s17-market',serveMarketAsset)
  web.webRequest.onBeforeRequest((details,callback)=>{
    const scheme=new URL(details.url).protocol
    const shellFile=scheme==='file:'&&details.resourceType!=='subFrame'&&!details.frame?.parent
    callback({cancel:!shellFile&&!marketAsset(details.url)})
  })
  const frame=new BrowserWindow({
    title:'十七°OS',width:1220,height:790,minWidth:680,minHeight:520,
    icon:join(dirname(entry),'../assets/desktop-mark.ico'),show:false,backgroundColor:'#f3f2ed',titleBarStyle:'hidden',
    titleBarOverlay:{color:'#f3f2ed',symbolColor:'#172624',height:34},
    webPreferences:{preload:fileURLToPath(new URL('./preload.cjs',import.meta.url)),sandbox:true,contextIsolation:true,
      nodeIntegration:false,webviewTag:false,webSecurity:true,backgroundThrottling:!args.includes('--hidden')},
  })
  window=frame
  frame.setMenu(null)
  frame.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  frame.webContents.on('will-navigate',event=>event.preventDefault())
  frame.webContents.on('will-attach-webview',event=>event.preventDefault())
  frame.webContents.on('render-process-gone',()=>{
    generation++;marketFrame=null;releaseView()
    if(!closing&&!frame.isDestroyed())void frame.loadFile(entry)
  })
  frame.on('closed',()=>{
    generation++;closing=true;window=undefined;marketFrame=null;releaseView()
    void Promise.allSettled([...outstanding]).finally(()=>app.exit(0))
  })
  const reveal=!args.includes('--hidden')
  let finishPaint, paintTimeout
  const firstPaint=reveal?new Promise(resolve=>{finishPaint=resolve}):undefined
  if(firstPaint){
    frame.once('ready-to-show',finishPaint)
    frame.once('closed',finishPaint)
  }
  try{
    await frame.loadFile(entry)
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
    if(args.includes('--show-inactive'))frame.showInactive()
    else frame.show()
  }
  if(args.includes('--probe')){
    const proof=await frame.webContents.executeJavaScript(`JSON.stringify({
      slots:document.querySelectorAll('[data-slot]').length,settings:!!document.querySelector('#settings'),
      empty:document.querySelector('[data-slot=main]').childElementCount===0,noNode:typeof require==='undefined'
    })`)
    process.stdout.write(proof+'\n')
    frame.close()
  }
}
