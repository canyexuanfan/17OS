import {HOST_CONTRIBUTION} from '../sdk/host-contribution.mjs'
import {PAGE_CONTRACT_VERSION} from '../sdk/plugin-page-contracts.mjs'
import {convText} from './ui-text.mjs'

export const CONVERSATION_PACKAGE='shiqi.conversation'

export const DRAFT_PAGE_SIZE=50
export const MAX_PAGE_LIMIT=100
export const MAX_PENDING_DRAFTS=100
export const MAX_TITLE_BYTES=256
export const MAX_TEXT_BYTES=262_144
export const MAX_MODEL_BYTES=128
export const MAX_REASONING_BYTES=32
export const MAX_QUERY_BYTES=256
export const MAX_ATTACHMENT_NAME_BYTES=1024
export const MAX_ATTACHMENT_PATH_BYTES=4096
export const MAX_CONTEXT_BYTES=16_000
export const MAX_ATTACHMENTS=20
export const MAX_VIEW_STATE_KEYS=64
export const MAX_EVENTS_PER_TASK=10_000
export const MAX_COMMAND_TEXT_CHARS=50_000
export const AGENT_NOTIFICATION_PAGE_SIZE=50

export const SURFACES=Object.freeze(['agent','ide','create'])
export const REASONING_MODES=Object.freeze(['Balanced','Faster','Smarter'])
export const TIMELINE_DENSITIES=Object.freeze(['Focus','Standard','Detailed','Trace'])
export const CONTENT_WIDTH_MODES=Object.freeze(['compact','comfortable','wide'])
export const COLLABORATION_MODES=Object.freeze([
  Object.freeze({
    id:'code',
    get label(){return convText('collab.code.label')},
    get hint(){return convText('collab.code.hint')},
  }),
  Object.freeze({
    id:'plan',
    get label(){return convText('collab.plan.label')},
    get hint(){return convText('collab.plan.hint')},
  }),
  Object.freeze({
    id:'ask',
    get label(){return convText('collab.ask.label')},
    get hint(){return convText('collab.ask.hint')},
  }),
])

/**
 * Disambiguates duplicate project folder names using minimal distinguishing parent segments
 * (ported from DeepSeek Harness `ui-workspace/src/client/path-suffix.ts`).
 */
export function distinguishingPathSuffixes(projects){
  const list=Array.isArray(projects)?projects:[]
  const byName=new Map()
  for(const p of list){
    if(!p?.id)continue
    const key=String(p.name||'').trim().toLowerCase()
    const arr=byName.get(key)||[]
    arr.push(p)
    byName.set(key,arr)
  }
  const result=new Map()
  for(const group of byName.values()){
    if(group.length<=1)continue
    const splitMap=new Map()
    for(const p of group){
      const segs=String(p.path||'').replace(/\\/g,'/').split('/').filter(Boolean)
      splitMap.set(p.id,segs.slice(0,-1))
    }
    for(const p of group){
      const parents=splitMap.get(p.id)||[]
      if(!parents.length)continue
      let depth=1
      while(depth<parents.length){
        const candidate=parents.slice(-depth).join('/')
        const clash=group.some(other=>other.id!==p.id&&(splitMap.get(other.id)||[]).slice(-depth).join('/')===candidate)
        if(!clash)break
        depth+=1
      }
      result.set(p.id,parents.slice(-depth).join('/'))
    }
  }
  return result
}

export function classifyTimeBucket(isoOrMs,nowMs=Date.now()){
  const ts=typeof isoOrMs==='number'?isoOrMs:Date.parse(String(isoOrMs||''))
  if(!Number.isFinite(ts))return 'older'
  const now=new Date(nowMs)
  const todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime()
  const dayMs=86_400_000
  if(ts>=todayStart)return 'today'
  if(ts>=todayStart-dayMs)return 'yesterday'
  if(ts>=todayStart-7*dayMs)return 'week'
  if(ts>=todayStart-30*dayMs)return 'month'
  return 'older'
}
export const MODEL_ROUTING_STRATEGIES=Object.freeze([
  Object.freeze({
    id:'Auto',
    get label(){return convText('routing.auto.label')},
    get hint(){return convText('routing.auto.hint')},
  }),
  Object.freeze({
    id:'Preferred',
    get label(){return convText('routing.preferred.label')},
    get hint(){return convText('routing.preferred.hint')},
  }),
  Object.freeze({
    id:'Locked',
    get label(){return convText('routing.locked.label')},
    get hint(){return convText('routing.locked.hint')},
  }),
])

