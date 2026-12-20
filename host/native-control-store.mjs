import {spawn} from 'node:child_process'
import {initialControlState,parseControlState,controlStateLimit} from './control-store.mjs'

const RETRY_DELAYS_MS=[15,35,75,140,260]

// Native control.lock belongs to the profile, not to a JS client. Keep this
// record only while an operation or a retiring child still owns the lane.
const lanes=new Map()
function release(key,lane){
  if(!lane.pending&&!lane.closing&&lanes.get(key)===lane)lanes.delete(key)
}
async function drained(lane){
  if(!lane.closing)return
  let timer
  try{
    await Promise.race([lane.closing,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Native plugin control still closing')),10000)
    })])
  }finally{clearTimeout(timer)}
}

// Private pipe transport. No command, profile or filesystem argument comes from the renderer.
// Serializes in-process control child invocations and coalesces concurrent reads so parallel
// `os:plugin:frame-call` + `os:dock:contributions` + `market.commit` calls never collide on `control.lock`.
export class NativeControlStore {
  #readSequences=new WeakMap()
  constructor(launcher,profile){this.launcher=launcher;this.profile=profile}
  #enqueue(action,body,sequence){
    const key=this.profile.toLowerCase()
    let lane=lanes.get(key)
    if(!lane){
      lane={tail:Promise.resolve(),pending:0,read:null,closing:null}
      lanes.set(key,lane)
    }
    if(action==='read'&&lane.read?.client===this)return lane.read.result
    if(lane.pending>=128)return Promise.reject(Error('Native plugin control queue full'))
    lane.pending++
    const result=lane.tail.then(async()=>{
      await drained(lane)
      return this.#invoke(lane,key,action,body,sequence)
    })
    lane.read=action==='read'?{client:this,result}:null
    const finish=()=>{
      if(lane.read?.result===result)lane.read=null
      lane.pending--
      release(key,lane)
    }
    lane.tail=result.then(finish,finish)
    return result
  }
  #invokeOnce(lane,key,action,body,sequence){
    return new Promise((resolve,reject)=>{
      const args=['--plugin-control-v1',action,this.profile]
      if(action==='write')args.push(String(sequence))
      const child=spawn(this.launcher,args,{stdio:['pipe','pipe','ignore'],windowsHide:true,
        signal:AbortSignal.timeout(5000)})
      const chunks=[]
      let bytes=0
      child.stdin.on('error',()=>{})
      let closed=false,retire
      const failed=err=>{
        if(closed)return
        // An abort or pipe failure can precede actual process exit by seconds.
        if(!retire)lane.closing=new Promise(done=>{retire=done})
        reject(err)
      }
      child.on('error',failed)
      child.stdout.on('error',failed)
      child.stdout.on('data',chunk=>{
        bytes+=chunk.length
        if(bytes>controlStateLimit+8){failed(Error('Native reply exceeds limit'));child.kill();return}
        chunks.push(chunk)
      })
      child.once('close',code=>{
        closed=true
        if(retire){lane.closing=null;retire();release(key,lane);return}
        if(code!==0||bytes<8||bytes>controlStateLimit+8)reject(Error('Native plugin control unavailable'))
        else resolve(Buffer.concat(chunks,bytes))
      })
      child.stdin.end(body)
    })
  }
  async #invoke(lane,key,action,body,sequence){
    for(let attempt=0;;attempt++){
      try{
        return await this.#invokeOnce(lane,key,action,body,sequence)
      }catch(err){
        if(action==='write'||lane.closing||err?.message!=='Native plugin control unavailable'||attempt>=RETRY_DELAYS_MS.length)throw err
        const jitter=Math.floor(Math.random()*16)
        await new Promise(r=>setTimeout(r,RETRY_DELAYS_MS[attempt]+jitter))
      }
    }
  }
  #decodeReply(reply){
    const sequence=reply.readBigUInt64LE()
    if((sequence===0n)!==(reply.length===8))throw Error('invalid Native control response')
    const state=sequence===0n?initialControlState():parseControlState(reply.subarray(8))
    this.#readSequences.set(state,sequence)
    return state
  }
  async read(){
    const reply=await this.#enqueue('read')
    return this.#decodeReply(reply)
  }
  async write(value,previous){
    const sequence=this.#readSequences.get(previous)
    if(sequence===undefined)throw Error('read the current Native state before writing')
    const body=Buffer.from(JSON.stringify(value))
    if(body.length>controlStateLimit)throw Error('plugin state exceeds its byte budget')
    const reply=await this.#enqueue('write',body,sequence)
    if(reply.length!==8||reply.readBigUInt64LE()!==sequence+1n)throw Error('unconfirmed Native control write')
  }
}
