import {createGuestClose} from './close-lifecycle.mjs'
let closeBridge
import {relayEdgeTips} from './guest-tooltip.mjs'
// Runs inside the opaque market frame. The initial MessagePort comes only from the shell.
const pending=new Map()
const progressListeners=new Set()
let port,nextId=0,appearanceState={skins:[]},activeController=null

function request(method,...args){
  if(pending.size>=16)return Promise.reject(Error('market request limit reached'))
  const id=++nextId
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject})
    port.postMessage({id,method,args})
  })
}

function updateAppearance(state){
  if(!state)return
  appearanceState=state
  const root=document.documentElement
  for(const [key,value] of Object.entries(state.css||{})){
    if(value)root.style.setProperty(key,value)
    else root.style.removeProperty(key)
  }
  for(const [attr,value] of Object.entries(state.attributes||{})){
    if(value)root.dataset[attr]=value
    else delete root.dataset[attr]
  }
  root.dataset.shellScheme=state.scheme
  root.dataset.shellContrast=String(state.highContrast)
  root.dataset.shellReduceMotion=String(Boolean(state.reduceMotion))
}

const appearance=Object.freeze({
  activeSkinPackageId:()=>appearanceState.packageId,
  activeSkinRef:()=>appearanceState.ref,
  getColorMode:()=>appearanceState.mode,
  isHighContrast:()=>appearanceState.highContrast,
  verifiedSkinsSnapshot:()=>appearanceState.skins,
  syncVerifiedAppearance:()=>request('appearance-refresh'),
  selectActiveSkin:target=>request('appearance-select',target),
  setColorMode:mode=>request('appearance-mode',mode),
})

function el(tag,text,css){
  const node=document.createElement(tag)
  if(text!==undefined)node.textContent=text
  if(css)node.className=css
  return node
}
function button(label,run,title=label,disabled=false){
  const node=el('button',label)
  node.type='button'
  node.title=title
  node.disabled=disabled
  if(run)node.addEventListener('click',run)
  return node
}
function message(text,alert=false){
  const node=el('p',text)
  node.setAttribute('role',alert?'alert':'status')
  return node
}

function accept(event){
  if(event.source!==parent||event.data?.kind!=='market-start'||event.ports.length!==1)return
  window.removeEventListener('message',accept)
  port=event.ports[0]
  closeBridge=createGuestClose(port)
  relayEdgeTips(port)
  updateAppearance(event.data.appearance)
  port.onmessage=({data})=>{
    if(data?.kind==='plugin-close')return closeBridge.receive(data)
    if(data?.kind==='market-appearance'){
      updateAppearance(data.appearance)
      return
    }
    if(data?.kind==='market-download-progress'){
      for(const fn of [...progressListeners]){
        try{fn(data.progress)}catch{}
      }
      return
    }
    if(data?.kind==='market-navigate'){
      if(data.appearance)updateAppearance(data.appearance)
      activeController?.navigateRoute?.(data.route||{})
      return
    }
    const response=pending.get(data?.id)
    if(!response)return
    pending.delete(data.id)
    updateAppearance(data.appearance)
    if(data.ok)response.resolve(data.value)
    else response.reject(Error(data.error))
  }
  void mount(event.data).catch(()=>{
    const root=document.querySelector('#market-root')
    const wrap=el('div',undefined,'content')
    wrap.append(message('暂时无法加载独立插件市场。',true))
    root.replaceChildren(wrap)
  })
}
window.addEventListener('message',accept)

async function mount({version,initialRoute,initialState}){
  const {createMarketController}=await import('/market-view.mjs')
  const area=document.querySelector('#market-root')
  const show=(_title,content)=>area.replaceChildren(content)
  const methods=['marketStatus','catalog','directoryPage','prepare','inspectCommunity','inspectCommunityListing',
    'prepareCommunity','apply','search','verifiedSkins','cancel','copyText']
  const bridge=Object.freeze({
    ...Object.fromEntries(methods.map(method=>[method,(...args)=>request(method,...args)])),
    getPrefs:()=>request('prefs-get').catch(()=>({})),
    setPrefs:patch=>request('prefs-set',patch),
    onBeforeClose:closeBridge.onBeforeClose,
    onDownloadProgress:listener=>{
      if(typeof listener!=='function')return ()=>{}
      progressListeners.add(listener)
      return ()=>progressListeners.delete(listener)
    },
  })
  const platform={record:text=>void request('notice',text).catch(()=>{})}
  const controller=createMarketController({
    bridge,
    area,
    show,
    platform,
    el,
    button,
    message,
    isActiveView:()=>true,
    styleUrl:'/market.css',
    marketVersion:version,
    appearance,
    openInstalledPlugin:target=>request('open-plugin',target),
    initialState:initialRoute?null:(initialState||null),
    onStateChange:payload=>{
      try{port?.postMessage({kind:'market-state',snapshot:payload?.snapshot,busy:Boolean(payload?.busy)})}catch{}
    },
  })
  activeController=controller
  if(initialRoute)controller.navigateRoute?.(initialRoute)
  window.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||event.defaultPrevented)return
    const modal=area.querySelector('.market-modal-backdrop')
    event.preventDefault()
    if(modal){
      void bridge.cancel().catch(()=>{})
      modal.remove()
    }else void request('leave').catch(()=>{})
  })
  await controller.open()
}