/**
 * Full Permission Presets ported from F-drive (`Prd.md` §7.4 + `实施方案` §输入控制与权限)
 * and DeepSeek Harness `@deepseek-ai/dsh-client-ui-permission-presets`.
 */
export const PERMISSION_PRESETS=Object.freeze([
  Object.freeze({
    id:'read-only',
    get label(){return convText('perm.read-only.label')},
    get enLabel(){return convText('perm.read-only.en')},
    get hint(){return convText('perm.read-only.hint')},
  }),
  Object.freeze({
    id:'supervised',
    get label(){return convText('perm.supervised.label')},
    get enLabel(){return convText('perm.supervised.en')},
    get hint(){return convText('perm.supervised.hint')},
  }),
  Object.freeze({
    id:'workspace-write',
    get label(){return convText('perm.workspace-write.label')},
    get enLabel(){return convText('perm.workspace-write.en')},
    get hint(){return convText('perm.workspace-write.hint')},
  }),
  Object.freeze({
    id:'auto-review',
    get label(){return convText('perm.auto-review.label')},
    get enLabel(){return convText('perm.auto-review.en')},
    get badge(){return convText('perm.auto-review.badge')},
    requiresConfirm:true,
    get confirmTitle(){return convText('perm.auto-review.confirmTitle')},
    get confirmMessage(){return convText('perm.auto-review.confirmMessage')},
    get hint(){return convText('perm.auto-review.hint')},
  }),
  Object.freeze({
    id:'full-access',
    get label(){return convText('perm.full-access.label')},
    get enLabel(){return convText('perm.full-access.en')},
    requiresConfirm:true,
    requiresConnectedAgent:true,
    get confirmTitle(){return convText('perm.full-access.confirmTitle')},
    get confirmMessage(){return convText('perm.full-access.confirmMessage')},
    get hint(){return convText('perm.full-access.hint')},
  }),
  Object.freeze({
    id:'draft-only',
    get label(){return convText('perm.draft-only.label')},
    get enLabel(){return convText('perm.draft-only.en')},
    blocksExecution:true,
    get hint(){return convText('perm.draft-only.hint')},
  }),
])

export const RUN_STATES=Object.freeze([
  'idle','queued','running','waiting_approval','succeeded','failed',
  'cancelling','cancelled','recovering','unknown_outcome','offline',
])
export const EVENT_KINDS=Object.freeze([
  'user','assistant','reasoning','plan','tool','test','diff','approval','result','artifact','handoff','error','checkpoint',
])
export const READING_EVENT_KINDS=new Set(['user','assistant','result','approval','handoff','error'])
/** Process steps that fold into a turn summary once the turn completes (DSH ui-chat process folding). */
export const PROCESS_EVENT_KINDS=new Set(['reasoning','plan','tool','test','diff','checkpoint','handoff'])

/** Compact elapsed formatter modelled on Codex `fmt_elapsed_compact`: 340ms / 42s / 1m 05s / 1h 02m 03s. */
export function formatElapsed(ms,{subSecond=true}={}){
  const n=Math.max(0,Number(ms)||0)
  if(subSecond&&n>0&&n<1000)return `${Math.round(n)}ms`
  const total=Math.floor(n/1000)
  const h=Math.floor(total/3600),m=Math.floor((total%3600)/60),s=total%60
  if(h>0)return `${h}h ${String(m).padStart(2,'0')}m ${String(s).padStart(2,'0')}s`
  if(m>0)return `${m}m ${String(s).padStart(2,'0')}s`
  return `${s}s`
}

