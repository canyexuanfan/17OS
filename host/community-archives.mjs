import {randomUUID} from 'node:crypto'
import {link,lstat,mkdir,open,realpath,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {sha256} from '../plugins/sdk/sign.mjs'
import {COMMUNITY_ARCHIVE_LIMIT} from '../plugins/marketplace/community-feed.mjs'

export class CommunityArchives {
  constructor(root){this.root=root}

  async #path(digest){
    if(!/^sha256:[0-9a-f]{64}$/.test(digest))throw Error('invalid community archive digest')
    await mkdir(this.root,{recursive:true})
    if((await realpath(this.root)).toLowerCase()!==this.root.toLowerCase())throw Error('community archive directory redirected')
    return join(this.root,digest.slice(7)+'.s17plugin')
  }

  async statKey(digest,limit=COMMUNITY_ARCHIVE_LIMIT){
    const path=await this.#path(digest),entry=await lstat(path)
    if(!entry.isFile()||entry.nlink!==1||entry.size<1||entry.size>limit)return null
    return `${entry.dev}:${entry.ino}:${entry.size}:${entry.mtimeMs}:${entry.ctimeMs}`
  }

  async read(digest,limit=COMMUNITY_ARCHIVE_LIMIT){
    const path=await this.#path(digest),entry=await lstat(path)
    if(!entry.isFile()||entry.nlink!==1||entry.size<1||entry.size>limit)
      throw Error('invalid stored community archive')
    const handle=await open(path,'r')
    try{
      const info=await handle.stat()
      if(info.dev!==entry.dev||info.ino!==entry.ino||info.size!==entry.size)
        throw Error('community archive identity changed')
      const bytes=Buffer.allocUnsafe(entry.size)
      let offset=0
      while(offset<bytes.length){
        const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset)
        if(!bytesRead)throw Error('community archive was truncated')
        offset+=bytesRead
      }
      if((await handle.stat()).size!==bytes.length||sha256(bytes)!==digest)throw Error('community archive digest changed')
      return bytes
    }finally{await handle.close()}
  }

  async put(digest,bytes){
    if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>COMMUNITY_ARCHIVE_LIMIT||sha256(bytes)!==digest)
      throw Error('invalid community archive content')
    const path=await this.#path(digest),temporary=path+'.'+randomUUID()+'.part'
    const handle=await open(temporary,'wx',0o600)
    try{
      try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
      try{await link(temporary,path)}catch(error){
        if(error.code!=='EEXIST')throw error
        await this.read(digest)
        return false
      }
      return true
    }finally{await unlink(temporary)}
  }

  async remove(digest){
    const path=await this.#path(digest)
    await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error})
  }
}
