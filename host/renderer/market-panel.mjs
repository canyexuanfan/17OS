import {registerCloseFrame} from './close-lifecycle.mjs'
import {bindFrameTips} from './frame-tooltip.mjs'
import {readPluginPrefs,writePluginPrefs} from './plugin-prefs.mjs'
import {SHELL_SKIN_CSS_PROPS,SHELL_SKIN_DATA_ATTRS} from '../../plugins/sdk/skin-contract.mjs'

const MARKET_PREFS_PACKAGE_ID='shiqi.marketplace'
const hostOperations=new Set(['appearance-refresh','appearance-select','appearance-mode','open-plugin','notice','leave','prefs-get','prefs-set'])
const activeTaskMethods=new Set(['prepare','inspectCommunity','inspectCommunityListing','prepareCommunity','apply'])
const targetRecord=value=>value&&typeof value==='object'&&['official','community'].includes(value.scope)&&
  typeof value.packageId==='string'&&value.packageId.length<=160&&
  (value.scope==='official'||typeof value.publisher==='string'&&value.publisher.length<=160&&
  typeof value.signingKey==='string'&&value.signingKey.length<=160)

export function sanitizeSnapshot(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const validTab=v=>['official','community','mine'].includes(v)
  const detail=raw.selectedDetail&&typeof raw.selectedDetail==='object'&&
    ['official','community','builtin'].includes(raw.selectedDetail.scope)&&
    typeof raw.selectedDetail.packageId==='string'&&raw.selectedDetail.packageId.length<=160
    ?{scope:raw.selectedDetail.scope,packageId:raw.selectedDetail.packageId}
    :null
  return {
    marketKind:raw.marketKind==='skin'?'skin':'plugin',
    pluginTab:validTab(raw.pluginTab)?raw.pluginTab:'official',
    skinTab:validTab(raw.skinTab)?raw.skinTab:'official',
    tab:validTab(raw.tab)?raw.tab:'official',
    licenseFilter:['all','open-source','proprietary','official','community'].includes(raw.licenseFilter)?raw.licenseFilter:'all',
    categoryFilter:typeof raw.categoryFilter==='string'&&/^[a-z0-9-]{1,32}$/.test(raw.categoryFilter)?raw.categoryFilter:'all',
    query:typeof raw.query==='string'?raw.query.slice(0,120):'',
    urlDrawerOpen:Boolean(raw.urlDrawerOpen),
    pendingUrl:typeof raw.pendingUrl==='string'?raw.pendingUrl.slice(0,512):'',
    selectedDetail:detail,
    historyOpen:Boolean(raw.historyOpen),
    scrollTop:Number.isFinite(raw.scrollTop)&&raw.scrollTop>=0?Math.min(1_000_000,Math.round(raw.scrollTop)):0,
  }
}

