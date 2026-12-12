import {
  DRAFT_PAGE_SIZE,
  MAX_PENDING_DRAFTS,
  MAX_QUERY_BYTES,
  catalogDefaults,
  emptyDraft,
  initialConversationSnapshot,
  unchangedDraftPatch,
  utf8Bytes,
  validConversationId,
} from './contracts.mjs'
import {convText} from './ui-text.mjs'

const MAX_CATALOG_HISTORY=200

function makeCatalogPage(kind){
  return {
    kind,
    items:[],
    query:{...catalogDefaults[kind]},
    cursor:undefined,
    nextCursor:undefined,
    history:[],
    loading:false,
    error:'',
  }
}

export function createConversationController({
  transport,
  signal,
  onDispose,
  pageSize=DRAFT_PAGE_SIZE,
  autoSaveMs=260,
  startOnNewTask=false,
}){
  if(typeof transport!=='function')throw Error('conversation controller requires a transport function')

  let disposed=false
  let generation=0
  let selectSeq=0
  let reqSeq=0
  let saveTimer=null
  let savingPromise=null

  const listeners=new Set()
  const records=new Map()
  const timelines=new Map()
  const idAliases=new Map()
  const dirty=new Set()
  const catalogDirtyIds=new Set()
  const frozen=new Map()

  let projects=[]
  let workspace=null
  let preferences={revision:0,values:{}}

  const catalogs={
    pinned:makeCatalogPage('pinned'),
    navigation:makeCatalogPage('navigation'),
    archive:makeCatalogPage('archive'),
    search:makeCatalogPage('search'),
  }
  const catalogEpochs={
    pinned:0,
    navigation:0,
    archive:0,
    search:0,
  }

  let selectedId=''
  let saveStatus='saved'
  let lastError=''
  let loaded=false

  const isLive=()=>!disposed&&!(signal?.aborted)
  const resolveId=id=>idAliases.get(id)||id

  function emit(){
    if(!isLive())return
    for(const fn of [...listeners]){
      try{fn(getState())}catch{}
    }
  }

  async function rpc(method,params={}){
    if(!isLive())throw Error('conversation session released')
    const id=`conv_rpc_${++reqSeq}`
    const response=await transport({id,method,params})
    if(!isLive())throw Error('conversation session released')
    if(!response||response.ok!==true){
      const err=new Error(response?.error?.message||convText('ctrl.rpcFailed'))
      err.code=response?.error?.code||'rpc_failed'
      err.retryable=Boolean(response?.error?.retryable)
      throw err
    }
    return response.result
  }

  function getState(){
    const activeId=resolveId(selectedId)
    const activeDraft=records.get(activeId)||null
    const activeTimeline=activeId
      ?(timelines.get(activeId)||initialConversationSnapshot(activeId,false))
      :null
    return {
      loaded,
      selectedId:activeId,
      activeDraft,
      activeTimeline,
      projects:[...projects],
      workspace:workspace?{...workspace}:null,
      preferences:{revision:preferences.revision,values:{...preferences.values}},
      saveStatus,
      error:lastError,
      lastError,
      catalogs:{
        pinned:{...catalogs.pinned},
        navigation:{...catalogs.navigation},
        archive:{...catalogs.archive},
        search:{...catalogs.search},
      },
      conflict:activeId?(frozen.get(activeId)||null):null,
      activeRun:activeId&&inflight.has(activeId)
        ?{startedAt:inflight.get(activeId).startedAt,stopping:inflight.get(activeId).stopping,action:inflight.get(activeId).action}
        :null,
      activeQueue:activeId?queueOf(activeId).map(q=>({...q})):[],
      frozenIds:[...frozen.keys()],
      retainedDrafts:[...new Set([...dirty,...frozen.keys()])]
        .map(k=>records.get(resolveId(k)))
        .filter(Boolean),
      frozenCount:frozen.size,
      dirtyCount:dirty.size,
    }
  }

  async function refreshProjects(){
    if(!isLive())return
    try{
      const res=await rpc('projects.list',{})
      if(!isLive())return
      projects=res.projects||[]
      workspace=res.workspace||null
      emit()
    }catch{}
  }

  async function addProject({name,path}){
    if(!isLive())return null
    const res=await rpc('projects.add',{name,path})
    projects=res.projects||[]
    workspace=res.workspace||null
    emit()
    return workspace
  }

  async function updateProject({id,name,archived}){
    if(!isLive())return null
    const updated=await rpc('projects.update',{id,name,archived})
    await refreshProjects()
    return updated
  }

  async function openProject(projectId){
    if(!isLive())return null
    const res=await rpc('workspaces.open',{projectId})
    projects=res.projects||[]
    workspace=res.workspace||null
    emit()
    return workspace
  }

  function validCatalogResponse(res,requestedCursor){
    if(!res||typeof res!=='object'||!Array.isArray(res.items))return false
    if(res.items.length>pageSize)return false
    for(const item of res.items){
      if(!item||typeof item!=='object'||!validConversationId(item.id)||item.summary!==true)return false
    }
    if(res.nextCursor!==undefined){
      if(!validConversationId(res.nextCursor)||res.items.length===0)return false
      if(res.nextCursor===requestedCursor)return false
      if(res.nextCursor!==res.items[res.items.length-1].id)return false
    }
    return true
  }

  async function refreshCatalog(kind,opts={}){
    if(!isLive())return
    const page=catalogs[kind]
    const nextQuery=Object.hasOwn(opts,'query')&&opts.query!==undefined?opts.query:page.query
    const nextCursor=Object.hasOwn(opts,'cursor')?opts.cursor:page.cursor
    const rawHistory=Object.hasOwn(opts,'history')&&opts.history!==undefined?opts.history:page.history
    const nextHistory=Array.isArray(rawHistory)?rawHistory.slice(-MAX_CATALOG_HISTORY):[]

    if(nextQuery.query&&utf8Bytes(String(nextQuery.query).trim())>MAX_QUERY_BYTES){
      page.error=convText('ctrl.searchTooLong')
      emit()
      return
    }

    const epoch=generation
    const kindEpoch=++catalogEpochs[kind]
    const showLoading=!opts.silent&&(page.items.length===0||Boolean(nextCursor)||Boolean(nextHistory.length)||kind==='search')
    if(showLoading){
      page.loading=true
      page.error=''
      emit()
    }else{
      page.error=''
    }
    try{
      const res=await rpc('drafts.list',{
        ...nextQuery,
        ...(nextCursor?{cursor:nextCursor}:{}),
        limit:pageSize,
      })
      if(!isLive()||epoch!==generation||kindEpoch!==catalogEpochs[kind])return
      if(!validCatalogResponse(res,nextCursor)){
        page.loading=false
        page.error=convText('ctrl.catalogInvalidResponse')
        emit()
        return
      }
      page.items=res.items
      page.query=nextQuery
      page.cursor=nextCursor
      page.nextCursor=res.nextCursor
      page.history=nextHistory
      page.loading=false
      for(const item of page.items){
        const existing=records.get(item.id)
        if(!existing){
          records.set(item.id,item)
        }else if(existing.summary&&item.revision>=existing.revision){
          records.set(item.id,item)
        }else if(item.statusMeta){
          records.set(item.id,{...existing,statusMeta:item.statusMeta})
        }
      }
      emit()
    }catch(err){
      if(!isLive()||epoch!==generation||kindEpoch!==catalogEpochs[kind])return
      page.loading=false
      page.error=err.message||convText('ctrl.catalogReadFailed')
      emit()
    }
  }

  async function refreshAllCatalogs(opts={}){
    const silent=Boolean(opts.silent)
    const jobs=[
      refreshCatalog('pinned',{cursor:undefined,history:[],silent}),
      refreshCatalog('navigation',{cursor:undefined,history:[],silent}),
      refreshCatalog('archive',{cursor:undefined,history:[],silent}),
    ]
    if(catalogs.search.query.query){
      jobs.push(refreshCatalog('search',{cursor:undefined,history:[],silent}))
    }
    await Promise.all(jobs)
  }

  async function turnCatalog(kind,direction){
    const page=catalogs[kind]
    if(!page||page.loading)return
    if(direction==='first'){
      if(page.cursor!==undefined||page.history.length>0){
        await refreshCatalog(kind,{cursor:undefined,history:[]})
      }
    }else if(direction==='refresh'){
      await refreshCatalog(kind,{cursor:page.cursor,history:page.history})
    }else if(direction==='next'&&page.nextCursor){
      await refreshCatalog(kind,{
        cursor:page.nextCursor,
        history:[...page.history,page.cursor],
      })
    }else if((direction==='prev'||direction==='previous')&&page.history.length>0){
      const prevHistory=page.history.slice(0,-1)
      const prevCursor=page.history[page.history.length-1]
      await refreshCatalog(kind,{
        cursor:prevCursor,
        history:prevHistory,
      })
    }
  }

  async function searchCatalog(queryText){
    const q=String(queryText||'').trim()
    if(!q){
      catalogEpochs.search+=1
      catalogs.search=makeCatalogPage('search')
      emit()
      return
    }
    await refreshCatalog('search',{
      query:{query:q},
      cursor:undefined,
      history:[],
    })
  }

  async function selectConversation(targetId){
    if(!isLive()||!targetId)return null
    const id=resolveId(targetId)
    selectedId=id
    lastError=''

    if(id.startsWith('unsaved-')){
      const local=records.get(id)
      if(local&&!timelines.has(id)){
        timelines.set(id,initialConversationSnapshot(id,false))
      }
      emit()
      return local||null
    }

    const seq=++selectSeq
    emit()
    try{
      const [fullDraft,snapshot]=await Promise.all([
        rpc('drafts.get',{id}),
        rpc('conversation.snapshot',{taskId:id}),
      ])
      if(!isLive()||seq!==selectSeq)return null
      const prevMeta=records.get(id)?.statusMeta
      if(!dirty.has(id)&&!frozen.has(id)){
        records.set(id,prevMeta?{...fullDraft,statusMeta:{...prevMeta,unread:false}}:fullDraft)
      }
      if(snapshot.unread){
        void rpc('conversation.markRead',{taskId:id,unread:false}).catch(()=>{})
        snapshot.unread=false
      }
      timelines.set(id,snapshot)
      if(preferences.values['ui.lastDraftId']!==id)savePreferences({'ui.lastDraftId':id})
      emit()
      return records.get(id)
    }catch(err){
      if(!isLive()||seq!==selectSeq)return null
      lastError=err.message||convText('ctrl.selectFailed')
      emit()
      return null
    }
  }

  async function loadPreferences(){
    try{
      const res=await rpc('preferences.get',{})
      if(isLive()&&res&&typeof res==='object')preferences={revision:res.revision||0,values:{...(res.values||{})}}
    }catch{}
  }

  let prefTimer=null
  let pendingPrefs={}
  let prefSavingPromise=null

  async function flushPreferences(){
    clearTimeout(prefTimer)
    prefTimer=null
    if(!isLive())return
    if(prefSavingPromise)await prefSavingPromise
    const values=pendingPrefs
    if(!Object.keys(values).length)return
    pendingPrefs={}
    prefSavingPromise=rpc('preferences.update',{values}).then(res=>{
      if(isLive()&&res)preferences={revision:res.revision||0,values:{...(res.values||{})}}
    }).catch(()=>{}).finally(()=>{
      prefSavingPromise=null
    })
    await prefSavingPromise
  }

  function savePreferences(changes){
    if(!isLive()||!changes||typeof changes!=='object')return
    preferences={...preferences,values:{...preferences.values,...changes}}
    pendingPrefs={...pendingPrefs,...changes}
    clearTimeout(prefTimer)
    prefTimer=setTimeout(()=>{
      void flushPreferences()
    },180)
  }

  async function initialize(){
    if(!isLive())return
    generation+=1
    const epoch=generation
    await Promise.all([
      loadPreferences(),
      refreshProjects(),
      refreshCatalog('pinned',{cursor:undefined,history:[]}),
      refreshCatalog('navigation',{cursor:undefined,history:[]}),
      refreshCatalog('archive',{cursor:undefined,history:[]}),
    ])
    if(!isLive()||epoch!==generation)return
    const lastId=!startOnNewTask?preferences.values['ui.lastDraftId']:''
    const known=lastId&&[...catalogs.pinned.items,...catalogs.navigation.items].some(i=>i.id===lastId)
    if(known){
      await selectConversation(lastId)
    }else{
      const fresh=emptyDraft({projectId:workspace?.projectId})
      records.set(fresh.id,fresh)
      timelines.set(fresh.id,initialConversationSnapshot(fresh.id,false))
      selectedId=fresh.id
    }
    loaded=true
    emit()
  }

  function openHomeNewTask(options={}){
    if(!isLive())return null
    const targetProject=options.projectId!==undefined?options.projectId:workspace?.projectId
    for(const [k,d] of records.entries()){
      if(!k.startsWith('unsaved-')||dirty.has(k)||frozen.has(k))continue
      const tl=timelines.get(k)
      if(!d.text&&!(d.attachments?.length)&&!(tl?.events?.length)&&(d.projectId||undefined)===(targetProject||undefined)){
        selectedId=k
        lastError=''
        if(!tl)timelines.set(k,initialConversationSnapshot(k,false))
        emit()
        return d
      }
    }
    return newConversation(options)
  }

  function newConversation(options={}){
    if(!isLive())return null
    const unsavedCount=[...records.keys()].filter(k=>k.startsWith('unsaved-')).length
    if(unsavedCount>=MAX_PENDING_DRAFTS){
      lastError=convText('ctrl.unsavedLimit',{max:MAX_PENDING_DRAFTS})
      emit()
      return null
    }
    const draft=emptyDraft({
      projectId:options.projectId!==undefined?options.projectId:workspace?.projectId,
      ...options,
    })
    records.set(draft.id,draft)
    timelines.set(draft.id,initialConversationSnapshot(draft.id,false))
    selectedId=draft.id
    lastError=''
    emit()
    return draft
  }

  function scheduleSave(){
    clearTimeout(saveTimer)
    if(!isLive())return
    saveTimer=setTimeout(()=>{void flush()},autoSaveMs)
  }

  function isCatalogVisiblePatch(patch){
    return Boolean(patch&&('title' in patch||'pinned' in patch||'archived' in patch||'projectId' in patch))
  }

  function isContentOrCatalogPatch(patch){
    return Boolean(patch&&('text' in patch||'attachments' in patch||isCatalogVisiblePatch(patch)))
  }

  function patchDraft(targetId,patchInput){
    if(!isLive())return false
    const id=resolveId(targetId)
    const current=records.get(id)
    if(!current)return false
    const patch=typeof patchInput==='function'?patchInput(current):patchInput
    if(!patch||unchangedDraftPatch(current,patch))return false

    const catalogVisible=isCatalogVisiblePatch(patch)
    const contentTouched=isContentOrCatalogPatch(patch)
    const next={
      ...current,
      ...patch,
      updatedAt:contentTouched?new Date().toISOString():current.updatedAt,
    }
    if('text' in patch)delete next.summary
    records.set(id,next)

    const isBlankUnsaved=id.startsWith('unsaved-')&&
      !catalogVisible&&
      !String(next.text||'').trim()&&
      !(Array.isArray(next.attachments)&&next.attachments.length>0)&&
      !(timelines.get(id)?.events?.length>0)

    if(isBlankUnsaved){
      emit()
      return true
    }

    dirty.add(id)
    if(catalogVisible||id.startsWith('unsaved-')){
      catalogDirtyIds.add(id)
    }
    if(!frozen.has(id)){
      saveStatus='dirty'
      const immediate=catalogVisible
      if(immediate)void flush()
      else scheduleSave()
    }
    emit()
    return true
  }

  async function flush(){
    clearTimeout(saveTimer)
    saveTimer=null
    if(!isLive())return
    if(savingPromise)return savingPromise

    const pendingIds=[...dirty].filter(id=>!frozen.has(id)&&!inflight.has(resolveId(id)))
    if(!pendingIds.length){
      saveStatus=frozen.size?'conflict':'saved'
      emit()
      return
    }

    saveStatus='saving'
    emit()

    savingPromise=(async()=>{
      let catalogTouched=false
      for(const originalId of pendingIds){
        if(!isLive())return
        const id=resolveId(originalId)
        const local=records.get(id)
        if(!local){
          dirty.delete(originalId)
          continue
        }
        const creating=id.startsWith('unsaved-')
        const creationToken=creating?id.slice('unsaved-'.length):undefined
        const payload={...local,id:creating?'':id}
        delete payload.summary
        delete payload.statusMeta

        try{
          let baseDraft=payload
          if(!creating&&local.summary){
            const full=await rpc('drafts.get',{id})
            baseDraft={
              ...full,
              title:local.title,
              pinned:local.pinned,
              archived:local.archived,
              projectId:local.projectId,
              agentId:local.agentId,
              model:local.model,
              reasoning:local.reasoning,
              ...(Object.keys(local.viewState||{}).length?{viewState:{...full.viewState,...local.viewState}}:{}),
            }
          }
          const saved=await rpc('drafts.save',{
            draft:baseDraft,
            expectedRevision:creating?0:baseDraft.revision,
            ...(creating?{creationToken}:{}),
          })
          if(!isLive())return
          const needCatalogRefresh=creating||catalogDirtyIds.has(originalId)||catalogDirtyIds.has(id)
          dirty.delete(originalId)
          dirty.delete(id)
          catalogDirtyIds.delete(originalId)
          catalogDirtyIds.delete(id)
          if(creating){
            idAliases.set(id,saved.id)
            records.delete(id)
            const prevTl=timelines.get(id)
            timelines.delete(id)
            records.set(saved.id,saved)
            timelines.set(saved.id,prevTl?{...prevTl,taskId:saved.id}:initialConversationSnapshot(saved.id,false))
            if(selectedId===id)selectedId=saved.id
          }else{
            const latestLocal=records.get(id)
            if(latestLocal&&latestLocal!==local&&!latestLocal.summary&&!unchangedDraftPatch(local,latestLocal)){
              records.set(id,{...latestLocal,revision:saved.revision})
              dirty.add(id)
            }else{
              records.set(id,saved)
            }
          }
          if(needCatalogRefresh)catalogTouched=true
        }catch(err){
          if(!isLive())return
          if(err.code==='revision_conflict'||err.code==='creation_conflict'||err.code==='not_found'){
            let remote=null
            let unknown=false
            try{
              if(creating){
                const res=await rpc('drafts.resolve',{creationToken})
                remote=res.status==='committed'?res.draft:null
              }else if(err.code!=='not_found'){
                remote=await rpc('drafts.get',{id})
              }
            }catch{
              unknown=true
            }
            frozen.set(id,{
              id,
              local:{...local},
              remote,
              unknown,
              reason:err.message,
            })
          }else{
            frozen.set(id,{
              id,
              local:{...local},
              remote:null,
              unknown:true,
              reason:err.message||convText('ctrl.saveUnknownFreeze'),
            })
          }
        }
      }

      if(!isLive())return
      saveStatus=frozen.size?'conflict':dirty.size?'dirty':'saved'
      if(catalogTouched)await refreshAllCatalogs({silent:true})
      if(dirty.size&&!frozen.size)scheduleSave()
      emit()
    })()

    try{
      await savingPromise
    }finally{
      savingPromise=null
    }
  }

  function isCloseReady(){
    return dirty.size===0&&!savingPromise&&frozen.size===0&&Object.keys(pendingPrefs).length===0&&!prefSavingPromise
  }

  async function flushForClose(){
    if(!isLive()){
      return {ready:true,dirtyCount:0,frozenCount:0}
    }
    await Promise.all([
      flushPreferences(),
      flush(),
    ])
    return {
      ready:dirty.size===0&&!savingPromise&&frozen.size===0&&Object.keys(pendingPrefs).length===0&&!prefSavingPromise,
      dirtyCount:dirty.size,
      frozenCount:frozen.size,
    }
  }

  async function forkConversation(targetId,opts={}){
    if(!isLive())return null
    const id=resolveId(targetId)
    if(id.startsWith('unsaved-')){
      const src=records.get(id)
      return newConversation({title:convText('store.forkSuffix',{title:src?.title||convText('draft.defaultTitle')}),projectId:src?.projectId})
    }
    const res=await rpc('drafts.fork',{
      id,
      ...(Number.isSafeInteger(opts?.upToSequence)?{upToSequence:opts.upToSequence}:{}),
    })
    records.set(res.draft.id,res.draft)
    timelines.set(res.draft.id,res.snapshot)
    selectedId=res.draft.id
    await refreshAllCatalogs()
    emit()
    return res.draft
  }

  async function branchAndSend({fromSequence,text}={}){
    if(!isLive())return null
    const id=resolveId(selectedId)
    if(!id)return null
    const content=String(text||'').trim()
    if(!content)return null
    const cut=Number.isSafeInteger(fromSequence)&&fromSequence>0?fromSequence-1:0
    const forked=await forkConversation(id,{upToSequence:cut})
    if(!forked)return null
    return submitTurn({action:'send',text:content})
  }

  async function rewindAndSend({beforeSequence,text}={}){
    if(!isLive())return null
    const id=resolveId(selectedId)
    if(!id||id.startsWith('unsaved-'))return null
    const content=String(text||'').trim()
    if(!content)return null
    const res=await rpc('conversation.rewind',{taskId:id,beforeSequence})
    if(res?.snapshot)timelines.set(id,res.snapshot)
    emit()
    return submitTurn({action:'send',text:content})
  }

  async function submitQuestionAnswer({eventId,answers,formattedText}={}){
    if(!isLive())return null
    const id=resolveId(selectedId)
    if(!id||id.startsWith('unsaved-'))return null
    const res=await rpc('conversation.answerQuestion',{taskId:id,eventId,answers})
    if(res?.snapshot)timelines.set(id,res.snapshot)
    emit()
    if(formattedText&&String(formattedText).trim()){
      return submitTurn({action:'send',text:String(formattedText).trim()})
    }
    return res
  }

  async function discoverExternalSessions(params={}){
    if(!isLive())return {counts:{total:0,claudeCode:0,codex:0},items:[]}
    try{
      const res=await rpc('sessions.discoverExternal',params)
      return res||{counts:{total:0,claudeCode:0,codex:0},items:[]}
    }catch{
      return {counts:{total:0,claudeCode:0,codex:0},items:[]}
    }
  }

  async function importExternalSession(params={}){
    if(!isLive())return null
    const res=await rpc('sessions.importExternal',params)
    await Promise.all([refreshProjects(),refreshAllCatalogs()])
    if(res?.session?.id){
      await selectConversation(res.session.id)
    }
    return res
  }

  async function markUnread(targetId,unread=true){
    if(!isLive())return
    const id=resolveId(targetId)
    if(id.startsWith('unsaved-'))return
    await rpc('conversation.markRead',{taskId:id,unread})
    const tl=timelines.get(id)
    if(tl)timelines.set(id,{...tl,unread})
    await refreshAllCatalogs()
    emit()
  }

  async function exportMarkdown(targetId){
    const id=resolveId(targetId)
    let draft=records.get(id)
    if(draft?.summary&&!id.startsWith('unsaved-'))draft=await rpc('drafts.get',{id})
    const tl=timelines.get(id)||(!id.startsWith('unsaved-')?await rpc('conversation.snapshot',{taskId:id}):null)
    if(!draft)return ''
    const lines=[
      `# ${draft.title}`,
      '',
      `- ${convText('ctrl.exportSessionId')}: \`${draft.id}\``,
      `- ${convText('ctrl.exportAgentModel')}: \`${draft.agentId||'agent.unassigned'}\` · \`${draft.model||'Auto'}\` (${draft.reasoning||'Balanced'})`,
      `- ${convText('ctrl.exportUpdatedAt')}: ${draft.updatedAt}`,
      '',
      '---',
      '',
    ]
    for(const ev of tl?.events||[]){
      lines.push(`### [${ev.kind.toUpperCase()}] ${ev.title||''}`)
      if(ev.text)lines.push('',ev.text)
      if(ev.detail)lines.push('',`> ${ev.detail}`)
      if(Array.isArray(ev.steps)&&ev.steps.length){
        lines.push('')
        for(const s of ev.steps)lines.push(`- [${s.status==='done'?'x':' '}] ${s.title}${s.detail?' — '+s.detail:''}`)
      }
      lines.push('')
    }
    if(draft.text?.trim()){
      lines.push('---','',`### ${convText('ctrl.exportUnsentDraft')}`,'',draft.text)
    }
    return lines.join('\n')
  }

  async function reviewConflict(targetId){
    const id=resolveId(targetId)
    const entry=frozen.get(id)
    if(!entry||!isLive())return
    try{
      if(id.startsWith('unsaved-')){
        const res=await rpc('drafts.resolve',{creationToken:id.slice('unsaved-'.length)})
        entry.remote=res.status==='committed'?res.draft:null
      }else{
        entry.remote=await rpc('drafts.get',{id}).catch(e=>{
          if(e.code==='not_found')return null
          throw e
        })
      }
      entry.unknown=false
      frozen.set(id,{...entry,local:records.get(id)||entry.local})
    }catch(err){
      frozen.set(id,{...entry,unknown:true,reason:err.message})
    }
    emit()
  }

  async function acceptStoredVersion(targetId){
    const id=resolveId(targetId)
    const entry=frozen.get(id)
    if(!entry||entry.unknown||!isLive())return false
    frozen.delete(id)
    dirty.delete(id)
    if(entry.remote){
      if(id.startsWith('unsaved-')){
        idAliases.set(id,entry.remote.id)
        records.delete(id)
        records.set(entry.remote.id,entry.remote)
        if(selectedId===id)selectedId=entry.remote.id
      }else{
        records.set(id,entry.remote)
      }
    }else{
      records.delete(id)
      timelines.delete(id)
      await refreshAllCatalogs()
      selectedId=catalogs.pinned.items[0]?.id||catalogs.navigation.items[0]?.id||''
      if(selectedId)await selectConversation(selectedId)
      else newConversation()
    }
    saveStatus=frozen.size?'conflict':dirty.size?'dirty':'saved'
    await refreshAllCatalogs()
    emit()
    return true
  }

  async function keepLocalAndSave(targetId){
    const id=resolveId(targetId)
    const entry=frozen.get(id)
    if(!entry||entry.unknown||!isLive())return false
    const currentLocal={...(records.get(id)||entry.local)}
    delete currentLocal.summary
    delete currentLocal.statusMeta
    if(!entry.remote&&!id.startsWith('unsaved-')){
      const freshToken=crypto.randomUUID()
      const saved=await rpc('drafts.save',{
        draft:{...currentLocal,id:'',revision:0},
        expectedRevision:0,
        creationToken:freshToken,
      })
      frozen.delete(id)
      dirty.delete(id)
      idAliases.set(id,saved.id)
      records.delete(id)
      records.set(saved.id,saved)
      if(selectedId===id)selectedId=saved.id
    }else{
      const baseRevision=entry.remote?entry.remote.revision:0
      const targetSaveId=entry.remote?entry.remote.id:(id.startsWith('unsaved-')?'':id)
      const saved=await rpc('drafts.save',{
        draft:{...currentLocal,id:targetSaveId,revision:baseRevision},
        expectedRevision:baseRevision,
        ...(targetSaveId===''?{creationToken:crypto.randomUUID()}:{}),
      })
      frozen.delete(id)
      dirty.delete(id)
      if(id!==saved.id){
        idAliases.set(id,saved.id)
        records.delete(id)
        if(selectedId===id)selectedId=saved.id
      }
      records.set(saved.id,saved)
    }
    saveStatus=frozen.size?'conflict':dirty.size?'dirty':'saved'
    await refreshAllCatalogs()
    emit()
    return true
  }

  async function deleteConversation(targetId){
    if(!isLive())return false
    const id=resolveId(targetId)
    let current=records.get(id)
    if(!current&&!id.startsWith('unsaved-'))current=await rpc('drafts.get',{id}).catch(()=>null)
    if(!current)return false
    dirty.delete(id)
    frozen.delete(id)

    if(!id.startsWith('unsaved-')){
      await rpc('drafts.remove',{id,expectedRevision:current.revision})
    }
    records.delete(id)
    timelines.delete(id)
    await refreshAllCatalogs()
    if(resolveId(selectedId)===id){
      const nextId=catalogs.pinned.items[0]?.id||catalogs.navigation.items[0]?.id||''
      if(nextId)await selectConversation(nextId)
      else newConversation()
    }else{
      emit()
    }
    return true
  }

  // ---------------------------------------------------------------------------
  // In-flight runs, optimistic echo and the local follow-up queue (Codex / Goose / DSH pattern).
  // While a command is in flight for a task, further messages are held locally (插话 steer first,
  // then 排队 queue) and dispatched in order once the run settles. Nothing is replayed after an
  // unknown outcome: the store rejects it and the queue pauses.
  // ---------------------------------------------------------------------------
  const inflight=new Map() // taskId -> {startedAt, action, stopping, echoId}
  const queues=new Map() // taskId -> [{id, text, mode, attachments}]
  let localSeq=0

  function queueOf(id){
    return queues.get(id)||[]
  }

  function setQueue(id,list){
    if(list.length)queues.set(id,list)
    else queues.delete(id)
  }

  async function dispatchCommand(id,buildParams,{echo,onDispatched,action}={}){
    const base=timelines.get(id)||await rpc('conversation.snapshot',{taskId:id})
    const startedAt=Date.now()
    const run={startedAt,action,stopping:false,echoId:''}
    inflight.set(id,run)
    const optimistic={...base,state:'running',events:[...(base.events||[])]}
    if(echo){
      run.echoId=`local_echo_${++localSeq}`
      optimistic.events.push({
        id:run.echoId,
        sequence:(base.cursor||0)+0.5,
        kind:'user',
        title:convText('store.turnUserTitle'),
        text:echo.text,
        attachments:echo.attachments?.length?echo.attachments:undefined,
        pending:true,
        timestamp:new Date(startedAt).toISOString(),
      })
    }
    timelines.set(id,optimistic)
    emit()
    try{onDispatched?.()}catch{}
    try{
      const res=await rpc('conversation.command',buildParams(base))
      if(!isLive())return null
      if(res?.snapshot)timelines.set(id,res.snapshot)
      return res
    }catch(err){
      if(isLive())timelines.set(id,base)
      throw err
    }finally{
      inflight.delete(id)
      if(isLive()){
        if(run.stopping){
          const tl=timelines.get(id)
          if(tl&&['running','queued','waiting_approval'].includes(tl.state)){
            try{
              const res=await rpc('conversation.command',{taskId:id,action:'cancel',expectedCursor:tl.cursor})
              if(res?.snapshot)timelines.set(id,res.snapshot)
            }catch{}
          }
          // A stop request pauses the local queue instead of auto-sending queued messages.
        }
        try{
          const serverDraft=await rpc('drafts.get',{id})
          const local=records.get(id)
          if(local&&dirty.has(id)){
            records.set(id,{...serverDraft,text:local.text,attachments:local.attachments,viewState:local.viewState})
          }else{
            records.set(id,serverDraft)
          }
        }catch{}
        await refreshAllCatalogs()
        emit()
        if(!run.stopping)void drainQueue(id)
        if(dirty.size&&!frozen.size)scheduleSave()
      }
    }
  }

  async function drainQueue(id){
    if(!isLive()||inflight.has(id))return
    const list=queueOf(id)
    if(!list.length)return
    const tl=timelines.get(id)
    if(tl&&(tl.state==='unknown_outcome'||tl.state==='waiting_approval'))return
    const [next,...rest]=list
    setQueue(id,rest)
    emit()
    try{
      await sendNow(id,next.text,next.attachments||[],next.mode==='steer'?'steer':'send')
    }catch(err){
      setQueue(id,[next,...queueOf(id)])
      lastError=err?.message||convText('ctrl.queueSendFailed')
      emit()
    }
  }

  async function sendNow(id,content,attachments,action,onDispatched){
    const draft=records.get(id)
    const concreteAgent=draft.agentId&&draft.agentId!=='agent.unassigned'?draft.agentId:undefined
    const concreteModel=draft.model&&draft.model!=='Auto'?draft.model:undefined
    const concreteReasoning=draft.reasoning||undefined
    const concreteCollab=draft.viewState?.collaborationMode||undefined
    const concretePerm=draft.viewState?.permissionMode||undefined
    return dispatchCommand(id,base=>({
      taskId:id,
      action,
      text:content,
      expectedCursor:base.cursor,
      draftRevision:draft.revision,
      ...(concreteAgent?{agentId:concreteAgent}:{}),
      ...(concreteModel?{model:concreteModel}:{}),
      ...(concreteReasoning?{reasoning:concreteReasoning}:{}),
      ...(concreteCollab?{collaborationMode:concreteCollab}:{}),
      ...(concretePerm?{permissionMode:concretePerm}:{}),
      ...(draft.projectId?{workspaceId:draft.projectId}:{}),
      ...(attachments?.length?{attachments}:{}),
    }),{echo:{text:content,attachments},onDispatched,action})
  }

  async function submitTurn({action='send',text,onDispatched}={}){
    if(!isLive())return null
    let id=resolveId(selectedId)
    let draft=records.get(id)
    if(!draft)draft=newConversation()
    id=resolveId(draft.id)

    const content=(text!==undefined?String(text):draft.text).trim()
    if(!content&&!(draft.attachments?.length))return null
    if(draft.viewState?.permissionMode==='draft-only'){
      const err=new Error(convText('reason.draftOnly'))
      err.code='draft_only_blocked'
      throw err
    }

    // A run is already in flight: hold the message locally and show it in the queue dock.
    if(inflight.has(id)){
      const item={id:`q_${++localSeq}`,text:content,mode:action==='queue'?'queue':'steer',attachments:[...(draft.attachments||[])]}
      const list=queueOf(id)
      const steers=list.filter(q=>q.mode==='steer')
      const queued=list.filter(q=>q.mode!=='steer')
      setQueue(id,item.mode==='steer'?[...steers,item,...queued]:[...list,item])
      records.set(id,{...draft,text:'',attachments:[]})
      dirty.add(id)
      try{onDispatched?.()}catch{}
      emit()
      return {accepted:true,queued:true,item}
    }

    if(id.startsWith('unsaved-')||dirty.has(id)){
      patchDraft(id,{text:content})
      await flush()
      id=resolveId(id)
      draft=records.get(id)
      if(!draft||id.startsWith('unsaved-'))return null
    }
    const attachments=[...(draft.attachments||[])]
    // The store clears text/attachments on send; mirror that locally without marking dirty.
    records.set(id,{...draft,text:'',attachments:[]})
    return sendNow(id,content,attachments,action==='queue'?'send':action,onDispatched)
  }

  function removeQueued(itemId){
    const id=resolveId(selectedId)
    setQueue(id,queueOf(id).filter(q=>q.id!==itemId))
    emit()
  }

  /** Moves a queued message back into the composer for editing (returns its text). */
  function takeQueuedForEdit(itemId){
    const id=resolveId(selectedId)
    const item=queueOf(id).find(q=>q.id===itemId)
    if(!item)return ''
    setQueue(id,queueOf(id).filter(q=>q.id!==itemId))
    emit()
    return item.text
  }

  function promoteQueued(itemId){
    const id=resolveId(selectedId)
    const list=queueOf(id)
    const item=list.find(q=>q.id===itemId)
    if(!item)return
    setQueue(id,[{...item,mode:'steer'},...list.filter(q=>q.id!==itemId)])
    emit()
    if(!inflight.has(id))void drainQueue(id)
  }

  function resumeQueue(){
    const id=resolveId(selectedId)
    void drainQueue(id)
  }

  async function resolveApproval({requestId,expectedRevision,decision}){
    const id=resolveId(selectedId)
    if(!id||id.startsWith('unsaved-')||!isLive())return null
    const tl=timelines.get(id)||await rpc('conversation.snapshot',{taskId:id})
    const res=await rpc('conversation.command',{
      taskId:id,
      action:'resolve',
      expectedCursor:tl.cursor,
      requestId,
      expectedRevision,
      decision,
    })
    if(res?.snapshot)timelines.set(id,res.snapshot)
    await refreshAllCatalogs()
    emit()
    if(res?.snapshot&&res.snapshot.state!=='waiting_approval')void drainQueue(id)
    return res
  }

  async function runLifecycleCommand(action){
    const id=resolveId(selectedId)
    if(!id||id.startsWith('unsaved-')||!isLive())return null
    const draft=records.get(id)
    if((action==='retry'||action==='resume')&&draft?.viewState?.permissionMode==='draft-only'){
      const err=new Error(convText('reason.draftOnly'))
      err.code='draft_only_blocked'
      throw err
    }
    if(action==='cancel'&&inflight.has(id)){
      inflight.get(id).stopping=true
      emit()
      return {accepted:true,stopping:true}
    }
    if(inflight.has(id))return null
    if(action==='retry'){
      return dispatchCommand(id,base=>({taskId:id,action,expectedCursor:base.cursor}),{action})
    }
    const tl=timelines.get(id)||await rpc('conversation.snapshot',{taskId:id})
    const res=await rpc('conversation.command',{
      taskId:id,
      action,
      expectedCursor:tl.cursor,
    })
    if(res?.snapshot)timelines.set(id,res.snapshot)
    await refreshAllCatalogs()
    emit()
    return res
  }

  async function cancelActiveRun(){
    return runLifecycleCommand('cancel')
  }

  async function handoffAgent({toAgentId,note=''}){
    const id=resolveId(selectedId)
    if(!id||!isLive())return null
    if(id.startsWith('unsaved-')){
      patchDraft(id,{agentId:toAgentId})
      return null
    }
    const realId=resolveId(id)
    const tl=timelines.get(realId)||await rpc('conversation.snapshot',{taskId:realId})
    const res=await rpc('conversation.handoff',{
      taskId:realId,
      toAgentId,
      expectedCursor:tl.cursor,
      note,
    })
    if(res?.draft)records.set(realId,res.draft)
    if(res?.snapshot)timelines.set(realId,res.snapshot)
    await refreshAllCatalogs()
    emit()
    return res
  }

  function dispose(){
    if(disposed)return
    disposed=true
    generation+=1
    selectSeq+=1
    clearTimeout(saveTimer)
    saveTimer=null
    clearTimeout(prefTimer)
    listeners.clear()
  }

  if(signal){
    if(signal.aborted)dispose()
    else signal.addEventListener('abort',dispose,{once:true})
  }
  if(typeof onDispose==='function'){
    onDispose(dispose)
  }

  return {
    getState,
    subscribe(fn){
      if(!isLive())return ()=>{}
      listeners.add(fn)
      return ()=>listeners.delete(fn)
    },
    initialize,
    refreshProjects,
    addProject,
    updateProject,
    openProject,
    refreshCatalog,
    refreshAllCatalogs,
    turnCatalog,
    searchCatalog,
    selectConversation,
    newConversation,
    openHomeNewTask,
    patchDraft,
    flush,
    flushPreferences,
    isCloseReady,
    flushForClose,
    forkConversation,
    branchAndSend,
    rewindAndSend,
    submitQuestionAnswer,
    discoverExternalSessions,
    importExternalSession,
    markUnread,
    exportMarkdown,
    reviewConflict,
    acceptStoredVersion,
    keepLocalAndSave,
    deleteConversation,
    submitTurn,
    resolveApproval,
    runLifecycleCommand,
    cancelActiveRun,
    handoffAgent,
    removeQueued,
    takeQueuedForEdit,
    promoteQueued,
    resumeQueue,
    savePreferences,
    clearError(){
      if(!lastError)return
      lastError=''
      emit()
    },
    dispose,
  }
}
