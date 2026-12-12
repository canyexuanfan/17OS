import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync,readdirSync} from 'node:fs'
import {chmod,lstat,mkdir,readFile,rename,rm,stat,writeFile} from 'node:fs/promises'
import {delimiter,dirname,isAbsolute,join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {ToolchainJobs,replaceToolchain,stageDownload,stageSeed,writeShim} from '../env-support/managed-toolchain.mjs'
import {
  DEFAULT_MANAGED_PYTHON_VERSION,
  DEFAULT_PORTABLE_UV_VERSION,
  LOCKED_PORTABLE_UV_SHA256,
  PYPI_INDEX_PRESETS,
  PYTHON_STANDALONE_MIRRORS,
  UV_DOWNLOAD_MIRRORS,
  envPythonText,
} from './index.mjs'

const execFileAsync=promisify(execFile)
const MAX_PORTABLE_UV_BYTES=64*1024*1024

const STRIP_HOST_PYTHON_KEYS=Object.freeze([
  'PYTHONHOME',
  'PYTHONPATH',
  'PYTHONSTARTUP',
  'VIRTUAL_ENV',
  'CONDA_PREFIX',
  'CONDA_DEFAULT_ENV',
  'PIP_CONFIG_FILE',
  'PIP_TARGET',
  'PIP_USER',
  'UV_CONFIG_FILE',
  'UV_INDEX_URL',
  'UV_DEFAULT_INDEX',
  'UV_TOOL_DIR',
  'UV_TOOL_BIN_DIR',
  'UV_PYTHON_INSTALL_DIR',
  'UV_CACHE_DIR',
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

export function sanitizePythonExecutionEnv(baseEnv={},extraEnv={}){
  const clean={...baseEnv}
  delete clean.ELECTRON_RUN_AS_NODE
  for(const k of STRIP_HOST_PYTHON_KEYS){
    delete clean[k]
  }
  for(const pk of PROXY_ENV_KEYS){
    if(Object.hasOwn(clean,pk)&&!isValidProxyEndpoint(clean[pk])){
      delete clean[pk]
    }
  }
  clean.PYTHONUTF8='1'
  clean.PYTHONIOENCODING='utf-8'
  clean.PIP_DISABLE_PIP_VERSION_CHECK='1'
  return {...clean,...extraEnv}
}

function isPlainObject(v){
  return Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
}

export function parsePythonVersion(raw){
  const text=String(raw||'').trim()
  if(!text||/ironpython/i.test(text))return ''
  const m=/\bPython\s+(\d+\.\d+(?:\.\d+)?(?:[a-zA-Z0-9._+-]*)?)/i.exec(text)
    ||/^v?(\d+\.\d+\.\d+(?:[a-zA-Z0-9._+-]*)?)$/.exec(text.split(/\r?\n/)[0].trim())
  return m?m[1]:''
}

export function parseUvVersion(raw){
  const first=String(raw||'').trim().split(/\r?\n/)[0]?.trim()||''
  const m=/^uv\s+(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z._+-]+)?)/i.exec(first)
    ||/^v?(\d+\.\d+\.\d+)$/.exec(first)
  return m?m[1]:''
}

export function parsePyTuple(ver){
  const m=/^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(ver||'').trim())
  return m?[Number(m[1]),Number(m[2]),Number(m[3]||0)]:[0,0,0]
}

export function meetsMinimumPython(ver){
  const [maj,min]=parsePyTuple(ver)
  return maj>3||(maj===3&&min>=10)
}

function comparePyDesc(a,b){
  const ta=parsePyTuple(a),tb=parsePyTuple(b)
  return (tb[0]-ta[0])||(tb[1]-ta[1])||(tb[2]-ta[2])
}

export function isStubPythonBinary(filePath,platform=process.platform){
  const p=String(filePath||'').trim()
  if(!p)return true
  if(platform==='win32'){
    if(/[\\/]Microsoft[\\/]WindowsApps[\\/]/i.test(p))return true
  }
  return false
}

export function resolvePortableUvArchiveSpec({
  version=DEFAULT_PORTABLE_UV_VERSION,
  platform=process.platform,
  arch=process.arch,
}={}){
  const cleanVer=String(version||'').trim().replace(/^v/i,'')
  if(!/^\d+\.\d+\.\d+$/.test(cleanVer)){
    throw Error(`invalid uv version: ${version}`)
  }
  if(platform==='win32'&&arch==='x64'){
    return {version:cleanVer,triple:'x86_64-pc-windows-msvc',fileName:'uv-x86_64-pc-windows-msvc.zip',format:'zip',platform,arch}
  }
  if(platform==='win32'&&arch==='arm64'){
    return {version:cleanVer,triple:'aarch64-pc-windows-msvc',fileName:'uv-aarch64-pc-windows-msvc.zip',format:'zip',platform,arch}
  }
  if(platform==='darwin'&&arch==='arm64'){
    return {version:cleanVer,triple:'aarch64-apple-darwin',fileName:'uv-aarch64-apple-darwin.tar.gz',format:'tar.gz',platform,arch}
  }
  if(platform==='darwin'&&arch==='x64'){
    return {version:cleanVer,triple:'x86_64-apple-darwin',fileName:'uv-x86_64-apple-darwin.tar.gz',format:'tar.gz',platform,arch}
  }
  if(platform==='linux'&&arch==='x64'){
    return {version:cleanVer,triple:'x86_64-unknown-linux-gnu',fileName:'uv-x86_64-unknown-linux-gnu.tar.gz',format:'tar.gz',platform,arch}
  }
  if(platform==='linux'&&arch==='arm64'){
    return {version:cleanVer,triple:'aarch64-unknown-linux-gnu',fileName:'uv-aarch64-unknown-linux-gnu.tar.gz',format:'tar.gz',platform,arch}
  }
  throw Error(envPythonText('err.unsupportedPlatform',{target:`${platform}-${arch}`}))
}

