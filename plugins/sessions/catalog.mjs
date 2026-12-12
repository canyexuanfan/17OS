import {randomUUID} from 'node:crypto'
import {lstat,mkdir,open,readFile,realpath,rename,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {sessionsText} from './index.mjs'

const MAX_STORE_BYTES=32*1024*1024
const MAX_TITLE_BYTES=256
const MAX_QUERY_BYTES=256
const MAX_PAGE_LIMIT=100
const DEFAULT_PAGE_LIMIT=50
const SAFE_ID=/^[A-Za-z0-9._:-]{1,100}$/
const encoder=new TextEncoder()

const utf8Bytes=value=>encoder.encode(String(value??'')).byteLength
const validId=value=>typeof value==='string'&&SAFE_ID.test(value)
const validTitle=value=>typeof value==='string'&&value.trim().length>0&&utf8Bytes(value.trim())<=MAX_TITLE_BYTES
const isObj=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&
  (Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)
const clone=value=>structuredClone(value)

function utf8Prefix(value,limit){
  let out='',bytes=0
  for(const ch of String(value??'')){
    const len=utf8Bytes(ch)
    if(bytes+len>limit)break
    out+=ch
    bytes+=len
  }
  return out
}

function sameRealPath(a,b){
  return process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
}

export class SessionsStoreError extends Error {
  constructor(code,message){
    super(message)
    this.name='SessionsStoreError'
    this.code=code
  }
}

/**
 * Anchored atomic JSON persistence exclusively inside `shiqi.sessions`'s `S17_PLUGIN_DATA_DIR`.
 */
export class FileSessionsPersistence {
  constructor(directory,fileName='sessions-v1.json'){
    this.directory=directory
    this.fileName=fileName
  }

  async #anchoredTarget(){
    await mkdir(this.directory,{recursive:true})
    const real=await realpath(this.directory)
    if(!sameRealPath(real,this.directory)){
      throw Error('sessions storage directory redirected')
    }
    return join(this.directory,this.fileName)
  }

  async load(){
    const target=await this.#anchoredTarget()
    let info
    try{
      info=await lstat(target)
    }catch(err){
      if(err?.code==='ENOENT')return null
      throw err
    }
    if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_STORE_BYTES){
      throw Error('invalid sessions storage file')
    }
    return JSON.parse(await readFile(target,'utf8'))
  }

  async save(snapshot){
    const target=await this.#anchoredTarget()
    const bytes=Buffer.from(JSON.stringify(snapshot),'utf8')
    if(bytes.byteLength>MAX_STORE_BYTES){
      throw Error('sessions store exceeds byte budget')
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
    }catch(err){
      await unlink(temp).catch(()=>{})
      throw err
    }
  }
}

function compareSessionOrder(a,b){
  if(a.updatedAt!==b.updatedAt)return a.updatedAt>b.updatedAt?-1:1
  if(a.id!==b.id)return a.id>b.id?-1:1
  return 0
}

/**
 * Ported from DeepSeek Harness `ui-workspace/src/client/path-suffix.ts`:
 * Maps same-titled workspaces to the shortest trailing path suffix that distinguishes them.
 */
export function distinguishingPathSuffixes(projects){
  const rows=(Array.isArray(projects)?projects:[]).map(p=>({
    ...p,
    title:String(p.name||p.title||''),
    parts:String(p.path||'').split(/([\\/])/),
  }))
  const suffix=(parts,count)=>parts.slice(-(2*count-1)).join('')
  const suffixes=new Map()
  for(const row of rows){
    const peers=rows.filter(other=>other!==row&&other.title===row.title)
    if(peers.length===0)continue
    let count=1
    while(
      2*count-1<row.parts.length&&
      (suffix(row.parts,count)===''||peers.some(peer=>suffix(peer.parts,count)===suffix(row.parts,count)))
    ){
      count+=1
    }
    const resolved=suffix(row.parts,count)
    if(resolved)suffixes.set(row.id,resolved)
  }
  return suffixes
}

