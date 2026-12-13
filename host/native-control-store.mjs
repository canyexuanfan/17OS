import {spawn} from 'node:child_process'
import {initialControlState,parseControlState,controlStateLimit} from './control-store.mjs'

const RETRY_DELAYS_MS=[15,35,75,140,260]

// Private pipe transport. No command, profile or filesystem argument comes from the renderer.
// Serializes in-process control child invocations and coalesces concurrent reads so parallel
// `os:plugin:frame-call` + `os:dock:contributions` + `market.commit` calls never collide on `control.lock`.
export class NativeControlStore {
  #readSequences=new WeakMap()
  #queue=Promise.resolve()
  #inflightRead=null
  constructor(launcher,profile){this.launcher=launcher;this.profile=profile}
  #enqueue(fn){
    const run=this.#queue.then(fn,fn)
    this.#queue=run.then(()=>{},()=>{})
    return run
  }
  #invokeOnce(action,body,sequence){
    return new Promise((resolve,reject)=>{
      const args=['--plugin-control-v1',action,this.profile]
      if(action==='write')args.push(String(sequence))
      const child=spawn(this.launcher,args,{stdio:['pipe','pipe','ignore'],windowsHide:true,
        signal:AbortSignal.timeout(5000)})
      const chunks=[]
      let bytes=0
      child.stdin.on('error',()=>{})
      child.on('error',reject)
      child.stdout.on('data',chunk=>{
        bytes+=chunk.length
        if(bytes>controlStateLimit+8){child.kill();return}
        chunks.push(chunk)
      })
      child.on('close',code=>{
        if(code!==0||bytes<8||bytes>controlStateLimit+8)reject(Error('Native plugin control unavailable'))
        else resolve(Buffer.concat(chunks,bytes))
      })
      child.stdin.end(body)
    })
  }
  async #invoke(action,body,sequence){
    for(let attempt=0;;attempt++){
      try{
        return await this.#invokeOnce(action,body,sequence)
      }catch(err){
        if(err?.message!=='Native plugin control unavailable'||attempt>=RETRY_DELAYS_MS.length)throw err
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
    if(!this.#inflightRead){
      const pending=this.#enqueue(()=>this.#invoke('read')).finally(()=>{
        if(this.#inflightRead===pending)this.#inflightRead=null
      })
      this.#inflightRead=pending
    }
    const reply=await this.#inflightRead
    return this.#decodeReply(reply)
  }
  async write(value,previous){
    const sequence=this.#readSequences.get(previous)
    if(sequence===undefined)throw Error('read the current Native state before writing')
    const body=Buffer.from(JSON.stringify(value))
    if(body.length>controlStateLimit)throw Error('plugin state exceeds its byte budget')
    const reply=await this.#enqueue(()=>this.#invoke('write',body,sequence))
    if(reply.length!==8||reply.readBigUInt64LE()!==sequence+1n)throw Error('unconfirmed Native control write')
  }
}