function validHttpUrl(value){
  try{
    const u=new URL(String(value||'').trim())
    return u.protocol==='https:'||u.protocol==='http:'
  }catch{
    return false
  }
}

function listSubdirsSafe(dirPath,suffix='',limit=12){
  if(!dirPath||!existsSync(dirPath))return []
  try{
    return readdirSync(dirPath,{withFileTypes:true})
      .filter(d=>d.isDirectory()||d.isSymbolicLink())
      .map(d=>d.name)
      .sort()
      .reverse()
      .slice(0,limit)
      .map(name=>suffix?join(dirPath,name,suffix):join(dirPath,name))
  }catch{
    return []
  }
}

function defaultConfig(){
  return {
    schema:'s17.env.python/1',
    preferredSource:'auto', // 'auto' | 'portable' | 'system' | 'custom'
    autoInstallMissing:true,
    customPythonDir:'',
    indexPreset:'tuna', // 'tuna' | 'aliyun' | 'tencent' | 'huawei' | 'official' | 'custom'
    customIndexUrl:'',
    downloadMirror:'nju', // 'nju' | 'ghfast' | 'official'
    targetUvVersion:DEFAULT_PORTABLE_UV_VERSION,
    targetPythonVersion:DEFAULT_MANAGED_PYTHON_VERSION,
  }
}

