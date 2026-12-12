import {execFile,spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,readdirSync} from 'node:fs'
import {mkdir,readFile,realpath,rename,rm,stat,writeFile} from 'node:fs/promises'
import {delimiter,dirname,isAbsolute,join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {PERMISSION_POLICIES,PRECONFIGURED_AGENT_SPECS,agentHubText} from './index.mjs'

const execFileAsync=promisify(execFile)
const SAFE_AGENT_KEY=/^[a-z0-9][a-z0-9._-]{0,63}$/
const MAX_VERSION_PROBES=4
const MAX_NATIVE_SESSIONS=4096
const NATIVE_SESSION_PROTOCOLS=new Set(['claude-stream-json','codex-json','opencode-json'])
const SAFE_NATIVE_SESSION_ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/

function isPlainObject(v){
  return Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
}

export function stripAnsi(raw){
  return String(raw||'')
    .replace(/\x1B\[[?!>]?[\d;]*[A-Za-z]/g,'')
    .replace(/\x1B\][^\x07]*\x07/g,'')
    .replace(/\x1B\][^\x1B]*\x1B\\/g,'')
    .replace(/\x1B[a-zA-Z]/g,'')
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g,'')
}

export function parseVersionToken(raw){
  for(const line of stripAnsi(raw).split('\n')){
    const value=line.trim()
    if(value.length>192)continue
    const simple=/^v?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z._+-]+)?)(?:\s+\([^()]{1,72}\))?$/.exec(value)
    if(simple)return simple[1]
    const labeled=/^[a-z][a-z0-9_.-]*(?: [a-z][a-z0-9_.-]*){0,2}[: ]+v?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z._+-]+)?)(?:\s+\([^()]{1,72}\))?$/i.exec(value)
    if(labeled)return labeled[1]
  }
  return ''
}

