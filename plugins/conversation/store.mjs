import {
  AGENT_UNAVAILABLE_COMMAND_REASON,
  DRAFT_PAGE_SIZE,
  MAX_EVENTS_PER_TASK,
  MAX_PAGE_LIMIT,
  MAX_QUERY_BYTES,
  UNKNOWN_AGENT_COMMAND_REASON,
  agentCommandBlockReason,
  conversationPendingEvents,
  draftSummary,
  initialConversationSnapshot,
  isPlainObject,
  matchesDraftQuery,
  mergeConversationEvents,
  utf8Bytes,
  utf8Prefix,
  validConversationCommand,
  validConversationId,
  validLocalName,
  validUuidV4,
  validateDraftPayload,
} from './contracts.mjs'
import {convText} from './ui-text.mjs'

export class ConversationStoreError extends Error {
  constructor(code,message,retryable=false){
    super(message)
    this.name='ConversationStoreError'
    this.code=code
    this.retryable=retryable
  }
}

const clone=value=>structuredClone(value)

function compareDraftOrder(a,b){
  if(a.updatedAt!==b.updatedAt)return a.updatedAt>b.updatedAt?-1:1
  if(a.id!==b.id)return a.id>b.id?-1:1
  return 0
}

export class ConversationStore {
  #drafts=new Map()
  #projects=new Map()
  #activeProjectId=null
  #creations=new Map()
  #timelines=new Map()
  #agentAdapters=new Map()
  #sortedCache=null
  #persistence
  #clock
  #idCounter=0
  #projectCounter=0
  #listeners=new Set()
  #preferences={revision:0,values:{}}

  static PREFERENCE_RULES=Object.freeze({
    'ui.sidebarOpen':v=>typeof v==='boolean',
    'ui.sidebarWidth':v=>[220,236,252,268,288,312].includes(v),
    'ui.sidebarGroupBy':v=>['project','time'].includes(v),
    'ui.inspectorOpen':v=>typeof v==='boolean',
    'ui.inspectorWidth':v=>[252,276,304,336,372].includes(v),
    'ui.inspectorTab':v=>typeof v==='string'&&/^[a-z0-9._-]{1,40}$/.test(v),
    'ui.timelineDensity':v=>['Focus','Standard','Detailed'].includes(v),
    'ui.contentWidth':v=>['compact','comfortable','wide'].includes(v),
    'ui.sendKey':v=>['Enter','Ctrl+Enter'].includes(v),
    'ui.steerQueue':v=>['steer','queue'].includes(v),
    'ui.collapsedProjects':v=>Array.isArray(v)&&v.length<=200&&v.every(x=>typeof x==='string'&&x.length<=100),
    'ui.lastDraftId':v=>typeof v==='string'&&v.length<=100,
  })

  getPreferences(){
    return clone(this.#preferences)
  }

  async updatePreferences(params={}){
    const changes=isPlainObject(params.values)?params.values:null
    if(!changes||Object.keys(changes).length===0||Object.keys(changes).length>20){
      throw new ConversationStoreError('invalid_request',convText('store.prefCountInvalid'))
    }
    for(const [key,value] of Object.entries(changes)){
      const rule=ConversationStore.PREFERENCE_RULES[key]
      if(!rule||!rule(value)){
        throw new ConversationStoreError('invalid_request',convText('store.prefFieldInvalid',{key}))
      }
    }
    this.#preferences={
      revision:this.#preferences.revision+1,
      values:{...this.#preferences.values,...clone(changes)},
    }
    await this.#commit()
    return clone(this.#preferences)
  }

  constructor({persistence=null,clock=()=>new Date().toISOString(),initialState=null,recoverInterruptedOnBoot=false}={}){
    this.#persistence=persistence
    this.#clock=clock
    if(initialState){
      this.#hydrate(initialState)
      if(recoverInterruptedOnBoot){
        this.#recoverInterruptedTimelines()
      }
    }
  }

  static async open({persistence,clock,recoverInterruptedOnBoot=false}={}){
    const initialState=persistence?await persistence.load():null
    const store=new ConversationStore({persistence,clock,initialState,recoverInterruptedOnBoot})
    if(recoverInterruptedOnBoot&&store.#bootRecovered){
      await store.#commit()
    }
    return store
  }

  #bootRecovered=false

  #recoverInterruptedTimelines(){
    const inFlightStates=new Set(['running','queued','cancelling','recovering'])
    const now=this.#clock()
    for(const [taskId,tl] of this.#timelines.entries()){
      if(!tl||!inFlightStates.has(tl.state))continue
      tl.cursor=(Number.isSafeInteger(tl.cursor)?tl.cursor:0)+1
      tl.state='unknown_outcome'
      tl.unread=true
      tl.events=mergeConversationEvents(tl.events||[],[{
        id:`boot_unknown_${tl.cursor}`,
        sequence:tl.cursor,
        kind:'error',
        status:'unknown_outcome',
        title:convText('store.coldCrashUnknownTitle'),
        text:convText('store.coldCrashUnknownText'),
        timestamp:now,
      }])
      this.#timelines.set(taskId,tl)
      this.#bootRecovered=true
    }
  }

  #hydrate(snapshot){
    if(!isPlainObject(snapshot))return
    this.#idCounter=Number.isSafeInteger(snapshot.idCounter)&&snapshot.idCounter>=0?snapshot.idCounter:0
    this.#projectCounter=Number.isSafeInteger(snapshot.projectCounter)&&snapshot.projectCounter>=0?snapshot.projectCounter:0
    this.#activeProjectId=typeof snapshot.activeProjectId==='string'?snapshot.activeProjectId:null
    if(Array.isArray(snapshot.projects)){
      for(const proj of snapshot.projects){
        if(proj&&validConversationId(proj.id)&&validLocalName(proj.name)&&typeof proj.path==='string'){
          this.#projects.set(proj.id,clone(proj))
        }
      }
    }
    if(Array.isArray(snapshot.drafts)){
      for(const item of snapshot.drafts){
        if(item&&validConversationId(item.id)&&!validateDraftPayload(item)){
          const clean=clone(item)
          delete clean.summary
          delete clean.statusMeta
          this.#drafts.set(clean.id,clean)
        }
      }
    }
    if(isPlainObject(snapshot.creations)){
      for(const [token,draftId] of Object.entries(snapshot.creations)){
        if(validUuidV4(token)&&typeof draftId==='string')this.#creations.set(token,draftId)
      }
    }
    if(isPlainObject(snapshot.timelines)){
      for(const [taskId,tl] of Object.entries(snapshot.timelines)){
        if(validConversationId(taskId)&&isPlainObject(tl))this.#timelines.set(taskId,clone(tl))
      }
    }
    if(isPlainObject(snapshot.preferences)&&isPlainObject(snapshot.preferences.values)){
      const values={}
      for(const [key,value] of Object.entries(snapshot.preferences.values)){
        const rule=ConversationStore.PREFERENCE_RULES[key]
        if(rule&&rule(value))values[key]=clone(value)
      }
      const rev=snapshot.preferences.revision
      this.#preferences={revision:Number.isSafeInteger(rev)&&rev>=0?rev:0,values}
    }
    this.#sortedCache=null
  }

