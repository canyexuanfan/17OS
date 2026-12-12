import {createInterface} from 'node:readline'
import {AgentHubManager} from './manager.mjs'
import {AGENT_HUB_EXPORTED_METHODS} from './index.mjs'

const dataDir=process.env.S17_PLUGIN_DATA_DIR||process.cwd()

let hostSeq=0
const hostPending=new Map()

function callHost(action,payload={},timeoutMs=118_000){
  const id=`ahub_host_${++hostSeq}`
  return new Promise((resolveCall,rejectCall)=>{
    const timer=setTimeout(()=>{
      hostPending.delete(id)
      rejectCall(Error(`host_call timed out (${action})`))
    },timeoutMs)
    hostPending.set(id,{
      resolve:val=>{clearTimeout(timer);resolveCall(val)},
      reject:err=>{clearTimeout(timer);rejectCall(err)},
    })
    process.stdout.write(JSON.stringify({id,type:'host_call',action,payload})+'\n')
  })
}

let runnerDiscovery
async function findRunnerProvider(requiredMethod,{forceRefresh=false}={}){
  if(forceRefresh)runnerDiscovery=null
  if(!runnerDiscovery){
    runnerDiscovery=callHost('listProviders',{capability:'service:runner'},8_000)
      .catch(()=>[]).finally(()=>{runnerDiscovery=null})
  }
  const list=await runnerDiscovery
  return Array.isArray(list)?list.find(p=>p?.packageId&&Array.isArray(p.methods)&&p.methods.includes(requiredMethod))||null:null
}

async function findMarketProvider(){
  const list=await callHost('listProviders',{capability:'provider:market'},10_000).catch(()=>[])
  return Array.isArray(list)
    ?list.find(p=>p?.packageId&&Array.isArray(p.methods)&&p.methods.includes('market.install'))||null
    :null
}

const envBridge={
  async ensureEnvPlugin(targetPackageId){
    const hit=await findMarketProvider()
    if(!hit)throw Error('shiqi.marketplace unavailable')
    const res=await callHost('callProvider',{
      packageId:hit.packageId,
      capability:'provider:market',
      method:'market.install',
      params:{packageId:targetPackageId},
    },118_000)
    runnerDiscovery=null
    return res
  },
  async describeNode(){
    const hit=await findRunnerProvider('node.describe')
    if(!hit)return null
    return callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'node.describe',
      params:{},
    },25_000)
  },
  async runNpm(params={}){
    const hit=await findRunnerProvider('node.runNpm',{forceRefresh:true})
    if(!hit)throw Error('shiqi.env.node unavailable')
    return callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'node.runNpm',
      params,
    },118_000)
  },
  async describePython(){
    const hit=await findRunnerProvider('python.describe')
    if(!hit)return null
    return callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'python.describe',
      params:{},
    },25_000)
  },
  async runUvTool(params={}){
    const hit=await findRunnerProvider('python.runUvTool',{forceRefresh:true})
    if(!hit)throw Error('shiqi.env.python unavailable')
    return callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'python.runUvTool',
      params,
    },118_000)
  },
  async describeGit(){
    const hit=await findRunnerProvider('gitenv.describe')
    if(!hit)return null
    return callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'gitenv.describe',
      params:{},
    },25_000)
  },
  async ensureGit(){
    const hit=await findRunnerProvider('gitenv.ensure',{forceRefresh:true})
    if(!hit)return null
    return callHost('callProvider',{
      packageId:hit.packageId,
      capability:'service:runner',
      method:'gitenv.ensure',
      params:{},
    },118_000)
  },
}

let mgrPromise=null
function getManager(){
  if(!mgrPromise){
    mgrPromise=AgentHubManager.open({
      dataDir,
      envBridge,
    })
  }
  return mgrPromise
}

let writeChain=Promise.resolve()
function serialize(fn){
  const run=writeChain.then(fn,fn)
  writeChain=run.then(()=>{},()=>{})
  return run
}

async function dispatch(method,params={},caller){
  if(caller?.kind!=='self'&&!AGENT_HUB_EXPORTED_METHODS.includes(method)){
    throw Error('agent hub management requires the owning plugin')
  }
  const mgr=await getManager()
  switch(method){
    case 'agent.describe':
      return mgr.describeForConversation()
    case 'agent.runTurn':
      return mgr.runTurn(params||{})
    case 'agent.cancelTurn':
      return mgr.cancelTurn(params||{})
    case 'agent.resolveApproval':
      return {state:'idle',events:[]}
    case 'hub.describe':
      return mgr.describeHub()
    case 'hub.detect':
      return serialize(()=>mgr.detect())
    case 'hub.configure':
      return serialize(()=>mgr.configureGlobal(params||{}))
    case 'hub.configureAgent':
      return serialize(()=>mgr.configureAgent(params||{}))
    case 'hub.installAgent':
      return mgr.installManagedAgent(params||{})
    case 'hub.uninstallAgent':
      return mgr.uninstallManagedAgent(params||{})
    case 'hub.ensureEnvPlugin':
      return mgr.ensureEnvPlugin(params||{})
    case 'hub.verifyAgent':
      return mgr.verifyAgent(params||{})
    case 'hub.launchAuth':
      return mgr.launchAuthInTerminal(params||{})
    case 'hub.addCustomAgent':
      return serialize(()=>mgr.addCustomAgent(params||{}))
    case 'hub.removeCustomAgent':
      return serialize(()=>mgr.removeCustomAgent(params||{}))
    default:
      throw Error(`unsupported agent-hub method: ${method}`)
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
    const pending=hostPending.get(msg.id)
    hostPending.delete(msg.id)
    if(msg.type==='host_result')pending.resolve(msg.result)
    else pending.reject(Error(msg.error?.message||'host call error'))
    return
  }

  if(msg.type==='call'&&(typeof msg.id==='number'||typeof msg.id==='string')){
    void dispatch(msg.method,msg.params??{},msg.caller).then(result=>{
      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result})+'\n')
    }).catch(err=>{
      process.stdout.write(JSON.stringify({
        id:msg.id,
        type:'error',
        error:{code:err?.code||'agent_hub_error',message:String(err?.message||err)},
      })+'\n')
    })
  }
})