/**
 * Local calendar midnight & date bucket classifier (`today | yesterday | week | month | older`),
 * ported from DSH `message-chrome.ts:startOfLocalDay` + `InkNexus` `LocalSessionsDialog.tsx`.
 */
export function startOfLocalDay(ms){
  const d=new Date(ms)
  d.setHours(0,0,0,0)
  return d.getTime()
}

export function classifyTimeBucket(isoOrMs,nowMs=Date.now()){
  const ts=typeof isoOrMs==='number'?isoOrMs:Date.parse(String(isoOrMs||''))
  if(!Number.isFinite(ts))return 'older'
  const todayStart=startOfLocalDay(nowMs)
  if(ts>=todayStart)return 'today'
  const dayMs=86_400_000
  if(ts>=todayStart-dayMs)return 'yesterday'
  if(ts>=todayStart-7*dayMs)return 'week'
  if(ts>=todayStart-30*dayMs)return 'month'
  return 'older'
}

/**
 * Multi-token match & highlight snippet builder ported from `claudecodeui/server/projects.js:buildSnippet`.
 * Produces safe `{ text, highlights: [{ start, end }] }` ranges for zero-innerHTML `<mark>` rendering.
 */
export function buildHighlightSnippet(rawText,rawQuery,windowChars=136){
  const text=String(rawText||'').replace(/\s+/g,' ').trim()
  const tokens=String(rawQuery||'').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if(!text||tokens.length===0)return {text:text.slice(0,windowChars),highlights:[]}
  const lower=text.toLowerCase()
  let firstIdx=-1
  for(const tok of tokens){
    const idx=lower.indexOf(tok)
    if(idx>=0&&(firstIdx<0||idx<firstIdx))firstIdx=idx
  }
  if(firstIdx<0)return {text:text.slice(0,windowChars),highlights:[]}
  const half=Math.floor(windowChars/2)
  const start=Math.max(0,firstIdx-half)
  const end=Math.min(text.length,start+windowChars)
  const slice=(start>0?'…':'')+text.slice(start,end)+(end<text.length?'…':'')
  const sliceLower=slice.toLowerCase()
  const rawRanges=[]
  for(const tok of tokens){
    let pos=0
    while(pos<sliceLower.length){
      const hit=sliceLower.indexOf(tok,pos)
      if(hit<0)break
      rawRanges.push({start:hit,end:hit+tok.length})
      pos=hit+Math.max(1,tok.length)
    }
  }
  rawRanges.sort((a,b)=>a.start-b.start||b.end-a.end)
  const highlights=[]
  for(const r of rawRanges){
    const last=highlights[highlights.length-1]
    if(last&&r.start<=last.end)last.end=Math.max(last.end,r.end)
    else highlights.push({...r})
  }
  return {text:slice,highlights}
}

export function matchesMultiTokenQuery(haystack,rawQuery){
  const tokens=String(rawQuery||'').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if(tokens.length===0)return true
  const lower=String(haystack||'').toLowerCase()
  return tokens.every(t=>lower.includes(t))
}

function sanitizeStatusMeta(meta){
  if(!isObj(meta))return {state:'idle',pendingKind:null,unread:false,eventCount:0}
  const state=typeof meta.state==='string'&&meta.state.length<=40?meta.state:'idle'
  const pendingKind=typeof meta.pendingKind==='string'&&meta.pendingKind.length<=40?meta.pendingKind:null
  const unread=Boolean(meta.unread)
  const eventCount=Number.isSafeInteger(meta.eventCount)&&meta.eventCount>=0?meta.eventCount:0
  return {state,pendingKind,unread,eventCount}
}