  exportSnapshot(){
    return {
      schema:'s17.conversation.store/1',
      idCounter:this.#idCounter,
      projectCounter:this.#projectCounter,
      activeProjectId:this.#activeProjectId,
      projects:[...this.#projects.values()].map(clone),
      drafts:[...this.#drafts.values()].map(clone),
      creations:Object.fromEntries(this.#creations),
      timelines:Object.fromEntries([...this.#timelines.entries()].map(([k,v])=>[k,clone(v)])),
      preferences:clone(this.#preferences),
    }
  }

  async #commit(){
    this.#sortedCache=null
    if(this.#persistence){
      await this.#persistence.save(this.exportSnapshot())
    }
    for(const listener of [...this.#listeners]){
      try{listener()}catch{}
    }
  }

  subscribe(listener){
    this.#listeners.add(listener)
    return ()=>this.#listeners.delete(listener)
  }

  registerAgentAdapter(agentId,adapter){
    if(!validConversationId(agentId)||!adapter||typeof adapter.execute!=='function'){
      throw new ConversationStoreError('invalid_adapter',convText('store.invalidAdapter'))
    }
    this.#agentAdapters.set(agentId,{
      agentId,
      ...(adapter.packageId?{packageId:String(adapter.packageId)}:{}),
      title:String(adapter.title||agentId),
      ...(adapter.shortName?{shortName:String(adapter.shortName)}:{}),
      description:String(adapter.description||convText('store.adapterDefaultDesc')),
      ...(adapter.defaultModel?{defaultModel:String(adapter.defaultModel)}:{}),
      models:Array.isArray(adapter.models)?adapter.models:[],
      ...(isPlainObject(adapter.capabilities)?{capabilities:clone(adapter.capabilities)}:{}),
      ...(Array.isArray(adapter.slashCommands)?{slashCommands:clone(adapter.slashCommands)}:{}),
      execute:adapter.execute,
      ...(typeof adapter.resolveApproval==='function'?{resolveApproval:adapter.resolveApproval}:{}),
      ...(typeof adapter.cancel==='function'?{cancel:adapter.cancel}:{}),
    })
    for(const [taskId,tl] of this.#timelines){
      if(!tl.activeAgentId||tl.activeAgentId==='agent.unassigned'){
        tl.activeAgentId=agentId
      }
      if(tl.activeAgentId===agentId){
        tl.canExecute=true
        delete tl.unavailableReason
        this.#timelines.set(taskId,tl)
      }
    }
    return ()=>{
      this.#agentAdapters.delete(agentId)
      for(const [taskId,tl] of this.#timelines){
        if(tl.activeAgentId===agentId){
          tl.canExecute=false
          tl.unavailableReason=convText('reason.agentUnavailable')
          this.#timelines.set(taskId,tl)
        }
      }
    }
  }

  replaceAgentAdapters(entries=[]){
    this.#agentAdapters.clear()
    for(const entry of entries){
      if(entry&&validConversationId(entry.agentId)&&typeof entry.execute==='function'){
        this.registerAgentAdapter(entry.agentId,entry)
      }
    }
    for(const [taskId,tl] of this.#timelines){
      const ok=this.#agentAdapters.has(tl.activeAgentId)
      tl.canExecute=ok
      if(ok)delete tl.unavailableReason
      else tl.unavailableReason=convText('reason.agentUnavailable')
      this.#timelines.set(taskId,tl)
    }
  }

  listAgentProviders(){
    return [...this.#agentAdapters.values()].map(({agentId,packageId,title,shortName,description,defaultModel,models,capabilities,slashCommands})=>({
      agentId,
      ...(packageId?{packageId}:{}),
      title,
      ...(shortName?{shortName}:{}),
      description,
      ...(defaultModel?{defaultModel}:{}),
      models,
      ...(capabilities?{capabilities:clone(capabilities)}:{}),
      ...(slashCommands?{slashCommands:clone(slashCommands)}:{}),
    }))
  }

  statusMetaFor(id){
    return this.#statusMetaFor(id)
  }

  async syncExternalSessionMeta({id,title,pinned,archived,projectId}={}){
    if(!validConversationId(id))return null
    const existing=this.#drafts.get(id)
    if(!existing)return null
    const next={
      ...existing,
      ...(typeof title==='string'&&validLocalName(title)?{title:title.trim()}:{}),
      ...(typeof pinned==='boolean'?{pinned}:{}),
      ...(typeof archived==='boolean'?{archived}:{}),
      revision:existing.revision+1,
      updatedAt:this.#clock(),
    }
    if(projectId!==undefined){
      if(projectId&&typeof projectId==='string')next.projectId=projectId
      else delete next.projectId
    }
    this.#drafts.set(id,next)
    await this.#commit()
    return clone(next)
  }

  async forceRemoveById(id){
    if(!validConversationId(id))return {removed:false}
    const had=this.#drafts.delete(id)
    this.#timelines.delete(id)
    if(had)await this.#commit()
    return {removed:had}
  }

  async listProjects(){
    const projects=[...this.#projects.values()].filter(p=>!p.archived).map(clone)
    const active=this.#activeProjectId?this.#projects.get(this.#activeProjectId):null
    const workspace=active?{
      id:`ws_${active.id}`,
      projectId:active.id,
      name:active.name,
      path:active.path,
      revision:active.revision,
    }:null
    return {projects,workspace}
  }

  async addProject({name,path}={}){
    if(!validLocalName(name)){
      throw new ConversationStoreError('invalid_request',convText('store.projNameInvalid'))
    }
    const cleanPath=typeof path==='string'&&path.trim()?path.trim():`G:\\Workspaces\\${name.trim()}`
    this.#projectCounter+=1
    const id=`proj_${String(this.#projectCounter).padStart(3,'0')}`
    const record={id,name:name.trim(),path:cleanPath,revision:1,archived:false}
    this.#projects.set(id,record)
    this.#activeProjectId=id
    await this.#commit()
    return this.listProjects()
  }

  async updateProject({id,name,archived}={}){
    const existing=this.#projects.get(id)
    if(!existing)throw new ConversationStoreError('not_found',convText('store.projNotFound'))
    if(name!==undefined&&!validLocalName(name)){
      throw new ConversationStoreError('invalid_request',convText('store.projNameTooLong'))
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
    if(projectId===null||projectId===''){
      this.#activeProjectId=null
      await this.#commit()
      return this.listProjects()
    }
    const existing=this.#projects.get(projectId)
    if(!existing||existing.archived)throw new ConversationStoreError('not_found',convText('store.projUnavailable'))
    this.#activeProjectId=projectId
    await this.#commit()
    return this.listProjects()
  }

  #sortedDrafts(){
    if(!this.#sortedCache){
      this.#sortedCache=[...this.#drafts.values()].sort(compareDraftOrder)
    }
    return this.#sortedCache
  }

  #nextCanonicalId(){
    this.#idCounter+=1
    const stamp=Date.now().toString(36)
    return `conv_${stamp}_${String(this.#idCounter).padStart(5,'0')}`
  }

  #statusMetaFor(id){
    const tl=this.#timelines.get(id)
    if(!tl)return {state:'idle',pendingKind:null,unread:false,eventCount:0}
    const pending=conversationPendingEvents(tl)
    const hasApproval=pending.some(e=>e.kind==='approval')
    const hasUnknown=tl.state==='unknown_outcome'||pending.some(e=>e.status==='unknown_outcome')
    const hasError=tl.state==='failed'||pending.some(e=>e.kind==='error')
    return {
      state:tl.state||'idle',
      pendingKind:hasUnknown?'unknown':hasApproval?'approval':hasError?'error':null,
      unread:Boolean(tl.unread),
      eventCount:tl.events?.length||0,
    }
  }

  async list(params={}){
    if(!isPlainObject(params))throw new ConversationStoreError('invalid_request',convText('store.queryNotObject'))
    const allowed=new Set(['cursor','limit','query','archived','projectId','pinned','agentId'])
    if(Object.keys(params).some(k=>!allowed.has(k))){
      throw new ConversationStoreError('invalid_request',convText('store.queryFieldForbidden'))
    }
    const limit=params.limit===undefined?DRAFT_PAGE_SIZE:params.limit
    if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_PAGE_LIMIT){
      throw new ConversationStoreError('invalid_request',convText('store.pageLimitInvalid'))
    }
    const queryText=params.query===undefined?'':String(params.query).trim()
    if(utf8Bytes(queryText)>MAX_QUERY_BYTES){
      throw new ConversationStoreError('invalid_request',convText('store.queryTooLong'))
    }
    const cursor=params.cursor===undefined||params.cursor===''?undefined:params.cursor
    if(cursor!==undefined&&!validConversationId(cursor)){
      throw new ConversationStoreError('invalid_request',convText('store.cursorInvalid'))
    }

    const sorted=this.#sortedDrafts()
    let startIndex=0
    if(cursor!==undefined){
      const cursorRecord=this.#drafts.get(cursor)
      if(cursorRecord){
        const idx=sorted.findIndex(d=>d.id===cursor)
        startIndex=idx>=0?idx+1:sorted.length
      }else{
        startIndex=sorted.findIndex(d=>d.id<cursor)
        if(startIndex<0)startIndex=sorted.length
      }
    }

    const filter={...params,query:queryText||undefined}
    const matched=[]
    let hasMore=false
    for(let i=startIndex;i<sorted.length;i++){
      const draft=sorted[i]
      if(!matchesDraftQuery(draft,filter))continue
      if(matched.length<limit){
        matched.push(draftSummary(clone(draft),this.#statusMetaFor(draft.id)))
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

  async get(params={}){
    if(!isPlainObject(params)||!validConversationId(params.id)){
      throw new ConversationStoreError('invalid_request',convText('store.idInvalid'))
    }
    const found=this.#drafts.get(params.id)
    if(!found)throw new ConversationStoreError('not_found',convText('store.draftNotFound'))
    return clone(found)
  }

  async resolve(params={}){
    if(!isPlainObject(params)||!validUuidV4(params.creationToken)){
      throw new ConversationStoreError('invalid_request',convText('store.tokenInvalid'))
    }
    if(!this.#creations.has(params.creationToken)){
      return {status:'absent'}
    }
    const draftId=this.#creations.get(params.creationToken)
    const draft=this.#drafts.get(draftId)
    if(!draft){
      throw new ConversationStoreError('draft_removed',convText('store.draftRemovedAfterCommit'))
    }
    return {status:'committed',draft:clone(draft)}
  }

  async save(params={}){
    if(!isPlainObject(params))throw new ConversationStoreError('invalid_request',convText('store.saveReqInvalid'))
    const {draft,expectedRevision,creationToken}=params
    const payloadErr=validateDraftPayload(draft)
    if(payloadErr)throw new ConversationStoreError('invalid_request',payloadErr)
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0){
      throw new ConversationStoreError('invalid_request',convText('store.expectedRevInvalid'))
    }

    const now=this.#clock()
    if(draft.id===''){
      if(!validUuidV4(creationToken)){
        throw new ConversationStoreError('invalid_request',convText('store.createTokenRequired'))
      }
      if(expectedRevision!==0){
        throw new ConversationStoreError('invalid_request',convText('store.createRevZero'))
      }
      if(this.#creations.has(creationToken)){
        throw new ConversationStoreError('creation_conflict',convText('store.creationConflict'))
      }
      const id=this.#nextCanonicalId()
      const firstRegisteredAgent=this.#agentAdapters.size>0?[...this.#agentAdapters.keys()][0]:''
      const resolvedAgentId=draft.agentId||firstRegisteredAgent
      const record={
        id,
        revision:1,
        title:draft.title.trim(),
        text:draft.text,
        ...(draft.projectId?{projectId:draft.projectId}:{}),
        agentId:resolvedAgentId,
        model:draft.model,
        reasoning:draft.reasoning,
        pinned:draft.pinned,
        archived:draft.archived,
        surface:draft.surface,
        updatedAt:now,
        attachments:clone(draft.attachments),
        viewState:clone(draft.viewState),
      }
      this.#drafts.set(id,record)
      this.#creations.set(creationToken,id)
      const hasAdapter=Boolean(resolvedAgentId&&this.#agentAdapters.has(resolvedAgentId))
      const snap=initialConversationSnapshot(id,hasAdapter,resolvedAgentId)
      this.#timelines.set(id,snap)
      await this.#commit()
      return clone(record)
    }

    const existing=this.#drafts.get(draft.id)
    if(!existing){
      throw new ConversationStoreError('not_found',convText('store.targetDraftMissing'))
    }
    if(existing.revision!==expectedRevision){
      throw new ConversationStoreError('revision_conflict',convText('store.revisionConflict'))
    }

    const contentOrMetaChanged=
      draft.title.trim()!==existing.title||
      draft.text!==existing.text||
      (draft.projectId||'')!==(existing.projectId||'')||
      draft.pinned!==existing.pinned||
      draft.archived!==existing.archived||
      JSON.stringify(draft.attachments)!==JSON.stringify(existing.attachments)

    const nextRecord={
      id:existing.id,
      revision:existing.revision+1,
      title:draft.title.trim(),
      text:draft.text,
      ...(draft.projectId?{projectId:draft.projectId}:{}),
      agentId:draft.agentId||existing.agentId,
      model:draft.model,
      reasoning:draft.reasoning,
      pinned:draft.pinned,
      archived:draft.archived,
      surface:draft.surface,
      updatedAt:contentOrMetaChanged?now:existing.updatedAt,
      attachments:clone(draft.attachments),
      viewState:clone(draft.viewState),
    }
    this.#drafts.set(existing.id,nextRecord)
    const tl=this.#timelines.get(existing.id)
    if(tl&&tl.activeAgentId!==nextRecord.agentId){
      tl.activeAgentId=nextRecord.agentId
      tl.canExecute=this.#agentAdapters.has(nextRecord.agentId)
      if(tl.canExecute)delete tl.unavailableReason
      else tl.unavailableReason=convText('reason.agentUnavailable')
    }
    await this.#commit()
    return clone(nextRecord)
  }

  /** Branches a conversation at its verified timeline state or a specific turn sequence (ported from DeepSeek Harness `session/fork`). */
  async fork({id,upToSequence}={}){
    const source=this.#drafts.get(id)
    if(!source)throw new ConversationStoreError('not_found',convText('store.sourceDraftMissing'))
    const sourceTl=this.#timelines.get(id)
    const now=this.#clock()
    const newId=this.#nextCanonicalId()
    const baseTitle=utf8Prefix(convText('store.forkSuffix',{title:source.title}),240)
    const forkedDraft={
      ...clone(source),
      id:newId,
      revision:1,
      title:baseTitle,
      pinned:false,
      archived:false,
      updatedAt:now,
    }
    const hasCut=Number.isSafeInteger(upToSequence)&&upToSequence>=0
    const filteredEvents=sourceTl
      ?(sourceTl.events||[]).filter(ev=>ev.status!=='unknown_outcome'&&(!hasCut||ev.sequence<=upToSequence))
      :[]
    const maxSeq=filteredEvents.reduce((acc,ev)=>Math.max(acc,Number(ev.sequence)||0),0)
    const forkedTl=sourceTl?{
      ...clone(sourceTl),
      taskId:newId,
      cursor:hasCut?maxSeq:(sourceTl.cursor||maxSeq),
      state:(hasCut||sourceTl.state==='unknown_outcome'||sourceTl.state==='running')?'idle':sourceTl.state,
      unread:false,
      events:filteredEvents,
    }:initialConversationSnapshot(newId,this.#agentAdapters.has(forkedDraft.agentId))
    forkedTl.cursor+=1
    forkedTl.events=mergeConversationEvents(forkedTl.events,[{
      id:`fork_${forkedTl.cursor}`,
      sequence:forkedTl.cursor,
      kind:'checkpoint',
      subkind:'fork',
      title:convText('store.forkCheckpointTitle',{title:source.title}),
      timestamp:now,
    }])
    this.#drafts.set(newId,forkedDraft)
    this.#timelines.set(newId,forkedTl)
    await this.#commit()
    return {draft:clone(forkedDraft),snapshot:clone(forkedTl)}
  }

  /** Truncates timeline events at/after `beforeSequence` so user can edit-and-resend in place. */
  async rewindToSequence({taskId,beforeSequence}={}){
    if(!validConversationId(taskId)||!Number.isSafeInteger(beforeSequence)||beforeSequence<0){
      throw new ConversationStoreError('invalid_request',convText('store.taskIdInvalid'))
    }
    const draft=this.#drafts.get(taskId)
    if(!draft)throw new ConversationStoreError('not_found',convText('store.targetMissing'))
    const tl=this.#timelines.get(taskId)
    if(!tl)return {snapshot:initialConversationSnapshot(taskId,this.#agentAdapters.has(draft.agentId))}
    if(['running','cancelling','unknown_outcome'].includes(tl.state)||tl.events?.some(e=>e.status==='unknown_outcome')){
      throw new ConversationStoreError('rewind_blocked',convText('store.rewindConflict'))
    }
    tl.events=(tl.events||[]).filter(ev=>ev.sequence<beforeSequence)
    tl.cursor+=1
    tl.state='idle'
    this.#timelines.set(taskId,tl)
    await this.#commit()
    return {snapshot:clone(tl)}
  }

  /** Marks an interactive `AskUserQuestion` event as settled with structured answers. */
  async answerQuestion({taskId,eventId,answers}={}){
    if(!validConversationId(taskId)||typeof eventId!=='string'||!isPlainObject(answers)){
      throw new ConversationStoreError('invalid_request',convText('store.commandInvalid'))
    }
    const tl=this.#timelines.get(taskId)
    if(!tl)throw new ConversationStoreError('not_found',convText('store.targetMissing'))
    const idx=(tl.events||[]).findIndex(ev=>ev.id===eventId)
    if(idx>=0){
      tl.cursor+=1
      tl.events[idx]={
        ...tl.events[idx],
        answered:true,
        answers:clone(answers),
        status:'succeeded',
      }
      if(tl.state==='waiting_approval')tl.state='idle'
      this.#timelines.set(taskId,tl)
      await this.#commit()
    }
    return {snapshot:clone(tl)}
  }

  /** Imports an external (Claude Code / Codex) or bundle session with its full normalized timeline. */
  async importSession({session,events=[]}={}){
    if(!isPlainObject(session)||!validConversationId(session.id)){
      throw new ConversationStoreError('invalid_request',convText('store.importInvalid'))
    }
    const now=this.#clock()
    const title=validLocalName(session.title)?session.title.trim():convText('draft.defaultTitle')
    const existing=this.#drafts.get(session.id)
    const record={
      id:session.id,
      revision:existing?existing.revision+1:1,
      title,
      text:typeof session.text==='string'?utf8Prefix(session.text,200_000):'',
      ...(typeof session.projectId==='string'&&session.projectId?{projectId:session.projectId}:{}),
      agentId:typeof session.agentId==='string'&&session.agentId?session.agentId:'agent.shiqi',
      model:typeof session.model==='string'&&session.model?utf8Prefix(session.model,120):'Auto',
      reasoning:['Balanced','Faster','Smarter'].includes(session.reasoning)?session.reasoning:'Balanced',
      pinned:Boolean(session.pinned),
      archived:Boolean(session.archived),
      surface:['agent','ide','create'].includes(session.surface)?session.surface:'agent',
      updatedAt:typeof session.updatedAt==='string'&&session.updatedAt?session.updatedAt:now,
      attachments:[],
      viewState:{
        permissionMode:'supervised',
        routingStrategy:'Auto',
        ...(isPlainObject(session.viewState)?clone(session.viewState):{}),
      },
    }
    this.#drafts.set(record.id,record)

    const tl=initialConversationSnapshot(record.id,this.#agentAdapters.has(record.agentId))
    tl.activeAgentId=record.agentId
    const normEvents=[]
    let seq=0
    for(const raw of (Array.isArray(events)?events:[]).slice(-MAX_EVENTS_PER_TASK)){
      if(!isPlainObject(raw))continue
      seq=Math.max(seq+1,Number.isSafeInteger(raw.sequence)?raw.sequence:seq+1)
      normEvents.push({
        ...clone(raw),
        id:typeof raw.id==='string'&&raw.id?raw.id:`imp_${seq}`,
        sequence:seq,
        kind:typeof raw.kind==='string'?raw.kind:'assistant',
        timestamp:typeof raw.timestamp==='string'&&raw.timestamp?raw.timestamp:record.updatedAt,
      })
    }
    tl.cursor=seq
    tl.events=mergeConversationEvents([],normEvents)
    tl.state=normEvents.length>0?'succeeded':'idle'
    this.#timelines.set(record.id,tl)
    await this.#commit()
    return {draft:clone(record),snapshot:clone(tl)}
  }

  /** Full-text multi-token search across stored timeline bodies and unsent drafts. */
  async searchContent({query='',limit=40}={}){
    const rawQ=String(query||'').trim().toLowerCase()
    if(!rawQ)return {hits:[]}
    const tokens=rawQ.split(/\s+/).filter(Boolean).slice(0,8)
    const maxHits=Math.max(1,Math.min(100,Number(limit)||40))
    const hits=[]

    for(const draft of this.#sortedDrafts()){
      if(draft.archived)continue
      const tl=this.#timelines.get(draft.id)
      const chunks=[]
      if(draft.text)chunks.push(draft.text)
      for(const ev of tl?.events||[]){
        if(ev.text)chunks.push(String(ev.text))
        if(ev.title)chunks.push(String(ev.title))
        if(ev.input)chunks.push(String(ev.input))
        if(ev.output)chunks.push(String(ev.output))
      }
      if(!chunks.length)continue
      const joined=chunks.join('\n')
      const lower=joined.toLowerCase()
      if(!tokens.every(t=>lower.includes(t)))continue

      let matchCount=0
      let firstIdx=-1
      for(const tok of tokens){
        const pos=lower.indexOf(tok)
        if(pos>=0&&(firstIdx<0||pos<firstIdx))firstIdx=pos
        let scan=0
        while(scan<lower.length&&matchCount<99){
          const hitPos=lower.indexOf(tok,scan)
          if(hitPos<0)break
          matchCount+=1
          scan=hitPos+tok.length
        }
      }
      const cleanOneLine=joined.replace(/\s+/g,' ')
      const cleanLower=cleanOneLine.toLowerCase()
      const anchor=Math.max(0,cleanLower.indexOf(tokens[0]))
      const start=Math.max(0,anchor-32)
      const snippet=(start>0?'…':'')+cleanOneLine.slice(start,start+136)+(start+136<cleanOneLine.length?'…':'')
      hits.push({
        sessionId:draft.id,
        matchCount:Math.max(1,matchCount),
        snippet,
      })
      if(hits.length>=maxHits)break
    }
    return {hits}
  }

  async markRead({taskId,unread=false}={}){
    const tl=this.#timelines.get(taskId)
    if(!tl)return {ok:true}
    tl.unread=Boolean(unread)
    this.#timelines.set(taskId,tl)
    await this.#commit()
    return {unread:tl.unread}
  }

  async remove(params={}){
    if(!isPlainObject(params)||!validConversationId(params.id)||!Number.isSafeInteger(params.expectedRevision)){
      throw new ConversationStoreError('invalid_request',convText('store.removeReqInvalid'))
    }
    const existing=this.#drafts.get(params.id)
    if(!existing||existing.revision!==params.expectedRevision){
      throw new ConversationStoreError('revision_conflict',convText('store.removeRevConflict'))
    }
    this.#drafts.delete(params.id)
    this.#timelines.delete(params.id)
    await this.#commit()
    return {}
  }

  async getSnapshot(params={}){
    const taskId=params.taskId
    if(!validConversationId(taskId)){
      throw new ConversationStoreError('invalid_request',convText('store.taskIdInvalid'))
    }
    let tl=this.#timelines.get(taskId)
    if(!tl){
      const draft=this.#drafts.get(taskId)
      const agentId=draft?.agentId||'agent.unassigned'
      tl=initialConversationSnapshot(taskId,this.#agentAdapters.has(agentId))
      tl.activeAgentId=agentId
      if(draft)this.#timelines.set(taskId,tl)
    }
    return clone(tl)
  }

  async appendEvents(taskId,events,{nextState,markUnread=false}={}){
    const draft=this.#drafts.get(taskId)
    if(!draft)throw new ConversationStoreError('not_found',convText('store.targetMissing'))
    let tl=this.#timelines.get(taskId)
    if(!tl){
      tl=initialConversationSnapshot(taskId,this.#agentAdapters.has(draft.agentId))
      tl.activeAgentId=draft.agentId
    }
    const normalized=[]
    for(const raw of events){
      tl.cursor+=1
      normalized.push({
        ...clone(raw),
        id:raw.id||`ev_${tl.cursor}`,
        sequence:Number.isSafeInteger(raw.sequence)?raw.sequence:tl.cursor,
        timestamp:raw.timestamp||this.#clock(),
      })
    }
    tl.events=mergeConversationEvents(tl.events,normalized)
    if(tl.events.length>MAX_EVENTS_PER_TASK){
      tl.events=tl.events.slice(tl.events.length-MAX_EVENTS_PER_TASK)
    }
    if(nextState)tl.state=nextState
    if(markUnread)tl.unread=true
    this.#timelines.set(taskId,tl)
    await this.#commit()
    return clone(tl)
  }

  async submitCommand(command){
    if(!validConversationCommand(command)){
      throw new ConversationStoreError('invalid_command',convText('store.commandInvalid'))
    }
    const draft=this.#drafts.get(command.taskId)
    if(!draft)throw new ConversationStoreError('not_found',convText('store.targetMissing'))
    let tl=this.#timelines.get(command.taskId)
    if(!tl){
      tl=initialConversationSnapshot(command.taskId,this.#agentAdapters.has(draft.agentId))
      tl.activeAgentId=draft.agentId
    }

    if(
      tl.state==='unknown_outcome'||
      tl.events.some(ev=>ev.status==='unknown_outcome')
    ){
      throw new ConversationStoreError('unknown_outcome_blocked',convText('reason.unknownOutcome'))
    }
    if(command.expectedCursor!==tl.cursor){
      throw new ConversationStoreError('cursor_conflict',convText('store.cursorConflict'))
    }

    const now=this.#clock()
    if(command.action==='send'||command.action==='steer'||command.action==='queue'){
      const trimmed=command.text.trim()
      const sentAttachments=Array.isArray(command.attachments)&&command.attachments.length>0
        ?clone(command.attachments)
        :undefined
      tl.cursor+=1
      tl.unread=false
      const userEvent={
        id:`turn_${tl.cursor}`,
        sequence:tl.cursor,
        kind:'user',
        title:command.action==='steer'?convText('store.turnSteerTitle'):command.action==='queue'?convText('store.turnQueueTitle'):convText('store.turnUserTitle'),
        text:trimmed,
        ...(sentAttachments?{attachments:sentAttachments}:{}),
        timestamp:now,
      }
      tl.events=mergeConversationEvents(tl.events,[userEvent])

      if((draft.title===convText('draft.legacyDefaultTitle')||draft.title===convText('draft.defaultTitle'))&&trimmed){
        const oneLine=trimmed.replace(/\s+/g,' ')
        const autoTitle=utf8Prefix(oneLine,48)+(utf8Bytes(oneLine)>48?'…':'')
        draft.title=autoTitle
      }
      if(command.agentId&&this.#agentAdapters.has(command.agentId)){
        draft.agentId=command.agentId
        tl.activeAgentId=command.agentId
      }else if((!tl.activeAgentId||tl.activeAgentId==='agent.unassigned')&&this.#agentAdapters.size>0){
        const fallbackAgent=[...this.#agentAdapters.keys()][0]
        draft.agentId=fallbackAgent
        tl.activeAgentId=fallbackAgent
      }
      if(command.model&&command.model!=='Auto')draft.model=command.model
      if(command.reasoning)draft.reasoning=command.reasoning
      draft.text=''
      draft.attachments=[]
      draft.revision+=1
      draft.updatedAt=now
      this.#drafts.set(draft.id,draft)

      const adapter=this.#agentAdapters.get(tl.activeAgentId)
      if(adapter){
        tl.state=command.action==='queue'?'queued':'running'
        this.#timelines.set(command.taskId,tl)
        await this.#commit()
        const reply=await adapter.execute({taskId:command.taskId,command,snapshot:clone(tl),draft:clone(draft)})
        if(reply&&Array.isArray(reply.events)){
          return {
            accepted:true,
            snapshot:await this.appendEvents(command.taskId,reply.events,{nextState:reply.state||'idle'}),
          }
        }
        return {accepted:true,snapshot:clone(tl)}
      }

      this.#timelines.set(command.taskId,tl)
      await this.#commit()
      return {
        accepted:true,
        code:'recorded_locally',
        message:convText('reason.agentUnavailable'),
        snapshot:clone(tl),
      }
    }

    if(command.action==='cancel'){
      const cancelAdapter=this.#agentAdapters.get(tl.activeAgentId)
      if(cancelAdapter?.cancel){
        try{await cancelAdapter.cancel({taskId:command.taskId,command,snapshot:clone(tl),draft:clone(draft)})}catch{}
      }
      tl.cursor+=1
      tl.state='cancelled'
      tl.events=mergeConversationEvents(tl.events,[{
        id:`cancel_${tl.cursor}`,
        sequence:tl.cursor,
        kind:'checkpoint',
        status:'cancelled',
        title:convText('store.cancelledCheckpoint'),
        timestamp:now,
      }])
      this.#timelines.set(command.taskId,tl)
      await this.#commit()
      return {accepted:true,snapshot:clone(tl)}
    }

    if(command.action==='retry'||command.action==='resume'){
      tl.cursor+=1
      const lastUser=[...tl.events].reverse().find(ev=>ev.kind==='user'&&String(ev.text||'').trim())
      const adapter=this.#agentAdapters.get(tl.activeAgentId)
      // Regenerate: re-run the latest user request through the active adapter. Unknown outcomes
      // were rejected above, so this never replays an unverified external effect.
      if(command.action==='retry'&&adapter&&lastUser){
        tl.state='running'
        tl.events=mergeConversationEvents(tl.events,[{
          id:`retry_${tl.cursor}`,
          sequence:tl.cursor,
          kind:'checkpoint',
          status:'retry',
          title:convText('store.retryRegenerateTitle'),
          timestamp:now,
        }])
        this.#timelines.set(command.taskId,tl)
        await this.#commit()
        const reply=await adapter.execute({
          taskId:command.taskId,
          command:{...command,action:'send',text:lastUser.text},
          snapshot:clone(tl),
          draft:clone(draft),
        })
        if(reply&&Array.isArray(reply.events)){
          return {accepted:true,snapshot:await this.appendEvents(command.taskId,reply.events,{nextState:reply.state||'idle'})}
        }
        tl.state='idle'
        this.#timelines.set(command.taskId,tl)
        await this.#commit()
        return {accepted:true,snapshot:clone(tl)}
      }
      tl.state='idle'
      tl.events=mergeConversationEvents(tl.events,[{
        id:`resume_${tl.cursor}`,
        sequence:tl.cursor,
        kind:'checkpoint',
        status:'idle',
        title:command.action==='retry'?convText('store.retryRequestedTitle'):convText('store.resumeIdleTitle'),
        timestamp:now,
      }])
      this.#timelines.set(command.taskId,tl)
      await this.#commit()
      return {accepted:true,snapshot:clone(tl)}
    }

    if(command.action==='resolve'){
      const idx=tl.events.findIndex(ev=>ev.kind==='approval'&&ev.request?.id===command.requestId)
      if(idx<0)throw new ConversationStoreError('not_found',convText('store.approvalNotFound'))
      const target=tl.events[idx]
      if(target.request.stale||target.request.revision!==command.expectedRevision){
        throw new ConversationStoreError('revision_conflict',convText('store.approvalExpired'))
      }
      tl.cursor+=1
      const updatedApproval={
        ...target,
        request:{...target.request,stale:true,decision:command.decision,revision:target.request.revision+1},
        detail:convText('store.approvalChosenDetail',{decision:command.decision}),
      }
      const decisionEvent={
        id:`approval_res_${tl.cursor}`,
        sequence:tl.cursor,
        kind:'result',
        status:'succeeded',
        title:convText('store.approvalResolvedTitle',{decision:command.decision}),
        detail:`${target.request.target} · ${target.request.scope}`,
        text:convText('store.approvalResolvedText',{decision:command.decision,target:target.request.target}),
        timestamp:now,
      }
      tl.events[idx]=updatedApproval
      tl.events=mergeConversationEvents(tl.events,[decisionEvent])
      if(tl.state==='waiting_approval')tl.state='idle'
      this.#timelines.set(command.taskId,tl)
      await this.#commit()
      const approvalAdapter=this.#agentAdapters.get(tl.activeAgentId)
      if(approvalAdapter?.resolveApproval){
        const followUp=await approvalAdapter.resolveApproval({
          taskId:command.taskId,
          command,
          request:clone(updatedApproval.request),
          snapshot:clone(tl),
          draft:clone(draft),
        })
        if(followUp&&Array.isArray(followUp.events)){
          return {
            accepted:true,
            snapshot:await this.appendEvents(command.taskId,followUp.events,{nextState:followUp.state||'idle'}),
          }
        }
      }
      return {accepted:true,snapshot:clone(tl)}
    }

    return {accepted:true,snapshot:clone(tl)}
  }

  async handoffAgent(params={}){
    const {taskId,toAgentId,expectedCursor,note=''}=params
    if(!validConversationId(taskId)||!validConversationId(toAgentId)||!Number.isSafeInteger(expectedCursor)){
      throw new ConversationStoreError('invalid_request',convText('store.handoffInvalid'))
    }
    const draft=this.#drafts.get(taskId)
    if(!draft)throw new ConversationStoreError('not_found',convText('store.targetMissing'))
    let tl=this.#timelines.get(taskId)
    if(!tl){
      tl=initialConversationSnapshot(taskId,this.#agentAdapters.has(draft.agentId))
      tl.activeAgentId=draft.agentId
    }
    const blocked=agentCommandBlockReason({...tl,canExecute:true})
    if(blocked){
      throw new ConversationStoreError('unknown_outcome_blocked',convText('reason.unknownOutcome'))
    }
    if(['running','cancelling'].includes(tl.state)){
      throw new ConversationStoreError('run_active',convText('store.handoffRunActive'))
    }
    if(tl.cursor!==expectedCursor){
      throw new ConversationStoreError('cursor_conflict',convText('store.handoffCursorConflict'))
    }

    const fromAgentId=tl.activeAgentId||draft.agentId||'agent.unassigned'
    const now=this.#clock()
    tl.cursor+=1
    const handoffEvent={
      id:`handoff_${tl.cursor}`,
      sequence:tl.cursor,
      kind:'handoff',
      status:'succeeded',
      title:convText('store.handoffEventTitle',{from:fromAgentId,to:toAgentId}),
      text:note?String(note).slice(0,500):convText('store.handoffDefaultNote',{cursor:expectedCursor}),
      timestamp:now,
    }
    tl.activeAgentId=toAgentId
    tl.canExecute=this.#agentAdapters.has(toAgentId)
    if(tl.canExecute)delete tl.unavailableReason
    else tl.unavailableReason=convText('reason.agentUnavailable')
    tl.events=mergeConversationEvents(tl.events,[handoffEvent])

    draft.agentId=toAgentId
    draft.revision+=1
    draft.updatedAt=now
    this.#drafts.set(taskId,draft)
    this.#timelines.set(taskId,tl)
    await this.#commit()
    return {draft:clone(draft),snapshot:clone(tl)}
  }

  async handleRequest(request){
    if(!isPlainObject(request)||typeof request.id!=='string'||typeof request.method!=='string'){
      return {id:String(request?.id||''),ok:false,error:{code:'invalid_request',message:convText('store.invalidEnvelope'),retryable:false}}
    }
    const params=isPlainObject(request.params)?request.params:{}
    try{
      let result
      switch(request.method){
        case 'drafts.list':result=await this.list(params);break
        case 'drafts.get':result=await this.get(params);break
        case 'drafts.resolve':result=await this.resolve(params);break
        case 'drafts.save':result=await this.save(params);break
        case 'drafts.remove':result=await this.remove(params);break
        case 'drafts.fork':result=await this.fork(params);break
        case 'projects.list':result=await this.listProjects();break
        case 'projects.add':result=await this.addProject(params);break
        case 'projects.update':result=await this.updateProject(params);break
        case 'workspaces.open':result=await this.openWorkspace(params);break
        case 'conversation.snapshot':result=await this.getSnapshot(params);break
        case 'conversation.command':result=await this.submitCommand(params);break
        case 'conversation.handoff':result=await this.handoffAgent(params);break
        case 'conversation.markRead':result=await this.markRead(params);break
        case 'conversation.rewind':result=await this.rewindToSequence(params);break
        case 'conversation.answerQuestion':result=await this.answerQuestion(params);break
        case 'conversation.importSession':result=await this.importSession(params);break
        case 'conversation.searchContent':result=await this.searchContent(params);break
        case 'preferences.get':result=this.getPreferences();break
        case 'preferences.update':result=await this.updatePreferences(params);break
        default:
          throw new ConversationStoreError('unsupported_operation',convText('store.unsupportedMethod',{method:request.method}))
      }
      return {id:request.id,ok:true,result}
    }catch(error){
      if(error instanceof ConversationStoreError){
        return {id:request.id,ok:false,error:{code:error.code,message:error.message,retryable:error.retryable}}
      }
      return {id:request.id,ok:false,error:{code:'internal_error',message:String(error?.message||error),retryable:false}}
    }
  }
}