/**
 * Groups a flat event log into turns. A turn starts at each `user` event (events before the
 * first user message form a leading turn). Each turn reports its process steps, replies and
 * gates so the view can fold completed process groups while keeping replies visible.
 */
export function groupTimelineTurns(events){
  const turns=[]
  let current=null
  const open=(user)=>{
    current={id:user?`turn:${user.id}`:`turn:lead:${turns.length}`,user,items:[],processCount:0,replyCount:0,hasPendingGate:false,durationMs:0,startTs:user?.timestamp||null,endTs:user?.timestamp||null}
    turns.push(current)
  }
  for(const ev of Array.isArray(events)?events:[]){
    if(ev.kind==='user'){open(ev);continue}
    if(!current)open(null)
    current.items.push(ev)
    if(PROCESS_EVENT_KINDS.has(ev.kind))current.processCount+=1
    if(ev.kind==='assistant'||ev.kind==='result'||ev.kind==='artifact')current.replyCount+=1
    if((ev.kind==='approval'&&ev.request&&!ev.request.stale)||ev.status==='unknown_outcome')current.hasPendingGate=true
    current.durationMs+=Number(ev.durationMs)||0
    if(ev.timestamp)current.endTs=ev.timestamp
  }
  for(const t of turns){
    const a=Date.parse(t.startTs||''),b=Date.parse(t.endTs||'')
    t.wallMs=Number.isFinite(a)&&Number.isFinite(b)&&b>=a?b-a:0
  }
  return turns
}

export const STATE_LABELS=Object.freeze({
  get idle(){return convText('state.idle')},
  get queued(){return convText('state.queued')},
  get running(){return convText('state.running')},
  get waiting_approval(){return convText('state.waiting_approval')},
  get succeeded(){return convText('state.succeeded')},
  get failed(){return convText('state.failed')},
  get cancelling(){return convText('state.cancelling')},
  get cancelled(){return convText('state.cancelled')},
  get recovering(){return convText('state.recovering')},
  get unknown_outcome(){return convText('state.unknown_outcome')},
  get offline(){return convText('state.offline')},
})

export function formatAgentShortName(agentId,fallbackTitle=''){
  const title=String(fallbackTitle||'').trim()
  if(title)return title.replace(/\s*\(.*\)$/,'').trim()||title
  const raw=String(agentId||'').trim()
  if(!raw)return ''
  return raw.replace(/^(?:shiqi\.agent-|shiqi\.harness\.|agent\.)/,'')||raw
}

export const UNKNOWN_AGENT_COMMAND_REASON=convText('reason.unknownOutcome')
export const DRAFT_ONLY_BLOCK_REASON=convText('reason.draftOnly')
export const AGENT_UNAVAILABLE_COMMAND_REASON=convText('reason.agentUnavailable')

export const SESSION_METHODS=Object.freeze([
  'drafts.list','drafts.get','drafts.resolve','drafts.save','drafts.remove','drafts.fork',
  'projects.list','projects.add','projects.update','workspaces.open',
  'conversation.snapshot','conversation.command','conversation.handoff','conversation.markRead',
  'conversation.rewindAndSend','conversation.importSession','conversation.searchContent',
  'preferences.get','preferences.update',
])

const UUID_V4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SAFE_ID=/^[A-Za-z0-9._:-]{1,100}$/
const encoder=new TextEncoder()

export const utf8Bytes=value=>encoder.encode(String(value)).byteLength
export const validLocalName=value=>typeof value==='string'&&value.trim().length>0&&utf8Bytes(value.trim())<=MAX_TITLE_BYTES

export function utf8Prefix(value,limit){
  let prefix='',bytes=0
  for(const ch of String(value)){
    const len=utf8Bytes(ch)
    if(bytes+len>limit)break
    prefix+=ch
    bytes+=len
  }
  return prefix
}

export function isPlainObject(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const proto=Object.getPrototypeOf(value)
  return proto===null||proto===Object.prototype
}

export function isJsonValue(value,depth=0){
  if(depth>24)return false
  if(value===null||typeof value==='string'||typeof value==='boolean')return true
  if(typeof value==='number')return Number.isFinite(value)
  if(Array.isArray(value))return value.every(item=>isJsonValue(item,depth+1))
  if(!isPlainObject(value))return false
  return Object.values(value).every(item=>isJsonValue(item,depth+1))
}

