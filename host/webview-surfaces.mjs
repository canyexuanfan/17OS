import {randomUUID} from 'node:crypto'

export const WEBVIEW_SURFACE_PERMISSION='browser.surface'
export const WEBVIEW_PROVIDER_PACKAGE='shiqi.host.webview'
export const WEBVIEW_PROVIDER_CAPABILITY='service:runner'

export const WEBVIEW_PROVIDER_METHODS=Object.freeze([
  'webview.act',
  'webview.captureScreenshot',
  'webview.clearNetworkBuffer',
  'webview.closeTab',
  'webview.createTab',
  'webview.executeApiInPage',
  'webview.getConsoleLogs',
  'webview.getNetworkBuffer',
  'webview.getNetworkDetail',
  'webview.getPickedElement',
  'webview.getTabState',
  'webview.goBack',
  'webview.goForward',
  'webview.listDownloads',
  'webview.listTabs',
  'webview.navigate',
  'webview.openDevTools',
  'webview.reload',
  'webview.resolveDownload',
  'webview.setElementPicker',
  'webview.setEmulation',
  'webview.snapshotDom',
  'webview.stop',
])

const MAX_TABS_PER_PACKAGE=16
const MAX_NETWORK_PER_TAB=500
const MAX_CONSOLE_PER_TAB=300
const MAX_WS_FRAMES_PER_REQ=32
const MAX_BODY_CAPTURE_BYTES=256*1024
const MAX_DOWNLOADS_PER_TAB=16
const SPACE_RE=/^[a-z0-9][a-z0-9_-]{0,23}$/

function safeSlug(pkgId){
  return String(pkgId||'plugin').toLowerCase().replace(/[^a-z0-9_-]/g,'_').slice(0,48)
}

export function normalizeNavigableUrl(rawUrl,searchTemplate='https://www.bing.com/search?q={q}'){
  const trimmed=String(rawUrl??'').trim()
  if(!trimmed)throw Error('URL 不能为空')
  if(trimmed==='about:blank')return 'about:blank'

  let candidate=trimmed
  if(/^:\d{2,5}(?:\/.*)?$/.test(candidate)){
    candidate='http://localhost'+candidate
  }else if(/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/.*)?$/i.test(candidate)){
    candidate='http://'+candidate
  }else if(/^(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(?::\d+)?(?:\/.*)?$/.test(candidate)){
    candidate='http://'+candidate
  }else if(!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)&&!/^(?:about|file|javascript|data|blob|mailto|vbscript):/i.test(candidate)){
    if(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}(?::\d+)?(?:\/.*)?$/.test(candidate)){
      candidate='https://'+candidate
    }else if(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)){
      // Non-http custom scheme like s17-plugin: or ftp: falls through to protocol blocker below
    }else{
      return searchTemplate.replace('{q}',encodeURIComponent(candidate))
    }
  }

  let parsed
  try{parsed=new URL(candidate)}catch{throw Error('无效的网址格式')}
  if(!['http:','https:','about:'].includes(parsed.protocol)){
    throw Error(`安全边界已阻止协议 ${parsed.protocol}（仅允许 http / https 网页与本地端口）`)
  }
  return parsed.toString()
}

export function isLocalDevOrigin(rawUrl){
  try{
    const u=new URL(String(rawUrl||''))
    const h=u.hostname.toLowerCase()
    return h==='localhost'||h==='127.0.0.1'||h==='[::1]'||h==='::1'||h.endsWith('.localhost')
  }catch{
    return false
  }
}