export class PythonToolchainManager {
  #dataDir
  #configPath
  #portableUvRoot
  #portablePythonDir
  #uvToolsDir
  #uvToolBinDir
  #uvCacheDir
  #pipCacheDir
  #shimsDir
  #downloadsDir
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
  #shimWrite=Promise.resolve()
  #shimIdentity=''
  #manualRemovedInSession=false
  #winRegCache=null
  #macCltChecked=null
  #provisioning={
    active:false,
    phase:'idle',
    mirrorId:'',
    targetVersion:DEFAULT_PORTABLE_UV_VERSION,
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
    probeExec=null,
    fetcher=globalThis.fetch,
    extractor=null,
    portableDigests=LOCKED_PORTABLE_UV_SHA256,
    autoProvisionOnDetect=false,
  }){
    this.#dataDir=resolve(dataDir)
    this.#configPath=join(this.#dataDir,'env-python-v1.json')
    this.#portableUvRoot=join(this.#dataDir,'portable','uv')
    this.#portablePythonDir=join(this.#dataDir,'portable','python')
    this.#uvToolsDir=join(this.#dataDir,'uv-tools')
    this.#uvToolBinDir=join(this.#dataDir,'uv-bin')
    this.#uvCacheDir=join(this.#dataDir,'uv-cache')
    this.#pipCacheDir=join(this.#dataDir,'pip-cache')
    this.#shimsDir=join(this.#dataDir,'shims')
    this.#downloadsDir=join(this.#dataDir,'.downloads')
    this.#platform=platform
    this.#arch=arch
    this.#env=env
    this.#probeExec=probeExec
    this.#fetcher=fetcher
    this.#extractor=extractor
    this.#portableDigests=portableDigests
    this.#autoProvisionOnDetect=Boolean(autoProvisionOnDetect)
  }

  static async open(opts){
    const mgr=new PythonToolchainManager(opts)
    await mgr.#loadConfig()
    return mgr
  }

  async #loadConfig(){
    await mkdir(this.#dataDir,{recursive:true})
    try{
      const raw=JSON.parse(await readFile(this.#configPath,'utf8'))
      if(isPlainObject(raw)){
        const base=defaultConfig()
        if(['auto','portable','system','custom'].includes(raw.preferredSource)){
          base.preferredSource=raw.preferredSource
        }
        if(typeof raw.autoInstallMissing==='boolean')base.autoInstallMissing=raw.autoInstallMissing
        if(typeof raw.customPythonDir==='string')base.customPythonDir=raw.customPythonDir.trim()
        if(['tuna','aliyun','tencent','huawei','official','custom'].includes(raw.indexPreset)){
          base.indexPreset=raw.indexPreset
        }
        if(typeof raw.customIndexUrl==='string')base.customIndexUrl=raw.customIndexUrl.trim()
        if(['nju','ghfast','official'].includes(raw.downloadMirror)){
          base.downloadMirror=raw.downloadMirror
        }
        this.#config=base
      }
    }catch{}
  }

  async #saveConfig(){
    await mkdir(this.#dataDir,{recursive:true})
    const tmp=join(this.#dataDir,`.env-python-${randomUUID()}.tmp`)
    await writeFile(tmp,JSON.stringify(this.#config,null,2)+'\n','utf8')
    await rename(tmp,this.#configPath)
  }

  activePyPiIndexUrl(){
    if(this.#config.indexPreset==='custom'&&validHttpUrl(this.#config.customIndexUrl)){
      return this.#config.customIndexUrl.trim()
    }
    const found=PYPI_INDEX_PRESETS.find(p=>p.id===this.#config.indexPreset)
    return found?found.url:PYPI_INDEX_PRESETS[0].url
  }

  listTasks(params={}){
    return this.#jobs.list(params)
  }

  authorizeTaskCancel(params={}){
    return this.#jobs.authorizeCancel(params)
  }

  authorizeCancel(params={}){
    return this.#jobs.authorizeCancel(params)
  }

  cancelTask(params={},caller){
    return this.#jobs.cancelTracked(params,caller,()=>{
      this.#provisioning={
        ...this.#provisioning,
        active:false,
        phase:'idle',
        lastError:'',
      }
    })
  }

  async #isMacCltProvisioned(){
    if(this.#platform!=='darwin')return true
    if(this.#macCltChecked!==null)return this.#macCltChecked
    if(typeof this.#probeExec==='function')return true
    if(existsSync('/Library/Developer/CommandLineTools/usr/bin/python3')||
      existsSync('/Applications/Xcode.app/Contents/Developer/usr/bin/python3')){
      this.#macCltChecked=true
      return true
    }
    try{
      const {stdout}=await execFileAsync('/usr/bin/xcode-select',['-p'],{timeout:1500})
      this.#macCltChecked=Boolean(String(stdout||'').trim())
    }catch{
      this.#macCltChecked=false
    }
    return this.#macCltChecked
  }

  async #discoverWindowsRegistryPythonDirs(){
    if(this.#platform!=='win32'||typeof this.#probeExec==='function')return []
    if(this.#winRegCache&&Date.now()-this.#winRegCache.at<30_000){
      return this.#winRegCache.dirs
    }
    const dirs=[]
    const addDir=d=>{if(typeof d==='string'&&d.trim())dirs.push(d.trim().replace(/^"+|"+$/g,''))}
    try{
      const psBin=this.#env.SystemRoot
        ?join(this.#env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
        :'powershell.exe'
      const script=[
        '$out=New-Object System.Collections.Generic.List[string];',
        "$pyPaths=@('HKCU:\\Software\\Python\\PythonCore\\*\\InstallPath','HKLM:\\Software\\Python\\PythonCore\\*\\InstallPath','HKLM:\\Software\\WOW6432Node\\Software\\Python\\PythonCore\\*\\InstallPath');",
        'Get-ItemProperty $pyPaths -ErrorAction SilentlyContinue | ForEach-Object { if($_."(default)"){$out.Add([string]$_."(default)")}; if($_.ExecutablePath){$out.Add([System.IO.Path]::GetDirectoryName([string]$_.ExecutablePath))} };',
        "$unPaths=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*');",
        "Get-ItemProperty $unPaths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Anaconda|Miniconda|Miniforge|Python 3' } | ForEach-Object {",
        '  if($_.InstallLocation){$out.Add([string]$_.InstallLocation)};',
        '  if($_.UninstallString -match "^`"?([A-Za-z]:\\\\[^`"]+\\\\)[^\\\\`"]+\\.(exe|bat)`"?"){$out.Add($Matches[1])}',
        '};',
        '$out | Select-Object -Unique | ForEach-Object { Write-Output $_ }',
      ].join('')
      const {stdout}=await execFileAsync(psBin,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],{
        timeout:3200,
        maxBuffer:128*1024,
        windowsHide:true,
      })
      for(const line of String(stdout||'').split(/\r?\n/)){
        if(line.trim()&&!/Package Cache/i.test(line))addDir(line)
      }
    }catch{}
    try{
      const pyLauncher=this.#env.SystemRoot?join(this.#env.SystemRoot,'py.exe'):'py.exe'
      if(existsSync(pyLauncher)){
        const {stdout}=await execFileAsync(pyLauncher,['-0p'],{timeout:2000,windowsHide:true})
        for(const line of String(stdout||'').split(/\r?\n/)){
          const m=/([A-Za-z]:\\[^\r\n]+?python(?:\d[\d.]*)?\.exe)\s*$/i.exec(line.trim())
          if(m?.[1])addDir(dirname(m[1]))
        }
      }
    }catch{}
    const unique=[...new Set(dirs)]
    this.#winRegCache={at:Date.now(),dirs:unique}
    return unique
  }

  #portableUvBinDir(){
    return join(this.#portableUvRoot,'current')
  }

  #portableUvBinaryPath(){
    return join(this.#portableUvBinDir(),this.#platform==='win32'?'uv.exe':'uv')
  }

  #portableUvxBinaryPath(){
    return join(this.#portableUvBinDir(),this.#platform==='win32'?'uvx.exe':'uvx')
  }

  async #collectManagedPortablePythonDirs(){
    if(!existsSync(this.#portablePythonDir))return []
    const out=[]
    for(const sub of listSubdirsSafe(this.#portablePythonDir,'',16)){
      out.push(sub,join(sub,'bin'),join(sub,'Scripts'))
    }
    return out.filter(d=>existsSync(d))
  }

  async #collectSystemPythonDirs(){
    const dirs=[]
    const add=p=>{if(typeof p==='string'&&p.trim())dirs.push(p.trim())}
    const addAll=arr=>{for(const p of arr)add(p)}

    const pathVar=this.#env.PATH||this.#env.Path||''
    for(const seg of String(pathVar).split(delimiter))add(seg)

    const home=this.#env.HOME||this.#env.USERPROFILE||''
    if(this.#platform==='win32'){
      const regDirs=await this.#discoverWindowsRegistryPythonDirs()
      for(const rd of regDirs){
        add(rd)
        add(join(rd,'Scripts'))
      }
      if(this.#env.LOCALAPPDATA){
        for(const sub of listSubdirsSafe(join(this.#env.LOCALAPPDATA,'Programs','Python'),'',8)){
          add(sub)
          add(join(sub,'Scripts'))
        }
        for(const sub of listSubdirsSafe(join(this.#env.LOCALAPPDATA,'uv','python'),'',8)){
          add(sub)
        }
      }
      if(this.#env.APPDATA){
        for(const sub of listSubdirsSafe(join(this.#env.APPDATA,'uv','python'),'',8)){
          add(sub)
        }
      }
      if(home){
        add(join(home,'.local','bin'))
        add(join(home,'.cargo','bin'))
        add(join(home,'scoop','apps','python','current'))
        add(join(home,'scoop','shims'))
        for(const condaName of ['anaconda3','miniconda3','miniforge3']){
          add(join(home,condaName))
          add(join(home,condaName,'Scripts'))
        }
      }
      for(const drive of ['D:\\','E:\\','F:\\','G:\\']){
        if(!existsSync(drive))continue
        for(const rel of [
          'Program\\anaconda3',
          'Program\\miniconda3',
          'Program\\miniforge3',
          'anaconda3',
          'miniconda3',
          'miniforge3',
        ]){
          const full=join(drive,rel)
          if(existsSync(full)){
            add(full)
            add(join(full,'Scripts'))
          }
        }
        for(const parentRel of ['Programs Installer\\Python','ai\\uv-python','Python']){
          const parentDir=join(drive,parentRel)
          if(existsSync(parentDir)){
            addAll(listSubdirsSafe(parentDir,'',8))
          }
        }
      }
    }else{
      if(this.#platform==='darwin'){
        add('/opt/homebrew/bin')
        add('/usr/local/bin')
        add('/opt/local/bin')
        addAll(listSubdirsSafe('/Library/Frameworks/Python.framework/Versions','bin',6))
      }else{
        add('/usr/local/bin')
        add('/usr/bin')
        add('/home/linuxbrew/.linuxbrew/bin')
      }
      if(home){
        add(join(home,'.local','bin'))
        add(join(home,'.cargo','bin'))
        add(join(home,'.pyenv','shims'))
        addAll(listSubdirsSafe(join(home,'.pyenv','versions'),'bin',8))
        addAll(listSubdirsSafe(join(home,'.local','share','uv','python'),'bin',8))
        for(const condaName of ['miniforge3','miniconda3','anaconda3']){
          add(join(home,condaName,'bin'))
        }
      }
      if(this.#platform==='darwin'&&await this.#isMacCltProvisioned()){
        add('/usr/bin')
      }
    }
    return [...new Set(dirs)]
  }

  async #execProbe(binPath,args=[]){
    if(typeof this.#probeExec==='function'){
      return this.#probeExec(binPath,args)
    }
    const cleanEnv=sanitizePythonExecutionEnv(this.#env)
    const {stdout,stderr}=await execFileAsync(binPath,args,{
      timeout:4500,
      maxBuffer:128*1024,
      windowsHide:true,
      env:cleanEnv,
    })
    return String(stdout||stderr||'').trim()
  }

  async #probePythonBinary(pyPath){
    if(!pyPath||isStubPythonBinary(pyPath,this.#platform))return null
    if(this.#platform==='darwin'&&(pyPath==='/usr/bin/python3'||pyPath==='/usr/bin/python')){
      if(!await this.#isMacCltProvisioned())return null
    }
    const st=await lstat(pyPath).catch(()=>null)
    if(!st||(!st.isFile()&&!st.isSymbolicLink()))return null
    if(this.#platform==='win32'&&st.isFile()&&st.size===0)return null
    try{
      const out=await this.#execProbe(pyPath,['--version'])
      const ver=parsePythonVersion(out)
      if(!ver)return null
      return {
        pythonPath:pyPath,
        binDir:dirname(pyPath),
        pythonVersion:ver,
        meetsMinimum:meetsMinimumPython(ver),
      }
    }catch{
      return null
    }
  }

  async #probeUvBinary(uvPath){
    if(!uvPath||!existsSync(uvPath))return null
    const st=await stat(uvPath).catch(()=>null)
    if(!st?.isFile())return null
    try{
      const out=await this.#execProbe(uvPath,['--version'])
      const ver=parseUvVersion(out)
      if(!ver)return null
      const uvxCandidate=join(dirname(uvPath),this.#platform==='win32'?'uvx.exe':'uvx')
      return {
        uvPath,
        uvxPath:existsSync(uvxCandidate)?uvxCandidate:'',
        uvVersion:ver,
      }
    }catch{
      return null
    }
  }

  async #scanDirForPython(dir){
    if(!dir||!existsSync(dir))return null
    const names=this.#platform==='win32'?['python.exe','python3.exe']:['python3','python']
    for(const fn of names){
      const hit=await this.#probePythonBinary(join(dir,fn))
      if(hit)return hit
    }
    return null
  }

  async #scanDirsForUv(dirs=[]){
    const names=this.#platform==='win32'?['uv.exe']:['uv']
    for(const dir of dirs){
      if(!dir||!existsSync(dir))continue
      for(const fn of names){
        const hit=await this.#probeUvBinary(join(dir,fn))
        if(hit)return hit
      }
    }
    return null
  }

  #buildUvEnvironment(extra={}){
    const indexUrl=this.activePyPiIndexUrl()
    return sanitizePythonExecutionEnv(this.#env,{
      UV_TOOL_DIR:this.#uvToolsDir,
      UV_TOOL_BIN_DIR:this.#uvToolBinDir,
      UV_PYTHON_INSTALL_DIR:this.#portablePythonDir,
      UV_CACHE_DIR:this.#uvCacheDir,
      PIP_CACHE_DIR:this.#pipCacheDir,
      UV_DEFAULT_INDEX:indexUrl,
      PIP_INDEX_URL:indexUrl,
      ...extra,
    })
  }

  async #ensureShims(pythonPath,uvPath,uvxPath){
    const identity=JSON.stringify([pythonPath||'',uvPath||'',uvxPath||'',this.activePyPiIndexUrl()])
    if(identity===this.#shimIdentity&&existsSync(this.#shimsDir))return
    const writeTask=this.#shimWrite.then(async()=>{
      await mkdir(this.#shimsDir,{recursive:true})
      await mkdir(this.#uvToolBinDir,{recursive:true})
      const indexUrl=this.activePyPiIndexUrl()
      if(this.#platform==='win32'){
        const envLines=[
          '@echo off',
          'set "PYTHONUTF8=1"',
          'set "PYTHONIOENCODING=utf-8"',
          `set "UV_TOOL_DIR=${this.#uvToolsDir}"`,
          `set "UV_TOOL_BIN_DIR=${this.#uvToolBinDir}"`,
          `set "UV_PYTHON_INSTALL_DIR=${this.#portablePythonDir}"`,
          `set "UV_CACHE_DIR=${this.#uvCacheDir}"`,
          `set "PIP_CACHE_DIR=${this.#pipCacheDir}"`,
          `set "UV_DEFAULT_INDEX=${indexUrl}"`,
          `set "PIP_INDEX_URL=${indexUrl}"`,
        ]
        if(pythonPath){
          const pyCmd=[...envLines,`"${pythonPath}" %*`,''].join('\r\n')
          await writeShim(join(this.#shimsDir,'python.cmd'),pyCmd,0o755)
          await writeShim(join(this.#shimsDir,'python3.cmd'),pyCmd,0o755)
        }
        if(uvPath){
          const uvCmd=[...envLines,`"${uvPath}" %*`,''].join('\r\n')
          await writeShim(join(this.#shimsDir,'uv.cmd'),uvCmd,0o755)
        }
        if(uvxPath){
          const uvxCmd=[...envLines,`"${uvxPath}" %*`,''].join('\r\n')
          await writeShim(join(this.#shimsDir,'uvx.cmd'),uvxCmd,0o755)
        }
      }else{
        const esc=s=>String(s).replace(/'/g,"'\\''")
        const envLines=[
          '#!/bin/sh',
          'export PYTHONUTF8=1',
          'export PYTHONIOENCODING=utf-8',
          `export UV_TOOL_DIR='${esc(this.#uvToolsDir)}'`,
          `export UV_TOOL_BIN_DIR='${esc(this.#uvToolBinDir)}'`,
          `export UV_PYTHON_INSTALL_DIR='${esc(this.#portablePythonDir)}'`,
          `export UV_CACHE_DIR='${esc(this.#uvCacheDir)}'`,
          `export PIP_CACHE_DIR='${esc(this.#pipCacheDir)}'`,
          `export UV_DEFAULT_INDEX='${esc(indexUrl)}'`,
          `export PIP_INDEX_URL='${esc(indexUrl)}'`,
        ]
        if(pythonPath){
          const pySh=[...envLines,`exec '${esc(pythonPath)}' "$@"`,''].join('\n')
          await writeShim(join(this.#shimsDir,'python'),pySh,0o755)
          await writeShim(join(this.#shimsDir,'python3'),pySh,0o755)
        }
        if(uvPath){
          const uvSh=[...envLines,`exec '${esc(uvPath)}' "$@"`,''].join('\n')
          await writeShim(join(this.#shimsDir,'uv'),uvSh,0o755)
        }
        if(uvxPath){
          const uvxSh=[...envLines,`exec '${esc(uvxPath)}' "$@"`,''].join('\n')
          await writeShim(join(this.#shimsDir,'uvx'),uvxSh,0o755)
        }
      }
      this.#shimIdentity=identity
    })
    this.#shimWrite=writeTask.catch(()=>{})
    await writeTask
  }

  async detect(){
    const portableUv=await this.#probeUvBinary(this.#portableUvBinaryPath())
    const portablePyDirs=await this.#collectManagedPortablePythonDirs()
    let portablePy=null
    for(const d of portablePyDirs){
      const hit=await this.#scanDirForPython(d)
      if(hit&&hit.meetsMinimum){
        portablePy=hit
        break
      }
    }

    const sysDirs=await this.#collectSystemPythonDirs()
    const seenPy=new Set()
    const candidates=[]
    for(const dir of sysDirs){
      const hit=await this.#scanDirForPython(dir)
      if(!hit)continue
      const key=this.#platform==='win32'?hit.pythonPath.toLowerCase():hit.pythonPath
      if(seenPy.has(key))continue
      seenPy.add(key)
      candidates.push(hit)
      if(candidates.length>=10)break
    }
    candidates.sort((a,b)=>{
      if(a.meetsMinimum!==b.meetsMinimum)return a.meetsMinimum?-1:1
      return comparePyDesc(a.pythonVersion,b.pythonVersion)
    })

    const systemUv=await this.#scanDirsForUv(sysDirs)
    let customPy=null
    if(this.#config.customPythonDir){
      const cDir=this.#config.customPythonDir
      customPy=isAbsolute(cDir)&&/\.(?:exe)$/i.test(cDir)
        ?await this.#probePythonBinary(cDir)
        :await this.#scanDirForPython(cDir)
    }

    const bestSystemPy=candidates.find(c=>c.meetsMinimum)||candidates[0]||null
    let activePy=null
    let activeSource='none'
    const pref=this.#config.preferredSource

    if(pref==='custom'){
      if(customPy){
        activePy=customPy
        activeSource='custom'
      }
    }else if(pref==='portable'){
      if(portablePy){
        activePy=portablePy
        activeSource='portable'
      }
    }else if(pref==='system'){
      if(bestSystemPy){
        activePy=bestSystemPy
        activeSource='system'
      }
    }else{
      // 'auto': prefer healthy system Python >= 3.10 (zero duplicate download), otherwise managed portable Python 3.12
      if(bestSystemPy?.meetsMinimum){
        activePy=bestSystemPy
        activeSource='system'
      }else if(portablePy){
        activePy=portablePy
        activeSource='portable'
      }else if(bestSystemPy){
        activePy=bestSystemPy
        activeSource='system'
      }
    }

    const activeUv=pref==='system'
      ?systemUv
      :(portableUv||systemUv)

    if(activePy?.meetsMinimum||activeUv){
      await this.#ensureShims(activePy?.pythonPath||'',activeUv?.uvPath||'',activeUv?.uvxPath||'').catch(()=>{})
    }

    let portableSupported=true
    try{
      resolvePortableUvArchiveSpec({platform:this.#platform,arch:this.#arch})
    }catch{
      portableSupported=false
    }

    const pythonReady=Boolean(activePy?.meetsMinimum)
    const uvReady=Boolean(activeUv?.uvVersion)
    const ready=pythonReady&&uvReady

    const snap={
      ready,
      pythonReady,
      uvReady,
      meetsMinimum:Boolean(activePy?.meetsMinimum),
      activeSource,
      platform:this.#platform,
      arch:this.#arch,
      pythonVersion:activePy?.pythonVersion||'',
      pythonPath:activePy?.pythonPath||'',
      binDir:activePy?.binDir||'',
      uvVersion:activeUv?.uvVersion||'',
      uvPath:activeUv?.uvPath||'',
      uvxPath:activeUv?.uvxPath||'',
      shimsDir:this.#shimsDir,
      toolBinDir:this.#uvToolBinDir,
      toolsDir:this.#uvToolsDir,
      activeIndexUrl:this.activePyPiIndexUrl(),
      portable:{
        supported:portableSupported,
        installed:Boolean(portableUv),
        uvInstalled:Boolean(portableUv),
        pythonInstalled:Boolean(portablePy),
        version:portableUv?.uvVersion||'',
        pythonVersion:portablePy?.pythonVersion||'',
        targetVersion:this.#config.targetUvVersion,
        targetPythonVersion:this.#config.targetPythonVersion,
      },
      provisioning:{...this.#provisioning},
      config:{...this.#config},
      systemCandidates:candidates,
    }
    this.#cachedScan=snap

    if(
      this.#autoProvisionOnDetect&&
      !ready&&
      portableSupported&&
      this.#config.autoInstallMissing!==false&&
      this.#config.preferredSource!=='system'&&
      !this.#manualRemovedInSession&&
      !this.#jobs.installing
    ){
      void this.installPortable({installPython:!pythonReady||this.#config.preferredSource==='portable'}).catch(()=>{})
    }
    return this.#withLiveProvisioning(snap)
  }

  #withLiveProvisioning(snap){
    return {
      ...snap,
      provisioning:{...this.#provisioning},
    }
  }

  async describe(){
    if(!this.#cachedScan)return this.detect()
    return this.#withLiveProvisioning(this.#cachedScan)
  }

  async configure(patch={}){
    if(isPlainObject(patch)){
      if(['auto','portable','system','custom'].includes(patch.preferredSource)){
        this.#config.preferredSource=patch.preferredSource
      }
      if(typeof patch.autoInstallMissing==='boolean'){
        this.#config.autoInstallMissing=patch.autoInstallMissing
      }
      if(typeof patch.customPythonDir==='string'){
        this.#config.customPythonDir=patch.customPythonDir.trim()
      }
      if(['tuna','aliyun','tencent','huawei','official','custom'].includes(patch.indexPreset)){
        this.#config.indexPreset=patch.indexPreset
      }
      if(typeof patch.customIndexUrl==='string'){
        const trimmed=patch.customIndexUrl.trim()
        if(trimmed&&!validHttpUrl(trimmed))throw Error(envPythonText('err.invalidIndex'))
        this.#config.customIndexUrl=trimmed
      }
      if(['nju','ghfast','official'].includes(patch.downloadMirror)){
        this.#config.downloadMirror=patch.downloadMirror
      }
      await this.#saveConfig()
      this.#shimIdentity=''
    }
    return this.detect()
  }

  async verifyActive(){
    const snap=await this.detect()
    if(!snap.pythonPath&&!snap.uvPath){
      throw Error(envPythonText('err.toolchainMissing'))
    }
    const pyCheck=snap.pythonPath?await this.#probePythonBinary(snap.pythonPath):null
    const uvCheck=snap.uvPath?await this.#probeUvBinary(snap.uvPath):null
    if(!pyCheck?.meetsMinimum)throw Error(envPythonText('err.toolchainMissing'))
    return {
      ok:true,
      pythonVersion:pyCheck.pythonVersion,
      uvVersion:uvCheck?.uvVersion||'',
      pythonPath:pyCheck.pythonPath,
      uvPath:uvCheck?.uvPath||'',
    }
  }

  async ensureReady({allowAutoInstall=true,requirePortablePython=false}={}){
    const current=await this.detect()
    if(current.ready&&(!requirePortablePython||current.portable.pythonInstalled)){
      return current
    }
    if(!allowAutoInstall||!current.portable.supported){
      return current
    }
    return this.installPortable({
      installPython:requirePortablePython||!current.pythonReady||this.#config.preferredSource==='portable',
    })
  }

  async #extractUvArchive(archivePath,spec,destDir){
    await mkdir(destDir,{recursive:true})
    if(typeof this.#extractor==='function'){
      await this.#extractor(archivePath,destDir,spec)
      return
    }
    const stageExtract=join(this.#downloadsDir,`extract-${randomUUID()}`)
    await mkdir(stageExtract,{recursive:true})
    try{
      if(this.#platform==='win32'&&spec.format==='zip'){
        const tarExe=this.#env.SystemRoot?join(this.#env.SystemRoot,'System32','tar.exe'):'tar.exe'
        if(existsSync(tarExe)){
          await execFileAsync(tarExe,['-xf',archivePath,'-C',stageExtract],{timeout:45_000,windowsHide:true})
        }else{
          const psBin=this.#env.SystemRoot
            ?join(this.#env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
            :'powershell.exe'
          await execFileAsync(psBin,[
            '-NoProfile','-NonInteractive','-Command',
            `Expand-Archive -LiteralPath '${archivePath.replace(/'/g,"''")}' -DestinationPath '${stageExtract.replace(/'/g,"''")}' -Force`,
          ],{timeout:60_000,windowsHide:true})
        }
      }else{
        await execFileAsync('tar',['-xzf',archivePath,'-C',stageExtract],{timeout:45_000})
      }

      const uvName=this.#platform==='win32'?'uv.exe':'uv'
      const uvxName=this.#platform==='win32'?'uvx.exe':'uvx'
      let sourceRoot=stageExtract
      if(!existsSync(join(sourceRoot,uvName))){
        const sub=listSubdirsSafe(stageExtract,'',4).find(d=>existsSync(join(d,uvName)))
        if(sub)sourceRoot=sub
      }
      if(!existsSync(join(sourceRoot,uvName))){
        throw Error('extracted uv archive missing uv executable')
      }
      for(const binName of [uvName,uvxName]){
        const src=join(sourceRoot,binName)
        if(existsSync(src)){
          const dst=join(destDir,binName)
          await rename(src,dst)
          if(this.#platform!=='win32')await chmod(dst,0o755)
        }
      }
    }finally{
      await rm(stageExtract,{recursive:true,force:true}).catch(()=>{})
    }
  }

  async #provisionManagedPythonWithUv(uvBinPath,signal){
    await mkdir(this.#portablePythonDir,{recursive:true})
    await mkdir(this.#uvCacheDir,{recursive:true})
    if(typeof this.#probeExec==='function'){
      const fakePyDir=join(this.#portablePythonDir,`cpython-${this.#config.targetPythonVersion}.9-${this.#platform}-${this.#arch}`)
      await mkdir(fakePyDir,{recursive:true})
      const pyBin=join(fakePyDir,this.#platform==='win32'?'python.exe':'python3')
      await writeFile(pyBin,'mock-portable-python','utf8')
      if(this.#platform!=='win32')await chmod(pyBin,0o755)
      return
    }
    let lastErr=null
    for(const mirrorBase of PYTHON_STANDALONE_MIRRORS){
      signal.throwIfAborted()
      const env=this.#buildUvEnvironment(mirrorBase?{UV_PYTHON_INSTALL_MIRROR:mirrorBase}:{})
      try{
        await execFileAsync(uvBinPath,['python','install',this.#config.targetPythonVersion],{
          timeout:90_000,
          maxBuffer:512*1024,
          windowsHide:true,
          signal,
          env,
        })
        return
      }catch(err){
        lastErr=err
        if(signal.aborted)throw err
      }
    }
    if(lastErr)throw lastErr
  }

  async installPortable({installPython=true}={}){
    this.#manualRemovedInSession=false
    const spec=resolvePortableUvArchiveSpec({
      version:this.#config.targetUvVersion,
      platform:this.#platform,
      arch:this.#arch,
    })
    const expectedSha256=this.#portableDigests[spec.fileName]
    if(!expectedSha256)throw Error(`missing locked SHA-256 for ${spec.fileName}`)

    return this.#jobs.start(async signal=>{
      await mkdir(this.#downloadsDir,{recursive:true})
      await mkdir(this.#portableUvRoot,{recursive:true})
      const archiveDest=join(this.#downloadsDir,`${randomUUID()}-${spec.fileName}`)
      const stagedDir=join(this.#portableUvRoot,`staged-${randomUUID()}`)
      const currentDir=this.#portableUvBinDir()
      const backupDir=join(this.#portableUvRoot,`backup-${randomUUID()}`)

      this.#provisioning={
        active:true,
        phase:'downloading',
        mirrorId:this.#config.downloadMirror,
        targetVersion:spec.version,
        bytesDownloaded:0,
        totalBytes:0,
        percent:0,
        lastError:'',
      }

      try{
        const existingUv=await this.#probeUvBinary(this.#portableUvBinaryPath())
        if(!existingUv){
          const seedCandidates=[
            join(this.#dataDir,'seeds',spec.fileName),
            ...(this.#env.S17_PYTHON_SEED_DIR?[join(this.#env.S17_PYTHON_SEED_DIR,spec.fileName)]:[]),
          ]
          this.#provisioning={...this.#provisioning,phase:'seed'}
          const fromSeed=await stageSeed(seedCandidates,archiveDest,{
            algorithm:'sha256',
            encoding:'hex',
            expected:expectedSha256,
            limit:MAX_PORTABLE_UV_BYTES,
            signal,
          })

          if(!fromSeed){
            const preferred=UV_DOWNLOAD_MIRRORS.find(m=>m.id===this.#config.downloadMirror)
            const ordered=[
              ...(preferred?[preferred]:[]),
              ...UV_DOWNLOAD_MIRRORS.filter(m=>m.id!==this.#config.downloadMirror),
            ]
            let downloaded=false
            let lastErr=null
            for(const mirror of ordered){
              signal.throwIfAborted()
              this.#provisioning={
                ...this.#provisioning,
                phase:'downloading',
                mirrorId:mirror.id,
                bytesDownloaded:0,
                totalBytes:0,
                percent:0,
              }
              try{
                await stageDownload(this.#fetcher,mirror.buildUrl(spec.version,spec.fileName),archiveDest,{
                  algorithm:'sha256',
                  encoding:'hex',
                  expected:expectedSha256,
                  limit:MAX_PORTABLE_UV_BYTES,
                  signal,
                  onProgress:({bytesDownloaded,totalBytes})=>{
                    const pct=totalBytes>0?Math.min(99,Math.round((bytesDownloaded*100)/totalBytes)):0
                    this.#provisioning={
                      ...this.#provisioning,
                      bytesDownloaded,
                      totalBytes,
                      percent:pct,
                    }
                  },
                })
                downloaded=true
                break
              }catch(err){
                lastErr=err
                await rm(archiveDest,{force:true}).catch(()=>{})
                if(signal.aborted||err?.code==='sha256_mismatch')throw err
              }
            }
            if(!downloaded)throw lastErr||Error('all uv download mirrors failed')
          }

          this.#provisioning={...this.#provisioning,phase:'extracting',percent:100}
          await this.#extractUvArchive(archiveDest,spec,stagedDir)
          await replaceToolchain(stagedDir,currentDir,backupDir,signal,async dir=>{
            const uvBin=join(dir,this.#platform==='win32'?'uv.exe':'uv')
            const checked=await this.#probeUvBinary(uvBin)
            if(!checked)throw Error('portable uv self-check failed')
          })
          await rm(backupDir,{recursive:true,force:true}).catch(()=>{})
        }

        const readyUvPath=this.#portableUvBinaryPath()
        if(installPython){
          this.#provisioning={...this.#provisioning,phase:'extracting',percent:100}
          await this.#provisionManagedPythonWithUv(readyUvPath,signal)
        }

        this.#provisioning={
          ...this.#provisioning,
          active:false,
          phase:'idle',
          percent:100,
          lastError:'',
        }
        return await this.detect()
      }catch(err){
        const msg=err?.code==='sha256_mismatch'
          ?envPythonText('err.sha256Mismatch')
          :String(err?.message||err)
        this.#provisioning={
          ...this.#provisioning,
          active:false,
          phase:'idle',
          lastError:signal.aborted?'':msg,
        }
        throw err
      }finally{
        await rm(archiveDest,{force:true}).catch(()=>{})
        await rm(stagedDir,{recursive:true,force:true}).catch(()=>{})
        await rm(backupDir,{recursive:true,force:true}).catch(()=>{})
      }
    },()=>({...this.#provisioning}))
  }

  async cancelInstall(){
    await this.#jobs.cancel()
    this.#provisioning={
      ...this.#provisioning,
      active:false,
      phase:'idle',
      lastError:'',
    }
    return this.detect()
  }

  async removePortable(){
    return this.#jobs.remove(async()=>{
      this.#manualRemovedInSession=true
      await rm(this.#portableUvRoot,{recursive:true,force:true}).catch(()=>{})
      await rm(this.#portablePythonDir,{recursive:true,force:true}).catch(()=>{})
      this.#shimIdentity=''
      return this.detect()
    })
  }

  async runUvTool({
    action='install',
    pkg='',
    pythonVersion='',
    extraArgs=[],
    timeoutMs=95_000,
  }={}){
    const cleanPkg=String(pkg||'').trim()
    if(!cleanPkg||!/^[A-Za-z0-9][A-Za-z0-9._[\],=@<>!~+-]{0,127}$/.test(cleanPkg)){
      throw Error(`invalid Python tool package: ${pkg}`)
    }
    const snap=await this.ensureReady({allowAutoInstall:true})
    if(!snap.uvPath){
      throw Error(envPythonText('err.toolchainMissing'))
    }
    await mkdir(this.#uvToolsDir,{recursive:true})
    await mkdir(this.#uvToolBinDir,{recursive:true})
    await mkdir(this.#uvCacheDir,{recursive:true})

    const safeExtra=Array.isArray(extraArgs)
      ?extraArgs.filter(a=>typeof a==='string'&&a.length<=120).slice(0,12)
      :[]

    const runWithIndex=async indexUrl=>{
      const args=action==='uninstall'
        ?['tool','uninstall',cleanPkg]
        :[
            'tool',
            'install',
            cleanPkg,
            '--force',
            '--default-index',
            indexUrl,
            ...(snap.pythonPath?['--python',snap.pythonPath]:(pythonVersion?['--python',String(pythonVersion)]:[])),
            ...safeExtra,
          ]
      if(typeof this.#probeExec==='function'){
        const out=await this.#probeExec(snap.uvPath,args)
        return {ok:true,exitCode:0,stdout:String(out||''),stderr:'',toolBinDir:this.#uvToolBinDir,shimsDir:this.#shimsDir}
      }
      const env=this.#buildUvEnvironment({
        UV_DEFAULT_INDEX:indexUrl,
        PIP_INDEX_URL:indexUrl,
      })
      const {stdout,stderr}=await execFileAsync(snap.uvPath,args,{
        timeout:Math.min(Math.max(5_000,Number(timeoutMs)||95_000),115_000),
        maxBuffer:1024*1024,
        windowsHide:true,
        env,
      })
      return {
        ok:true,
        exitCode:0,
        stdout:String(stdout||''),
        stderr:String(stderr||''),
        toolBinDir:this.#uvToolBinDir,
        shimsDir:this.#shimsDir,
      }
    }

    const primaryIndex=this.activePyPiIndexUrl()
    try{
      return await runWithIndex(primaryIndex)
    }catch(err){
      if(action!=='uninstall'&&primaryIndex!=='https://pypi.org/simple'){
        try{
          return await runWithIndex('https://pypi.org/simple')
        }catch{}
      }
      return {
        ok:false,
        exitCode:Number(err?.code)||1,
        stdout:String(err?.stdout||''),
        stderr:String(err?.stderr||err?.message||err||''),
        toolBinDir:this.#uvToolBinDir,
        shimsDir:this.#shimsDir,
      }
    }
  }
}
