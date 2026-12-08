// Runs inside the opaque market frame. The initial MessagePort comes only from the shell.
const pending=new Map()
let port,nextId=0,appearanceState={skins:[]}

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
  for(const [key,value] of Object.entries(state.css)){
    if(value)document.documentElement.style.setProperty(key,value)
    else document.documentElement.style.removeProperty(key)
  }
  document.documentElement.dataset.shellScheme=state.scheme
  document.documentElement.dataset.shellContrast=String(state.highContrast)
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
  updateAppearance(event.data.appearance)
  port.onmessage=({data})=>{
    const response=pending.get(data?.id)
    if(!response)return
    pending.delete(data.id)
    updateAppearance(data.appearance)
    if(data.ok)response.resolve(data.value)
    else response.reject(Error(data.error))
  }
  void mount(event.data).catch(()=>{
    document.querySelector('#market-root').replaceChildren(message('暂时无法加载独立插件市场。',true))
  })
}
window.addEventListener('message',accept)

async function mount({version,initialRoute}){
  const element=document.querySelector('#market-assets')
  const assets=JSON.parse(element.textContent)
  element.remove()
  const decode=value=>new TextDecoder().decode(Uint8Array.from(atob(value),byte=>byte.charCodeAt(0)))
  const sheet=el('style')
  sheet.nonce=assets.nonce
  sheet.textContent=decode(assets.shell)+
    '\nhtml,body{height:100%;margin:0;overflow:hidden}#market-root{display:block;height:100%;overflow:auto}body{background:var(--paper)}'
  document.head.append(sheet)
  const moduleUrl=URL.createObjectURL(new Blob([decode(assets.entry)],{type:'text/javascript'}))
  const styleUrl=URL.createObjectURL(new Blob([decode(assets.style)],{type:'text/css'}))
  const {createMarketController}=await import(moduleUrl).finally(()=>URL.revokeObjectURL(moduleUrl))
  const area=document.querySelector('#market-root')
  const show=(_title,content)=>area.replaceChildren(content)
  const methods=['marketStatus','catalog','prepare','inspectCommunity','inspectCommunityListing',
    'prepareCommunity','apply','search','verifiedSkins','cancel','copyText']
  const bridge=Object.freeze(Object.fromEntries(methods.map(method=>[method,(...args)=>request(method,...args)])))
  const platform={record:text=>void request('notice',text).catch(()=>{})}
  const controller=createMarketController({bridge,area,show,platform,el,button,message,isActiveView:()=>true,
    styleUrl,marketVersion:version,appearance,
    openInstalledPlugin:target=>request('open-plugin',target)})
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
