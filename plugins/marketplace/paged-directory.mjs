import {randomUUID} from 'node:crypto'
import {admitCatalog,download,readSignedCatalog,resolveDirectoryUrls,sourceApprovedHosts} from './catalog.mjs'
import {fetchCommunity} from './community-network.mjs'
import {parseCatalogUtcTime} from './market-catalog-time.mjs'
import {isAuthorSkin} from './author-market-release.mjs'
import {sha256} from '../sdk/sign.mjs'

export const DIRECTORY_SCHEMA='s17.market.directory/1'
export const DIRECTORY_PAGE_SCHEMA='s17.market.directory-page/1'
export const PAGE_ROWS=24
export const PAGE_BYTES=384*1024
const ROOT_BYTES=8*1024
const TTL=5*60*1000
const SHA=/^sha256:[a-f0-9]{64}$/
const ID=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/
const CURSOR=/^[a-f0-9-]{36}$/
const keys=(value,shape)=>Boolean(value&&typeof value==='object'&&Object.keys(value).sort().join()===shape)
const digestOrEnd=value=>value===null||typeof value==='string'&&SHA.test(value)

export function readDirectory(bytes,source,now){
  const root=readSignedCatalog(bytes,source,ROOT_BYTES)
  if(!keys(root,'expiresAt,head,issuedAt,packageCount,schema,sequence,versionCount')||
    root.schema!==DIRECTORY_SCHEMA||!digestOrEnd(root.head)||
    !Number.isSafeInteger(root.sequence)||root.sequence<1||
    !Number.isSafeInteger(root.packageCount)||root.packageCount<0||
    !Number.isSafeInteger(root.versionCount)||root.versionCount<root.packageCount||
    Boolean(root.head)!==Boolean(root.packageCount))
    throw Error('invalid market directory index')
  const issued=parseCatalogUtcTime(root.issuedAt),expires=parseCatalogUtcTime(root.expiresAt)
  if(issued===undefined||expires===undefined||now<issued||now>=expires)throw Error('market directory index expired')
  return {...root,hash:sha256(bytes),expires}
}

export function directoryPageRequest(value){
  return keys(value,'cursor,packageId,query')&&
    (value.cursor===null||typeof value.cursor==='string'&&CURSOR.test(value.cursor))&&
    (value.packageId===null||typeof value.packageId==='string'&&ID.test(value.packageId))&&
    typeof value.query==='string'&&value.query.length<=120&&(!value.packageId||!value.query)
}

export function admitDirectoryPage(data,ref,root,source,now,packageId){
  if(data.length>PAGE_BYTES||sha256(data)!==ref)throw Error('market directory page digest mismatch')
  const page=JSON.parse(data.toString('utf8'))
  if(!keys(page,'catalog,history,next,schema,sequence')||page.schema!==DIRECTORY_PAGE_SCHEMA||
    page.sequence!==root.sequence||!digestOrEnd(page.next)||typeof page.catalog!=='string')
    throw Error('invalid market directory page')
  const witness=admitCatalog(Buffer.from(page.catalog),source,now)
  const entries=[...witness.entries.values()]
  if(witness.sequence!==root.sequence||witness.expires!==root.expires||!entries.length||
    entries.length>PAGE_ROWS||entries.some(row=>isAuthorSkin(row.packageId)||row.authorPublisher!=='shiqi'))
    throw Error('invalid market directory release page')
  if(packageId){
    if(page.history!==null||entries.some(row=>row.packageId!==packageId))throw Error('invalid market history page')
  }else{
    if(!Array.isArray(page.history)||page.history.length!==entries.length||
      new Set(entries.map(row=>row.packageId)).size!==entries.length)throw Error('invalid market directory history index')
    for(const [index,item] of page.history.entries()){
      if(!keys(item,'head,packageId,versionCount')||item.packageId!==entries[index].packageId||
        !digestOrEnd(item.head)||!Number.isSafeInteger(item.versionCount)||item.versionCount<1||
        Boolean(item.head)!==(item.versionCount>1))throw Error('invalid market package history')
    }
  }
  return {entries,witness,next:page.next,history:page.history}
}

