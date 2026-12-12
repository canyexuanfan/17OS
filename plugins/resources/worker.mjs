import {createInterface} from 'node:readline'
import {performance} from 'node:perf_hooks'
import {ResourceSampler} from './sampler.mjs'
import {TaskSources} from './tasks.mjs'

const sampler=new ResourceSampler()
const pending=new Map()
let nextRequest=0
let idle
let active=0
let closing=false
let lastRequestAt=performance.now()
const idleMs=4500
const error=code=>Object.assign(Error(code),{code})
const publicCodes=new Set([
  'task_changed','task_cancel_not_authorized','task_cursor_expired','invalid_task_page','invalid_task_reference',
])

function stopWhenIdle(){
  clearTimeout(idle)
  if(!active&&!closing)idle=setTimeout(()=>{
    sampler.close()
    process.exitCode=0
    input.close()
    process.stdin.pause()
    process.stdin.destroy()
  },Math.max(0,idleMs-(performance.now()-lastRequestAt)))
}

function send(message){
  if(!closing)process.stdout.write(JSON.stringify(message)+'\n')
}

function callHost(action,payload){
  if(closing||pending.size>=8)return Promise.reject(error('task_source_busy'))
  const id='resources:'+String(++nextRequest)
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{
      pending.delete(id)
      reject(error('task_source_timed_out'))
    },3000)
    pending.set(id,{resolve,reject,timer})
    send({type:'host_call',id,action,payload})
  })
}

const sources=new TaskSources(callHost)

function dispatch(method,params,caller){
  if(method==='resources.v1.describe')return {schema:'s17.resources.backend/1',
    supportsProcessSampling:process.platform==='win32'&&process.arch==='x64',
    packageAttribution:'monitor-only',samplingMinIntervalMs:2000}
  if(caller?.kind!=='self')throw error('owning_view_required')
  switch(method){
    case 'resources.v1.snapshot': return sampler.read()
    case 'resources.v1.release':
      sampler.close()
      return {released:true}
    case 'resources.v1.taskSources': return sources.discover()
    case 'resources.v1.taskList': return sources.list(params)
    case 'resources.v1.taskCancel': return sources.act('cancel',params)
    case 'resources.v1.taskRetry': return sources.act('retry',params)
    default: throw error('method_unavailable')
  }
}

const input=createInterface({input:process.stdin,crlfDelay:Infinity})
input.on('line',line=>{
  if(line.length>512*1024)return
  let message
  try{message=JSON.parse(line)}catch{return}
  if(!message||typeof message!=='object')return
  if(message.type==='host_result'||message.type==='host_error'){
    const request=pending.get(message.id)
    if(!request)return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if(message.type==='host_result')request.resolve(message.result)
    else{
      const code=message.error?.message
      const mapped=publicCodes.has(code)
        ?code
        :(typeof code==='string'&&/timed out/i.test(code)?'task_source_timed_out':'task_source_unavailable')
      request.reject(error(mapped))
    }
    return
  }
  if(message.type!=='call'||!Number.isSafeInteger(message.id))return
  clearTimeout(idle)
  lastRequestAt=performance.now()
  active++
  void Promise.resolve().then(()=>dispatch(message.method,message.params??{},message.caller)).then(result=>{
    send({type:'result',id:message.id,result})
  },cause=>{
    const code=cause?.code??'backend_error'
    send({type:'error',id:message.id,error:{code,message:code}})
  }).finally(()=>{
    active--
    stopWhenIdle()
  })
})
input.on('close',()=>{
  closing=true
  clearTimeout(idle)
  sampler.close()
  for(const {timer,reject} of pending.values()){
    clearTimeout(timer)
    reject(error('backend_closed'))
  }
  pending.clear()
})
stopWhenIdle()