export function validUuidV4(value){
  return typeof value==='string'&&UUID_V4.test(value)
}

export function validConversationId(value){
  return typeof value==='string'&&SAFE_ID.test(value)
}

export function contextAttachment(content,id=crypto.randomUUID()){
  if(typeof content!=='string'||!content.trim()||utf8Bytes(content)>MAX_CONTEXT_BYTES){
    throw Error(convText('att.errContextInvalid'))
  }
  const normalized=content.trim().replace(/\s+/g,' ')
  const summary=utf8Prefix(normalized,120)
  return {
    id,
    kind:'context',
    name:summary+(summary===normalized?'':'…'),
    content,
  }
}

export function fileAttachment({name,path,kind='file',id=crypto.randomUUID()}){
  const cleanName=String(name||'').trim()
  const cleanPath=path!==undefined?String(path):cleanName
  const resolvedKind=kind==='image'?'image':'file'
  const item={
    id,
    kind:resolvedKind,
    name:cleanName,
    ...(cleanPath?{path:cleanPath}:{}),
  }
  if(!validAttachment(item)){
    throw Error(convText('att.errFileInvalid'))
  }
  return item
}

export function validAttachment(value){
  if(!isPlainObject(value))return false
  const keys=Object.keys(value)
  if(!keys.every(k=>['id','name','path','kind','content'].includes(k)))return false
  if(typeof value.id!=='string'||!value.id.trim()||utf8Bytes(value.id)>128)return false
  if(typeof value.name!=='string'||!value.name.trim()||utf8Bytes(value.name)>MAX_ATTACHMENT_NAME_BYTES)return false
  if(!['file','image','context'].includes(value.kind))return false
  if(value.path!==undefined&&(typeof value.path!=='string'||utf8Bytes(value.path)>MAX_ATTACHMENT_PATH_BYTES))return false
  if(value.content!==undefined&&(value.kind!=='context'||typeof value.content!=='string'||utf8Bytes(value.content)>MAX_CONTEXT_BYTES))return false
  return true
}

export function emptyDraft({
  projectId,
  agentId='',
  model='',
  reasoning='',
  surface='agent',
  title=convText('draft.defaultTitle'),
  viewState={},
}={}){
  return {
    id:`unsaved-${crypto.randomUUID()}`,
    revision:0,
    title,
    text:'',
    ...(projectId?{projectId}:{}),
    agentId,
    model,
    reasoning,
    pinned:false,
    archived:false,
    surface,
    updatedAt:new Date().toISOString(),
    attachments:[],
    viewState:isPlainObject(viewState)?{...viewState}:{},
  }
}

export function draftSummary(draft,meta){
  return {
    ...draft,
    text:'',
    attachments:[],
    viewState:{},
    summary:true,
    ...(meta?{statusMeta:meta}:{}),
  }
}

export const catalogDefaults=Object.freeze({
  navigation:Object.freeze({archived:false,pinned:false}),
  pinned:Object.freeze({archived:false,pinned:true}),
  search:Object.freeze({}),
  archive:Object.freeze({archived:true}),
})

export function matchesDraftQuery(draft,query={}){
  if(query.archived!==undefined&&draft.archived!==query.archived)return false
  if(query.pinned!==undefined&&draft.pinned!==query.pinned)return false
  if(query.projectId!==undefined&&draft.projectId!==query.projectId)return false
  if(query.agentId!==undefined&&draft.agentId!==query.agentId)return false
  if(query.query){
    const needle=String(query.query).trim().toLowerCase()
    if(needle){
      const hay=`${draft.title||''}\n${formatAgentShortName(draft.agentId)}\n${draft.model||''}`.toLowerCase()
      if(!hay.includes(needle))return false
    }
  }
  return true
}