function toSummaryItem(rec,nowMs=Date.now()){
  return {
    id:rec.id,
    revision:rec.revision,
    title:rec.title,
    text:'',
    ...(rec.projectId?{projectId:rec.projectId}:{}),
    agentId:rec.agentId||'agent.unassigned',
    model:rec.model||'Auto',
    reasoning:rec.reasoning||'Balanced',
    pinned:Boolean(rec.pinned),
    archived:Boolean(rec.archived),
    surface:rec.surface||'agent',
    updatedAt:rec.updatedAt,
    createdAt:rec.createdAt||rec.updatedAt,
    timeBucket:classifyTimeBucket(rec.updatedAt,nowMs),
    ...(rec.externalSource?{externalSource:rec.externalSource}:{}),
    ...(rec.forkedFromId?{forkedFromId:rec.forkedFromId}:{}),
    attachments:[],
    viewState:{},
    summary:true,
    statusMeta:sanitizeStatusMeta(rec.statusMeta),
  }
}

/**
 * Standalone multi-session & project workspace catalog owned exclusively by `shiqi.sessions`.
 * Zero imports from `shiqi.conversation`.
 */
export class SessionsCatalogStore {
  #sessions=new Map()
  #projects=new Map()
  #pinnedOrder=[]
  #activeProjectId=null
  #projectCounter=0
  #sortedCache=null
  #persistence
  #clock

  constructor({persistence=null,clock=()=>new Date().toISOString(),initialState=null}={}){
    this.#persistence=persistence
    this.#clock=clock
    if(initialState)this.#hydrate(initialState)
  }

  static async open({persistence,clock}={}){
    const initialState=persistence?await persistence.load():null
    return new SessionsCatalogStore({persistence,clock,initialState})
  }