export class PagedDirectory {
  #root
  #fetched=0
  #request
  #cursors=new Map()
  #witnesses=new Map()
  #history=new Map()
  constructor({source,fetcher=fetchCommunity,now=Date.now}){
    this.source=source
    this.fetcher=fetcher
    this.now=now
    this.urls=resolveDirectoryUrls(source)
    this.url=this.urls[0]
  }
  cancel(){
    this.#request?.abort()
    this.#cursors.clear()
    this.#history.clear()
    this.#witnesses.clear()
  }
  current(root){return root===this.#root&&this.now()<root.expires}
  witness(id){
    const item=this.#witnesses.get(id)
    return item&&this.current(item.root)?item:undefined
  }
  #remember(map,key,value,limit){
    map.delete(key)
    map.set(key,value)
    if(map.size>limit)map.delete(map.keys().next().value)
  }
  async read(input,watermark,commit,live,deadline=AbortSignal.timeout(18000)){
    if(!directoryPageRequest(input))throw Error('invalid market directory request')
    if(!this.urls.length)return {available:false}
    if(this.#request)throw Error('market directory request is busy')
    const controller=new AbortController()
    this.#request=controller
    const signal=AbortSignal.any([controller.signal,deadline])
    const hosts=sourceApprovedHosts(this.source)
    const perUrlMs=this.urls.length>1?7000:18000
    const readFromDirectory=async(relativePath,limit)=>{
      let lastErr
      for(const base of this.urls){
        signal.throwIfAborted()
        const targetUrl=relativePath?new URL(relativePath,base).href:base
        const attemptSig=AbortSignal.any([signal,AbortSignal.timeout(perUrlMs)])
        try{
          return await download(targetUrl,limit,attemptSig,this.fetcher,hosts,limit)
        }catch(err){
          lastErr=err
          if(signal.aborted)throw err
        }
      }
      throw lastErr??Error('market directory source unavailable')
    }
    const check=()=>{signal.throwIfAborted();if(!live())throw Error('market view closed')}
    try{
      if(!this.#root||this.now()-this.#fetched>=TTL||this.now()>=this.#root.expires){
        const root=readDirectory(await readFromDirectory('',ROOT_BYTES),this.source,this.now())
        check()
        if(watermark&&(root.sequence<watermark.sequence||
          root.sequence===watermark.sequence&&root.hash!==watermark.hash))throw Error('market directory replay rejected')
        if(root.hash!==this.#root?.hash){
          await commit({sequence:root.sequence,hash:root.hash})
          check()
          this.#root=root
          this.#cursors.clear()
          this.#history.clear()
          this.#witnesses.clear()
        }
        this.#fetched=this.now()
      }
      const root=this.#root
      if(watermark&&root.sequence<=watermark.sequence&&root.hash!==watermark.hash)
        throw Error('market directory replay rejected')
      const {packageId}=input
      const query=input.query.trim().toLowerCase()
      const saved=input.cursor&&this.#cursors.get(input.cursor)
      if(input.cursor&&(!saved||saved.packageId!==packageId||saved.query!==query))
        throw Error('market directory cursor expired')
      const directoryEntry=packageId&&this.#history.get(packageId)
      if(packageId&&!directoryEntry)throw Error('market package history is unavailable')
      let ref=saved?saved.ref:(packageId?directoryEntry.head:root.head)
      const start=ref
      let rows=[],versionCounts={}
      for(let attempt=0;ref&&attempt<4;attempt++){
        const hex=ref.slice(7)
        const page=admitDirectoryPage(await readFromDirectory('pages/'+hex.slice(0,2)+'/'+hex+'.json',PAGE_BYTES),
          ref,root,this.source,this.now(),packageId)
        check()
        if(!this.current(root))throw Error('market directory changed')
        ref=page.next
        rows=query?page.entries.filter(row=>[row.packageId,row.meta?.title,row.meta?.summary,row.meta?.category,row.authorPublisher]
          .some(value=>String(value??'').toLowerCase().includes(query))):page.entries
        if(rows.length){
          const rowIds=new Set(rows.map(row=>row.packageId))
          for(const item of page.history??[]){
            if(!rowIds.has(item.packageId))continue
            this.#remember(this.#history,item.packageId,item,144)
            versionCounts[item.packageId]=item.versionCount
          }
          for(const row of rows)this.#remember(this.#witnesses,row.packageId+'@'+row.version,{root,proof:page.witness},144)
          break
        }
      }
      const cursor=randomUUID()
      this.#remember(this.#cursors,cursor,{ref:start,packageId,query},96)
      let next=null
      if(ref){
        next=randomUUID()
        this.#remember(this.#cursors,next,{ref,packageId,query},96)
      }
      return {available:true,entryCount:packageId?directoryEntry.versionCount:root.packageCount,
        cursor,next,rows,versionCounts}
    }finally{this.#request=undefined}
  }
}
