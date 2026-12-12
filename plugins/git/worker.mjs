import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {basename,join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {promisify} from 'node:util'
import {GitRepositoryService} from './git-service.mjs'

const execFileAsync=promisify(execFile)
const dataDir=process.env.S17_PLUGIN_DATA_DIR||process.cwd()
const stateFile=join(resolve(dataDir),'git-panel-v1.json')

let hostSeq=0
const hostPending=new Map()

function callHost(action,payload={}){
  const id=`git_host_${++hostSeq}`
  return new Promise((resolveCall,rejectCall)=>{
    const timer=setTimeout(()=>{
      hostPending.delete(id)
      rejectCall(Error(`host_call timed out (${action})`))
    },12_000)
    hostPending.set(id,{
      resolve:val=>{clearTimeout(timer);resolveCall(val)},
      reject:err=>{clearTimeout(timer);rejectCall(err)},
    })
    process.stdout.write(JSON.stringify({id,type:'host_call',action,payload})+'\n')
  })
}

let savedState=null
async function loadState(){
  if(savedState)return savedState
  await mkdir(dataDir,{recursive:true})
  try{
    const raw=JSON.parse(await readFile(stateFile,'utf8'))
    savedState={
      activeRepo:typeof raw?.activeRepo==='string'?raw.activeRepo:'',
      recentRepos:Array.isArray(raw?.recentRepos)?raw.recentRepos.filter(x=>typeof x==='string').slice(0,20):[],
    }
  }catch{
    savedState={activeRepo:'',recentRepos:[]}
  }
  return savedState
}

async function persistState(){
  if(!savedState)return
  await mkdir(dataDir,{recursive:true})
  const tmp=join(dataDir,`.git-panel-${randomUUID()}.tmp`)
  await writeFile(tmp,JSON.stringify(savedState,null,2)+'\n','utf8')
  await rename(tmp,stateFile)
}

async function discoverEnvGitProvider(){
  try{
    const list=await callHost('listProviders',{capability:'service:runner'})
    const hit=Array.isArray(list)
      ?list.find(p=>Array.isArray(p.methods)&&p.methods.includes('gitenv.exec')&&p.methods.includes('gitenv.describe'))
      :null
    if(!hit)return null
    let desc=await callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'gitenv.describe',
      params:{},
    })
    if(!desc?.ready&&Array.isArray(hit.methods)&&hit.methods.includes('gitenv.ensure')){
      desc=await callHost('callProvider',{
        packageId:hit.packageId,
        capability:'service:runner',
        method:'gitenv.ensure',
        params:{},
      }).catch(()=>desc)
    }
    if(!desc?.ready)return null
    return {packageId:hit.packageId,describe:desc}
  }catch{
    return null
  }
}

async function discoverSessionProjects(){
  try{
    const list=await callHost('listProviders',{capability:'provider:sessions'})
    const hit=Array.isArray(list)
      ?list.find(p=>Array.isArray(p.methods)&&p.methods.includes('sessions.listProjects'))
      :null
    if(!hit)return {projects:[],workspace:null}
    const res=await callHost('callProvider',{
      packageId:hit.packageId,
      capability:'provider:sessions',
      method:'sessions.listProjects',
      params:{},
    })
    return {
      projects:Array.isArray(res?.projects)?res.projects:[],
      workspace:res?.workspace||null,
    }
  }catch{
    return {projects:[],workspace:null}
  }
}

let cachedSystemGitVer=null
async function detectSystemGitVersion(){
  if(cachedSystemGitVer!==null)return cachedSystemGitVer
  try{
    const cleanEnv={...process.env}
    delete cleanEnv.ELECTRON_RUN_AS_NODE
    const {stdout}=await execFileAsync('git',['--version'],{timeout:3500,windowsHide:true,env:cleanEnv})
    const m=/git version\s+([0-9]+\.[0-9]+\.[0-9A-Za-z._-]+)/i.exec(String(stdout||''))
    cachedSystemGitVer=m?m[1]:String(stdout||'').trim()
  }catch{
    cachedSystemGitVer=''
  }
  return cachedSystemGitVer
}

const gitService=new GitRepositoryService({
  async runGit({args,cwd,timeoutMs=25_000,allowNonZero=false}){
    const envGit=await discoverEnvGitProvider()
    if(envGit){
      return callHost('callProvider',{
        packageId:envGit.packageId,
        capability:'service:runner',
        method:'gitenv.exec',
        params:{args,cwd,timeoutMs,allowNonZero},
      })
    }
    // Seamless decoupled fallback to system `git` when `shiqi.env.git` is not installed
    const cleanEnv={
      ...process.env,
      GIT_TERMINAL_PROMPT:'0',
      GCM_INTERACTIVE:'never',
      LC_ALL:'C.UTF-8',
    }
    delete cleanEnv.ELECTRON_RUN_AS_NODE
    try{
      const {stdout,stderr}=await execFileAsync('git',['-c','core.quotepath=false','--no-optional-locks',...args],{
        cwd,
        timeout:timeoutMs,
        maxBuffer:4*1024*1024,
        windowsHide:true,
        env:cleanEnv,
      })
      return {exitCode:0,stdout:String(stdout||''),stderr:String(stderr||''),source:'system'}
    }catch(err){
      const code=Number.isInteger(err?.code)?err.code:1
      if(allowNonZero){
        return {exitCode:code,stdout:String(err?.stdout||''),stderr:String(err?.stderr||err?.message||''),source:'system'}
      }
      throw Object.assign(Error(String(err?.stderr||err?.message||err).trim()),{code:'git_exec_failed',exitCode:code})
    }
  },
})

