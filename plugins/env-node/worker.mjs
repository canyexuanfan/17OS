import {createInterface} from 'node:readline'
import {NodeToolchainManager} from './toolchain.mjs'
import {ENV_NODE_EXPORTED_METHODS} from './index.mjs'

const dataDir=process.env.S17_PLUGIN_DATA_DIR||process.cwd()

let mgrPromise=null
function getManager(){
  if(!mgrPromise){
    mgrPromise=NodeToolchainManager.open({
      dataDir,
      hostExecPath:process.execPath,
      hostNodeVersion:process.version,
      autoProvisionOnDetect:true,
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
  if(caller?.kind!=='self'&&!ENV_NODE_EXPORTED_METHODS.includes(method))throw Error('toolchain management requires the owning plugin')
  const mgr=await getManager()
  switch(method){
    case 'node.describe':
      return mgr.describe()
    case 'node.detect':
      return serialize(()=>mgr.detect())
    case 'node.ensure':
      return mgr.ensureReady({allowAutoInstall:true})
    case 'node.configure':
      return serialize(()=>mgr.configure(params||{}))
    case 'node.verify':
      return mgr.verifyActive()
    case 'node.installPortable':
      return mgr.installPortable()
    case 'node.cancelInstall':
      return mgr.cancelInstall()
    case 'node.removePortable':
      return serialize(()=>mgr.removePortable())
    case 'node.runNpm':
      return mgr.runNpm(params||{})
    default:
      throw Error(`unsupported env-node method: ${method}`)
  }
}

const rl=createInterface({input:process.stdin,crlfDelay:Infinity})
rl.on('line',rawLine=>{
  const trimmed=rawLine.trim()
  if(!trimmed)return
  let msg
  try{msg=JSON.parse(trimmed)}catch{return}
  if(!msg||typeof msg!=='object')return
  if(msg.type==='call'&&(typeof msg.id==='number'||typeof msg.id==='string')){
    void dispatch(msg.method,msg.params??{},msg.caller).then(result=>{
      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result})+'\n')
    }).catch(err=>{
      process.stdout.write(JSON.stringify({
        id:msg.id,
        type:'error',
        error:{code:err?.code||'env_node_error',message:String(err?.message||err)},
      })+'\n')
    })
  }
})
