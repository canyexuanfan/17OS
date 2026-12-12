import {randomUUID} from 'node:crypto'
import {lstat,mkdir,open,readFile,realpath,rename,unlink} from 'node:fs/promises'
import {join} from 'node:path'

const MAX_STORE_BYTES=32*1024*1024

/**
 * Anchored atomic JSON file persistence for ConversationStore on Node / Electron Main.
 * Writes temporary `.part` with fsync before atomic rename; rejects symlinks and redirected directories.
 */
export class FileConversationPersistence {
  constructor(directory,fileName='conversations-v1.json'){
    this.directory=directory
    this.fileName=fileName
  }

  async #anchoredTarget(){
    await mkdir(this.directory,{recursive:true})
    const real=await realpath(this.directory)
    if(real.toLowerCase()!==this.directory.toLowerCase()){
      throw Error('conversation storage directory redirected')
    }
    return join(this.directory,this.fileName)
  }

  async load(){
    const target=await this.#anchoredTarget()
    let info
    try{
      info=await lstat(target)
    }catch(error){
      if(error.code==='ENOENT')return null
      throw error
    }
    if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_STORE_BYTES){
      throw Error('invalid conversation storage file')
    }
    const text=await readFile(target,'utf8')
    return JSON.parse(text)
  }

  async save(snapshot){
    const target=await this.#anchoredTarget()
    const bytes=Buffer.from(JSON.stringify(snapshot),'utf8')
    if(bytes.byteLength>MAX_STORE_BYTES){
      throw Error('conversation store exceeds byte budget')
    }
    const temp=`${target}.${randomUUID()}.part`
    const handle=await open(temp,'wx',0o600)
    try{
      try{
        await handle.writeFile(bytes)
        await handle.sync()
      }finally{
        await handle.close()
      }
      await rename(temp,target)
    }catch(error){
      await unlink(temp).catch(()=>{})
      throw error
    }
  }
}
