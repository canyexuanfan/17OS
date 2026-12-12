import {
  RESOURCES_PAGE_SIZE,
  buildRedactedDiagnosticReport,
  classifyProcessRows,
  computeResidentSnapshotSummary,
  formatBytesMetric,
  formatCpuMetric,
  friendlySourceTitle,
  resourcesText,
  sortProcessRows,
  subscribeResourcesLocale,
} from './index.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS=Object.freeze({
  activity:['M3 12h4l2.6-6.5L14.4 18l2.6-6H21'],
  tasks:['M9 6h11','M9 12h11','M9 18h11','m3.5 6 1.5 1.5L7.5 5','m3.5 12 1.5 1.5 2.5-2.5','m3.5 18 1.5 1.5 2.5-2.5'],
  refresh:['M20 11a8 8 0 1 0-2.3 5.7','M20 4v7h-7'],
  pause:['M8 5h3v14H8z','M13 5h3v14h-3z'],
  play:['m8 5 11 7-11 7z'],
  copy:['M9 9h10v10H9z','M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  chevronDown:['m6 9 6 6 6-6'],
  chevronRight:['m9 6 6 6-6 6'],
  shield:['M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6z'],
})

const GROUP_ORDER=Object.freeze(['host','shell','tools','self'])

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='res-icon'){
  const svg=doc.createElementNS(SVG_NS,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('class',className)
  for(const d of ICONS[name]||[]){
    const p=doc.createElementNS(SVG_NS,'path')
    p.setAttribute('d',d)
    svg.append(p)
  }
  return svg
}

function sourceKeyOf(source){
  return `${source?.packageId||''}::${source?.contributionId||''}::${source?.capability||''}`
}

function formatClockTime(ts){
  if(!Number.isFinite(ts)||ts<=0)return resourcesText('honesty.never')
  try{
    return new Date(ts).toLocaleTimeString('zh-CN',{hour12:false})
  }catch{
    return String(ts)
  }
}

function formatDurationMs(startedAt,finishedAt){
  if(!Number.isFinite(startedAt)||startedAt<=0)return '—'
  const end=Number.isFinite(finishedAt)&&finishedAt>=startedAt?finishedAt:Date.now()
  const sec=Math.max(0,Math.round((end-startedAt)/100))/10
  if(sec<60)return `${sec.toFixed(1)}s`
  const min=Math.floor(sec/60)
  const rem=Math.round(sec%60)
  return `${min}m ${rem}s`
}

function extractErrorCode(err){
  const raw=String(err?.code||err?.message||err||'backend_error').trim()
  const unwrapped=raw
    .replace(/^(?:Error:\s*)?Error invoking remote method '[^']+':\s*/i,'')
    .replace(/^Error:\s*/i,'')
    .trim()
  return unwrapped||'backend_error'
}

function isBenignDisposeError(code){
  return (
    code==='sample_canceled'||
    code==='backend_closed'||
    /plugin (view|bridge|runtime|worker) (disposed|closed|disconnected|revoked)/i.test(code)
  )
}

export async function mountPluginView(root,host){
  const doc=root.ownerDocument
  const win=doc.defaultView
  let disposed=false
  let sampleGeneration=0
  let sampleTimer=null
  let cancelingFollowTimer=null
  let toastTimer=null
  let tipTimer=null
  let tipDueAt=0
  let activeTipTarget=null
  let inFlightSnapshot=false
  let pointerPressed=false
  let pendingAutoRender=false
  let pointerInsideShell=false
  let lastPointerX=-1
  let lastPointerY=-1

  // Transient one-time authorization token draft (kept strictly in closure memory, wiped on close/use)
  let transientTokenDraft=''

  const state={
    tab:'resources', // 'resources' | 'tasks'
    describe:null,
    snapshot:null,
    paused:false,
    staleError:'',
    sortBy:'privateMemory', // 'privateMemory' | 'cpu' | 'workingSet' | 'tree'
    page:1,
    collapsedGroups:new Set(),
    expandedProcesses:new Set(),

    sourcesLoading:false,
    sourcesLoaded:false,
    sources:[],
    unavailableCapabilities:[],
    taskError:'',
    taskFilter:'all', // 'all' | 'active' | 'canceling' | 'completed' | 'abnormal'
    scopeDrafts:new Map(), // sourceKey -> string
    tasksBySource:new Map(), // sourceKey -> { loaded, loading, items, nextCursor, error }
    activeAuthBox:null, // { sourceKey, taskId, revision, action: 'cancel' | 'retry' }
    actingTaskId:'',
  }

  const shell=el(doc,'section','res-shell')
  shell.setAttribute('aria-label',resourcesText('ui.aria'))
  const bodyWrap=el(doc,'div','res-body')
  const toastEl=el(doc,'div','res-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  const tooltipEl=el(doc,'div','res-tooltip-bubble')
  tooltipEl.setAttribute('role','tooltip')
  tooltipEl.hidden=true
  shell.append(bodyWrap,toastEl,tooltipEl)
  root.replaceChildren(shell)

  function hideTip(){
    clearTimeout(tipTimer)
    tipTimer=null
    tipDueAt=0
    tooltipEl.hidden=true
    if(activeTipTarget){
      const held=activeTipTarget.getAttribute('data-held-title')
      if(held&&!activeTipTarget.getAttribute('title'))activeTipTarget.setAttribute('title',held)
      activeTipTarget.removeAttribute('data-held-title')
      activeTipTarget.removeAttribute('data-tip-anchor')
      activeTipTarget=null
    }
  }

  function openTipImmediate(candidate,txt){
    const r=candidate.getBoundingClientRect()
    const vw=win?.innerWidth||800
    const vh=win?.innerHeight||600
    const cx=r.left+r.width/2
    tooltipEl.classList.toggle('is-align-left',cx<190)
    tooltipEl.classList.toggle('is-align-right',vw-cx<190&&cx>=190)
    tooltipEl.classList.toggle('is-above',vh-r.bottom<76)
    candidate.setAttribute('data-tip-anchor','1')
    tooltipEl.textContent=txt
    tooltipEl.hidden=false
  }

  function scheduleTip(candidate,delayMs=180){
    if(!candidate||candidate===activeTipTarget)return
    hideTip()
    const txt=candidate.getAttribute('title')||candidate.getAttribute('data-held-title')||''
    if(!txt.trim())return
    activeTipTarget=candidate
    candidate.setAttribute('data-held-title',txt)
    candidate.removeAttribute('title')
    if(delayMs<=0){
      openTipImmediate(candidate,txt)
      return
    }
    tipDueAt=Date.now()+delayMs
    tipTimer=setTimeout(()=>{
      tipTimer=null
      tipDueAt=0
      if(disposed||!activeTipTarget||!activeTipTarget.isConnected)return
      openTipImmediate(activeTipTarget,txt)
    },delayMs)
  }

  function releasePointerPress(){
    if(!pointerPressed)return
    pointerPressed=false
    if(pendingAutoRender&&!disposed){
      pendingAutoRender=false
      render()
    }
  }

  function updatePointerHit(ev){
    pointerInsideShell=true
    lastPointerX=ev.clientX
    lastPointerY=ev.clientY
    if(pointerPressed)return
    const hit=ev.target?.closest?.('[title],[data-held-title]')
    if(hit&&shell.contains(hit))scheduleTip(hit,180)
    else hideTip()
  }

  shell.addEventListener('pointerover',updatePointerHit)
  shell.addEventListener('pointermove',updatePointerHit)
  shell.addEventListener('pointerleave',()=>{
    pointerInsideShell=false
    lastPointerX=-1
    lastPointerY=-1
    hideTip()
  })
  shell.addEventListener('pointerdown',()=>{
    pointerPressed=true
    hideTip()
  })
  win?.addEventListener('pointerup',releasePointerPress)
  win?.addEventListener('pointercancel',releasePointerPress)

  function showToast(msg){
    if(disposed)return
    toastEl.textContent=msg
    toastEl.hidden=!msg
    if(msg&&host.surface==='settings')void host.notify?.(msg)?.catch?.(()=>{})
    clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>{toastEl.hidden=true},2600)
  }

  function clearTransientAuth(){
    transientTokenDraft=''
    state.activeAuthBox=null
  }

  function isSamplingAllowed(){
    if(disposed||state.tab!=='resources'||state.paused)return false
    if(state.describe&&state.describe.supportsProcessSampling===false)return false
    if(doc.visibilityState==='hidden')return false
    const rect=shell.getBoundingClientRect()
    if(rect.width===0&&rect.height===0)return false
    return true
  }

  function stopSamplingLoop(releaseBackend=false){
    sampleGeneration+=1
    clearTimeout(sampleTimer)
    sampleTimer=null
    if(releaseBackend&&!disposed){
      void host.callSelf('resources.v1.release',null).catch(()=>{})
    }
  }

  function scheduleNextSample(gen){
    clearTimeout(sampleTimer)
    sampleTimer=null
    if(gen!==sampleGeneration||!isSamplingAllowed())return
    const intervalMs=Math.max(2000,Number(state.describe?.samplingMinIntervalMs)||2000)
    sampleTimer=setTimeout(()=>{
      if(gen!==sampleGeneration||!isSamplingAllowed())return
      void captureSnapshot({manual:false,gen})
    },intervalMs)
  }

  async function captureSnapshot({manual=false,gen=sampleGeneration}={}){
    if(disposed||inFlightSnapshot)return
    if(!manual&&!isSamplingAllowed())return
    if(state.describe&&state.describe.supportsProcessSampling===false)return
    inFlightSnapshot=true
    if(manual)render()
    try{
      const snap=await host.callSelf('resources.v1.snapshot',null)
      if(disposed||(!manual&&gen!==sampleGeneration))return
      state.snapshot=snap
      state.staleError=''
      if(snap?.status==='unsupported_platform'&&state.describe){
        state.describe={...state.describe,supportsProcessSampling:false}
      }
    }catch(err){
      const code=extractErrorCode(err)
      if(!disposed&&!isBenignDisposeError(code)){
        const lastTime=formatClockTime(state.snapshot?.capturedAt)
        const key=`res.err.${code}`
        state.staleError=RESOURCES_LOCALE_AVAILABLE(key)
          ?resourcesText(key,{time:lastTime,code})
          :resourcesText('res.err.generic',{code,time:lastTime})
      }
    }finally{
      inFlightSnapshot=false
      if(!disposed){
        if(!manual&&pointerPressed){
          pendingAutoRender=true
        }else{
          pendingAutoRender=false
          render()
        }
        if(!manual&&gen===sampleGeneration&&isSamplingAllowed()){
          scheduleNextSample(gen)
        }
      }
    }
  }

  function RESOURCES_LOCALE_AVAILABLE(key){
    return resourcesText(key)!==key
  }

  function formatTaskError(code){
    const key=`task.err.${code}`
    return RESOURCES_LOCALE_AVAILABLE(key)?resourcesText(key,{code}):resourcesText('task.err.generic',{code})
  }

  async function discoverTaskSources(){
    if(disposed||state.sourcesLoading)return
    state.sourcesLoading=true
    state.taskError=''
    render()
    try{
      const res=await host.callSelf('resources.v1.taskSources',null)
      if(disposed)return
      const nextSources=Array.isArray(res?.sources)?res.sources:[]
      state.sources=nextSources
      state.unavailableCapabilities=Array.isArray(res?.unavailable)?res.unavailable:[]
      state.sourcesLoaded=true
      const validKeys=new Set(nextSources.map(sourceKeyOf))
      for(const key of [...state.tasksBySource.keys()]){
        if(!validKeys.has(key))state.tasksBySource.delete(key)
      }
      if(state.activeAuthBox&&!validKeys.has(state.activeAuthBox.sourceKey)){
        clearTransientAuth()
      }
    }catch(err){
      const code=extractErrorCode(err)
      if(!disposed&&!isBenignDisposeError(code)){
        state.taskError=formatTaskError(code)
      }
    }finally{
      if(!disposed){
        state.sourcesLoading=false
        render()
      }
    }
  }

  function syncCancelingFollowUp(){
    clearTimeout(cancelingFollowTimer)
    cancelingFollowTimer=null
    if(disposed||state.tab!=='tasks')return
    const cancelingSources=[]
    for(const src of state.sources){
      const key=sourceKeyOf(src)
      const entry=state.tasksBySource.get(key)
      if(entry?.loaded&&!entry.loading&&(entry.items||[]).some(it=>it.state==='canceling')){
        cancelingSources.push(src)
      }
    }
    if(!cancelingSources.length)return
    cancelingFollowTimer=setTimeout(()=>{
      if(disposed||state.tab!=='tasks')return
      for(const src of cancelingSources){
        void querySourceTasks(src,{append:false,silent:true})
      }
    },950)
  }

  async function querySourceTasks(source,{append=false,silent=false}={}){
    if(disposed)return
    const key=sourceKeyOf(source)
    const prev=state.tasksBySource.get(key)||{loaded:false,loading:false,items:[],nextCursor:null,error:''}
    if(prev.loading)return

    let scopeId
    if(source.scope!=='user'){
      scopeId=(state.scopeDrafts.get(key)||'').trim()
      if(!scopeId){
        state.tasksBySource.set(key,{...prev,error:resourcesText('task.err.task_scope_required')})
        render()
        return
      }
    }

    const cursor=append?prev.nextCursor:null
    state.tasksBySource.set(key,{...prev,loading:true,error:''})
    if(!silent)render()

    try{
      const payload={
        source,
        limit:10,
        cursor,
        ...(scopeId?{scopeId}:{}),
      }
      const res=await host.callSelf('resources.v1.taskList',payload)
      if(disposed)return
      const incoming=Array.isArray(res?.items)?res.items:[]
      const merged=append?[...prev.items,...incoming.filter(it=>!prev.items.some(old=>old.id===it.id))]:incoming
      state.tasksBySource.set(key,{
        loaded:true,
        loading:false,
        items:merged,
        nextCursor:res?.nextCursor??null,
        error:'',
      })
      if(state.activeAuthBox?.sourceKey===key){
        const match=merged.find(it=>it.id===state.activeAuthBox.taskId)
        if(!match||match.revision!==state.activeAuthBox.revision||!match.actions?.[state.activeAuthBox.action]){
          clearTransientAuth()
        }
      }
    }catch(err){
      const code=extractErrorCode(err)
      if(disposed||isBenignDisposeError(code))return
      if(code==='task_cursor_expired'&&append){
        state.tasksBySource.set(key,{...prev,loading:false,nextCursor:null,error:formatTaskError(code)})
        void querySourceTasks(source,{append:false})
        return
      }
      if(code==='task_source_changed'){
        state.tasksBySource.set(key,{...prev,loading:false,error:formatTaskError(code)})
        void discoverTaskSources()
        return
      }
      state.tasksBySource.set(key,{
        ...prev,
        loading:false,
        error:formatTaskError(code),
      })
    }finally{
      if(!disposed){
        render()
        syncCancelingFollowUp()
      }
    }
  }

  async function executeAuthorizedTaskAction(source,task,action){
    if(disposed||state.actingTaskId)return
    const token=transientTokenDraft.trim()
    if(!token)return
    const key=sourceKeyOf(source)
    const scopeId=source.scope==='user'?undefined:(state.scopeDrafts.get(key)||'').trim()

    // Wipe token from memory immediately on submission (single-use hygiene)
    clearTransientAuth()
    state.actingTaskId=task.id
    state.taskError=''
    render()

    try{
      const method=action==='cancel'?'resources.v1.taskCancel':'resources.v1.taskRetry'
      const receipt=await host.callSelf(method,{
        source,
        id:task.id,
        revision:task.revision,
        token,
        ...(scopeId?{scopeId}:{}),
      })
      if(disposed)return
      if(action==='cancel'){
        const stateLabel=resourcesText(`task.state.${receipt?.state||'canceling'}`)
        showToast(resourcesText('toast.cancelAccepted',{state:stateLabel}))
      }else{
        showToast(resourcesText('toast.retryAccepted',{id:receipt?.id||task.id}))
      }
      await querySourceTasks(source,{append:false,silent:true})
    }catch(err){
      const code=extractErrorCode(err)
      if(!disposed&&!isBenignDisposeError(code)){
        const prev=state.tasksBySource.get(key)||{loaded:true,loading:false,items:[],nextCursor:null,error:''}
        state.tasksBySource.set(key,{...prev,error:formatTaskError(code)})
        if(code==='task_changed'){
          await querySourceTasks(source,{append:false,silent:true})
        }else if(code==='task_source_changed'){
          await discoverTaskSources()
        }
      }
    }finally{
      state.actingTaskId=''
      if(!disposed){
        render()
        syncCancelingFollowUp()
      }
    }
  }

  async function copyRedactedSnapshot(){
    const report=buildRedactedDiagnosticReport({
      describe:state.describe,
      snapshot:state.snapshot,
      sources:state.sources,
      tasksBySourceKey:state.tasksBySource,
    })
    await host.copyText?.(JSON.stringify(report,null,2))
    showToast(resourcesText('toast.copiedRedacted'))
  }

  function computeStatusBadge(){
    if(state.describe&&state.describe.supportsProcessSampling===false){
      return {cls:'res-badge is-warn',text:resourcesText('badge.unsupported'),tip:resourcesText('badge.unsupportedTip'),dot:false}
    }
    if(state.paused){
      return {cls:'res-badge',text:resourcesText('badge.paused'),tip:resourcesText('badge.pausedTip'),dot:false}
    }
    if(state.staleError){
      const t=formatClockTime(state.snapshot?.capturedAt)
      return {cls:'res-badge is-danger',text:resourcesText('badge.stale',{time:t}),tip:resourcesText('badge.staleTip',{time:t}),dot:false}
    }
    if(!state.snapshot){
      return {cls:'res-badge',text:resourcesText('badge.waiting'),tip:resourcesText('badge.waitingTip'),dot:true}
    }
    if(state.snapshot.status==='partial'){
      return {cls:'res-badge is-warn',text:resourcesText('badge.partial'),tip:resourcesText('badge.partialTip'),dot:true}
    }
    const sec=Math.round(Math.max(2000,Number(state.describe?.samplingMinIntervalMs)||2000)/1000)
    return {
      cls:'res-badge is-live',
      text:resourcesText('badge.live',{interval:sec}),
      tip:resourcesText('badge.liveTip',{interval:sec}),
      dot:true,
    }
  }

  function renderHeader(){
    const head=el(doc,'header','res-head')
    const copyCol=el(doc,'div','res-head-copy')
    const eyebrowRow=el(doc,'div','res-eyebrow-row')
    eyebrowRow.append(el(doc,'span','res-eyebrow',resourcesText('ui.eyebrow')))

    if(state.tab==='resources'){
      const b=computeStatusBadge()
      const badge=el(doc,'span',b.cls)
      badge.title=b.tip
      if(b.dot)badge.append(el(doc,'span','res-live-dot'))
      badge.append(el(doc,'span',undefined,b.text))
      eyebrowRow.append(badge)
    }

    copyCol.append(
      eyebrowRow,
      el(doc,'h2','res-title',resourcesText('ui.title')),
      el(doc,'p','res-sub',resourcesText('ui.subtitle')),
    )

    const controls=el(doc,'div','res-head-controls')
    const tabBar=el(doc,'div','res-view-tabs')
    tabBar.setAttribute('role','tablist')

    for(const [id,iconName,lblKey,tipKey] of [
      ['resources','activity','tab.resources','tab.resourcesTip'],
      ['tasks','tasks','tab.tasks','tab.tasksTip'],
    ]){
      const btn=el(doc,'button',`res-view-tab${state.tab===id?' is-active':''}`)
      btn.type='button'
      btn.setAttribute('role','tab')
      btn.setAttribute('aria-selected',String(state.tab===id))
      btn.title=resourcesText(tipKey)
      btn.append(icon(doc,iconName),el(doc,'span',undefined,resourcesText(lblKey)))
      btn.addEventListener('click',()=>{
        if(state.tab===id)return
        state.tab=id
        clearTransientAuth()
        if(id==='tasks'){
          stopSamplingLoop(true)
          render()
          void discoverTaskSources()
        }else{
          clearTimeout(cancelingFollowTimer)
          render()
          if(isSamplingAllowed()){
            const gen=++sampleGeneration
            void captureSnapshot({manual:false,gen})
          }
        }
      })
      tabBar.append(btn)
    }
    controls.append(tabBar)

    if(state.tab==='resources'){
      const unsupported=state.describe?.supportsProcessSampling===false
      const refreshBtn=el(doc,'button','res-btn')
      refreshBtn.type='button'
      refreshBtn.disabled=unsupported||inFlightSnapshot
      refreshBtn.title=unsupported
        ?resourcesText('act.refreshNowUnsupportedTip')
        :(inFlightSnapshot?resourcesText('act.refreshNowBusyTip'):resourcesText('act.refreshNowTip'))
      refreshBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,resourcesText('act.refreshNow')))
      refreshBtn.addEventListener('click',()=>{
        void captureSnapshot({manual:true})
      })

      const pauseBtn=el(doc,'button',`res-btn${state.paused?' is-primary':''}`)
      pauseBtn.type='button'
      pauseBtn.disabled=unsupported
      pauseBtn.title=unsupported
        ?resourcesText('act.refreshNowUnsupportedTip')
        :resourcesText(state.paused?'act.resumeTip':'act.pauseTip')
      pauseBtn.append(
        icon(doc,state.paused?'play':'pause'),
        el(doc,'span',undefined,resourcesText(state.paused?'act.resume':'act.pause')),
      )
      pauseBtn.addEventListener('click',()=>{
        state.paused=!state.paused
        if(state.paused){
          stopSamplingLoop(true)
          showToast(resourcesText('toast.released'))
          render()
        }else{
          showToast(resourcesText('toast.resumed'))
          render()
          if(isSamplingAllowed()){
            const gen=++sampleGeneration
            void captureSnapshot({manual:false,gen})
          }
        }
      })
      controls.append(refreshBtn,pauseBtn)
    }else{
      const discBtn=el(doc,'button','res-btn')
      discBtn.type='button'
      discBtn.disabled=state.sourcesLoading
      discBtn.title=state.sourcesLoading?resourcesText('act.discoverBusyTip'):resourcesText('act.discoverSourcesTip')
      discBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,resourcesText('act.discoverSources')))
      discBtn.addEventListener('click',()=>{
        void discoverTaskSources()
      })

      const userSources=state.sources.filter(s=>s.scope==='user')
      const queryAllBtn=el(doc,'button','res-btn is-primary')
      queryAllBtn.type='button'
      queryAllBtn.disabled=state.sourcesLoading||userSources.length===0
      queryAllBtn.title=userSources.length===0
        ?resourcesText('act.queryAllEmptyTip')
        :resourcesText('act.queryAllSourcesTip')
      queryAllBtn.append(icon(doc,'tasks'),el(doc,'span',undefined,resourcesText('act.queryAllSources')))
      queryAllBtn.addEventListener('click',()=>{
        for(const src of userSources){
          void querySourceTasks(src,{append:false})
        }
      })
      controls.append(discBtn,queryAllBtn)
    }

    const copyBtn=el(doc,'button','res-btn')
    copyBtn.type='button'
    copyBtn.title=resourcesText('act.copyRedactedTip')
    copyBtn.append(icon(doc,'copy'),el(doc,'span',undefined,resourcesText('act.copyRedacted')))
    copyBtn.addEventListener('click',()=>{
      void copyRedactedSnapshot()
    })
    controls.append(copyBtn)

    head.append(copyCol,controls)
    return head
  }

  function renderResourcesView(container){
    if(state.staleError){
      const errBox=el(doc,'div','res-alert',state.staleError)
      errBox.setAttribute('role','alert')
      container.append(errBox)
    }

    if(state.describe?.supportsProcessSampling===false||state.snapshot?.status==='unsupported_platform'){
      const card=el(doc,'section','res-card res-empty-card')
      card.append(
        el(doc,'h3','res-empty-title',resourcesText('res.unsupportedCardTitle')),
        el(doc,'p','res-empty-desc',resourcesText('res.unsupportedCardDesc',{
          platform:state.snapshot?.platform||'unknown',
          arch:state.snapshot?.arch||'unknown',
        })),
      )
      container.append(card)
      return
    }

    const snap=state.snapshot
    if(!snap){
      const card=el(doc,'section','res-card res-empty-card')
      card.append(el(doc,'p','res-empty-desc',resourcesText(state.paused?'res.emptyPaused':'res.emptyInitial')))
      container.append(card)
      return
    }

    const resident=computeResidentSnapshotSummary(snap)
    const totalCount=resident.totalCount
    const totals=resident.totals
    const pws=totals.privateWorkingSetBytes
    const ws=totals.workingSetBytes
    const commit=totals.privateCommitBytes
    const cpu=totals.cpuPercentOfCore
    const classified=classifyProcessRows(snap,{excludeTransientSampler:true})
    const monitorCount=classified.filter(r=>r.groupKey==='self').length
    const businessCount=Math.max(0,totalCount-monitorCount)

    // 1. 4-Card Summary Metrics (with paired hover & plain-language tooltips)
    const grid=el(doc,'div','res-metrics-grid')
    const mkMetric=(label,val,sub,tip,highlight=false)=>{
      const card=el(doc,'div',`res-metric-card${highlight?' is-highlight':''}`)
      card.title=tip
      card.append(
        el(doc,'span','res-metric-label',label),
        el(doc,'strong','res-metric-val',val),
        el(doc,'span','res-metric-sub',sub),
      )
      return card
    }

    grid.append(
      mkMetric(
        resourcesText('metric.privateWs'),
        pws?.measured?formatBytesMetric(pws.value):resourcesText('metric.unavailable'),
        pws?.measured
          ?resourcesText('metric.privateWsSub',{measured:pws.measured,total:totalCount})
          :resourcesText('metric.privateWsUnavailableSub'),
        resourcesText('metric.privateWsTip'),
        true,
      ),
      mkMetric(
        resourcesText('metric.cpu'),
        cpu?.measured?formatCpuMetric(cpu.value):resourcesText('metric.cpuWaiting'),
        cpu?.measured
          ?resourcesText('metric.cpuSub',{measured:cpu.measured,total:totalCount})
          :resourcesText('metric.cpuWaitingSub'),
        resourcesText('metric.cpuTip'),
      ),
      mkMetric(
        resourcesText('metric.procCount'),
        resourcesText('metric.procCountVal',{count:totalCount}),
        resourcesText('metric.procCountSub',{business:businessCount,monitor:monitorCount}),
        resourcesText('metric.procCountTip',{rootPid:snap.rootPid||0}),
      ),
      mkMetric(
        resourcesText('metric.wsAndCommit'),
        `${formatBytesMetric(ws?.value)} / ${formatBytesMetric(commit?.value)}`,
        resourcesText('metric.wsAndCommitSub'),
        resourcesText('metric.wsAndCommitTip'),
      ),
    )
    container.append(grid)

    // 2. Attribution Honesty Note
    const honestyBar=el(doc,'div','res-note-bar',resourcesText('honesty.monitorOnly',{
      time:formatClockTime(snap.capturedAt),
    }))
    honestyBar.title=resourcesText('honesty.monitorOnlyTip')
    container.append(honestyBar)

    // 3. Sort & Collapse/Expand Toolbar
    const toolbar=el(doc,'div','res-toolbar')
    const sortRow=el(doc,'div','res-seg-row')
    sortRow.append(el(doc,'span','res-seg-label',resourcesText('sort.label')))
    for(const [id,lblKey,tipKey] of [
      ['privateMemory','sort.privateMemory','sort.privateMemoryTip'],
      ['cpu','sort.cpu','sort.cpuTip'],
      ['workingSet','sort.workingSet','sort.workingSetTip'],
      ['tree','sort.tree','sort.treeTip'],
    ]){
      const sb=el(doc,'button',`res-seg-btn${state.sortBy===id?' is-active':''}`,resourcesText(lblKey))
      sb.type='button'
      sb.title=resourcesText(tipKey)
      sb.addEventListener('click',()=>{
        state.sortBy=id
        state.page=1
        render()
      })
      sortRow.append(sb)
    }

    const foldActions=el(doc,'div','res-seg-row')
    const allCollapsed=GROUP_ORDER.every(g=>state.collapsedGroups.has(g))
    const foldBtn=el(doc,'button','res-mini-btn',resourcesText(allCollapsed?'group.expandAll':'group.collapseAll'))
    foldBtn.type='button'
    foldBtn.title=resourcesText(allCollapsed?'group.expandAllTip':'group.collapseAllTip')
    foldBtn.addEventListener('click',()=>{
      if(allCollapsed)state.collapsedGroups.clear()
      else for(const g of GROUP_ORDER)state.collapsedGroups.add(g)
      render()
    })
    foldActions.append(foldBtn)
    toolbar.append(sortRow,foldActions)
    container.append(toolbar)

    // 4. Bounded Pagination (50 rows per page, §5)
    const sortedAll=sortProcessRows(classified,state.sortBy)
    const totalPages=Math.max(1,Math.ceil(sortedAll.length/RESOURCES_PAGE_SIZE))
    if(state.page>totalPages)state.page=totalPages
    const startIdx=(state.page-1)*RESOURCES_PAGE_SIZE
    const pageRows=sortedAll.slice(startIdx,startIdx+RESOURCES_PAGE_SIZE)

    for(const gKey of GROUP_ORDER){
      const groupRows=pageRows.filter(r=>r.groupKey===gKey)
      if(!groupRows.length)continue
      const collapsed=state.collapsedGroups.has(gKey)
      const gTitle=resourcesText(`group.${gKey}.title`)
      const gDesc=resourcesText(`group.${gKey}.desc`)

      const memRows=groupRows.filter(r=>Number.isFinite(r.privateWorkingSetBytes??r.privateCommitBytes))
      const groupMem=memRows.length
        ?formatBytesMetric(memRows.reduce((n,r)=>n+(r.privateWorkingSetBytes??r.privateCommitBytes??0),0))
        :resourcesText('metric.unavailable')
      const cpuRows=groupRows.filter(r=>Number.isFinite(r.cpuPercentOfCore))
      const groupCpu=cpuRows.length
        ?formatCpuMetric(cpuRows.reduce((n,r)=>n+r.cpuPercentOfCore,0))
        :resourcesText('row.cpuWaiting')

      const card=el(doc,'section','res-card')
      const toggle=el(doc,'button','res-group-toggle')
      toggle.type='button'
      toggle.setAttribute('aria-expanded',String(!collapsed))
      toggle.title=resourcesText(collapsed?'group.toggleExpandTip':'group.toggleCollapseTip',{
        title:gTitle,
        count:groupRows.length,
        mem:groupMem,
        cpu:groupCpu,
      })

      const left=el(doc,'div','res-group-left')
      left.append(icon(doc,collapsed?'chevronRight':'chevronDown'))
      const titles=el(doc,'div','res-group-titles')
      titles.append(
        el(doc,'span','res-group-title',gTitle),
        el(doc,'span','res-group-desc',gDesc),
      )
      left.append(titles)

      const summary=el(doc,'span','res-group-summary',resourcesText('group.summary',{
        count:groupRows.length,
        mem:groupMem,
        cpu:groupCpu,
      }))
      summary.title=resourcesText('group.summaryTip',{
        title:gTitle,
        count:groupRows.length,
        mem:groupMem,
        cpu:groupCpu,
      })
      toggle.append(left,summary)
      toggle.addEventListener('click',()=>{
        if(collapsed)state.collapsedGroups.delete(gKey)
        else state.collapsedGroups.add(gKey)
        render()
      })
      card.append(toggle)

      if(!collapsed){
        const thead=el(doc,'div','res-table-head')
        for(const [lblKey,tipKey] of [
          ['col.process','col.processTip'],
          ['col.attribution','col.attributionTip'],
          ['col.cpu','col.cpuTip'],
          ['col.privateWs','col.privateWsTip'],
          ['col.workingSet','col.workingSetTip'],
          ['col.action','col.actionTip'],
        ]){
          const th=el(doc,'span',undefined,resourcesText(lblKey))
          th.title=resourcesText(tipKey)
          thead.append(th)
        }
        card.append(thead)

        for(const row of groupRows){
          const expanded=state.expandedProcesses.has(row.processInstance)
          const actionLabel=resourcesText(expanded?'row.actionCollapse':'row.actionExpand')
          const cpuFormatted=formatCpuMetric(row.cpuPercentOfCore)
          const pwsFormatted=formatBytesMetric(row.privateWorkingSetBytes)
          const wsFormatted=formatBytesMetric(row.workingSetBytes)
          const commitFormatted=formatBytesMetric(row.privateCommitBytes)

          const toggleRowDetail=()=>{
            if(state.expandedProcesses.has(row.processInstance)){
              state.expandedProcesses.delete(row.processInstance)
            }else{
              state.expandedProcesses.add(row.processInstance)
            }
            render()
          }

          const item=el(doc,'div','res-proc-item')
          const main=el(doc,'div','res-proc-main')
          main.title=resourcesText('row.mainRowTip',{
            title:row.displayTitle,
            name:row.name,
            pid:row.pid,
            short:row.shortSummary,
            action:actionLabel,
          })
          main.addEventListener('click',toggleRowDetail)

          const nameCell=el(doc,'div','res-proc-name-cell')
          nameCell.dataset.depth=String(Math.min(4,row.depth||0))
          if(row.depth>0){
            nameCell.append(el(doc,'span','res-tree-branch','└─'))
          }
          const titleStack=el(doc,'div','res-proc-title-stack')
          const titleTop=el(doc,'div','res-proc-title-top')
          const humanName=el(doc,'span','res-proc-name',row.displayTitle)
          const pidTag=el(doc,'span','res-proc-pid-tag',`${row.name} · #${row.pid}`)
          pidTag.title=resourcesText('row.pidTagTip',{name:row.name,pid:row.pid,ppid:row.ppid})
          titleTop.append(humanName,pidTag)
          const shortSub=el(doc,'span','res-proc-short',row.shortSummary)
          titleStack.append(titleTop,shortSub)
          nameCell.append(titleStack)

          const roleTone=row.role==='host'?' is-host':(row.groupKey==='self'?' is-self':'')
          const rolePill=el(doc,'span',`res-role-pill${roleTone}`,resourcesText(row.roleKey))
          rolePill.title=resourcesText(row.roleTipKey)

          const cpuCell=el(
            doc,
            'span',
            `res-num-cell${row.cpuPercentOfCore===null?' is-muted':''}`,
            cpuFormatted,
          )
          cpuCell.title=row.cpuPercentOfCore===null
            ?resourcesText('row.cpuCellWaitingTip',{title:row.displayTitle})
            :resourcesText('row.cpuCellTip',{title:row.displayTitle,val:cpuFormatted})

          const pwsCell=el(
            doc,
            'span',
            `res-num-cell${row.privateWorkingSetBytes===null?' is-muted':''}`,
            pwsFormatted,
          )
          pwsCell.title=resourcesText('row.pwsCellTip',{title:row.displayTitle,val:pwsFormatted})

          const wsCell=el(
            doc,
            'span',
            `res-num-cell${row.workingSetBytes===null?' is-muted':''}`,
            wsFormatted,
          )
          wsCell.title=resourcesText('row.wsCellTip',{title:row.displayTitle,val:wsFormatted})

          const detailBtn=el(doc,'button','res-mini-btn',resourcesText(expanded?'row.collapseBtn':'row.expandBtn'))
          detailBtn.type='button'
          detailBtn.setAttribute('aria-expanded',String(expanded))
          detailBtn.title=resourcesText('row.toggleTip',{
            action:actionLabel,
            title:row.displayTitle,
            name:row.name,
            pid:row.pid,
          })
          detailBtn.addEventListener('click',ev=>{
            ev.stopPropagation()
            toggleRowDetail()
          })

          main.append(nameCell,rolePill,cpuCell,pwsCell,wsCell,detailBtn)
          item.append(main)

          if(expanded){
            const detail=el(doc,'div','res-proc-detail')

            const explainBox=el(doc,'div','res-detail-explain')
            explainBox.title=resourcesText('row.explainBoxTip')
            explainBox.append(el(doc,'div','res-detail-explain-title',resourcesText('row.explainHeading')))

            const dutyP=el(doc,'p','res-detail-explain-line')
            dutyP.append(
              el(doc,'span','res-detail-explain-strong',resourcesText('row.explainDutyLabel')),
              el(doc,'span',undefined,row.dutyExplain),
            )
            const lifeP=el(doc,'p','res-detail-explain-line')
            lifeP.append(
              el(doc,'span','res-detail-explain-strong',resourcesText('row.explainLifeLabel')),
              el(doc,'span',undefined,row.lifecycleExplain),
            )
            explainBox.append(dutyP,lifeP)
            detail.append(explainBox)

            const kvGrid=el(doc,'div','res-detail-grid')
            for(const [k,v,tip] of [
              [
                resourcesText('row.detailPid'),
                resourcesText('row.detailPidVal',{name:row.name,pid:row.pid,ppid:row.ppid}),
                resourcesText('row.detailPidTip',{name:row.name,pid:row.pid,ppid:row.ppid}),
              ],
              [
                resourcesText('row.detailPrivateWs'),
                pwsFormatted,
                resourcesText('row.detailPrivateWsTip'),
              ],
              [
                resourcesText('row.detailWorkingSet'),
                wsFormatted,
                resourcesText('row.detailWorkingSetTip'),
              ],
              [
                resourcesText('row.detailPrivateCommit'),
                commitFormatted,
                resourcesText('row.detailPrivateCommitTip'),
              ],
              [
                resourcesText('row.detailCpu'),
                cpuFormatted,
                resourcesText('row.detailCpuTip'),
              ],
              [
                resourcesText('row.detailInstance'),
                resourcesText('row.detailInstanceVal',{
                  instance:row.processInstance,
                  time:formatClockTime(snap.capturedAt),
                }),
                resourcesText('row.detailInstanceTip'),
              ],
            ]){
              const kv=el(doc,'div','res-detail-kv')
              kv.title=tip
              kv.append(el(doc,'span','res-detail-k',k),el(doc,'span','res-detail-v',v))
              kvGrid.append(kv)
            }
            detail.append(kvGrid)
            item.append(detail)
          }
          card.append(item)
        }
      }
      container.append(card)
    }

    if(totalPages>1){
      const pager=el(doc,'div','res-pagination')
      pager.append(el(doc,'span','res-page-info',resourcesText('page.info',{
        page:state.page,
        totalPages,
        total:sortedAll.length,
        pageSize:RESOURCES_PAGE_SIZE,
      })))
      const pBtns=el(doc,'div','res-seg-row')
      const prevBtn=el(doc,'button','res-mini-btn',resourcesText('page.prev'))
      prevBtn.type='button'
      prevBtn.disabled=state.page<=1
      prevBtn.title=state.page<=1?resourcesText('page.prevDisabledTip'):resourcesText('page.prevTip')
      prevBtn.addEventListener('click',()=>{
        if(state.page>1){state.page-=1;render()}
      })
      const nextBtn=el(doc,'button','res-mini-btn',resourcesText('page.next'))
      nextBtn.type='button'
      nextBtn.disabled=state.page>=totalPages
      nextBtn.title=state.page>=totalPages?resourcesText('page.nextDisabledTip'):resourcesText('page.nextTip')
      nextBtn.addEventListener('click',()=>{
        if(state.page<totalPages){state.page+=1;render()}
      })
      pBtns.append(prevBtn,nextBtn)
      pager.append(pBtns)
      container.append(pager)
    }
  }

  function matchesTaskFilter(item){
    if(state.taskFilter==='active'){
      return item.state==='running'||item.state==='queued'||item.state==='waiting_for_approval'
    }
    if(state.taskFilter==='canceling')return item.state==='canceling'
    if(state.taskFilter==='completed')return item.state==='completed'
    if(state.taskFilter==='abnormal'){
      return item.state==='failed'||item.state==='canceled'||item.state==='unknown'
    }
    return true
  }

  function renderTaskBadgeTone(taskState){
    if(taskState==='running'||taskState==='completed')return 'res-badge is-live'
    if(taskState==='queued'||taskState==='canceling'||taskState==='waiting_for_approval')return 'res-badge is-warn'
    if(taskState==='failed'||taskState==='unknown')return 'res-badge is-danger'
    return 'res-badge'
  }

  function renderTasksView(container){
    if(state.taskError){
      const errBox=el(doc,'div','res-alert',state.taskError)
      errBox.setAttribute('role','alert')
      container.append(errBox)
    }

    if(state.unavailableCapabilities.length>0){
      container.append(el(doc,'div','res-alert is-warn',resourcesText('task.unavailableBanner',{
        list:state.unavailableCapabilities.join(', '),
      })))
    }

    const zeroBar=el(doc,'div','res-note-bar',resourcesText('task.zeroWakeupHint'))
    zeroBar.title=resourcesText('task.zeroWakeupHintTip')
    container.append(zeroBar)

    // Filter Toolbar
    const toolbar=el(doc,'div','res-toolbar')
    const filterRow=el(doc,'div','res-seg-row')
    filterRow.append(el(doc,'span','res-seg-label',resourcesText('task.filterLabel')))
    for(const [id,lblKey,tipKey] of [
      ['all','task.filter.all','task.filter.allTip'],
      ['active','task.filter.active','task.filter.activeTip'],
      ['canceling','task.filter.canceling','task.filter.cancelingTip'],
      ['completed','task.filter.completed','task.filter.completedTip'],
      ['abnormal','task.filter.abnormal','task.filter.abnormalTip'],
    ]){
      const fb=el(doc,'button',`res-seg-btn${state.taskFilter===id?' is-active':''}`,resourcesText(lblKey))
      fb.type='button'
      fb.title=resourcesText(tipKey)
      fb.addEventListener('click',()=>{
        state.taskFilter=id
        render()
      })
      filterRow.append(fb)
    }
    toolbar.append(filterRow)
    container.append(toolbar)

    if(state.sourcesLoaded&&state.sources.length===0){
      const empty=el(doc,'section','res-card res-empty-card')
      empty.append(
        el(doc,'h3','res-empty-title',resourcesText('task.noSourcesTitle')),
        el(doc,'p','res-empty-desc',resourcesText('task.noSourcesDesc')),
      )
      container.append(empty)
      return
    }

    const listWrap=el(doc,'div','res-source-list')
    for(const src of state.sources){
      const key=sourceKeyOf(src)
      const entry=state.tasksBySource.get(key)||{loaded:false,loading:false,items:[],nextCursor:null,error:''}
      const displayTitle=friendlySourceTitle(src)
      const card=el(doc,'section','res-source-card')

      const head=el(doc,'div','res-source-head')
      const meta=el(doc,'div','res-source-meta')
      const titleRow=el(doc,'div','res-source-title-row')
      titleRow.append(el(doc,'h3','res-source-title',displayTitle))
      const capLabel=src.capability==='service:runner'
        ?resourcesText('source.cap.runner')
        :resourcesText('source.cap.job')
      const scopeLabel=resourcesText(`source.scope.${src.scope}`)
      const capBadge=el(doc,'span','res-badge',`${capLabel} · ${scopeLabel}`)
      capBadge.title=resourcesText('source.capBadgeTip',{cap:capLabel,scope:scopeLabel})
      titleRow.append(capBadge)
      if(src.actions?.cancel){
        const cb=el(doc,'span','res-badge is-live',resourcesText('source.supportCancel'))
        cb.title=resourcesText('source.supportCancelTip')
        titleRow.append(cb)
      }
      if(src.actions?.retry){
        const rb=el(doc,'span','res-badge is-live',resourcesText('source.supportRetry'))
        rb.title=resourcesText('source.supportRetryTip')
        titleRow.append(rb)
      }
      if(!src.actions?.cancel&&!src.actions?.retry){
        const rob=el(doc,'span','res-badge',resourcesText('source.readOnly'))
        rob.title=resourcesText('source.readOnlyTip')
        titleRow.append(rob)
      }
      const pkgLine=el(doc,'span','res-source-pkg',`${src.packageId}@${src.version} · ${src.contributionId}`)
      pkgLine.title=resourcesText('source.pkgLineTip',{pkg:src.packageId,ver:src.version,cid:src.contributionId})
      meta.append(titleRow,pkgLine)

      const acts=el(doc,'div','res-source-actions')
      const needsScope=src.scope!=='user'
      const scopeVal=(state.scopeDrafts.get(key)||'').trim()
      if(needsScope){
        const sInput=el(doc,'input','res-input')
        sInput.type='text'
        sInput.value=state.scopeDrafts.get(key)||''
        sInput.placeholder=resourcesText('source.scopeInputPlaceholder',{scope:scopeLabel})
        sInput.title=resourcesText('source.scopeInputTip')
        sInput.addEventListener('input',()=>{
          state.scopeDrafts.set(key,sInput.value)
          qBtn.disabled=entry.loading||!sInput.value.trim()
          qBtn.title=!sInput.value.trim()
            ?resourcesText('source.queryScopeMissingTip')
            :resourcesText('source.queryTip',{title:displayTitle})
        })
        acts.append(sInput)
      }

      const qBtn=el(doc,'button',`res-btn${entry.loaded?'':' is-primary'}`)
      qBtn.type='button'
      qBtn.disabled=entry.loading||(needsScope&&!scopeVal)
      qBtn.title=entry.loading
        ?resourcesText('source.queryBusyTip',{title:displayTitle})
        :(needsScope&&!scopeVal
            ?resourcesText('source.queryScopeMissingTip')
            :resourcesText('source.queryTip',{title:displayTitle}))
      qBtn.append(
        icon(doc,'refresh'),
        el(doc,'span',undefined,resourcesText(entry.loaded?'source.refreshBtn':'source.queryBtn')),
      )
      qBtn.addEventListener('click',()=>{
        void querySourceTasks(src,{append:false})
      })
      acts.append(qBtn)
      head.append(meta,acts)
      card.append(head)

      if(entry.error){
        const sErr=el(doc,'div','res-alert',entry.error)
        sErr.setAttribute('role','alert')
        card.append(sErr)
      }

      if(!entry.loaded){
        card.append(el(doc,'p','res-empty-desc',resourcesText('source.unqueriedHint')))
      }else if(entry.items.length===0){
        card.append(el(doc,'p','res-empty-desc',resourcesText('source.verifiedEmpty')))
      }else{
        const visibleItems=entry.items.filter(matchesTaskFilter)
        if(visibleItems.length===0){
          card.append(el(doc,'p','res-empty-desc',resourcesText('source.filteredEmpty',{total:entry.items.length})))
        }else{
          const tList=el(doc,'div','res-task-list')
          for(const item of visibleItems){
            const tBox=el(doc,'div','res-task-item')
            const top=el(doc,'div','res-task-top')
            const titleWrap=el(doc,'div','res-task-title-wrap')
            const kindKey=`task.kind.${item.kind}`
            const kindText=RESOURCES_LOCALE_AVAILABLE(kindKey)
              ?resourcesText(kindKey)
              :resourcesText('task.kind.fallback',{kind:item.kind})
            const kindSpan=el(doc,'span','res-task-kind',kindText)
            kindSpan.title=resourcesText('task.kindTip',{label:kindText,kind:item.kind,source:displayTitle})
            const stateLabelText=resourcesText(`task.state.${item.state}`)
            const stateSpan=el(doc,'span',renderTaskBadgeTone(item.state),stateLabelText)
            stateSpan.title=resourcesText('task.stateTip',{state:stateLabelText,rev:item.revision})
            titleWrap.append(kindSpan,stateSpan)

            const rowBtns=el(doc,'div','res-seg-row')
            if(item.state==='unknown'||item.state==='canceling'){
              const vBtn=el(doc,'button','res-mini-btn',resourcesText('task.verifyBtn'))
              vBtn.type='button'
              vBtn.disabled=entry.loading
              vBtn.title=resourcesText('task.verifyBtnTip')
              vBtn.addEventListener('click',()=>{
                void querySourceTasks(src,{append:false})
              })
              rowBtns.append(vBtn)
            }
            if(item.actions?.cancel){
              const cBtn=el(doc,'button','res-mini-btn is-danger',resourcesText('task.cancelOpenBtn'))
              cBtn.type='button'
              cBtn.disabled=Boolean(state.actingTaskId)
              cBtn.title=resourcesText('task.cancelOpenTip',{title:displayTitle})
              cBtn.addEventListener('click',()=>{
                transientTokenDraft=''
                state.activeAuthBox={sourceKey:key,taskId:item.id,revision:item.revision,action:'cancel'}
                render()
              })
              rowBtns.append(cBtn)
            }
            if(item.actions?.retry){
              const rBtn=el(doc,'button','res-mini-btn',resourcesText('task.retryOpenBtn'))
              rBtn.type='button'
              rBtn.disabled=Boolean(state.actingTaskId)
              rBtn.title=resourcesText('task.retryOpenTip',{title:displayTitle})
              rBtn.addEventListener('click',()=>{
                transientTokenDraft=''
                state.activeAuthBox={sourceKey:key,taskId:item.id,revision:item.revision,action:'retry'}
                render()
              })
              rowBtns.append(rBtn)
            }
            top.append(titleWrap,rowBtns)
            tBox.append(top)

            const metaDuration=formatDurationMs(item.startedAt,item.finishedAt)
            const metaStart=formatClockTime(item.startedAt)
            const metaEl=el(doc,'div','res-task-meta',resourcesText('task.metaLine',{
              id:item.id,
              rev:item.revision,
              start:metaStart,
              duration:metaDuration,
            }))
            metaEl.title=resourcesText('task.metaLineTip',{
              id:item.id,
              rev:item.revision,
              start:metaStart,
              duration:metaDuration,
            })
            tBox.append(metaEl)

            if(item.progress){
              const pWrap=el(doc,'div','res-progress-wrap')
              const pHead=el(doc,'div','res-progress-head')
              const phaseKey=`task.phase.${item.progress.phase}`
              const phaseText=RESOURCES_LOCALE_AVAILABLE(phaseKey)
                ?resourcesText(phaseKey)
                :resourcesText('task.phase.fallback',{phase:item.progress.phase})
              let byteText=''
              let pct=null
              if(Number.isFinite(item.progress.bytesDone)){
                if(Number.isFinite(item.progress.bytesTotal)&&item.progress.bytesTotal>0){
                  pct=Math.min(100,Math.max(0,Math.round((item.progress.bytesDone/item.progress.bytesTotal)*100)))
                  byteText=`${formatBytesMetric(item.progress.bytesDone)} / ${formatBytesMetric(item.progress.bytesTotal)} (${pct}%)`
                }else{
                  byteText=formatBytesMetric(item.progress.bytesDone)
                }
              }
              pWrap.title=resourcesText('task.progressTip',{phase:phaseText,bytes:byteText?`· ${byteText}`:''})
              pHead.append(el(doc,'span',undefined,phaseText),el(doc,'span',undefined,byteText))
              const bar=el(doc,'progress','res-progress')
              bar.max=100
              if(pct!==null)bar.value=pct
              pWrap.append(pHead,bar)
              tBox.append(pWrap)
            }

            if(item.errorCode){
              const errMeta=el(doc,'div','res-task-meta',resourcesText('task.errorLine',{code:item.errorCode}))
              errMeta.title=resourcesText('task.errorLineTip',{code:item.errorCode})
              tBox.append(errMeta)
            }
            if(item.state==='waiting_for_approval'){
              tBox.append(el(doc,'div','res-note-bar',resourcesText('task.approvalHint')))
            }else if(item.state==='unknown'){
              tBox.append(el(doc,'div','res-alert is-warn',resourcesText('task.unknownHint')))
            }else if(item.state==='canceling'){
              tBox.append(el(doc,'div','res-note-bar',resourcesText('task.cancelingHint')))
            }

            const auth=state.activeAuthBox
            if(auth&&auth.sourceKey===key&&auth.taskId===item.id){
              const authBox=el(doc,'div','res-auth-box')
              const guideRow=el(doc,'p','res-auth-guide',resourcesText('task.authGuide',{title:displayTitle}))
              const ctrlRow=el(doc,'div','res-auth-controls')

              const tokInput=el(doc,'input','res-input')
              tokInput.type='password'
              tokInput.autocomplete='off'
              tokInput.placeholder=resourcesText('task.authPlaceholder')
              tokInput.title=resourcesText('task.authInputTip')

              const isCancel=auth.action==='cancel'
              const confirmBtn=el(
                doc,
                'button',
                `res-btn ${isCancel?'is-danger':'is-primary'}`,
                resourcesText(isCancel?'task.authConfirmCancel':'task.authConfirmRetry'),
              )
              confirmBtn.type='button'
              confirmBtn.disabled=!transientTokenDraft.trim()||Boolean(state.actingTaskId)
              confirmBtn.title=!transientTokenDraft.trim()
                ?resourcesText('task.authTokenEmptyTip')
                :resourcesText(isCancel?'task.authConfirmCancelTip':'task.authConfirmRetryTip',{rev:item.revision})

              tokInput.addEventListener('input',()=>{
                transientTokenDraft=tokInput.value
                const hasTok=Boolean(transientTokenDraft.trim())
                confirmBtn.disabled=!hasTok||Boolean(state.actingTaskId)
                confirmBtn.title=!hasTok
                  ?resourcesText('task.authTokenEmptyTip')
                  :resourcesText(isCancel?'task.authConfirmCancelTip':'task.authConfirmRetryTip',{rev:item.revision})
              })

              confirmBtn.addEventListener('click',()=>{
                void executeAuthorizedTaskAction(src,item,auth.action)
              })

              const closeBtn=el(doc,'button','res-mini-btn',resourcesText('task.authClose'))
              closeBtn.type='button'
              closeBtn.title=resourcesText('task.authCloseTip')
              closeBtn.addEventListener('click',()=>{
                clearTransientAuth()
                render()
              })

              ctrlRow.append(tokInput,confirmBtn,closeBtn)
              authBox.append(guideRow,ctrlRow)
              tBox.append(authBox)
            }

            tList.append(tBox)
          }
          card.append(tList)
        }

        if(entry.nextCursor){
          const moreRow=el(doc,'div','res-seg-row')
          const moreBtn=el(doc,'button','res-mini-btn',resourcesText('source.loadMore'))
          moreBtn.type='button'
          moreBtn.disabled=entry.loading
          moreBtn.title=resourcesText('source.loadMoreTip',{title:displayTitle})
          moreBtn.addEventListener('click',()=>{
            void querySourceTasks(src,{append:true})
          })
          moreRow.append(moreBtn)
          card.append(moreRow)
        }
      }

      listWrap.append(card)
    }
    container.append(listWrap)
  }

  function render(){
    if(disposed)return
    // Preserve active auth input focus if user is typing/pasting a one-time token
    if(state.tab==='tasks'&&state.activeAuthBox&&doc.activeElement?.tagName==='INPUT'&&shell.contains(doc.activeElement)){
      return
    }
    const wasTipVisible=!tooltipEl.hidden&&Boolean(activeTipTarget)
    const remainingDelayMs=!wasTipVisible&&tipTimer&&tipDueAt>0
      ?Math.max(30,tipDueAt-Date.now())
      :null
    hideTip()
    bodyWrap.replaceChildren()
    bodyWrap.append(renderHeader())
    if(state.tab==='resources'){
      renderResourcesView(bodyWrap)
    }else{
      renderTasksView(bodyWrap)
    }
    if(pointerInsideShell&&lastPointerX>=0&&lastPointerY>=0&&!pointerPressed){
      const underCursor=doc.elementFromPoint(lastPointerX,lastPointerY)?.closest?.('[title],[data-held-title]')
      if(underCursor&&bodyWrap.contains(underCursor)){
        if(wasTipVisible){
          scheduleTip(underCursor,0)
        }else if(remainingDelayMs!==null){
          scheduleTip(underCursor,remainingDelayMs)
        }
      }
    }
  }

  function handleVisibilityChange(){
    if(disposed)return
    if(isSamplingAllowed()){
      if(!sampleTimer&&!inFlightSnapshot){
        const gen=++sampleGeneration
        void captureSnapshot({manual:false,gen})
      }
    }else{
      stopSamplingLoop(true)
    }
  }

  doc.addEventListener('visibilitychange',handleVisibilityChange)

  const unsubLocale=subscribeResourcesLocale(()=>render())

  render()
  try{
    state.describe=await host.callSelf('resources.v1.describe',null)
  }catch(err){
    const code=extractErrorCode(err)
    if(!disposed&&!isBenignDisposeError(code)){
      state.staleError=resourcesText('res.err.generic',{code,time:resourcesText('honesty.never')})
    }
  }
  if(!disposed){
    render()
    if(isSamplingAllowed()){
      const gen=++sampleGeneration
      void captureSnapshot({manual:false,gen})
    }
  }

  return ()=>{
    disposed=true
    clearTransientAuth()
    hideTip()
    clearTimeout(sampleTimer)
    clearTimeout(cancelingFollowTimer)
    clearTimeout(toastTimer)
    doc.removeEventListener('visibilitychange',handleVisibilityChange)
    win?.removeEventListener('pointerup',releasePointerPress)
    win?.removeEventListener('pointercancel',releasePointerPress)
    unsubLocale()
    void host.callSelf('resources.v1.release',null).catch(()=>{})
  }
}