export function splitArgsString(raw){
  const s=String(raw||'').trim()
  if(!s)return []
  const out=[]
  const re=/[^\s"']+|"([^"]*)"|'([^']*)'/g
  let m
  while((m=re.exec(s))!==null){
    out.push(m[1]!==undefined?m[1]:(m[2]!==undefined?m[2]:m[0]))
  }
  return out.slice(0,32)
}

export function buildWindowsCmdInvocation(comspec,cmdFile,args=[]){
  const escapeArg=raw=>{
    let s=String(raw??'').replace(/\r?\n/g,' ')
    s=s.replace(/(\\*)"/g,'$1$1\\"')
    s=s.replace(/(\\+)$/,'$1$1')
    s=`"${s}"`
    return s.replace(/([()%!^"<>&|])/g,'^$1')
  }
  const safeBin=`"${String(cmdFile??'').replace(/"/g,'')}"`
  const cmdLine=[safeBin,...args.map(escapeArg)].join(' ')
  return {
    bin:comspec||'cmd.exe',
    args:['/d','/s','/c',`"${cmdLine}"`],
    windowsVerbatimArguments:true,
  }
}

function summarizeToolInput(input){
  if(!input)return ''
  if(typeof input==='string')return input.slice(0,240)
  for(const k of ['command','cmd','file_path','path','pattern','query','url']){
    if(typeof input[k]==='string'&&input[k].trim())return String(input[k]).trim().slice(0,240)
  }
  try{
    return JSON.stringify(input).slice(0,240)
  }catch{
    return ''
  }
}

/**
 * Pure parser for Claude Code / Cursor CLI `--output-format stream-json` JSONL lines
 * (adapted from InkNexus 17 `dynamic-api-router.ts`).
 */
export function parseClaudeStreamJson(rawStdout){
  const cleaned=stripAnsi(rawStdout)
  const events=[]
  const textParts=[]
  let nativeSessionId=''
  let inputTokens=0
  let outputTokens=0
  let parsedAnyJson=false
  let failure=''

  for(const rawLine of cleaned.split(/\r?\n/)){
    const line=rawLine.trim()
    if(!line||!line.startsWith('{'))continue
    let ev
    try{ev=JSON.parse(line)}catch{continue}
    parsedAnyJson=true

    if(ev.type==='system'&&ev.session_id){
      nativeSessionId=String(ev.session_id)
    }else if(ev.session_id&&!nativeSessionId){
      nativeSessionId=String(ev.session_id)
    }

    if(ev.type==='assistant'&&Array.isArray(ev.message?.content)){
      for(const block of ev.message.content){
        if(block?.type==='thinking'&&block.thinking){
          events.push({
            kind:'reasoning',
            status:'succeeded',
            title:'Thinking',
            text:String(block.thinking).slice(0,12000),
          })
        }else if(block?.type==='tool_use'&&block.name){
          events.push({
            kind:'tool',
            status:'succeeded',
            title:agentHubText('run.turnToolTitle',{name:String(block.name)}),
            input:summarizeToolInput(block.input),
          })
        }else if(block?.type==='text'&&typeof block.text==='string'){
          textParts.push(block.text)
        }
      }
      if(ev.message?.usage){
        inputTokens=Number(ev.message.usage.input_tokens)||inputTokens
        outputTokens=Number(ev.message.usage.output_tokens)||outputTokens
      }
    }else if(ev.type==='result'){
      if(ev.is_error===true)failure=typeof ev.result==='string'&&ev.result?ev.result:'Claude CLI reported an error'
      if(typeof ev.result==='string'&&ev.result.trim()&&textParts.length===0){
        textParts.push(ev.result)
      }
      const u=ev.usage||ev.result?.usage
      if(u){
        inputTokens=Number(u.input_tokens)||inputTokens
        outputTokens=Number(u.output_tokens)||outputTokens
      }
      if(ev.session_id&&!nativeSessionId)nativeSessionId=String(ev.session_id)
    }
  }

  if(!parsedAnyJson)return parseGenericCliOutput(rawStdout)
  return {
    replyText:textParts.join('\n').trim(),
    failure,
    processEvents:events,
    nativeSessionId,
    inputTokens,
    outputTokens,
  }
}

/**
 * Pure parser for OpenAI Codex `codex exec --json` JSONL event stream.
 */
export function parseCodexJsonStream(rawStdout){
  const cleaned=stripAnsi(rawStdout)
  const events=[]
  const textParts=[]
  let nativeSessionId=''
  let inputTokens=0
  let outputTokens=0
  let parsedAnyJson=false
  let failure=''

  for(const rawLine of cleaned.split(/\r?\n/)){
    const line=rawLine.trim()
    if(!line||!line.startsWith('{'))continue
    let ev
    try{ev=JSON.parse(line)}catch{continue}
    parsedAnyJson=true

    if(ev.type==='thread.started'&&ev.thread_id){
      nativeSessionId=String(ev.thread_id)
    }else if(ev.thread_id&&!nativeSessionId){
      nativeSessionId=String(ev.thread_id)
    }

    if(ev.type==='turn.failed'||ev.type==='error'){
      failure=ev.error?.message||ev.message||'Codex CLI reported an error'
    }
    const item=ev.item
    if((ev.type==='item.completed'||ev.type==='item.updated')&&item){
      if(item.type==='reasoning'&&item.text){
        if(ev.type==='item.completed'){
          events.push({
            kind:'reasoning',
            status:'succeeded',
            title:'Reasoning',
            text:String(item.text).slice(0,12000),
          })
        }
      }else if(item.type==='command_execution'&&ev.type==='item.completed'){
        events.push({
          kind:'tool',
          status:item.exit_code===0||item.exit_code===undefined?'succeeded':'failed',
          title:agentHubText('run.turnToolTitle',{name:'shell'}),
          input:String(item.command||'').slice(0,240),
          output:String(item.aggregated_output||'').slice(0,1200),
        })
      }else if((item.type==='mcp_tool_call'||item.type==='file_change')&&ev.type==='item.completed'){
        events.push({
          kind:'tool',
          status:'succeeded',
          title:agentHubText('run.turnToolTitle',{name:item.tool||item.type}),
          input:summarizeToolInput(item),
        })
      }else if((item.type==='agent_message'||item.type==='message')&&ev.type==='item.completed'){
        if(typeof item.text==='string'&&item.text.trim())textParts.push(item.text)
      }
    }else if(ev.type==='turn.completed'&&ev.usage){
      inputTokens=Number(ev.usage.input_tokens)||inputTokens
      outputTokens=Number(ev.usage.output_tokens)||outputTokens
    }else if(ev.type==='message'&&typeof ev.content==='string'){
      textParts.push(ev.content)
    }
  }

  if(!parsedAnyJson)return parseGenericCliOutput(rawStdout)
  return {
    replyText:textParts.join('\n').trim(),
    failure,
    processEvents:events,
    nativeSessionId,
    inputTokens,
    outputTokens,
  }
}

/**
 * Pure parser for Gemini CLI / Qwen Code / OpenCode / Pi JSONL streams, falling back cleanly to ANSI-stripped text.
 */
export function parseFlexibleJsonOrTextStream(rawStdout){
  const cleaned=stripAnsi(rawStdout)
  const events=[]
  const textParts=[]
  let nativeSessionId=''
  let inputTokens=0
  let outputTokens=0
  let jsonCount=0

  for(const rawLine of cleaned.split(/\r?\n/)){
    const line=rawLine.trim()
    if(!line||!line.startsWith('{'))continue
    let ev
    try{ev=JSON.parse(line)}catch{continue}
    jsonCount+=1

    if(ev.session_id||ev.sessionID||ev.sessionId){
      nativeSessionId=String(ev.session_id||ev.sessionID||ev.sessionId)
    }
    if(ev.type==='message'&&ev.role==='assistant'&&typeof ev.content==='string'){
      textParts.push(ev.content)
    }else if(ev.type==='text'&&typeof ev.part?.text==='string'){
      textParts.push(ev.part.text)
    }else if(ev.type==='text'&&typeof ev.text==='string'){
      textParts.push(ev.text)
    }else if(ev.type==='message_end'&&ev.message?.content){
      const c=ev.message.content
      if(typeof c==='string')textParts.push(c)
      else if(Array.isArray(c)){
        for(const b of c){
          if(b?.type==='text'&&b.text)textParts.push(b.text)
        }
      }
    }else if((ev.type==='tool_use'||ev.type==='tool_call')&&(ev.tool_name||ev.name||ev.part?.tool)){
      events.push({
        kind:'tool',
        status:'succeeded',
        title:agentHubText('run.turnToolTitle',{name:String(ev.tool_name||ev.name||ev.part?.tool)}),
        input:summarizeToolInput(ev.parameters||ev.input||ev.part?.state?.input),
      })
    }else if(typeof ev.response==='string'&&ev.response.trim()&&textParts.length===0){
      textParts.push(ev.response)
    }
    const u=ev.stats||ev.usage||ev.part?.tokens
    if(u){
      inputTokens=Number(u.input_tokens||u.inputTokens||u.input)||inputTokens
      outputTokens=Number(u.output_tokens||u.outputTokens||u.output)||outputTokens
    }
  }

  if(jsonCount===0)return parseGenericCliOutput(rawStdout)
  return {
    replyText:textParts.join('').trim(),
    processEvents:events,
    nativeSessionId,
    inputTokens,
    outputTokens,
  }
}

export function parseGenericCliOutput(rawStdout){
  return {
    replyText:stripAnsi(rawStdout).trim(),
    processEvents:[],
    nativeSessionId:'',
    inputTokens:0,
    outputTokens:0,
  }
}

function defaultHubConfig(){
  return {
    schema:'s17.agent.hub/1',
    defaultAgentKey:'',
    defaultPermissionPolicy:'auto', // 'manual' | 'auto' | 'yolo'
    overrides:{}, // { [agentKey]: { enabledInChat, customCommand, extraArgs, models, baseUrl, apiKey } }
    customAgents:[], // [{ key, name, command, argsTemplate, models }]
  }
}

function listSubdirsSafe(dirPath,suffix='',limit=5){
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

async function mapWithConcurrency(items,limit,workerFn){
  const results=new Array(items.length)
  let nextIdx=0
  const runners=Array.from({length:Math.min(limit,items.length)},async()=>{
    while(nextIdx<items.length){
      const idx=nextIdx++
      results[idx]=await workerFn(items[idx],idx)
    }
  })
  await Promise.all(runners)
  return results
}

export class AgentHubManager {
  #dataDir
  #configPath
  #sessionsPath
  #platform
  #arch
  #env
  #envBridge
  #probeExec
  #spawnFn
  #terminalLauncher
  #config=defaultHubConfig()
  #nativeSessions=new Map()
  #sessionWrites=Promise.resolve()
  #cachedScan=null
  #osCatalogCache=null
  #scanInFlight
  #installingKeys=new Set()
  #envInstallingPkgs=new Set()
  #npmBusy=false
  #activeRuns=new Map()

  constructor({
    dataDir,
    platform=process.platform,
    arch=process.arch,
    env=process.env,
    envBridge=null,
    probeExec=null,
    spawnFn=spawn,
    terminalLauncher=null,
  }){
    this.#dataDir=resolve(dataDir)
    this.#configPath=join(this.#dataDir,'agent-hub-v1.json')
    this.#sessionsPath=join(this.#dataDir,'native-sessions-scoped-v1.json')
    this.#platform=platform
    this.#arch=arch
    this.#env=env
    this.#envBridge=envBridge
    this.#probeExec=probeExec
    this.#spawnFn=spawnFn
    this.#terminalLauncher=terminalLauncher
  }

  static async open(opts){
    const mgr=new AgentHubManager(opts)
    await mgr.#loadState()
    return mgr
  }

  async #loadState(){
    await mkdir(this.#dataDir,{recursive:true})
    try{
      const raw=JSON.parse(await readFile(this.#configPath,'utf8'))
      if(isPlainObject(raw)){
        const base=defaultHubConfig()
        if(typeof raw.defaultAgentKey==='string')base.defaultAgentKey=raw.defaultAgentKey.trim()
        if(PERMISSION_POLICIES.includes(raw.defaultPermissionPolicy)){
          base.defaultPermissionPolicy=raw.defaultPermissionPolicy
        }
        if(isPlainObject(raw.overrides))base.overrides=raw.overrides
        if(Array.isArray(raw.customAgents))base.customAgents=raw.customAgents.slice(0,32)
        this.#config=base
      }
    }catch{}
    try{
      const rawSes=JSON.parse(await readFile(this.#sessionsPath,'utf8'))
      if(isPlainObject(rawSes)){
        const rows=Object.entries(rawSes).filter(([key,id])=>
          /^[a-f0-9]{64}$/.test(key)&&typeof id==='string'&&SAFE_NATIVE_SESSION_ID.test(id))
        this.#nativeSessions=new Map(rows.slice(-MAX_NATIVE_SESSIONS))
      }
    }catch{}
  }

  async #saveConfig(){
    await mkdir(this.#dataDir,{recursive:true})
    const tmp=join(this.#dataDir,`.agent-hub-${randomUUID()}.tmp`)
    await writeFile(tmp,JSON.stringify(this.#config,null,2)+'\n','utf8')
    await rename(tmp,this.#configPath)
  }

  #saveNativeSession(key,id){
    const saving=this.#sessionWrites.then(async()=>{
      const next=new Map(this.#nativeSessions)
      next.delete(key)
      next.set(key,id)
      if(next.size>MAX_NATIVE_SESSIONS)next.delete(next.keys().next().value)
      const tmp=join(this.#dataDir,'.native-ses-'+randomUUID()+'.tmp')
      try{
        await writeFile(tmp,JSON.stringify(Object.fromEntries(next))+'\n',{encoding:'utf8',mode:0o600,flag:'wx'})
        await rename(tmp,this.#sessionsPath)
        this.#nativeSessions=next
      }finally{
        await rm(tmp,{force:true}).catch(()=>{})
      }
    })
    this.#sessionWrites=saving.catch(()=>{})
    return saving
  }

  #userHomeDir(){
    return this.#env.HOME||this.#env.USERPROFILE||''
  }

  async #readEnvToolchains(){
    let nodeSnap=null
    let gitSnap=null
    let pythonSnap=null
    if(this.#envBridge){
      ;[nodeSnap,gitSnap,pythonSnap]=await Promise.all([
        this.#envBridge.describeNode?.().catch(()=>null),
        this.#envBridge.describeGit?.().catch(()=>null),
        this.#envBridge.describePython?.().catch(()=>null),
      ])
    }
    return {nodeSnap,gitSnap,pythonSnap}
  }

  async #discoverOsHostCatalog(){
    if(this.#env.S17_IDE_DISCOVERY_JSON){
      try{
        const parsed=JSON.parse(this.#env.S17_IDE_DISCOVERY_JSON)
        const apps=Array.isArray(parsed?.installedApps)
          ?parsed.installedApps
              .filter(a=>a&&typeof a.installDir==='string')
              .map(a=>({
                name:String(a.name||'').trim(),
                nameLower:String(a.nameLower||a.name||'').trim().toLowerCase(),
                version:String(a.version||'').trim(),
                installDir:String(a.installDir).trim(),
              }))
          :[]
        return {
          toolDirs:Array.isArray(parsed?.toolDirs)?parsed.toolDirs:[],
          installedApps:apps,
        }
      }catch{}
    }
    if(typeof this.#probeExec==='function'){
      return {toolDirs:[],installedApps:[]}
    }
    if(this.#osCatalogCache&&Date.now()-this.#osCatalogCache.at<30_000){
      return this.#osCatalogCache.value
    }

    const toolDirs=[]
    const installedApps=[]
    const addToolDir=d=>{if(typeof d==='string'&&d.trim()&&existsSync(d.trim()))toolDirs.push(d.trim())}
    const addIdeDir=(name,ver,dir)=>{
      const cleanDir=String(dir||'').trim().replace(/^"+|"+$/g,'').replace(/[\\/]+$/,'')
      if(!cleanDir||!existsSync(cleanDir))return
      installedApps.push({
        name:String(name||'').trim(),
        nameLower:String(name||'').trim().toLowerCase(),
        version:String(ver||'').trim(),
        installDir:cleanDir,
      })
      addToolDir(join(cleanDir,'bin'))
      addToolDir(join(cleanDir,'resources','app','bin'))
      addToolDir(join(cleanDir,'Scripts'))
    }

    const home=this.#userHomeDir()
    if(this.#platform==='win32'){
      try{
        const psBin=this.#env.SystemRoot
          ?join(this.#env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
          :'powershell.exe'
        const script=[
          "$nodeKeys=@('HKCU:\\Software\\Node.js','HKLM:\\Software\\Node.js','HKLM:\\Software\\WOW6432Node\\Software\\Node.js');",
          'Get-ItemProperty $nodeKeys -ErrorAction SilentlyContinue | ForEach-Object { if($_.InstallPath){Write-Output ("TOOL`t"+[string]$_.InstallPath)} };',
          "$pyKeys=@('HKCU:\\Software\\Python\\PythonCore\\*\\InstallPath','HKLM:\\Software\\Python\\PythonCore\\*\\InstallPath','HKLM:\\Software\\WOW6432Node\\Software\\Python\\PythonCore\\*\\InstallPath');",
          'Get-ItemProperty $pyKeys -ErrorAction SilentlyContinue | ForEach-Object { if($_."(default)"){Write-Output ("TOOL`t"+[string]$_."(default)");Write-Output ("TOOL`t"+(Join-Path ([string]$_."(default)") "Scripts"))} };',
          "$unKeys=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*');",
          "Get-ItemProperty $unKeys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Antigravity|Trae|ZCode|Qoder|Cursor|Windsurf|CodeBuddy|OpenCodex|Anaconda|Miniconda|Miniforge|Node\\.js' } | ForEach-Object {",
          '  $dir=[string]$_.InstallLocation;',
          '  if(-not $dir -and $_.UninstallString -match "^`"?([A-Za-z]:\\\\[^`"]+\\\\)[^\\\\`"]+\\.(exe|bat)`"?"){$dir=$Matches[1]};',
          '  if($dir){Write-Output ("APP`t"+([string]$_.DisplayName)+"`t"+([string]$_.DisplayVersion)+"`t"+$dir)}',
          '}',
        ].join('')
        const {stdout}=await execFileAsync(psBin,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],{
          timeout:3600,
          maxBuffer:192*1024,
          windowsHide:true,
        })
        for(const raw of String(stdout||'').split(/\r?\n/)){
          const parts=raw.trim().split('\t')
          if(parts[0]==='TOOL'&&parts[1]){
            addToolDir(parts[1])
          }else if(parts[0]==='APP'&&parts[3]){
            if(/anaconda|miniconda|miniforge|node\.js/i.test(parts[1]||'')){
              addToolDir(parts[3])
              addToolDir(join(parts[3],'Scripts'))
            }else{
              addIdeDir(parts[1],parts[2],parts[3])
            }
          }
        }
      }catch{}

      const knownFolderNames=[
        'Antigravity','Antigravity IDE','Trae','Trae CN','TRAE SOLO',
        'Cursor','cursor','Qoder','ZCode','CodeBuddy','CodeBuddy CN','Windsurf',
      ]
      const baseRoots=[]
      if(this.#env.LOCALAPPDATA)baseRoots.push(join(this.#env.LOCALAPPDATA,'Programs'))
      if(this.#env.PROGRAMFILES)baseRoots.push(this.#env.PROGRAMFILES)
      for(const drv of ['D:\\','E:\\','F:\\','G:\\']){
        if(!existsSync(drv))continue
        for(const sub of ['Program','Programs','Programs Installer']){
          const full=join(drv,sub)
          if(existsSync(full))baseRoots.push(full)
        }
        const nodeRoot=join(drv,'Programs Installer','node')
        if(existsSync(nodeRoot))addToolDir(nodeRoot)
        const condaRoot=join(drv,'Program','anaconda3')
        if(existsSync(condaRoot)){
          addToolDir(condaRoot)
          addToolDir(join(condaRoot,'Scripts'))
        }
      }
      for(const rootDir of baseRoots){
        for(const folder of knownFolderNames){
          const candidate=join(rootDir,folder)
          if(existsSync(candidate)){
            const already=installedApps.some(a=>a.installDir.toLowerCase()===candidate.toLowerCase())
            if(!already)addIdeDir(folder,'',candidate)
          }
        }
      }
    }else if(this.#platform==='darwin'){
      const appRoots=['/Applications',...(home?[join(home,'Applications')]:[])]
      const macBundles=[
        'Antigravity.app','Cursor.app','Trae.app','Trae CN.app',
        'Qoder.app','ZCode.app','CodeBuddy.app','CodeBuddy CN.app','Windsurf.app',
      ]
      for(const rootDir of appRoots){
        for(const bundle of macBundles){
          const appDir=join(rootDir,bundle)
          if(!existsSync(appDir))continue
          let plistVer=''
          try{
            const plist=await readFile(join(appDir,'Contents','Info.plist'),'utf8')
            const m=/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)
            if(m?.[1])plistVer=m[1].trim()
          }catch{}
          installedApps.push({
            name:bundle.replace(/\.app$/i,''),
            nameLower:bundle.replace(/\.app$/i,'').toLowerCase(),
            version:plistVer,
            installDir:appDir,
          })
          addToolDir(join(appDir,'Contents','Resources','app','bin'))
        }
      }
    }else{
      const linuxRoots=['/opt',...(home?[join(home,'.local','share')]:[])]
      for(const rootDir of linuxRoots){
        for(const folder of ['Antigravity','antigravity','Cursor','cursor','Trae','trae','Qoder','qoder','ZCode','zcode','CodeBuddy','codebuddy','Windsurf','windsurf']){
          const dir=join(rootDir,folder)
          if(existsSync(dir))addIdeDir(folder,'',dir)
        }
      }
    }

    const value={
      toolDirs:[...new Set(toolDirs)],
      installedApps,
    }
    this.#osCatalogCache={at:Date.now(),value}
    return value
  }

  #collectSearchDirs(nodeSnap,gitSnap,pythonSnap=null,osCatalog=null){
    const systemDirs=[]
    const managedDirs=[]
    const addSys=p=>{if(typeof p==='string'&&p.trim())systemDirs.push(p.trim())}
    const addSysAll=arr=>{for(const p of arr)addSys(p)}

    if(nodeSnap?.globalBinDir)managedDirs.push(nodeSnap.globalBinDir)
    if(nodeSnap?.shimsDir)managedDirs.push(nodeSnap.shimsDir)
    if(pythonSnap?.toolBinDir)managedDirs.push(pythonSnap.toolBinDir)
    if(pythonSnap?.shimsDir)managedDirs.push(pythonSnap.shimsDir)
    if(nodeSnap?.binDir)addSys(nodeSnap.binDir)
    if(pythonSnap?.binDir)addSys(pythonSnap.binDir)
    if(gitSnap?.shimsDir)addSys(gitSnap.shimsDir)
    if(Array.isArray(osCatalog?.toolDirs))addSysAll(osCatalog.toolDirs)

    const pathVar=this.#env.PATH||this.#env.Path||''
    for(const seg of String(pathVar).split(delimiter))addSys(seg)

    const home=this.#userHomeDir()
    if(this.#platform==='win32'){
      if(this.#env.APPDATA){
        addSys(join(this.#env.APPDATA,'npm'))
        addSysAll(listSubdirsSafe(join(this.#env.APPDATA,'nvm')))
      }
      if(this.#env.LOCALAPPDATA){
        addSys(join(this.#env.LOCALAPPDATA,'pnpm'))
        addSys(join(this.#env.LOCALAPPDATA,'Programs','Antigravity','bin'))
        addSys(join(this.#env.LOCALAPPDATA,'Programs','Antigravity IDE','bin'))
        addSys(join(this.#env.LOCALAPPDATA,'Programs','claude','bin'))
        addSys(join(this.#env.LOCALAPPDATA,'Programs','cursor-agent'))
        addSys(join(this.#env.LOCALAPPDATA,'Microsoft','WinGet','Links'))
        addSysAll(listSubdirsSafe(join(this.#env.LOCALAPPDATA,'fnm','node-versions'),'installation'))
      }
      if(home){
        addSys(join(home,'.gemini','bin'))
        addSys(join(home,'.cursor','bin'))
        addSys(join(home,'.trae','bin'))
        addSys(join(home,'.trae-cn','bin'))
        addSys(join(home,'.qoder','bin'))
        addSys(join(home,'.zcode','bin'))
        addSys(join(home,'.zcode','cli','bin'))
        addSys(join(home,'.codebuddy','bin'))
        addSys(join(home,'.kimi','bin'))
        addSys(join(home,'.local','bin'))
        addSys(join(home,'.bun','bin'))
        addSys(join(home,'.cargo','bin'))
        addSys(join(home,'.volta','bin'))
        addSys(join(home,'scoop','shims'))
      }
      addSys(this.#env.NVM_SYMLINK)
      addSys(this.#env.FNM_MULTISHELL_PATH)
    }else{
      if(this.#platform==='darwin'){
        addSys('/opt/homebrew/bin')
        addSys('/usr/local/bin')
        addSys('/opt/local/bin')
      }else{
        addSys('/usr/local/bin')
        addSys('/usr/bin')
        addSys('/snap/bin')
        addSys('/home/linuxbrew/.linuxbrew/bin')
      }
      if(home){
        addSys(join(home,'.gemini','bin'))
        addSys(join(home,'.cursor','bin'))
        addSys(join(home,'.trae','bin'))
        addSys(join(home,'.trae-cn','bin'))
        addSys(join(home,'.qoder','bin'))
        addSys(join(home,'.zcode','bin'))
        addSys(join(home,'.codebuddy','bin'))
        addSys(join(home,'.kimi','bin'))
        addSys(join(home,'.local','bin'))
        addSys(join(home,'.npm-global','bin'))
        addSys(join(home,'.bun','bin'))
        addSys(join(home,'.cargo','bin'))
        addSys(join(home,'.volta','bin'))
        addSys(join(home,'.local','share','pnpm'))
        addSys(join(home,'.local','share','fnm','aliases','default','bin'))
        addSysAll(listSubdirsSafe(join(home,'.nvm','versions','node'),'bin'))
      }
    }
    return {
      managedDirs:[...new Set(managedDirs)],
      systemDirs:[...new Set(systemDirs)],
    }
  }

  #candidateFileNames(binName){
    if(this.#platform==='win32'){
      if(/\.(?:exe|cmd|bat|ps1)$/i.test(binName))return [binName]
      return [`${binName}.exe`,`${binName}.cmd`,`${binName}.bat`,binName]
    }
    return [binName]
  }

  #findSystemNodeBinary(systemDirs=[]){
    const names=this.#platform==='win32'?['node.exe']:['node']
    for(const dir of systemDirs){
      for(const fn of names){
        const cand=join(dir,fn)
        if(existsSync(cand))return cand
      }
    }
    return ''
  }

  #resolveJsEntryForFound(binPath,jsEntries,nodeSnap){
    if(!Array.isArray(jsEntries)||jsEntries.length===0)return ''
    const roots=[]
    if(nodeSnap?.globalPrefixDir){
      roots.push(
        join(nodeSnap.globalPrefixDir,'node_modules'),
        join(nodeSnap.globalPrefixDir,'lib','node_modules'),
      )
    }
    if(binPath){
      const dir=dirname(binPath)
      roots.push(
        join(dir,'node_modules'),
        join(dirname(dir),'node_modules'),
        join(dirname(dir),'lib','node_modules'),
      )
    }
    for(const r of roots){
      for(const rel of jsEntries){
        const full=join(r,...rel.split('/'))
        if(existsSync(full))return full
      }
    }
    return ''
  }

  async #runVersionProbe(targetPath,jsEntry,nodeSnap,gitSnap,pythonSnap=null,systemDirs=null){
    if(typeof this.#probeExec==='function'){
      return this.#probeExec(targetPath,['--version'],{jsEntry})
    }
    const cleanEnv={...this.#env}
    delete cleanEnv.CLAUDECODE
    delete cleanEnv.ELECTRON_RUN_AS_NODE
    if(gitSnap?.claudeCodeEnv?.CLAUDE_CODE_GIT_BASH_PATH){
      cleanEnv.CLAUDE_CODE_GIT_BASH_PATH=gitSnap.claudeCodeEnv.CLAUDE_CODE_GIT_BASH_PATH
    }
    const effectiveSysDirs=systemDirs||this.#collectSearchDirs(nodeSnap,gitSnap,pythonSnap).systemDirs
    const sysNodeBin=this.#findSystemNodeBinary(effectiveSysDirs)
    const sysNodeDir=sysNodeBin?dirname(sysNodeBin):''
    const prepend=[
      nodeSnap?.shimsDir,
      nodeSnap?.binDir,
      sysNodeDir,
      pythonSnap?.toolBinDir,
      pythonSnap?.shimsDir,
      pythonSnap?.binDir,
      gitSnap?.shimsDir,
    ].filter(Boolean)
    if(prepend.length){
      cleanEnv.PATH=`${prepend.join(delimiter)}${delimiter}${cleanEnv.PATH||cleanEnv.Path||''}`
    }

    const nodePath=jsEntry&&(nodeSnap?.nodePath||sysNodeBin)
    if(nodePath){
      if(nodeSnap?.nodePath&&nodeSnap?.useElectronRunAsNode)cleanEnv.ELECTRON_RUN_AS_NODE='1'
      const {stdout,stderr}=await execFileAsync(nodePath,[jsEntry,'--version'],{
        timeout:4000,
        maxBuffer:128*1024,
        windowsHide:true,
        env:cleanEnv,
      })
      return String(stdout||stderr||'').trim()
    }

    if(this.#platform==='win32'&&/\.(?:cmd|bat)$/i.test(targetPath)){
      const comspec=this.#env.ComSpec||this.#env.COMSPEC||'cmd.exe'
      const inv=buildWindowsCmdInvocation(comspec,targetPath,['--version'])
      const {stdout,stderr}=await execFileAsync(inv.bin,inv.args,{
        timeout:4000,
        maxBuffer:128*1024,
        windowsHide:true,
        windowsVerbatimArguments:inv.windowsVerbatimArguments,
        env:cleanEnv,
      })
      return String(stdout||stderr||'').trim()
    }

    const {stdout,stderr}=await execFileAsync(targetPath,['--version'],{
      timeout:4000,
      maxBuffer:128*1024,
      windowsHide:true,
      env:cleanEnv,
    })
    return String(stdout||stderr||'').trim()
  }

  async #inspectLocalAuthAndModels(spec,override){
    const home=this.#userHomeDir()
    const detectedModels=[]
    let hasAuth=false

    if(override?.apiKey&&String(override.apiKey).trim()){
      hasAuth=true
    }
    for(const envKey of spec.envKeyNames||[]){
      if(this.#env[envKey]&&String(this.#env[envKey]).trim()){
        hasAuth=true
      }
    }

    if(home){
      for(const rel of spec.configHints||[]){
        const p=join(home,...rel.split('/'))
        if(existsSync(p)){
          hasAuth=true
          break
        }
      }

      // Dynamic model discovery from local Claude Code / Codex / Gemini / Qwen settings (Orca pattern: avoid stale static lists!)
      if(spec.key==='claude-code'){
        try{
          const ccSettings=JSON.parse(await readFile(join(home,'.claude','settings.json'),'utf8'))
          const m=ccSettings?.model||ccSettings?.env?.ANTHROPIC_MODEL||ccSettings?.env?.ANTHROPIC_DEFAULT_SONNET_MODEL
          if(typeof m==='string'&&m.trim())detectedModels.push(m.trim())
          for(const k of ['ANTHROPIC_DEFAULT_SONNET_MODEL','ANTHROPIC_DEFAULT_OPUS_MODEL','ANTHROPIC_DEFAULT_HAIKU_MODEL']){
            const v=ccSettings?.env?.[k]
            if(typeof v==='string'&&v.trim())detectedModels.push(v.trim())
          }
        }catch{}
      }else if(spec.key==='codex'){
        try{
          const toml=await readFile(join(home,'.codex','config.toml'),'utf8')
          const m=/^\s*model\s*=\s*["']([^"']+)["']/m.exec(toml)
          if(m?.[1])detectedModels.push(m[1].trim())
        }catch{}
      }else if(spec.key==='gemini'||spec.key==='qwen-code'){
        const folder=spec.key==='gemini'?'.gemini':'.qwen'
        try{
          const st=JSON.parse(await readFile(join(home,folder,'settings.json'),'utf8'))
          const m=st?.model?.name||st?.model
          if(typeof m==='string'&&m.trim())detectedModels.push(m.trim())
        }catch{}
      }
    }

    const userModels=Array.isArray(override?.models)
      ?override.models
      :String(override?.models||'')
          .split(',')
          .map(s=>s.trim())
          .filter(Boolean)

    const mergedModels=[...new Set([...userModels,...detectedModels,...(spec.fallbackModels||[])])]
    return {
      authState:hasAuth?'ready':'optional',
      models:mergedModels,
      defaultModel:mergedModels[0]||'',
    }
  }

  *#namedCandidates(dirs,binaries,source){
    for(const dir of dirs){
      for(const bin of binaries){
        for(const file of this.#candidateFileNames(bin)){
          const path=join(dir,file)
          if(existsSync(path))yield {path,source}
        }
      }
    }
  }

  *#managedCandidates(spec,{managedDirs,nodeSnap}){
    yield* this.#namedCandidates(managedDirs,spec.binaries,'managed')
    if(nodeSnap?.globalPrefixDir){
      const path=this.#resolveJsEntryForFound('',spec.jsEntries,nodeSnap)
      if(path)yield {path,source:'managed'}
    }
  }

  *#candidates(spec,customCommand,environment){
    if(customCommand){
      if(isAbsolute(customCommand)){
        if(existsSync(customCommand))yield {path:customCommand,source:'custom'}
      }else if(!/[\\/]/.test(customCommand)){
        yield* this.#namedCandidates([...environment.managedDirs,...environment.systemDirs],[customCommand],'custom')
      }
      return
    }
    yield* this.#managedCandidates(spec,environment)
    yield* this.#namedCandidates(environment.systemDirs,spec.binaries,'system')
  }

  async #firstVerified(candidates,spec,{nodeSnap,gitSnap,pythonSnap,systemDirs}){
    let firstFile
    let probes=0
    const visited=new Set()
    for(const {path,source} of candidates){
      const identity=this.#platform==='win32'?path.toLowerCase():path
      if(visited.has(identity))continue
      visited.add(identity)
      if(!(await stat(path).catch(()=>null))?.isFile())continue
      const jsEntry=/\.[cm]?js$/i.test(path)
        ?path
        :this.#resolveJsEntryForFound(path,source==='custom'?[]:spec.jsEntries,source==='managed'?nodeSnap:null)
      const version=parseVersionToken(await this.#runVersionProbe(path,jsEntry,nodeSnap,gitSnap,pythonSnap,systemDirs).catch(()=>''))
      const file={foundPath:path,source,installed:true,verified:Boolean(version),version,jsEntry}
      if(file.verified)return file
      firstFile??=file
      if(++probes>=MAX_VERSION_PROBES)break
    }
    return firstFile??{foundPath:'',source:'missing',installed:false,verified:false,version:'',jsEntry:''}
  }

  async #detectIdeCompanion(spec,environment){
    const comp=spec?.ideCompanion
    if(!comp)return null
    const {osCatalog,systemDirs,nodeSnap,gitSnap,pythonSnap}=environment
    const patterns=(comp.appPatterns||[]).map(s=>s.toLowerCase())
    const matchedApps=(osCatalog?.installedApps||[]).filter(app=>{
      const nl=String(app?.nameLower||app?.name||'').toLowerCase()
      return Boolean(nl)&&patterns.some(pat=>nl===pat||nl.startsWith(pat+' ')||nl.includes(pat))
    })

    const probeLauncherScript=async launcherPath=>{
      // Only probe non-GUI wrapper scripts (.cmd / .bat / shell wrapper), never spawn raw .exe GUI windows!
      if(this.#platform==='win32'&&!/\.(?:cmd|bat)$/i.test(launcherPath))return ''
      try{
        const out=await this.#runVersionProbe(launcherPath,'',nodeSnap,gitSnap,pythonSnap,systemDirs)
        return parseVersionToken(out)
      }catch{
        return ''
      }
    }

    for(const app of matchedApps){
      const checkBins=comp.launcherBins||[]
      const binDirs=[
        join(app.installDir,'bin'),
        join(app.installDir,'resources','app','bin'),
        join(app.installDir,'Contents','Resources','app','bin'),
      ]
      for(const bDir of binDirs){
        for(const bName of checkBins){
          for(const fn of this.#candidateFileNames(bName)){
            const cand=join(bDir,fn)
            if(existsSync(cand)){
              const ver=app.version||(await probeLauncherScript(cand))||'detected'
              return {idePath:cand,ideVersion:ver}
            }
          }
        }
      }
      for(const exeName of comp.mainExes||[]){
        const exeCand=join(app.installDir,exeName)
        if(existsSync(exeCand)){
          return {idePath:exeCand,ideVersion:app.version||'detected'}
        }
      }
      if(this.#platform==='darwin'&&app.installDir.endsWith('.app')&&existsSync(app.installDir)){
        return {idePath:app.installDir,ideVersion:app.version||'detected'}
      }
    }

    for(const {path:launcherPath} of this.#namedCandidates(systemDirs,comp.launcherBins||[],'ide')){
      if(this.#platform==='win32'&&!/\.(?:cmd|bat)$/i.test(launcherPath))continue
      const ver=await probeLauncherScript(launcherPath)
      if(ver)return {idePath:launcherPath,ideVersion:ver}
    }
    return null
  }

  async #inspectSingleSpec(spec,environment){
    const ov=this.#config.overrides?.[spec.key]||{}
    const customCmd=(typeof ov.customCommand==='string'?ov.customCommand.trim():'')||(spec.isCustom?spec.binaries[0]:'')
    let {foundPath,source,installed,verified,version,jsEntry}=
      await this.#firstVerified(this.#candidates(spec,customCmd,environment),spec,environment)
    let ideDetected=false

    if(!verified&&!customCmd&&spec.ideCompanion){
      const ideHit=await this.#detectIdeCompanion(spec,environment)
      if(ideHit){
        installed=true
        verified=false
        ideDetected=true
        source='ide'
        foundPath=ideHit.idePath
        version=ideHit.ideVersion
        jsEntry=''
      }
    }

    const {authState,models,defaultModel}=await this.#inspectLocalAuthAndModels(spec,ov)
    const enabledInChat=ov.enabledInChat!==false
    const readyInChat=verified&&enabledInChat
    const name=spec.isCustom?spec.customName:agentHubText(spec.nameKey)
    const vendor=spec.isCustom?agentHubText('badge.eco.custom'):agentHubText(spec.vendorKey)
    const description=spec.isCustom?(spec.customDesc||spec.command||''):agentHubText(spec.descKey)
    const managedPkg=spec.npmPackage||spec.uvPackage||''
    const installRuntime=spec.npmPackage?'node':(spec.uvPackage?'python':'')

    return {
      key:spec.key,
      agentId:spec.agentId,
      isCustom:Boolean(spec.isCustom),
      name,
      vendor,
      description,
      ecosystem:spec.ecosystem,
      protocol:spec.protocol,
      structuredChat:Boolean(spec.structuredChat),
      npmPackage:spec.npmPackage||'',
      uvPackage:spec.uvPackage||'',
      managedPackage:managedPkg,
      installRuntime,
      canInstallManaged:Boolean(managedPkg),
      installHintCmd:spec.installHintCmd||'',
      authCommand:spec.authCommand||(spec.binaries?.[0]||''),
      installed,
      verified,
      ideDetected,
      readyInChat,
      enabledInChat,
      installing:this.#installingKeys.has(spec.key),
      source, // 'system' | 'managed' | 'custom' | 'ide' | 'missing'
      version,
      executablePath:foundPath,
      jsEntry,
      authState,
      models,
      defaultModel,
      slashCommands:[...(spec.slashCommands||[])],
      override:{
        customCommand:customCmd,
        extraArgs:typeof ov.extraArgs==='string'?ov.extraArgs:'',
        models:Array.isArray(ov.models)?ov.models.join(', '):(typeof ov.models==='string'?ov.models:''),
        baseUrl:typeof ov.baseUrl==='string'?ov.baseUrl:'',
        hasApiKey:Boolean(ov.apiKey&&String(ov.apiKey).trim()),
      },
    }
  }

  #allSpecs(){
    const customs=(this.#config.customAgents||[])
      .filter(c=>c&&SAFE_AGENT_KEY.test(c.key)&&typeof c.name==='string'&&typeof c.command==='string')
      .map(c=>({
        key:c.key,
        agentId:`agent.custom.${c.key}`,
        isCustom:true,
        customName:c.name.trim(),
        customDesc:c.argsTemplate||c.command,
        ecosystem:'custom',
        protocol:'custom-template',
        structuredChat:false,
        binaries:[c.command.trim()],
        jsEntries:[],
        npmPackage:'',
        installHintCmd:c.command.trim(),
        authCommand:c.command.trim(),
        configHints:[],
        envKeyNames:[],
        fallbackModels:Array.isArray(c.models)?c.models:[],
        yoloFlags:[],
        autoFlags:[],
        planFlags:[],
        modelFlag:'--model',
        argsTemplate:typeof c.argsTemplate==='string'?c.argsTemplate:'-p {prompt}',
        slashCommands:[],
      }))
    return [...PRECONFIGURED_AGENT_SPECS,...customs]
  }

  detect(){
    if(!this.#scanInFlight){
      this.#scanInFlight=this.#scan().finally(()=>{this.#scanInFlight=undefined})
    }
    return this.#scanInFlight
  }

  async #redetect(){
    await this.#scanInFlight?.catch(()=>{})
    this.#cachedScan=null
    return this.detect()
  }

  async #scan(){
    const [{nodeSnap,gitSnap,pythonSnap},osCatalog]=await Promise.all([
      this.#readEnvToolchains(),
      this.#discoverOsHostCatalog(),
    ])
    const {managedDirs,systemDirs}=this.#collectSearchDirs(nodeSnap,gitSnap,pythonSnap,osCatalog)
    const specs=this.#allSpecs()

    const agents=await mapWithConcurrency(specs,6,spec=>
      this.#inspectSingleSpec(spec,{managedDirs,systemDirs,nodeSnap,gitSnap,pythonSnap,osCatalog}))

    this.#cachedScan={
      scannedAt:new Date().toISOString(),
      agents,
      envStatus:{
        nodeConnected:Boolean(nodeSnap),
        nodeReady:Boolean(nodeSnap?.ready),
        nodeVersion:nodeSnap?.nodeVersion||'',
        nodeSource:nodeSnap?.activeSource||'',
        pythonConnected:Boolean(pythonSnap),
        pythonReady:Boolean(pythonSnap?.ready),
        pythonVersion:pythonSnap?.pythonVersion?(pythonSnap.uvVersion?`${pythonSnap.pythonVersion} · uv ${pythonSnap.uvVersion}`:pythonSnap.pythonVersion):'',
        pythonSource:pythonSnap?.activeSource||'',
        gitConnected:Boolean(gitSnap),
        gitReady:Boolean(gitSnap?.ready),
        gitBashReady:Boolean(gitSnap?.bashReady),
        gitVersion:gitSnap?.gitVersion||'',
      },
    }
    return this.#buildHubSnapshot()
  }

  async describeHub(){
    if(!this.#cachedScan)return this.detect()
    return this.#buildHubSnapshot()
  }

  #buildHubSnapshot(){
    const {agents,envStatus,scannedAt}=this.#cachedScan
    const ready=agents.filter(a=>a.readyInChat)
    const preference=[this.#config.defaultAgentKey,'claude-code','codex','s17','gemini','qwen-code','deepseek-harness','opencode']
    const defaultAgentKey=preference.find(key=>ready.some(a=>a.key===key))||ready[0]?.key||''
    const sorted=[...agents].sort((a,b)=>{
      if(a.readyInChat!==b.readyInChat)return a.readyInChat?-1:1
      if(a.installed!==b.installed)return a.installed?-1:1
      const aDef=a.key===defaultAgentKey
      const bDef=b.key===defaultAgentKey
      if(aDef!==bDef)return aDef?-1:1
      return 0
    })
    return {
      readyCount:ready.length,
      installedCount:agents.filter(a=>a.installed).length,
      totalCount:agents.length,
      defaultAgentKey,
      defaultPermissionPolicy:this.#config.defaultPermissionPolicy,
      envStatus:{
        ...envStatus,
        installingPkgs:[...this.#envInstallingPkgs],
      },
      agents:sorted.map(a=>({
        ...a,
        isDefault:a.key===defaultAgentKey&&a.readyInChat,
        installing:this.#installingKeys.has(a.key),
      })),
      platform:this.#platform,
      arch:this.#arch,
      scannedAt,
    }
  }

  /**
   * Implements `provider:agent` `agent.describe`:
   * Exposes ONLY installed & enabled ready Agents to `shiqi.conversation`, ordered with the user's default Agent first!
   */
  async describeForConversation(){
    const hub=await this.describeHub()
    const readyAgents=hub.agents.filter(a=>a.readyInChat)
    const mapped=readyAgents.map(a=>({
      ready:true,
      agentId:a.agentId,
      key:a.key,
      title:a.name,
      shortName:a.name.replace(/\s*\(.*\)$/,'').trim(),
      description:a.description,
      ...(a.defaultModel?{defaultModel:a.defaultModel}:{}),
      models:a.models.map(id=>({id,label:id})),
      slashCommands:a.slashCommands,
      capabilities:{
        streaming:false,
        structuredChat:a.structuredChat,
        nativeSessionResume:NATIVE_SESSION_PROTOCOLS.has(a.protocol),
      },
    }))
    if(mapped.length===0){
      return {
        ready:false,
        agentId:'!unready:shiqi.agent-hub',
        agents:[],
      }
    }
    return {
      ready:true,
      agentId:mapped[0].agentId,
      title:mapped[0].title,
      shortName:mapped[0].shortName,
      description:mapped[0].description,
      defaultModel:mapped[0].defaultModel,
      models:mapped[0].models,
      slashCommands:mapped[0].slashCommands,
      agents:mapped,
    }
  }

  async configureGlobal(patch={}){
    if(isPlainObject(patch)){
      if(typeof patch.defaultAgentKey==='string'&&patch.defaultAgentKey.trim()){
        this.#config.defaultAgentKey=patch.defaultAgentKey.trim()
      }
      if(PERMISSION_POLICIES.includes(patch.defaultPermissionPolicy)){
        this.#config.defaultPermissionPolicy=patch.defaultPermissionPolicy
      }
      await this.#saveConfig()
    }
    return this.describeHub()
  }

  async configureAgent({key,patch={}}={}){
    if(typeof key!=='string'||!SAFE_AGENT_KEY.test(key)||!isPlainObject(patch)){
      return this.describeHub()
    }
    if(!this.#allSpecs().some(spec=>spec.key===key))throw Error(agentHubText('run.errNotInstalled',{agent:key}))
    const prev=this.#config.overrides[key]||{}
    const next={...prev}
    if(typeof patch.enabledInChat==='boolean')next.enabledInChat=patch.enabledInChat
    if(typeof patch.customCommand==='string')next.customCommand=patch.customCommand.trim()
    if(typeof patch.extraArgs==='string')next.extraArgs=patch.extraArgs.trim()
    if(typeof patch.models==='string'){
      next.models=patch.models.split(',').map(s=>s.trim()).filter(Boolean)
    }else if(Array.isArray(patch.models)){
      next.models=patch.models.map(s=>String(s).trim()).filter(Boolean)
    }
    if(typeof patch.baseUrl==='string')next.baseUrl=patch.baseUrl.trim()
    if(patch.clearApiKey===true){
      delete next.apiKey
    }else if(typeof patch.apiKey==='string'&&patch.apiKey.trim()){
      next.apiKey=patch.apiKey.trim()
    }
    this.#config.overrides[key]=next
    await this.#saveConfig()
    return this.#redetect()
  }

  async addCustomAgent({name,command,argsTemplate='-p {prompt}',models=''}={}){
    const cleanName=String(name||'').trim()
    const cleanCmd=String(command||'').trim()
    if(!cleanName||!cleanCmd||cleanName.length>64||cleanCmd.length>512){
      throw Error(agentHubText('err.customInvalid'))
    }
    const slug=cleanName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,24)||'cli'
    const key=`${slug}-${randomUUID().slice(0,6)}`
    const modelList=Array.isArray(models)
      ?models.map(s=>String(s).trim()).filter(Boolean)
      :String(models||'').split(',').map(s=>s.trim()).filter(Boolean)
    this.#config.customAgents=[
      ...(this.#config.customAgents||[]).slice(-31),
      {
        key,
        name:cleanName,
        command:cleanCmd,
        argsTemplate:String(argsTemplate||'-p {prompt}').trim()||'-p {prompt}',
        models:modelList,
      },
    ]
    this.#config.overrides[key]={customCommand:cleanCmd,enabledInChat:true,models:modelList}
    await this.#saveConfig()
    return this.#redetect()
  }

  async removeCustomAgent({key}={}){
    if(!this.#config.customAgents.some(c=>c.key===key))return this.describeHub()
    this.#config.customAgents=(this.#config.customAgents||[]).filter(c=>c.key!==key)
    delete this.#config.overrides[key]
    if(this.#config.defaultAgentKey===key)this.#config.defaultAgentKey=''
    await this.#saveConfig()
    return this.#redetect()
  }

  async ensureEnvPlugin({packageId}={}){
    const allowed=new Set(['shiqi.env.node','shiqi.env.python','shiqi.env.git'])
    const pkg=String(packageId||'').trim()
    if(!allowed.has(pkg))throw Error(`unsupported base env plugin: ${pkg}`)
    if(!this.#envBridge?.ensureEnvPlugin){
      throw Error(pkg==='shiqi.env.python'?agentHubText('run.errEnvPythonMissing'):agentHubText('run.errEnvNodeMissing'))
    }
    this.#envInstallingPkgs.add(pkg)
    try{
      await this.#envBridge.ensureEnvPlugin(pkg)
      if(pkg==='shiqi.env.git')await this.#envBridge.ensureGit?.().catch(()=>null)
      return await this.#redetect()
    }finally{
      this.#envInstallingPkgs.delete(pkg)
    }
  }

  async installManagedAgent({key}={}){
    const spec=PRECONFIGURED_AGENT_SPECS.find(s=>s.key===key)
    if(!spec||(!spec.npmPackage&&!spec.uvPackage)){
      throw Error(`Agent "${key}" does not declare a managed package`)
    }
    if(this.#npmBusy)throw Error(agentHubText('act.busyTip'))
    this.#npmBusy=true
    this.#installingKeys.add(key)
    try{
      let result=null
      if(spec.npmPackage){
        let nodeSnap=await this.#envBridge?.describeNode?.().catch(()=>null)
        if(!nodeSnap&&this.#envBridge?.ensureEnvPlugin){
          this.#envInstallingPkgs.add('shiqi.env.node')
          try{
            await this.#envBridge.ensureEnvPlugin('shiqi.env.node')
          }finally{
            this.#envInstallingPkgs.delete('shiqi.env.node')
          }
          nodeSnap=await this.#envBridge?.describeNode?.().catch(()=>null)
        }
        if(!this.#envBridge?.runNpm||(!nodeSnap&&this.#envBridge?.ensureEnvPlugin)){
          throw Error(agentHubText('run.errEnvNodeMissing'))
        }
        if(this.#platform==='win32'&&key==='claude-code'){
          const gitSnap=await this.#envBridge?.describeGit?.().catch(()=>null)
          if(!gitSnap&&this.#envBridge?.ensureEnvPlugin){
            this.#envInstallingPkgs.add('shiqi.env.git')
            try{
              await this.#envBridge.ensureEnvPlugin('shiqi.env.git').catch(()=>null)
            }finally{
              this.#envInstallingPkgs.delete('shiqi.env.git')
            }
          }
        }
        const npm=this.#envBridge.runNpm({
          args:['install','-g',spec.npmPackage+'@latest','--no-audit','--no-fund'],
          timeoutMs:85_000,
        })
        const bash=this.#platform==='win32'&&key==='claude-code'
          ?this.#envBridge.ensureGit?.().catch(()=>null):null
        ;[result]=await Promise.all([npm,bash])
      }else if(spec.uvPackage){
        let pySnap=await this.#envBridge?.describePython?.().catch(()=>null)
        if(!pySnap&&this.#envBridge?.ensureEnvPlugin){
          this.#envInstallingPkgs.add('shiqi.env.python')
          try{
            await this.#envBridge.ensureEnvPlugin('shiqi.env.python')
          }finally{
            this.#envInstallingPkgs.delete('shiqi.env.python')
          }
          pySnap=await this.#envBridge?.describePython?.().catch(()=>null)
        }
        if(!this.#envBridge?.runUvTool||(!pySnap&&this.#envBridge?.ensureEnvPlugin)){
          throw Error(agentHubText('run.errEnvPythonMissing'))
        }
        result=await this.#envBridge.runUvTool({
          action:'install',
          pkg:spec.uvPackage,
          pythonVersion:spec.uvPython||'3.12',
          timeoutMs:95_000,
        })
      }
      const snapshot=await this.#redetect()
      const item=snapshot.agents.find(a=>a.key===key)
      const verified=Boolean(item?.source==='managed'&&item.verified)||
        (result?.ok===true&&item?.source==='custom'&&await this.#checkManagedInstallation(spec))
      if(result?.ok!==true||!verified){
        throw Error(agentHubText('run.errManagedVerification',{agent:item?.name||key}))
      }
    }finally{
      this.#installingKeys.delete(key)
      this.#npmBusy=false
    }
    return this.describeHub()
  }

  async uninstallManagedAgent({key}={}){
    const spec=PRECONFIGURED_AGENT_SPECS.find(s=>s.key===key)
    if(!spec||(!spec.npmPackage&&!spec.uvPackage))return this.describeHub()
    if(this.#npmBusy)throw Error(agentHubText('act.busyTip'))
    this.#npmBusy=true
    try{
      let result=null
      if(spec.npmPackage){
        if(!this.#envBridge?.runNpm)throw Error(agentHubText('run.errEnvNodeMissing'))
        result=await this.#envBridge.runNpm({
          args:['uninstall','-g',spec.npmPackage,'--no-audit','--no-fund'],
          timeoutMs:60_000,
        })
      }else if(spec.uvPackage){
        if(!this.#envBridge?.runUvTool)throw Error(agentHubText('run.errEnvPythonMissing'))
        result=await this.#envBridge.runUvTool({
          action:'uninstall',
          pkg:spec.uvPackage,
          timeoutMs:60_000,
        })
      }
      const snapshot=await this.#redetect()
      if(result?.ok!==true||await this.#checkManagedInstallation(spec,{presenceOnly:true})){
        throw Error(agentHubText('run.errManagedVerification',{agent:agentHubText(spec.nameKey)}))
      }
      return snapshot
    }finally{this.#npmBusy=false}
  }

  async #checkManagedInstallation(spec,{presenceOnly=false}={}){
    const snapshots=await this.#readEnvToolchains()
    const osCatalog=await this.#discoverOsHostCatalog()
    const environment={
      ...snapshots,
      osCatalog,
      ...this.#collectSearchDirs(snapshots.nodeSnap,snapshots.gitSnap,snapshots.pythonSnap,osCatalog),
    }
    if(!environment.managedDirs.length&&!snapshots.nodeSnap?.globalPrefixDir&&!snapshots.pythonSnap?.toolBinDir){
      throw Error(agentHubText('run.errManagedVerification',{agent:agentHubText(spec.nameKey)}))
    }
    const candidates=this.#managedCandidates(spec,environment)
    if(presenceOnly){
      for(const {path} of candidates){
        if((await stat(path).catch(()=>null))?.isFile())return true
      }
      return false
    }
    return (await this.#firstVerified(candidates,spec,environment)).verified
  }

  async verifyAgent({key}={}){
    const snap=await this.detect()
    const item=snap.agents.find(a=>a.key===key)
    if(!item?.installed||!item.executablePath){
      throw Error(agentHubText('run.errNotInstalled',{agent:item?.name||key}))
    }
    if(!item.verified)throw Error(agentHubText('badge.sourceUnverifiedTip',{path:item.executablePath}))
    return {
      ok:true,
      key:item.key,
      name:item.name,
      version:item.version,
      executablePath:item.executablePath,
    }
  }

  async launchAuthInTerminal({key}={}){
    const hub=await this.describeHub()
    const item=hub.agents.find(a=>a.key===key)
    const spec=this.#allSpecs().find(s=>s.key===key)
    if(!item?.verified||!item.executablePath||!spec){
      throw Error(agentHubText('run.errNotInstalled',{agent:item?.name||key}))
    }
    const [{nodeSnap,gitSnap,pythonSnap},osCatalog]=await Promise.all([
      this.#readEnvToolchains(),
      this.#discoverOsHostCatalog(),
    ])
    const {systemDirs}=this.#collectSearchDirs(nodeSnap,gitSnap,pythonSnap,osCatalog)
    const fallbackSysNode=this.#findSystemNodeBinary(systemDirs)

    const env={...this.#env}
    delete env.ELECTRON_RUN_AS_NODE
    delete env.CLAUDECODE
    const prepend=[
      nodeSnap?.shimsDir,
      nodeSnap?.globalBinDir,
      nodeSnap?.binDir,
      pythonSnap?.toolBinDir,
      pythonSnap?.shimsDir,
      pythonSnap?.binDir,
      gitSnap?.shimsDir,
      fallbackSysNode?dirname(fallbackSysNode):'',
    ].filter(Boolean)
    if(prepend.length){
      env.PATH=`${prepend.join(delimiter)}${delimiter}${env.PATH||env.Path||''}`
    }
    if(gitSnap?.claudeCodeEnv?.CLAUDE_CODE_GIT_BASH_PATH){
      env.CLAUDE_CODE_GIT_BASH_PATH=gitSnap.claudeCodeEnv.CLAUDE_CODE_GIT_BASH_PATH
    }

    const authArgs=spec.isCustom?[]:splitArgsString(spec.authCommand).slice(1)
    let authBin=item.executablePath
    if(item.jsEntry){
      const nodePath=nodeSnap?.nodePath||fallbackSysNode
      if(!nodePath)throw Error(agentHubText('run.errEnvNodeMissing'))
      authBin=nodePath
      authArgs.unshift(item.jsEntry)
      if(nodeSnap?.useElectronRunAsNode)env.ELECTRON_RUN_AS_NODE='1'
    }
    const shellQuote=value=>"'"+String(value).replaceAll("'","'\"'\"'")+"'"
    const authCmd=[authBin,...authArgs].map(shellQuote).join(' ')
    if(typeof this.#terminalLauncher==='function'){
      await this.#terminalLauncher({key,authCmd,env,executable:authBin,args:authArgs})
      return {ok:true}
    }

    const options={cwd:this.#userHomeDir()||this.#dataDir,env,detached:true,stdio:'ignore',windowsHide:false}
    let child
    if(this.#platform==='win32'){
      const comspec=this.#env.ComSpec||this.#env.COMSPEC||'cmd.exe'
      const invocation=buildWindowsCmdInvocation(comspec,authBin,authArgs)
      invocation.args[2]='/k'
      child=this.#spawnFn(invocation.bin,invocation.args,{...options,windowsVerbatimArguments:true})
    }else if(this.#platform==='darwin'){
      const escaped=authCmd.replace(/\\/g,'\\\\').replace(/"/g,'\\"')
      child=this.#spawnFn('osascript',['-e','tell application "Terminal" to do script "'+escaped+'"','-e','tell application "Terminal" to activate'],options)
    }else{
      const terminals=Object.entries({'x-terminal-emulator':'-e','gnome-terminal':'--','konsole':'-e','xfce4-terminal':'-x'})
      const launcher=terminals.find(([name])=>
        String(env.PATH||'').split(':').some(dir=>dir&&existsSync(join(dir,name))))
      if(!launcher)throw Error(agentHubText('run.errNoTerminal'))
      child=this.#spawnFn(launcher[0],[launcher[1],authBin,...authArgs],options)
    }
    await new Promise((resolveLaunch,rejectLaunch)=>{
      child.once('error',rejectLaunch)
      child.once('spawn',resolveLaunch)
    })
    child.unref?.()
    return {ok:true}
  }

  #resolvePermissionArgs(spec,override,draftPermMode){
    if(draftPermMode){
      if(draftPermMode==='supervised')return []
      if(draftPermMode==='read-only')return spec.key==='aider'?null:spec.planFlags?.length?spec.planFlags:null
      if(draftPermMode==='full-access')return spec.yoloFlags?.length?spec.yoloFlags:null
      if(draftPermMode==='workspace-write'||draftPermMode==='auto-review')return spec.autoFlags?.length?spec.autoFlags:null
      return null
    }
    if(override?.extraArgs?.trim())return splitArgsString(override.extraArgs)
    const policy=this.#config.defaultPermissionPolicy
    if(policy==='yolo')return spec.yoloFlags||[]
    if(policy==='auto')return spec.autoFlags||[]
    return []
  }

  #buildCliInvocation(spec,item,override,{prompt,model,resumeId,draftPermMode}){
    const permArgs=this.#resolvePermissionArgs(spec,override,draftPermMode)
    if(!permArgs)return null
    const chosenModel=model&&model!=='Auto'?String(model).trim():''
    const modelArgs=chosenModel&&spec.modelFlag?[spec.modelFlag,chosenModel]:[]

    switch(spec.protocol){
      case 'claude-stream-json':
        return [
          '-p',prompt,
          '--output-format','stream-json',
          '--verbose',
          ...modelArgs,
          ...permArgs,
          ...(resumeId?['--resume',resumeId]:[]),
        ]
      case 'codex-json':
        return resumeId
          ?['exec','resume',resumeId,'--json','--skip-git-repo-check',...modelArgs,...permArgs,prompt]
          :['exec','--json','--skip-git-repo-check',...modelArgs,...permArgs,prompt]
      case 'gemini-stream-json':
        return ['-p',prompt,'--output-format','stream-json',...modelArgs,...permArgs]
      case 'opencode-json':
        return ['run','--format','json',...modelArgs,...(resumeId?['-s',resumeId]:[]),...permArgs,prompt]
      case 'pi-json':
        return ['--mode','json','-p',...modelArgs,...permArgs,prompt]
      case 'kimi-print':
        return ['--quiet',...modelArgs,...permArgs,'-p',prompt]
      case 'goose-run':
        return ['run','-t',prompt,...permArgs]
      case 'aider-msg':
        return ['--message',prompt,...modelArgs,...permArgs]
      case 'custom-template':{
        const tpl=spec.argsTemplate||'-p {prompt}'
        const tokens=splitArgsString(tpl)
        const built=[]
        let injectedPrompt=false
        for(const tok of tokens){
          if(tok==='{prompt}'){
            built.push(prompt)
            injectedPrompt=true
          }else if(tok==='{model}'){
            if(chosenModel)built.push(chosenModel)
          }else{
            built.push(tok)
          }
        }
        if(!injectedPrompt)built.push(prompt)
        return built
      }
      default:
        return ['-p',prompt,...modelArgs,...permArgs]
    }
  }

  #stopChild(proc){
    if(!proc)return
    const terminate=()=>{try{proc.kill('SIGTERM')}catch{}}
    if(this.#platform!=='win32'||!proc.pid){terminate();return}
    try{
      const tree=spawn('taskkill',['/T','/F','/PID',String(proc.pid)],{stdio:'ignore',windowsHide:true})
      tree.once('error',terminate)
      tree.once('close',code=>{if(code!==0)terminate()})
    }catch{terminate()}
  }

  async cancelTurn({taskId,agentId}={}){
    const run=this.#activeRuns.get(taskId)
    if(!run||agentId&&run.agentId&&agentId!==run.agentId)return {cancelled:false}
    if(!run.cancelled){
      run.cancelled=true
      run.stop?.()
    }
    return {cancelled:true}
  }

  #failedTurn(key,values={},title=agentHubText('pkg.settingsTitle')){
    return {state:'failed',events:[{kind:'error',status:'failed',title,text:agentHubText(key,values)}]}
  }

  #cancelledTurn(title=agentHubText('pkg.settingsTitle')){
    return {state:'cancelled',events:[{kind:'checkpoint',status:'cancelled',title,text:agentHubText('run.errCancelled')}]}
  }

  async runTurn(payload={}){
    const taskId=String(payload.taskId||'default')
    if(this.#activeRuns.has(taskId))return this.#failedTurn('run.errTaskAlreadyRunning')
    const run={stop:null,cancelled:false,agentId:String(payload.agentId||'')}
    this.#activeRuns.set(taskId,run)
    try{return await this.#runSelectedTurn(payload,taskId,run)}
    finally{this.#activeRuns.delete(taskId)}
  }

  async #runSelectedTurn(payload,taskId,run){
    const startedAt=Date.now()
    const targetAgentId=String(payload.agentId||payload.command?.agentId||payload.snapshot?.activeAgentId||payload.draft?.agentId||'')
    const prompt=String(payload.command?.text||'').trim()
    const requestedModel=String(payload.command?.model||payload.draft?.model||'').trim()
    const draftPermMode=String(payload.draft?.viewState?.permissionMode||'')
    const cwdCandidate=String(payload.draft?.viewState?.workspacePath||payload.command?.cwd||'').trim()

    const hub=await this.describeHub()
    if(run.cancelled)return this.#cancelledTurn()
    const item=hub.agents.find(a=>a.readyInChat&&(!targetAgentId||a.agentId===targetAgentId))
    const spec=item&&this.#allSpecs().find(s=>s.key===item.key)
    const ov=item?this.#config.overrides?.[item.key]||{}:{}
    if(!spec||ov?.enabledInChat===false||!item.executablePath){
      return this.#failedTurn('run.errNotInstalled',{agent:targetAgentId||'Agent'})
    }
    const requestedCwd=cwdCandidate||this.#userHomeDir()||this.#dataDir
    const workCwd=isAbsolute(requestedCwd)?await realpath(requestedCwd).catch(()=>null):null
    if(!workCwd||!(await stat(workCwd).catch(()=>null))?.isDirectory()){
      return this.#failedTurn('run.errNoWorkspace',{},item.name)
    }
    run.agentId=item.agentId
    const [{nodeSnap,gitSnap,pythonSnap},osCatalog]=await Promise.all([
      this.#readEnvToolchains(),
      this.#discoverOsHostCatalog(),
    ])
    if(run.cancelled)return this.#cancelledTurn(item.name)

    const sessionKey=NATIVE_SESSION_PROTOCOLS.has(spec.protocol)
      ?createHash('sha256').update(JSON.stringify([
          taskId,item.key,workCwd,item.executablePath,item.jsEntry,
          ov.baseUrl||'',ov.apiKey||'',
        ])).digest('hex')
      :''
    const resumeId=this.#nativeSessions.get(sessionKey)||''
    const effectiveModel=(requestedModel&&requestedModel!=='Auto')?requestedModel:(item.defaultModel||'')
    const cliArgs=this.#buildCliInvocation(spec,item,ov,{
      prompt,
      model:effectiveModel,
      resumeId,
      draftPermMode,
    })
    if(!cliArgs)return this.#failedTurn('run.errUnsupportedPermission',{agent:item.name},item.name)

    const {systemDirs}=this.#collectSearchDirs(nodeSnap,gitSnap,pythonSnap,osCatalog)
    const fallbackSysNode=this.#findSystemNodeBinary(systemDirs)

    // Build sanitized isolated child environment (InkNexus 17 runtime-env.ts pattern)
    const spawnEnv={...this.#env}
    for(const stripKey of ['CLAUDECODE','CLAUDE_CODE_ENTRYPOINT','CLAUDE_CODE_SSE_PORT','ELECTRON_RUN_AS_NODE']){
      delete spawnEnv[stripKey]
    }
    const prepend=[
      nodeSnap?.shimsDir,
      nodeSnap?.globalBinDir,
      nodeSnap?.binDir,
      pythonSnap?.toolBinDir,
      pythonSnap?.shimsDir,
      pythonSnap?.binDir,
      gitSnap?.shimsDir,
      fallbackSysNode?dirname(fallbackSysNode):'',
    ].filter(Boolean)
    if(prepend.length){
      spawnEnv.PATH=`${prepend.join(delimiter)}${delimiter}${spawnEnv.PATH||spawnEnv.Path||''}`
    }
    if(gitSnap?.claudeCodeEnv?.CLAUDE_CODE_GIT_BASH_PATH){
      spawnEnv.CLAUDE_CODE_GIT_BASH_PATH=gitSnap.claudeCodeEnv.CLAUDE_CODE_GIT_BASH_PATH
    }
    if(ov.apiKey&&String(ov.apiKey).trim()){
      const keyVal=String(ov.apiKey).trim()
      if(spec.key==='claude-code'){
        spawnEnv.ANTHROPIC_API_KEY=keyVal
        spawnEnv.ANTHROPIC_AUTH_TOKEN=keyVal
      }else if(spec.key==='codex'){
        spawnEnv.OPENAI_API_KEY=keyVal
      }else{
        for(const ek of spec.envKeyNames||['OPENAI_API_KEY','ANTHROPIC_API_KEY']){
          spawnEnv[ek]=keyVal
        }
      }
    }
    if(ov.baseUrl&&String(ov.baseUrl).trim()){
      const urlVal=String(ov.baseUrl).trim()
      if(spec.key==='claude-code')spawnEnv.ANTHROPIC_BASE_URL=urlVal
      else spawnEnv.OPENAI_BASE_URL=urlVal
    }

    // Bypass cmd.exe metacharacter parsing on Windows whenever JS entry + Node runtime is available!
    let execBin=item.executablePath
    let execArgs=cliArgs
    let windowsVerbatimArguments=false
    if(item.jsEntry&&(nodeSnap?.nodePath||fallbackSysNode)){
      execBin=nodeSnap?.nodePath||fallbackSysNode
      execArgs=[item.jsEntry,...cliArgs]
      if(nodeSnap?.nodePath&&nodeSnap.useElectronRunAsNode)spawnEnv.ELECTRON_RUN_AS_NODE='1'
    }else if(this.#platform==='win32'&&/\.(?:cmd|bat)$/i.test(item.executablePath)){
      const comspec=this.#env.ComSpec||this.#env.COMSPEC||'cmd.exe'
      const inv=buildWindowsCmdInvocation(comspec,item.executablePath,cliArgs)
      execBin=inv.bin
      execArgs=inv.args
      windowsVerbatimArguments=inv.windowsVerbatimArguments
    }

    const remainingMs=108_000-(Date.now()-startedAt)
    if(remainingMs<=0)return this.#failedTurn('run.errTimedOut',{},item.name)

    const runResult=await new Promise(resolveRun=>{
      const stdout=[]
      const stderr=[]
      let stdoutBytes=0
      let stderrBytes=0
      let failure=''
      let settled=false
      let timer
      let forceTimer
      const finish=(exitCode,detail='')=>{
        if(settled)return
        settled=true
        clearTimeout(timer)
        clearTimeout(forceTimer)
        run.stop=null
        resolveRun({
          exitCode:failure?1:exitCode,
          stdout:Buffer.concat(stdout).toString('utf8'),
          stderr:detail||failure||Buffer.concat(stderr).toString('utf8'),
        })
      }

      let proc
      try{
        proc=this.#spawnFn(execBin,execArgs,{
          cwd:workCwd,
          env:spawnEnv,
          stdio:['ignore','pipe','pipe'],
          windowsHide:true,
          windowsVerbatimArguments,
          shell:false,
        })
      }catch(err){
        finish(1,String(err?.message||err))
        return
      }

      run.stop=()=>{
        if(forceTimer)return
        forceTimer=setTimeout(()=>{
          try{proc.kill('SIGKILL')}catch{}
          finish(1)
        },1500)
        this.#stopChild(proc)
      }
      timer=setTimeout(()=>{
        failure=agentHubText('run.errTimedOut')
        run.stop?.()
      },remainingMs)

      proc.stdout?.on('data',chunk=>{
        if(failure)return
        stdoutBytes+=chunk.length
        if(stdoutBytes>256*1024){
          failure=agentHubText('run.errOutputLimit')
          run.stop?.()
          return
        }
        stdout.push(chunk)
      })
      proc.stderr?.on('data',chunk=>{
        const keep=chunk.subarray(0,Math.max(0,32*1024-stderrBytes))
        if(keep.length)stderr.push(keep)
        stderrBytes+=keep.length
      })
      proc.on('error',err=>finish(1,String(err?.message||err)))
      proc.on('close',(code,signal)=>finish(code??(signal?130:1)))
    })

    const durationMs=Math.max(1,Date.now()-startedAt)
    if(run.cancelled)return this.#cancelledTurn(item.name)

    let parsed
    if(spec.protocol==='claude-stream-json')parsed=parseClaudeStreamJson(runResult.stdout)
    else if(spec.protocol==='codex-json')parsed=parseCodexJsonStream(runResult.stdout)
    else if(['gemini-stream-json','opencode-json','pi-json'].includes(spec.protocol)){
      parsed=parseFlexibleJsonOrTextStream(runResult.stdout)
    }else{
      parsed=parseGenericCliOutput(runResult.stdout)
    }

    const processEvents=[]
    let eventBytes=0
    for(const event of parsed.processEvents){
      eventBytes+=Buffer.byteLength(JSON.stringify(event))
      if(eventBytes>160*1024)break
      processEvents.push(event)
    }

    if(runResult.exitCode!==0||parsed.failure){
      const errDetail=stripAnsi(runResult.stderr||parsed.failure||parsed.replyText||runResult.stdout||'').trim().slice(0,800)||'exit'
      return {
        state:'failed',
        events:[
          ...processEvents,
          {
            kind:'error',
            status:'failed',
            title:item.name,
            text:agentHubText('run.errExecFailed',{
              agent:item.name,
              code:runResult.exitCode||1,
              detail:errDetail,
            }),
            durationMs,
          },
        ],
      }
    }

    if(sessionKey&&SAFE_NATIVE_SESSION_ID.test(parsed.nativeSessionId)&&parsed.nativeSessionId!==resumeId){
      await this.#saveNativeSession(sessionKey,parsed.nativeSessionId).catch(()=>{})
    }

    const modelLabel=effectiveModel||item.name
    const resultDetail=(parsed.inputTokens||parsed.outputTokens)
      ?agentHubText('run.turnResultUsage',{
          model:modelLabel,
          inTok:parsed.inputTokens,
          outTok:parsed.outputTokens,
        })
      :agentHubText('run.turnResultSimple',{model:modelLabel})

    return {
      state:'succeeded',
      events:[
        ...processEvents,
        {
          kind:'assistant',
          status:'succeeded',
          title:item.name,
          text:parsed.replyText.slice(0,32000)||agentHubText('run.turnEmptyReply'),
          durationMs,
        },
        {
          kind:'result',
          status:'succeeded',
          title:agentHubText('run.turnResultTitle',{agent:item.name}),
          detail:resultDetail,
          durationMs,
        },
      ],
    }
  }
}