export function createMarketFrame({ui,bridge,initialRoute,initialState,appearance,openInstalledPlugin,record,leave,onStateChange}){
  const frame=document.createElement('iframe')
  frame.className='market-frame'
  frame.title='插件市场'
  frame.setAttribute('sandbox','allow-scripts')
  frame.src=ui.url
  const channel=new MessageChannel()
  const closeFrame=registerCloseFrame(channel.port1)
  const tips=bindFrameTips(frame)
  let open=true,pending=0,taskPending=0,guestBusy=false,lastSnapshot=sanitizeSnapshot(initialState)
  const unsubProgress=bridge.onDownloadProgress?.(progress=>{
    if(open&&progress&&(progress.scope==='market-install'||progress.scope==='market-bootstrap')){
      try{channel.port1.postMessage({kind:'market-download-progress',progress})}catch{}
    }
  })??null
  const live=()=>open
  const isBusy=()=>open&&(guestBusy||taskPending>0)
  function emitState(){
    try{onStateChange?.({snapshot:lastSnapshot,busy:isBusy()})}catch{}
  }
  function snapshot(){
    const root=document.documentElement
    const css=Object.fromEntries([...SHELL_SKIN_CSS_PROPS,'--shell-font-size'].map(key=>[key,root.style.getPropertyValue(key)]))
    const attributes=Object.fromEntries(SHELL_SKIN_DATA_ATTRS.map(key=>[key,root.dataset[key]??'']))
    return {packageId:appearance.activeSkinPackageId(),ref:appearance.activeSkinRef(),mode:appearance.getColorMode(),
      highContrast:appearance.isHighContrast(),reduceMotion:root.dataset.shellReduceMotion==='true',
      skins:appearance.verifiedSkinsSnapshot(),css,attributes,scheme:root.dataset.shellScheme??'light'}
  }
  async function hostOperation(method,args){
    await bridge.callMarketView(ui.token,'check',[])
    if(!open)throw Error('market view closed')
    if(method==='appearance-refresh'&&args.length===0)return appearance.syncVerifiedAppearance()
    if(method==='appearance-select'&&args.length===1&&typeof args[0]==='string'&&args[0].length<=121)
      return appearance.selectActiveSkin(args[0],live)
    if(method==='appearance-mode'&&args.length===1&&['自动','浅色','深色'].includes(args[0]))return appearance.setColorMode(args[0])
    if(method==='open-plugin'&&args.length===1&&targetRecord(args[0]))return openInstalledPlugin(args[0],live)
    if(method==='notice'&&args.length===1&&typeof args[0]==='string'&&args[0].length<=512)return record(args[0])
    if(method==='leave'&&args.length===0)return leave()
    if(method==='prefs-get'&&args.length===0)return readPluginPrefs(MARKET_PREFS_PACKAGE_ID)
    if(method==='prefs-set'&&args.length===1&&args[0]&&typeof args[0]==='object'&&!Array.isArray(args[0]))
      return writePluginPrefs(MARKET_PREFS_PACKAGE_ID,args[0])
    throw Error('invalid market view request')
  }
  frame.addEventListener('load',()=>{
    if(!open)return
    closeFrame.start()
    frame.contentWindow.postMessage({kind:'market-start',version:ui.version,initialRoute,initialState:lastSnapshot,appearance:snapshot()},'*',[channel.port2])
  },{once:true})
  channel.port1.onmessage=async({data})=>{
    if(!open||!data)return
    if(data.kind==='plugin-close-result')return closeFrame.receive(data)
    if(data.kind==='frame-tooltip')return tips.receive(data)
    if(data.kind==='market-state'){
      const cleaned=sanitizeSnapshot(data.snapshot)
      if(cleaned)lastSnapshot=cleaned
      guestBusy=Boolean(data.busy)
      emitState()
      return
    }
    if(!Number.isSafeInteger(data.id)||data.id<1||typeof data.method!=='string'||
      !Array.isArray(data.args)||data.args.length>2)return
    const {id,method,args}=data
    if(pending>=16){
      channel.port1.postMessage({id,ok:false,error:'market request limit reached'})
      return
    }
    const isTask=activeTaskMethods.has(method)
    pending++
    if(isTask){taskPending++;emitState()}
    try{
      const host=hostOperations.has(method)
      const value=host?await hostOperation(method,args):await bridge.callMarketView(ui.token,method,args)
      if(open)channel.port1.postMessage({id,ok:true,value,appearance:host&&method.startsWith('appearance-')?snapshot():undefined})
    }catch(error){
      if(open)channel.port1.postMessage({id,ok:false,error:String(error?.message??error)})
    }finally{
      pending--
      if(isTask){taskPending--;emitState()}
    }
  }
  return {
    frame,
    isBusy,
    getSnapshot:()=>lastSnapshot,
    syncAppearance(){
      if(open)channel.port1.postMessage({kind:'market-appearance',appearance:snapshot()})
    },
    navigateRoute(route){
      if(open)channel.port1.postMessage({kind:'market-navigate',route,appearance:snapshot()})
    },
    dispose(){
      closeFrame.dispose()
      open=false
      guestBusy=false
      unsubProgress?.()
      channel.port1.close()
      channel.port2.close()
      tips.dispose()
      frame.remove()
      void bridge.closeMarketView(ui.token).catch(()=>{})
    },
  }
}