export function validateDraftPayload(draft){
  if(!isPlainObject(draft))return convText('validate.mustBeObject')
  const allowed=new Set([
    'id','revision','title','text','projectId','agentId','model','reasoning',
    'pinned','archived','surface','updatedAt','attachments','viewState','summary','statusMeta',
  ])
  if(Object.keys(draft).some(k=>!allowed.has(k)))return convText('validate.unknownField')
  if(typeof draft.id!=='string'||(draft.id!==''&&!validConversationId(draft.id)))return convText('validate.invalidId')
  if(!Number.isSafeInteger(draft.revision)||draft.revision<0)return convText('validate.invalidRevision')
  if(typeof draft.title!=='string'||!draft.title.trim()||utf8Bytes(draft.title)>MAX_TITLE_BYTES)return convText('validate.invalidTitle')
  if(typeof draft.text!=='string'||utf8Bytes(draft.text)>MAX_TEXT_BYTES)return convText('validate.textTooLong')
  if(draft.projectId!==undefined&&draft.projectId!==null&&(typeof draft.projectId!=='string'||utf8Bytes(draft.projectId)>128))return convText('validate.invalidProjectId')
  if(draft.agentId!==undefined&&(typeof draft.agentId!=='string'||utf8Bytes(draft.agentId)>128))return convText('validate.invalidAgentId')
  if(typeof draft.model!=='string'||utf8Bytes(draft.model)>MAX_MODEL_BYTES)return convText('validate.invalidModel')
  if(typeof draft.reasoning!=='string'||utf8Bytes(draft.reasoning)>MAX_REASONING_BYTES)return convText('validate.invalidReasoning')
  if(typeof draft.pinned!=='boolean'||typeof draft.archived!=='boolean')return convText('validate.invalidFlags')
  if(!SURFACES.includes(draft.surface))return convText('validate.invalidSurface')
  if(!Array.isArray(draft.attachments)||draft.attachments.length>MAX_ATTACHMENTS||!Array.prototype.every.call(draft.attachments,validAttachment)){
    return convText('validate.invalidAttachments')
  }
  if(!isPlainObject(draft.viewState)||Object.keys(draft.viewState).length>MAX_VIEW_STATE_KEYS||!isJsonValue(draft.viewState)){
    return convText('validate.invalidViewState')
  }
  return null
}

export function unchangedDraftPatch(base,patch){
  let remaining=4096
  const same=(left,right,depth)=>{
    if(--remaining<0||depth>32)return false
    if(left===right)return true
    if(!left||!right||typeof left!=='object'||typeof right!=='object')return false
    const leftArr=Array.isArray(left),rightArr=Array.isArray(right)
    if(leftArr!==rightArr||(leftArr&&left.length!==right.length))return false
    if(!leftArr&&(!isPlainObject(left)||!isPlainObject(right)))return false
    const keys=Object.keys(left)
    if(keys.length>remaining||keys.length!==Object.keys(right).length)return false
    return keys.every(k=>Object.hasOwn(right,k)&&same(left[k],right[k],depth+1))
  }
  return Object.keys(patch).every(k=>same(base[k],patch[k],0))
}

export function initialConversationSnapshot(taskId,canExecute=false,activeAgentId=''){
  return {
    taskId,
    cursor:0,
    state:'idle',
    activeAgentId,
    unread:false,
    events:[],
    canExecute,
    ...(canExecute?{}:{unavailableReason:convText('reason.agentUnavailable')}),
  }
}

/** Reversible timeline density filter ported from F-drive Timeline.tsx. */
export function timelinePresentationEvents(events,density='Standard'){
  if(!Array.isArray(events))return []
  if(density==='Detailed'||density==='Trace')return events
  if(density==='Focus'){
    return events.filter(ev=>
      ev.kind!=='diff'&&
      !((ev.kind==='tool'||ev.kind==='test')&&ev.status==='succeeded'&&!ev.request&&!ev.artifact&&!ev.files?.length)
    )
  }
  return events
}

/**
 * Concrete model options resolver: strictly lists concrete models supplied by installed
 * plugins (`provider:model-routing` or `provider:agent`), never fabricating a fake `Auto`
 * entry or hardcoded vendor preset catalog. Preserves an explicit concrete `currentModel`
 * as `retained: true` if that provider was temporarily disabled.
 */
