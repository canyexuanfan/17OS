import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {open,readFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {basename} from 'node:path'
import test from 'node:test'
import {initialControlState} from '../host/control-store.mjs'
import {sanitizeSnapshot} from '../host/renderer/market-panel.mjs'

test('the host opens before unavailable marketplace files and rejects an abandoned startup request',{timeout:5000},async t=>{
  const shown=Promise.withResolvers()
  const loading=Promise.withResolvers()
  const continueRead=Promise.withResolvers()
  const main=new URL('../host/main.mjs',import.meta.url).href
  const searchModule=new URL("./market-search.mjs",main).href
  const handlers=new Map()
  const reads=[]
  const failOnEarlyRead=new Set(['source.json','skin-source.json'])
  const stubKey=Symbol.for('17os.host-bootstrap.test')
  const noOperation=()=>{}
  class Window extends EventEmitter {
    constructor(){
      super()
      this.webContents=new EventEmitter()
      this.webContents.setWindowOpenHandler=noOperation
      this.webContents.mainFrame={}
    }
    setMenu(){}
    async loadFile(file){
      this.webContents.mainFrame.url=new URL('./renderer/index.html',main).href
      assert.equal(basename(file),'index.html')
      this.emit('ready-to-show')
    }
    show(){shown.resolve(this)}
    showInactive(){shown.resolve(this)}
    isDestroyed(){return false}
  }
  globalThis[stubKey]={
    electron:{
      app:{isPackaged:false,getPath:()=>process.cwd(),setPath:noOperation,
        userAgentFallback:'Mozilla/5.0 十七°OS/0.1.17 Chrome/150.0.0.0 Electron/43.2.0',
        setName(name){this.userAgentFallback=this.userAgentFallback.replace('17OS',name)},
        enableSandbox:noOperation,disableHardwareAcceleration:noOperation,commandLine:{appendSwitch:noOperation},
        requestSingleInstanceLock:()=>true,whenReady:async()=>{},exit:code=>{if(code)shown.reject(Error('host failed to open'))}},
      BrowserWindow:Window,ipcMain:{handle:(name,perform)=>handlers.set(name,perform)},clipboard:{},dialog:{},utilityProcess:{},
      protocol:{registerSchemesAsPrivileged:noOperation},
      session:{defaultSession:{setPermissionCheckHandler:noOperation,setPermissionRequestHandler:noOperation,on:noOperation,
        protocol:{handle:noOperation},webRequest:{onBeforeRequest:noOperation}}},
    },
    fs:{
      mkdir:async()=>{},
      realpath:async path=>path,
      readFile:async (file,...args)=>{
        if(failOnEarlyRead.has(basename(file.pathname)))throw Error('official files cannot be read before the window opens')
        return readFile(file,...args)
      },
      open:async (file,...args)=>{
        const name=basename(file.pathname)
        if(!failOnEarlyRead.has(name))return open(file,...args)
        reads.push(name)
        loading.resolve()
        await continueRead.promise
        if(name==='source.json')throw Error('missing source')
        return {read:async (buffer,offset)=>({bytesRead:offset?0:buffer.write('{malformed')}),
          close:async()=>{}}
      },
    },
    control:{ControlStore:class{async read(){return initialControlState()}}},
  }
  const moduleFor=(namespace,names)=>'data:text/javascript,'+encodeURIComponent(
    'export const {'+names+'}=globalThis[Symbol.for("17os.host-bootstrap.test")].'+namespace)
  const modules={
    electron:moduleFor('electron','app,BrowserWindow,ipcMain,clipboard,dialog,protocol,session,utilityProcess'),
    'node:fs/promises':moduleFor('fs','mkdir,realpath,readFile,open'),
    './control-store.mjs':moduleFor('control','ControlStore'),
  }
  const hooks=registerHooks({resolve(specifier,context,next){
    if(specifier==='electron'&&context.parentURL===searchModule)return {url:modules.electron,shortCircuit:true}
    if(context.parentURL===main&&Object.hasOwn(modules,specifier)){
      const url=modules[specifier]
      if(specifier==='node:fs/promises'){
        return {url:url+encodeURIComponent(';export {cp,lstat,readdir,rename,statfs,unlink,writeFile} from "node:fs/promises"'),shortCircuit:true}
      }
      return {url,shortCircuit:true}
    }
    return next(specifier,context)
  }})
  t.after(()=>{hooks.deregister();delete globalThis[stubKey]})

  await import(main)
  assert.equal(globalThis[stubKey].electron.app.userAgentFallback,'Mozilla/5.0 17OS/0.1.17 Chrome/150.0.0.0 Electron/43.2.0')
  assert.match(globalThis[stubKey].electron.app.userAgentFallback,/^[\x20-\x7e]+$/)
  const frame=await shown.promise
  assert.deepEqual(reads,[])
  const event={sender:frame.webContents,senderFrame:frame.webContents.mainFrame}
  const call=(name,...args)=>handlers.get(name)(event,...args)
  assert.ok((await call('os:plugin:contract')).contract)

  const left=call('os:market:catalog')
  const revoked=assert.rejects(left,/plugin view closed/)
  await loading.promise
  await call('os:market:cancel')
  continueRead.resolve()
  await revoked

  const about=await call('os:about')
  assert.match(about.version,/^[0-9]+[.][0-9]+[.][0-9]+$/)
  assert.equal(about.marketVersion,null)
  assert.equal(await call('os:market:ui'),null)
  assert.deepEqual(await call('os:dock:contributions'),[])
  await assert.rejects(call('os:market:catalog'))
  assert.deepEqual(reads.sort(),['skin-source.json','source.json'])
})

test('Route B market snapshot sanitizer bounds untrusted guest state',()=>{
  assert.equal(sanitizeSnapshot(null),null)
  assert.equal(sanitizeSnapshot([]),null)
  const snap=sanitizeSnapshot({
    marketKind:'skin',
    pluginTab:'community',
    skinTab:'mine',
    tab:'mine',
    licenseFilter:'open-source',
    query:'a'.repeat(300),
    urlDrawerOpen:1,
    pendingUrl:'https://example.com/'+'x'.repeat(600),
    selectedDetail:{scope:'official',packageId:'shiqi.skin.warm',extra:'dropped'},
    historyOpen:true,
    scrollTop:284.7,
  })
  assert.equal(snap.marketKind,'skin')
  assert.equal(snap.pluginTab,'community')
  assert.equal(snap.skinTab,'mine')
  assert.equal(snap.tab,'mine')
  assert.equal(snap.licenseFilter,'open-source')
  assert.equal(snap.query.length,120)
  assert.equal(snap.pendingUrl.length,512)
  assert.deepEqual(snap.selectedDetail,{scope:'official',packageId:'shiqi.skin.warm'})
  assert.equal(snap.historyOpen,true)
  assert.equal(snap.scrollTop,285)
})
