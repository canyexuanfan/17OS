// Runs inside the isolated s17-plugin://<leaseToken>/ sandbox frame.
// All capabilities flow exclusively through the Shell-provided MessagePort.
const pending=new Map()
const appearanceListeners=new Set()
const homeSidebarToggleListeners=new Set()
let port=null
let nextId=0
let appearanceState={scheme:'light',highContrast:false,css:{}}
let cleanupView=null

function request(action,payload=null){
  if(!port)return Promise.reject(Error('plugin bridge disconnected'))
  if(pending.size>=32)return Promise.reject(Error('plugin request limit reached'))
  const id=++nextId
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject})
    port.postMessage({id,action,payload})
  })
}

function applyAppearance(state){
  if(!state||typeof state!=='object')return
  appearanceState=state
  for(const [key,value] of Object.entries(state.css||{})){
    if(value)document.documentElement.style.setProperty(key,value)
    else document.documentElement.style.removeProperty(key)
  }
  document.documentElement.dataset.shellScheme=state.scheme||'light'
  document.documentElement.dataset.shellContrast=String(Boolean(state.highContrast))
  for(const fn of [...appearanceListeners]){
    try{fn({scheme:appearanceState.scheme,highContrast:Boolean(appearanceState.highContrast)})}catch{}
  }
}

function renderStatus(root,text,isAlert=false){
  const wrap=document.createElement('div')
  wrap.className='content'
  const p=document.createElement('p')
  p.setAttribute('role',isAlert?'alert':'status')
  p.textContent=text
  wrap.append(p)
  root.replaceChildren(wrap)
}

function acceptHandshake(event){
  if(event.source!==parent||event.data?.kind!=='plugin-start'||event.ports.length!==1)return
  window.removeEventListener('message',acceptHandshake)
  port=event.ports[0]
  applyAppearance(event.data.appearance)

  port.onmessage=({data})=>{
    if(!data)return
    if(data.kind==='plugin-appearance'){
      applyAppearance(data.appearance)
      return
    }
    if(data.kind==='plugin-toggle-home-sidebar'){
      for(const fn of [...homeSidebarToggleListeners]){
        try{fn()}catch{}
      }
      return
    }
    if(data.kind==='plugin-dispose'){
      try{cleanupView?.()}catch{}
      cleanupView=null
      homeSidebarToggleListeners.clear()
      for(const [,item] of pending)item.reject(Error('plugin view disposed'))
      pending.clear()
      return
    }
    const item=pending.get(data.id)
    if(!item)return
    pending.delete(data.id)
    if(data.appearance)applyAppearance(data.appearance)
    if(data.ok)item.resolve(data.value)
    else item.reject(Error(data.error||'plugin call failed'))
  }

  void mountGuest(event.data).catch(err=>{
    const root=document.querySelector('#plugin-root')
    if(root){
      renderStatus(root,event.data.errorCopy||String(err?.message||err||''),true)
    }
  })
}

window.addEventListener('message',acceptHandshake)

async function mountGuest({
  packageId,
  version,
  contributionId,
  entryPath,
  canManageLayout=false,
  hostHandlesHomeSidebar=false,
  loadingCopy,
  errorCopy,
}){
  const root=document.querySelector('#plugin-root')
  if(!root)return
  if(loadingCopy)renderStatus(root,loadingCopy,false)

  const mod=await import(entryPath)
  const mountFn=typeof mod.mountPluginView==='function'
    ?mod.mountPluginView
    :(typeof mod.default==='function'?mod.default:null)
  if(!mountFn)throw Error(errorCopy||'missing mountPluginView export')

  root.replaceChildren()

  const host=Object.freeze({
    packageId,
    version,
    contributionId,
    canManageLayout:Boolean(canManageLayout),
    hostHandlesHomeSidebar:Boolean(hostHandlesHomeSidebar),
    callSelf:(method,params=null)=>request('callSelf',{method,params}),
    listProviders:capability=>request('listProviders',{capability}),
    callProvider:({packageId:targetPkg,capability,method,params=null})=>
      request('callProvider',{packageId:targetPkg,capability,method,params}),
    copyText:text=>request('copyText',{text}),
    notify:text=>request('notice',{text}),
    toggleRail:()=>request('toggleRail',null),
    setStageExpanded:expanded=>request('setStageExpanded',{expanded:Boolean(expanded)}),
    getHomeDockLayout:()=>request('getHomeDockLayout',null),
    applyHomeDockLayout:preset=>request('applyHomeDockLayout',preset),
    reportHomeSidebarState:state=>{
      try{
        port?.postMessage({
          kind:'plugin-home-sidebar',
          available:Boolean(state?.available),
          open:Boolean(state?.available&&state?.open),
        })
      }catch{}
    },
    onToggleHomeSidebar:listener=>{
      if(typeof listener!=='function')return ()=>{}
      homeSidebarToggleListeners.add(listener)
      return ()=>homeSidebarToggleListeners.delete(listener)
    },
    setBusy:busy=>{
      try{port?.postMessage({kind:'plugin-state',busy:Boolean(busy)})}catch{}
    },
    getAppearance:()=>({
      scheme:appearanceState.scheme||'light',
      highContrast:Boolean(appearanceState.highContrast),
    }),
    onAppearanceChange:listener=>{
      if(typeof listener!=='function')return ()=>{}
      appearanceListeners.add(listener)
      return ()=>appearanceListeners.delete(listener)
    },
  })

  const result=await mountFn(root,host)
  if(typeof result==='function'){
    cleanupView=result
  }else if(result&&typeof result.dispose==='function'){
    cleanupView=()=>result.dispose()
  }
}
