import {spawn} from 'node:child_process'
import {initialControlState,parseControlState,controlStateLimit} from './control-store.mjs'

// Private pipe transport. No command, profile or filesystem argument comes from the renderer.
export class NativeControlStore {
   #readSequences=new WeakMap()
  constructor(launcher,profile){this.launcher=launcher;this.profile=profile}
  #invoke(action,body,sequence){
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
  async read(){
    const reply=await this.#invoke('read')
    const sequence=reply.readBigUInt64LE()
    if((sequence===0n)!==(reply.length===8))throw Error('invalid Native control response')
    const state=sequence===0n?initialControlState():parseControlState(reply.subarray(8))
    this.#readSequences.set(state,sequence)
    return state
  }
  async write(value,previous){
    const sequence=this.#readSequences.get(previous)
    if(sequence===undefined)throw Error('read the current Native state before writing')
    const body=Buffer.from(JSON.stringify(value))
    if(body.length>controlStateLimit)throw Error('plugin state exceeds its byte budget')
    const reply=await this.#invoke('write',body,sequence)
    if(reply.length!==8||reply.readBigUInt64LE()!==sequence+1n)throw Error('unconfirmed Native control write')
  }
}