export function resolveTaskModelOptions(catalogModels=[],currentModel=''){
  const seen=new Set()
  const deduped=[]
  for(const m of Array.isArray(catalogModels)?catalogModels:[]){
    if(!m||!m.id||m.id==='Auto'||seen.has(m.id))continue
    seen.add(m.id)
    deduped.push(m)
  }
  const cleanCurrent=typeof currentModel==='string'?currentModel.trim():''
  if(cleanCurrent&&cleanCurrent!=='Auto'&&!seen.has(cleanCurrent)){
    deduped.unshift({
      id:cleanCurrent,
      label:cleanCurrent,
      description:convText('model.retained.desc'),
      selectable:true,
      retained:true,
    })
  }
  return deduped
}

export function agentCommandBlockReason(snapshot,event,draft){
  if(draft?.viewState?.permissionMode==='draft-only'){
    return convText('reason.draftOnly')
  }
  if(!snapshot)return convText('reason.agentUnavailable')
  if(
    snapshot.state==='unknown_outcome'||
    event?.status==='unknown_outcome'||
    snapshot.events?.some(item=>item.status==='unknown_outcome')
  ){
    return convText('reason.unknownOutcome')
  }
  if(!snapshot.canExecute){
    return snapshot.unavailableReason?.trim()||convText('reason.agentUnavailable')
  }
  return undefined
}

export function validConversationCommand(input){
  if(!isPlainObject(input))return false
  if(!validConversationId(input.taskId))return false
  if(!Number.isSafeInteger(input.expectedCursor)||input.expectedCursor<0)return false
  if(input.runId!==undefined&&!validConversationId(input.runId))return false
  switch(input.action){
    case 'send':
    case 'steer':
    case 'queue':
      return typeof input.text==='string'&&
        (input.text.trim().length>0||(Array.isArray(input.attachments)&&input.attachments.length>0))&&
        input.text.length<=MAX_COMMAND_TEXT_CHARS&&
        (input.draftRevision===undefined||(Number.isSafeInteger(input.draftRevision)&&input.draftRevision>=0))&&
        ['workspaceId','agentId','model','reasoning','collaborationMode','permissionMode'].every(k=>input[k]===undefined||(typeof input[k]==='string'&&input[k].length<=200))&&
        (input.attachments===undefined||(Array.isArray(input.attachments)&&input.attachments.length<=MAX_ATTACHMENTS&&input.attachments.every(validAttachment)))
    case 'cancel':
    case 'retry':
    case 'resume':
      return true
    case 'resolve':
      return typeof input.requestId==='string'&&input.requestId.length>0&&input.requestId.length<=100&&
        Number.isSafeInteger(input.expectedRevision)&&input.expectedRevision>=0&&
        typeof input.decision==='string'&&input.decision.length>0&&input.decision.length<=100
    default:
      return false
  }
}

export function mergeConversationEvents(current,incoming){
  if(!Array.isArray(incoming)||incoming.length===0)return current
  const map=new Map(current.map(ev=>[ev.id,ev]))
  for(const ev of incoming){
    if(!ev||typeof ev.id!=='string'||!Number.isSafeInteger(ev.sequence))continue
    const prev=map.get(ev.id)
    if(!prev||ev.sequence>=prev.sequence)map.set(ev.id,ev)
  }
  return [...map.values()].sort((a,b)=>a.sequence-b.sequence)
}

export function conversationPendingEvents(snapshot){
  if(!snapshot||!Array.isArray(snapshot.events))return []
  const out=snapshot.events.filter(ev=>
    ev.status==='unknown_outcome'||
    (ev.kind==='approval'&&ev.request&&!ev.request.stale)||
    (ev.kind==='error'&&(!ev.status||ev.status==='failed'))
  )
  if(snapshot.state==='unknown_outcome'&&!out.some(ev=>ev.status==='unknown_outcome')){
    out.unshift({
      id:`status:${snapshot.runId??snapshot.taskId}:unknown_outcome`,
      sequence:snapshot.cursor,
      kind:'error',
      status:'unknown_outcome',
      title:convText('notice.unknownTitle'),
      text:convText('notice.unknownText'),
    })
  }
  return out
}

