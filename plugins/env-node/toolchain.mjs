import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync,readdirSync} from 'node:fs'
import {chmod,mkdir,readFile,realpath,rename,rm,stat,writeFile} from 'node:fs/promises'
import {delimiter,dirname,join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {ToolchainJobs,replaceToolchain,stageDownload,stageSeed,writeShim} from '../env-support/managed-toolchain.mjs'
import {
  DEFAULT_PORTABLE_NODE_VERSION,
  LOCKED_BUILTIN_NPM_SPEC,
  LOCKED_PORTABLE_NODE_SHA256,
  NODE_DOWNLOAD_MIRRORS,
  NPM_REGISTRY_PRESETS,
  envNodeText,
} from './index.mjs'

const execFileAsync=promisify(execFile)
const MAX_PORTABLE_NODE_BYTES=180*1024*1024
const MAX_BUILTIN_NPM_BYTES=24*1024*1024

const STRIP_HOST_NPM_KEYS=Object.freeze([
  'NPM_CONFIG_CACHE',
  'NPM_CONFIG_GLOBALCONFIG',
  'NPM_CONFIG_PREFIX',
  'NPM_CONFIG_USERCONFIG',
  'NVM_BIN',
  'VOLTA_SHIM',
  'npm_config_cache',
  'npm_config_globalconfig',
  'npm_config_prefix',
  'npm_config_userconfig',
])

const PROXY_ENV_KEYS=Object.freeze([
  'ALL_PROXY','HTTPS_PROXY','HTTP_PROXY',
  'all_proxy','https_proxy','http_proxy',
])

function isValidProxyEndpoint(val){
  const s=String(val||'').trim()
  if(!s)return false
  try{
    const u=new URL(s)
    return ['http:','https:','socks:','socks4:','socks4a:','socks5:','socks5h:'].includes(u.protocol)&&Boolean(u.hostname)
  }catch{
    return false
  }
}

function sanitizeNodeOptionsValue(raw){
  const s=String(raw||'').trim()
  if(!s)return ''
  const tokens=s.split(/\s+/).filter(Boolean)
  const safe=[]
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i]
    if(t==='-r'||t==='--require'||t==='--import'||t==='--loader'||t==='--experimental-loader'){
      i+=1
      continue
    }
    if(/^(?:--require=|--import=|--loader=|--experimental-loader=|--inspect\b)/.test(t)){
      continue
    }
    safe.push(t)
  }
  return safe.join(' ')
}

/**
 * Sanitizes host process environment for Node / npm / Agent CLI execution (modeled on InkNexus 17 runtime-env.ts):
 * strips polluted host npm prefix/userconfig/globalconfig, unsafe NODE_OPTIONS hooks, and malformed proxy values.
 */
export function sanitizeNodeExecutionEnv(baseEnv={},extraEnv={},{keepElectronRunAsNode=false}={}){
  const clean={...baseEnv}
  for(const k of STRIP_HOST_NPM_KEYS){
    delete clean[k]
  }
  for(const pk of PROXY_ENV_KEYS){
    if(Object.hasOwn(clean,pk)&&!isValidProxyEndpoint(clean[pk])){
      delete clean[pk]
    }
  }
  if(Object.hasOwn(clean,'NODE_OPTIONS')){
    const filtered=sanitizeNodeOptionsValue(clean.NODE_OPTIONS)
    if(filtered)clean.NODE_OPTIONS=filtered
    else delete clean.NODE_OPTIONS
  }
  if(keepElectronRunAsNode){
    clean.ELECTRON_RUN_AS_NODE='1'
  }else{
    delete clean.ELECTRON_RUN_AS_NODE
  }
  return {...clean,...extraEnv}
}

function isPlainObject(v){
  return Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
}

export function parseSemverTuple(ver){
  const m=/^v?(\d+)\.(\d+)\.(\d+)/.exec(String(ver||'').trim())
  return m?[Number(m[1]),Number(m[2]),Number(m[3])]:[0,0,0]
}

export function parseSemverMajor(ver){
  return parseSemverTuple(ver)[0]
}

function compareSemverDesc(a,b){
  const ta=parseSemverTuple(a)
  const tb=parseSemverTuple(b)
  return (tb[0]-ta[0])||(tb[1]-ta[1])||(tb[2]-ta[2])
}

export function resolvePortableNodeArchiveSpec({
  version=DEFAULT_PORTABLE_NODE_VERSION,
  platform=process.platform,
  arch=process.arch,
}={}){
  const ver=String(version||'').startsWith('v')?String(version).trim():`v${String(version||'').trim()}`
  if(!/^v\d+\.\d+\.\d+$/.test(ver)){
    throw Error(`invalid node version: ${version}`)
  }
  if(platform==='win32'&&(arch==='x64'||arch==='arm64')){
    const folder=`node-${ver}-win-${arch}`
    return {version:ver,folder,fileName:`${folder}.zip`,format:'zip',platform,arch}
  }
  if(platform==='darwin'&&(arch==='arm64'||arch==='x64')){
    const folder=`node-${ver}-darwin-${arch}`
    return {version:ver,folder,fileName:`${folder}.tar.gz`,format:'tar.gz',platform,arch}
  }
  if(platform==='linux'&&(arch==='x64'||arch==='arm64')){
    const folder=`node-${ver}-linux-${arch}`
    return {version:ver,folder,fileName:`${folder}.tar.gz`,format:'tar.gz',platform,arch}
  }
  throw Error(envNodeText('err.unsupportedPlatform',{target:`${platform}-${arch}`}))
}

export function parseShaSums256(shasumsText,targetFileName){
  const lines=String(shasumsText||'').split(/\r?\n/)
  for(const raw of lines){
    const line=raw.trim()
    if(!line)continue
    const m=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line)
    if(m&&m[2].trim()===targetFileName){
      return m[1].toLowerCase()
    }
  }
  return null
}

function listVersionSubdirs(parentDir,subSuffix='',limit=6){
  if(!parentDir||!existsSync(parentDir))return []
  try{
    const names=readdirSync(parentDir,{withFileTypes:true})
      .filter(d=>d.isDirectory()||d.isSymbolicLink())
      .map(d=>d.name)
      .filter(n=>/^v?\d+\.\d+/.test(n))
      .sort(compareSemverDesc)
      .slice(0,limit)
    return names.map(name=>subSuffix?join(parentDir,name,subSuffix):join(parentDir,name))
  }catch{
    return []
  }
}

