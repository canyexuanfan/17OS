const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('shiqiOS',Object.freeze({
  about:()=>ipcRenderer.invoke('os:about'),
  verifiedSkins:()=>ipcRenderer.invoke('os:skin:verified'),
  syncTitleBar:(color,symbolColor)=>ipcRenderer.invoke('os:window:titlebar',color,symbolColor),
  pluginContract:()=>ipcRenderer.invoke('os:plugin:contract'),
  runPluginAction:binding=>ipcRenderer.invoke('os:plugin:frontend-action',binding),
  readPluginSettings:binding=>ipcRenderer.invoke('os:plugin:settings-read',binding),
  savePluginSettings:(binding,revision,values)=>ipcRenderer.invoke('os:plugin:settings-save',binding,revision,values),
  searchPluginService:(packageId,id,query)=>ipcRenderer.invoke('os:plugin:search',packageId,id,query),
  platformInfo:page=>ipcRenderer.invoke('os:platform:info',page),
  relocateStorage:mode=>ipcRenderer.invoke('os:storage:relocate',mode),
  relaunchApp:()=>ipcRenderer.invoke('os:app:relaunch'),
  dockContributions:()=>ipcRenderer.invoke('os:dock:contributions'),
  onDockChanged:notify=>{
    const listener=()=>notify()
    ipcRenderer.on('os:dock:changed',listener)
    return ()=>ipcRenderer.removeListener('os:dock:changed',listener)
  },
  checkHostUpdate:()=>ipcRenderer.invoke('os:host:check-update'),
  installHostUpdate:()=>ipcRenderer.invoke('os:host:install-update'),
  marketUi:()=>ipcRenderer.invoke('os:market:ui'),
  closeMarketView:token=>ipcRenderer.invoke('os:market:view-close',token),
  callMarketView:(token,method,args)=>ipcRenderer.invoke('os:market:frame-call',token,method,args),
  onMarketViewChanged:notify=>{
    const listener=(_event,available)=>notify(available)
    ipcRenderer.on('os:market:view-changed',listener)
    return ()=>ipcRenderer.removeListener('os:market:view-changed',listener)
  },
  openPluginView:(packageId,contributionId)=>ipcRenderer.invoke('os:plugin:view-open',packageId,contributionId),
  closePluginView:token=>ipcRenderer.invoke('os:plugin:view-close',token),
  callPluginView:(token,action,payload)=>ipcRenderer.invoke('os:plugin:frame-call',token,action,payload),
  reportWebviewViewport:(token,viewport)=>ipcRenderer.invoke('os:plugin:webview-viewport',token,viewport),
  onPluginViewChanged:notify=>{
    const listener=(_event,payload)=>notify(payload)
    ipcRenderer.on('os:plugin:view-changed',listener)
    return ()=>ipcRenderer.removeListener('os:plugin:view-changed',listener)
  },
  onDownloadProgress:notify=>{
    const listener=(_event,payload)=>notify(payload)
    ipcRenderer.on('os:download:progress',listener)
    return ()=>ipcRenderer.removeListener('os:download:progress',listener)
  },
  onShellCommand:handler=>{
    const listener=async(_event,req)=>{
      if(!req||typeof req.id!=='string')return
      try{
        const value=await handler(req.command,req.params??{})
        void ipcRenderer.invoke('os:shell:command-reply',req.id,true,value??null).catch(()=>{})
      }catch(err){
        void ipcRenderer.invoke('os:shell:command-reply',req.id,false,String(err?.message||err||'shell command failed')).catch(()=>{})
      }
    }
    ipcRenderer.on('os:shell:command',listener)
    return ()=>ipcRenderer.removeListener('os:shell:command',listener)
  },
  marketStatus:()=>ipcRenderer.invoke('os:market:status'),
  catalog:()=>ipcRenderer.invoke('os:market:catalog'),
  directoryPage:request=>ipcRenderer.invoke('os:market:directory-page',request),
  prepare:(action,id)=>ipcRenderer.invoke('os:market:prepare',action,id),
  inspectCommunity:(url,kind='plugin')=>ipcRenderer.invoke('os:market:community-inspect',url,kind),
  inspectCommunityListing:(id,kind='plugin')=>ipcRenderer.invoke('os:market:community-listing',id,kind),
  prepareCommunity:(action,id)=>ipcRenderer.invoke('os:market:community-prepare',action,id),
  apply:ticket=>ipcRenderer.invoke('os:market:apply',ticket),
  search:query=>ipcRenderer.invoke('os:market:search',query),
  cancel:()=>ipcRenderer.invoke('os:market:cancel'),
  openExternalUrl:url=>ipcRenderer.invoke('os:shell:open-external',url),
  callIdentitySlot:(method,params=null)=>ipcRenderer.invoke('os:identity:call',method,params),
  copyText:text=>ipcRenderer.invoke('os:clipboard:write',text),
}))