const NOTIFICATION_KINDS=new Set(['approval','error','result','artifact'])
const NOTIFICATION_STATES=new Set(['unknown_outcome','failed','running','queued'])

export function conversationNotifications(snapshot){
  if(!snapshot||!Array.isArray(snapshot.events))return []
  const out=snapshot.events.filter(ev=>
    NOTIFICATION_KINDS.has(ev.kind)||(ev.status&&NOTIFICATION_STATES.has(ev.status))
  )
  if(snapshot.state==='unknown_outcome'&&!out.some(ev=>ev.status==='unknown_outcome')){
    out.unshift({
      id:`status:${snapshot.runId??snapshot.taskId}:unknown_outcome`,
      sequence:snapshot.cursor,
      kind:'error',
      status:'unknown_outcome',
      title:convText('notice.unknownTitle'),
      text:convText('notice.unknownText'),
    })
  }
  return out
}

export function paginateNotifications(events,requestedPage=0){
  const list=Array.isArray(events)?events:[]
  const pageCount=Math.max(1,Math.ceil(list.length/AGENT_NOTIFICATION_PAGE_SIZE))
  const page=Math.min(pageCount-1,Math.max(0,Number.isSafeInteger(requestedPage)?requestedPage:0))
  return {
    items:list.slice(page*AGENT_NOTIFICATION_PAGE_SIZE,(page+1)*AGENT_NOTIFICATION_PAGE_SIZE),
    page,
    pageCount,
    total:list.length,
  }
}

/**
 * Extensible Session Context Menu Registry (`···` and right-click menu).
 */
export function createSessionMenuRegistry(initial=[]){
  const items=new Map()
  const listeners=new Set()
  const notify=()=>{for(const fn of [...listeners]){try{fn()}catch{}}}
  function register(entry){
    if(!entry||typeof entry.id!=='string'||typeof entry.resolve!=='function'){
      throw Error('invalid session menu contribution')
    }
    items.set(entry.id,{order:entry.order??500,...entry})
    notify()
    return ()=>{
      if(items.delete(entry.id))notify()
    }
  }
  for(const entry of initial)register(entry)
  return {
    register,
    subscribe(fn){
      listeners.add(fn)
      return ()=>listeners.delete(fn)
    },
    resolve(target){
      const sorted=[...items.values()].sort((a,b)=>a.order-b.order)
      const actions=[]
      for(const contrib of sorted){
        const resolved=contrib.resolve(target)
        if(Array.isArray(resolved)){
          for(const act of resolved){
            if(act&&typeof act.label==='string'&&typeof act.run==='function')actions.push(act)
          }
        }
      }
      return actions
    },
  }
}

/**
 * Extensible Right Inspector Panel Registry (`实施方案` §极简壳导航与插件槽:
 * "任务详情、上下文、追踪由右侧面板能力贡献，空槽不占宽度，旧偏好不能唤起缺失能力").
 */
export function createInspectorPanelRegistry(initial=[]){
  const panels=new Map()
  const listeners=new Set()
  const notify=()=>{for(const fn of [...listeners]){try{fn()}catch{}}}
  function register(panel){
    if(!panel||typeof panel.id!=='string'||typeof panel.label!=='string'||typeof panel.render!=='function'){
      throw Error('invalid inspector panel contribution')
    }
    const stored=Object.defineProperties({order:panel.order??500},Object.getOwnPropertyDescriptors(panel))
    if(!Object.hasOwn(panel,'order'))stored.order=500
    panels.set(panel.id,stored)
    notify()
    return ()=>{
      if(panels.delete(panel.id))notify()
    }
  }
  for(const p of initial)register(p)
  return {
    register,
    has(id){return panels.has(id)},
    list(ctx){
      return [...panels.values()]
        .filter(p=>typeof p.when!=='function'||p.when(ctx))
        .sort((a,b)=>a.order-b.order)
    },
    subscribe(fn){
      listeners.add(fn)
      return ()=>listeners.delete(fn)
    },
  }
}

