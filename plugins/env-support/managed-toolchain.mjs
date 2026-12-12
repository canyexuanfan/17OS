import {createHash,randomUUID} from 'node:crypto'
import {createReadStream,existsSync} from 'node:fs'
import {lstat,open,rename,rm,writeFile} from 'node:fs/promises'

const attemptMs=38_000
const installMs=108_000

export class ToolchainJobs {
  #install
  #removal

  get installing(){return Boolean(this.#install)}
  get removing(){return Boolean(this.#removal)}

  start(work){
    if(this.#removal)return Promise.reject(Error('toolchain removal is in progress'))
    if(this.#install)return this.#install.result
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(installMs)])
    const result=Promise.resolve().then(()=>work(signal)).finally(()=>{this.#install=undefined})
    this.#install={controller,result}
    return result
  }

  async cancel(){
    const active=this.#install
    if(!active)return
    active.controller.abort(Object.assign(Error('toolchain installation canceled'),{code:'install_canceled'}))
    await active.result.catch(()=>{})
  }

  remove(work){
    if(this.#removal)return this.#removal
    const run=Promise.resolve().then(async()=>{
      await this.cancel()
      return work()
    }).finally(()=>{this.#removal=undefined})
    this.#removal=run
    return run
  }
}

async function stageArchive(chunks,destination,{algorithm,encoding,expected,limit,signal,totalBytes,onProgress}){
  const output=await open(destination,'wx')
  const digest=createHash(algorithm)
  let bytesDownloaded=0
  try{
    for await(const part of chunks){
      signal.throwIfAborted()
      const chunk=Buffer.from(part)
      bytesDownloaded+=chunk.length
      if(bytesDownloaded>limit)throw Error('toolchain archive exceeded byte budget')
      digest.update(chunk)
      await output.writeFile(chunk)
      onProgress?.({bytesDownloaded,totalBytes})
    }
    signal.throwIfAborted()
    if(!bytesDownloaded||digest.digest(encoding)!==expected){
      throw Object.assign(Error('toolchain archive checksum does not match the trusted release'),{code:'sha256_mismatch'})
    }
  }finally{await output.close()}
}

export async function stageSeed(candidates,destination,options){
  for(const path of candidates){
    options.signal.throwIfAborted()
    const file=await lstat(path).catch(()=>null)
    if(!file?.isFile()||file.size<=0||file.size>options.limit)continue
    try{
      await stageArchive(createReadStream(path,{signal:options.signal}),destination,{...options,totalBytes:file.size})
      return true
    }catch(error){
      await rm(destination,{force:true})
      options.signal.throwIfAborted()
    }
  }
  return false
}

export async function stageDownload(fetcher,url,destination,options){
  const signal=AbortSignal.any([options.signal,AbortSignal.timeout(attemptMs)])
  let next=new URL(url)
  let response
  for(let hop=0;hop<=5;hop++){
    if(next.protocol!=='https:'||next.username||next.password)throw Error('toolchain download requires HTTPS')
    response=await fetcher(next.href,{signal,redirect:'manual'})
    if(![301,302,303,307,308].includes(response?.status))break
    const location=response.headers?.get('location')
    await response.body?.cancel?.().catch(()=>{})
    if(!location||hop===5)throw Error('invalid toolchain download redirect')
    next=new URL(location,next)
  }
  if(!response?.ok){
    await response?.body?.cancel?.().catch(()=>{})
    throw Error('toolchain download failed (HTTP '+(response?.status||0)+')')
  }
  const totalBytes=Number(response.headers?.get('content-length'))||0
  if(totalBytes>options.limit){
    await response.body?.cancel?.().catch(()=>{})
    throw Error('toolchain archive exceeded byte budget')
  }
  try{
    const chunks=response.body??[Buffer.from(await response.arrayBuffer())]
    await stageArchive(chunks,destination,{...options,signal,totalBytes})
  }catch(error){
    await rm(destination,{force:true})
    throw error
  }
}

export async function writeShim(path,contents,mode){
  const stage=path+'.'+randomUUID()+'.part'
  try{
    await writeFile(stage,contents,{encoding:'utf8',mode,flag:'wx'})
    await rename(stage,path)
  }finally{await rm(stage,{force:true})}
}

export async function replaceToolchain(staged,current,backup,signal,verify){
  signal.throwIfAborted()
  const hadCurrent=existsSync(current)
  if(hadCurrent)await rename(current,backup)
  let promoted=false
  try{
    signal.throwIfAborted()
    await rename(staged,current)
    promoted=true
    await verify(current)
    signal.throwIfAborted()
  }catch(error){
    if(promoted)await rm(current,{recursive:true,force:true})
    if(hadCurrent)await rename(backup,current)
    throw error
  }
  if(hadCurrent)await rm(backup,{recursive:true,force:true}).catch(()=>{})
}
