import {execFile} from 'node:child_process'
import {performance} from 'node:perf_hooks'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const run=promisify(execFile)
const nativeHelper=fileURLToPath(new URL('./windows-sampler.exe',import.meta.url))
const minimumIntervalMs=2000
const maxRows=256
const metrics=['workingSetBytes','privateCommitBytes','privateWorkingSetBytes','cpuPercentOfCore']
const integer=(value,min=0)=>Number.isSafeInteger(value)&&value>=min
const error=code=>Object.assign(Error(code),{code})

const KIND_TOKEN=/^[a-z0-9][a-z0-9-]{0,39}$/

function decode(stdout,rootPid,workerPid){
  const lines=stdout.trimEnd().split('\n').map(line=>line.replace(/\r$/,''))
  const [marker,partial,count,helper]=lines.pop()?.split('\t')??[]
  const samplerPid=Number(helper)
  if(marker!=='end'||!['0','1'].includes(partial)||Number(count)!==lines.length||
    lines.length>maxRows||!integer(samplerPid,1))throw error('invalid_process_snapshot')

  const seen=new Map()
  for(const line of lines){
    const [pidText,parentText,created,cpuText,resident,commit,privateResident,name,kindText,...extra]=line.split('\t')
    const pid=Number(pidText),ppid=Number(parentText),cpuTicks=Number(cpuText)
    const values=[resident,commit,privateResident].map(raw=>raw==='-'?null:Number(raw))
    const processKind=kindText===undefined?'unknown':kindText
    if(extra.length||!integer(pid,1)||!integer(ppid)||seen.has(pid)||!integer(cpuTicks)||
      !/^[0-9]{1,20}$/.test(created)||typeof name!=='string'||name.length>192||!KIND_TOKEN.test(processKind)||
      values.some(value=>value!==null&&!integer(value))||
      (pid===rootPid?ppid!==0:!seen.has(ppid)))throw error('invalid_process_snapshot')
    seen.set(pid,{pid,ppid,created,cpuTicks,name,processKind,
      workingSetBytes:values[0],privateCommitBytes:values[1],privateWorkingSetBytes:values[2]})
  }
  if(!seen.has(rootPid)||seen.get(workerPid)?.ppid!==rootPid||
    (seen.has(samplerPid)&&seen.get(samplerPid).ppid!==workerPid))throw error('process_anchor_mismatch')
  return {processes:[...seen.values()],partial:partial==='1',samplerPid}
}

export class ResourceSampler {
  #pending
  #previous
  #latest
  #controller

  read(){
    if(process.platform!=='win32'||process.arch!=='x64'){
      return Promise.resolve({schema:'s17.resources.snapshot/1',status:'unsupported_platform',
        platform:process.platform,arch:process.arch})
    }
    if(this.#pending)return this.#pending
    if(this.#latest&&performance.now()-this.#latest.tick<minimumIntervalMs)
      return Promise.resolve(this.#latest.value)
    this.#controller=new AbortController()
    this.#pending=this.#capture(this.#controller.signal).finally(()=>{
      this.#pending=null
      this.#controller=null
    })
    return this.#pending
  }

  close(){
    this.#controller?.abort()
    this.#previous=null
    this.#latest=null
  }

  async #capture(signal){
    const rootPid=process.ppid,workerPid=process.pid
    const {stdout}=await run(nativeHelper,[String(rootPid),String(workerPid)],{
      timeout:1200,maxBuffer:96*1024,windowsHide:true,signal,
    }).catch(cause=>{
      if(signal.aborted)throw error('sample_canceled')
      if(cause.code==='ENOENT')throw error('sampler_not_available')
      throw error(cause.killed?'sample_timed_out':'sample_unavailable')
    })
    if(signal.aborted)throw error('sample_canceled')
    const {processes,partial,samplerPid}=decode(stdout,rootPid,workerPid)
    const tick=performance.now()
    const previous=this.#previous
    const elapsed=previous?tick-previous.tick:0
    const counters=new Map()
    const rows=processes.map(({created,cpuTicks,...row})=>{
      const key=row.pid+':'+created
      counters.set(key,cpuTicks)
      const delta=cpuTicks-(previous?.counters.get(key)??Infinity)
      const cpuPercentOfCore=elapsed>0&&delta>=0?Math.round(delta/elapsed/10)/10:null
      const role=row.pid===rootPid?'host':row.pid===workerPid?'monitor':
        row.pid===samplerPid?'sampler':'descendant'
      return {...row,processInstance:key,role,cpuPercentOfCore}
    })
    this.#previous={tick,counters}
    const totals=Object.fromEntries(metrics.map(metric=>{
      const measured=rows.filter(row=>row[metric]!==null)
      return [metric,{value:measured.length?measured.reduce((n,row)=>n+row[metric],0):null,
        measured:measured.length}]
    }))
    const value={schema:'s17.resources.snapshot/1',status:partial?'partial':'ok',capturedAt:Date.now(),
      platform:process.platform,arch:process.arch,rootPid,observedProcessCount:rows.length,
      packageAttribution:'monitor-only',totals,processes:rows}
    this.#latest={tick,value}
    return value
  }
}