/**
 * Extensible Composer Slot Registry (`实施方案` §DeepSeek Harness 对话主体:
 * "极简输入附件菜单仅提供文件、图片，独立上下文动作同样由已启用的提供者交付").
 */
export function createComposerSlotRegistry(initial=[]){
  const entries=new Map()
  const listeners=new Set()
  const notify=()=>{for(const fn of [...listeners]){try{fn()}catch{}}}
  function register(entry){
    if(!entry||typeof entry.id!=='string'||!['attachment-menu','meta-left','meta-right','toolbar-left'].includes(entry.slot)){
      throw Error('invalid composer slot contribution')
    }
    entries.set(entry.id,{order:entry.order??500,...entry})
    notify()
    return ()=>{
      if(entries.delete(entry.id))notify()
    }
  }
  for(const e of initial)register(e)
  return {
    register,
    list(slot,ctx){
      return [...entries.values()]
        .filter(e=>e.slot===slot&&(typeof e.when!=='function'||e.when(ctx)))
        .sort((a,b)=>a.order-b.order)
    },
    subscribe(fn){
      listeners.add(fn)
      return ()=>listeners.delete(fn)
    },
  }
}

export function formatRelativeTime(isoOrMs,nowMs=Date.now()){
  const ts=typeof isoOrMs==='number'?isoOrMs:Date.parse(String(isoOrMs||''))
  if(!Number.isFinite(ts))return ''
  const diffSec=Math.max(0,Math.floor((nowMs-ts)/1000))
  if(diffSec<60)return convText('time.justNow')
  const diffMin=Math.floor(diffSec/60)
  if(diffMin<60)return convText('time.minutes',{count:diffMin})
  const diffHr=Math.floor(diffMin/60)
  if(diffHr<24)return convText('time.hours',{count:diffHr})
  const diffDay=Math.floor(diffHr/24)
  if(diffDay<7)return convText('time.days',{count:diffDay})
  const d=new Date(ts)
  return `${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

/**
 * Presentation-only timeline reading location ported from F-drive `timeline-location.ts`.
 * Event IDs never grant execution or storage authority.
 */
export function restoreTimelineLocation(value){
  if(!isPlainObject(value))return undefined
  if(
    value.version!==1||
    typeof value.eventId!=='string'||
    !value.eventId||
    value.eventId.length>256||
    typeof value.offset!=='number'||
    !Number.isFinite(value.offset)||
    Math.abs(value.offset)>16_777_216||
    typeof value.followTail!=='boolean'
  ){
    return undefined
  }
  return {
    version:1,
    eventId:value.eventId,
    offset:Math.round(value.offset),
    followTail:value.followTail,
  }
}

export function sameTimelineLocation(left,right){
  return Boolean(
    left&&right&&
    left.eventId===right.eventId&&
    left.offset===right.offset&&
    left.followTail===right.followTail
  )
}

export function conversationHostContributions(packageId=CONVERSATION_PACKAGE){
  const row=(id,family,point,scope,required=false,permissions=[])=>({
    contract:HOST_CONTRIBUTION,
    id,
    family,
    point,
    scope,
    required,
    permissions,
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions:[
      row('conversation.composer','view','composer','session',true),
      row('conversation.panel','view','panel','user',false),
      row('conversation.settings','view','settings','user',false),
      row('conversation.timeline','provider','conversation','session',false),
      row('conversation.commands','action','command','user',false),
    ],
  }
}

export function conversationPageContributions(packageId=CONVERSATION_PACKAGE){
  return [
    {
      contract:PAGE_CONTRACT_VERSION,
      pageId:'conversation.workspace',
      packageId,
      title:convText('page.workspaceTitle'),
      icon:'inbox',
      entry:'conversation/view.mjs',
      permissions:[],
      workspaces:'all',
      settings:[
        {key:'conversation.send-key',title:convText('page.settingSendKey')},
        {key:'conversation.timeline-density',title:convText('page.settingTimelineDensity')},
      ],
    },
  ]
}
