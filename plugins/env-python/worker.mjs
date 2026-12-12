import {createInterface} from 'node:readline'
import {PythonToolchainManager} from './toolchain.mjs'
import {ENV_PYTHON_EXPORTED_METHODS} from './index.mjs'

const dataDir=process.env.S17_PLUGIN_DATA_DIR||process.cwd()

let mgrPromise=null
function getManager(){
  if(!mgrPromise){
    mgrPromise=PythonToolchainManager.open({
      dataDir,
      autoProvisionOnDetect:false,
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
  if(caller?.kind!=='self'&&!ENV_PYTHON_EXPORTED_METHODS.includes(method)){
    throw Error('toolchain management requires the owning plugin')
  }
  const mgr=await getManager()
  switch(method){
    case 'tasks.v1.list':
      return mgr.listTasks(params)
    case 'tasks.v1.authorizeCancel':
      return mgr.authorizeTaskCancel(params)
    case 'tasks.v1.cancel':
      return mgr.cancelTask(params,caller)
    case 'python.describe':
      return mgr.describe()
    case 'python.detect':
      return serialize(()=>mgr.detect())
    case 'python.ensure':
      return mgr.ensureReady({allowAutoInstall:true,requirePortablePython:Boolean(params?.requirePortablePython)})
    case 'python.configure':
      return serialize(()=>mgr.configure(params||{}))
    case 'python.verify':
      return mgr.verifyActive()
    case 'python.installPortable':
      return mgr.installPortable({installPython:params?.installPython!==false})
    case 'python.cancelInstall':
      return mgr.cancelInstall()
    case 'python.removePortable':
      return serialize(()=>mgr.removePortable())
    case 'python.runUvTool':
      return mgr.runUvTool(params||{})
    default:
      throw Error(`unsupported env-python method: ${method}`)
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
        error:{code:err?.code||'env_python_error',message:String(err?.message||err)},
      })+'\n')
    })
  }
})