function defaultConfig(){
  return {
    schema:'s17.env.node/1',
    preferredSource:'auto', // 'auto' | 'portable' | 'system' | 'custom'
    autoInstallMissing:true,
    customNodeDir:'',
    registryPreset:'npmmirror', // 'npmmirror' | 'tencent' | 'official' | 'custom'
    customRegistryUrl:'',
    downloadMirror:'npmmirror', // 'npmmirror' | 'official'
    targetVersion:DEFAULT_PORTABLE_NODE_VERSION,
  }
}

function validHttpUrl(value){
  try{
    const u=new URL(String(value||'').trim())
    return u.protocol==='https:'||u.protocol==='http:'
  }catch{
    return false
  }
}

export class NodeToolchainManager {
  #dataDir
  #configPath
  #portableRoot
  #builtinNpmRoot
  #shimsDir
  #isolatedHomeDir
  #isolatedNpmrcPath
  #npmCacheDir
  #globalPrefixDir
  #downloadsDir
  #hostExecPath
  #hostNodeVersion
  #platform
  #arch
  #env
  #probeExec
  #fetcher
  #extractor
  #autoProvisionOnDetect
  #config=defaultConfig()
  #cachedScan=null
  #jobs=new ToolchainJobs()
  #portableDigests
  #builtinNpmSpec
  #shimWrite=Promise.resolve()
  #shimIdentity
  #manualRemovedInSession=false
  #provisioning={
    active:false,
    phase:'idle',
    mirrorId:'',
    targetVersion:'',
    bytesDownloaded:0,
    totalBytes:0,
    percent:0,
    lastError:'',
  }

  constructor({
    dataDir,
    platform=process.platform,
    arch=process.arch,
    env=process.env,
    hostExecPath='',
    hostNodeVersion='',
    probeExec=null,
    fetcher=globalThis.fetch,
    extractor=null,
    autoProvisionOnDetect=false,
    portableDigests=LOCKED_PORTABLE_NODE_SHA256,
    builtinNpmSpec=LOCKED_BUILTIN_NPM_SPEC,
  }){
    this.#dataDir=resolve(dataDir)
    this.#configPath=join(this.#dataDir,'env-node-v1.json')
    this.#portableRoot=join(this.#dataDir,'portable')
    this.#builtinNpmRoot=join(this.#dataDir,'builtin-npm')
    this.#shimsDir=join(this.#dataDir,'shims')
    this.#isolatedHomeDir=join(this.#dataDir,'isolated-home')
    this.#isolatedNpmrcPath=join(this.#isolatedHomeDir,'.npmrc')
    this.#npmCacheDir=join(this.#dataDir,'npm-cache')
    this.#globalPrefixDir=join(this.#dataDir,'global-packages')
    this.#downloadsDir=join(this.#dataDir,'downloads')
    this.#hostExecPath=typeof hostExecPath==='string'?hostExecPath.trim():''
    this.#hostNodeVersion=typeof hostNodeVersion==='string'?hostNodeVersion.trim():''
    this.#platform=platform
    this.#arch=arch
    this.#env=env
    this.#probeExec=probeExec
    this.#fetcher=fetcher
    this.#extractor=extractor
    this.#portableDigests=portableDigests
    this.#builtinNpmSpec=builtinNpmSpec
    this.#autoProvisionOnDetect=Boolean(autoProvisionOnDetect)
  }

  static async open(opts){
    const mgr=new NodeToolchainManager(opts)
    await mgr.#loadConfig()
    return mgr
  }

  async #loadConfig(){
    await mkdir(this.#dataDir,{recursive:true})
    try{
      const raw=JSON.parse(await readFile(this.#configPath,'utf8'))
      if(isPlainObject(raw)){
        const base=defaultConfig()
        if(['auto','portable','system','custom'].includes(raw.preferredSource))base.preferredSource=raw.preferredSource
        if(typeof raw.autoInstallMissing==='boolean')base.autoInstallMissing=raw.autoInstallMissing
        if(typeof raw.customNodeDir==='string')base.customNodeDir=raw.customNodeDir.trim()
        if(['npmmirror','huawei','tencent','official','custom'].includes(raw.registryPreset))base.registryPreset=raw.registryPreset
        if(typeof raw.customRegistryUrl==='string')base.customRegistryUrl=raw.customRegistryUrl.trim()
        if(NODE_DOWNLOAD_MIRRORS.some(m=>m.id===raw.downloadMirror))base.downloadMirror=raw.downloadMirror
        this.#config=base
      }
    }catch{}
  }

  async #saveConfig(){
    await mkdir(this.#dataDir,{recursive:true})
    const tmp=join(this.#dataDir,`.env-node-${randomUUID()}.tmp`)
    await writeFile(tmp,JSON.stringify(this.#config,null,2)+'\n','utf8')
    await rename(tmp,this.#configPath)
  }

  activeRegistryUrl(){
    if(this.#config.registryPreset==='custom'&&validHttpUrl(this.#config.customRegistryUrl)){
      return this.#config.customRegistryUrl.trim()
    }
    const found=NPM_REGISTRY_PRESETS.find(p=>p.id===this.#config.registryPreset)||NPM_REGISTRY_PRESETS[0]
    return found.url
  }

  async #runProbe(binPath,args,extraEnv={},{keepElectronRunAsNode=false}={}){
    if(typeof this.#probeExec==='function'){
      return this.#probeExec(binPath,args,extraEnv)
    }
    const cleanEnv=sanitizeNodeExecutionEnv(this.#env,extraEnv,{keepElectronRunAsNode})
    const {stdout}=await execFileAsync(binPath,args,{
      timeout:4500,
      maxBuffer:256*1024,
      windowsHide:true,
      env:cleanEnv,
    })
    return String(stdout||'').trim()
  }

  #candidateExecutableNames(){
    return this.#platform==='win32'
      ?{node:'node.exe',npm:'npm.cmd',npx:'npx.cmd'}
      :{node:'node',npm:'npm',npx:'npx'}
  }

  #resolveNpmCliJs(dirPath){
    const candidates=this.#platform==='win32'
      ?[
          join(dirPath,'node_modules','npm','bin','npm-cli.js'),
          join(dirname(dirPath),'node_modules','npm','bin','npm-cli.js'),
        ]
      :[
          join(dirname(dirPath),'lib','node_modules','npm','bin','npm-cli.js'),
          join(dirPath,'node_modules','npm','bin','npm-cli.js'),
        ]
    return candidates.find(p=>existsSync(p))||''
  }

  #resolveNpxCliJs(dirPath){
    const candidates=this.#platform==='win32'
      ?[
          join(dirPath,'node_modules','npm','bin','npx-cli.js'),
          join(dirname(dirPath),'node_modules','npm','bin','npx-cli.js'),
        ]
      :[
          join(dirname(dirPath),'lib','node_modules','npm','bin','npx-cli.js'),
          join(dirPath,'node_modules','npm','bin','npx-cli.js'),
        ]
    return candidates.find(p=>existsSync(p))||''
  }

  async #probePackageTool(node,cli,command,binDir,keepElectronRunAsNode=false){
    const env={PATH:[binDir,this.#env.PATH||this.#env.Path||''].filter(Boolean).join(delimiter)}
    try{
      if(cli)return (await this.#runProbe(node,[cli,'--version'],env,{keepElectronRunAsNode})).trim()
      if(command&&this.#platform!=='win32')return (await this.#runProbe(command,['--version'],env)).trim()
    }catch{}
    return ''
  }

  async #inspectDirCandidate(rawDir,sourceKind){
    if(!rawDir||typeof rawDir!=='string')return null
    const names=this.#candidateExecutableNames()
    const binsDirs=this.#platform==='win32'?[rawDir]:[rawDir,join(rawDir,'bin')]
    for(const binDir of binsDirs){
      const nodePath=join(binDir,names.node)
      if(!existsSync(nodePath))continue
      try{
        const st=await stat(nodePath)
        if(!st.isFile())continue
        const nodeVer=await this.#runProbe(nodePath,['--version'])
        if(!/^v\d+\.\d+\.\d+/.test(nodeVer))continue
        const npmCliJs=this.#resolveNpmCliJs(binDir)
        const npxCliJs=this.#resolveNpxCliJs(binDir)
        const npmPath=existsSync(join(binDir,names.npm))?join(binDir,names.npm):''
        const npxPath=existsSync(join(binDir,names.npx))?join(binDir,names.npx):''
        const [npmVer,npxVer]=await Promise.all([
          this.#probePackageTool(nodePath,npmCliJs,npmPath,binDir),
          this.#probePackageTool(nodePath,npxCliJs,npxPath,binDir),
        ])
        const realNode=await realpath(nodePath).catch(()=>nodePath)
        const cleanNpmVer=npmVer.split(/\r?\n/)[0].trim()
        return {
          source:sourceKind,
          binDir,
          nodePath,
          realNode,
          npmPath,
          npxPath,
          npmCliJs,
          npxCliJs,
          nodeVersion:nodeVer.split(/\r?\n/)[0].trim(),
          npmVersion:cleanNpmVer,
          npmReady:/^\d+\.\d+/.test(cleanNpmVer),
          npxReady:/^\d+\.\d+/.test(npxVer),
          major:parseSemverMajor(nodeVer),
          meetsMinimum:parseSemverMajor(nodeVer)>=18,
          useElectronRunAsNode:false,
        }
      }catch{}
    }
    return null
  }

  async #inspectBuiltinCandidate(builtinCurrent=join(this.#builtinNpmRoot,'current')){
    if(!this.#hostExecPath||!existsSync(this.#hostExecPath))return null
    try{
      const st=await stat(this.#hostExecPath)
      if(!st.isFile())return null
      let nodeVer=this.#hostNodeVersion
      if(!/^v\d+\.\d+\.\d+/.test(nodeVer)){
        nodeVer=await this.#runProbe(this.#hostExecPath,['--version'],{},{keepElectronRunAsNode:true})
      }
      if(!/^v\d+\.\d+\.\d+/.test(nodeVer))return null

      const npmCliCandidates=[
        join(builtinCurrent,'package','bin','npm-cli.js'),
        join(builtinCurrent,'bin','npm-cli.js'),
      ]
      const npxCliCandidates=[
        join(builtinCurrent,'package','bin','npx-cli.js'),
        join(builtinCurrent,'bin','npx-cli.js'),
      ]
      const npmCliJs=npmCliCandidates.find(p=>existsSync(p))||''
      const npxCliJs=npxCliCandidates.find(p=>existsSync(p))||''
      const [npmVer,npxVer]=await Promise.all([
        this.#probePackageTool(this.#hostExecPath,npmCliJs,'',this.#shimsDir,true),
        this.#probePackageTool(this.#hostExecPath,npxCliJs,'',this.#shimsDir,true),
      ])
      const cleanNpmVer=npmVer.split(/\r?\n/)[0].trim()
      return {
        source:'builtin',
        binDir:this.#shimsDir,
        nodePath:this.#hostExecPath,
        realNode:this.#hostExecPath,
        npmPath:'',
        npxPath:'',
        npmCliJs,
        npxCliJs,
        nodeVersion:nodeVer.split(/\r?\n/)[0].trim(),
        npmVersion:cleanNpmVer,
        npmReady:/^\d+\.\d+/.test(cleanNpmVer),
        npxReady:/^\d+\.\d+/.test(npxVer),
        major:parseSemverMajor(nodeVer),
        meetsMinimum:parseSemverMajor(nodeVer)>=18,
        useElectronRunAsNode:true,
      }
    }catch{
      return null
    }
  }

  #publishShims(active,registryUrl){
    const identity=JSON.stringify([active?.nodePath,active?.npmPath,active?.npxPath,active?.npmCliJs,active?.npxCliJs,
      active?.npmReady,active?.npxReady,active?.useElectronRunAsNode,registryUrl])
    const run=this.#shimWrite.then(async()=>{
      if(this.#shimIdentity===identity)return
      await this.#materializeIsolatedShims(active,registryUrl)
      this.#shimIdentity=identity
    })
    this.#shimWrite=run.catch(()=>{})
    return run
  }

  async #materializeIsolatedShims(active,registryUrl){
    await mkdir(this.#shimsDir,{recursive:true})
    await mkdir(this.#isolatedHomeDir,{recursive:true})
    await mkdir(this.#npmCacheDir,{recursive:true})
    await mkdir(this.#globalPrefixDir,{recursive:true})

    const npmrcBody=[
      `registry=${registryUrl}`,
      `prefix=${this.#globalPrefixDir}`,
      `cache=${this.#npmCacheDir}`,
      'fund=false',
      'audit=false',
      'update-notifier=false',
    ].join('\n')+'\n'
    await writeShim(this.#isolatedNpmrcPath,npmrcBody)
    const names=this.#platform==='win32'?['node.cmd','npm.cmd','npx.cmd']:['node','npm','npx']
    const available=[active?.nodePath,active?.npmReady,active?.npxReady]
    for(let i=0;i<names.length;i++)if(!available[i])await rm(join(this.#shimsDir,names[i]),{force:true})
    if(!active?.nodePath)return

    if(this.#platform==='win32'){
      const electronLine=active.useElectronRunAsNode
        ?'set "ELECTRON_RUN_AS_NODE=1"'
        :'set "ELECTRON_RUN_AS_NODE="'
      const nodeCmd=[
        '@echo off',
        'setlocal',
        electronLine,
        'set "NODE_OPTIONS="',
        `"${active.nodePath}" %*`,
        'exit /b %errorlevel%',
      ].join('\r\n')+'\r\n'
      await writeShim(join(this.#shimsDir,'node.cmd'),nodeCmd)

      const npmEnvLines=[
        '@echo off',
        'setlocal',
        electronLine,
        'set "NODE_OPTIONS="',
        `set "NPM_CONFIG_GLOBALCONFIG=${this.#isolatedNpmrcPath}"`,
        `set "NPM_CONFIG_USERCONFIG=${this.#isolatedNpmrcPath}"`,
        `set "NPM_CONFIG_REGISTRY=${registryUrl}"`,
        `set "NPM_CONFIG_CACHE=${this.#npmCacheDir}"`,
        `set "NPM_CONFIG_PREFIX=${this.#globalPrefixDir}"`,
        'set "NO_UPDATE_NOTIFIER=1"',
      ]
      if(active.npmReady&&active.npmCliJs){
        await writeShim(
          join(this.#shimsDir,'npm.cmd'),
          [...npmEnvLines,`"${active.nodePath}" "${active.npmCliJs}" %*`,'exit /b %errorlevel%'].join('\r\n')+'\r\n',
        )
      }
      if(active.npxReady&&active.npxCliJs){
        await writeShim(
          join(this.#shimsDir,'npx.cmd'),
          [...npmEnvLines,`"${active.nodePath}" "${active.npxCliJs}" %*`,'exit /b %errorlevel%'].join('\r\n')+'\r\n',
        )
      }
    }else{
      const sq=s=>String(s).replace(/'/g,"'\\''")
      const electronLine=active.useElectronRunAsNode
        ?'export ELECTRON_RUN_AS_NODE=1'
        :'unset ELECTRON_RUN_AS_NODE'
      const nodeSh=[
        '#!/bin/sh',
        electronLine,
        'unset NODE_OPTIONS',
        `exec '${sq(active.nodePath)}' "$@"`,
      ].join('\n')+'\n'
      const nodeShim=join(this.#shimsDir,'node')
      await writeShim(nodeShim,nodeSh,0o755)

      const npmHeader=[
        '#!/bin/sh',
        electronLine,
        'unset NODE_OPTIONS npm_config_globalconfig',
        `export NPM_CONFIG_GLOBALCONFIG='${sq(this.#isolatedNpmrcPath)}'`,
        `export NPM_CONFIG_USERCONFIG='${sq(this.#isolatedNpmrcPath)}'`,
        `export NPM_CONFIG_REGISTRY='${sq(registryUrl)}'`,
        `export NPM_CONFIG_CACHE='${sq(this.#npmCacheDir)}'`,
        `export NPM_CONFIG_PREFIX='${sq(this.#globalPrefixDir)}'`,
        'export NO_UPDATE_NOTIFIER=1',
      ]
      if(active.npmReady){
        const npmExec=active.npmCliJs
          ?`exec '${sq(active.nodePath)}' '${sq(active.npmCliJs)}' "$@"`
          :`exec '${sq(active.npmPath)}' "$@"`
        const npmShim=join(this.#shimsDir,'npm')
        await writeShim(npmShim,[...npmHeader,npmExec].join('\n')+'\n',0o755)
      }
      if(active.npxReady){
        const npxExec=active.npxCliJs
          ?`exec '${sq(active.nodePath)}' '${sq(active.npxCliJs)}' "$@"`
          :`exec '${sq(active.npxPath)}' "$@"`
        const npxShim=join(this.#shimsDir,'npx')
        await writeShim(npxShim,[...npmHeader,npxExec].join('\n')+'\n',0o755)
      }
    }
  }

  /**
   * Cross-OS deep search directories covering Windows, macOS, and Linux — including GUI Electron launches
   * that do not inherit shell login `PATH` (nvm, fnm, Volta, mise, asdf, Homebrew, MacPorts, Nix, Snap, Scoop).
   */
  #collectSystemSearchDirs(){
    const dirs=[]
    const add=p=>{if(p&&typeof p==='string'&&p.trim())dirs.push(p.trim())}
    const addAll=arr=>{for(const p of arr)add(p)}
    const pathVar=this.#env.PATH||this.#env.Path||''
    for(const seg of String(pathVar).split(delimiter))add(seg)

    if(this.#platform==='win32'){
      add(this.#env.NVM_SYMLINK)
      if(this.#env.NVM_HOME)addAll(listVersionSubdirs(this.#env.NVM_HOME))
      add(this.#env.FNM_MULTISHELL_PATH)
      if(this.#env.VOLTA_HOME)add(join(this.#env.VOLTA_HOME,'bin'))
      if(this.#env.ProgramFiles)add(join(this.#env.ProgramFiles,'nodejs'))
      if(this.#env['ProgramFiles(x86)'])add(join(this.#env['ProgramFiles(x86)'],'nodejs'))
      if(this.#env.LOCALAPPDATA){
        add(join(this.#env.LOCALAPPDATA,'Programs','nodejs'))
        addAll(listVersionSubdirs(join(this.#env.LOCALAPPDATA,'fnm','node-versions'),'installation'))
      }
      if(this.#env.APPDATA){
        addAll(listVersionSubdirs(join(this.#env.APPDATA,'nvm')))
        addAll(listVersionSubdirs(join(this.#env.APPDATA,'fnm','node-versions'),'installation'))
      }
      if(this.#env.USERPROFILE){
        add(join(this.#env.USERPROFILE,'.volta','bin'))
        add(join(this.#env.USERPROFILE,'scoop','apps','nodejs-lts','current'))
        add(join(this.#env.USERPROFILE,'scoop','apps','nodejs','current'))
        addAll(listVersionSubdirs(join(this.#env.USERPROFILE,'.local','share','mise','installs','node')))
      }
    }else{
      if(this.#platform==='darwin'){
        add('/opt/homebrew/bin')
        add('/opt/homebrew/opt/node/bin')
        add('/opt/homebrew/opt/node@22/bin')
        add('/opt/homebrew/opt/node@20/bin')
        add('/usr/local/bin')
        add('/usr/local/opt/node/bin')
        add('/opt/local/bin')
      }else{
        add('/usr/local/bin')
        add('/usr/bin')
        add('/snap/bin')
        add('/home/linuxbrew/.linuxbrew/bin')
      }
      add('/nix/var/nix/profiles/default/bin')
      addAll(listVersionSubdirs('/usr/local/n/versions/node','bin'))
      const home=this.#env.HOME||''
      if(home){
        add(join(home,'.volta','bin'))
        add(join(home,'.nix-profile','bin'))
        add(join(home,'.linuxbrew','bin'))
        add(join(home,'.local','share','fnm','aliases','default','bin'))
        add(join(home,'.fnm','aliases','default','bin'))
        if(this.#env.NVM_DIR)addAll(listVersionSubdirs(join(this.#env.NVM_DIR,'versions','node'),'bin'))
        addAll(listVersionSubdirs(join(home,'.nvm','versions','node'),'bin'))
        addAll(listVersionSubdirs(join(home,'.local','share','fnm','node-versions'),join('installation','bin')))
        addAll(listVersionSubdirs(join(home,'.fnm','node-versions'),join('installation','bin')))
        if(this.#platform==='darwin'){
          addAll(listVersionSubdirs(join(home,'Library','Application Support','fnm','node-versions'),join('installation','bin')))
        }
        addAll(listVersionSubdirs(join(home,'.local','share','mise','installs','node'),'bin'))
        addAll(listVersionSubdirs(join(home,'.asdf','installs','nodejs'),'bin'))
      }
      add('/usr/bin')
    }
    return [...new Set(dirs)]
  }

  #needsAutoProvision(snap){
    if(!this.#config.autoInstallMissing||this.#manualRemovedInSession||this.#jobs.removing)return false
    if(!snap.portable?.supported)return false
    const pref=this.#config.preferredSource
    if(pref!=='auto'&&pref!=='portable')return false
    return !snap.ready||snap.activeSource==='portable'&&snap.portable.version!==snap.portable.targetVersion
  }

  #triggerAutoProvisionInBackground(){
    if(this.#jobs.installing||this.#jobs.removing)return
    this.#provisioning={...this.#provisioning,active:true,phase:'downloading',lastError:''}
    void this.installPortable().catch(error=>{
      if(this.#provisioning.active){
        this.#provisioning={...this.#provisioning,active:false,phase:'idle',
          lastError:error?.code==='install_canceled'?'':String(error?.message||error)}
      }
    })
  }

  async detect({skipAutoTrigger=false}={}){
    const portableDir=join(this.#portableRoot,'current')
    const portableHit=await this.#inspectDirCandidate(portableDir,'portable')
    const builtinHit=await this.#inspectBuiltinCandidate()
    const customHit=this.#config.customNodeDir
      ?await this.#inspectDirCandidate(this.#config.customNodeDir,'custom')
      :null

    const seenReal=new Set()
    if(this.#hostExecPath){
      const hostReal=await realpath(this.#hostExecPath).catch(()=>this.#hostExecPath)
      seenReal.add(this.#platform==='win32'?hostReal.toLowerCase():hostReal)
    }
    const systemCandidates=[]
    for(const dir of this.#collectSystemSearchDirs()){
      if(systemCandidates.length>=12)break
      const hit=await this.#inspectDirCandidate(dir,'system')
      if(!hit)continue
      const key=this.#platform==='win32'?hit.realNode.toLowerCase():hit.realNode
      if(seenReal.has(key))continue
      seenReal.add(key)
      systemCandidates.push(hit)
    }

    this.#cachedScan={
      scannedAt:new Date().toISOString(),
      portableHit,
      builtinHit,
      customHit,
      systemCandidates,
    }
    const snap=await this.#buildSnapshot()
    if(!skipAutoTrigger&&this.#autoProvisionOnDetect&&this.#needsAutoProvision(snap)){
      this.#triggerAutoProvisionInBackground()
      return this.#buildSnapshot()
    }
    return snap
  }

  async describe(){
    if(!this.#cachedScan)return this.detect()
    const snap=await this.#buildSnapshot()
    if(this.#autoProvisionOnDetect&&this.#needsAutoProvision(snap)&&!this.#provisioning.lastError){
      this.#triggerAutoProvisionInBackground()
      return this.#buildSnapshot()
    }
    return snap
  }

  async #buildSnapshot(){
    const {portableHit,builtinHit,customHit,systemCandidates}=this.#cachedScan
    const healthy=c=>c?.meetsMinimum&&c.npmReady&&c.npxReady
    const qualifiedSystem=systemCandidates.find(healthy)||null
    const bestSystem=qualifiedSystem||systemCandidates.find(c=>c.meetsMinimum)||systemCandidates[0]||null
    const builtinFull=healthy(builtinHit)?builtinHit:null
    const builtinNodeOnly=builtinHit?.meetsMinimum?builtinHit:null

    let active=null
    const pref=this.#config.preferredSource
    if(pref==='custom'){
      active=customHit
    }else if(pref==='portable'){
      active=portableHit||builtinFull
    }else if(pref==='system'){
      active=bestSystem
    }else{
      // 'auto': prefer healthy system Node >= 18 + working npm (wrapped in isolated shims/.npmrc),
      // else app-internal portable, else host builtin kernel + builtin-npm, else custom, else host builtin node-only, else any system
      active=qualifiedSystem||(healthy(portableHit)?portableHit:null)||builtinFull||(healthy(customHit)?customHit:null)||portableHit||customHit||builtinNodeOnly||bestSystem
    }

    let portableSupported=true
    try{
      resolvePortableNodeArchiveSpec({version:this.#config.targetVersion,platform:this.#platform,arch:this.#arch})
    }catch{
      portableSupported=false
    }

    const registryUrl=this.activeRegistryUrl()
    const nodeReady=Boolean(active?.nodePath&&active.meetsMinimum)
    await this.#publishShims(nodeReady?active:null,registryUrl)

    const globalBinDir=this.#platform==='win32'?this.#globalPrefixDir:join(this.#globalPrefixDir,'bin')
    const prependDirs=nodeReady?[...new Set([this.#shimsDir,globalBinDir,...(active?.binDir?[active.binDir]:[])])]:[]

    return {
      ready:Boolean(healthy(active)),
      nodeReady,
      npxReady:Boolean(active?.npxReady),
      meetsMinimum:Boolean(active?.meetsMinimum),
      npmReady:Boolean(active?.npmReady),
      useElectronRunAsNode:Boolean(active?.useElectronRunAsNode),
      activeSource:active?.source||'none',
      nodePath:active?.nodePath||'',
      npmPath:active?.npmPath||'',
      npxPath:active?.npxPath||'',
      npmCliJs:active?.npmCliJs||'',
      npxCliJs:active?.npxCliJs||'',
      binDir:active?.binDir||'',
      shimsDir:this.#shimsDir,
      isolatedHomeDir:this.#isolatedHomeDir,
      isolatedNpmrcPath:this.#isolatedNpmrcPath,
      nodeVersion:active?.nodeVersion||'',
      npmVersion:active?.npmVersion||'',
      registryUrl,
      globalPrefixDir:this.#globalPrefixDir,
      globalBinDir,
      npmCacheDir:this.#npmCacheDir,
      envPatch:{
        PATH_PREPEND:prependDirs.join(delimiter),
        NPM_CONFIG_GLOBALCONFIG:this.#isolatedNpmrcPath,
        NPM_CONFIG_USERCONFIG:this.#isolatedNpmrcPath,
        NPM_CONFIG_REGISTRY:registryUrl,
        NPM_CONFIG_CACHE:this.#npmCacheDir,
        NPM_CONFIG_PREFIX:this.#globalPrefixDir,
        ...(active?.useElectronRunAsNode?{ELECTRON_RUN_AS_NODE:'1'}:{}),
      },
      portable:{
        supported:portableSupported,
        installed:Boolean(portableHit),
        version:portableHit?.nodeVersion||'',
        dir:join(this.#portableRoot,'current'),
        targetVersion:this.#config.targetVersion,
      },
      builtin:{
        available:Boolean(builtinHit),
        npmInstalled:Boolean(builtinHit?.npmReady),
        version:builtinHit?.nodeVersion||'',
      },
      provisioning:{...this.#provisioning},
      systemCandidates:systemCandidates.map(c=>({
        binDir:c.binDir,
        nodePath:c.nodePath,
        nodeVersion:c.nodeVersion,
        npmVersion:c.npmVersion,
        npmReady:c.npmReady,
        meetsMinimum:c.meetsMinimum,
      })),
      config:{...this.#config},
      platform:this.#platform,
      arch:this.#arch,
      scannedAt:this.#cachedScan.scannedAt,
    }
  }

  /**
   * Ensures a usable Node.js (>= v18) + npm runtime is available:
   * - If healthy system or app-internal environment (with working npm) is ready, returns immediately (0 download);
   * - Otherwise automatically installs into the app-internal environment (offline seed -> 5 mirrors -> host builtin kernel fallback)!
   */
  async ensureReady({allowAutoInstall=true}={}){
    if(!this.#cachedScan)await this.detect({skipAutoTrigger:true})
    const snap=await this.#buildSnapshot()
    if(this.#config.preferredSource==='system'||this.#config.preferredSource==='custom')return snap
    if(snap.ready&&(snap.activeSource!=='portable'||snap.portable.version===snap.portable.targetVersion))return snap
    if(!allowAutoInstall||this.#manualRemovedInSession||this.#jobs.removing||!snap.portable?.supported||!this.#config.autoInstallMissing)return snap
    return this.installPortable()
  }

  async configure(patch={}){
    if(!isPlainObject(patch))return this.describe()
    if(['auto','portable','system','custom'].includes(patch.preferredSource)){
      this.#config.preferredSource=patch.preferredSource
      if(patch.preferredSource==='auto'||patch.preferredSource==='portable'){
        this.#manualRemovedInSession=false
        this.#provisioning.lastError=''
      }
    }
    if(typeof patch.autoInstallMissing==='boolean'){
      this.#config.autoInstallMissing=patch.autoInstallMissing
      if(patch.autoInstallMissing){
        this.#manualRemovedInSession=false
        this.#provisioning.lastError=''
      }
    }
    if(typeof patch.customNodeDir==='string'){
      this.#config.customNodeDir=patch.customNodeDir.trim()
    }
    if(['npmmirror','huawei','tencent','official','custom'].includes(patch.registryPreset)){
      this.#config.registryPreset=patch.registryPreset
    }
    if(typeof patch.customRegistryUrl==='string'){
      const trimmed=patch.customRegistryUrl.trim()
      if(trimmed&&!validHttpUrl(trimmed))throw Error(envNodeText('err.invalidRegistry'))
      this.#config.customRegistryUrl=trimmed
    }
    if(NODE_DOWNLOAD_MIRRORS.some(m=>m.id===patch.downloadMirror)){
      this.#config.downloadMirror=patch.downloadMirror
    }
    await this.#saveConfig()
    return this.detect()
  }

  async verifyActive(){
    const snap=await this.describe()
    if(!snap.nodeReady)throw Error(envNodeText('err.toolchainMissing'))
    const keepElectronRunAsNode=snap.useElectronRunAsNode
    const nodeVersion=await this.#runProbe(snap.nodePath,['--version'],{},{keepElectronRunAsNode})
    const [npmVersion,npxVersion]=await Promise.all([
      this.#probePackageTool(snap.nodePath,snap.npmCliJs,snap.npmPath,snap.binDir,keepElectronRunAsNode),
      this.#probePackageTool(snap.nodePath,snap.npxCliJs,snap.npxPath,snap.binDir,keepElectronRunAsNode),
    ])
    if(parseSemverMajor(nodeVersion)<18||!/^\d+\.\d+/.test(npmVersion)||!/^\d+\.\d+/.test(npxVersion)){
      throw Error(envNodeText('err.toolchainMissing'))
    }
    return {ok:true,nodeVersion,npmVersion,npxVersion,nodePath:snap.nodePath,shimsDir:snap.shimsDir,registryUrl:snap.registryUrl}
  }

  async #extractArchiveCrossPlatform(archivePath,stageDir,spec,signal){
    if(typeof this.#extractor==='function'){
      await this.#extractor({archivePath,stageDir,spec})
      return
    }
    if(this.#platform==='win32'&&spec.format==='zip'){
      // Explicitly prefer Windows built-in bsdtar (`System32\tar.exe`) over Git/MinGW GNU `tar` (which fails on `.zip`),
      // and fall back to PowerShell `Expand-Archive` if `System32\tar.exe` is absent.
      const sysRoot=this.#env.SystemRoot||this.#env.WINDIR||'C:\\Windows'
      const winTar=join(sysRoot,'System32','tar.exe')
      try{
        await execFileAsync(existsSync(winTar)?winTar:'tar',['-xf',archivePath,'-C',stageDir],{
          signal,
          timeout:90_000,
          windowsHide:true,
        })
        return
      }catch{
        signal.throwIfAborted()
        const psBin=join(sysRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
        await execFileAsync(existsSync(psBin)?psBin:'powershell.exe',[
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Expand-Archive -LiteralPath $env:S17_ZIP_SRC -DestinationPath $env:S17_ZIP_DST -Force',
        ],{
          signal,
          timeout:110_000,
          windowsHide:true,
          env:{...this.#env,S17_ZIP_SRC:archivePath,S17_ZIP_DST:stageDir},
        })
        return
      }
    }
    const posixTar=existsSync('/usr/bin/tar')?'/usr/bin/tar':'tar'
    const tarFlags=spec.format==='tar.gz'?['-xzf',archivePath,'-C',stageDir]:['-xf',archivePath,'-C',stageDir]
    await execFileAsync(posixTar,tarFlags,{
      signal,
      timeout:90_000,
      windowsHide:true,
    })
  }

  installPortable(){
    return this.#jobs.start(signal=>{
      this.#manualRemovedInSession=false
      return this.#performInstallPortable(signal)
    })
  }

  async cancelInstall(){
    this.#manualRemovedInSession=true
    await this.#jobs.cancel()
    return this.#cachedScan?this.#buildSnapshot():this.detect({skipAutoTrigger:true})
  }

  #collectOfflineSeedDirs(){
    const dirs=[]
    const add=p=>{if(typeof p==='string'&&p.trim())dirs.push(resolve(p.trim()))}
    add(this.#env.S17_OFFLINE_SEED_DIR)
    add(join(this.#dataDir,'seed'))
    if(this.#hostExecPath){
      const hostDir=dirname(this.#hostExecPath)
      add(join(hostDir,'seed'))
      add(join(hostDir,'resources','seed'))
    }
    return [...new Set(dirs)]
  }

  async #bootstrapBuiltinNpm(signal){
    if(!this.#hostExecPath||!existsSync(this.#hostExecPath)){
      throw Error('host builtin node executable unavailable')
    }
    await mkdir(this.#downloadsDir,{recursive:true})
    await mkdir(this.#builtinNpmRoot,{recursive:true})

    const token=randomUUID()
    const tgzPath=join(this.#downloadsDir,`${token}-${this.#builtinNpmSpec.fileName}`)
    const stageDir=join(this.#builtinNpmRoot,`stage-${token}`)
    const currentDir=join(this.#builtinNpmRoot,'current')
    const backupDir=join(this.#builtinNpmRoot,`prev-${token}`)

    this.#provisioning.phase='builtin-npm'
    this.#provisioning.mirrorId='builtin-kernel'
    this.#provisioning.percent=0

    try{
      const spec=this.#builtinNpmSpec
      const options=this.#downloadOptions('sha512','base64',spec.sha512Base64,MAX_BUILTIN_NPM_BYTES,signal)
      const seeds=this.#collectOfflineSeedDirs().map(dir=>join(dir,spec.fileName))
      if(!await stageSeed(seeds,tgzPath,options)){
        const urls=NPM_REGISTRY_PRESETS.map(p=>p.url)
          .map(url=>new URL('npm/-/'+spec.fileName,url.endsWith('/')?url:url+'/').href)
          .filter(url=>url.startsWith('https://'))
        await this.#downloadArchive([...new Set(urls)].map(url=>({id:'builtin-npm',url})),tgzPath,options)
      }
      await mkdir(stageDir,{recursive:true})
      await this.#extractArchiveCrossPlatform(tgzPath,stageDir,{
        version:`v${spec.version}`,folder:'package',fileName:spec.fileName,format:'tar.gz',
      },signal)
      const verify=async dir=>{
        const found=await this.#inspectBuiltinCandidate(dir)
        if(!found?.npmReady||!found.npxReady||found.npmVersion!==spec.version)throw Error('builtin npm and npx failed verification')
        return found
      }
      const verifiedBuiltin=await verify(stageDir)
      await replaceToolchain(stageDir,currentDir,backupDir,signal,verify)
      this.#shimIdentity=undefined
      this.#provisioning={
        active:false,
        phase:'idle',
        mirrorId:'',
        targetVersion:verifiedBuiltin.nodeVersion,
        bytesDownloaded:0,
        totalBytes:0,
        percent:100,
        lastError:'',
      }
      return this.detect({skipAutoTrigger:true})
    }finally{
      await rm(tgzPath,{force:true}).catch(()=>{})
      await rm(stageDir,{recursive:true,force:true}).catch(()=>{})
    }
  }

  #downloadOptions(algorithm,encoding,expected,limit,signal){
    return {algorithm,encoding,expected,limit,signal,onProgress:({bytesDownloaded,totalBytes})=>{
      this.#provisioning.bytesDownloaded=bytesDownloaded
      this.#provisioning.totalBytes=totalBytes
      this.#provisioning.percent=totalBytes>0?Math.min(99,Math.round((bytesDownloaded/totalBytes)*100)):0
    }}
  }

  async #downloadArchive(sources,archivePath,options){
    let lastError
    let mismatch
    for(const {id,url} of sources){
      options.signal.throwIfAborted()
      this.#provisioning.mirrorId=id
      try{
        await stageDownload(this.#fetcher,url,archivePath,options)
        return
      }catch(error){
        if(error?.code==='sha256_mismatch')mismatch=error
        lastError=error
      }
    }
    options.signal.throwIfAborted()
    throw mismatch??lastError??Error('toolchain download sources unavailable')
  }

  async #performInstallPortable(signal){
    const version=this.#config.targetVersion
    const spec=resolvePortableNodeArchiveSpec({version,platform:this.#platform,arch:this.#arch})
    const expected=this.#portableDigests[spec.fileName]
    if(!expected)throw Error('portable Node.js has no trusted digest for this target')
    const primaryId=this.#config.downloadMirror||'npmmirror'
    const orderedMirrors=[
      ...NODE_DOWNLOAD_MIRRORS.filter(m=>m.id===primaryId),
      ...NODE_DOWNLOAD_MIRRORS.filter(m=>m.id!==primaryId),
    ]

    await mkdir(this.#downloadsDir,{recursive:true})
    await mkdir(this.#portableRoot,{recursive:true})

    const token=randomUUID()
    const archivePath=join(this.#downloadsDir,`${token}-${spec.fileName}`)
    const stageDir=join(this.#portableRoot,`stage-${token}`)
    const currentDir=join(this.#portableRoot,'current')
    const backupDir=join(this.#portableRoot,`prev-${token}`)

    this.#provisioning={
      active:true,
      phase:'downloading',
      mirrorId:orderedMirrors[0]?.id||primaryId,
      targetVersion:spec.version,
      bytesDownloaded:0,
      totalBytes:0,
      percent:0,
      lastError:'',
    }

    try{
      const options=this.#downloadOptions('sha256','hex',expected,MAX_PORTABLE_NODE_BYTES,signal)
      const seeds=this.#collectOfflineSeedDirs().map(dir=>join(dir,spec.fileName))
      if(await stageSeed(seeds,archivePath,options)){
        this.#provisioning.mirrorId='seed'
        this.#provisioning.phase='seed'
      }else{
        try{
          const sources=orderedMirrors.map(mirror=>({
            id:mirror.id,url:`${mirror.baseUrl}/${spec.version}/${spec.fileName}`,
          }))
          await this.#downloadArchive(sources,archivePath,options)
        }catch(error){
          signal.throwIfAborted()
          if(error?.code==='sha256_mismatch'||!this.#hostExecPath)throw error
          return await this.#bootstrapBuiltinNpm(signal)
        }
      }

      if(this.#provisioning.phase!=='seed'){
        this.#provisioning.phase='extracting'
      }
      this.#provisioning.percent=100
      await mkdir(stageDir,{recursive:true})
      await this.#extractArchiveCrossPlatform(archivePath,stageDir,spec,signal)

      const extractedInner=join(stageDir,spec.folder)
      const payloadDir=existsSync(extractedInner)?extractedInner:stageDir
      if(this.#platform!=='win32'){
        for(const rel of [join('bin','node'),join('bin','npm'),join('bin','npx'),'node']){
          const full=join(payloadDir,rel)
          if(existsSync(full))await chmod(full,0o755).catch(()=>{})
        }
      }
      const verify=async dir=>{
        const found=await this.#inspectDirCandidate(dir,'portable')
        if(!found?.meetsMinimum||found.nodeVersion!==spec.version||!found.npmReady||!found.npxReady){
          throw Error('portable Node.js version or required npm and npx failed verification')
        }
      }
      await verify(payloadDir)
      await replaceToolchain(payloadDir,currentDir,backupDir,signal,verify)
      this.#shimIdentity=undefined
      this.#provisioning={
        active:false,
        phase:'idle',
        mirrorId:'',
        targetVersion:spec.version,
        bytesDownloaded:0,
        totalBytes:0,
        percent:100,
        lastError:'',
      }
      return this.detect({skipAutoTrigger:true})
    }catch(err){
      this.#provisioning={
        active:false,
        phase:'idle',
        mirrorId:'',
        targetVersion:spec.version,
        bytesDownloaded:0,
        totalBytes:0,
        percent:0,
        lastError:err?.code==='install_canceled'?'':String(err?.message||err),
      }
      throw err
    }finally{
      await rm(archivePath,{force:true}).catch(()=>{})
      await rm(stageDir,{recursive:true,force:true}).catch(()=>{})
    }
  }

  removePortable(){
    this.#manualRemovedInSession=true
    return this.#jobs.remove(async()=>{
      await rm(join(this.#portableRoot,'current'),{recursive:true,force:true})
      await rm(join(this.#builtinNpmRoot,'current'),{recursive:true,force:true})
      if(this.#config.preferredSource==='portable')this.#config.preferredSource='auto'
      this.#config.autoInstallMissing=false
      await this.#saveConfig()
      this.#shimIdentity=undefined
      return this.detect({skipAutoTrigger:true})
    })
  }

  async runNpm({args=[],cwd,timeoutMs=90_000}={}){
    if(!Array.isArray(args)||args.length===0||args.some(a=>typeof a!=='string'||a.length>512)){
      throw Error('invalid npm arguments')
    }
    // Automatically detect & install portable Node.js if machine lacks Node.js!
    const snap=await this.ensureReady({allowAutoInstall:true})
    if(!snap.nodeReady||!snap.npmReady)throw Error(envNodeText('err.toolchainMissing'))

    await mkdir(this.#npmCacheDir,{recursive:true})
    await mkdir(this.#globalPrefixDir,{recursive:true})

    const env=sanitizeNodeExecutionEnv(
      this.#env,
      {
        PATH:`${snap.envPatch.PATH_PREPEND}${delimiter}${this.#env.PATH||this.#env.Path||''}`,
        NPM_CONFIG_GLOBALCONFIG:this.#isolatedNpmrcPath,
        NPM_CONFIG_USERCONFIG:this.#isolatedNpmrcPath,
        npm_config_userconfig:this.#isolatedNpmrcPath,
        NPM_CONFIG_REGISTRY:snap.registryUrl,
        npm_config_registry:snap.registryUrl,
        NPM_CONFIG_CACHE:this.#npmCacheDir,
        npm_config_cache:this.#npmCacheDir,
        NPM_CONFIG_PREFIX:this.#globalPrefixDir,
        npm_config_prefix:this.#globalPrefixDir,
        NO_UPDATE_NOTIFIER:'1',
        NPM_CONFIG_FUND:'false',
        NPM_CONFIG_AUDIT:'false',
      },
      {keepElectronRunAsNode:Boolean(snap.useElectronRunAsNode)},
    )

    const execBin=snap.npmCliJs?snap.nodePath:(snap.npmPath||snap.nodePath)
    const execArgs=snap.npmCliJs?[snap.npmCliJs,...args]:args
    const {stdout,stderr}=await execFileAsync(execBin,execArgs,{
      cwd:cwd&&existsSync(cwd)?cwd:this.#dataDir,
      timeout:Math.max(1000,Math.min(115_000,Number(timeoutMs)||90_000)),
      maxBuffer:2*1024*1024,
      windowsHide:true,
      env,
    })
    return {
      ok:true,
      stdout:String(stdout||''),
      stderr:String(stderr||''),
      registryUrl:snap.registryUrl,
      globalBinDir:snap.globalBinDir,
    }
  }
}
