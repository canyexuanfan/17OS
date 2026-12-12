import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {chmod,mkdir,readFile,realpath,rename,rm,stat,writeFile} from 'node:fs/promises'
import {delimiter,dirname,join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {ToolchainJobs,replaceToolchain,stageDownload,stageSeed,writeShim} from '../env-support/managed-toolchain.mjs'
import {GIT_DOWNLOAD_MIRRORS,PORTABLE_GIT_RELEASES,envGitText} from './index.mjs'

const execFileAsync=promisify(execFile)
const MAX_PORTABLE_GIT_BYTES=180*1024*1024

const STRIP_HOST_GIT_KEYS=Object.freeze([
  'ELECTRON_RUN_AS_NODE',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_ASKPASS',
  'GIT_CEILING_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_SYSTEM',
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PAGER',
  'GIT_PREFIX',
  'GIT_WORK_TREE',
  'PAGER',
  'SSH_ASKPASS',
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

/**
 * Sanitizes host process environment for Git / Bash execution (modeled on InkNexus 17 runtime-env.ts):
 * strips leaked repo-override variables, interactive askpass/pagers, ELECTRON_RUN_AS_NODE, and broken proxy strings.
 */
export function sanitizeGitExecutionEnv(baseEnv={},extraEnv={}){
  const clean={...baseEnv}
  for(const k of STRIP_HOST_GIT_KEYS){
    delete clean[k]
  }
  for(const pk of PROXY_ENV_KEYS){
    if(Object.hasOwn(clean,pk)&&!isValidProxyEndpoint(clean[pk])){
      delete clean[pk]
    }
  }
  return {
    ...clean,
    GIT_TERMINAL_PROMPT:'0',
    GCM_INTERACTIVE:'never',
    LC_ALL:'C.UTF-8',
    ...extraEnv,
  }
}

export function parseGitSemverTuple(ver){
  const m=/(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(ver||'').trim())
  return m?[Number(m[1]),Number(m[2]),Number(m[3]||0)]:[0,0,0]
}

export function meetsMinimumGitVersion(ver){
  const [maj,min]=parseGitSemverTuple(ver)
  return maj>2||(maj===2&&min>=20)
}

function isPlainObject(v){
  return Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
}

const FORBIDDEN_GIT_FLAGS=/^(--upload-pack|--receive-pack|--exec)(?:=|$)/i
const FORBIDDEN_CONFIG_KEY=/^(core\.sshcommand|core\.fsmonitor|core\.pager|core\.editor|credential\.helper|protocol\.ext\.allow|alias\.)/i

export function assertSafeGitArgs(args){
  if(!Array.isArray(args)||args.length===0||args.length>64){
    throw Error('invalid git argument list')
  }
  for(let i=0;i<args.length;i++){
    const a=args[i]
    if(typeof a!=='string'||a.length>4096||a.includes('\0')){
      throw Error('invalid git argument token')
    }
    if(FORBIDDEN_GIT_FLAGS.test(a)||/^ext::/i.test(a)){
      throw Object.assign(Error(envGitText('err.unsafeGitArg')),{code:'unsafe_git_arg'})
    }
    if((a==='-c'||a==='--config-env')&&typeof args[i+1]==='string'){
      const kv=args[i+1].split('=')[0].trim().toLowerCase()
      if(FORBIDDEN_CONFIG_KEY.test(kv)){
        throw Object.assign(Error(envGitText('err.unsafeGitArg')),{code:'unsafe_git_arg'})
      }
    }
  }
}

export function isWslStubBashPath(p){
  const norm=String(p||'').replace(/\//g,'\\').toLowerCase()
  return (
    norm.endsWith('\\windows\\system32\\bash.exe')||
    norm.endsWith('\\windows\\sysnative\\bash.exe')||
    norm.includes('\\microsoft\\windowsapps\\bash.exe')
  )
}

export function isDarwinAppleShimGitPath(p){
  const norm=String(p||'').replace(/\\/g,'/')
  return norm==='/usr/bin/git'||norm.startsWith('/Library/Developer/CommandLineTools/')
}

export function parseGitVersionNumber(rawOutput){
  const m=/git version\s+([0-9]+\.[0-9]+\.[0-9A-Za-z._-]+)/i.exec(String(rawOutput||''))
  return m?m[1]:String(rawOutput||'').trim()
}

/**
 * Computes relocatable Git environment variables (`GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`, `GIT_SSL_CAINFO`)
 * for standalone tarballs such as `dugite-native` on macOS / Linux or relocated Windows Git trees.
 */
export function resolveRelocatableGitEnv(rootDir,sourceKind){
  if(!rootDir||sourceKind==='system')return {}
  const env={}
  const execCandidates=[
    join(rootDir,'libexec','git-core'),
    join(rootDir,'mingw64','libexec','git-core'),
    join(rootDir,'ucrt64','libexec','git-core'),
    join(rootDir,'clangarm64','libexec','git-core'),
  ]
  const execHit=execCandidates.find(p=>existsSync(p))
  if(execHit)env.GIT_EXEC_PATH=execHit

  const tplCandidates=[
    join(rootDir,'share','git-core','templates'),
    join(rootDir,'mingw64','share','git-core','templates'),
    join(rootDir,'ucrt64','share','git-core','templates'),
  ]
  const tplHit=tplCandidates.find(p=>existsSync(p))
  if(tplHit)env.GIT_TEMPLATE_DIR=tplHit

  const certCandidates=[
    join(rootDir,'ssl','cacert.pem'),
    join(rootDir,'ssl','certs','ca-bundle.crt'),
    join(rootDir,'mingw64','etc','ssl','certs','ca-bundle.crt'),
    join(rootDir,'ucrt64','etc','ssl','certs','ca-bundle.crt'),
    join(rootDir,'usr','ssl','certs','ca-bundle.crt'),
  ]
  const certHit=certCandidates.find(p=>existsSync(p))
  if(certHit)env.GIT_SSL_CAINFO=certHit
  return env
}

function defaultConfig(){
  return {
    schema:'s17.env.git/1',
    preferredSource:'auto', // 'auto' | 'portable' | 'system' | 'custom'
    autoInstallMissing:true,
    customGitRoot:'',
    downloadMirror:'npmmirror', // 'npmmirror' | 'github'
  }
}

export class GitToolchainManager {
  #dataDir
  #configPath
  #portableRoot
  #downloadsDir
  #shimsDir
  #isolatedHomeDir
  #hostExecPath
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
  #releases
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
    probeExec=null,
    fetcher=globalThis.fetch,
    extractor=null,
    autoProvisionOnDetect=false,
    releases=PORTABLE_GIT_RELEASES,
  }){
    this.#dataDir=resolve(dataDir)
    this.#configPath=join(this.#dataDir,'env-git-v1.json')
    this.#portableRoot=join(this.#dataDir,'portable')
    this.#downloadsDir=join(this.#dataDir,'downloads')
    this.#shimsDir=join(this.#dataDir,'shims')
    this.#isolatedHomeDir=join(this.#dataDir,'isolated-home')
    this.#hostExecPath=typeof hostExecPath==='string'?hostExecPath.trim():''
    this.#platform=platform
    this.#arch=arch
    this.#env=env
    this.#probeExec=probeExec
    this.#fetcher=fetcher
    this.#extractor=extractor
    this.#releases=releases
    this.#autoProvisionOnDetect=Boolean(autoProvisionOnDetect)
  }

  static async open(opts){
    const mgr=new GitToolchainManager(opts)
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
        if(typeof raw.customGitRoot==='string')base.customGitRoot=raw.customGitRoot.trim()
        if(GIT_DOWNLOAD_MIRRORS.some(m=>m.id===raw.downloadMirror))base.downloadMirror=raw.downloadMirror
        this.#config=base
      }
    }catch{}
  }

  async #saveConfig(){
    await mkdir(this.#dataDir,{recursive:true})
    const tmp=join(this.#dataDir,`.env-git-${randomUUID()}.tmp`)
    await writeFile(tmp,JSON.stringify(this.#config,null,2)+'\n','utf8')
    await rename(tmp,this.#configPath)
  }

  async #runProbe(binPath,args,extraEnv={}){
    if(typeof this.#probeExec==='function'){
      return this.#probeExec(binPath,args,extraEnv)
    }
    const cleanEnv=sanitizeGitExecutionEnv(this.#env,{...this.#gitConfigEnv(),...extraEnv})
    const {stdout}=await execFileAsync(binPath,args,{
      timeout:4500,
      maxBuffer:256*1024,
      windowsHide:true,
      env:cleanEnv,
    })
    return String(stdout||'').trim()
  }

  /**
   * On macOS, `/usr/bin/git` exists as an Apple stub shim even when Xcode Command Line Tools are NOT installed,
   * and executing `/usr/bin/git` directly triggers a disruptive macOS system popup dialog.
   * Checking `xcode-select -p` first prevents the popup and accurately reports whether Apple CLT is ready.
   */
  async #isDarwinXcodeCltInstalled(){
    if(this.#platform!=='darwin')return true
    try{
      const devDir=await this.#runProbe('/usr/bin/xcode-select',['-p'])
      if(!devDir)return false
      return typeof this.#probeExec==='function'?true:existsSync(devDir.trim())
    }catch{
      return false
    }
  }

  /**
   * Resolves a Git installation root (or direct `cmd`/`bin` folder) into `{ rootDir, gitPath, bashPath, relocatableEnv }`.
   */
  async #inspectRootCandidate(rawDir,sourceKind,{darwinCltReady=true}={}){
    if(!rawDir||typeof rawDir!=='string')return null
    const dir=rawDir.trim()
    if(!dir)return null

    let gitCandidates=[]
    let bashCandidates=[]
    let rootGuess=dir

    if(this.#platform==='win32'){
      const lower=dir.replace(/\//g,'\\').toLowerCase()
      const lastParts=lower.split(String.fromCharCode(92))
      if(lastParts.at(-1)==='bin'&&['mingw64','ucrt64','clangarm64','usr'].includes(lastParts.at(-2))){
        rootGuess=dirname(dirname(dir))
      }else if(['cmd','bin'].includes(lastParts.at(-1))){
        rootGuess=dirname(dir)
      }
      gitCandidates=[
        join(rootGuess,'cmd','git.exe'),
        join(rootGuess,'bin','git.exe'),
        join(rootGuess,'mingw64','bin','git.exe'),
        join(rootGuess,'ucrt64','bin','git.exe'),
        join(dir,'git.exe'),
      ]
      bashCandidates=[
        join(rootGuess,'bin','bash.exe'),
        join(rootGuess,'usr','bin','bash.exe'),
        join(dir,'bash.exe'),
      ]
      if(sourceKind!=='portable'&&this.#env.CLAUDE_CODE_GIT_BASH_PATH&&existsSync(this.#env.CLAUDE_CODE_GIT_BASH_PATH)){
        bashCandidates.unshift(this.#env.CLAUDE_CODE_GIT_BASH_PATH)
      }
    }else{
      const norm=dir.replace(/\\/g,'/')
      if(norm.endsWith('/bin')&&norm!=='/bin'&&norm!=='/usr/bin'){
        rootGuess=dirname(dir)
      }
      gitCandidates=[
        join(dir,'git'),
        join(dir,'bin','git'),
        join(rootGuess,'bin','git'),
      ]
      bashCandidates=[
        '/opt/homebrew/bin/bash',
        '/usr/local/bin/bash',
        '/bin/bash',
        '/usr/bin/bash',
        '/run/current-system/sw/bin/bash',
        join(dir,'bash'),
        join(rootGuess,'bin','bash'),
      ]
    }

    const gitPath=gitCandidates.find(p=>existsSync(p))
    if(!gitPath)return null
    if(this.#platform==='darwin'&&sourceKind==='system'&&!darwinCltReady&&isDarwinAppleShimGitPath(gitPath)){
      return null
    }

    try{
      const st=await stat(gitPath)
      if(!st.isFile())return null
      const relocatableEnv=resolveRelocatableGitEnv(rootGuess,sourceKind)
      const verOut=await this.#runProbe(gitPath,['--version'],relocatableEnv)
      if(!/git version/i.test(verOut))return null
      const gitVersion=parseGitVersionNumber(verOut)
      const meetsMinimum=meetsMinimumGitVersion(gitVersion)

      let bashPath=''
      let bashVersion=''
      for(const bp of bashCandidates){
        if(!bp||isWslStubBashPath(bp)||!existsSync(bp))continue
        try{
          const bst=await stat(bp)
          if(!bst.isFile())continue
          const bOut=await this.#runProbe(bp,['--version'])
          if(/gnu bash|bash.*version/i.test(bOut)&&!/windows subsystem for linux/i.test(bOut)){
            bashPath=bp
            bashVersion=String(bOut).split(/\r?\n/)[0].trim()
            break
          }
        }catch{}
      }

      const realGit=await realpath(gitPath).catch(()=>gitPath)
      return {
        source:sourceKind,
        rootDir:rootGuess,
        binDir:dirname(gitPath),
        gitPath,
        realGit,
        gitVersion,
        meetsMinimum,
        bashPath,
        bashVersion,
        bashReady:Boolean(bashPath),
        relocatableEnv,
      }
    }catch{
      return null
    }
  }

  #collectSystemRoots(){
    const dirs=[]
    const add=p=>{if(p&&typeof p==='string'&&p.trim())dirs.push(p.trim())}
    const pathVar=this.#env.PATH||this.#env.Path||''
    for(const seg of String(pathVar).split(delimiter))add(seg)

    if(this.#platform==='win32'){
      if(this.#env.ProgramFiles)add(join(this.#env.ProgramFiles,'Git'))
      if(this.#env['ProgramFiles(x86)'])add(join(this.#env['ProgramFiles(x86)'],'Git'))
      if(this.#env.LOCALAPPDATA){
        add(join(this.#env.LOCALAPPDATA,'Programs','Git'))
      }
      if(this.#env.USERPROFILE){
        add(join(this.#env.USERPROFILE,'scoop','apps','git','current'))
      }
    }else if(this.#platform==='darwin'){
      add('/opt/homebrew/bin')
      add('/opt/homebrew/opt/git/bin')
      add('/usr/local/bin')
      add('/usr/local/opt/git/bin')
      add('/opt/local/bin')
      if(this.#env.HOME)add(join(this.#env.HOME,'.nix-profile','bin'))
      add('/nix/var/nix/profiles/default/bin')
      add('/Applications/Xcode.app/Contents/Developer/usr/bin')
      add('/Library/Developer/CommandLineTools/usr/bin')
      add('/usr/bin')
    }else{
      add('/usr/local/bin')
      add('/home/linuxbrew/.linuxbrew/bin')
      if(this.#env.HOME){
        add(join(this.#env.HOME,'.linuxbrew','bin'))
        add(join(this.#env.HOME,'.nix-profile','bin'))
      }
      add('/nix/var/nix/profiles/default/bin')
      add('/run/current-system/sw/bin')
      add('/snap/bin')
      add('/usr/bin')
      add('/bin')
    }
    return [...new Set(dirs)]
  }

  #isFullySatisfied(snap){
    if(!snap?.ready||!snap?.meetsMinimum)return false
    if(this.#platform==='win32')return Boolean(snap.bashReady)
    return true
  }

  #gitConfigEnv(){
    return {GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(this.#isolatedHomeDir,'.gitconfig')}
  }

  #publishShims(active){
    const identity=JSON.stringify([active?.gitPath,active?.bashPath,active?.relocatableEnv])
    const run=this.#shimWrite.then(async()=>{
      if(this.#shimIdentity===identity)return
      await this.#materializeIsolatedShims(active)
      this.#shimIdentity=identity
    })
    this.#shimWrite=run.catch(()=>{})
    return run
  }

  async #materializeIsolatedShims(active){
    await mkdir(this.#shimsDir,{recursive:true})
    await mkdir(this.#isolatedHomeDir,{recursive:true})
    const gitConfigPath=join(this.#isolatedHomeDir,'.gitconfig')
    if(!existsSync(gitConfigPath)){
      await writeFile(
        gitConfigPath,
        '[core]\n\tquotepath = false\n\tlongpaths = true\n\tautocrlf = false\n',
        'utf8',
      )
    }
    const names=this.#platform==='win32'?['git.cmd','bash.cmd']:['git','bash']
    if(!active?.gitPath)await rm(join(this.#shimsDir,names[0]),{force:true})
    if(!active?.bashPath)await rm(join(this.#shimsDir,names[1]),{force:true})
    if(!active?.gitPath)return

    const reloc=active.relocatableEnv||{}
    if(this.#platform==='win32'){
      const gitLines=[
        '@echo off',
        'setlocal',
        'set "ELECTRON_RUN_AS_NODE="',
        'set "GIT_DIR="',
        'set "GIT_WORK_TREE="',
        'set "GIT_INDEX_FILE="',
        'set "GIT_CONFIG_COUNT="',
        'set "GIT_CONFIG_PARAMETERS="',
        'set "GIT_CONFIG_SYSTEM="',
        'set "GIT_CONFIG_NOSYSTEM=1"',
        `set "GIT_CONFIG_GLOBAL=${gitConfigPath}"`,
        'set "GIT_TERMINAL_PROMPT=0"',
        'set "GCM_INTERACTIVE=never"',
        ...(reloc.GIT_EXEC_PATH?[`set "GIT_EXEC_PATH=${reloc.GIT_EXEC_PATH}"`]:[]),
        ...(reloc.GIT_TEMPLATE_DIR?[`set "GIT_TEMPLATE_DIR=${reloc.GIT_TEMPLATE_DIR}"`]:[]),
        ...(reloc.GIT_SSL_CAINFO?[`set "GIT_SSL_CAINFO=${reloc.GIT_SSL_CAINFO}"`]:[]),
        ...(active.bashPath?[`set "CLAUDE_CODE_GIT_BASH_PATH=${active.bashPath}"`]:[]),
        `"${active.gitPath}" %*`,
        'exit /b %errorlevel%',
      ].join('\r\n')+'\r\n'
      await writeShim(join(this.#shimsDir,'git.cmd'),gitLines)

      if(active.bashPath){
        const bashLines=[
          '@echo off',
          'setlocal',
          'set "ELECTRON_RUN_AS_NODE="',
          `"${active.bashPath}" %*`,
          'exit /b %errorlevel%',
        ].join('\r\n')+'\r\n'
        await writeShim(join(this.#shimsDir,'bash.cmd'),bashLines)
      }
    }else{
      const sq=s=>String(s).replace(/'/g,"'\\''")
      const gitSh=[
        '#!/bin/sh',
        'unset ELECTRON_RUN_AS_NODE GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS GIT_CONFIG_SYSTEM',
        'export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_CONFIG_NOSYSTEM=1',
        `export GIT_CONFIG_GLOBAL='${sq(gitConfigPath)}'`,
        ...(reloc.GIT_EXEC_PATH?[`export GIT_EXEC_PATH='${sq(reloc.GIT_EXEC_PATH)}'`]:[]),
        ...(reloc.GIT_TEMPLATE_DIR?[`export GIT_TEMPLATE_DIR='${sq(reloc.GIT_TEMPLATE_DIR)}'`]:[]),
        ...(reloc.GIT_SSL_CAINFO?[`export GIT_SSL_CAINFO='${sq(reloc.GIT_SSL_CAINFO)}'`]:[]),
        `exec '${sq(active.gitPath)}' "$@"`,
      ].join('\n')+'\n'
      const gitShimPath=join(this.#shimsDir,'git')
      await writeShim(gitShimPath,gitSh,0o755)

      if(active.bashPath){
        const bashSh=[
          '#!/bin/sh',
          'unset ELECTRON_RUN_AS_NODE',
          `exec '${sq(active.bashPath)}' "$@"`,
        ].join('\n')+'\n'
        const bashShimPath=join(this.#shimsDir,'bash')
        await writeShim(bashShimPath,bashSh,0o755)
      }
    }
  }

  #needsAutoProvision(snap){
    if(!this.#config.autoInstallMissing||this.#manualRemovedInSession||this.#jobs.removing)return false
    if(!snap.portable?.supported)return false
    const pref=this.#config.preferredSource
    if(pref!=='auto'&&pref!=='portable')return false
    if(pref==='portable'&&!snap.portable?.installed)return true
    return !this.#isFullySatisfied(snap)||snap.activeSource==='portable'&&snap.portable.version!==snap.portable.targetVersion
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
    const darwinCltReady=await this.#isDarwinXcodeCltInstalled()
    const portableDir=join(this.#portableRoot,'current')
    const portableHit=await this.#inspectRootCandidate(portableDir,'portable',{darwinCltReady})
    const customHit=this.#config.customGitRoot
      ?await this.#inspectRootCandidate(this.#config.customGitRoot,'custom',{darwinCltReady})
      :null

    const seen=new Set()
    const systemCandidates=[]
    for(const dir of this.#collectSystemRoots()){
      if(systemCandidates.length>=12)break
      const hit=await this.#inspectRootCandidate(dir,'system',{darwinCltReady})
      if(!hit)continue
      const key=this.#platform==='win32'?hit.realGit.toLowerCase():hit.realGit
      if(seen.has(key))continue
      seen.add(key)
      systemCandidates.push(hit)
    }

    this.#cachedScan={
      scannedAt:new Date().toISOString(),
      portableHit,
      customHit,
      systemCandidates,
      darwinCltReady,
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
    const {portableHit,customHit,systemCandidates}=this.#cachedScan
    const fullSystem=systemCandidates.find(c=>c.meetsMinimum&&c.bashReady)||null
    const healthyPosixSystem=this.#platform!=='win32'
      ?(systemCandidates.find(c=>c.meetsMinimum)||null)
      :null
    const qualifiedSystem=fullSystem||healthyPosixSystem
    const anySystem=qualifiedSystem||systemCandidates[0]||null

    let active=null
    const pref=this.#config.preferredSource
    if(pref==='custom')active=customHit
    else if(pref==='portable')active=portableHit
    else if(pref==='system')active=anySystem
    else{
      // 'auto': prefer verified healthy system Git (+ real GNU Bash on Windows); if broken/missing, prefer app-internal portable!
      active=qualifiedSystem||portableHit||customHit||anySystem
    }

    const gitReady=Boolean(active?.gitPath&&active.meetsMinimum)
    const ready=gitReady&&(this.#platform!=='win32'||active.bashReady)
    await this.#publishShims(gitReady?active:null)

    const portableSpec=this.#releases[`${this.#platform}-${this.#arch}`]||null
    const prependDirs=gitReady?[this.#shimsDir]:[]
    if(gitReady&&active?.binDir)prependDirs.push(active.binDir)
    if(gitReady&&active?.bashPath)prependDirs.push(dirname(active.bashPath))
    const relocEnv=active?.relocatableEnv||{}

    return {
      ready,
      gitReady,
      meetsMinimum:Boolean(active?.meetsMinimum),
      bashReady:Boolean(active?.bashReady),
      activeSource:active?.source||'none',
      rootDir:active?.rootDir||'',
      gitPath:active?.gitPath||'',
      gitVersion:active?.gitVersion||'',
      bashPath:active?.bashPath||'',
      shimsDir:this.#shimsDir,
      isolatedHomeDir:this.#isolatedHomeDir,
      relocatableEnv:relocEnv,
      claudeCodeEnv:active?.bashPath&&this.#platform==='win32'
        ?{CLAUDE_CODE_GIT_BASH_PATH:active.bashPath}
        :{},
      envPatch:{
        PATH_PREPEND:[...new Set(prependDirs)].join(delimiter),
        GIT_TERMINAL_PROMPT:'0',
        GCM_INTERACTIVE:'never',
        ...this.#gitConfigEnv(),
        ...relocEnv,
        ...(active?.bashPath&&this.#platform==='win32'?{CLAUDE_CODE_GIT_BASH_PATH:active.bashPath}:{}),
      },
      portable:{
        supported:Boolean(portableSpec),
        distro:portableSpec?.distro||'',
        installed:Boolean(portableHit),
        version:portableHit?.gitVersion||'',
        targetVersion:portableSpec?.version||'',
        dir:join(this.#portableRoot,'current'),
      },
      provisioning:{...this.#provisioning},
      systemCandidates:systemCandidates.map(c=>({
        rootDir:c.rootDir,
        gitPath:c.gitPath,
        gitVersion:c.gitVersion,
        meetsMinimum:c.meetsMinimum,
        bashPath:c.bashPath,
        bashReady:c.bashReady,
      })),
      config:{...this.#config},
      platform:this.#platform,
      arch:this.#arch,
      scannedAt:this.#cachedScan.scannedAt,
    }
  }

  /**
   * Ensures a usable Git (+ Git Bash on Windows) runtime is available:
   * - If already present on the machine, returns immediately (0 download);
   * - If missing and `autoInstallMissing` is enabled, automatically downloads, verifies SHA-256,
   *   and installs the cross-platform portable Git distribution!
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
    if(typeof patch.customGitRoot==='string'){
      this.#config.customGitRoot=patch.customGitRoot.trim()
    }
    if(GIT_DOWNLOAD_MIRRORS.some(m=>m.id===patch.downloadMirror)){
      this.#config.downloadMirror=patch.downloadMirror
    }
    await this.#saveConfig()
    return this.detect()
  }

  async verifyActive(){
    const snap=await this.describe()
    if(!snap.gitReady)throw Error(envGitText('err.gitMissing'))
    const gitOut=await this.#runProbe(snap.gitPath,['--version'],snap.relocatableEnv||{})
    let bashOut=''
    if(snap.bashPath){
      try{bashOut=await this.#runProbe(snap.bashPath,['--version'])}catch{}
    }
    const gitVersion=parseGitVersionNumber(gitOut)
    const bashReady=/^GNU bash, version /i.test(bashOut)
    if(!/^git version /i.test(gitOut)||!meetsMinimumGitVersion(gitVersion)||this.#platform==='win32'&&!bashReady){
      throw Error(envGitText('err.gitMissing'))
    }
    return {ok:true,gitVersion,bashReady,bashVersion:bashOut.split(String.fromCharCode(10))[0].trim(),gitPath:snap.gitPath,bashPath:snap.bashPath}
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

  async #performInstallPortable(signal){
    const targetKey=`${this.#platform}-${this.#arch}`
    const spec=this.#releases[targetKey]
    if(!spec){
      throw Error(envGitText('err.unsupportedPortable',{target:targetKey}))
    }
    const expected=spec.sha256

    const primaryId=this.#config.downloadMirror||'npmmirror'
    const compatibleMirrors=GIT_DOWNLOAD_MIRRORS.filter(m=>typeof m.supports!=='function'||m.supports(spec))
    const orderedMirrors=[
      ...compatibleMirrors.filter(m=>m.id===primaryId),
      ...compatibleMirrors.filter(m=>m.id!==primaryId),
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
      mirrorId:orderedMirrors[0]?.id||'github',
      targetVersion:spec.version,
      bytesDownloaded:0,
      totalBytes:0,
      percent:0,
      lastError:'',
    }

    try{
      const options={algorithm:'sha256',encoding:'hex',expected,limit:MAX_PORTABLE_GIT_BYTES,signal,
        onProgress:({bytesDownloaded,totalBytes})=>{
          this.#provisioning.bytesDownloaded=bytesDownloaded
          this.#provisioning.totalBytes=totalBytes
          this.#provisioning.percent=totalBytes>0?Math.min(99,Math.round(bytesDownloaded/totalBytes*100)):0
        }}
      const seeds=this.#collectOfflineSeedDirs().map(dir=>join(dir,spec.fileName))
      if(await stageSeed(seeds,archivePath,options)){
        this.#provisioning.mirrorId='seed'
        this.#provisioning.phase='seed'
      }else{
        let downloaded=false
        let lastError
        for(const mirror of orderedMirrors){
          signal.throwIfAborted()
          this.#provisioning.mirrorId=mirror.id
          try{
            await stageDownload(this.#fetcher,mirror.buildUrl(spec),archivePath,options)
            downloaded=true
            break
          }catch(error){lastError=error}
        }
        signal.throwIfAborted()
        if(!downloaded)throw lastError??Error('PortableGit mirrors unavailable')
      }

      if(this.#provisioning.phase!=='seed'){
        this.#provisioning.phase='extracting'
      }
      this.#provisioning.percent=100
      await mkdir(stageDir,{recursive:true})
      if(typeof this.#extractor==='function'){
        await this.#extractor({archivePath,stageDir,spec})
      }else if(spec.kind==='7z-sfx'){
        await execFileAsync(archivePath,[`-o${stageDir}`,'-y'],{
          signal,
          timeout:110_000,
          windowsHide:true,
        })
      }else{
        const posixTar=this.#platform!=='win32'&&existsSync('/usr/bin/tar')?'/usr/bin/tar':'tar'
        const tarArgs=spec.kind==='tar.gz'?['-xzf',archivePath,'-C',stageDir]:['-xf',archivePath,'-C',stageDir]
        await execFileAsync(posixTar,tarArgs,{
          signal,
          timeout:90_000,
          windowsHide:true,
        })
      }

      if(this.#platform!=='win32'){
        for(const rel of [join('bin','git'),join('bin','scalar'),'git']){
          const full=join(stageDir,rel)
          if(existsSync(full))await chmod(full,0o755).catch(()=>{})
        }
      }

      const verify=async dir=>{
        const found=await this.#inspectRootCandidate(dir,'portable')
        if(!found?.meetsMinimum||found.gitVersion!==spec.version||this.#platform==='win32'&&!found.bashReady){
          throw Error('portable Git version or required Bash failed verification')
        }
      }
      await verify(stageDir)
      await replaceToolchain(stageDir,currentDir,backupDir,signal,verify)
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
      if(this.#config.preferredSource==='portable')this.#config.preferredSource='auto'
      this.#config.autoInstallMissing=false
      await this.#saveConfig()
      this.#shimIdentity=undefined
      return this.detect({skipAutoTrigger:true})
    })
  }

  /**
   * Safe cross-plugin Git command runner (`gitenv.exec`):
   * Automatically provisions portable Git if missing, enforces argument-array safety,
   * injects relocatable `GIT_EXEC_PATH` / `GIT_SSL_CAINFO`, and disables interactive prompts.
   */
  async execGit({args=[],cwd,timeoutMs=25_000,allowNonZero=false}={}){
    assertSafeGitArgs(args)
    const snap=await this.ensureReady({allowAutoInstall:true})
    if(!snap.gitReady||!snap.gitPath)throw Error(envGitText('err.gitMissing'))
    const targetCwd=cwd&&typeof cwd==='string'&&existsSync(cwd)?resolve(cwd):this.#dataDir

    const fullArgs=['-c','core.quotepath=false','--no-optional-locks',...args]
    const cleanEnv=sanitizeGitExecutionEnv(this.#env,{
      ...this.#gitConfigEnv(),
      ...(snap.relocatableEnv||{}),
      ...(snap.claudeCodeEnv||{}),
    })

    try{
      const {stdout,stderr}=await execFileAsync(snap.gitPath,fullArgs,{
        cwd:targetCwd,
        timeout:Math.max(1000,Math.min(110_000,Number(timeoutMs)||25_000)),
        maxBuffer:4*1024*1024,
        windowsHide:true,
        env:cleanEnv,
      })
      return {
        exitCode:0,
        stdout:String(stdout||''),
        stderr:String(stderr||''),
        gitPath:snap.gitPath,
      }
    }catch(err){
      const code=Number.isInteger(err?.code)?err.code:1
      if(allowNonZero){
        return {
          exitCode:code,
          stdout:String(err?.stdout||''),
          stderr:String(err?.stderr||err?.message||''),
          gitPath:snap.gitPath,
        }
      }
      const msg=String(err?.stderr||err?.message||err).trim()
      throw Object.assign(Error(msg||`git exited with code ${code}`),{code:'git_exec_failed',exitCode:code})
    }
  }
}