function shouldCaptureResponseBody(resourceType,mimeType,url){
  const rt=String(resourceType||'').toLowerCase()
  const mime=String(mimeType||'').toLowerCase()
  if(['image','media','font','stylesheet'].includes(rt))return false
  if(mime.startsWith('image/')||mime.startsWith('audio/')||mime.startsWith('video/')||mime.startsWith('font/'))return false
  if(rt==='xhr'||rt==='fetch')return true
  if(mime.includes('json')||mime.includes('graphql')||mime.includes('xml')||mime.includes('text/plain'))return true
  if(/\/api\/|\/graphql|\/rpc|\/v\d+\//i.test(String(url||'')))return true
  return false
}

function truncateUtf8(str,maxBytes){
  const s=String(str??'')
  if(Buffer.byteLength(s,'utf8')<=maxBytes)return {text:s,truncated:false}
  const buf=Buffer.from(s,'utf8').subarray(0,maxBytes)
  return {text:buf.toString('utf8'),truncated:true}
}

function sanitizeHeadersObject(rawHeaders){
  const out={}
  if(!rawHeaders||typeof rawHeaders!=='object')return out
  const entries=Object.entries(rawHeaders).slice(0,64)
  for(const [k,v] of entries){
    out[String(k).slice(0,96)]=String(v??'').slice(0,2048)
  }
  return out
}

const INSPECTOR_INJECT_SCRIPT=`(function(){
  window.__s17Inspector?.cleanup?.();
  window.__s17PickedElement = null;
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:2147483647;background:rgba(15,118,106,0.16);border:2px solid #0f766a;border-radius:3px;display:none;box-sizing:border-box;';
  const tip = document.createElement('div');
  tip.style.cssText = 'position:fixed;background:#13201e;color:#9ef0e0;font:11px/1.4 Consolas,monospace;padding:4px 8px;border-radius:5px;z-index:2147483647;pointer-events:none;display:none;max-width:300px;word-break:break-all;box-shadow:0 4px 12px rgba(0,0,0,0.35);';
  (document.body || document.documentElement).appendChild(ov);
  (document.body || document.documentElement).appendChild(tip);
  let last = null, locked = null, rafId = null;

  const getSelector = (el) => {
    if (!el || !el.tagName) return 'unknown';
    const tag = el.tagName.toLowerCase();
    if (el.id) return tag + '#' + CSS.escape(el.id);
    const cls = [...(el.classList || [])].slice(0, 4).map(c => '.' + CSS.escape(c)).join('');
    return tag + cls;
  };

  const updateTracking = () => {
    if (!locked) return;
    try {
      const r = locked.getBoundingClientRect();
      const vis = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
      if (vis) {
        ov.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;pointer-events:none;z-index:2147483647;background:rgba(34,197,94,0.16);border:2px solid #22c55e;border-radius:3px;display:block;box-sizing:border-box;';
      } else {
        ov.style.display = 'none';
      }
    } catch { ov.style.display = 'none'; }
  };

  const trackLocked = () => {
    updateTracking();
    if (locked) rafId = requestAnimationFrame(trackLocked);
  };

  const onResize = () => { if (locked) updateTracking(); };
  window.addEventListener('resize', onResize);

  const onMove = (e) => {
    if (locked) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === ov || el === tip || el === last) return;
    last = el;
    const r = el.getBoundingClientRect();
    ov.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;pointer-events:none;z-index:2147483647;background:rgba(15,118,106,0.16);border:2px solid #0f766a;border-radius:3px;display:block;box-sizing:border-box;';
    tip.textContent = getSelector(el) + '  ' + Math.round(r.width) + ' × ' + Math.round(r.height) + 'px';
    tip.style.left = Math.min(e.clientX + 14, Math.max(8, window.innerWidth - 310)) + 'px';
    tip.style.top = Math.min(e.clientY + 18, Math.max(8, window.innerHeight - 40)) + 'px';
    tip.style.display = 'block';
  };

  const onLeave = () => {
    if (!locked) { ov.style.display = 'none'; tip.style.display = 'none'; last = null; }
  };

  const onClick = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === ov || el === tip) return;
    e.preventDefault();
    e.stopPropagation();
    locked = el;
    tip.style.display = 'none';
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(trackLocked);
    const attrs = {};
    for (const a of (el.attributes || [])) {
      if (!['class','id','style'].includes(a.name)) attrs[a.name] = String(a.value || '').slice(0, 140);
    }
    let html = String(el.outerHTML || '');
    if (html.length > 600) html = html.slice(0, 600) + '...';
    const r = el.getBoundingClientRect();
    window.__s17PickedElement = {
      pickedAt: Date.now(),
      tag: el.tagName.toLowerCase(),
      selector: getSelector(el),
      id: el.id || '',
      classes: [...(el.classList || [])].slice(0, 10),
      html,
      text: String(el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 140),
      width: Math.round(r.width),
      height: Math.round(r.height),
      attributes: attrs,
      pageUrl: location.href,
      pageTitle: document.title || ''
    };
  };

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('mouseleave', onLeave, true);

  window.__s17Inspector = {
    cleanup() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('mouseleave', onLeave, true);
      ov.remove();
      tip.remove();
      delete window.__s17Inspector;
    },
    unlock() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      locked = null;
      last = null;
      window.__s17PickedElement = null;
      ov.style.display = 'none';
    }
  };
  return true;
})()`

function buildSnapshotScript(maxElements=120){
  const cap=Math.max(10,Math.min(300,Number(maxElements)||120))
  return `(function(){
    const INTERACTIVE = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"],[onclick],[tabindex]:not([tabindex="-1"])';
    const cssPath = (el) => {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) return '#' + CSS.escape(el.id);
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 4 && cur !== document.body) {
        let seg = cur.tagName.toLowerCase();
        if (cur.id) { parts.unshift('#' + CSS.escape(cur.id)); break; }
        const parent = cur.parentElement;
        if (parent) {
          const same = [...parent.children].filter(c => c.tagName === cur.tagName);
          if (same.length > 1) seg += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
        }
        parts.unshift(seg);
        cur = parent;
        depth++;
      }
      return parts.join(' > ');
    };
    const nodes = [...document.querySelectorAll(INTERACTIVE)];
    const elements = [];
    let idx = 0;
    for (const el of nodes) {
      if (elements.length >= ${cap}) break;
      const r = el.getBoundingClientRect();
      const st = window.getComputedStyle(el);
      if (r.width < 2 || r.height < 2 || st.visibility === 'hidden' || st.display === 'none') continue;
      idx++;
      const ref = '@' + idx;
      const tag = el.tagName.toLowerCase();
      const text = String(el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 90);
      const aria = el.getAttribute('aria-label') || el.getAttribute('title') || '';
      elements.push({
        ref,
        tag,
        role: el.getAttribute('role') || tag,
        type: el.getAttribute('type') || '',
        name: el.getAttribute('name') || '',
        label: String(aria || text).slice(0, 90),
        text,
        placeholder: el.getAttribute('placeholder') || '',
        href: tag === 'a' ? (el.getAttribute('href') || '').slice(0, 200) : '',
        value: ('value' in el && el.type !== 'password') ? String(el.value || '').slice(0, 120) : '',
        disabled: Boolean(el.disabled),
        selector: cssPath(el),
        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
      });
    }
    const bodyText = String(document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 2400);
    return {
      url: location.href,
      title: document.title || '',
      textExcerpt: bodyText,
      elementCount: elements.length,
      elements
    };
  })()`
}

export class WebviewSurfaceManager {
  #getWindow
  #openMarketplace
  #electron
  #createSurfaceBackend
  #tabs=new Map()
  #leaseAttachments=new Map() // leaseToken -> { packageId, tabId, rect, visible }
  #configuredPartitions=new Set()
  #closed=false

  constructor({
    getWindow=()=>null,
    openMarketplace,
    electronModule=null,
    createSurfaceBackend=null,
  }){
    this.#getWindow=getWindow
    this.#openMarketplace=openMarketplace
    this.#electron=electronModule
    this.#createSurfaceBackend=createSurfaceBackend
  }

  async #assertAuthorizedPackage(packageId,live=()=>true){
    if(this.#closed||!live())throw Error('webview surface runtime closed')
    const market=await this.#openMarketplace()
    const resolved=await market.resolveRuntimePackage(packageId,live)
    if(!resolved||!live())throw Error('calling plugin unavailable')
    const perms=Array.isArray(resolved.requestedPermissions)?resolved.requestedPermissions:[]
    if(!perms.includes(WEBVIEW_SURFACE_PERMISSION)){
      throw Error(`插件未声明必需权限 ${WEBVIEW_SURFACE_PERMISSION}`)
    }
    return resolved
  }

  #getOwnedTab(packageId,resolved,tabId){
    const tab=this.#tabs.get(String(tabId||''))
    if(!tab)throw Error('浏览器标签页不存在或已关闭')
    if(tab.packageId!==packageId||tab.sha256!==resolved.sha256||tab.activation!==resolved.activation){
      throw Error('webview tab access denied')
    }
    return tab
  }

  #configurePartitionOnce(partitionName,getTabByWebContents){
    if(this.#configuredPartitions.has(partitionName)||!this.#electron?.session)return
    this.#configuredPartitions.add(partitionName)
    const ses=this.#electron.session.fromPartition(partitionName)

    if(typeof ses.getUserAgent==='function'&&typeof ses.setUserAgent==='function'){
      const cleanUa=ses.getUserAgent().replace(/\s*(?:17OS|十七°OS|Electron)\/[^\s]+/gi,'')
      ses.setUserAgent(cleanUa)
    }

    // Never grant silent camera/mic/USB/serial/geolocation access inside embedded web pages
    ses.setPermissionCheckHandler((_wc,permission)=>{
      return permission==='clipboard-read'||permission==='clipboard-sanitized-write'||permission==='fullscreen'
    })
    ses.setPermissionRequestHandler((_wc,permission,callback)=>{
      const allow=permission==='clipboard-sanitized-write'||permission==='fullscreen'
      callback(allow)
    })

    // Strictly forbid file://, s17-plugin://, s17-market:// inside browser surfaces
    ses.webRequest.onBeforeRequest((details,callback)=>{
      try{
        const proto=new URL(details.url).protocol.toLowerCase()
        const ok=['http:','https:','ws:','wss:','data:','blob:','about:','devtools:'].includes(proto)
        callback({cancel:!ok})
      }catch{
        callback({cancel:true})
      }
    })

    // Kaze-style Download Safety Gate: hold downloads until user explicitly approves destination
    ses.on('will-download',(event,item,webContents)=>{
      const tab=getTabByWebContents(webContents)
      if(!tab){
        event.preventDefault()
        return
      }
      if(tab.downloads.size>=MAX_DOWNLOADS_PER_TAB){
        const firstId=tab.downloads.keys().next().value
        const old=tab.downloads.get(firstId)
        try{old?.item?.cancel?.()}catch{}
        tab.downloads.delete(firstId)
      }
      item.pause()
      const downloadId=`dl_${randomUUID().slice(0,12)}`
      const entry={
        downloadId,
        fileName:String(item.getFilename?.()||'download.bin').slice(0,180),
        url:String(item.getURL?.()||'').slice(0,1024),
        totalBytes:Number(item.getTotalBytes?.()||0),
        mimeType:String(item.getMimeType?.()||'application/octet-stream'),
        state:'awaiting-approval',
        createdAt:Date.now(),
        savedPath:'',
        item,
      }
      tab.downloads.set(downloadId,entry)
      item.once('done',(_e,state)=>{
        entry.state=state==='completed'?'completed':state
        entry.item=null
      })
    })
  }

  #createRealBackend(tab){
    const WebContentsView=this.#electron?.WebContentsView
    if(!WebContentsView)throw Error('当前宿主环境缺少 Electron WebContentsView 支持')
    const partition=`persist:s17-surface-${safeSlug(tab.packageId)}-${tab.space}`
    this.#configurePartitionOnce(partition,wc=>{
      for(const item of this.#tabs.values()){
        if(item.backend?.webContents===wc)return item
      }
      return null
    })

    const view=new WebContentsView({
      webPreferences:{
        partition,
        sandbox:true,
        contextIsolation:true,
        nodeIntegration:false,
        webSecurity:true,
        navigateOnDrop:false,
        spellcheck:false,
      },
    })
    const wc=view.webContents

    // Prevent arbitrary popup BrowserWindows & focus hijacking
    wc.setWindowOpenHandler(({url})=>{
      try{
        const safe=normalizeNavigableUrl(url)
        if(safe.startsWith('http://')||safe.startsWith('https://')){
          tab.lastPopupUrl=safe
          void wc.loadURL(safe).catch(()=>{})
        }
      }catch{}
      return {action:'deny'}
    })

    wc.on('did-start-loading',()=>{
      tab.loading=true
      tab.loadError=''
    })
    wc.on('did-stop-loading',()=>{
      tab.loading=false
      try{
        const u=wc.getURL()
        if(u)tab.url=u
        tab.title=wc.getTitle()||tab.url
        tab.canGoBack=Boolean(wc.navigationHistory?.canGoBack?wc.navigationHistory.canGoBack():wc.canGoBack?.())
        tab.canGoForward=Boolean(wc.navigationHistory?.canGoForward?wc.navigationHistory.canGoForward():wc.canGoForward?.())
      }catch{}
    })
    const syncNav=(_e,url)=>{
      if(url){
        tab.url=url
        tab.loadError=''
      }
      try{
        tab.title=wc.getTitle()||tab.url
        tab.canGoBack=Boolean(wc.navigationHistory?.canGoBack?wc.navigationHistory.canGoBack():wc.canGoBack?.())
        tab.canGoForward=Boolean(wc.navigationHistory?.canGoForward?wc.navigationHistory.canGoForward():wc.canGoForward?.())
      }catch{}
    }
    wc.on('did-navigate',syncNav)
    wc.on('did-navigate-in-page',syncNav)
    wc.on('page-title-updated',(_e,title)=>{
      if(title)tab.title=String(title).slice(0,240)
    })
    wc.on('page-favicon-updated',(_e,favicons)=>{
      if(Array.isArray(favicons)&&favicons[0])tab.favicon=String(favicons[0]).slice(0,512)
    })
    wc.on('did-fail-load',(_e,errorCode,errorDescription,validatedURL,isMainFrame)=>{
      if(!isMainFrame||errorCode===-3)return
      tab.loading=false
      tab.loadError=`${errorDescription||'页面加载失败'} (${errorCode})`
      if(validatedURL)tab.url=validatedURL
    })

    // Attach CDP 1.3 for 100% accurate Frontend <-> Backend API & WebSocket & Console sniffing
    try{
      wc.debugger.attach('1.3')
      tab.cdpAttached=true
      void wc.debugger.sendCommand('Network.enable',{
        maxPostDataSize:131072,
        maxResourceBufferSize:524288,
        maxTotalBufferSize:4194304,
      }).catch(()=>{})
      void wc.debugger.sendCommand('Runtime.enable').catch(()=>{})

      wc.debugger.on('detach',()=>{tab.cdpAttached=false})
      wc.debugger.on('message',(_event,method,params)=>{
        this.#onCdpEvent(tab,wc,method,params)
      })
    }catch{
      tab.cdpAttached=false
    }

    return {
      view,
      webContents:wc,
      attachedToWindow:false,
      attachToWindow(win,rect){
        if(!win||win.isDestroyed()||wc.isDestroyed())return
        if(!this.attachedToWindow){
          try{
            win.contentView.addChildView(view)
            this.attachedToWindow=true
          }catch{}
        }
        try{view.setBounds(rect)}catch{}
      },
      detachFromWindow(win){
        if(!this.attachedToWindow)return
        this.attachedToWindow=false
        try{
          if(win&&!win.isDestroyed())win.contentView.removeChildView(view)
        }catch{}
      },
      async loadURL(url){
        await wc.loadURL(url)
      },
      goBack(){
        if(wc.navigationHistory?.canGoBack?.())wc.navigationHistory.goBack()
        else wc.goBack?.()
      },
      goForward(){
        if(wc.navigationHistory?.canGoForward?.())wc.navigationHistory.goForward()
        else wc.goForward?.()
      },
      reload(){wc.reload()},
      stop(){wc.stop()},
      async executeJS(code){
        return wc.executeJavaScript(code,true)
      },
      async sendCdp(cmd,cmdParams={}){
        if(!tab.cdpAttached)throw Error('CDP debugger not attached')
        return wc.debugger.sendCommand(cmd,cmdParams)
      },
      setZoomFactor(f){
        wc.setZoomFactor(f)
      },
      openDevTools(){
        wc.openDevTools({mode:'detach'})
      },
      async captureScreenshot(){
        const img=await wc.capturePage()
        return img.toDataURL()
      },
      destroy(win){
        this.detachFromWindow(win)
        if(tab.cdpAttached){
          tab.cdpAttached=false
          try{wc.debugger.detach()}catch{}
        }
        try{wc.close?.()}catch{}
      },
    }
  }

  #pushNetworkRecord(tab,rec){
    if(tab.networkOrder.length>=MAX_NETWORK_PER_TAB){
      const oldestId=tab.networkOrder.shift()
      if(oldestId)tab.networkById.delete(oldestId)
    }
    tab.networkOrder.push(rec.requestId)
    tab.networkById.set(rec.requestId,rec)
  }

  #pushConsoleRecord(tab,entry){
    if(tab.consoleLogs.length>=MAX_CONSOLE_PER_TAB){
      tab.consoleLogs.shift()
    }
    tab.consoleLogs.push(entry)
  }

  #onCdpEvent(tab,wc,method,params){
    if(!params||typeof params!=='object')return

    if(method==='Network.requestWillBeSent'){
      const req=params.request||{}
      const url=String(req.url||'')
      if(url.startsWith('data:'))return
      const requestId=String(params.requestId||randomUUID())
      const postRaw=typeof req.postData==='string'?req.postData:''
      const post=postRaw?truncateUtf8(postRaw,MAX_BODY_CAPTURE_BYTES):{text:'',truncated:false}
      const existing=tab.networkById.get(requestId)
      const record=existing||{
        requestId,
        seq:++tab.networkSeq,
        startedAt:Date.now(),
        wallTime:Number(params.wallTime||0),
        monoStart:Number(params.timestamp||0),
        url:url.slice(0,2048),
        method:String(req.method||'GET').toUpperCase(),
        resourceType:String(params.type||'Other'),
        initiatorType:String(params.initiator?.type||'other'),
        requestHeaders:sanitizeHeadersObject(req.headers),
        requestBody:post.text,
        requestBodyTruncated:post.truncated,
        status:null,
        statusText:'',
        mimeType:'',
        responseHeaders:{},
        responseBody:'',
        responseBodyTruncated:false,
        base64Encoded:false,
        durationMs:null,
        encodedDataLength:0,
        errorText:'',
        wsFrames:[],
      }
      if(existing){
        record.url=url.slice(0,2048)
        record.method=String(req.method||record.method).toUpperCase()
        record.requestHeaders=sanitizeHeadersObject(req.headers)
      }else{
        this.#pushNetworkRecord(tab,record)
      }
      return
    }

    if(method==='Network.responseReceived'){
      const rec=tab.networkById.get(String(params.requestId||''))
      if(!rec)return
      const resp=params.response||{}
      rec.status=Number(resp.status||0)||null
      rec.statusText=String(resp.statusText||'').slice(0,80)
      rec.mimeType=String(resp.mimeType||'').slice(0,120)
      if(params.type)rec.resourceType=String(params.type)
      rec.responseHeaders=sanitizeHeadersObject(resp.headers)
      return
    }

    if(method==='Network.loadingFinished'){
      const requestId=String(params.requestId||'')
      const rec=tab.networkById.get(requestId)
      if(!rec)return
      if(rec.monoStart&&params.timestamp){
        rec.durationMs=Math.max(0,Math.round((Number(params.timestamp)-rec.monoStart)*1000))
      }
      rec.encodedDataLength=Number(params.encodedDataLength||0)
      if(tab.cdpAttached&&!wc.isDestroyed()&&shouldCaptureResponseBody(rec.resourceType,rec.mimeType,rec.url)){
        void wc.debugger.sendCommand('Network.getResponseBody',{requestId}).then(res=>{
          if(!res||typeof res.body!=='string')return
          const rawText=res.base64Encoded?Buffer.from(res.body,'base64').toString('utf8'):res.body
          const clipped=truncateUtf8(rawText,MAX_BODY_CAPTURE_BYTES)
          rec.responseBody=clipped.text
          rec.responseBodyTruncated=clipped.truncated
          rec.base64Encoded=false
        }).catch(()=>{})
      }
      return
    }

    if(method==='Network.loadingFailed'){
      const rec=tab.networkById.get(String(params.requestId||''))
      if(!rec)return
      if(rec.monoStart&&params.timestamp){
        rec.durationMs=Math.max(0,Math.round((Number(params.timestamp)-rec.monoStart)*1000))
      }
      rec.errorText=String(params.errorText||(params.canceled?'canceled':'failed')).slice(0,200)
      return
    }

    if(method==='Network.webSocketCreated'){
      const requestId=String(params.requestId||randomUUID())
      this.#pushNetworkRecord(tab,{
        requestId,
        seq:++tab.networkSeq,
        startedAt:Date.now(),
        wallTime:Date.now()/1000,
        monoStart:0,
        url:String(params.url||'').slice(0,2048),
        method:'WS',
        resourceType:'WebSocket',
        initiatorType:String(params.initiator?.type||'script'),
        requestHeaders:{},
        requestBody:'',
        requestBodyTruncated:false,
        status:101,
        statusText:'Switching Protocols',
        mimeType:'websocket',
        responseHeaders:{},
        responseBody:'',
        responseBodyTruncated:false,
        base64Encoded:false,
        durationMs:null,
        encodedDataLength:0,
        errorText:'',
        wsFrames:[],
      })
      return
    }

    if(method==='Network.webSocketFrameSent'||method==='Network.webSocketFrameReceived'){
      const rec=tab.networkById.get(String(params.requestId||''))
      if(!rec)return
      if(rec.wsFrames.length>=MAX_WS_FRAMES_PER_REQ)rec.wsFrames.shift()
      const payload=String(params.response?.payloadData||'').slice(0,8192)
      rec.wsFrames.push({
        direction:method.endsWith('Sent')?'sent':'received',
        at:Date.now(),
        opcode:Number(params.response?.opcode||1),
        data:payload,
      })
      return
    }

    if(method==='Runtime.consoleAPICalled'){
      const level=String(params.type||'log')
      const text=(Array.isArray(params.args)?params.args:[])
        .map(a=>a?.value!==undefined?String(a.value):String(a?.description||a?.type||''))
        .join(' ')
        .slice(0,1200)
      if(text.startsWith('__s17_internal__'))return
      const topFrame=params.stackTrace?.callFrames?.[0]
      this.#pushConsoleRecord(tab,{
        seq:++tab.consoleSeq,
        at:Date.now(),
        level,
        text,
        source:topFrame?`${topFrame.url||''}:${topFrame.lineNumber||0}`:'',
      })
      return
    }

    if(method==='Runtime.exceptionThrown'){
      const details=params.exceptionDetails||{}
      const desc=String(details.exception?.description||details.text||'Uncaught exception').slice(0,1500)
      this.#pushConsoleRecord(tab,{
        seq:++tab.consoleSeq,
        at:Date.now(),
        level:'exception',
        text:desc,
        source:`${details.url||''}:${details.lineNumber||0}`,
      })
    }
  }

  #serializeTabSummary(tab){
    let activeLease=''
    for(const [leaseToken,att] of this.#leaseAttachments.entries()){
      if(att.tabId===tab.tabId&&att.visible)activeLease=leaseToken
    }
    return {
      tabId:tab.tabId,
      space:tab.space,
      url:tab.url,
      title:tab.title||tab.url,
      favicon:tab.favicon,
      loading:tab.loading,
      loadError:tab.loadError,
      canGoBack:tab.canGoBack,
      canGoForward:tab.canGoForward,
      zoomFactor:tab.zoomFactor,
      inspectorEnabled:tab.inspectorEnabled,
      emulation:tab.emulation,
      networkCount:tab.networkOrder.length,
      errorApiCount:[...tab.networkById.values()].filter(r=>(r.status&&r.status>=400)||r.errorText).length,
      consoleErrorCount:tab.consoleLogs.filter(c=>c.level==='error'||c.level==='exception').length,
      pendingDownloads:[...tab.downloads.values()].filter(d=>d.state==='awaiting-approval').length,
      visibleInViewport:Boolean(activeLease),
      createdAt:tab.createdAt,
    }
  }

  // Called by renderer shell via IPC `os:plugin:webview-viewport` when a guest slot updates or hides
  updateLeaseViewport(leaseMeta,viewport){
    if(this.#closed||!leaseMeta?.token||!leaseMeta?.packageId)return false
    const win=this.#getWindow()
    const prev=this.#leaseAttachments.get(leaseMeta.token)
    const tabId=typeof viewport?.tabId==='string'?viewport.tabId:''
    const r=viewport?.rect
    const cleanRect=r&&Number.isFinite(r.x)&&Number.isFinite(r.y)&&Number.isFinite(r.width)&&Number.isFinite(r.height)
      ?{
          x:Math.max(0,Math.round(r.x)),
          y:Math.max(0,Math.round(r.y)),
          width:Math.max(0,Math.round(r.width)),
          height:Math.max(0,Math.round(r.height)),
        }
      :null
    const shouldShow=Boolean(viewport?.visible&&!viewport?.occluded&&tabId&&cleanRect&&cleanRect.width>=24&&cleanRect.height>=24)

    if(prev&&prev.tabId&&prev.tabId!==tabId){
      const oldTab=this.#tabs.get(prev.tabId)
      oldTab?.backend?.detachFromWindow(win)
    }

    if(!shouldShow){
      if(prev?.tabId){
        const oldTab=this.#tabs.get(prev.tabId)
        oldTab?.backend?.detachFromWindow(win)
      }
      this.#leaseAttachments.delete(leaseMeta.token)
      return true
    }

    const tab=this.#tabs.get(tabId)
    if(!tab||tab.packageId!==leaseMeta.packageId||tab.sha256!==leaseMeta.sha256||tab.activation!==leaseMeta.activation){
      if(prev?.tabId){
        this.#tabs.get(prev.tabId)?.backend?.detachFromWindow(win)
      }
      this.#leaseAttachments.delete(leaseMeta.token)
      return false
    }

    // Ensure a tab is only attached to one viewport at a time
    for(const [otherToken,att] of this.#leaseAttachments.entries()){
      if(otherToken!==leaseMeta.token&&att.tabId===tabId){
        this.#leaseAttachments.delete(otherToken)
      }
    }

    this.#leaseAttachments.set(leaseMeta.token,{
      packageId:leaseMeta.packageId,
      tabId,
      rect:cleanRect,
      visible:true,
    })
    tab.backend?.attachToWindow(win,cleanRect)
    return true
  }

  releaseLease(leaseToken){
    const prev=this.#leaseAttachments.get(leaseToken)
    if(!prev)return
    this.#leaseAttachments.delete(leaseToken)
    const tab=this.#tabs.get(prev.tabId)
    tab?.backend?.detachFromWindow(this.#getWindow())
  }

  revokePackage(packageId){
    const win=this.#getWindow()
    for(const [token,att] of [...this.#leaseAttachments.entries()]){
      if(att.packageId===packageId)this.#leaseAttachments.delete(token)
    }
    for(const [tabId,tab] of [...this.#tabs.entries()]){
      if(tab.packageId!==packageId)continue
      for(const dl of tab.downloads.values()){
        try{dl.item?.cancel?.()}catch{}
      }
      tab.downloads.clear()
      tab.backend?.destroy(win)
      this.#tabs.delete(tabId)
    }
  }

  closeAll(){
    this.#closed=true
    const win=this.#getWindow()
    this.#leaseAttachments.clear()
    for(const tab of this.#tabs.values()){
      for(const dl of tab.downloads.values()){
        try{dl.item?.cancel?.()}catch{}
      }
      tab.downloads.clear()
      tab.backend?.destroy(win)
    }
    this.#tabs.clear()
  }

  async handleProviderCall({callerPackageId,method,params={},live=()=>true}){
    if(!WEBVIEW_PROVIDER_METHODS.includes(method))throw Error('provider method not exported')
    const resolved=await this.#assertAuthorizedPackage(callerPackageId,live)

    if(method==='webview.listTabs'){
      const items=[...this.#tabs.values()]
        .filter(t=>t.packageId===callerPackageId&&t.sha256===resolved.sha256&&t.activation===resolved.activation)
        .sort((a,b)=>a.createdAt-b.createdAt)
        .map(t=>this.#serializeTabSummary(t))
      return {ok:true,tabs:items}
    }

    if(method==='webview.createTab'){
      const ownedCount=[...this.#tabs.values()].filter(t=>t.packageId===callerPackageId).length
      if(ownedCount>=MAX_TABS_PER_PACKAGE){
        throw Error(`同时打开的浏览器标签页已达上限（${MAX_TABS_PER_PACKAGE} 个），请先关闭闲置标签页`)
      }
      const rawSpace=String(params?.space||'human').trim().toLowerCase()
      const space=SPACE_RE.test(rawSpace)?rawSpace:'human'
      const initialUrl=params?.url?normalizeNavigableUrl(params.url):'about:blank'
      const tabId=`tab_${randomUUID().slice(0,12)}`
      const tab={
        tabId,
        packageId:callerPackageId,
        sha256:resolved.sha256,
        activation:resolved.activation,
        space,
        url:initialUrl,
        title:initialUrl==='about:blank'?'新标签页':initialUrl,
        favicon:'',
        loading:false,
        loadError:'',
        canGoBack:false,
        canGoForward:false,
        zoomFactor:1,
        inspectorEnabled:false,
        emulation:{deviceId:'desktop',width:0,height:0,mobile:false,userAgent:''},
        lastPopupUrl:'',
        cdpAttached:false,
        networkSeq:0,
        networkOrder:[],
        networkById:new Map(),
        consoleSeq:0,
        consoleLogs:[],
        refMap:new Map(),
        downloads:new Map(),
        createdAt:Date.now(),
        backend:null,
      }
      tab.backend=this.#createSurfaceBackend
        ?this.#createSurfaceBackend(tab)
        :this.#createRealBackend(tab)
      this.#tabs.set(tabId,tab)
      if(initialUrl!=='about:blank'){
        await tab.backend.loadURL(initialUrl).catch(err=>{
          tab.loading=false
          tab.loadError=String(err?.message||err||'加载失败').slice(0,200)
        })
      }
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }

    const tab=this.#getOwnedTab(callerPackageId,resolved,params?.tabId)

    if(method==='webview.closeTab'){
      const win=this.#getWindow()
      for(const [token,att] of [...this.#leaseAttachments.entries()]){
        if(att.tabId===tab.tabId)this.#leaseAttachments.delete(token)
      }
      for(const dl of tab.downloads.values()){
        try{dl.item?.cancel?.()}catch{}
      }
      tab.downloads.clear()
      tab.backend?.destroy(win)
      this.#tabs.delete(tab.tabId)
      return {ok:true,closedTabId:tab.tabId}
    }

    if(method==='webview.getTabState'){
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }

    if(method==='webview.navigate'){
      const targetUrl=normalizeNavigableUrl(params?.url,params?.searchTemplate)
      tab.url=targetUrl
      tab.loadError=''
      tab.inspectorEnabled=false
      await tab.backend.loadURL(targetUrl).catch(err=>{
        tab.loading=false
        tab.loadError=String(err?.message||err||'页面加载失败').slice(0,200)
      })
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }

    if(method==='webview.goBack'){
      tab.backend.goBack()
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }
    if(method==='webview.goForward'){
      tab.backend.goForward()
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }
    if(method==='webview.reload'){
      tab.loadError=''
      tab.backend.reload()
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }
    if(method==='webview.stop'){
      tab.backend.stop()
      tab.loading=false
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }

    if(method==='webview.setEmulation'){
      if(params?.zoomFactor!==undefined){
        const z=Math.max(0.25,Math.min(3,Number(params.zoomFactor)||1))
        tab.zoomFactor=Math.round(z*100)/100
        tab.backend.setZoomFactor(tab.zoomFactor)
      }
      if(params?.deviceId!==undefined||params?.width!==undefined||params?.userAgent!==undefined){
        const width=Math.max(0,Math.min(3840,Math.round(Number(params?.width)||0)))
        const height=Math.max(0,Math.min(2400,Math.round(Number(params?.height)||0)))
        const mobile=Boolean(params?.mobile)
        const ua=typeof params?.userAgent==='string'?params.userAgent.slice(0,320):''
        tab.emulation={
          deviceId:String(params?.deviceId||(width?'custom':'desktop')).slice(0,32),
          width,
          height,
          mobile,
          userAgent:ua,
        }
        try{
          if(width>0){
            await tab.backend.sendCdp('Emulation.setDeviceMetricsOverride',{
              width,
              height:height||844,
              deviceScaleFactor:mobile?2:1,
              mobile,
            })
          }else{
            await tab.backend.sendCdp('Emulation.clearDeviceMetricsOverride',{})
          }
          await tab.backend.sendCdp('Emulation.setUserAgentOverride',{userAgent:ua})
        }catch{}
      }
      return {ok:true,tab:this.#serializeTabSummary(tab)}
    }

    if(method==='webview.openDevTools'){
      tab.backend.openDevTools()
      return {ok:true}
    }

    if(method==='webview.setElementPicker'){
      const enable=Boolean(params?.enabled)
      if(enable){
        await tab.backend.executeJS(INSPECTOR_INJECT_SCRIPT)
        tab.inspectorEnabled=true
      }else{
        await tab.backend.executeJS('window.__s17Inspector?.cleanup?.(); true').catch(()=>{})
        tab.inspectorEnabled=false
      }
      return {ok:true,inspectorEnabled:tab.inspectorEnabled}
    }

    if(method==='webview.getPickedElement'){
      const clear=Boolean(params?.clear)
      const code=clear
        ?'(function(){ const v = window.__s17PickedElement || null; if (v) window.__s17Inspector?.unlock?.(); return v; })()'
        :'(window.__s17PickedElement || null)'
      const element=await tab.backend.executeJS(code).catch(()=>null)
      return {ok:true,element}
    }

    if(method==='webview.snapshotDom'){
      const snap=await tab.backend.executeJS(buildSnapshotScript(params?.maxElements))
      tab.refMap.clear()
      for(const item of snap?.elements||[]){
        if(item.ref&&item.selector)tab.refMap.set(item.ref,item.selector)
      }
      return {ok:true,tabId:tab.tabId,...snap}
    }

    if(method==='webview.act'){
      const action=String(params?.action||'').toLowerCase()
      const rawRef=typeof params?.ref==='string'?params.ref.trim():''
      const selector=rawRef&&tab.refMap.has(rawRef)
        ?tab.refMap.get(rawRef)
        :(typeof params?.selector==='string'?params.selector.trim().slice(0,320):'')

      if(action==='scroll'){
        const dy=Math.max(-4000,Math.min(4000,Number(params?.deltaY)||500))
        const res=await tab.backend.executeJS(`(function(){ window.scrollBy({top:${dy},behavior:'instant'}); return {scrollY:Math.round(window.scrollY)}; })()`)
        return {ok:true,action,...res}
      }
      if(!selector)throw Error('请提供有效的元素引用（如 @1）或 CSS 选择器')

      const payloadJson=JSON.stringify({
        action,
        selector,
        value:String(params?.value??'').slice(0,8000),
        key:String(params?.key??'Enter').slice(0,32),
      })
      const actResult=await tab.backend.executeJS(`(function(cfg){
        const el = document.querySelector(cfg.selector);
        if (!el) return { ok: false, error: '未找到目标页面元素: ' + cfg.selector };
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        if (cfg.action === 'click') {
          el.click();
          return { ok: true, tag: el.tagName.toLowerCase(), url: location.href };
        }
        if (cfg.action === 'hover') {
          el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
          return { ok: true, tag: el.tagName.toLowerCase() };
        }
        if (cfg.action === 'fill') {
          el.focus();
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc?.set) desc.set.call(el, cfg.value);
          else el.value = cfg.value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, tag: el.tagName.toLowerCase() };
        }
        if (cfg.action === 'select') {
          el.value = cfg.value;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, tag: el.tagName.toLowerCase() };
        }
        if (cfg.action === 'press') {
          el.focus();
          el.dispatchEvent(new KeyboardEvent('keydown', { key: cfg.key, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: cfg.key, bubbles: true }));
          if (cfg.key === 'Enter' && el.form) el.form.requestSubmit?.();
          return { ok: true, tag: el.tagName.toLowerCase() };
        }
        return { ok: false, error: '不支持的页面交互动作: ' + cfg.action };
      })(${payloadJson})`)
      return actResult?.ok?{...actResult,tabId:tab.tabId}:{ok:false,error:actResult?.error||'页面操作未完成'}
    }

    if(method==='webview.getNetworkBuffer'){
      const sinceSeq=Math.max(0,Number(params?.sinceSeq)||0)
      const onlyApi=params?.onlyApi!==false
      const onlyErrors=Boolean(params?.onlyErrors)
      const keyword=String(params?.keyword||'').trim().toLowerCase()
      const limit=Math.max(1,Math.min(500,Number(params?.limit)||200))

      const records=[]
      for(let i=tab.networkOrder.length-1;i>=0;i--){
        const rec=tab.networkById.get(tab.networkOrder[i])
        if(!rec||rec.seq<=sinceSeq)continue
        if(onlyApi){
          const rt=rec.resourceType.toLowerCase()
          const isApiType=['xhr','fetch','websocket','eventsource'].includes(rt)||
            rec.mimeType.includes('json')||/\/api\/|\/graphql|\/rpc|\/v\d+\//i.test(rec.url)
          if(!isApiType)continue
        }
        if(onlyErrors&&!((rec.status&&rec.status>=400)||rec.errorText))continue
        if(keyword&&!`${rec.method} ${rec.url} ${rec.status||''} ${rec.errorText}`.toLowerCase().includes(keyword))continue
        records.push({
          requestId:rec.requestId,
          seq:rec.seq,
          startedAt:rec.startedAt,
          method:rec.method,
          url:rec.url,
          resourceType:rec.resourceType,
          status:rec.status,
          statusText:rec.statusText,
          mimeType:rec.mimeType,
          durationMs:rec.durationMs,
          errorText:rec.errorText,
          hasAuthHeader:Boolean(
            rec.requestHeaders.Authorization||rec.requestHeaders.authorization||
            rec.requestHeaders['X-CSRF-Token']||rec.requestHeaders['x-csrf-token'],
          ),
          hasCookie:Boolean(rec.requestHeaders.Cookie||rec.requestHeaders.cookie),
          hasRequestBody:Boolean(rec.requestBody),
          hasResponseBody:Boolean(rec.responseBody),
          wsFrameCount:rec.wsFrames.length,
        })
        if(records.length>=limit)break
      }
      return {ok:true,tabId:tab.tabId,latestSeq:tab.networkSeq,records}
    }

    if(method==='webview.getNetworkDetail'){
      const rec=tab.networkById.get(String(params?.requestId||''))
      if(!rec)return {ok:false,error:'未找到该请求记录（可能已被环形缓冲区回收）'}
      return {
        ok:true,
        record:{
          requestId:rec.requestId,
          seq:rec.seq,
          startedAt:rec.startedAt,
          method:rec.method,
          url:rec.url,
          resourceType:rec.resourceType,
          status:rec.status,
          statusText:rec.statusText,
          mimeType:rec.mimeType,
          durationMs:rec.durationMs,
          errorText:rec.errorText,
          requestHeaders:rec.requestHeaders,
          requestBody:rec.requestBody,
          requestBodyTruncated:rec.requestBodyTruncated,
          responseHeaders:rec.responseHeaders,
          responseBody:rec.responseBody,
          responseBodyTruncated:rec.responseBodyTruncated,
          wsFrames:rec.wsFrames,
        },
      }
    }

    if(method==='webview.clearNetworkBuffer'){
      tab.networkOrder.length=0
      tab.networkById.clear()
      return {ok:true}
    }

    if(method==='webview.executeApiInPage'){
      const reqMethod=String(params?.method||'GET').toUpperCase()
      if(!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(reqMethod)){
        throw Error(`不支持的 HTTP 方法: ${reqMethod}`)
      }
      const rawUrl=String(params?.url||'').trim()
      if(!rawUrl)throw Error('接口 URL 不能为空')
      const headers=sanitizeHeadersObject(params?.headers||{})
      const body=params?.body===undefined||params?.body===null
        ?null
        :(typeof params.body==='string'?params.body:JSON.stringify(params.body))
      const timeoutMs=Math.max(1000,Math.min(30000,Number(params?.timeoutMs)||12000))

      const execCfg=JSON.stringify({method:reqMethod,url:rawUrl,headers,body,timeoutMs})
      const result=await tab.backend.executeJS(`(async function(cfg){
        const started = performance.now();
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
        try {
          const targetUrl = new URL(cfg.url, location.href).toString();
          const proto = new URL(targetUrl).protocol;
          if (proto !== 'http:' && proto !== 'https:') {
            return { ok: false, error: '仅允许请求 http/https 接口' };
          }
          const init = {
            method: cfg.method,
            headers: cfg.headers || {},
            credentials: 'include',
            signal: ctrl.signal,
          };
          if (cfg.body !== null && cfg.method !== 'GET' && cfg.method !== 'HEAD') {
            init.body = cfg.body;
          }
          const resp = await fetch(targetUrl, init);
          const text = await resp.text();
          const outHeaders = {};
          resp.headers.forEach((v, k) => { outHeaders[k] = String(v).slice(0, 1024); });
          const clipped = text.length > 131072 ? text.slice(0, 131072) : text;
          let parsedJson = null;
          let isJson = false;
          try { parsedJson = JSON.parse(clipped); isJson = true; } catch {}
          return {
            ok: true,
            httpOk: resp.ok,
            status: resp.status,
            statusText: resp.statusText,
            url: resp.url || targetUrl,
            durationMs: Math.round(performance.now() - started),
            headers: outHeaders,
            bodyText: clipped,
            truncated: text.length > 131072,
            isJson,
            json: parsedJson
          };
        } catch (err) {
          return {
            ok: false,
            error: String(err?.message || err || '接口调用失败'),
            durationMs: Math.round(performance.now() - started)
          };
        } finally {
          clearTimeout(timer);
        }
      })(${execCfg})`)
      return result
    }

    if(method==='webview.getConsoleLogs'){
      const onlyErrors=Boolean(params?.onlyErrors)
      const limit=Math.max(1,Math.min(200,Number(params?.limit)||80))
      const items=tab.consoleLogs
        .filter(c=>!onlyErrors||(c.level==='error'||c.level==='exception'||c.level==='warning'))
        .slice(-limit)
      return {ok:true,tabId:tab.tabId,logs:items}
    }

    if(method==='webview.captureScreenshot'){
      const dataUrl=await tab.backend.captureScreenshot()
      return {ok:true,tabId:tab.tabId,dataUrl}
    }

    if(method==='webview.listDownloads'){
      const items=[...tab.downloads.values()].map(({item:_raw,...rest})=>rest)
      return {ok:true,downloads:items}
    }

    if(method==='webview.resolveDownload'){
      const dl=tab.downloads.get(String(params?.downloadId||''))
      if(!dl)return {ok:false,error:'下载项不存在或已结束'}
      const decision=String(params?.decision||'cancel')
      if(decision!=='save'||!dl.item){
        try{dl.item?.cancel?.()}catch{}
        dl.state='cancelled'
        dl.item=null
        return {ok:true,state:'cancelled'}
      }
      const win=this.#getWindow()
      if(!win||win.isDestroyed()||!this.#electron?.dialog){
        throw Error('当前无可用窗口进行下载路径确认')
      }
      const picked=await this.#electron.dialog.showSaveDialog(win,{
        title:'确认保存浏览器下载文件',
        defaultPath:dl.fileName,
      })
      if(picked.canceled||!picked.filePath){
        return {ok:false,state:'awaiting-approval',error:'已取消选择保存位置'}
      }
      dl.item.setSavePath(picked.filePath)
      dl.savedPath=picked.filePath
      dl.state='downloading'
      dl.item.resume()
      return {ok:true,state:'downloading',savedPath:picked.filePath}
    }

    throw Error('provider method not exported')
  }
}