async function buildBootstrapSnapshot(requestedPath=''){
  const st=await loadState()
  const [envGit,{projects,workspace},sysVer]=await Promise.all([
    discoverEnvGitProvider(),
    discoverSessionProjects(),
    detectSystemGitVersion(),
  ])

  const candidates=[]
  const seen=new Set()
  const pushRepo=(p,label)=>{
    if(!p||typeof p!=='string')return
    const norm=resolve(p.trim())
    const key=process.platform==='win32'?norm.toLowerCase():norm
    if(seen.has(key))return
    seen.add(key)
    candidates.push({path:norm,name:label||basename(norm)||norm})
  }

  if(requestedPath){
    const norm=resolve(String(requestedPath).trim())
    st.activeRepo=norm
    st.recentRepos=[norm,...st.recentRepos.filter(r=>r.toLowerCase()!==norm.toLowerCase())].slice(0,20)
    await persistState()
  }

  if(workspace?.path)pushRepo(workspace.path,workspace.name)
  for(const p of projects){
    if(!p.archived&&p.path)pushRepo(p.path,p.name)
  }
  for(const r of st.recentRepos)pushRepo(r,'')

  const activePath=st.activeRepo||workspace?.path||candidates[0]?.path||''
  if(activePath&&activePath!==st.activeRepo){
    st.activeRepo=activePath
    st.recentRepos=[activePath,...st.recentRepos.filter(r=>r.toLowerCase()!==activePath.toLowerCase())].slice(0,20)
    await persistState()
  }
  if(activePath)pushRepo(activePath,'')

  const repo=activePath?await gitService.inspectRepo(activePath):null
  return {
    activePath,
    candidates,
    repo,
    toolchain:{
      managed:Boolean(envGit),
      source:envGit?`${envGit.packageId} (${envGit.describe.activeSource})`:'system',
      version:envGit?envGit.describe.gitVersion:sysVer,
      gitPath:envGit?envGit.describe.gitPath:'git',
    },
  }
}

async function dispatch(method,params={}){
  const st=await loadState()
  const repoRoot=params?.repoRoot||st.activeRepo
  switch(method){
    case 'git.bootstrap':
      return buildBootstrapSnapshot(params?.path||'')
    case 'git.openRepo':
      return buildBootstrapSnapshot(params?.path||'')
    case 'git.init':
      await gitService.initRepo(params?.path||repoRoot)
      return buildBootstrapSnapshot(params?.path||repoRoot)
    case 'git.stage':
      return gitService.stageFiles(repoRoot,params?.paths||[])
    case 'git.stageAll':
      return gitService.stageAll(repoRoot)
    case 'git.unstage':
      return gitService.unstageFiles(repoRoot,params?.paths||[])
    case 'git.unstageAll':
      return gitService.unstageAll(repoRoot)
    case 'git.discard':
      return gitService.discardFile(repoRoot,params)
    case 'git.diff':
      return gitService.getFileDiff(repoRoot,params)
    case 'git.commit':
      return gitService.commit(repoRoot,params)
    case 'git.graph':
      return gitService.getCommitGraph(repoRoot,params)
    case 'git.commitDetail':
      return gitService.getCommitDetail(repoRoot,params)
    case 'git.branches':
      return gitService.listBranchesAndWorktrees(repoRoot)
    case 'git.checkout':
      return gitService.checkoutBranch(repoRoot,params)
    case 'git.createWorktree':
      return gitService.createWorktree(repoRoot,params)
    case 'git.removeWorktree':
      return gitService.removeWorktree(repoRoot,params)
    case 'git.stashPush':
      return gitService.pushStash(repoRoot,params)
    case 'git.stashPop':
      return gitService.popStash(repoRoot,params)
    case 'git.sync':
      return gitService.syncRemote(repoRoot,params)
    default:
      throw Error(`unsupported git method: ${method}`)
  }
}

const rl=createInterface({input:process.stdin,crlfDelay:Infinity})
rl.on('line',rawLine=>{
  const trimmed=rawLine.trim()
  if(!trimmed)return
  let msg
  try{msg=JSON.parse(trimmed)}catch{return}
  if(!msg||typeof msg!=='object')return

  if((msg.type==='host_result'||msg.type==='host_error')&&hostPending.has(msg.id)){
    const p=hostPending.get(msg.id)
    hostPending.delete(msg.id)
    if(msg.type==='host_result')p.resolve(msg.result)
    else p.reject(Error(msg.error?.message||'host call failed'))
    return
  }

  if(msg.type==='call'&&(typeof msg.id==='number'||typeof msg.id==='string')){
    void dispatch(msg.method,msg.params??{}).then(result=>{
      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result})+'\n')
    }).catch(err=>{
      process.stdout.write(JSON.stringify({
        id:msg.id,
        type:'error',
        error:{code:err?.code||'git_error',message:String(err?.message||err)},
      })+'\n')
    })
  }
})