  #hydrate(snap){
    if(!isObj(snap))return
    this.#projectCounter=Number.isSafeInteger(snap.projectCounter)&&snap.projectCounter>=0?snap.projectCounter:0
    this.#activeProjectId=typeof snap.activeProjectId==='string'&&validId(snap.activeProjectId)?snap.activeProjectId:null
    if(Array.isArray(snap.projects)){
      for(const proj of snap.projects){
        if(proj&&validId(proj.id)&&validTitle(proj.name)&&typeof proj.path==='string'){
          this.#projects.set(proj.id,{
            id:proj.id,
            name:proj.name.trim(),
            path:proj.path,
            revision:Number.isSafeInteger(proj.revision)&&proj.revision>0?proj.revision:1,
            archived:Boolean(proj.archived),
          })
        }
      }
    }
    if(Array.isArray(snap.sessions)){
      for(const item of snap.sessions){
        if(!item||!validId(item.id)||!validTitle(item.title))continue
        this.#sessions.set(item.id,{
          id:item.id,
          revision:Number.isSafeInteger(item.revision)&&item.revision>0?item.revision:1,
          title:item.title.trim(),
          ...(item.projectId&&validId(item.projectId)?{projectId:item.projectId}:{}),
          agentId:typeof item.agentId==='string'&&item.agentId.length<=128?item.agentId:'agent.unassigned',
          model:typeof item.model==='string'&&item.model.length<=128?item.model:'Auto',
          reasoning:typeof item.reasoning==='string'&&item.reasoning.length<=32?item.reasoning:'Balanced',
          pinned:Boolean(item.pinned),
          archived:Boolean(item.archived),
          surface:['agent','ide','create'].includes(item.surface)?item.surface:'agent',
          updatedAt:typeof item.updatedAt==='string'?item.updatedAt:this.#clock(),
          createdAt:typeof item.createdAt==='string'?item.createdAt:(typeof item.updatedAt==='string'?item.updatedAt:this.#clock()),
          ...(item.externalSource&&['claude-code','codex','imported'].includes(item.externalSource)?{externalSource:item.externalSource}:{}),
          ...(item.forkedFromId&&validId(item.forkedFromId)?{forkedFromId:item.forkedFromId}:{}),
          statusMeta:sanitizeStatusMeta(item.statusMeta),
        })
      }
    }
    if(Array.isArray(snap.pinnedOrder)){
      this.#pinnedOrder=snap.pinnedOrder.filter(id=>validId(id)&&this.#sessions.get(id)?.pinned)
    }
    this.#reconcilePinnedOrder()
    this.#sortedCache=null
  }

  #reconcilePinnedOrder(){
    const kept=[]
    const seen=new Set()
    for(const id of this.#pinnedOrder){
      const rec=this.#sessions.get(id)
      if(rec&&rec.pinned&&!rec.archived&&!seen.has(id)){
        kept.push(id)
        seen.add(id)
      }
    }
    for(const rec of [...this.#sessions.values()].sort(compareSessionOrder)){
      if(rec.pinned&&!rec.archived&&!seen.has(rec.id)){
        kept.push(rec.id)
        seen.add(rec.id)
      }
    }
    this.#pinnedOrder=kept
  }

  exportSnapshot(){
    this.#reconcilePinnedOrder()
    return {
      schema:'s17.sessions.catalog/1',
      projectCounter:this.#projectCounter,
      activeProjectId:this.#activeProjectId,
      pinnedOrder:[...this.#pinnedOrder],
      projects:[...this.#projects.values()].map(clone),
      sessions:[...this.#sessions.values()].map(clone),
    }
  }

  async #commit(){
    this.#sortedCache=null
    if(this.#persistence){
      await this.#persistence.save(this.exportSnapshot())
    }
  }

  #sorted(){
    if(!this.#sortedCache){
      this.#sortedCache=[...this.#sessions.values()].sort(compareSessionOrder)
    }
    return this.#sortedCache
  }

  async describe(){
    let active=0,pinned=0,archived=0,attention=0
    for(const rec of this.#sessions.values()){
      if(rec.archived){
        archived+=1
        continue
      }
      active+=1
      if(rec.pinned)pinned+=1
      const st=rec.statusMeta?.state||'idle'
      const pk=rec.statusMeta?.pendingKind
      if(st==='waiting_approval'||st==='unknown_outcome'||st==='failed'||pk)attention+=1
    }
    const projRes=await this.listProjects()
    return {
      schema:'s17.sessions.describe/1',
      counts:{
        active,
        pinned,
        archived,
        attention,
        projects:projRes.projects.length,
      },
      projects:projRes.projects,
      workspace:projRes.workspace,
    }
  }

  async listProjects(){
    const rawProjects=[...this.#projects.values()].filter(p=>!p.archived).map(clone)
    const suffixes=distinguishingPathSuffixes(rawProjects)
    const projects=rawProjects.map(p=>({
      ...p,
      ...(suffixes.has(p.id)?{pathSuffix:suffixes.get(p.id)}:{}),
    }))
    const active=this.#activeProjectId?this.#projects.get(this.#activeProjectId):null
    const workspace=active&&!active.archived?{
      id:`ws_${active.id}`,
      projectId:active.id,
      name:active.name,
      path:active.path,
      ...(suffixes.has(active.id)?{pathSuffix:suffixes.get(active.id)}:{}),
      revision:active.revision,
    }:null
    return {projects,workspace}
  }

  async ensureProjectByPath({name,path}={}){
    const cleanPath=typeof path==='string'?path.trim():''
    if(!cleanPath)return null
    const norm=p=>process.platform==='win32'?String(p||'').toLowerCase():String(p||'')
    const existing=[...this.#projects.values()].find(p=>!p.archived&&norm(p.path)===norm(cleanPath))
    if(existing)return clone(existing)
    const fallbackName=cleanPath.split(/[\\/]/).filter(Boolean).pop()||cleanPath
    const cleanName=validTitle(name)?name.trim():utf8Prefix(fallbackName,240)
    await this.addProject({name:cleanName,path:cleanPath})
    const created=[...this.#projects.values()].find(p=>!p.archived&&norm(p.path)===norm(cleanPath))
    return created?clone(created):null
  }

  async addProject({name,path}={}){
    if(!validTitle(name)){
      throw new SessionsStoreError('invalid_request',sessionsText('store.nameInvalid'))
    }
    const cleanName=name.trim()
    const cleanPath=typeof path==='string'&&path.trim()?path.trim():cleanName
    this.#projectCounter+=1
    const id=`proj_${String(this.#projectCounter).padStart(3,'0')}`
    this.#projects.set(id,{
      id,
      name:cleanName,
      path:cleanPath,
      revision:1,
      archived:false,
    })
    this.#activeProjectId=id
    await this.#commit()
    return this.listProjects()
  }

  async updateProject({id,name,archived}={}){
    const existing=this.#projects.get(id)
    if(!existing)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    if(name!==undefined&&!validTitle(name)){
      throw new SessionsStoreError('invalid_request',sessionsText('store.nameInvalid'))
    }
    const next={
      ...existing,
      ...(name!==undefined?{name:name.trim()}:{}),
      ...(typeof archived==='boolean'?{archived}:{}),
      revision:existing.revision+1,
    }
    this.#projects.set(id,next)
    if(next.archived&&this.#activeProjectId===id){
      this.#activeProjectId=[...this.#projects.values()].find(p=>!p.archived)?.id||null
    }
    await this.#commit()
    return clone(next)
  }

  async openWorkspace({projectId}={}){
    if(projectId===null||projectId===''||projectId===undefined){
      this.#activeProjectId=null
      await this.#commit()
      return this.listProjects()
    }
    const existing=this.#projects.get(projectId)
    if(!existing||existing.archived)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    this.#activeProjectId=projectId
    await this.#commit()
    return this.listProjects()
  }

  async list(params={}){
    if(!isObj(params))throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    const allowed=new Set(['cursor','limit','query','archived','projectId','pinned','agentId','attentionOnly','timeBucket','externalSource'])
    if(Object.keys(params).some(k=>!allowed.has(k))){
      throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    }
    const limit=params.limit===undefined?DEFAULT_PAGE_LIMIT:params.limit
    if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_PAGE_LIMIT){
      throw new SessionsStoreError('invalid_request',sessionsText('store.limitInvalid'))
    }
    const queryText=params.query===undefined?'':String(params.query).trim()
    if(utf8Bytes(queryText)>MAX_QUERY_BYTES){
      throw new SessionsStoreError('invalid_request',sessionsText('store.queryTooLong'))
    }
    const cursor=params.cursor===undefined||params.cursor===''?undefined:params.cursor
    if(cursor!==undefined&&!validId(cursor)){
      throw new SessionsStoreError('invalid_request',sessionsText('store.cursorInvalid'))
    }

    // When listing pinned=true without cursor, respect explicit pinnedOrder (DSH pin-order.ts)
    let sourceList=this.#sorted()
    if(params.pinned===true){
      this.#reconcilePinnedOrder()
      const ordered=[]
      for(const id of this.#pinnedOrder){
        const r=this.#sessions.get(id)
        if(r)ordered.push(r)
      }
      sourceList=ordered
    }

    let startIndex=0
    if(cursor!==undefined){
      const idx=sourceList.findIndex(s=>s.id===cursor)
      if(idx>=0){
        startIndex=idx+1
      }else{
        startIndex=sourceList.findIndex(s=>s.id<cursor)
        if(startIndex<0)startIndex=sourceList.length
      }
    }

    const nowMs=Date.now()
    const matched=[]
    let hasMore=false
    for(let i=startIndex;i<sourceList.length;i++){
      const rec=sourceList[i]
      if(params.archived!==undefined&&rec.archived!==params.archived)continue
      if(params.pinned!==undefined&&rec.pinned!==params.pinned)continue
      if(params.projectId!==undefined&&(rec.projectId||null)!==(params.projectId||null))continue
      if(params.agentId!==undefined&&rec.agentId!==params.agentId)continue
      if(params.externalSource!==undefined&&(rec.externalSource||'shiqi')!==params.externalSource)continue
      if(params.timeBucket&&classifyTimeBucket(rec.updatedAt,nowMs)!==params.timeBucket)continue
      if(params.attentionOnly){
        const st=rec.statusMeta?.state||'idle'
        const pk=rec.statusMeta?.pendingKind
        if(!(st==='waiting_approval'||st==='unknown_outcome'||st==='failed'||pk))continue
      }
      if(queryText){
        const proj=rec.projectId?this.#projects.get(rec.projectId):null
        const hay=`${rec.title}\n${rec.agentId||''}\n${rec.model||''}\n${proj?.name||''}\n${proj?.path||''}`
        if(!matchesMultiTokenQuery(hay,queryText))continue
      }
      if(matched.length<limit){
        const summary=toSummaryItem(rec,nowMs)
        if(queryText){
          summary.matchSnippet=buildHighlightSnippet(rec.title,queryText,96)
        }
        matched.push(summary)
      }else{
        hasMore=true
        break
      }
    }
    const nextCursor=hasMore&&matched.length>0?matched[matched.length-1].id:undefined
    return {
      items:matched,
      ...(nextCursor?{nextCursor}:{}),
    }
  }

  async get({id}={}){
    if(!validId(id))throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    const found=this.#sessions.get(id)
    if(!found)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    return toSummaryItem(found)
  }

  async upsert({session}={}){
    if(!isObj(session)||!validId(session.id)||!validTitle(session.title)){
      throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    }
    const now=this.#clock()
    const prev=this.#sessions.get(session.id)
    const nextMeta=session.statusMeta!==undefined
      ?sanitizeStatusMeta(session.statusMeta)
      :(prev?prev.statusMeta:sanitizeStatusMeta(null))
    const hasProject=Object.hasOwn(session,'projectId')
    const resolvedProjectId=hasProject
      ?(session.projectId&&validId(session.projectId)?session.projectId:undefined)
      :prev?.projectId
    const next={
      id:session.id,
      revision:Number.isSafeInteger(session.revision)&&session.revision>0
        ?Math.max(session.revision,prev?.revision||1)
        :((prev?.revision||0)+1),
      title:session.title.trim(),
      ...(resolvedProjectId?{projectId:resolvedProjectId}:{}),
      agentId:typeof session.agentId==='string'&&session.agentId.length<=128?session.agentId:(prev?.agentId||'agent.unassigned'),
      model:typeof session.model==='string'&&session.model.length<=128?session.model:(prev?.model||'Auto'),
      reasoning:typeof session.reasoning==='string'&&session.reasoning.length<=32?session.reasoning:(prev?.reasoning||'Balanced'),
      pinned:typeof session.pinned==='boolean'?session.pinned:Boolean(prev?.pinned),
      archived:typeof session.archived==='boolean'?session.archived:Boolean(prev?.archived),
      surface:['agent','ide','create'].includes(session.surface)?session.surface:(prev?.surface||'agent'),
      updatedAt:typeof session.updatedAt==='string'&&session.updatedAt?session.updatedAt:now,
      createdAt:prev?.createdAt||(typeof session.createdAt==='string'?session.createdAt:now),
      ...(session.externalSource&&['claude-code','codex','imported'].includes(session.externalSource)
        ?{externalSource:session.externalSource}
        :(prev?.externalSource?{externalSource:prev.externalSource}:{})),
      ...(session.forkedFromId&&validId(session.forkedFromId)
        ?{forkedFromId:session.forkedFromId}
        :(prev?.forkedFromId?{forkedFromId:prev.forkedFromId}:{})),
      statusMeta:nextMeta,
    }
    this.#sessions.set(next.id,next)
    this.#reconcilePinnedOrder()
    await this.#commit()
    return toSummaryItem(next)
  }

  async rename({id,title}={}){
    const existing=this.#sessions.get(id)
    if(!existing)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    if(!validTitle(title))throw new SessionsStoreError('invalid_request',sessionsText('store.nameInvalid'))
    const next={...existing,title:title.trim(),revision:existing.revision+1,updatedAt:this.#clock()}
    this.#sessions.set(id,next)
    await this.#commit()
    return toSummaryItem(next)
  }

  async setPinned({id,pinned}={}){
    const existing=this.#sessions.get(id)
    if(!existing)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    const flag=Boolean(pinned)
    const next={...existing,pinned:flag,revision:existing.revision+1,updatedAt:this.#clock()}
    this.#sessions.set(id,next)
    if(flag&&!this.#pinnedOrder.includes(id)){
      this.#pinnedOrder.unshift(id)
    }else if(!flag){
      this.#pinnedOrder=this.#pinnedOrder.filter(x=>x!==id)
    }
    await this.#commit()
    return toSummaryItem(next)
  }

  async reorderPinned({orderedIds}={}){
    if(!Array.isArray(orderedIds)){
      throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    }
    this.#reconcilePinnedOrder()
    const currentSet=new Set(this.#pinnedOrder)
    const nextOrder=[]
    for(const id of orderedIds){
      if(typeof id==='string'&&currentSet.has(id)&&!nextOrder.includes(id)){
        nextOrder.push(id)
      }
    }
    for(const id of this.#pinnedOrder){
      if(!nextOrder.includes(id))nextOrder.push(id)
    }
    this.#pinnedOrder=nextOrder
    await this.#commit()
    return {pinnedOrder:[...this.#pinnedOrder]}
  }

  async batchMutate({ids,action,projectId}={}){
    if(!Array.isArray(ids)||ids.length===0||ids.length>200){
      throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    }
    if(!['archive','restore','pin','unpin','moveProject','delete'].includes(action)){
      throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    }
    if(action==='moveProject'&&projectId&&!this.#projects.has(projectId)){
      throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    }
    const now=this.#clock()
    const affected=[]
    const removedIds=[]
    for(const id of ids){
      if(!validId(id))continue
      const rec=this.#sessions.get(id)
      if(!rec)continue
      if(action==='delete'){
        this.#sessions.delete(id)
        removedIds.push(id)
        continue
      }
      const next={...rec,revision:rec.revision+1,updatedAt:now}
      if(action==='archive'){next.archived=true;next.pinned=false}
      else if(action==='restore'){next.archived=false}
      else if(action==='pin'){next.pinned=true;next.archived=false}
      else if(action==='unpin'){next.pinned=false}
      else if(action==='moveProject'){
        if(projectId)next.projectId=projectId
        else delete next.projectId
      }
      this.#sessions.set(id,next)
      affected.push(toSummaryItem(next))
    }
    this.#reconcilePinnedOrder()
    await this.#commit()
    return {action,affected,removedIds,count:affected.length+removedIds.length}
  }

  exportBundle({ids=null}={}){
    const filterSet=Array.isArray(ids)&&ids.length>0?new Set(ids):null
    const sessions=this.#sorted()
      .filter(s=>!filterSet||filterSet.has(s.id))
      .map(clone)
    const projIds=new Set(sessions.map(s=>s.projectId).filter(Boolean))
    const projects=[...this.#projects.values()]
      .filter(p=>!filterSet||projIds.has(p.id))
      .map(clone)
    return {
      schema:'s17.sessions.bundle/1',
      exportedAt:this.#clock(),
      projects,
      sessions,
    }
  }

  async importBundle({bundle}={}){
    const parsed=typeof bundle==='string'?JSON.parse(bundle):bundle
    if(!isObj(parsed)||(parsed.schema!=='s17.sessions.bundle/1'&&!Array.isArray(parsed.sessions))){
      throw new SessionsStoreError('invalid_request',sessionsText('store.bundleInvalid'))
    }
    const projIdMap=new Map()
    if(Array.isArray(parsed.projects)){
      for(const p of parsed.projects.slice(0,50)){
        if(p&&typeof p.path==='string'&&p.path.trim()){
          const ensured=await this.ensureProjectByPath({name:p.name,path:p.path})
          if(ensured&&p.id)projIdMap.set(p.id,ensured.id)
        }
      }
    }
    const imported=[]
    const rawSessions=Array.isArray(parsed.sessions)?parsed.sessions.slice(0,200):[]
    for(const item of rawSessions){
      if(!item||!validTitle(item.title))continue
      let targetId=validId(item.id)?item.id:`conv_imp_${randomUUID().slice(0,12)}`
      if(this.#sessions.has(targetId)){
        targetId=`${targetId.slice(0,72)}_imp_${randomUUID().slice(0,6)}`
      }
      const mappedProj=item.projectId?(projIdMap.get(item.projectId)||(this.#projects.has(item.projectId)?item.projectId:undefined)):undefined
      const summary=await this.upsert({
        session:{
          ...item,
          id:targetId,
          title:item.title,
          ...(mappedProj?{projectId:mappedProj}:{projectId:null}),
          externalSource:item.externalSource||'imported',
        },
      })
      imported.push({originalId:item.id||null,session:summary,events:Array.isArray(item.events)?item.events:[]})
    }
    return {count:imported.length,imported}
  }

  async setArchived({id,archived}={}){
    const existing=this.#sessions.get(id)
    if(!existing)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    const flag=Boolean(archived)
    const next={
      ...existing,
      archived:flag,
      ...(flag?{pinned:false}:{}),
      revision:existing.revision+1,
      updatedAt:this.#clock(),
    }
    this.#sessions.set(id,next)
    await this.#commit()
    return toSummaryItem(next)
  }

  async setUnread({id,unread}={}){
    const existing=this.#sessions.get(id)
    if(!existing)return {ok:true,unread:Boolean(unread)}
    const next={
      ...existing,
      statusMeta:{...existing.statusMeta,unread:Boolean(unread)},
    }
    this.#sessions.set(id,next)
    await this.#commit()
    return {ok:true,unread:next.statusMeta.unread,session:toSummaryItem(next)}
  }

  async moveToProject({id,projectId}={}){
    const existing=this.#sessions.get(id)
    if(!existing)throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    if(projectId!==undefined&&projectId!==null&&projectId!==''&&!this.#projects.has(projectId)){
      throw new SessionsStoreError('not_found',sessionsText('store.notFound'))
    }
    const next={...existing,revision:existing.revision+1,updatedAt:this.#clock()}
    if(projectId){
      next.projectId=projectId
    }else{
      delete next.projectId
    }
    this.#sessions.set(id,next)
    await this.#commit()
    return toSummaryItem(next)
  }

  async recordFork({sourceId,session}={}){
    if(!isObj(session)||!validId(session.id))throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    const source=sourceId?this.#sessions.get(sourceId):null
    const title=validTitle(session.title)
      ?session.title.trim()
      :utf8Prefix(sessionsText('store.forkSuffix',{title:source?.title||'Session'}),240)
    return this.upsert({
      session:{
        ...session,
        title,
        pinned:false,
        archived:false,
        ...(sourceId&&validId(sourceId)?{forkedFromId:sourceId}:{}),
      },
    })
  }

  async remove({id}={}){
    if(!validId(id))throw new SessionsStoreError('invalid_request',sessionsText('store.invalidRequest'))
    const existed=this.#sessions.delete(id)
    if(existed)await this.#commit()
    return {removed:existed}
  }

  formatMarkdown({session,events=[],draftText=''}={}){
    if(!isObj(session)||!session.title)return ''
    const lines=[
      `# ${session.title}`,
      '',
      `- ${sessionsText('export.sessionId')}: \`${session.id||''}\``,
      `- ${sessionsText('export.agentModel')}: \`${session.agentId||'agent.unassigned'}\` · \`${session.model||'Auto'}\` (${session.reasoning||'Balanced'})`,
      `- ${sessionsText('export.updatedAt')}: ${session.updatedAt||''}`,
      '',
      '---',
      '',
    ]
    for(const ev of Array.isArray(events)?events:[]){
      if(!ev||typeof ev!=='object')continue
      lines.push(`### [${String(ev.kind||'event').toUpperCase()}] ${ev.title||''}`)
      if(ev.text)lines.push('',String(ev.text))
      if(ev.detail)lines.push('',`> ${ev.detail}`)
      if(Array.isArray(ev.steps)&&ev.steps.length){
        lines.push('')
        for(const s of ev.steps){
          lines.push(`- [${s.status==='done'?'x':' '}] ${s.title||''}${s.detail?' — '+s.detail:''}`)
        }
      }
      lines.push('')
    }
    if(typeof draftText==='string'&&draftText.trim()){
      lines.push('---','',`### ${sessionsText('export.unsentDraft')}`,'',draftText)
    }
    return lines.join('\n')
  }
}
