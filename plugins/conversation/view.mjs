import {
  COLLABORATION_MODES,
  CONTENT_WIDTH_MODES,
  MAX_ATTACHMENTS,
  MODEL_ROUTING_STRATEGIES,
  PERMISSION_PRESETS,
  PROCESS_EVENT_KINDS,
  REASONING_MODES,
  STATE_LABELS,
  TIMELINE_DENSITIES,
  agentCommandBlockReason,
  conversationNotifications,
  conversationPendingEvents,
  createComposerSlotRegistry,
  createInspectorPanelRegistry,
  createSessionMenuRegistry,
  fileAttachment,
  formatAgentShortName,
  formatElapsed,
  groupTimelineTurns,
  paginateNotifications,
  resolveTaskModelOptions,
  restoreTimelineLocation,
  sameTimelineLocation,
  validLocalName,
} from './contracts.mjs'
import {
  applyTriggerReplacement,
  cycleTriggerIndex,
  detectInputTrigger,
  filterTriggerItems,
  resolveTriggerKeyAction,
} from './input-trigger.mjs'
import {renderMarkdown} from './markdown.mjs'
import {createDraftExtensionApi} from './plugin-api.mjs'
import {
  extractLatestTodoSnapshot,
  renderQuestionCard,
  renderSemanticToolCard,
} from './tool-cards.mjs'
import {convText,subscribeConversationLocale} from './ui-text.mjs'

const SVG_NS='http://www.w3.org/2000/svg'

const ICONS={
  plus:['M12 5v14','M5 12h14'],
  search:['M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z','m15.5 15.5 3.5 3.5'],
  pin:['m15 4.5 4.5 4.5-2.2 2.2-.8-.8-3.3 3.3.8 2.8-1.5 1.5-3.3-3.3-4.2 4.2-1-1 4.2-4.2-3.3-3.3 1.5-1.5 2.8.8 3.3-3.3-.8-.8z'],
  more:['M5 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z','M10.6 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z','M16.2 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z'],
  folder:['M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z'],
  chevronRight:['m9 6 6 6-6 6'],
  chevronDown:['m6 9 6 6 6-6'],
  archive:['M4 5h16v3H4z','M5.5 8h13v10.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z','M9.5 12h5'],
  sidebar:['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z','M9 4v16'],
  sidebarFilled:[{d:'M5.5 4H9v16H5.5A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4z',fill:true},'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z','M9 4v16'],
  inspector:['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z','M15 4v16'],
  inspectorFilled:[{d:'M15 4h3.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H15z',fill:true},'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z','M15 4v16'],
  shield:['M12 3.5 5.5 6v5.3c0 4.4 2.8 7.8 6.5 9.2 3.7-1.4 6.5-4.8 6.5-9.2V6z'],
  arrowUp:['M12 18V6','m7 10.5 5-5 5 5'],
  stop:['M7 7h10v10H7z'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
  alert:['M12 4.5 3.8 19h16.4z','M12 10v4','M12 16.5h.01'],
  fork:['M7 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z','M17 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z','M12 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z','M7 9v2a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V9','M12 14v1'],
  close:['m7 7 10 10','M17 7 7 17'],
  slash:['M15 5 9 19'],
  spark:['m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z'],
  paperclip:['m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.8-8.8a3.7 3.7 0 0 1 5.2 5.2l-8.8 8.8a1.8 1.8 0 0 1-2.6-2.6l8.1-8.1'],
  refresh:['M20 11a8 8 0 1 0 2 5.3','M20 4v7h-7'],
  bell:['M5 16h14l-2-3V9a5 5 0 0 0-10 0v4z','M10 19a2 2 0 0 0 4 0'],
  route:['M6 6h4l4 12h4','M14 6h4','M6 18h4'],
  copy:['M9 9h10v10H9z','M5 15V5h10'],
  edit:['M4 20h4l10-10-4-4L4 16z','M13.5 6.5l4 4'],
  branch:['M6 4v10','M6 14a4 4 0 0 0 4 4h4','M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z','M18 8v2a4 4 0 0 1-4 4H6'],
  arrowDown:['M12 6v12','m7 13.5 5 5 5-5'],
}

const reasoningLabel=mode=>convText(`reasoning.${mode}`)
const reasoningHint=mode=>convText(`reasoning.hint.${mode}`)
const densityLabel=mode=>convText(`density.${mode}`)
const densityTip=mode=>convText(`density.tip.${mode}`)


const SIDEBAR_WIDTH_STEPS=[220,236,252,268,288,312]
const INSPECTOR_WIDTH_STEPS=[252,276,304,336,372]

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='conv-icon'){
  const svg=doc.createElementNS(SVG_NS,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('class',className)
  for(const spec of ICONS[name]||[]){
    const p=doc.createElementNS(SVG_NS,'path')
    if(typeof spec==='string'){
      p.setAttribute('d',spec)
    }else if(spec&&typeof spec.d==='string'){
      p.setAttribute('d',spec.d)
      if(spec.fill)p.setAttribute('class','conv-icon-fill')
    }
    svg.append(p)
  }
  return svg
}

function copyToClipboard(text){
  if(globalThis.shiqiOS?.copyText){
    void globalThis.shiqiOS.copyText(text)
    return
  }
  if(globalThis.navigator?.clipboard?.writeText){
    void globalThis.navigator.clipboard.writeText(text).catch(()=>{})
  }
}

function nearestStep(px,steps,fallback){
  let best=fallback
  let minDiff=Infinity
  for(const step of steps){
    const d=Math.abs(step-px)
    if(d<minDiff){
      minDiff=d
      best=step
    }
  }
  return best
}

function formatModelPillLabel(modelId){
  if(!modelId||modelId==='Auto')return convText('model.auto.pill')
  return modelId.replace(/-/g,' ')
}

function resolvePermissionPreset(id){
  return PERMISSION_PRESETS.find(p=>p.id===id)||PERMISSION_PRESETS[1]
}

export function mountConversationView(container,{
  controller,
  providers=[],
  modelCatalog=[],
  externalModelCatalog=[],
  menuContributions=[],
  inspectorContributions=[],
  composerContributions=[],
  stylesheetHref='',
  brandLogoSrc='../assets/desktop-mark-256.png',
  productionMode=false,
  defaultSidebarOpen=undefined,
  hostHandlesHomeSidebar=false,
  onHomeSidebarStateChange=null,
  onToggleHostRail=null,
  onRefreshProviders=null,
  copyText:customCopyText=null,
  signal,
  onDispose,
}){
  const doc=container.ownerDocument
  const hostRail=doc.querySelector?.('#application-rail')||null
  const hostRailToggle=doc.querySelector?.('#rail-toggle')||null
  const hostHomeBtn=doc.querySelector?.('#home')||null
  let destroyed=false
  let liveProviders=Array.isArray(providers)?[...providers]:[]
  let liveModelCatalog=Array.isArray(modelCatalog)?[...modelCatalog]:[]
  let liveExternalModels=Array.isArray(externalModelCatalog)?[...externalModelCatalog]:[]

  function writeClipboard(text){
    if(typeof customCopyText==='function'){
      void Promise.resolve(customCopyText(String(text??''))).catch(()=>{})
      return
    }
    copyToClipboard(text)
  }

  const ui={
    sidebarOpen:hostRail?!hostRail.inert:(defaultSidebarOpen!==undefined?Boolean(defaultSidebarOpen):true),
    sidebarWidth:252,
    inspectorOpen:false,
    inspectorWidth:276,
    inspectorTab:'run',
    selectedEventId:'',
    density:'Standard',
    contentWidth:'comfortable', // 'compact' | 'comfortable' | 'wide'
    sidebarGroupBy:'project', // 'project' | 'time'
    professional:false,
    sendKey:'Enter', // 'Enter' | 'Ctrl+Enter'
    sendMode:'steer', // 'steer' | 'queue' while active run is in progress
    subview:'conversation', // 'conversation' | 'archive' | 'pending' | 'notifications'
    notificationPage:0,
    collapsedProjects:new Set(),
    inlineRenameId:'',
    openRowMenuId:'',
    openRowMenuDropup:false,
    openProjectMenuId:'',
    toolbarMenuOpen:false,
    openPopover:'', // '' | 'attach' | 'slash' | 'agent' | 'model' | 'reasoning' | 'collab' | 'permission' | 'workspace'
    modelSearchQuery:'',
    customModels:[],
    historyBrowseIndex:-1,
    historySavedDraft:'',
    lastEscapeAt:0,
    modal:null,
    toast:'',
    searchValue:'',
    expandedItems:new Set(), // tool / reasoning rows the reader expanded
    expandedOutputs:new Set(), // tool cards whose hidden middle lines were expanded
    expandedUserMsgs:new Set(), // long user messages expanded beyond preview cap
    editingUserEvId:'', // inline edit-and-resend active user event id
    editingUserText:'',
    todoDockExpanded:false,
    questionDrafts:new Map(), // eventId -> draft answers object
    activeTrigger:null, // { kind: 'slash'|'mention', query, start, end, quoted }
    triggerIndex:0,
    commandBadge:null, // { cmd, label, fill } removable command badge above textarea
    turnFold:new Map(), // groupId -> true (folded) | false (expanded), overriding the density default
    timelineRev:0,
    sidebarRev:0,
    findOpen:false,
    findQuery:'',
    findIndex:0,
    rejectNoteReqId:'',
    rejectNoteText:'',
    unreadWhileScrolled:0,
    lastSeenEventCount:0,
    selectedFileFilter:'',
  }

  // Restore persisted UI preferences (owned by the conversation store's preferences namespace)
  const PREF_FIELDS={
    'ui.sidebarOpen':['sidebarOpen',v=>v,v=>v],
    'ui.sidebarWidth':['sidebarWidth',v=>v,v=>v],
    'ui.sidebarGroupBy':['sidebarGroupBy',v=>v,v=>v],
    'ui.inspectorOpen':['inspectorOpen',v=>v,v=>v],
    'ui.inspectorWidth':['inspectorWidth',v=>v,v=>v],
    'ui.inspectorTab':['inspectorTab',v=>v,v=>v],
    'ui.timelineDensity':['density',v=>v,v=>v],
    'ui.contentWidth':['contentWidth',v=>v,v=>v],
    'ui.sendKey':['sendKey',v=>v,v=>v],
    'ui.steerQueue':['sendMode',v=>v,v=>v],
    'ui.collapsedProjects':['collapsedProjects',v=>new Set(v),v=>[...v].sort()],
  }
  const initialPrefs=controller.getState().preferences?.values||{}
  for(const [key,[field,fromStore]] of Object.entries(PREF_FIELDS)){
    if(key==='ui.sidebarOpen'&&hostRail)continue
    if(initialPrefs[key]!==undefined)ui[field]=fromStore(initialPrefs[key])
  }
  const prefSnapshot=()=>{
    const out={}
    for(const [key,[field,,toStore]] of Object.entries(PREF_FIELDS))out[key]=toStore(ui[field])
    return out
  }
  let lastSavedPrefs=JSON.stringify(prefSnapshot())
  function persistUiPreferences(){
    if(typeof controller.savePreferences!=='function')return
    const snap=prefSnapshot()
    const json=JSON.stringify(snap)
    if(json===lastSavedPrefs)return
    const prev=JSON.parse(lastSavedPrefs)
    const changes={}
    for(const key of Object.keys(snap)){
      if(JSON.stringify(prev[key])!==JSON.stringify(snap[key]))changes[key]=snap[key]
    }
    lastSavedPrefs=json
    controller.savePreferences(changes)
  }

  let toastTimer=null
  let searchTimer=null
  let locationTimer=null
  let runTickTimer=null
  let liveElapsedEl=null
  let liveRunStartedAt=0
  let lastModalKey=undefined
  let lastMenuTriggerEl=null
  let lastModalTriggerEl=null

  function rememberMenuTrigger(trigger){
    const candidate=trigger||doc.activeElement
    if(candidate&&candidate!==doc.body&&typeof candidate.focus==='function'){
      lastMenuTriggerEl=candidate
    }
  }

  function rememberModalTrigger(trigger){
    const candidate=trigger||lastMenuTriggerEl||doc.activeElement
    if(candidate&&candidate!==doc.body&&typeof candidate.focus==='function'){
      lastModalTriggerEl=candidate
    }
  }

  function openModal(spec,trigger){
    rememberModalTrigger(trigger)
    ui.modal=spec
    render(controller.getState())
  }

  function syncRunTicker(active,startedAt){
    liveRunStartedAt=active&&startedAt?startedAt:0
    if(liveRunStartedAt>0){
      if(!runTickTimer){
        runTickTimer=setInterval(()=>{
          if(destroyed||!liveRunStartedAt){
            clearInterval(runTickTimer)
            runTickTimer=null
            return
          }
          if(liveElapsedEl&&liveElapsedEl.isConnected){
            liveElapsedEl.textContent=formatElapsed(Date.now()-liveRunStartedAt,{subSecond:false})
          }
        },1000)
      }
    }else if(runTickTimer){
      clearInterval(runTickTimer)
      runTickTimer=null
    }
  }

  function showToast(msg){
    ui.toast=msg
    clearTimeout(toastTimer)
    renderChromeBits()
    toastTimer=setTimeout(()=>{
      ui.toast=''
      renderChromeBits()
    },2400)
  }

  function closeMenus({restoreFocus=false}={}){
    if(
      !ui.openRowMenuId&&
      !ui.openProjectMenuId&&
      !ui.toolbarMenuOpen&&
      !ui.openPopover
    )return
    const prevTrigger=lastMenuTriggerEl
    lastMenuTriggerEl=null
    ui.openRowMenuId=''
    ui.openProjectMenuId=''
    ui.toolbarMenuOpen=false
    ui.openPopover=''
    ui.modelSearchQuery=''
    render(controller.getState())
    if(restoreFocus&&prevTrigger&&prevTrigger.isConnected){
      queueMicrotask(()=>{try{prevTrigger.focus()}catch{}})
    }
  }

  // Narrow extension API for sibling plugins (`shiqi.context`, `shiqi.usage`, `shiqi.trace`, ...).
  // Data access comes from `createDraftExtensionApi` (no controller exposed); the rest only opens
  // conversation-owned UI surfaces.
  const draftApi=createDraftExtensionApi(controller)
  const pluginApi=Object.freeze({
    ...draftApi,
    showToast,
    rerender:()=>render(controller.getState()),
    openFormModal(form){
      if(!form||typeof form.title!=='string')return
      ui.openPopover=''
      openModal({type:'plugin-form',form})
    },
    openAttachmentDetail(attachment){
      openModal({type:'attachment-detail',attachment})
    },
    openInspectorTab(tabId){
      ui.inspectorOpen=true
      ui.inspectorTab=tabId
      render(controller.getState())
    },
    openEventDetail(eventId,filePath=''){
      ui.selectedEventId=eventId
      ui.selectedFileFilter=filePath
      ui.inspectorOpen=true
      ui.inspectorTab='detail'
      render(controller.getState())
    },
    copyText:text=>writeClipboard(text),
    openPreviewModal(title,content){
      openModal({type:'markdown-preview',title,content})
    },
  })

  // 1. Extensible Session Context Menu Registry (populated on demand by `shiqi.sessions`, `shiqi.trace`, etc.)
  const menuRegistry=createSessionMenuRegistry(menuContributions)
  let activeSessionManager=null

  // 2. Extensible Right Inspector Panel Registry
  // Core conversation owns ONLY `运行` (always) and `详情` (when an event is selected, matching F-drive Inspector.tsx!).
  // `上下文` and `追踪` are contributed dynamically by standalone `shiqi.context` & `shiqi.trace` plugins!
  function resolveActiveCapabilities(state){
    const draft=state?.activeDraft
    const activeProvider=liveProviders.find(p=>p.agentId===draft?.agentId)||liveProviders[0]||null
    const caps=activeProvider?.capabilities||{}
    const nativeCoreModels=(Array.isArray(activeProvider?.models)?activeProvider.models:[]).map(m=>
      typeof m==='string'
        ?{id:m,label:m,description:activeProvider.title||'',selectable:true,group:convText('model.group.agentNative')}
        :{...m,label:m.label||m.id,selectable:m.selectable!==false,group:m.group||convText('model.group.agentNative')}
    )
    const externalPoolModels=[...liveModelCatalog,...liveExternalModels].map(m=>
      typeof m==='string'
        ?{id:m,label:m,description:'',selectable:true,group:convText('model.group.externalPool')}
        :{...m,label:m.label||m.id,selectable:m.selectable!==false,group:m.group||convText('model.group.externalPool')}
    )
    const mergedCatalog=[...nativeCoreModels,...externalPoolModels,...ui.customModels]
    const cleanSavedModel=typeof draft?.model==='string'&&draft.model.trim()&&draft.model!=='Auto'?draft.model.trim():''
    const modelOptions=resolveTaskModelOptions(mergedCatalog,cleanSavedModel)
    const selectedModelId=cleanSavedModel||activeProvider?.defaultModel||modelOptions[0]?.id||''
    const selectedModelOption=modelOptions.find(o=>o.id===selectedModelId)||null
    return {
      activeProvider,
      hasAgentSlot:liveProviders.length>0,
      hasModelSlot:modelOptions.length>0,
      modelOptions,
      selectedModelId,
      selectedModelLabel:selectedModelOption?.label||selectedModelId,
      hasReasoningSlot:Boolean(activeProvider&&caps.reasoning===true),
      hasCollabSlot:Boolean(activeProvider&&caps.collaborationModes===true),
      hasPermissionSlot:Boolean(activeProvider&&caps.permissions===true),
      providerSlashCommands:Array.isArray(activeProvider?.slashCommands)?activeProvider.slashCommands:[],
    }
  }

  const inspectorRegistry=createInspectorPanelRegistry([
    {
      id:'run',
      get label(){return convText('inspector.run.label')},
      order:100,
      render({doc:d,state}){
        const frag=d.createDocumentFragment()
        const draft=state.activeDraft
        const tl=state.activeTimeline
        const st=tl?.state||'idle'
        const activeCaps=resolveActiveCapabilities(state)
        const proj=draft?.projectId?state.projects.find(p=>p.id===draft.projectId):state.workspace

        const badge=el(d,'div',`inspector-status-card is-${st}`)
        badge.append(
          el(d,'span','inspector-status-label',convText('inspector.run.statusLabel')),
          el(d,'strong',undefined,STATE_LABELS[st]||st),
        )
        frag.append(badge)

        const dl=el(d,'dl','inspector-kv')
        const rows=[]
        if(activeCaps.activeProvider){
          rows.push([convText('composer.agentHeading'),activeCaps.activeProvider.title||activeCaps.activeProvider.agentId])
        }
        if(activeCaps.hasModelSlot&&activeCaps.selectedModelLabel){
          rows.push([convText('inspector.run.taskModel'),activeCaps.selectedModelLabel])
        }
        if(activeCaps.hasReasoningSlot){
          rows.push([convText('inspector.run.reasoning'),reasoningLabel(draft?.reasoning||'Balanced')])
        }
        if(activeCaps.hasPermissionSlot){
          const perm=resolvePermissionPreset(draft?.viewState?.permissionMode)
          rows.push([convText('inspector.run.permission'),perm.label])
        }
        if(activeSessionManager){
          rows.push([convText('inspector.run.workspace'),proj?proj.name:convText('inspector.run.workspaceNone')])
        }
        rows.push(
          [convText('inspector.run.location'),convText('inspector.run.locationLocal')],
          [convText('inspector.run.revision'),convText('inspector.run.revisionValue',{rev:draft?.revision??0,cursor:tl?.cursor??0})],
        )
        for(const [k,v] of rows){
          const r=el(d,'div','inspector-kv-row')
          r.append(el(d,'dt',undefined,k),el(d,'dd',undefined,String(v)))
          dl.append(r)
        }
        frag.append(dl)

        // On-demand host lease row ported from F-drive Inspector.tsx line 31
        const leaseCard=el(d,'div','inspector-lease-card')
        leaseCard.append(
          el(d,'span','lease-live-dot'),
          el(d,'div','lease-copy',undefined),
        )
        leaseCard.lastChild.append(
          el(d,'strong',undefined,convText('inspector.run.leaseTitle')),
          el(d,'span',undefined,convText('inspector.run.leaseDesc')),
        )
        frag.append(leaseCard)

        const pending=conversationPendingEvents(tl)
        if(pending.length>0){
          const pBox=el(d,'div','inspector-callout')
          pBox.append(el(d,'strong',undefined,convText('inspector.run.pendingHeading',{count:pending.length})))
          for(const pev of pending){
            pBox.append(el(d,'p',undefined,pev.title||pev.text||convText('inspector.run.pendingFallback')))
          }
          frag.append(pBox)
        }
        return frag
      },
    },
    {
      id:'detail',
      get label(){return convText('inspector.detail.label')},
      order:400,
      when({state}){
        const events=state?.activeTimeline?.events||[]
        return Boolean(ui.selectedEventId&&events.some(e=>e.id===ui.selectedEventId))
      },
      render({doc:d,state}){
        const frag=d.createDocumentFragment()
        const events=state.activeTimeline?.events||[]
        const targetEv=events.find(e=>e.id===ui.selectedEventId)
        if(!targetEv){
          frag.append(el(d,'p','inspector-muted',convText('inspector.detail.unavailable')))
          return frag
        }
        frag.append(
          el(d,'div','inspector-detail-eyebrow',`#${targetEv.sequence} · ${targetEv.kind.toUpperCase()}`),
          el(d,'h4','inspector-detail-title',targetEv.title||targetEv.kind),
        )
        if(targetEv.input){
          frag.append(
            el(d,'div','inspector-group-title',convText('inspector.detail.inputParams')),
            el(d,'pre','inspector-pre',String(targetEv.input)),
          )
        }
        if(targetEv.output||targetEv.text){
          frag.append(
            ...(targetEv.output?[el(d,'div','inspector-group-title',convText('inspector.detail.fullOutput'))]:[]),
            el(d,'pre','inspector-pre',String(targetEv.output??targetEv.text)),
          )
        }
        if(targetEv.detail){
          frag.append(el(d,'p','inspector-muted',targetEv.detail))
        }
        if(Array.isArray(targetEv.files)&&targetEv.files.length>0){
          const filesToShow=ui.selectedFileFilter
            ?targetEv.files.filter(f=>f.path===ui.selectedFileFilter)
            :targetEv.files
          if(ui.selectedFileFilter&&targetEv.files.length>1){
            const showAllBtn=el(d,'button','ghost-mini-btn',convText('inspector.detail.showAllFiles',{count:targetEv.files.length}))
            showAllBtn.type='button'
            showAllBtn.title=convText('inspector.detail.showAllFilesTip',{count:targetEv.files.length})
            showAllBtn.addEventListener('click',()=>{
              ui.selectedFileFilter=''
              render(controller.getState())
            })
            frag.append(showAllBtn)
          }
          for(const f of (filesToShow.length?filesToShow:targetEv.files)){
            const fBox=el(d,'div','inspector-diff-box')
            fBox.append(el(d,'div','inspector-diff-head',`${f.path} (+${f.additions??0} / −${f.deletions??0})`))
            if(f.before!==undefined||f.after!==undefined){
              const diffLines=[]
              if(f.before){
                for(const l of String(f.before).split('\n'))diffLines.push(`- ${l}`)
              }
              if(f.after){
                for(const l of String(f.after).split('\n'))diffLines.push(`+ ${l}`)
              }
              fBox.append(el(d,'pre','inspector-diff-pre',diffLines.join('\n')))
            }else{
              fBox.append(el(d,'pre','inspector-diff-pre',convText('inspector.detail.statOnly',{add:f.additions??0,del:f.deletions??0})))
            }
            frag.append(fBox)
          }
        }
        if(targetEv.artifact){
          const art=targetEv.artifact
          const artBox=el(d,'div','inspector-group')
          artBox.append(
            el(d,'h4','inspector-group-title',convText('inspector.detail.artifactHeading',{name:art.name,kind:art.kind})),
            el(d,'pre','inspector-pre',art.text||art.path||convText('inspector.detail.artifactPending')),
          )
          frag.append(artBox)
        }
        if(targetEv.request){
          const req=targetEv.request
          const reqKv=el(d,'dl','inspector-kv')
          for(const [k,v] of [
            [convText('inspector.detail.reqId'),req.id],
            [convText('inspector.detail.reqTarget'),req.target],
            [convText('inspector.detail.reqScope'),req.scope],
            [convText('inspector.detail.reqRevision'),String(req.revision)],
          ]){
            if(!v)continue
            const r=el(d,'div','inspector-kv-row')
            r.append(el(d,'dt',undefined,k),el(d,'dd',undefined,v))
            reqKv.append(r)
          }
          frag.append(reqKv)
        }
        return frag
      },
    },
  ])
  for(const panel of inspectorContributions)inspectorRegistry.register(panel)

  // 3. Extensible Composer Slot Registry
  const composerRegistry=createComposerSlotRegistry(composerContributions)

  // Re-render automatically whenever a plugin dynamically mounts/unmounts into any registry!
  const unsubMenu=menuRegistry.subscribe(()=>render(controller.getState()))
  const unsubInspector=inspectorRegistry.subscribe(()=>render(controller.getState()))
  const unsubComposer=composerRegistry.subscribe(()=>render(controller.getState()))

  // Stylesheet injection
  if(stylesheetHref&&doc.head){
    const exists=[...doc.head.querySelectorAll('link[rel="stylesheet"]')]
      .some(l=>l.getAttribute('href')===stylesheetHref)
    if(!exists){
      const link=doc.createElement('link')
      link.rel='stylesheet'
      link.href=stylesheetHref
      doc.head.append(link)
    }
  }

  // Root DOM skeleton
  const root=el(doc,'section','conv-workbench')
  root.setAttribute('aria-label',convText('wb.aria'))
  root.dataset.sidebarW=String(ui.sidebarWidth)
  root.dataset.inspectorW=String(ui.inspectorWidth)
  root.dataset.contentW=ui.contentWidth

  const sidebarMountSlot=el(doc,'div','conv-sidebar-slot')
  sidebarMountSlot.hidden=true

  const sidebarResizer=el(doc,'div','conv-resizer')
  sidebarResizer.setAttribute('role','separator')
  sidebarResizer.setAttribute('aria-orientation','vertical')
  sidebarResizer.setAttribute('aria-label',convText('wb.sidebarResizeAria'))
  sidebarResizer.setAttribute('aria-valuemin',String(SIDEBAR_WIDTH_STEPS[0]))
  sidebarResizer.setAttribute('aria-valuemax',String(SIDEBAR_WIDTH_STEPS[SIDEBAR_WIDTH_STEPS.length-1]))
  sidebarResizer.setAttribute('aria-valuenow',String(ui.sidebarWidth))
  sidebarResizer.tabIndex=0
  sidebarResizer.title=convText('wb.sidebarResizeTip')
  sidebarResizer.hidden=true

  const mainCol=el(doc,'div','conv-main-col')
  const toolbar=el(doc,'header','conv-task-toolbar')
  const errorBanner=el(doc,'div','conv-error-banner')
  errorBanner.setAttribute('role','alert')
  errorBanner.hidden=true
  const stageBody=el(doc,'div','conv-stage-row')
  const stageCenter=el(doc,'div','conv-stage-center')

  const inspectorResizer=el(doc,'div','conv-resizer is-inspector-resizer')
  inspectorResizer.setAttribute('role','separator')
  inspectorResizer.setAttribute('aria-orientation','vertical')
  inspectorResizer.setAttribute('aria-label',convText('wb.inspectorResizeAria'))
  inspectorResizer.setAttribute('aria-valuemin',String(INSPECTOR_WIDTH_STEPS[0]))
  inspectorResizer.setAttribute('aria-valuemax',String(INSPECTOR_WIDTH_STEPS[INSPECTOR_WIDTH_STEPS.length-1]))
  inspectorResizer.setAttribute('aria-valuenow',String(ui.inspectorWidth))
  inspectorResizer.tabIndex=0
  inspectorResizer.title=convText('wb.inspectorResizeTip')
  inspectorResizer.hidden=true

  const inspector=el(doc,'aside','conv-inspector')
  inspector.setAttribute('aria-label',convText('inspector.aria'))
  inspector.hidden=true

  // Hidden native file/image input ported from F-drive App.tsx line 1000
  const hiddenFileInput=el(doc,'input')
  hiddenFileInput.type='file'
  hiddenFileInput.multiple=true
  hiddenFileInput.hidden=true
  hiddenFileInput.setAttribute('aria-label',convText('wb.fileInputAria'))
  hiddenFileInput.addEventListener('change',()=>{
    const st=controller.getState()
    const draft=st.activeDraft
    if(!draft)return
    const remaining=Math.max(0,MAX_ATTACHMENTS-(draft.attachments?.length||0))
    if(remaining===0){
      showToast(convText('toast.attLimit',{max:MAX_ATTACHMENTS}))
      hiddenFileInput.value=''
      return
    }
    const picked=Array.from(hiddenFileInput.files||[]).slice(0,remaining)
    try{
      const added=picked.map(f=>fileAttachment({
        name:f.name,
        path:f.path||`${f.name} (${Math.max(1,Math.round((f.size||0)/1024))} KB)`,
        kind:String(f.type||'').startsWith('image/')?'image':'file',
      }))
      if(added.length>0){
        controller.patchDraft(draft.id,{attachments:[...(draft.attachments||[]),...added]})
        showToast(convText('toast.attAdded',{count:added.length}))
      }
    }catch(err){
      showToast(err?.message||convText('toast.attAddFailed'))
    }
    hiddenFileInput.value=''
  })

  stageBody.append(stageCenter,inspectorResizer,inspector)
  mainCol.append(toolbar,errorBanner,stageBody)

  const modalLayer=el(doc,'div','conv-modal-layer')
  modalLayer.hidden=true

  const toastEl=el(doc,'div','conv-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true

  const tooltipEl=el(doc,'div','conv-tooltip-bubble')
  tooltipEl.setAttribute('role','tooltip')
  tooltipEl.hidden=true

  let activeTipTarget=null
  let tipDelayTimer=null
  function hideCustomTooltip(){
    clearTimeout(tipDelayTimer)
    tipDelayTimer=null
    tooltipEl.hidden=true
    if(activeTipTarget){
      const held=activeTipTarget.getAttribute('data-held-title')
      if(held&&!activeTipTarget.getAttribute('title'))activeTipTarget.setAttribute('title',held)
      activeTipTarget.removeAttribute('data-held-title')
      activeTipTarget.removeAttribute('data-tip-anchor')
      activeTipTarget=null
    }
  }
  function scheduleCustomTooltip(candidate){
    if(!candidate||candidate===activeTipTarget)return
    hideCustomTooltip()
    const tipText=candidate.getAttribute('title')||candidate.getAttribute('data-held-title')||''
    if(!tipText.trim())return
    activeTipTarget=candidate
    candidate.setAttribute('data-held-title',tipText)
    candidate.removeAttribute('title')
    tipDelayTimer=setTimeout(()=>{
      if(destroyed||!activeTipTarget||!activeTipTarget.isConnected)return
      activeTipTarget.setAttribute('data-tip-anchor','1')
      tooltipEl.textContent=tipText
      tooltipEl.hidden=false
    },180)
  }
  root.addEventListener('pointerover',ev=>{
    const hit=ev.target?.closest?.('[title],[data-held-title]')
    if(hit&&root.contains(hit))scheduleCustomTooltip(hit)
    else hideCustomTooltip()
  })
  root.addEventListener('pointerleave',hideCustomTooltip)
  root.addEventListener('pointerdown',hideCustomTooltip)
  root.addEventListener('focusin',ev=>{
    const hit=ev.target?.closest?.('[title],[data-held-title]')
    if(hit&&root.contains(hit)&&hit.tagName!=='TEXTAREA'&&hit.tagName!=='INPUT')scheduleCustomTooltip(hit)
  })
  root.addEventListener('focusout',hideCustomTooltip)

  root.append(sidebarMountSlot,sidebarResizer,mainCol,hiddenFileInput,modalLayer,toastEl,tooltipEl)
  container.replaceChildren(root)

  function openHomeNewTask(options={}){
    ui.subview='conversation'
    ui.selectedEventId=''
    ui.inspectorOpen=false
    closeMenus()
    activeSessionManager?.closeMenus?.({restoreFocus:false})
    if(typeof controller.openHomeNewTask==='function'){
      controller.openHomeNewTask(options)
    }else{
      controller.newConversation(options)
    }
    queueMicrotask(()=>{
      if(!destroyed&&composerTextarea.isConnected)composerTextarea.focus()
    })
  }

  // Persistent Composer DOM (shared across empty landing & active docked timeline!)
  const composerUnit=el(doc,'div','conv-composer-unit')
  const triggerMenuBar=el(doc,'div','composer-trigger-menu')
  triggerMenuBar.setAttribute('role','listbox')
  triggerMenuBar.hidden=true

  const composerCard=el(doc,'div','conv-composer')
  const attachmentBar=el(doc,'div','composer-attachments')
  attachmentBar.hidden=true
  const commandBadgeBar=el(doc,'div','composer-badge-row')
  commandBadgeBar.hidden=true

  const composerTextarea=el(doc,'textarea','composer-textarea')
  composerTextarea.rows=2
  composerTextarea.maxLength=50000
  composerTextarea.placeholder=convText('composer.placeholder')
  composerTextarea.title=convText('composer.tip')
  composerTextarea.setAttribute('aria-label',convText('composer.aria'))

  function collectSlashCommands(st){
    const draft=st?.activeDraft
    const activeCaps=resolveActiveCapabilities(st)
    const list=[]
    if(activeCaps.hasCollabSlot){
      list.push(
        {
          id:'plan',
          cmd:'/plan',
          label:'/plan',
          desc:convText('composer.slash.planDesc'),
          badge:{cmd:'/plan',fill:convText('composer.slash.planFill')},
          collabMode:'plan',
          keywords:convText('trigger.kw.plan').split(' '),
        },
        {
          id:'ask',
          cmd:'/ask',
          label:'/ask',
          desc:convText('trigger.slash.askDesc'),
          collabMode:'ask',
          keywords:convText('trigger.kw.ask').split(' '),
        },
        {
          id:'code',
          cmd:'/code',
          label:'/code',
          desc:convText('trigger.slash.codeDesc'),
          collabMode:'code',
          keywords:convText('trigger.kw.code').split(' '),
        },
      )
    }
    if(activeCaps.hasPermissionSlot){
      list.push({
        id:'permission',
        cmd:'/permission',
        label:'/permission',
        desc:convText('composer.slash.permDesc'),
        run:()=>{ui.openPopover='permission';render(controller.getState())},
        keywords:convText('trigger.kw.perm').split(' '),
      })
    }
    for(const sc of activeCaps.providerSlashCommands){
      if(!sc||typeof sc.cmd!=='string')continue
      const cmd=sc.cmd.startsWith('/')?sc.cmd:`/${sc.cmd}`
      list.push({
        id:`prov:${cmd}`,
        cmd,
        label:cmd,
        desc:sc.desc||sc.description||'',
        ...(sc.fill?{badge:{cmd,fill:sc.fill},fill:sc.fill}:{}),
        keywords:Array.isArray(sc.keywords)?sc.keywords:[cmd.slice(1)],
      })
    }
    for(const contrib of composerRegistry.list('slash-commands',{state:st,api:pluginApi})){
      const extra=typeof contrib.resolve==='function'?contrib.resolve({state:st,api:pluginApi}):[]
      for(const sc of extra||[]){
        if(!sc||typeof sc.cmd!=='string')continue
        const cmd=sc.cmd.startsWith('/')?sc.cmd:`/${sc.cmd}`
        list.push({
          id:`ext:${contrib.id}:${cmd}`,
          cmd,
          label:cmd,
          desc:sc.desc||sc.description||'',
          ...(typeof sc.run==='function'?{run:sc.run}:{}),
          ...(sc.fill?{badge:{cmd,fill:sc.fill},fill:sc.fill}:{}),
          keywords:Array.isArray(sc.keywords)?sc.keywords:[cmd.slice(1)],
        })
      }
    }
    if(activeSessionManager&&draft&&!String(draft.id).startsWith('unsaved-')){
      list.push({
        id:'fork',
        cmd:'/fork',
        label:'/fork',
        desc:convText('composer.slash.forkDesc'),
        run:()=>void controller.forkConversation(draft.id),
        keywords:convText('trigger.kw.fork').split(' '),
      })
    }
    list.push({
      id:'clear',
      cmd:'/clear',
      label:'/clear',
      desc:convText('trigger.slash.clearDesc'),
      run:()=>openHomeNewTask(),
      keywords:convText('trigger.kw.clear').split(' '),
    })
    return list
  }

  function buildActiveTriggerItems(hit,st){
    if(!hit)return []
    const draft=st.activeDraft
    if(hit.kind==='slash'){
      return filterTriggerItems(collectSlashCommands(st),hit.query,10)
    }

    // `@` mention candidates: active workspace, projects, connected agents, and current attachments
    const candidates=[]
    const boundProj=draft?.projectId
      ?(st.projects||[]).find(p=>p.id===draft.projectId)
      :st.workspace
    if(boundProj?.path){
      candidates.push({
        id:`workspace:${boundProj.name}`,
        label:`@${boundProj.name}`,
        insert:`@${boundProj.path}`,
        desc:`${convText('trigger.mention.workspaceDesc')} · ${boundProj.path}`,
        keywords:['workspace','project',boundProj.name,boundProj.path],
      })
    }
    for(const prov of liveProviders){
      const short=prov.shortName||formatAgentShortName(prov.agentId,prov.title)
      candidates.push({
        id:`agent:${prov.agentId}`,
        label:`@${short}`,
        insert:`@${short}`,
        desc:`${convText('trigger.mention.agentDesc')} · ${prov.title}`,
        keywords:['agent',short,prov.title,prov.agentId],
      })
    }
    for(const att of draft?.attachments||[]){
      candidates.push({
        id:`att:${att.id}`,
        label:`@${att.name}`,
        insert:`@${att.path||att.name}`,
        desc:convText('trigger.mention.attDesc'),
        keywords:['file','attachment',att.name],
      })
    }
    return filterTriggerItems(candidates,hit.query,10)
  }

  function acceptTriggerCandidate(candidate){
    const st=controller.getState()
    const draft=st.activeDraft
    const hit=ui.activeTrigger
    if(!draft||!hit||!candidate)return
    ui.activeTrigger=null
    ui.triggerIndex=0
    triggerMenuBar.hidden=true

    if(hit.kind==='slash'){
      const stripped=applyTriggerReplacement(composerTextarea.value,hit,'',{trailingSpace:false})
      composerTextarea.value=stripped.text
      syncTextareaRows(stripped.text)
      if(candidate.collabMode){
        controller.patchDraft(draft.id,{
          text:stripped.text,
          viewState:{...(draft.viewState||{}),collaborationMode:candidate.collabMode},
        })
        const modeObj=COLLABORATION_MODES.find(m=>m.id===candidate.collabMode)
        if(modeObj)showToast(convText('toast.collabChanged',{label:modeObj.label}))
      }else{
        controller.patchDraft(draft.id,{text:stripped.text})
      }
      if(candidate.badge){
        ui.commandBadge=candidate.badge
        renderCommandBadge()
      }
      if(typeof candidate.run==='function'){
        candidate.run()
        return
      }
      render(controller.getState())
      composerTextarea.focus()
      try{composerTextarea.setSelectionRange(stripped.caret,stripped.caret)}catch{}
      return
    }

    const rep=applyTriggerReplacement(composerTextarea.value,hit,candidate.insert||candidate.label,{trailingSpace:true})
    composerTextarea.value=rep.text
    syncTextareaRows(rep.text)
    controller.patchDraft(draft.id,{text:rep.text})
    composerTextarea.focus()
    try{composerTextarea.setSelectionRange(rep.caret,rep.caret)}catch{}
    renderTriggerMenu()
  }

  function renderCommandBadge(){
    commandBadgeBar.replaceChildren()
    if(!ui.commandBadge){
      commandBadgeBar.hidden=true
      return
    }
    commandBadgeBar.hidden=false
    const pill=el(doc,'span','composer-cmd-badge')
    pill.append(el(doc,'strong',undefined,ui.commandBadge.cmd))
    const rm=el(doc,'button','composer-cmd-badge-rm','×')
    rm.type='button'
    rm.title=convText('trigger.badgeRemoveTip')
    rm.setAttribute('aria-label',convText('trigger.badgeRemoveTip'))
    rm.addEventListener('click',()=>{
      ui.commandBadge=null
      renderCommandBadge()
      composerTextarea.focus()
    })
    pill.append(rm)
    commandBadgeBar.append(pill)
  }

  function renderTriggerMenu(){
    triggerMenuBar.replaceChildren()
    const st=controller.getState()
    const hit=ui.activeTrigger
    const items=hit?buildActiveTriggerItems(hit,st):[]
    if(!hit||items.length===0){
      triggerMenuBar.hidden=true
      return
    }
    if(ui.triggerIndex>=items.length)ui.triggerIndex=0
    triggerMenuBar.hidden=false
    triggerMenuBar.append(
      el(doc,'div','trigger-menu-head',convText(hit.kind==='slash'?'trigger.slashHeading':'trigger.mentionHeading')),
    )
    const list=el(doc,'div','trigger-menu-list')
    items.forEach((item,idx)=>{
      const active=idx===ui.triggerIndex
      const btn=el(doc,'button',`trigger-menu-item${active?' is-active':''}`)
      btn.type='button'
      btn.setAttribute('role','option')
      btn.setAttribute('aria-selected',String(active))
      btn.title=`${item.label} — ${item.desc||''}`
      btn.append(
        el(doc,'strong','trigger-item-cmd',item.label),
        el(doc,'span','trigger-item-desc',item.desc||''),
      )
      btn.addEventListener('mousedown',e=>e.preventDefault())
      btn.addEventListener('click',()=>acceptTriggerCandidate(item))
      list.append(btn)
    })
    triggerMenuBar.append(list)
  }

  function refreshCaretTrigger(){
    const hit=detectInputTrigger(composerTextarea.value,composerTextarea.selectionStart,{
      hasBadge:Boolean(ui.commandBadge),
    })
    const prevKey=ui.activeTrigger?`${ui.activeTrigger.kind}:${ui.activeTrigger.query}`:''
    const nextKey=hit?`${hit.kind}:${hit.query}`:''
    ui.activeTrigger=hit
    if(prevKey!==nextKey)ui.triggerIndex=0
    renderTriggerMenu()
  }

  function syncTextareaRows(text){
    const raw=String(text!==undefined?text:(composerTextarea.value||''))
    const lineCount=raw.split('\n').length
    const cardWidth=composerCard.clientWidth||520
    const charsPerLine=Math.max(24,Math.floor((cardWidth-40)/9))
    const approxWrap=Math.ceil(raw.length/charsPerLine)
    let targetRows=Math.min(8,Math.max(2,Math.max(lineCount,approxWrap)))
    const win=doc.defaultView
    if(composerTextarea.isConnected&&win?.getComputedStyle){
      composerTextarea.rows=2
      const cs=win.getComputedStyle(composerTextarea)
      const lh=parseFloat(cs.lineHeight)||21
      const pad=(parseFloat(cs.paddingTop)||0)+(parseFloat(cs.paddingBottom)||0)
      const sh=composerTextarea.scrollHeight
      if(sh>pad+lh){
        targetRows=Math.min(8,Math.max(2,Math.ceil((sh-pad)/lh)))
      }
    }
    composerTextarea.rows=targetRows
  }

  let composerResizeObserver=null
  if(doc.defaultView?.ResizeObserver){
    composerResizeObserver=new doc.defaultView.ResizeObserver(()=>{
      if(!destroyed&&composerTextarea.isConnected)syncTextareaRows(composerTextarea.value)
    })
    composerResizeObserver.observe(composerCard)
  }

  // Drag & Drop files onto Composer
  composerCard.addEventListener('dragover',ev=>{
    if(ev.dataTransfer?.types?.includes('Files')){
      ev.preventDefault()
      composerCard.classList.add('is-dragover')
    }
  })
  composerCard.addEventListener('dragleave',()=>{
    composerCard.classList.remove('is-dragover')
  })
  composerCard.addEventListener('drop',ev=>{
    composerCard.classList.remove('is-dragover')
    const files=Array.from(ev.dataTransfer?.files||[])
    if(!files.length)return
    ev.preventDefault()
    const st=controller.getState()
    const draft=st.activeDraft
    if(!draft)return
    const remaining=Math.max(0,MAX_ATTACHMENTS-(draft.attachments?.length||0))
    if(remaining===0){
      showToast(convText('toast.attLimit',{max:MAX_ATTACHMENTS}))
      return
    }
    const slice=files.slice(0,remaining)
    try{
      const added=slice.map(f=>fileAttachment({
        name:f.name,
        path:f.path||`${f.name} (${Math.max(1,Math.round((f.size||0)/1024))} KB)`,
        kind:String(f.type||'').startsWith('image/')?'image':'file',
      }))
      if(added.length>0){
        controller.patchDraft(draft.id,{attachments:[...(draft.attachments||[]),...added]})
        showToast(convText('toast.attDropped',{count:added.length}))
      }
    }catch(err){
      showToast(err?.message||convText('toast.attDropFailed'))
    }
  })

  composerTextarea.addEventListener('input',()=>{
    const st=controller.getState()
    if(!st.activeDraft)return
    ui.historyBrowseIndex=-1
    syncTextareaRows(composerTextarea.value)
    refreshCaretTrigger()
    controller.patchDraft(st.activeDraft.id,{text:composerTextarea.value})
  })
  composerTextarea.addEventListener('click',()=>refreshCaretTrigger())
  composerTextarea.addEventListener('blur',()=>{
    setTimeout(()=>{
      if(!destroyed&&doc.activeElement!==composerTextarea){
        ui.activeTrigger=null
        triggerMenuBar.hidden=true
      }
    },120)
  })

  composerTextarea.addEventListener('paste',ev=>{
    const files=Array.from(ev.clipboardData?.files||[])
    if(!files.length)return
    ev.preventDefault()
    const st=controller.getState()
    const draft=st.activeDraft
    if(!draft)return
    const remaining=Math.max(0,MAX_ATTACHMENTS-(draft.attachments?.length||0))
    if(remaining===0){
      showToast(convText('toast.attLimit',{max:MAX_ATTACHMENTS}))
      return
    }
    const now=new Date()
    const stamp=`${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`
    try{
      const added=files.slice(0,remaining).map((f,idx)=>{
        const isImg=String(f.type||'').startsWith('image/')
        const ext=(String(f.type||'').split('/')[1]||'png').replace(/[^a-z0-9]/gi,'')||'png'
        const imgPrefix=convText('composer.pasteImagePrefix',{stamp})
        const filePrefix=convText('composer.pasteFilePrefix',{stamp})
        const name=(f.name&&f.name!=='image.png')?f.name:(isImg?`${imgPrefix}${idx?`-${idx+1}`:''}.${ext}`:`${filePrefix}${idx?`-${idx+1}`:''}`)
        return fileAttachment({
          name,
          path:f.path||`${name} (${Math.max(1,Math.round((f.size||0)/1024))} KB)`,
          kind:isImg?'image':'file',
        })
      })
      if(added.length>0){
        controller.patchDraft(draft.id,{attachments:[...(draft.attachments||[]),...added]})
        showToast(convText('toast.attPasted',{count:added.length}))
      }
    }catch(err){
      showToast(err?.message||convText('toast.attPasteFailed'))
    }
  })

  composerTextarea.addEventListener('keydown',ev=>{
    if(ev.isComposing||ev.keyCode===229||ev.getModifierState?.('AltGraph'))return

    // Caret `/` & `@` trigger autocomplete & removable Command Badge (DSH + CodePilot)
    const stForTrig=controller.getState()
    const trigItems=ui.activeTrigger?buildActiveTriggerItems(ui.activeTrigger,stForTrig):[]
    const trigDecision=resolveTriggerKeyAction(ev,{
      menuOpen:Boolean(ui.activeTrigger&&trigItems.length>0&&!triggerMenuBar.hidden),
      itemCount:trigItems.length,
      hasBadge:Boolean(ui.commandBadge),
      caretStart:composerTextarea.selectionStart,
      caretEnd:composerTextarea.selectionEnd,
    })
    if(trigDecision.action==='move'){
      ev.preventDefault()
      ui.triggerIndex=cycleTriggerIndex(ui.triggerIndex,trigItems.length,trigDecision.delta)
      renderTriggerMenu()
      return
    }
    if(trigDecision.action==='accept'){
      ev.preventDefault()
      acceptTriggerCandidate(trigItems[ui.triggerIndex]||trigItems[0])
      return
    }
    if(trigDecision.action==='dismiss'){
      ev.preventDefault()
      ev.stopPropagation()
      ui.activeTrigger=null
      triggerMenuBar.hidden=true
      return
    }
    if(trigDecision.action==='remove-badge'){
      ev.preventDefault()
      ui.commandBadge=null
      renderCommandBadge()
      return
    }

    // Alt+ArrowUp recalls the latest queued follow-up message back into the composer for editing (Codex / Goose pattern)
    if(ev.altKey&&!ev.ctrlKey&&!ev.metaKey&&!ev.shiftKey&&ev.key==='ArrowUp'){
      const st=controller.getState()
      const q=st.activeQueue||[]
      if(q.length>0&&typeof controller.takeQueuedForEdit==='function'){
        ev.preventDefault()
        const lastItem=q[q.length-1]
        const popped=controller.takeQueuedForEdit(lastItem.id)
        if(popped){
          const merged=composerTextarea.value?`${composerTextarea.value}\n${popped}`:popped
          composerTextarea.value=merged
          syncTextareaRows(merged)
          if(st.activeDraft)controller.patchDraft(st.activeDraft.id,{text:merged})
          showToast(convText('toast.recalledQueued'))
        }
        return
      }
    }

    // ArrowUp / ArrowDown sent-message history recall when draft is empty or currently browsing recalled messages
    if(!ev.ctrlKey&&!ev.metaKey&&!ev.altKey&&!ev.shiftKey&&(ev.key==='ArrowUp'||ev.key==='ArrowDown')){
      const atEnd=composerTextarea.selectionStart===composerTextarea.value.length&&
        composerTextarea.selectionEnd===composerTextarea.value.length
      if(atEnd){
        const st=controller.getState()
        const sentMessages=(st.activeTimeline?.events||[])
          .filter(e=>e.kind==='user'&&e.text?.trim())
          .map(e=>e.text.trim())
        if(sentMessages.length>0&&(composerTextarea.value===''||ui.historyBrowseIndex>=0)){
          if(ev.key==='ArrowUp'){
            if(ui.historyBrowseIndex<0){
              ui.historySavedDraft=composerTextarea.value
              ui.historyBrowseIndex=sentMessages.length-1
            }else if(ui.historyBrowseIndex>0){
              ui.historyBrowseIndex-=1
            }
            ev.preventDefault()
            const recalled=sentMessages[ui.historyBrowseIndex]
            composerTextarea.value=recalled
            syncTextareaRows(recalled)
            if(st.activeDraft)controller.patchDraft(st.activeDraft.id,{text:recalled})
            return
          }else if(ev.key==='ArrowDown'&&ui.historyBrowseIndex>=0){
            ev.preventDefault()
            if(ui.historyBrowseIndex<sentMessages.length-1){
              ui.historyBrowseIndex+=1
              const recalled=sentMessages[ui.historyBrowseIndex]
              composerTextarea.value=recalled
              syncTextareaRows(recalled)
              if(st.activeDraft)controller.patchDraft(st.activeDraft.id,{text:recalled})
            }else{
              ui.historyBrowseIndex=-1
              composerTextarea.value=ui.historySavedDraft
              syncTextareaRows(ui.historySavedDraft)
              if(st.activeDraft)controller.patchDraft(st.activeDraft.id,{text:ui.historySavedDraft})
            }
            return
          }
        }
      }
    }

    // Configurable Send Key (`Enter` vs `Ctrl+Enter`); while busy the complementary key
    // uses the other delivery mode (steer <-> queue), matching DSH composer semantics.
    if(ev.key==='Enter'){
      const wantsCtrl=ui.sendKey==='Ctrl+Enter'
      const ctrlPressed=ev.ctrlKey||ev.metaKey
      const busy=['running','queued','waiting_approval'].includes(controller.getState().activeTimeline?.state)
      const other=ui.sendMode==='queue'?'steer':'queue'
      if(wantsCtrl&&ctrlPressed&&!ev.shiftKey){
        ev.preventDefault()
        void handleSend()
      }else if(!wantsCtrl&&!ev.shiftKey&&!ctrlPressed&&!ev.altKey){
        ev.preventDefault()
        void handleSend()
      }else if(busy&&!wantsCtrl&&ctrlPressed&&!ev.shiftKey&&!ev.altKey){
        ev.preventDefault()
        void handleSend(other)
      }
    }
  })

  const composerControls=el(doc,'div','composer-controls')
  composerCard.append(attachmentBar,commandBadgeBar,composerTextarea,composerControls)

  const composerMetaBar=el(doc,'div','composer-meta-bar')
  composerUnit.append(triggerMenuBar,composerCard,composerMetaBar)

  let boundComposerDraftId=''

  function applyPermissionSelection(draft,preset){
    if(preset.requiresConfirm&&draft.viewState?.permissionMode!==preset.id){
      openModal({
        type:'confirm-permission',
        draft,
        preset,
      })
      return
    }
    controller.patchDraft(draft.id,{
      viewState:{...(draft.viewState||{}),permissionMode:preset.id},
    })
    showToast(convText('toast.permChanged',{label:preset.label}))
  }

  async function handleSend(explicitAction){
    const st=controller.getState()
    const draft=st.activeDraft
    if(!draft)return
    const rawInputText=composerTextarea.value.trim()
    const badgeFill=ui.commandBadge?.fill||''
    const rawText=badgeFill?(badgeFill+rawInputText).trim():rawInputText

    // Direct `/permission <preset>` command support (ported from DeepSeek Harness `ui-permission-presets`)
    if(rawText.startsWith('/permission')){
      const arg=rawText.slice('/permission'.length).trim().toLowerCase()
      if(!arg){
        rememberMenuTrigger(composerTextarea)
        ui.openPopover='permission'
        render(st)
        return
      }
      const matched=PERMISSION_PRESETS.find(p=>
        p.id===arg||p.label===arg||p.enLabel.toLowerCase()===arg||(arg==='auto'&&p.id==='auto-review')
      )
      if(matched){
        composerTextarea.value=''
        syncTextareaRows('')
        controller.patchDraft(draft.id,{
          text:'',
          viewState:{...(draft.viewState||{}),permissionMode:matched.id},
        })
        showToast(convText('toast.permCmdChanged',{label:matched.label}))
        return
      }
    }

    if(!rawText&&!(draft.attachments?.length))return

    const tlState=st.activeTimeline?.state||'idle'
    const isBusy=['running','queued','waiting_approval'].includes(tlState)
    const action=explicitAction||(isBusy?ui.sendMode:'send')

    const blockReason=draft.viewState?.permissionMode==='draft-only'||tlState==='unknown_outcome'
      ?agentCommandBlockReason(st.activeTimeline,undefined,draft)
      :undefined
    if(blockReason){
      showToast(blockReason)
      return
    }

    const activeCaps=resolveActiveCapabilities(st)
    if(productionMode&&!activeCaps.hasAgentSlot){
      controller.patchDraft(draft.id,{text:composerTextarea.value})
      void controller.flush()
      showToast(convText('composer.noAgentSendGuide'))
      render(controller.getState())
      return
    }

    const preSendPatch={}
    if(activeCaps.activeProvider&&draft.agentId!==activeCaps.activeProvider.agentId){
      preSendPatch.agentId=activeCaps.activeProvider.agentId
    }
    if(activeCaps.hasModelSlot&&activeCaps.selectedModelId&&draft.model!==activeCaps.selectedModelId){
      preSendPatch.model=activeCaps.selectedModelId
    }
    if(Object.keys(preSendPatch).length>0){
      controller.patchDraft(draft.id,preSendPatch)
    }

    try{
      ui.historyBrowseIndex=-1
      if(liveProviders.length>0&&!liveProviders.some(p=>p.agentId===draft.agentId)){
        controller.patchDraft(draft.id,{agentId:liveProviders[0].agentId})
      }
      await controller.submitTurn({action,text:rawText})
      ui.commandBadge=null
      ui.activeTrigger=null
      renderCommandBadge()
      triggerMenuBar.hidden=true
      composerTextarea.value=''
      syncTextareaRows('')
    }catch(err){
      showToast(err?.message||convText('toast.sendFailed'))
    }
  }

  // Draggable sidebar & inspector resizers (snap to discrete CSS attribute steps: 100% CSP safe!)
  let activeResize='' // '' | 'sidebar' | 'inspector'
  const onPointerMove=ev=>{
    if(!activeResize)return
    const rect=root.getBoundingClientRect()
    if(activeResize==='sidebar'){
      const nextStep=nearestStep(ev.clientX-rect.left,SIDEBAR_WIDTH_STEPS,252)
      if(nextStep!==ui.sidebarWidth){
        ui.sidebarWidth=nextStep
        root.dataset.sidebarW=String(nextStep)
        sidebarResizer.setAttribute('aria-valuenow',String(nextStep))
      }
    }else if(activeResize==='inspector'){
      const nextStep=nearestStep(rect.right-ev.clientX,INSPECTOR_WIDTH_STEPS,276)
      if(nextStep!==ui.inspectorWidth){
        ui.inspectorWidth=nextStep
        root.dataset.inspectorW=String(nextStep)
        inspectorResizer.setAttribute('aria-valuenow',String(nextStep))
      }
    }
  }
  const onPointerUp=()=>{
    if(!activeResize)return
    activeResize=''
    sidebarResizer.classList.remove('is-dragging')
    inspectorResizer.classList.remove('is-dragging')
    persistUiPreferences()
  }
  sidebarResizer.addEventListener('pointerdown',ev=>{
    if(!ui.sidebarOpen)return
    ev.preventDefault()
    activeResize='sidebar'
    sidebarResizer.classList.add('is-dragging')
  })
  sidebarResizer.addEventListener('keydown',ev=>{
    if(ev.isComposing||ev.keyCode===229||ev.altKey||ev.ctrlKey||ev.metaKey)return
    if(ev.key!=='ArrowLeft'&&ev.key!=='ArrowRight')return
    ev.preventDefault()
    const idx=Math.max(0,SIDEBAR_WIDTH_STEPS.indexOf(ui.sidebarWidth))
    const nextIdx=Math.min(SIDEBAR_WIDTH_STEPS.length-1,Math.max(0,idx+(ev.key==='ArrowRight'?1:-1)))
    ui.sidebarWidth=SIDEBAR_WIDTH_STEPS[nextIdx]
    root.dataset.sidebarW=String(ui.sidebarWidth)
    sidebarResizer.setAttribute('aria-valuenow',String(ui.sidebarWidth))
    persistUiPreferences()
  })
  inspectorResizer.addEventListener('pointerdown',ev=>{
    if(!ui.inspectorOpen)return
    ev.preventDefault()
    activeResize='inspector'
    inspectorResizer.classList.add('is-dragging')
  })
  inspectorResizer.addEventListener('keydown',ev=>{
    if(ev.isComposing||ev.keyCode===229||ev.altKey||ev.ctrlKey||ev.metaKey)return
    if(ev.key!=='ArrowLeft'&&ev.key!=='ArrowRight')return
    ev.preventDefault()
    const idx=Math.max(0,INSPECTOR_WIDTH_STEPS.indexOf(ui.inspectorWidth))
    const nextIdx=Math.min(INSPECTOR_WIDTH_STEPS.length-1,Math.max(0,idx+(ev.key==='ArrowLeft'?1:-1)))
    ui.inspectorWidth=INSPECTOR_WIDTH_STEPS[nextIdx]
    root.dataset.inspectorW=String(ui.inspectorWidth)
    inspectorResizer.setAttribute('aria-valuenow',String(ui.inspectorWidth))
    persistUiPreferences()
  })

  const onDocClick=ev=>{
    const target=ev.target
    if(!(target instanceof doc.defaultView.Node))return
    activeSessionManager?.onOutsideClick?.(target)
    if(
      target.closest('.conv-context-menu')||
      target.closest('.task-menu-btn')||
      target.closest('.popover-anchor')
    ){
      return
    }
    closeMenus()
  }

  function findActiveApprovalEvent(tl){
    if(!tl||tl.state==='unknown_outcome')return null
    const list=tl.events||[]
    for(let i=list.length-1;i>=0;i-=1){
      const ev=list[i]
      if(ev.kind==='approval'&&ev.request&&!ev.request.stale&&!ev.request.decision&&ev.status!=='succeeded'){
        return ev
      }
    }
    return null
  }

  const onDocKeyDown=ev=>{
    if(!root.isConnected||ev.isComposing||ev.keyCode===229||ev.getModifierState?.('AltGraph'))return
    if(ev.key==='Escape'){
      if(ui.modal){
        ev.preventDefault()
        const prevModalTrigger=lastModalTriggerEl
        lastModalTriggerEl=null
        ui.modal=null
        render(controller.getState())
        if(prevModalTrigger&&prevModalTrigger.isConnected){
          queueMicrotask(()=>{try{prevModalTrigger.focus()}catch{}})
        }
        return
      }
      if(activeSessionManager?.handleEscape?.()){
        ev.preventDefault()
        return
      }
      if(ui.toolbarMenuOpen||ui.openPopover){
        ev.preventDefault()
        closeMenus({restoreFocus:true})
        return
      }
      if(ui.rejectNoteReqId){
        ui.rejectNoteReqId=''
        ui.rejectNoteText=''
        render(controller.getState())
        return
      }
      if(ui.findOpen){
        ui.findOpen=false
        ui.findQuery=''
        ui.findIndex=0
        ui.timelineRev+=1
        render(controller.getState())
        return
      }
      // Double-Esc within 500ms stops active run (ported from DeepSeek Harness `Esc Esc`)
      const now=Date.now()
      const stNow=controller.getState()
      const tlState=stNow.activeTimeline?.state
      if(stNow.activeRun||tlState==='running'||tlState==='queued'){
        if(now-ui.lastEscapeAt<=500){
          ui.lastEscapeAt=0
          void controller.cancelActiveRun()
          showToast(convText('toast.stopRequestedEsc'))
          return
        }
        ui.lastEscapeAt=now
        showToast(convText('toast.pressEscAgain'))
      }
      return
    }
    if((ev.ctrlKey||ev.metaKey)&&!ev.shiftKey&&!ev.altKey&&ev.key.toLowerCase()==='f'&&ui.subview==='conversation'){
      const stNow=controller.getState()
      if((stNow.activeTimeline?.events?.length||0)>0){
        ev.preventDefault()
        ui.findOpen=true
        ui.timelineRev+=1
        render(stNow)
        queueMicrotask(()=>{
          stageCache.findInput?.focus()
          stageCache.findInput?.select()
        })
        return
      }
    }
    if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='n'){
      ev.preventDefault()
      openHomeNewTask()
    }
    if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='b'){
      if(hostRailToggle)return
      if(!activeSessionManager&&!onToggleHostRail)return
      ev.preventDefault()
      onToggleHostRail?.()
      if(activeSessionManager){
        ui.sidebarOpen=!ui.sidebarOpen
        render(controller.getState())
      }
    }
    if(ev.key==='F2'&&!ui.modal){
      const active=controller.getState().activeDraft
      if(active){
        ev.preventDefault()
        openModal({type:'rename',draft:active,value:active.title})
      }
    }
    // Single-key Y / A / N shortcuts for active pinned approval when not typing in an input
    if(!ev.ctrlKey&&!ev.metaKey&&!ev.altKey&&!ui.modal&&!ui.openPopover&&!activeSessionManager?.isInlineEditing?.()){
      const activeEl=doc.activeElement
      const tag=activeEl?.tagName?.toLowerCase()||''
      const isEditable=tag==='input'||tag==='textarea'||tag==='select'||Boolean(activeEl?.isContentEditable)
      if(!isEditable){
        const k=ev.key.toLowerCase()
        if(k==='y'||k==='a'||k==='n'){
          const stNow=controller.getState()
          const pendingEv=findActiveApprovalEvent(stNow.activeTimeline)
          const block=agentCommandBlockReason(stNow.activeTimeline,pendingEv,stNow.activeDraft)
          if(pendingEv?.request&&!block){
            ev.preventDefault()
            const decision=k==='y'?'allow_once':k==='a'?'allow_session':'deny'
            const label=convText(k==='y'?'toast.approvedOnce':k==='a'?'toast.approvedSession':'toast.deniedApproval')
            void controller.resolveApproval({
              requestId:pendingEv.request.id,
              expectedRevision:pendingEv.request.revision,
              decision,
            }).then(()=>showToast(label)).catch(err=>showToast(err?.message||convText('toast.approvalFailed')))
          }
        }
      }
    }
  }

  const onBeforeUnload=ev=>{
    if(destroyed)return
    if(typeof controller.isCloseReady==='function'&&!controller.isCloseReady()){
      if(typeof controller.flushForClose==='function'){
        void controller.flushForClose().catch(()=>{})
      }
      ev.preventDefault()
      ev.returnValue=''
    }
  }

  const onHostHomeClick=()=>{
    if(destroyed||!root.isConnected)return
    if(hostHomeBtn?.getAttribute('aria-pressed')==='true'){
      openHomeNewTask()
    }
  }
  hostHomeBtn?.addEventListener?.('click',onHostHomeClick,true)

  let hostRailObserver=null
  if(hostRail&&doc.defaultView?.MutationObserver){
    let lastRailInert=Boolean(hostRail.inert)
    hostRailObserver=new doc.defaultView.MutationObserver(()=>{
      if(destroyed)return
      const nextInert=Boolean(hostRail.inert)
      if(nextInert===lastRailInert)return
      lastRailInert=nextInert
      ui.sidebarOpen=!nextInert
      render(controller.getState())
    })
    hostRailObserver.observe(hostRail,{attributes:true,attributeFilter:['inert']})
  }

  doc.addEventListener('pointermove',onPointerMove)
  doc.addEventListener('pointerup',onPointerUp)
  doc.addEventListener('click',onDocClick)
  doc.addEventListener('keydown',onDocKeyDown)
  doc.defaultView?.addEventListener?.('beforeunload',onBeforeUnload)

  function attachRovingKeyboardNav(container,itemSelector){
    container.addEventListener('keydown',ev=>{
      if(ev.isComposing||ev.keyCode===229||ev.altKey||ev.ctrlKey||ev.metaKey)return
      if(!['ArrowDown','ArrowUp','Home','End'].includes(ev.key))return
      const items=[...container.querySelectorAll(itemSelector)]
      if(!items.length)return
      ev.preventDefault()
      ev.stopPropagation()
      const cur=items.indexOf(doc.activeElement)
      const next=ev.key==='Home'?0:ev.key==='End'?items.length-1:
        cur<0?(ev.key==='ArrowUp'?items.length-1:0):(cur+(ev.key==='ArrowDown'?1:items.length-1))%items.length
      items[next]?.focus()
    })
  }

  function attachPopoverA11y(pop,label){
    pop.setAttribute('role','menu')
    if(label)pop.setAttribute('aria-label',label)
    attachRovingKeyboardNav(pop,'button:not(:disabled), input:not(:disabled)')
    return pop
  }

  function buildContextMenuNode(actions,isDropup=false){
    const menu=el(doc,'div',`conv-context-menu${isDropup?' is-dropup':''}`)
    menu.setAttribute('role','menu')
    attachRovingKeyboardNav(menu,'[role="menuitem"]:not(:disabled)')
    for(const act of actions){
      if(act.dividerBefore){
        menu.append(el(doc,'div','conv-menu-divider'))
      }
      const btn=el(doc,'button',`conv-menu-item${act.danger?' is-danger':''}`)
      btn.type='button'
      btn.setAttribute('role','menuitem')
      btn.title=act.tip||act.title||act.label
      btn.append(el(doc,'span','conv-menu-label',act.label))
      if(act.shortcut){
        btn.append(el(doc,'kbd','conv-menu-kbd',act.shortcut))
      }
      btn.addEventListener('click',ev=>{
        ev.stopPropagation()
        rememberModalTrigger(lastMenuTriggerEl)
        closeMenus()
        act.run()
      })
      menu.append(btn)
    }
    queueMicrotask(()=>{
      menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus()
    })
    return menu
  }

  const sessionControlApi=Object.freeze({
    getState:()=>controller.getState(),
    isSidebarOpen:()=>Boolean(ui.sidebarOpen),
    setSidebarOpen(open){
      ui.sidebarOpen=Boolean(open)
      render(controller.getState())
    },
    getSidebarWidth:()=>ui.sidebarWidth,
    getSidebarGroupBy:()=>ui.sidebarGroupBy,
    setSidebarGroupBy(mode){
      if(['project','time'].includes(mode)){
        ui.sidebarGroupBy=mode
        render(controller.getState())
      }
    },
    discoverExternalSessions:params=>typeof controller.discoverExternalSessions==='function'
      ?controller.discoverExternalSessions(params)
      :Promise.resolve({counts:{total:0,claudeCode:0,codex:0},items:[]}),
    importExternalSession:params=>typeof controller.importExternalSession==='function'
      ?controller.importExternalSession(params)
      :Promise.resolve(null),
    getSubview:()=>ui.subview,
    setSubview(mode){
      if(['conversation','archive','pending'].includes(mode)){
        ui.subview=mode
        render(controller.getState())
      }
    },
    openHomeNewTask:opts=>openHomeNewTask(opts),
    selectSession(id){
      ui.subview='conversation'
      ui.selectedEventId=''
      closeMenus()
      return controller.selectConversation(id)
    },
    searchCatalog:q=>controller.searchCatalog(q),
    turnCatalog:(kind,dir)=>controller.turnCatalog(kind,dir),
    renameSession(id,title){
      const clean=String(title||'').trim()
      if(!validLocalName(clean))return false
      return controller.patchDraft(id,{title:clean})
    },
    setPinned:(id,pinned)=>controller.patchDraft(id,{pinned:Boolean(pinned)}),
    setArchived:(id,archived)=>controller.patchDraft(id,{archived:Boolean(archived),...(archived?{pinned:false}:{})}),
    moveToProject:(id,projectId)=>controller.patchDraft(id,{projectId:projectId||undefined}),
    forkSession:id=>controller.forkConversation(id),
    markUnread:(id,unread)=>controller.markUnread(id,Boolean(unread)),
    exportMarkdown:id=>controller.exportMarkdown(id),
    deleteSession:id=>controller.deleteConversation(id),
    addProject:({name,path})=>controller.addProject({name,path}),
    renameProject(id,name){
      const clean=String(name||'').trim()
      if(!validLocalName(clean))return Promise.resolve(null)
      return controller.updateProject({id,name:clean})
    },
    openProject:id=>controller.openProject(id),
    resolveMenuActions:ctx=>menuRegistry.resolve(ctx),
    showToast,
    copyText:text=>writeClipboard(text),
    openPreviewModal:(title,content)=>openModal({type:'markdown-preview',title,content}),
    openRenameModal:(draft,trigger)=>openModal({type:'rename',draft,value:draft.title},trigger),
    openCustomDialog(spec,trigger){
      if(!spec||typeof spec.render!=='function')return
      openModal({type:'custom-dialog',spec},trigger)
    },
    closeWorkbenchMenus:opts=>closeMenus(opts),
    rerender:()=>{
      ui.sidebarRev+=1
      render(controller.getState())
    },
  })

  let lastSidebarKey=''
  function computeSidebarKey(state){
    const mgrId=activeSessionManager?.id||''
    const catKey=kind=>{
      const p=state.catalogs?.[kind]
      if(!p)return ''
      const rows=(p.items||[]).map(it=>
        `${it.id}:${it.revision}:${it.title}:${it.projectId||''}:${it.pinned?1:0}:${it.archived?1:0}:${it.updatedAt||''}:${it.statusMeta?.state||''}:${it.statusMeta?.unread?1:0}:${it.statusMeta?.pendingKind||''}:${it.contentSnippet?.text||''}:${it.matchSnippet?.text||''}`
      ).join('|')
      return `${p.loading?1:0}:${p.error||''}:${p.cursor||''}:${p.nextCursor||''}:${p.history?.length||0}:${p.query?.query||''}:${rows}`
    }
    const projs=(state.projects||[]).map(p=>`${p.id}:${p.name}:${p.path}:${p.archived?1:0}`).join('|')
    const ret=(state.retainedDrafts||[]).map(d=>`${d.id}:${d.title}:${d.projectId||''}:${d.archived?1:0}`).join('|')
    const ad=state.activeDraft
    const adKey=ad?`${ad.id}:${ad.title}:${ad.projectId||''}:${ad.pinned?1:0}:${ad.archived?1:0}:${ad.updatedAt||''}`:''
    const tl=state.activeTimeline
    const tlKey=tl?`${tl.taskId||''}:${tl.state||''}:${tl.unread?1:0}:${conversationPendingEvents(tl).length}`:''
    return [
      mgrId,
      activeSessionManager?.getRenderKey?.()||'',
      ui.sidebarOpen?1:0,
      ui.sidebarRev,
      ui.subview,
      ui.sidebarGroupBy,
      [...ui.collapsedProjects].sort().join(','),
      state.selectedId||'',
      state.workspace?.projectId||'',
      projs,
      ret,
      adKey,
      tlKey,
      catKey('pinned'),
      catKey('navigation'),
      catKey('archive'),
      catKey('search'),
    ].join('§')
  }

  function registerSessionManager(provider){
    if(!provider||typeof provider.id!=='string'||typeof provider.renderSidebar!=='function'){
      throw Error('invalid session manager contribution')
    }
    activeSessionManager=provider
    ui.timelineRev+=1
    ui.sidebarRev+=1
    lastSidebarKey=''
    provider.bind?.(sessionControlApi)
    render(controller.getState())
    return ()=>{
      if(activeSessionManager!==provider)return
      activeSessionManager=null
      ui.timelineRev+=1
      ui.sidebarRev+=1
      lastSidebarKey=''
      sidebarMountSlot.replaceChildren()
      sidebarMountSlot.hidden=true
      sidebarResizer.hidden=true
      if(ui.subview==='archive'||ui.subview==='pending'){
        ui.subview='conversation'
      }
      render(controller.getState())
    }
  }

  let lastReportedSidebarSig=''
  function reportSidebarStateToHost(){
    if(typeof onHomeSidebarStateChange!=='function')return
    const available=Boolean(activeSessionManager)
    const open=Boolean(available&&ui.sidebarOpen)
    const sig=`${available?1:0}:${open?1:0}`
    if(sig===lastReportedSidebarSig)return
    lastReportedSidebarSig=sig
    try{onHomeSidebarStateChange({available,open})}catch{}
  }

  function renderSessionManagerSlot(state){
    const showSidebar=Boolean(activeSessionManager&&ui.sidebarOpen)
    reportSidebarStateToHost()
    root.classList.toggle('is-sidebar-collapsed',!showSidebar)
    sidebarMountSlot.hidden=!showSidebar
    sidebarResizer.hidden=!showSidebar
    if(!activeSessionManager){
      lastSidebarKey=''
      sidebarMountSlot.replaceChildren()
      return
    }
    if(!showSidebar){
      lastSidebarKey=''
      return
    }
    const nextKey=computeSidebarKey(state)
    if(nextKey===lastSidebarKey&&sidebarMountSlot.childNodes.length>0)return
    lastSidebarKey=nextKey
    activeSessionManager.renderSidebar({
      doc,
      container:sidebarMountSlot,
      state,
      api:sessionControlApi,
    })
  }

  function isHomeLandingState(state){
    const rawEvents=state.activeTimeline?.events||[]
    return ui.subview==='conversation'&&rawEvents.length===0&&state.activeTimeline?.state!=='recovering'
  }

  function renderToolbar(state){
    toolbar.replaceChildren()
    const isLanding=isHomeLandingState(state)
    toolbar.classList.toggle('is-landing-toolbar',isLanding)
    const left=el(doc,'div','toolbar-left')

    if(activeSessionManager&&!hostHandlesHomeSidebar){
      const toggleSidebarBtn=el(doc,'button',`toolbar-icon-btn${ui.sidebarOpen?' is-active':''}`)
      toggleSidebarBtn.type='button'
      toggleSidebarBtn.setAttribute('aria-pressed',String(Boolean(ui.sidebarOpen)))
      toggleSidebarBtn.title=convText(ui.sidebarOpen?'toolbar.collapseSidebar':'toolbar.expandSidebar')
      toggleSidebarBtn.setAttribute('aria-label',toggleSidebarBtn.title)
      toggleSidebarBtn.append(icon(doc,ui.sidebarOpen?'sidebarFilled':'sidebar'))
      toggleSidebarBtn.addEventListener('click',()=>{
        ui.sidebarOpen=!ui.sidebarOpen
        render(controller.getState())
      })
      left.append(toggleSidebarBtn)
    }else if(!activeSessionManager&&!isLanding){
      const newChatBtn=el(doc,'button','toolbar-icon-btn')
      newChatBtn.type='button'
      newChatBtn.title=convText('toolbar.newChatTip')
      newChatBtn.setAttribute('aria-label',newChatBtn.title)
      newChatBtn.append(icon(doc,'plus'))
      newChatBtn.addEventListener('click',()=>openHomeNewTask())
      left.append(newChatBtn)
    }

    if(isLanding){
      const right=el(doc,'div','toolbar-right')
      if(state.conflict||state.saveStatus==='conflict'){
        const label=convText(state.conflict?.unknown?'toolbar.conflictUnknown':'toolbar.conflictVersion')
        const conflictBtn=el(doc,'button','save-pill is-conflict',label)
        conflictBtn.type='button'
        conflictBtn.title=convText('toolbar.conflictTip')
        conflictBtn.addEventListener('click',()=>{
          openModal({type:'conflict'},conflictBtn)
        })
        right.append(conflictBtn)
      }
      toolbar.append(left,right)
      return
    }

    const draft=state.activeDraft
    const proj=activeSessionManager
      ?(draft?.projectId?state.projects.find(p=>p.id===draft.projectId):state.workspace)
      :null
    const crumb=el(doc,'div','task-breadcrumb')
    if(ui.subview==='archive'||ui.subview==='pending'){
      const subTitle=activeSessionManager?.subviewTitle?.(ui.subview)||convText(ui.subview==='archive'?'toolbar.crumbArchive':'toolbar.crumbPending')
      crumb.append(el(doc,'span','crumb-ws',convText('toolbar.crumbWorkbench')),el(doc,'span','crumb-sep','/'),el(doc,'strong','crumb-title',subTitle))
    }else if(ui.subview==='notifications'){
      crumb.append(el(doc,'span','crumb-ws',convText('toolbar.crumbWorkbench')),el(doc,'span','crumb-sep','/'),el(doc,'strong','crumb-title',convText('toolbar.crumbNotifications')))
    }else if(draft){
      if(activeSessionManager){
        crumb.append(el(doc,'span','crumb-ws',proj?proj.name:convText('toolbar.crumbLocal')),el(doc,'span','crumb-sep','/'))
      }
      const titleBtn=el(doc,'button','crumb-title-btn',draft.title)
      titleBtn.type='button'
      titleBtn.title=convText('toolbar.renameTip')
      titleBtn.addEventListener('click',()=>{
        openModal({type:'rename',draft,value:draft.title},titleBtn)
      })
      crumb.append(titleBtn)

      const availableMenuActions=menuRegistry.resolve({draft,state})
      if(availableMenuActions.length>0){
        const menuAnchor=el(doc,'div','task-menu-anchor')
        const menuBtn=el(doc,'button',`toolbar-icon-btn task-menu-btn${ui.toolbarMenuOpen?' is-active':''}`)
        menuBtn.type='button'
        menuBtn.title=convText('toolbar.moreActionsTip')
        menuBtn.setAttribute('aria-label',convText('toolbar.moreActionsTip'))
        menuBtn.setAttribute('aria-expanded',String(ui.toolbarMenuOpen))
        menuBtn.append(icon(doc,'more'))
        menuBtn.addEventListener('click',ev=>{
          ev.stopPropagation()
          if(ui.toolbarMenuOpen){
            closeMenus({restoreFocus:true})
            return
          }
          rememberMenuTrigger(menuBtn)
          ui.toolbarMenuOpen=true
          ui.openPopover=''
          render(controller.getState())
        })
        menuAnchor.append(menuBtn)
        if(ui.toolbarMenuOpen){
          const dropdown=buildContextMenuNode(availableMenuActions,false)
          dropdown.classList.add('is-toolbar-menu')
          menuAnchor.append(dropdown)
        }
        crumb.append(menuAnchor)
      }
    }
    left.append(crumb)

    const right=el(doc,'div','toolbar-right')

    // Save / Conflict Review button (F-drive App.tsx line 983)
    if(state.conflict||state.saveStatus==='conflict'){
      const label=convText(state.conflict?.unknown?'toolbar.conflictUnknown':'toolbar.conflictVersion')
      const conflictBtn=el(doc,'button','save-pill is-conflict',label)
      conflictBtn.type='button'
      conflictBtn.title=convText('toolbar.conflictTip')
      conflictBtn.addEventListener('click',()=>{
        openModal({type:'conflict'},conflictBtn)
      })
      right.append(conflictBtn)
    }else{
      const saveText=convText(state.saveStatus==='saving'?'toolbar.saving':state.saveStatus==='dirty'?'toolbar.dirty':'toolbar.saved')
      const saveBtn=el(doc,'button','save-pill',saveText)
      saveBtn.type='button'
      saveBtn.title=convText('toolbar.saveTip')
      saveBtn.addEventListener('click',()=>void controller.flush())
      right.append(saveBtn)
    }

    if(ui.subview==='conversation'){
      // Timeline density segmented control (`精简 / 标准 / 详细`)
      const densityGroup=el(doc,'div','density-segmented')
      densityGroup.setAttribute('role','group')
      densityGroup.setAttribute('aria-label',convText('toolbar.densityAria'))
      for(const mode of ['Focus','Standard','Detailed']){
        const btn=el(doc,'button',`density-btn${ui.density===mode?' is-active':''}`,densityLabel(mode))
        btn.type='button'
        btn.title=densityTip(mode)
        btn.addEventListener('click',()=>{
          ui.density=mode
          render(controller.getState())
        })
        densityGroup.append(btn)
      }
      right.append(densityGroup)

      // Reading width segmented control (`紧凑 / 舒适 / 宽屏`)
      const widthGroup=el(doc,'div','density-segmented')
      widthGroup.setAttribute('role','group')
      widthGroup.setAttribute('aria-label',convText('width.aria'))
      for(const wMode of CONTENT_WIDTH_MODES){
        const wBtn=el(doc,'button',`density-btn${ui.contentWidth===wMode?' is-active':''}`,convText(`width.${wMode}`))
        wBtn.type='button'
        wBtn.title=convText(`width.tip.${wMode}`)
        wBtn.addEventListener('click',()=>{
          ui.contentWidth=wMode
          root.dataset.contentW=wMode
          render(controller.getState())
        })
        widthGroup.append(wBtn)
      }
      right.append(widthGroup)

      if((state.activeTimeline?.events?.length||0)>0){
        const findBtn=el(doc,'button',`toolbar-icon-btn${ui.findOpen?' is-active':''}`)
        findBtn.type='button'
        findBtn.title=convText('toolbar.findTip')
        findBtn.setAttribute('aria-label',convText('toolbar.findAria'))
        findBtn.append(icon(doc,'search'))
        findBtn.addEventListener('click',()=>{
          ui.findOpen=!ui.findOpen
          if(!ui.findOpen){
            ui.findQuery=''
            ui.findIndex=0
          }
          ui.timelineRev+=1
          render(controller.getState())
          if(ui.findOpen){
            queueMicrotask(()=>{
              stageCache.findInput?.focus()
              stageCache.findInput?.select()
            })
          }
        })
        right.append(findBtn)
      }
    }

    // Session Notification Bell button (F-drive App.tsx line 963 `NotificationList`)
    const notices=conversationNotifications(state.activeTimeline)
    const bellBtn=el(doc,'button',`toolbar-icon-btn${ui.subview==='notifications'?' is-active':''}`)
    bellBtn.type='button'
    bellBtn.title=convText('toolbar.noticesTip',{count:notices.length})
    bellBtn.setAttribute('aria-label',convText('toolbar.noticesAria'))
    bellBtn.append(icon(doc,'bell'))
    if(conversationPendingEvents(state.activeTimeline).length>0){
      bellBtn.append(el(doc,'span','toolbar-notice-dot'))
    }
    bellBtn.addEventListener('click',()=>{
      ui.notificationPage=0
      ui.subview=ui.subview==='notifications'?'conversation':'notifications'
      render(controller.getState())
    })
    right.append(bellBtn)

    const inspBtn=el(doc,'button',`toolbar-detail-btn${ui.inspectorOpen?' is-active':''}`)
    inspBtn.type='button'
    inspBtn.setAttribute('aria-pressed',String(Boolean(ui.inspectorOpen)))
    inspBtn.title=convText(ui.inspectorOpen?'toolbar.closeInspectorTip':'toolbar.openInspectorTip')
    inspBtn.append(icon(doc,ui.inspectorOpen?'inspectorFilled':'inspector'),el(doc,'span',undefined,convText('toolbar.inspectorBtn')))
    inspBtn.addEventListener('click',()=>{
      ui.inspectorOpen=!ui.inspectorOpen
      render(controller.getState())
    })
    right.append(inspBtn)

    toolbar.append(left,right)
  }

  function updateComposer(state){
    const draft=state.activeDraft
    if(!draft)return

    if(boundComposerDraftId!==draft.id){
      boundComposerDraftId=draft.id
      ui.historyBrowseIndex=-1
      ui.professional=false
      ui.commandBadge=null
      ui.activeTrigger=null
      renderCommandBadge()
      triggerMenuBar.hidden=true
      composerTextarea.value=draft.text||''
      syncTextareaRows(composerTextarea.value)
    }else if(doc.activeElement!==composerTextarea&&composerTextarea.value!==(draft.text||'')){
      composerTextarea.value=draft.text||''
      syncTextareaRows(composerTextarea.value)
    }

    // Attachments list
    attachmentBar.replaceChildren()
    const attachments=draft.attachments||[]
    attachmentBar.hidden=attachments.length===0
    for(const att of attachments){
      const chip=el(doc,'div','attachment-chip')
      chip.append(icon(doc,att.kind==='context'?'folder':'paperclip','conv-icon attachment-chip-icon'))
      const openBtn=el(doc,'button','attachment-chip-open',att.name)
      openBtn.type='button'
      openBtn.title=convText('composer.attOpenTip',{name:att.name})
      openBtn.addEventListener('click',()=>{
        openModal({type:'attachment-detail',attachment:att},openBtn)
      })
      const removeBtn=el(doc,'button','attachment-chip-remove','×')
      removeBtn.type='button'
      removeBtn.title=convText('composer.attRemoveTip',{name:att.name})
      removeBtn.setAttribute('aria-label',convText('composer.attRemoveTip',{name:att.name}))
      removeBtn.addEventListener('click',()=>{
        controller.patchDraft(draft.id,{
          attachments:attachments.filter(a=>a.id!==att.id),
        })
      })
      chip.append(openBtn,removeBtn)
      attachmentBar.append(chip)
    }

    composerControls.replaceChildren()
    const ctrlLeft=el(doc,'div','composer-ctrl-left')

    // -----------------------------------------------------------------------
    // 1. `+` Attachment Menu: Base Conversation provides ONLY "文件或图片…";
    //    Standalone `shiqi.context` dynamically contributes Context actions!
    // -----------------------------------------------------------------------
    const attachAnchor=el(doc,'div','popover-anchor')
    const attachBtn=el(doc,'button',`composer-icon-btn${ui.openPopover==='attach'?' is-active':''}`)
    attachBtn.type='button'
    attachBtn.title=convText('composer.attachBtnTip')
    attachBtn.setAttribute('aria-label',convText('composer.attachBtnAria'))
    attachBtn.setAttribute('aria-expanded',String(ui.openPopover==='attach'))
    attachBtn.append(icon(doc,'plus'))
    attachBtn.addEventListener('click',ev=>{
      ev.stopPropagation()
      if(ui.openPopover==='attach'){closeMenus({restoreFocus:true});return}
      rememberMenuTrigger(attachBtn)
      ui.openPopover='attach'
      render(controller.getState())
    })
    attachAnchor.append(attachBtn)

    if(ui.openPopover==='attach'){
      const pop=attachPopoverA11y(el(doc,'div','conv-popover'),convText('composer.attachHeading'))
      pop.append(el(doc,'div','popover-heading',convText('composer.attachHeading')))

      const fileOpt=el(doc,'button','popover-option')
      fileOpt.type='button'
      fileOpt.title=convText('composer.attachFileTip')
      fileOpt.append(
        el(doc,'strong',undefined,convText('composer.attachFileTitle')),
        el(doc,'span',undefined,convText('composer.attachFileDesc')),
      )
      fileOpt.addEventListener('click',()=>{
        ui.openPopover=''
        render(controller.getState())
        hiddenFileInput.click()
      })
      pop.append(fileOpt)

      // Dynamic contributions from `shiqi.context` or other plugins
      const extraAttach=composerRegistry.list('attachment-menu',{state,api:pluginApi})
      if(extraAttach.length>0){
        pop.append(el(doc,'div','popover-divider'))
        pop.append(el(doc,'div','popover-heading',convText('composer.attachExtHeading')))
        for(const contrib of extraAttach){
          const items=typeof contrib.resolve==='function'?contrib.resolve({state,api:pluginApi}):[]
          for(const item of items||[]){
            const b=el(doc,'button','popover-option')
            b.type='button'
            b.title=item.tip||item.subtitle||item.title
            b.append(el(doc,'strong',undefined,item.title))
            if(item.subtitle)b.append(el(doc,'span',undefined,item.subtitle))
            b.addEventListener('click',()=>{
              rememberModalTrigger(attachBtn)
              ui.openPopover=''
              item.run()
              render(controller.getState())
            })
            pop.append(b)
          }
        }
      }
      attachAnchor.append(pop)
    }
    ctrlLeft.append(attachAnchor)

    const activeCaps=resolveActiveCapabilities(state)
    const activeProvider=activeCaps.activeProvider
    const extraToolbarContribs=composerRegistry.list('toolbar-left',{state,api:pluginApi})

    // 2. `/` Quick Command Trigger — shown ONLY when an installed plugin contributes slash commands beyond bare `/clear`
    const slashCmds=collectSlashCommands(state)
    if(slashCmds.length>1){
      const slashAnchor=el(doc,'div','popover-anchor')
      const slashBtn=el(doc,'button',`composer-icon-btn${ui.openPopover==='slash'?' is-active':''}`)
      slashBtn.type='button'
      slashBtn.title=convText('composer.slashBtnTip')
      slashBtn.setAttribute('aria-label',convText('composer.slashBtnAria'))
      slashBtn.setAttribute('aria-expanded',String(ui.openPopover==='slash'))
      slashBtn.append(icon(doc,'slash'))
      slashBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ui.openPopover==='slash'){closeMenus({restoreFocus:true});return}
        rememberMenuTrigger(slashBtn)
        ui.openPopover='slash'
        render(controller.getState())
      })
      slashAnchor.append(slashBtn)
      if(ui.openPopover==='slash'){
        const pop=attachPopoverA11y(el(doc,'div','conv-popover'),convText('composer.slashHeading'))
        pop.append(el(doc,'div','popover-heading',convText('composer.slashHeading')))
        for(const sc of slashCmds){
          const b=el(doc,'button','popover-option')
          b.type='button'
          b.title=sc.desc?`${sc.cmd} — ${sc.desc}`:sc.cmd
          b.append(el(doc,'strong',undefined,sc.cmd),el(doc,'span',undefined,sc.desc||''))
          b.addEventListener('click',()=>{
            ui.openPopover=''
            if(sc.run){
              sc.run()
              return
            }
            if(sc.collabMode){
              controller.patchDraft(draft.id,{
                viewState:{...(draft.viewState||{}),collaborationMode:sc.collabMode},
              })
              if(sc.badge){
                ui.commandBadge={...sc.badge}
                renderCommandBadge()
              }
              render(controller.getState())
              composerTextarea.focus()
              return
            }
            if(sc.badge){
              ui.commandBadge={...sc.badge}
              renderCommandBadge()
              render(controller.getState())
              composerTextarea.focus()
              return
            }
            const merged=(sc.fill||`${sc.cmd} `)+(composerTextarea.value||'')
            composerTextarea.value=merged
            syncTextareaRows(merged)
            controller.patchDraft(draft.id,{text:merged})
            render(controller.getState())
            composerTextarea.focus()
          })
          pop.append(b)
        }
        slashAnchor.append(pop)
      }
      ctrlLeft.append(slashAnchor)
    }

    const hasAnyDynamicCapsule=
      activeCaps.hasAgentSlot||
      activeCaps.hasModelSlot||
      activeCaps.hasReasoningSlot||
      activeCaps.hasCollabSlot||
      activeCaps.hasPermissionSlot||
      extraToolbarContribs.length>0
    if(hasAnyDynamicCapsule){
      ctrlLeft.append(el(doc,'span','composer-v-sep'))
    }

    // -----------------------------------------------------------------------
    // 3. Agent Core Capsule — mounted ONLY when an Agent Core plugin (`provider:agent`) is installed!
    // -----------------------------------------------------------------------
    if(activeCaps.hasAgentSlot&&activeProvider){
      const coreLabel=activeProvider.shortName||formatAgentShortName(activeProvider.agentId,activeProvider.title)
      const agentAnchor=el(doc,'div','popover-anchor')
      const agentBtn=el(
        doc,
        'button',
        `composer-pill-btn is-agent-pill${ui.openPopover==='agent'?' is-active':''}`,
      )
      agentBtn.type='button'
      agentBtn.title=convText('composer.agentBtnTip',{name:activeProvider.title||coreLabel})
      agentBtn.setAttribute('aria-expanded',String(ui.openPopover==='agent'))
      agentBtn.append(
        el(doc,'span','agent-live-dot'),
        el(doc,'span',undefined,coreLabel),
        icon(doc,'chevronDown','conv-icon pill-chevron'),
      )
      agentBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ui.openPopover==='agent'){closeMenus({restoreFocus:true});return}
        rememberMenuTrigger(agentBtn)
        ui.openPopover='agent'
        render(controller.getState())
      })
      agentAnchor.append(agentBtn)

      if(ui.openPopover==='agent'){
        const pop=attachPopoverA11y(el(doc,'div','conv-popover is-wide'),convText('composer.agentHeading'))
        pop.append(el(doc,'div','popover-heading',convText('composer.agentHeading')))
        for(const prov of liveProviders){
          const isAct=activeProvider.agentId===prov.agentId
          const b=el(doc,'button',`popover-option${isAct?' is-selected':''}`)
          b.type='button'
          b.title=prov.description?`${prov.title} — ${prov.description}`:prov.title
          const rowTop=el(doc,'span','popover-opt-top')
          const titleWrap=el(doc,'span','popover-title-with-badge')
          titleWrap.append(el(doc,'strong',undefined,prov.title))
          if(Array.isArray(prov.models)&&prov.models.length>0){
            titleWrap.append(el(doc,'span','preset-badge',convText('composer.agentModelsCount',{count:prov.models.length})))
          }
          rowTop.append(titleWrap)
          if(isAct)rowTop.append(icon(doc,'check','conv-icon opt-check'))
          b.append(rowTop,el(doc,'span',undefined,prov.description||convText('store.adapterDefaultDesc')))
          b.addEventListener('click',()=>{
            ui.openPopover=''
            if(String(draft.id).startsWith('unsaved-')){
              controller.patchDraft(draft.id,{agentId:prov.agentId})
              showToast(convText('composer.agentSwitchedToast',{name:prov.title}))
            }else if(draft.agentId!==prov.agentId){
              void controller.handoffAgent({toAgentId:prov.agentId}).then(()=>{
                showToast(convText('composer.agentSwitchedToast',{name:prov.title}))
              }).catch(err=>showToast(err?.message||convText('modal.actionFailed')))
            }else{
              render(controller.getState())
            }
          })
          pop.append(b)
        }
        pop.append(el(doc,'div','popover-divider'))
        const footRow=el(doc,'div','popover-footer-actions')
        const scanBtn=el(doc,'button','popover-link-btn')
        scanBtn.type='button'
        scanBtn.title=convText('composer.agentRefreshTip')
        scanBtn.append(icon(doc,'refresh','conv-icon'),el(doc,'span',undefined,convText('composer.agentRefresh')))
        scanBtn.addEventListener('click',ev=>{
          ev.stopPropagation()
          if(typeof onRefreshProviders==='function'){
            void Promise.resolve(onRefreshProviders()).then(()=>{
              showToast(convText('toast.providersRescanned',{count:liveProviders.length}))
            }).catch(()=>{})
          }else{
            showToast(convText('toast.providersRescanned',{count:liveProviders.length}))
          }
        })
        footRow.append(scanBtn)
        pop.append(footRow)
        agentAnchor.append(pop)
      }
      ctrlLeft.append(agentAnchor)
    }

    // Extra toolbar-left extension slot for companion capsules (`shiqi.models`, Bot personas, Group @, etc.)
    for(const contrib of extraToolbarContribs){
      if(typeof contrib.render==='function'){
        const node=contrib.render({doc,state,api:pluginApi,popoverOpen:ui.openPopover===contrib.id,togglePopover(){
          ui.openPopover=ui.openPopover===contrib.id?'':contrib.id
          render(controller.getState())
        }})
        if(node)ctrlLeft.append(node)
      }
    }

    // -----------------------------------------------------------------------
    // 4. Concrete Model Capsule — mounted ONLY when concrete models exist (passes explicit `model` ID, zero fake `Auto`)
    // -----------------------------------------------------------------------
    if(activeCaps.hasModelSlot){
      const allOptions=activeCaps.modelOptions
      const selectedModelId=activeCaps.selectedModelId
      const modelLabel=activeCaps.selectedModelLabel
      const modelAnchor=el(doc,'div','popover-anchor')
      const modelBtn=el(doc,'button',`composer-pill-btn${ui.openPopover==='model'?' is-active':''}`)
      modelBtn.type='button'
      modelBtn.title=convText('composer.modelExplicitTip',{model:modelLabel})
      modelBtn.setAttribute('aria-expanded',String(ui.openPopover==='model'))
      modelBtn.append(
        icon(doc,'route','conv-icon pill-lead-icon'),
        el(doc,'span',undefined,modelLabel),
        icon(doc,'chevronDown','conv-icon pill-chevron'),
      )
      modelBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ui.openPopover==='model'){closeMenus({restoreFocus:true});return}
        rememberMenuTrigger(modelBtn)
        ui.openPopover='model'
        render(controller.getState())
      })
      modelAnchor.append(modelBtn)

      if(ui.openPopover==='model'){
        const pop=attachPopoverA11y(el(doc,'div','conv-popover is-model-popover'),convText('inspector.run.taskModel'))
        const searchWrap=el(doc,'div','model-search-wrap')
        const mInput=el(doc,'input','model-search-input')
        mInput.type='search'
        mInput.placeholder=convText('composer.modelSearchPlaceholder')
        mInput.title=convText('composer.modelSearchTip')
        mInput.setAttribute('aria-label',convText('composer.modelSearchTip'))
        mInput.value=ui.modelSearchQuery

        const optionsBox=el(doc,'div','model-options-scroll')
        const rebuildModelList=()=>{
          optionsBox.replaceChildren()
          const needle=ui.modelSearchQuery.trim().toLowerCase()
          const filtered=allOptions.filter(opt=>
            !needle||`${opt.label} ${opt.id} ${opt.description||''} ${opt.group||''}`.toLowerCase().includes(needle)
          )
          if(filtered.length===0){
            optionsBox.append(el(doc,'p','popover-empty',convText('composer.modelSearchEmpty')))
            return
          }
          let lastGroup=''
          for(const opt of filtered){
            if(opt.group&&opt.group!==lastGroup){
              lastGroup=opt.group
              optionsBox.append(el(doc,'div','popover-heading',opt.group))
            }
            const active=selectedModelId===opt.id
            const b=el(doc,'button',`popover-option${active?' is-selected':''}`)
            b.type='button'
            b.title=opt.description?`${opt.label} — ${opt.description}`:opt.label
            const rowTop=el(doc,'span','popover-opt-top')
            const leftTitle=el(doc,'span','popover-title-with-badge')
            leftTitle.append(el(doc,'strong',undefined,opt.label))
            if(opt.retained){
              leftTitle.append(el(doc,'span','preset-badge',convText('model.retained.badge')))
            }
            rowTop.append(leftTitle)
            if(active)rowTop.append(icon(doc,'check','conv-icon opt-check'))
            b.append(rowTop,el(doc,'span',undefined,opt.description||opt.id))
            b.addEventListener('click',()=>{
              ui.openPopover=''
              ui.modelSearchQuery=''
              controller.patchDraft(draft.id,{model:opt.id})
            })
            optionsBox.append(b)
          }
        }

        mInput.addEventListener('input',()=>{
          ui.modelSearchQuery=mInput.value
          rebuildModelList()
        })
        mInput.addEventListener('click',ev=>ev.stopPropagation())
        searchWrap.append(mInput)
        pop.append(searchWrap,optionsBox)
        rebuildModelList()

        pop.append(el(doc,'div','popover-divider'))
        const footRow=el(doc,'div','popover-footer-actions')
        const refreshBtn=el(doc,'button','popover-link-btn')
        refreshBtn.type='button'
        refreshBtn.title=convText('composer.refreshModelsTip')
        refreshBtn.append(icon(doc,'refresh','conv-icon'),el(doc,'span',undefined,convText('composer.refreshModels')))
        refreshBtn.addEventListener('click',ev=>{
          ev.stopPropagation()
          if(typeof onRefreshProviders==='function'){
            void Promise.resolve(onRefreshProviders()).then(()=>showToast(convText('toast.modelsRefreshed'))).catch(()=>{})
          }else{
            showToast(convText('toast.modelsRefreshed'))
          }
        })

        const customModelBtn=el(doc,'button','popover-link-btn')
        customModelBtn.type='button'
        customModelBtn.title=convText('composer.customModelTip')
        customModelBtn.append(icon(doc,'plus','conv-icon'),el(doc,'span',undefined,convText('composer.customModel')))
        customModelBtn.addEventListener('click',()=>{
          ui.openPopover=''
          openModal({type:'custom-model',modelId:selectedModelId},modelBtn)
        })
        footRow.append(refreshBtn,customModelBtn)
        pop.append(footRow)
        modelAnchor.append(pop)
      }
      ctrlLeft.append(modelAnchor)
    }

    // -----------------------------------------------------------------------
    // 5. Optional Agent Capability Capsules — mounted ONLY when declared by the active installed Agent plugin!
    // -----------------------------------------------------------------------
    if(activeCaps.hasReasoningSlot){
      const reasonAnchor=el(doc,'div','popover-anchor')
      const reasonBtn=el(doc,'button',`composer-pill-btn${ui.openPopover==='reasoning'?' is-active':''}`)
      reasonBtn.type='button'
      const currentReasoningMode=draft.reasoning||'Balanced'
      const currentReasoningLabel=reasoningLabel(currentReasoningMode)
      reasonBtn.title=convText('composer.reasoningBtnTip',{label:currentReasoningLabel})
      reasonBtn.setAttribute('aria-expanded',String(ui.openPopover==='reasoning'))
      reasonBtn.append(
        el(doc,'span',undefined,currentReasoningLabel),
        icon(doc,'chevronDown','conv-icon pill-chevron'),
      )
      reasonBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ui.openPopover==='reasoning'){closeMenus({restoreFocus:true});return}
        rememberMenuTrigger(reasonBtn)
        ui.openPopover='reasoning'
        render(controller.getState())
      })
      reasonAnchor.append(reasonBtn)
      if(ui.openPopover==='reasoning'){
        const pop=attachPopoverA11y(el(doc,'div','conv-popover'),convText('composer.reasoningHeading'))
        pop.append(el(doc,'div','popover-heading',convText('composer.reasoningHeading')))
        for(const mode of REASONING_MODES){
          const active=currentReasoningMode===mode
          const b=el(doc,'button',`popover-option${active?' is-selected':''}`)
          b.type='button'
          b.title=`${reasoningLabel(mode)} — ${reasoningHint(mode)}`
          const rowTop=el(doc,'span','popover-opt-top')
          rowTop.append(el(doc,'strong',undefined,reasoningLabel(mode)))
          if(active)rowTop.append(icon(doc,'check','conv-icon opt-check'))
          b.append(rowTop,el(doc,'span',undefined,reasoningHint(mode)))
          b.addEventListener('click',()=>{
            ui.openPopover=''
            controller.patchDraft(draft.id,{reasoning:mode})
          })
          pop.append(b)
        }
        reasonAnchor.append(pop)
      }
      ctrlLeft.append(reasonAnchor)
    }

    if(activeCaps.hasCollabSlot){
      const currentCollabId=draft.viewState?.collaborationMode||'code'
      const currentCollab=COLLABORATION_MODES.find(m=>m.id===currentCollabId)||COLLABORATION_MODES[0]
      const collabAnchor=el(doc,'div','popover-anchor')
      const collabBtn=el(
        doc,
        'button',
        `composer-pill-btn${currentCollab.id!=='code'?' is-collab-alt':''}${ui.openPopover==='collab'?' is-active':''}`,
      )
      collabBtn.type='button'
      collabBtn.title=convText('collab.btnTip',{label:currentCollab.label,hint:currentCollab.hint})
      collabBtn.setAttribute('aria-expanded',String(ui.openPopover==='collab'))
      collabBtn.append(
        icon(doc,'spark','conv-icon pill-lead-icon'),
        el(doc,'span',undefined,currentCollab.label),
        icon(doc,'chevronDown','conv-icon pill-chevron'),
      )
      collabBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ui.openPopover==='collab'){closeMenus({restoreFocus:true});return}
        rememberMenuTrigger(collabBtn)
        ui.openPopover='collab'
        render(controller.getState())
      })
      collabAnchor.append(collabBtn)
      if(ui.openPopover==='collab'){
        const pop=attachPopoverA11y(el(doc,'div','conv-popover'),convText('collab.heading'))
        pop.append(el(doc,'div','popover-heading',convText('collab.heading')))
        for(const mode of COLLABORATION_MODES){
          const active=currentCollab.id===mode.id
          const b=el(doc,'button',`popover-option${active?' is-selected':''}`)
          b.type='button'
          b.title=`${mode.label} — ${mode.hint}`
          const rowTop=el(doc,'span','popover-opt-top')
          rowTop.append(el(doc,'strong',undefined,mode.label))
          if(active)rowTop.append(icon(doc,'check','conv-icon opt-check'))
          b.append(rowTop,el(doc,'span',undefined,mode.hint))
          b.addEventListener('click',()=>{
            ui.openPopover=''
            controller.patchDraft(draft.id,{
              viewState:{...(draft.viewState||{}),collaborationMode:mode.id},
            })
            showToast(convText('toast.collabChanged',{label:mode.label}))
          })
          pop.append(b)
        }
        collabAnchor.append(pop)
      }
      ctrlLeft.append(collabAnchor)
    }

    const currentPerm=resolvePermissionPreset(draft.viewState?.permissionMode)
    if(activeCaps.hasPermissionSlot){
      const canExecAgent=Boolean(state.activeTimeline?.canExecute)
      const permAnchor=el(doc,'div','popover-anchor')
      const permBtn=el(
        doc,
        'button',
        `composer-pill-btn is-subtle${ui.openPopover==='permission'?' is-active':''}${currentPerm.blocksExecution?' is-paused':''}`,
      )
      permBtn.type='button'
      permBtn.title=convText('composer.permBtnTip',{label:currentPerm.label,hint:currentPerm.hint})
      permBtn.setAttribute('aria-expanded',String(ui.openPopover==='permission'))
      permBtn.append(
        icon(doc,'shield','conv-icon pill-lead-icon'),
        el(doc,'span',undefined,currentPerm.label),
        icon(doc,'chevronDown','conv-icon pill-chevron'),
      )
      permBtn.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ui.openPopover==='permission'){closeMenus({restoreFocus:true});return}
        rememberMenuTrigger(permBtn)
        ui.openPopover='permission'
        render(controller.getState())
      })
      permAnchor.append(permBtn)

      if(ui.openPopover==='permission'){
        const pop=attachPopoverA11y(el(doc,'div','conv-popover is-wide'),convText('composer.permHeading'))
        pop.append(el(doc,'div','popover-heading',convText('composer.permHeading')))
        for(const preset of PERMISSION_PRESETS){
          const active=currentPerm.id===preset.id
          const disabled=Boolean(preset.requiresConnectedAgent&&!canExecAgent)
          const disabledReason=convText('perm.full-access.disabledHint')
          const b=el(doc,'button',`popover-option${active?' is-selected':''}`)
          b.type='button'
          b.disabled=disabled
          b.title=disabled?disabledReason:`${preset.label} — ${preset.hint}`
          const rowTop=el(doc,'span','popover-opt-top')
          const titleWrap=el(doc,'span','popover-title-with-badge')
          titleWrap.append(el(doc,'strong',undefined,preset.label))
          if(preset.badge){
            titleWrap.append(el(doc,'span','preset-badge is-exp',preset.badge))
          }
          rowTop.append(titleWrap)
          if(active)rowTop.append(icon(doc,'check','conv-icon opt-check'))
          b.append(
            rowTop,
            el(doc,'span',undefined,disabled?disabledReason:preset.hint),
          )
          b.addEventListener('click',()=>{
            rememberModalTrigger(permBtn)
            ui.openPopover=''
            applyPermissionSelection(draft,preset)
          })
          pop.append(b)
        }
        permAnchor.append(pop)
      }
      ctrlLeft.append(permAnchor)
    }

    // Right controls: Send / Steer | Queue + Stop (ported from F-drive App.tsx line 994)
    const ctrlRight=el(doc,'div','composer-ctrl-right')
    const tlState=state.activeTimeline?.state||'idle'
    const hasPayload=Boolean((draft.text||'').trim()||(draft.attachments?.length)||ui.commandBadge)
    const isDraftOnly=currentPerm.blocksExecution===true

    const activelyRunning=Boolean(state.activeRun)||['running','queued'].includes(tlState)
    if(activelyRunning||(tlState==='waiting_approval'&&hasPayload)){
      // Single primary button (Codex / DSH pattern): empty draft while running => Stop;
      // payload while busy => Send using the configured busy delivery mode (插话 steer / 排队 queue).
      const canSubmit=hasPayload&&!isDraftOnly&&tlState!=='unknown_outcome'
      const modeLabel=convText(ui.sendMode==='queue'?'composer.sendQueue':'composer.sendSteer')
      const primaryBtn=el(doc,'button',`send-arrow-btn${canSubmit?'':' is-stop'}`)
      primaryBtn.type='button'
      if(canSubmit){
        primaryBtn.title=convText('composer.sendBusyTip',{mode:modeLabel})
        primaryBtn.setAttribute('aria-label',modeLabel)
        primaryBtn.append(icon(doc,'arrowUp'))
        primaryBtn.addEventListener('click',()=>void handleSend(ui.sendMode))
      }else{
        primaryBtn.disabled=tlState==='unknown_outcome'
        primaryBtn.title=tlState==='unknown_outcome'?convText('composer.stopRunDisabledTip'):convText('composer.stopRunTip')
        primaryBtn.setAttribute('aria-label',convText('composer.stopRunAria'))
        primaryBtn.append(icon(doc,'stop'))
        primaryBtn.addEventListener('click',()=>void controller.cancelActiveRun())
      }
      ctrlRight.append(primaryBtn)
    }else{
      const sendBtn=el(doc,'button','send-arrow-btn')
      sendBtn.type='button'
      sendBtn.disabled=!hasPayload||isDraftOnly||tlState==='unknown_outcome'
      sendBtn.title=isDraftOnly
        ?convText('composer.sendDraftOnlyTip')
        :(tlState==='unknown_outcome'
            ?convText('composer.sendUnknownTip')
            :(!hasPayload?convText('composer.sendEmptyTip'):convText('composer.sendReadyTip',{key:ui.sendKey})))
      sendBtn.setAttribute('aria-label',convText('composer.sendAria'))
      sendBtn.append(icon(doc,'arrowUp'))
      sendBtn.addEventListener('click',()=>void handleSend('send'))
      ctrlRight.append(sendBtn)
    }

    composerControls.append(ctrlLeft,ctrlRight)

    // Meta bar below composer card
    composerMetaBar.replaceChildren()
    const metaLeft=el(doc,'div','composer-meta-left')
    for(const contrib of composerRegistry.list('meta-left',{state,api:pluginApi})){
      if(typeof contrib.render==='function'){
        const node=contrib.render({
          doc,
          state,
          api:pluginApi,
          popoverOpen:ui.openPopover===contrib.id,
          togglePopover(trigger){
            if(ui.openPopover===contrib.id){closeMenus({restoreFocus:true});return}
            rememberMenuTrigger(trigger)
            ui.openPopover=contrib.id
            render(controller.getState())
          },
          closePopover(opts){closeMenus(opts)},
        })
        if(node)metaLeft.append(node)
      }
    }

    const metaRight=el(doc,'div','composer-meta-right')
    // Dynamic meta-right widgets contributed by standalone plugins (e.g. `shiqi.context` Context % pill)
    for(const contrib of composerRegistry.list('meta-right',{state,api:pluginApi})){
      if(typeof contrib.render==='function'){
        const node=contrib.render({doc,state,api:pluginApi})
        if(node)metaRight.append(node)
      }
    }

    const busyNow=['running','queued','waiting_approval'].includes(tlState)
    const primaryLabel=convText(ui.sendMode==='queue'?'composer.modeQueue':'composer.modeSteer')
    const secondaryLabel=convText(ui.sendMode==='queue'?'composer.modeSteer':'composer.modeQueue')
    const sendKeyBtn=el(
      doc,
      'button',
      'sendkey-toggle-btn',
      busyNow
        ?(ui.sendKey==='Ctrl+Enter'
            ?convText('composer.busyCtrlEnter',{primary:primaryLabel})
            :convText('composer.busyEnter',{primary:primaryLabel,secondary:secondaryLabel}))
        :(ui.sendKey==='Ctrl+Enter'?convText('composer.idleCtrlEnter'):convText('composer.idleEnter')),
    )
    sendKeyBtn.type='button'
    sendKeyBtn.title=convText(busyNow?'composer.sendKeyBusyTip':'composer.sendKeyIdleTip')
    sendKeyBtn.addEventListener('click',()=>{
      if(busyNow){
        ui.sendMode=ui.sendMode==='queue'?'steer':'queue'
        showToast(convText(ui.sendMode==='queue'?'toast.busyDefaultQueue':'toast.busyDefaultSteer'))
      }else{
        ui.sendKey=ui.sendKey==='Enter'?'Ctrl+Enter':'Enter'
        showToast(convText('toast.sendKeyChanged',{key:ui.sendKey}))
      }
      render(controller.getState())
    })

    const statusHintLabel=STATE_LABELS[tlState]||tlState
    const statusHint=el(doc,'span','composer-agent-hint',statusHintLabel)
    statusHint.title=convText('composer.statusHintTip',{label:statusHintLabel})

    metaRight.append(sendKeyBtn,statusHint)
    composerMetaBar.append(metaLeft,metaRight)
  }

  function openEventInInspector(eventId,filePath=''){
    ui.selectedEventId=eventId
    ui.selectedFileFilter=filePath
    ui.inspectorOpen=true
    ui.inspectorTab='detail'
    render(controller.getState())
  }

  function toggleItem(id){
    if(ui.expandedItems.has(id))ui.expandedItems.delete(id)
    else ui.expandedItems.add(id)
    ui.timelineRev+=1
    render(controller.getState())
  }

  function formatClock(ts){
    const t=Date.parse(ts||'')
    if(!Number.isFinite(t))return ''
    const d=new Date(t)
    const sameDay=new Date().toDateString()===d.toDateString()
    const hm=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
    return sameDay?hm:`${d.getMonth()+1}/${d.getDate()} ${hm}`
  }

  function msgActionButton(label,iconName,onClick,{disabled=false,title}={}){
    const b=el(doc,'button','msg-action-btn')
    b.type='button'
    b.title=title||label
    b.setAttribute('aria-label',label)
    b.disabled=disabled
    b.append(icon(doc,iconName,'conv-icon'),el(doc,'span',undefined,label))
    b.addEventListener('click',ev=>{ev.stopPropagation();onClick()})
    return b
  }

  function renderTimelineEvent(ev,state,opts={}){
    const unknown=state.activeTimeline?.state==='unknown_outcome'||ev.status==='unknown_outcome'
    const blockReason=agentCommandBlockReason(state.activeTimeline,ev,state.activeDraft)

    if(ev.kind==='user'){
      const wrap=el(doc,'article',`tl-user-row${ev.pending?' is-pending':''}`)
      const col=el(doc,'div','tl-user-col')
      const sentAtts=Array.isArray(ev.attachments)?ev.attachments:[]
      if(sentAtts.length>0){
        const attWrap=el(doc,'div','user-sent-attachments')
        for(const att of sentAtts){
          const attName=att.name||convText('tl.attFallback')
          const chip=el(doc,'button','user-att-chip')
          chip.type='button'
          chip.title=convText('tl.userAttTip',{name:attName})
          chip.append(
            icon(doc,att.kind==='context'?'folder':'paperclip','conv-icon'),
            el(doc,'span',undefined,attName),
          )
          chip.addEventListener('click',()=>{
            openModal({type:'attachment-detail',attachment:att},chip)
          })
          attWrap.append(chip)
        }
        col.append(attWrap)
      }
      if(ev.text||sentAtts.length===0){
        if(ui.editingUserEvId===ev.id&&!ev.pending){
          const editBox=el(doc,'div','user-inline-editor')
          const ta=el(doc,'textarea','user-inline-textarea')
          ta.rows=Math.min(8,Math.max(2,String(ui.editingUserText||ev.text||'').split('\n').length))
          ta.value=ui.editingUserText
          ta.title=convText('tl.inlineEditAreaTip')
          ta.setAttribute('aria-label',convText('tl.inlineEditAreaTip'))
          ta.addEventListener('input',()=>{ui.editingUserText=ta.value})
          const editActs=el(doc,'div','user-inline-actions')
          const cancelEditBtn=el(doc,'button','ghost-mini-btn',convText('tl.inlineCancel'))
          cancelEditBtn.type='button'
          cancelEditBtn.title=convText('tl.inlineCancelTip')
          cancelEditBtn.addEventListener('click',()=>{
            ui.editingUserEvId=''
            ui.editingUserText=''
            ui.timelineRev+=1
            render(controller.getState())
          })
          editActs.append(cancelEditBtn)

          const draftId=state.activeDraft?.id||''
          if(activeSessionManager&&draftId&&!String(draftId).startsWith('unsaved-')&&typeof controller.branchAndSend==='function'){
            const branchSendBtn=el(doc,'button','ghost-mini-btn',convText('tl.inlineBranchSend'))
            branchSendBtn.type='button'
            branchSendBtn.disabled=unknown||Boolean(blockReason)
            branchSendBtn.title=blockReason||(unknown?convText('tl.branchUnknownTip'):convText('tl.inlineBranchSendTip'))
            branchSendBtn.addEventListener('click',async()=>{
              const txt=ta.value.trim()
              if(!txt)return
              ui.editingUserEvId=''
              ui.editingUserText=''
              ui.timelineRev+=1
              try{
                await controller.branchAndSend({fromSequence:ev.sequence,text:txt})
              }catch(err){
                showToast(err?.message||convText('toast.forkFailed'))
              }
            })
            editActs.append(branchSendBtn)
          }

          if(draftId&&!String(draftId).startsWith('unsaved-')&&typeof controller.rewindAndSend==='function'){
            const rewindSendBtn=el(doc,'button','approval-btn is-primary',convText('tl.inlineRewindSend'))
            rewindSendBtn.type='button'
            rewindSendBtn.disabled=unknown||Boolean(blockReason)
            rewindSendBtn.title=blockReason||(unknown?convText('tl.branchUnknownTip'):convText('tl.inlineRewindSendTip'))
            rewindSendBtn.addEventListener('click',async()=>{
              const txt=ta.value.trim()
              if(!txt)return
              ui.editingUserEvId=''
              ui.editingUserText=''
              ui.timelineRev+=1
              try{
                await controller.rewindAndSend({beforeSequence:ev.sequence,text:txt})
              }catch(err){
                showToast(err?.message||convText('toast.sendFailed'))
              }
            })
            editActs.append(rewindSendBtn)
          }
          editBox.append(ta,editActs)
          col.append(editBox)
          queueMicrotask(()=>ta.focus())
        }else{
          const rawUserText=String(ev.text||'')
          const isLongUser=rawUserText.length>420||rawUserText.split('\n').length>7
          const isUserExpanded=ui.expandedUserMsgs.has(ev.id)
          const bubble=el(doc,'div',`message--user${isLongUser&&!isUserExpanded?' is-clamped':''}`)
          bubble.append(el(doc,'div','user-message-text',rawUserText))
          if(isLongUser){
            const expBtn=el(doc,'button','user-expand-btn',convText(isUserExpanded?'tl.userCollapse':'tl.userExpand'))
            expBtn.type='button'
            expBtn.title=convText(isUserExpanded?'tl.userCollapseTip':'tl.userExpandTip')
            expBtn.addEventListener('click',()=>{
              if(isUserExpanded)ui.expandedUserMsgs.delete(ev.id)
              else ui.expandedUserMsgs.add(ev.id)
              ui.timelineRev+=1
              render(controller.getState())
            })
            bubble.append(expBtn)
          }
          col.append(bubble)
        }
      }
      // Hover actions under the bubble (Goose UserMessage / DSH MessageItem): time, copy, inline edit & branch/resend
      const meta=el(doc,'div','msg-actions is-user')
      const time=formatClock(ev.timestamp)
      if(ev.pending){
        meta.append(el(doc,'span','msg-time',convText('tl.sending')))
      }else{
        if(time)meta.append(el(doc,'span','msg-time',time))
        if(ev.text&&ui.editingUserEvId!==ev.id){
          meta.append(
            msgActionButton(convText('tl.copyMsg'),'copy',()=>{
              writeClipboard(ev.text||'')
              showToast(convText('toast.copiedMsg'))
            },{title:convText('tl.copyUserTip')}),
            msgActionButton(convText('tl.editResend'),'edit',()=>{
              const draftId=state.activeDraft?.id||''
              if(draftId&&!String(draftId).startsWith('unsaved-')){
                ui.editingUserEvId=ev.id
                ui.editingUserText=ev.text||''
                ui.timelineRev+=1
                render(controller.getState())
              }else{
                composerTextarea.value=ev.text||''
                syncTextareaRows(composerTextarea.value)
                const d=controller.getState().activeDraft
                if(d)controller.patchDraft(d.id,{text:composerTextarea.value})
                composerTextarea.focus()
                showToast(convText('toast.putInComposer'))
              }
            },{title:convText('tl.editResendTip')}),
          )
        }
      }
      col.append(meta)
      wrap.append(col)
      return wrap
    }

    if(ev.kind==='reasoning'){
      const open=ui.expandedItems.has(ev.id)
      const block=el(doc,'article',`reasoning-block${open?' is-open':''}`)
      const head=el(doc,'button','reasoning-head')
      head.type='button'
      head.title=convText('tl.reasoningToggleTip')
      head.setAttribute('aria-expanded',String(open))
      head.append(
        icon(doc,open?'chevronDown':'chevronRight','conv-icon reasoning-chevron'),
        el(doc,'span','reasoning-title',ev.title||convText('tl.reasoningFallback')),
      )
      if(ev.durationMs)head.append(el(doc,'span','reasoning-dur',formatElapsed(ev.durationMs)))
      if(!open){
        const preview=String(ev.text||'').split('\n').find(l=>l.trim())||''
        head.append(el(doc,'span','reasoning-preview',preview))
      }
      head.addEventListener('click',()=>toggleItem(ev.id))
      block.append(head)
      if(open)block.append(el(doc,'div','reasoning-body',ev.text||''))
      return block
    }

    if(ev.kind==='plan'){
      const steps=Array.isArray(ev.steps)?ev.steps:[]
      const doneCount=steps.filter(s=>s.status==='done').length
      const card=el(doc,'article','work-card')
      const rail=el(doc,'div','work-rail')
      const nodeDone=steps.length===0||doneCount===steps.length
      const railNode=el(doc,'span',`rail-node ${nodeDone?'rail-node--done':'rail-node--active'}`)
      if(nodeDone)railNode.append(icon(doc,'check','conv-icon rail-check-icon'))
      rail.append(railNode,el(doc,'span','rail-line'))

      const body=el(doc,'div','work-body')
      const head=el(doc,'div','work-head')
      const eyebrow=steps.length>0?`PLAN · ${doneCount}/${steps.length}`:'PLAN'
      head.append(el(doc,'span','work-eyebrow',ui.professional?`${eyebrow} · seq#${ev.sequence}`:eyebrow))
      if(ev.durationMs){
        head.append(el(doc,'span','work-duration',`${(ev.durationMs/1000).toFixed(1)}s`))
      }
      body.append(head)
      if(ev.title)body.append(el(doc,'h4','work-title',ev.title))
      if(ev.text)body.append(el(doc,'p','work-summary',ev.text))

      if(steps.length>0){
        const ol=el(doc,'ol','step-list')
        steps.forEach((s,idx)=>{
          const st=s.status||'done'
          const li=el(doc,'li',`step-item step-item--${st}`)
          const mark=el(doc,'span','step-mark',st==='done'?'✓':st==='running'?'●':String(idx+1))
          const txtWrap=el(doc,'div','step-content')
          txtWrap.append(el(doc,'span','step-title',s.title))
          if(s.detail)txtWrap.append(el(doc,'span','step-detail',s.detail))
          li.append(mark,txtWrap)
          ol.append(li)
        })
        body.append(ol)
      }
      card.append(rail,body)
      return card
    }

    if(ev.kind==='diff'){
      const files=Array.isArray(ev.files)&&ev.files.length>0
        ?ev.files
        :[{path:ev.title||'workspace/file',additions:0,deletions:0}]
      const group=el(doc,'div','change-card-stack')
      for(const f of files){
        const card=el(doc,'article','change-card')
        const tip=convText('tl.viewDiffTip',{path:f.path})
        card.title=tip
        const ext=(String(f.path||'').split('.').pop()||'FILE').slice(0,4).toUpperCase()
        const left=el(doc,'div','change-left')
        left.append(
          el(doc,'span','change-ext',ext),
          el(doc,'code','change-path',f.path),
        )
        const right=el(doc,'div','change-right')
        if(typeof f.additions==='number')right.append(el(doc,'span','diff-add',`+${f.additions}`))
        if(typeof f.deletions==='number')right.append(el(doc,'span','diff-del',`−${f.deletions}`))
        const viewBtn=el(doc,'button','ghost-mini-btn',convText('tl.viewDiff'))
        viewBtn.type='button'
        viewBtn.title=tip
        viewBtn.addEventListener('click',e=>{
          e.stopPropagation()
          openEventInInspector(ev.id,f.path||'')
        })
        right.append(viewBtn)
        card.append(left,right)
        card.addEventListener('click',()=>openEventInInspector(ev.id,f.path||''))
        group.append(card)
      }
      return group
    }

    if(ev.kind==='approval'){
      const req=ev.request
      const hasDecision=Boolean(req?.decision)
      const isStaleWithoutDecision=Boolean(req?.stale&&!hasDecision)
      const resolved=Boolean(req?.stale||hasDecision||ev.status==='succeeded')
      // While unresolved (and not unknown_outcome), the full actionable card is pinned directly above
      // the composer; render a compact inline chronological marker here so we don't stack two big amber cards.
      if(!resolved&&!unknown){
        const marker=el(doc,'div','approval-anchor-strip')
        marker.append(
          icon(doc,'shield','conv-icon'),
          el(doc,'strong',undefined,ev.title||convText('tl.approvalWait')),
          el(doc,'span','approval-anchor-hint',convText('tl.approvalAnchorHint')),
        )
        return marker
      }
      const card=el(doc,'article',`approval-card${resolved?' is-resolved':''}${isStaleWithoutDecision?' is-stale':''}`)
      const head=el(doc,'div','approval-head')
      const badge=el(doc,'span','approval-badge')
      badge.append(
        icon(doc,'shield','conv-icon'),
        el(doc,'span',undefined,unknown?convText('state.unknown_outcome'):(isStaleWithoutDecision?convText('tl.approvalStale'):convText('tl.approvalResolved'))),
      )
      head.append(badge)
      if(req?.revision!==undefined){
        head.append(el(doc,'span','approval-rev',convText('tl.approvalRev',{rev:req.revision})))
      }
      card.append(head)
      card.append(el(doc,'h4','approval-title',ev.title||convText('tl.approvalFallbackTitle')))
      if(ev.text)card.append(el(doc,'p','approval-desc',ev.text))

      if(req){
        const dl=el(doc,'dl','approval-facts')
        for(const [dtText,ddText] of [
          [convText('tl.factTarget'),req.target],
          [convText('tl.factScope'),req.scope],
          [convText('tl.factReason'),req.reason],
        ]){
          if(!ddText)continue
          const row=el(doc,'div','approval-fact-row')
          row.append(el(doc,'dt',undefined,dtText),el(doc,'dd',undefined,ddText))
          dl.append(row)
        }
        card.append(dl)

        if(resolved){
          card.append(
            el(
              doc,
              'div',
              'approval-outcome',
              isStaleWithoutDecision
                ?convText('tl.approvalOutcomeStale')
                :convText('tl.approvalOutcomeDecision',{decision:req.decision||convText('tl.approvalResolved')}),
            ),
          )
        }else if(unknown){
          const actRow=el(doc,'div','approval-actions')
          const inspectBtn=el(doc,'button','ghost-mini-btn',convText('tl.inspectOutcome'))
          inspectBtn.type='button'
          inspectBtn.title=convText('tl.inspectOutcomeTip')
          inspectBtn.addEventListener('click',()=>openEventInInspector(ev.id))
          actRow.append(inspectBtn)
          card.append(actRow)
        }
      }
      return card
    }

    if(ev.kind==='checkpoint'&&ev.status==='cancelled'){
      const strip=el(doc,'div','interrupt-strip')
      strip.append(icon(doc,'stop','conv-icon'),el(doc,'span',undefined,convText('tl.interruptedStrip')))
      return strip
    }

    // Fork boundary inherited-history divider (DSH ui-chat pattern)
    if(ev.kind==='checkpoint'&&(ev.subkind==='fork'||String(ev.id||'').startsWith('fork_'))){
      const div=el(doc,'div','inherited-divider')
      div.append(
        el(doc,'span','inherited-divider-line'),
        icon(doc,'branch','conv-icon inherited-divider-icon'),
        el(doc,'span','inherited-divider-text',convText('tl.inheritedPrefix',{title:ev.title||''})),
        el(doc,'span','inherited-divider-line'),
      )
      return div
    }

    if(ev.kind==='handoff'||ev.kind==='checkpoint'){
      const strip=el(doc,'div','handoff-strip')
      strip.append(icon(doc,ev.kind==='checkpoint'?'fork':'spark','conv-icon handoff-icon'))
      strip.append(el(doc,'span','handoff-title',ev.title||convText(ev.kind==='checkpoint'?'tl.checkpointFallback':'tl.handoffFallback')))
      if(ev.text)strip.append(el(doc,'span','handoff-note',`· ${ev.text}`))
      return strip
    }

    if(Array.isArray(ev.questions)&&ev.questions.length>0){
      return renderQuestionCard(doc,ev,{
        draftState:ui.questionDrafts.get(ev.id)||{},
        onDraftChange:nextDraft=>{
          ui.questionDrafts.set(ev.id,nextDraft)
          ui.timelineRev+=1
          render(controller.getState())
        },
        onSubmitAnswers:payload=>{
          ui.questionDrafts.delete(ev.id)
          ui.timelineRev+=1
          void controller.submitQuestionAnswer?.(payload)
            ?.then(()=>showToast(convText('toast.questionSubmitted')))
            ?.catch(err=>showToast(err?.message||convText('modal.actionFailed')))
        },
        disabled:unknown||Boolean(blockReason),
        disabledReason:blockReason||'',
      })
    }

    if(ev.kind==='tool'||ev.kind==='test'){
      return renderSemanticToolCard(doc,ev,{
        open:ui.expandedItems.has(ev.id),
        outputFullyExpanded:ui.expandedOutputs.has(ev.id),
        onToggleOpen:()=>toggleItem(ev.id),
        onToggleFullOutput:()=>{
          if(ui.expandedOutputs.has(ev.id))ui.expandedOutputs.delete(ev.id)
          else ui.expandedOutputs.add(ev.id)
          ui.timelineRev+=1
          render(controller.getState())
        },
        onOpenInspector:filePath=>openEventInInspector(ev.id,filePath||''),
        onCopyText:txt=>{
          writeClipboard(txt)
          showToast(convText('toast.copiedClipboard'))
        },
        questionDraftState:ui.questionDrafts.get(ev.id)||{},
        onQuestionDraftChange:nextDraft=>{
          ui.questionDrafts.set(ev.id,nextDraft)
          ui.timelineRev+=1
          render(controller.getState())
        },
        onQuestionSubmit:payload=>{
          ui.questionDrafts.delete(ev.id)
          ui.timelineRev+=1
          void controller.submitQuestionAnswer?.(payload)
            ?.then(()=>showToast(convText('toast.questionSubmitted')))
            ?.catch(err=>showToast(err?.message||convText('modal.actionFailed')))
        },
        disabled:unknown||Boolean(blockReason),
        disabledReason:blockReason||'',
      })
    }

    // Error Card with F-drive Retry / Resume / Inspect Outcome controls (`Timeline.tsx` line 37)
    if(ev.kind==='error'){
      const isUnknown=ev.status==='unknown_outcome'||unknown
      const card=el(doc,'article',`error-card${isUnknown?' is-unknown':''}`)
      const head=el(doc,'div','error-head')
      head.append(icon(doc,'alert','conv-icon'),el(doc,'strong',undefined,ev.title||convText(isUnknown?'notice.unknownTitle':'tl.errorFallback')))
      card.append(head)
      if(ev.text)card.append(el(doc,'p','error-body',ev.text))
      if(isUnknown){
        card.append(el(doc,'p','error-guard',convText('tl.errorUnknownGuard')))
      }
      const actRow=el(doc,'div','approval-actions')
      if(!isUnknown){
        const retryBtn=el(doc,'button','ghost-mini-btn',convText('tl.retry'))
        retryBtn.type='button'
        retryBtn.disabled=Boolean(blockReason)
        retryBtn.title=blockReason||convText('tl.retryTip')
        retryBtn.addEventListener('click',()=>void controller.runLifecycleCommand('retry').catch(e=>showToast(e.message)))

        const resumeBtn=el(doc,'button','ghost-mini-btn',convText('tl.resume'))
        resumeBtn.type='button'
        resumeBtn.disabled=Boolean(blockReason)
        resumeBtn.title=blockReason||convText('tl.resumeTip')
        resumeBtn.addEventListener('click',()=>void controller.runLifecycleCommand('resume').catch(e=>showToast(e.message)))
        actRow.append(retryBtn,resumeBtn)
      }
      const inspectBtn=el(doc,'button','ghost-mini-btn',convText(isUnknown?'tl.inspectOutcome':'tl.viewDetail'))
      inspectBtn.type='button'
      inspectBtn.title=convText(isUnknown?'tl.inspectOutcomeTip':'tl.viewDetailTip')
      inspectBtn.addEventListener('click',()=>openEventInInspector(ev.id))
      actRow.append(inspectBtn)
      card.append(actRow)
      return card
    }

    // Assistant / Result / Artifact
    const shortAuthor=formatAgentShortName(undefined,ev.title)
    const isDsh=shortAuthor==='DSH'
    const resp=el(doc,'article','agent-response')
    const head=el(doc,'div','agent-resp-head')
    const mark=el(doc,'span',`agent-mark${isDsh?' is-dsh':''}`,isDsh?'DS':'17°')
    const author=el(doc,'strong','agent-author',shortAuthor)
    head.append(mark,author)
    if(ev.kind==='result'){
      head.append(el(doc,'span','result-tag',convText('tl.resultTag')))
    }
    if(ui.professional){
      head.append(el(doc,'span','work-duration',`#${ev.sequence}`))
    }
    resp.append(head)

    const mdBody=renderMarkdown(doc,ev.text||'',{
      onCopy:code=>{
        writeClipboard(code)
        showToast(convText('toast.copiedCode'))
      },
      onCopyLink:url=>{
        writeClipboard(url)
        showToast(convText('toast.copiedLink'))
      },
    })
    resp.append(mdBody)

    if(ev.truncated||ev.outputTokenLimitReached||ev.stopReason==='max_tokens'){
      const contStrip=el(doc,'div','truncation-strip')
      contStrip.append(el(doc,'span','truncation-note',convText('tl.truncatedNotice')))
      const contBtn=el(doc,'button','ghost-mini-btn',convText('tl.continueBtn'))
      contBtn.type='button'
      contBtn.disabled=unknown||Boolean(blockReason)
      contBtn.title=blockReason||convText('tl.continueBtnTip')
      contBtn.addEventListener('click',()=>{
        void controller.submitTurn({action:'send',text:convText('tl.continuePrompt')})
          .catch(err=>showToast(err?.message||convText('toast.sendFailed')))
      })
      contStrip.append(contBtn)
      resp.append(contStrip)
    }

    if(ev.detail||ev.artifact||(Array.isArray(ev.files)&&ev.files.length>0)||ev.kind==='result'){
      const strip=el(doc,'div','result-strip')
      strip.append(el(doc,'span','result-strip-label',ev.detail||ev.artifact?.name||convText('tl.resultFallback')))
      const btn=el(doc,'button','ghost-mini-btn',convText(unknown?'tl.inspectOutcome':ev.artifact?'tl.openArtifact':'tl.viewDetail'))
      btn.type='button'
      btn.title=convText(unknown?'tl.inspectOutcomeTip':ev.artifact?'tl.openArtifactTip':'tl.viewDetailTip')
      btn.addEventListener('click',()=>openEventInInspector(ev.id))
      strip.append(btn)
      resp.append(strip)
    }

    // Completed-turn action footer (DSH completed-turn-footer / Goose MessageCopyLink):
    // always visible on the latest completed turn, revealed on hover/focus on historical turns.
    const tlState=state.activeTimeline?.state||'idle'
    const isBusy=['running','queued','waiting_approval','cancelling','recovering'].includes(tlState)||Boolean(state.activeRun)
    const footer=el(doc,'div',`msg-actions is-assistant${opts.isLatestTurn?' is-latest':''}`)
    footer.append(
      msgActionButton(convText('tl.copyMsg'),'copy',()=>{
        writeClipboard(ev.text||'')
        showToast(convText('toast.copiedReply'))
      },{title:convText('tl.copyReplyTip')}),
    )
    if(opts.isLatestTurn){
      footer.append(
        msgActionButton(convText('tl.regenerate'),'refresh',()=>{
          void controller.runLifecycleCommand('retry').catch(err=>showToast(err?.message||convText('toast.regenerateFailed')))
        },{
          disabled:isBusy||Boolean(blockReason),
          title:blockReason||(isBusy?convText('tl.regenerateBusyTip'):convText('tl.regenerateTip')),
        }),
      )
    }
    const draftId=state.activeDraft?.id||''
    if(activeSessionManager&&draftId&&!String(draftId).startsWith('unsaved-')){
      footer.append(
        msgActionButton(convText('tl.branchFromHere'),'branch',()=>{
          void controller.forkConversation(draftId,{upToSequence:ev.sequence}).then(forked=>{
            if(forked)showToast(convText('toast.forked',{title:forked.title}))
          }).catch(err=>showToast(err?.message||convText('toast.forkFailed')))
        },{
          disabled:unknown,
          title:unknown?convText('tl.branchUnknownTip'):convText('tl.branchTip'),
        }),
      )
    }
    const workedMs=Number(opts.turnDurationMs)||Number(ev.durationMs)||0
    if(workedMs>0){
      footer.append(el(doc,'span','msg-time',convText('tl.elapsed',{time:formatElapsed(workedMs)})))
    }
    resp.append(footer)

    return resp
  }

  function renderNotificationsSubview(state){
    const wrap=el(doc,'div','conv-subview')
    const inner=el(doc,'div','conv-subview-inner')
    const head=el(doc,'div','subview-header')
    const titleBlock=el(doc,'div')
    titleBlock.append(
      el(doc,'div','subview-eyebrow',convText('subview.noticeEyebrow')),
      el(doc,'h2','subview-title',convText('subview.noticeTitle')),
      el(doc,'p','subview-desc',convText('subview.noticeDesc')),
    )
    const backBtn=el(doc,'button','subview-back-btn',convText('subview.back'))
    backBtn.type='button'
    backBtn.title=convText('subview.backTip')
    backBtn.addEventListener('click',()=>{
      ui.subview='conversation'
      render(controller.getState())
    })
    head.append(titleBlock,backBtn)
    inner.append(head)

    const allNotices=conversationNotifications(state.activeTimeline)
    const paged=paginateNotifications(allNotices,ui.notificationPage)
    if(paged.items.length===0){
      inner.append(el(doc,'div','subview-empty',convText('subview.noticeEmpty')))
    }else{
      const list=el(doc,'div','archive-card-list')
      for(const ev of paged.items){
        const row=el(doc,'div','archive-card')
        const info=el(doc,'div','archive-info')
        info.append(
          el(doc,'strong','archive-title',`#${ev.sequence} · ${ev.title||ev.kind}`),
          el(doc,'span','archive-meta',ev.request?.reason||ev.detail||ev.text||ev.kind.toUpperCase()),
        )
        const inspectBtn=el(doc,'button','subview-action-btn',convText('subview.inspectEvent'))
        inspectBtn.type='button'
        inspectBtn.title=convText('subview.inspectEventTip',{seq:ev.sequence})
        inspectBtn.addEventListener('click',()=>{
          ui.subview='conversation'
          openEventInInspector(ev.id)
        })
        row.append(info,inspectBtn)
        list.append(row)
      }
      inner.append(list)

      if(paged.pageCount>1){
        const pager=el(doc,'div','catalog-pager')
        pager.setAttribute('role','group')
        pager.setAttribute('aria-label',convText('pager.aria'))
        const status=el(doc,'span','pager-status',convText('subview.noticePagerStatus',{page:paged.page+1,pageCount:paged.pageCount,total:paged.total}))
        const actions=el(doc,'div','pager-actions')
        const first=el(doc,'button','pager-btn',convText('pager.first'))
        first.type='button'
        first.disabled=paged.page===0
        first.title=paged.page===0?convText('pager.firstDisabledTip'):convText('pager.firstTip')
        first.addEventListener('click',()=>{ui.notificationPage=0;render(controller.getState())})
        const prev=el(doc,'button','pager-btn',convText('pager.prev'))
        prev.type='button'
        prev.disabled=paged.page===0
        prev.title=paged.page===0?convText('pager.prevDisabledTip'):convText('pager.prevTip')
        prev.addEventListener('click',()=>{ui.notificationPage=paged.page-1;render(controller.getState())})
        const next=el(doc,'button','pager-btn',convText('pager.next'))
        next.type='button'
        next.disabled=paged.page+1>=paged.pageCount
        next.title=paged.page+1>=paged.pageCount?convText('pager.nextDisabledTip'):convText('pager.nextTip')
        next.addEventListener('click',()=>{ui.notificationPage=paged.page+1;render(controller.getState())})
        actions.append(first,prev,next)
        pager.append(status,actions)
        inner.append(pager)
      }
    }

    wrap.append(inner)
    stageCenter.replaceChildren(wrap)
  }

  // Persistent stage shells: the composer is never detached while typing (detaching a focused
  // node blurs it), and the timeline lane is rebuilt only when its projected inputs change.
  const TIMELINE_WINDOW=200
  const stageCache={
    landingShell:null,
    timelineShell:null,
    findBar:null,
    findInput:null,
    findCountEl:null,
    findMatches:[],
    scroll:null,
    lane:null,
    scrollBottomBtn:null,
    scrollBottomLabel:null,
    dockStack:null,
    dockComposerSlot:null,
    dockKey:'',
    laneKey:'',
    taskId:'',
    windowSize:TIMELINE_WINDOW,
  }

  function placeComposer(target){
    if(composerUnit.parentNode===target)return
    const hadFocus=doc.activeElement===composerTextarea
    const selStart=composerTextarea.selectionStart
    const selEnd=composerTextarea.selectionEnd
    target.append(composerUnit)
    if(hadFocus){
      composerTextarea.focus()
      try{composerTextarea.setSelectionRange(selStart,selEnd)}catch{}
    }
  }

  function scrollEventIntoView(eventId){
    if(!eventId||!stageCache.lane||!stageCache.scroll)return
    let target=stageCache.lane.querySelector(`[data-event-id="${CSS.escape?CSS.escape(eventId):eventId}"]`)
    if(!target){
      // Event may live inside a folded process group: expand all folded groups for this search jump
      const groupNode=stageCache.lane.querySelector(`[data-contains-events~="${eventId}"]`)
      if(groupNode?.dataset.groupId){
        ui.turnFold.set(groupNode.dataset.groupId,false)
        ui.timelineRev+=1
        render(controller.getState())
        target=stageCache.lane.querySelector(`[data-event-id="${CSS.escape?CSS.escape(eventId):eventId}"]`)
      }
    }
    if(target&&typeof target.scrollIntoView==='function'){
      target.scrollIntoView({block:'center',behavior:'smooth'})
    }
  }

  function syncScrollBottomButton(){
    const {scroll,scrollBottomBtn,scrollBottomLabel}=stageCache
    if(!scroll||!scrollBottomBtn)return
    const dist=scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop
    const away=dist>120
    if(!away)ui.unreadWhileScrolled=0
    scrollBottomBtn.hidden=!away
    scrollBottomBtn.classList.toggle('has-unread',ui.unreadWhileScrolled>0)
    if(scrollBottomLabel){
      scrollBottomLabel.hidden=ui.unreadWhileScrolled===0
      scrollBottomLabel.textContent=ui.unreadWhileScrolled>0?convText('scroll.unreadCount',{count:ui.unreadWhileScrolled}):''
    }
  }

  function ensureLandingShell(){
    if(stageCache.landingShell)return stageCache.landingShell
    const landingShell=el(doc,'div','conv-timeline-shell')
    landingShell.dataset.landing='true'
    const stack=el(doc,'div','conv-landing-stack')
    const logoOrb=el(doc,'div','conversation-landing-logo')
    const img=el(doc,'img')
    img.src=brandLogoSrc
    img.alt=convText('landing.brandAlt')
    img.width=256
    img.height=256
    logoOrb.append(img)
    const composerSlot=el(doc,'div','conv-landing-composer-slot')
    const slogan=el(doc,'p','conversation-landing-slogan')
    const sloganZh=el(doc,'span',undefined,convText('landing.slogan'))
    sloganZh.lang='zh-CN'
    const sloganEn=el(doc,'span',undefined,convText('landing.sloganEn'))
    sloganEn.lang='en'
    slogan.append(sloganZh,sloganEn)
    stack.append(logoOrb,slogan,composerSlot)
    landingShell.append(stack)
    landingShell._composerSlot=composerSlot
    landingShell._img=img
    landingShell._sloganZh=sloganZh
    landingShell._sloganEn=sloganEn
    stageCache.landingShell=landingShell
    return landingShell
  }

  function ensureTimelineShell(){
    if(stageCache.timelineShell)return stageCache.timelineShell
    const shell=el(doc,'div','conv-timeline-shell')
    shell.dataset.landing='false'

    // Persistent inline conversation find bar (Ctrl+F)
    const findBar=el(doc,'div','conv-find-bar')
    findBar.hidden=true
    const findInner=el(doc,'div','conv-find-inner')
    findInner.append(icon(doc,'search','conv-icon find-lead-icon'))
    const findInput=el(doc,'input','conv-find-input')
    findInput.type='search'
    findInput.placeholder=convText('find.placeholder')
    findInput.title=convText('find.inputTip')
    findInput.setAttribute('aria-label',convText('find.aria'))
    const findCountEl=el(doc,'span','conv-find-count','')
    const prevBtn=el(doc,'button','conv-find-nav','↑')
    prevBtn.type='button'
    prevBtn.title=convText('find.prevTip')
    prevBtn.setAttribute('aria-label',convText('find.prevTip'))
    const nextBtn=el(doc,'button','conv-find-nav','↓')
    nextBtn.type='button'
    nextBtn.title=convText('find.nextTip')
    nextBtn.setAttribute('aria-label',convText('find.nextTip'))
    const closeFindBtn=el(doc,'button','conv-find-nav','×')
    closeFindBtn.type='button'
    closeFindBtn.title=convText('find.closeTip')
    closeFindBtn.setAttribute('aria-label',convText('find.closeTip'))

    const stepMatch=delta=>{
      const matches=stageCache.findMatches||[]
      if(!matches.length)return
      ui.findIndex=(ui.findIndex+delta+matches.length)%matches.length
      ui.timelineRev+=1
      render(controller.getState())
      queueMicrotask(()=>scrollEventIntoView(matches[ui.findIndex]))
    }
    findInput.addEventListener('input',()=>{
      ui.findQuery=findInput.value
      ui.findIndex=0
      ui.timelineRev+=1
      render(controller.getState())
      const first=stageCache.findMatches?.[0]
      if(first)queueMicrotask(()=>scrollEventIntoView(first))
    })
    findInput.addEventListener('keydown',ev=>{
      if(ev.key==='Enter'){
        ev.preventDefault()
        stepMatch(ev.shiftKey?-1:1)
      }
    })
    prevBtn.addEventListener('click',()=>stepMatch(-1))
    nextBtn.addEventListener('click',()=>stepMatch(1))
    closeFindBtn.addEventListener('click',()=>{
      ui.findOpen=false
      ui.findQuery=''
      ui.findIndex=0
      ui.timelineRev+=1
      render(controller.getState())
    })
    findInner.append(findInput,findCountEl,prevBtn,nextBtn,closeFindBtn)
    findBar.append(findInner)

    let suppressScrollSave=false

    function captureTimelineLocation(){
      const followTail=(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)<=48
      if(followTail)return {version:1,followTail:true}
      const scrollRect=scroll.getBoundingClientRect()
      const nodes=lane.querySelectorAll('[data-event-id]')
      for(const node of nodes){
        const r=node.getBoundingClientRect()
        if(r.bottom>=scrollRect.top+4){
          return {
            version:1,
            eventId:node.dataset.eventId,
            offset:Math.round(scrollRect.top-r.top),
            followTail:false,
          }
        }
      }
      return {version:1,followTail:true}
    }

    const scrollWrap=el(doc,'div','conv-timeline-viewport')
    const scroll=el(doc,'div','conv-timeline-scroll')
    const lane=el(doc,'div','conv-timeline-lane')
    scroll.append(lane)
    scroll.addEventListener('scroll',()=>{
      syncScrollBottomButton()
      if(suppressScrollSave)return
      clearTimeout(locationTimer)
      locationTimer=setTimeout(()=>{
        if(destroyed)return
        const st=controller.getState()
        const draft=st.activeDraft
        if(!draft||String(draft.id).startsWith('unsaved-'))return
        const nextLoc=captureTimelineLocation()
        const prevLoc=restoreTimelineLocation(draft.viewState?.agentTimeline)
        if(!sameTimelineLocation(prevLoc,nextLoc)){
          controller.patchDraft(draft.id,{
            viewState:{...(draft.viewState||{}),agentTimeline:nextLoc},
          })
        }
      },350)
    },{passive:true})
    shell._setScrollTop=top=>{
      suppressScrollSave=true
      scroll.scrollTop=top
      queueMicrotask(()=>{suppressScrollSave=false})
    }

    // 34px sticky/floating scroll-to-bottom button outside content clip (DSH ui-chat pattern)
    const scrollBottomBtn=el(doc,'button','scroll-bottom-btn')
    scrollBottomBtn.type='button'
    scrollBottomBtn.hidden=true
    scrollBottomBtn.title=convText('scroll.bottomTip')
    scrollBottomBtn.setAttribute('aria-label',convText('scroll.bottomTip'))
    const scrollBottomLabel=el(doc,'span','scroll-bottom-badge')
    scrollBottomLabel.hidden=true
    scrollBottomBtn.append(icon(doc,'arrowDown','conv-icon'),scrollBottomLabel)
    scrollBottomBtn.addEventListener('click',()=>{
      ui.unreadWhileScrolled=0
      scroll.scrollTo?scroll.scrollTo({top:scroll.scrollHeight,behavior:'smooth'}):(scroll.scrollTop=scroll.scrollHeight)
      syncScrollBottomButton()
    })

    // Right-edge TurnNavigator outline rail (ported from InkNexus 17° `MessageOutline`)
    const outlineNav=el(doc,'nav','turn-outline-rail')
    outlineNav.setAttribute('aria-label',convText('outline.aria'))
    outlineNav.hidden=true

    scrollWrap.append(scroll,outlineNav,scrollBottomBtn)

    const dockZone=el(doc,'div','conv-composer-dock')
    const dockLane=el(doc,'div','conv-composer-lane')
    const dockStack=el(doc,'div','conv-dock-stack')
    const dockComposerSlot=el(doc,'div','conv-dock-composer-slot')
    dockLane.append(dockStack,dockComposerSlot)
    dockZone.append(dockLane)

    shell.append(findBar,scrollWrap,dockZone)
    Object.assign(stageCache,{
      timelineShell:shell,
      findBar,
      findInput,
      findCountEl,
      findPrevBtn:prevBtn,
      findNextBtn:nextBtn,
      findCloseBtn:closeFindBtn,
      scroll,
      lane,
      outlineNav,
      scrollBottomBtn,
      scrollBottomLabel,
      dockStack,
      dockComposerSlot,
    })
    return shell
  }

  function summarizeProcessRun(items){
    const counts={reasoning:0,plan:0,tool:0,test:0,diff:0,other:0}
    let durationMs=0
    for(const ev of items){
      durationMs+=Number(ev.durationMs)||0
      if(counts[ev.kind]!==undefined)counts[ev.kind]+=1
      else counts.other+=1
    }
    const parts=[]
    if(counts.reasoning)parts.push(counts.reasoning>1?convText('proc.reasoningCount',{count:counts.reasoning}):convText('proc.reasoning'))
    if(counts.plan)parts.push(counts.plan>1?convText('proc.planCount',{count:counts.plan}):convText('proc.plan'))
    if(counts.tool)parts.push(convText('proc.toolCount',{count:counts.tool}))
    if(counts.test)parts.push(convText('proc.testCount',{count:counts.test}))
    if(counts.diff)parts.push(convText('proc.diffCount',{count:counts.diff}))
    if(counts.other)parts.push(convText('proc.otherCount',{count:counts.other}))
    return {
      label:parts.length
        ?convText('proc.summaryWithParts',{total:items.length,parts:parts.join(' · ')})
        :convText('proc.summary',{total:items.length}),
      durationMs,
    }
  }

  function isFoldableProcessEvent(ev){
    if(!PROCESS_EVENT_KINDS.has(ev.kind))return false
    if(ev.status==='running'||ev.status==='failed'||ev.status==='unknown_outcome')return false
    if(ev.kind==='checkpoint'&&(ev.status==='cancelled'||ev.subkind==='fork'||String(ev.id||'').startsWith('fork_')))return false
    if(ev.kind==='handoff')return false
    return true
  }

  function renderPinnedDocks(state){
    const {dockStack}=stageCache
    if(!dockStack)return
    const tl=state.activeTimeline
    const tlState=tl?.state||'idle'
    const run=state.activeRun
    const isRunning=Boolean(run)||['running','queued','cancelling','recovering'].includes(tlState)
    const activeApproval=findActiveApprovalEvent(tl)
    const queue=state.activeQueue||[]
    const todoSnap=extractLatestTodoSnapshot(tl?.events)

    // Derive run phase label from latest in-progress or tail event
    let phaseLabel=convText('dock.phaseWorking')
    if(run?.stopping||tlState==='cancelling')phaseLabel=convText('dock.phaseStopping')
    else if(tlState==='recovering')phaseLabel=convText('dock.phaseRecovering')
    else if(tlState==='queued')phaseLabel=convText('dock.phaseQueued')
    else{
      const evs=tl?.events||[]
      for(let i=evs.length-1;i>=0;i-=1){
        const e=evs[i]
        if(e.kind==='user')break
        if(e.title&&e.kind!=='assistant'){phaseLabel=convText('dock.phaseStep',{title:e.title});break}
      }
    }

    const dockKey=JSON.stringify({
      run:isRunning?{s:run?.startedAt||0,stop:Boolean(run?.stopping||tlState==='cancelling'),phase:phaseLabel}:null,
      tlState,
      app:activeApproval?{id:activeApproval.id,rev:activeApproval.request?.revision}:null,
      rej:ui.rejectNoteReqId,
      q:queue.map(x=>({id:x.id,m:x.mode,t:x.text,a:x.attachments?.length||0})),
      todo:todoSnap?{id:todoSnap.eventId,d:todoSnap.doneCount,r:todoSnap.runningCount,t:todoSnap.total,exp:ui.todoDockExpanded}:null,
      perm:state.activeDraft?.viewState?.permissionMode||'',
    })
    if(dockKey===stageCache.dockKey){
      syncRunTicker(isRunning,run?.startedAt||0)
      return
    }
    stageCache.dockKey=dockKey
    dockStack.replaceChildren()
    liveElapsedEl=null

    // 1. Live Working Status Indicator Bar (Codex status_indicator_widget + DSH Esc Esc)
    if(isRunning){
      const startedAt=run?.startedAt||Date.now()
      const isStopping=Boolean(run?.stopping||tlState==='cancelling')
      const bar=el(doc,'div',`live-run-bar${isStopping?' is-stopping':''}`)
      bar.setAttribute('role','status')
      const left=el(doc,'div','live-run-left')
      left.append(
        el(doc,'span','live-run-dot'),
        el(doc,'span','live-run-phase',phaseLabel),
      )
      const elapsed=el(doc,'span','live-run-elapsed',formatElapsed(Date.now()-startedAt,{subSecond:false}))
      liveElapsedEl=elapsed
      left.append(elapsed)

      const right=el(doc,'div','live-run-right')
      const stopBtn=el(doc,'button','live-stop-btn')
      stopBtn.type='button'
      stopBtn.disabled=isStopping
      stopBtn.title=convText(isStopping?'dock.stoppingTip':'dock.stopTip')
      stopBtn.append(
        icon(doc,'stop','conv-icon'),
        el(doc,'span',undefined,convText(isStopping?'dock.stoppingBtn':'dock.stopBtn')),
        el(doc,'kbd','conv-kbd','Esc Esc'),
      )
      stopBtn.addEventListener('click',()=>void controller.cancelActiveRun())
      right.append(stopBtn)
      bar.append(left,right)
      dockStack.append(bar)
      syncRunTicker(true,startedAt)
    }else{
      syncRunTicker(false,0)
    }

    // 2. Pinned Amber Approval Dock (17° Prototype Spec + Codex approval_overlay + Goose ToolApprovalButtons)
    if(activeApproval?.request){
      const req=activeApproval.request
      const blockReason=agentCommandBlockReason(tl,activeApproval,state.activeDraft)
      const dock=el(doc,'section','pinned-approval-dock')
      dock.setAttribute('aria-label',convText('dock.approvalAria'))

      const head=el(doc,'div','pinned-approval-head')
      const badge=el(doc,'span','approval-badge')
      badge.append(icon(doc,'shield','conv-icon'),el(doc,'span',undefined,convText('tl.approvalWait')))
      const headRight=el(doc,'div','pinned-approval-meta')
      if(req.revision!==undefined)headRight.append(el(doc,'span','approval-rev',convText('tl.approvalRev',{rev:req.revision})))
      const jumpBtn=el(doc,'button','ghost-mini-btn',convText('dock.jumpEvent'))
      jumpBtn.type='button'
      jumpBtn.title=convText('dock.jumpEventTip')
      jumpBtn.addEventListener('click',()=>scrollEventIntoView(activeApproval.id))
      headRight.append(jumpBtn)
      head.append(badge,headRight)
      dock.append(head)

      dock.append(el(doc,'div','pinned-approval-title',activeApproval.title||convText('tl.approvalFallbackTitle')))
      const facts=el(doc,'div','pinned-approval-facts')
      for(const [k,v] of [
        [convText('tl.factTarget'),req.target],
        [convText('tl.factScope'),req.scope],
        [convText('tl.factReason'),req.reason],
      ]){
        if(!v)continue
        const chip=el(doc,'span','pinned-fact-chip')
        chip.append(el(doc,'strong',undefined,`${k}：`),el(doc,'span',undefined,v))
        facts.append(chip)
      }
      if(facts.childNodes.length>0)dock.append(facts)

      const actRow=el(doc,'div','pinned-approval-actions')
      const mkDecisionBtn=(label,tip,kbdText,decision,cls='')=>{
        const b=el(doc,'button',`approval-btn ${cls}`.trim())
        b.type='button'
        b.disabled=Boolean(blockReason)
        b.title=blockReason||tip
        b.append(el(doc,'span',undefined,label))
        if(kbdText)b.append(el(doc,'kbd','conv-kbd',kbdText))
        b.addEventListener('click',()=>{
          ui.rejectNoteReqId=''
          ui.rejectNoteText=''
          void controller.resolveApproval({
            requestId:req.id,
            expectedRevision:req.revision,
            decision,
          }).catch(err=>showToast(err?.message||convText('toast.approvalFailed')))
        })
        return b
      }
      actRow.append(
        mkDecisionBtn(convText('dock.allowOnce'),convText('dock.allowOnceTip'),'Y','allow_once','is-primary'),
        mkDecisionBtn(convText('dock.allowSession'),convText('dock.allowSessionTip'),'A','allow_session',''),
        mkDecisionBtn(convText('dock.deny'),convText('dock.denyTip'),'N','deny','is-danger'),
      )
      const noteToggle=el(doc,'button',`approval-btn${ui.rejectNoteReqId===req.id?' is-active':''}`,convText('dock.denyWithNote'))
      noteToggle.type='button'
      noteToggle.disabled=Boolean(blockReason)
      noteToggle.title=blockReason||convText('dock.denyWithNoteTip')
      noteToggle.addEventListener('click',()=>{
        ui.rejectNoteReqId=ui.rejectNoteReqId===req.id?'':req.id
        render(controller.getState())
      })
      actRow.append(noteToggle)
      dock.append(actRow)

      if(ui.rejectNoteReqId===req.id){
        const noteRow=el(doc,'div','approval-reject-note')
        const noteInput=el(doc,'input','approval-note-input')
        noteInput.type='text'
        noteInput.placeholder=convText('dock.notePlaceholder')
        noteInput.title=convText('dock.noteInputTip')
        noteInput.setAttribute('aria-label',convText('dock.noteInputTip'))
        noteInput.value=ui.rejectNoteText
        noteInput.addEventListener('input',()=>{ui.rejectNoteText=noteInput.value})
        const sendRejectNote=async()=>{
          const note=noteInput.value.trim()
          ui.rejectNoteReqId=''
          ui.rejectNoteText=''
          try{
            await controller.resolveApproval({
              requestId:req.id,
              expectedRevision:req.revision,
              decision:'deny',
            })
            if(note){
              await controller.submitTurn({action:'steer',text:note})
            }
            showToast(convText(note?'toast.deniedWithNote':'toast.deniedApproval'))
          }catch(err){
            showToast(err?.message||convText('toast.approvalFailed'))
          }
        }
        noteInput.addEventListener('keydown',ev=>{
          if(ev.key==='Enter'){ev.preventDefault();void sendRejectNote()}
        })
        const submitNoteBtn=el(doc,'button','approval-btn is-danger',convText('dock.denyAndSend'))
        submitNoteBtn.type='button'
        submitNoteBtn.title=convText('dock.denyAndSendTip')
        submitNoteBtn.addEventListener('click',()=>void sendRejectNote())
        noteRow.append(noteInput,submitNoteBtn)
        dock.append(noteRow)
        queueMicrotask(()=>noteInput.focus())
      }

      dockStack.append(dock)
    }

    // 3. Follow-up Queue Dock (Codex pending_input_preview + Goose MessageQueue)
    if(queue.length>0){
      const qDock=el(doc,'section','queue-dock')
      qDock.setAttribute('aria-label',convText('dock.queueAria'))
      const qHead=el(doc,'div','queue-dock-head')
      const qLeft=el(doc,'div','queue-dock-title')
      qLeft.append(
        el(doc,'strong',undefined,convText('dock.queueHeading',{count:queue.length})),
        el(
          doc,
          'span',
          'queue-dock-hint',
          convText(isRunning?'dock.queueHintRunning':'dock.queueHintPaused'),
        ),
      )
      qHead.append(qLeft)
      if(!isRunning&&tlState!=='unknown_outcome'&&tlState!=='waiting_approval'&&typeof controller.resumeQueue==='function'){
        const resumeBtn=el(doc,'button','ghost-mini-btn',convText('dock.queueResume'))
        resumeBtn.type='button'
        resumeBtn.title=convText('dock.queueResumeTip')
        resumeBtn.addEventListener('click',()=>controller.resumeQueue())
        qHead.append(resumeBtn)
      }
      qDock.append(qHead)

      const qList=el(doc,'div','queue-dock-list')
      for(const item of queue){
        const row=el(doc,'div','queue-item')
        const lead=el(doc,'span','queue-lead','↳')
        const badge=el(doc,'span',`queue-mode-badge is-${item.mode==='steer'?'steer':'queue'}`,convText(item.mode==='steer'?'composer.modeSteer':'composer.modeQueue'))
        const textSpan=el(doc,'span','queue-item-text',item.text||convText('dock.queueAttOnly',{count:item.attachments?.length||0}))
        const acts=el(doc,'div','queue-item-actions')

        const promoteBtn=el(doc,'button','queue-act-btn')
        promoteBtn.type='button'
        promoteBtn.title=convText(isRunning?'dock.queuePromoteRunningTip':'dock.queuePromoteIdleTip')
        promoteBtn.setAttribute('aria-label',promoteBtn.title)
        promoteBtn.append(icon(doc,'arrowUp','conv-icon'))
        promoteBtn.addEventListener('click',()=>controller.promoteQueued(item.id))

        const editBtn=el(doc,'button','queue-act-btn')
        editBtn.type='button'
        editBtn.title=convText('dock.queueEditTip')
        editBtn.setAttribute('aria-label',editBtn.title)
        editBtn.append(icon(doc,'edit','conv-icon'))
        editBtn.addEventListener('click',()=>{
          const txt=controller.takeQueuedForEdit(item.id)
          if(txt){
            const merged=composerTextarea.value?`${composerTextarea.value}\n${txt}`:txt
            composerTextarea.value=merged
            syncTextareaRows(merged)
            if(state.activeDraft)controller.patchDraft(state.activeDraft.id,{text:merged})
            composerTextarea.focus()
          }
        })

        const delBtn=el(doc,'button','queue-act-btn is-danger')
        delBtn.type='button'
        delBtn.title=convText('dock.queueRemoveTip')
        delBtn.setAttribute('aria-label',delBtn.title)
        delBtn.append(icon(doc,'close','conv-icon'))
        delBtn.addEventListener('click',()=>controller.removeQueued(item.id))

        acts.append(promoteBtn,editBtn,delBtn)
        row.append(lead,badge,textSpan,acts)
        qList.append(row)
      }
      qDock.append(qList)
      dockStack.append(qDock)
    }

    // 4. Pinned Collapsible Todo Progress Dock (InkNexus 17° TodoWrite + DSH TodoPanel)
    if(todoSnap&&todoSnap.total>0){
      const tDock=el(doc,'section',`todo-dock${ui.todoDockExpanded?' is-open':''}`)
      tDock.setAttribute('aria-label',convText('todo.dockAria'))
      const tBtn=el(doc,'button','todo-dock-head')
      tBtn.type='button'
      tBtn.title=convText('todo.dockToggleTip')
      tBtn.setAttribute('aria-expanded',String(ui.todoDockExpanded))
      const tLeft=el(doc,'span','todo-dock-left')
      tLeft.append(
        icon(doc,ui.todoDockExpanded?'chevronDown':'chevronRight','conv-icon'),
        el(doc,'strong',undefined,convText('todo.dockTitle')),
        el(doc,'span','todo-dock-summary',convText('todo.dockCounts',{
          done:todoSnap.doneCount,
          running:todoSnap.runningCount,
          pending:todoSnap.pendingCount,
        })),
      )
      const ratioPill=el(doc,'span','todo-dock-pill',`${todoSnap.doneCount}/${todoSnap.total}`)
      tBtn.append(tLeft,ratioPill)
      tBtn.addEventListener('click',()=>{
        ui.todoDockExpanded=!ui.todoDockExpanded
        stageCache.dockKey=''
        renderPinnedDocks(controller.getState())
      })
      tDock.append(tBtn)

      if(ui.todoDockExpanded){
        const ul=el(doc,'ul','todo-dock-list')
        for(const step of todoSnap.items){
          const li=el(doc,'li',`todo-inline-item is-${step.status}`)
          li.append(
            el(doc,'span','todo-inline-mark',step.status==='done'?'✓':step.status==='running'?'●':'○'),
            el(doc,'span','todo-inline-text',step.title),
          )
          ul.append(li)
        }
        tDock.append(ul)
      }
      dockStack.append(tDock)
    }

    dockStack.hidden=dockStack.childNodes.length===0
  }

  function renderConversationStage(state){
    updateComposer(state)

    const rawEvents=state.activeTimeline?.events||[]
    const isLanding=rawEvents.length===0&&state.activeTimeline?.state!=='recovering'

    if(isLanding){
      syncRunTicker(false,0)
      const landingShell=ensureLandingShell()
      if(stageCenter.firstChild!==landingShell||stageCenter.childNodes.length!==1){
        stageCenter.replaceChildren(landingShell)
      }
      placeComposer(landingShell._composerSlot)
      stageCache.laneKey=''
      stageCache.dockKey=''
      return
    }

    const shell=ensureTimelineShell()
    if(stageCenter.firstChild!==shell||stageCenter.childNodes.length!==1){
      stageCenter.replaceChildren(shell)
      stageCache.laneKey=''
      stageCache.dockKey=''
    }
    placeComposer(stageCache.dockComposerSlot)
    renderPinnedDocks(state)

    // Sync Find Bar visibility & match list
    stageCache.findBar.hidden=!ui.findOpen
    if(ui.findOpen&&doc.activeElement!==stageCache.findInput&&stageCache.findInput.value!==ui.findQuery){
      stageCache.findInput.value=ui.findQuery
    }
    const findNeedle=ui.findOpen?ui.findQuery.trim().toLowerCase():''
    const findMatches=[]
    if(findNeedle){
      for(const ev of rawEvents){
        const hay=`${ev.title||''}\n${ev.text||''}\n${ev.input||''}\n${ev.output||''}\n${ev.detail||''}`.toLowerCase()
        if(hay.includes(findNeedle))findMatches.push(ev.id)
      }
    }
    stageCache.findMatches=findMatches
    if(ui.findIndex>=findMatches.length)ui.findIndex=0
    if(stageCache.findCountEl){
      stageCache.findCountEl.textContent=!findNeedle?'':(findMatches.length?`${ui.findIndex+1} / ${findMatches.length}`:convText('find.noMatch'))
    }
    if(stageCache.findPrevBtn){
      const noHits=findMatches.length===0
      stageCache.findPrevBtn.disabled=noHits
      stageCache.findPrevBtn.title=convText(noHits?'find.prevDisabledTip':'find.prevTip')
    }
    if(stageCache.findNextBtn){
      const noHits=findMatches.length===0
      stageCache.findNextBtn.disabled=noHits
      stageCache.findNextBtn.title=convText(noHits?'find.nextDisabledTip':'find.nextTip')
    }
    const findSet=new Set(findMatches)
    const activeFindId=findMatches[ui.findIndex]||''

    const tl=state.activeTimeline
    const draft=state.activeDraft
    const taskId=tl?.taskId||draft?.id||''
    const switchedTask=taskId!==stageCache.taskId
    if(switchedTask){
      stageCache.taskId=taskId
      stageCache.windowSize=TIMELINE_WINDOW
      ui.unreadWhileScrolled=0
      ui.lastSeenEventCount=rawEvents.length
    }

    const lastEv=rawEvents[rawEvents.length-1]
    const laneKey=[
      taskId,tl?.cursor??0,tl?.state||'idle',rawEvents.length,lastEv?.id||'',lastEv?.sequence??0,
      ui.density,ui.professional?1:0,draft?.viewState?.permissionMode||'',stageCache.windowSize,
      ui.timelineRev,state.activeRun?1:0,
    ].join('|')
    if(laneKey===stageCache.laneKey)return
    stageCache.laneKey=laneKey

    const scroll=stageCache.scroll
    const lane=stageCache.lane
    const wasNearBottom=scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<=48
    const prevScrollTop=scroll.scrollTop
    const prevScrollHeight=scroll.scrollHeight

    if(!switchedTask&&!wasNearBottom&&rawEvents.length>ui.lastSeenEventCount){
      ui.unreadWhileScrolled+=rawEvents.length-ui.lastSeenEventCount
    }
    ui.lastSeenEventCount=rawEvents.length

    lane.replaceChildren()

    // Bounded rendering window for long histories (all events stay in the owner snapshot).
    const startIdx=Math.max(0,rawEvents.length-stageCache.windowSize)
    let loadedOlder=false
    if(startIdx>0){
      const step=Math.min(TIMELINE_WINDOW,startIdx)
      const moreBtn=el(doc,'button','density-collapsed-banner',convText('timeline.loadOlder',{step,total:rawEvents.length}))
      moreBtn.type='button'
      moreBtn.title=convText('timeline.loadOlderTip',{step})
      moreBtn.addEventListener('click',()=>{
        stageCache.windowSize+=TIMELINE_WINDOW
        stageCache.pendingOlderAnchor=true
        render(controller.getState())
      })
      lane.append(moreBtn)
    }
    if(stageCache.pendingOlderAnchor){
      loadedOlder=true
      stageCache.pendingOlderAnchor=false
    }

    const decorateEventNode=(node,ev)=>{
      node.dataset.eventId=ev.id
      if(findSet.has(ev.id))node.classList.add('is-find-match')
      if(activeFindId===ev.id)node.classList.add('is-find-current')
      return node
    }

    // Group events into turns & fold completed intermediate process steps (DSH ui-chat pattern)
    const turns=groupTimelineTurns(rawEvents.slice(startIdx))
    const tlIsBusy=Boolean(state.activeRun)||['running','queued','recovering'].includes(tl?.state)

    // Populate right-edge TurnNavigator outline rail when conversation has >= 2 user turns
    if(stageCache.outlineNav){
      stageCache.outlineNav.replaceChildren()
      const userTurns=turns.filter(t=>t.user)
      stageCache.outlineNav.hidden=userTurns.length<2
      userTurns.forEach((ut,uIdx)=>{
        const rawPreview=String(ut.user.text||ut.user.title||'').replace(/\s+/g,' ').trim().slice(0,48)||`#${uIdx+1}`
        const tick=el(doc,'button',`turn-outline-tick${uIdx===userTurns.length-1?' is-latest':''}`)
        tick.type='button'
        tick.title=convText('outline.jumpTip',{index:uIdx+1,preview:rawPreview})
        tick.setAttribute('aria-label',tick.title)
        tick.append(el(doc,'span','turn-outline-bar'),el(doc,'span','turn-outline-num',String(uIdx+1)))
        tick.addEventListener('click',()=>scrollEventIntoView(ut.user.id))
        stageCache.outlineNav.append(tick)
      })
    }

    turns.forEach((turn,tIdx)=>{
      const isLatestTurn=tIdx===turns.length-1
      const turnRunning=isLatestTurn&&tlIsBusy
      const turnWorkedMs=turn.durationMs||turn.wallMs||0

      if(turn.user){
        lane.append(decorateEventNode(renderTimelineEvent(turn.user,state,{isLatestTurn}),turn.user))
      }

      // Partition turn.items into consecutive foldable process runs vs always-visible reading items
      let idx=0
      while(idx<turn.items.length){
        const item=turn.items[idx]
        if(isFoldableProcessEvent(item)){
          const runItems=[item]
          let j=idx+1
          while(j<turn.items.length&&isFoldableProcessEvent(turn.items[j])){
            runItems.push(turn.items[j])
            j+=1
          }
          idx=j

          const groupId=`${turn.id}:proc:${runItems[0].id}`
          const hasFindHit=findNeedle&&runItems.some(e=>findSet.has(e.id))
          const defaultFolded=ui.density==='Detailed'
            ?false
            :(ui.density==='Focus'
                ?!turnRunning
                :(turn.replyCount>0&&!turnRunning))
          const folded=hasFindHit
            ?false
            :(ui.turnFold.has(groupId)?ui.turnFold.get(groupId):defaultFolded)

          // If Detailed and never folded, or only 1 step when expanded isn't requested as a group?
          // Keeping a consistent disclosure header whenever a turn has completed process steps (or in Focus/Standard)
          // lets the reader collapse/expand any turn cleanly!
          const summary=summarizeProcessRun(runItems)
          const groupEl=el(doc,'section',`process-group${folded?' is-folded':' is-open'}`)
          groupEl.dataset.groupId=groupId
          groupEl.dataset.containsEvents=runItems.map(e=>e.id).join(' ')

          const toggleBtn=el(doc,'button','process-group-head')
          toggleBtn.type='button'
          toggleBtn.title=convText('proc.toggleTip',{total:runItems.length})
          toggleBtn.setAttribute('aria-expanded',String(!folded))
          toggleBtn.append(
            icon(doc,folded?'chevronRight':'chevronDown','conv-icon process-group-chevron'),
            el(doc,'span','process-group-label',summary.label),
          )
          if(summary.durationMs>0){
            toggleBtn.append(el(doc,'span','process-group-dur',formatElapsed(summary.durationMs)))
          }
          toggleBtn.addEventListener('click',()=>{
            ui.turnFold.set(groupId,!folded)
            ui.timelineRev+=1
            render(controller.getState())
          })
          groupEl.append(toggleBtn)

          if(!folded){
            const body=el(doc,'div','process-group-body')
            for(const pev of runItems){
              body.append(decorateEventNode(renderTimelineEvent(pev,state,{isLatestTurn}),pev))
            }
            groupEl.append(body)
          }
          lane.append(groupEl)
        }else{
          const isLastReplyInTurn=isLatestTurn&&(item.kind==='assistant'||item.kind==='result'||item.kind==='artifact')&&
            !turn.items.slice(idx+1).some(x=>x.kind==='assistant'||x.kind==='result'||x.kind==='artifact')
          lane.append(
            decorateEventNode(
              renderTimelineEvent(item,state,{
                isLatestTurn:isLastReplyInTurn,
                turnDurationMs:isLastReplyInTurn?turnWorkedMs:0,
              }),
              item,
            ),
          )
          idx+=1
        }
      }
    })

    if(tl&&(tl.state==='unknown_outcome'||tl.state==='failed'||tl.state==='offline')){
      const bar=el(doc,'div',`run-status-strip is-${tl.state}`)
      bar.append(
        el(
          doc,
          'span',
          'run-status-text',
          tl.state==='unknown_outcome'
            ?convText('tl.statusUnknownBar')
            :convText('tl.statusCurrentBar',{label:STATE_LABELS[tl.state]||tl.state}),
        ),
      )
      if(tl.state==='failed'){
        const blockReason=agentCommandBlockReason(tl,undefined,draft)
        const retryBtn=el(doc,'button','ghost-mini-btn',convText('tl.retryTurn'))
        retryBtn.type='button'
        retryBtn.disabled=Boolean(blockReason)
        retryBtn.title=blockReason||convText('tl.retryTurnTip')
        retryBtn.addEventListener('click',()=>void controller.runLifecycleCommand('retry').catch(e=>showToast(e.message)))
        bar.append(retryBtn)
      }
      lane.append(bar)
    }

    // Scroll policy: restore saved per-draft reading position on task switch when not following tail;
    // follow the tail while the reader is there; loading older history keeps reading position anchored.
    const setScrollTop=shell._setScrollTop||(top=>{scroll.scrollTop=top})
    if(switchedTask){
      const savedLoc=restoreTimelineLocation(draft?.viewState?.agentTimeline)
      let restored=false
      if(savedLoc&&!savedLoc.followTail&&savedLoc.eventId){
        const escapedId=CSS.escape?CSS.escape(savedLoc.eventId):savedLoc.eventId
        const anchorNode=lane.querySelector(`[data-event-id="${escapedId}"]`)||
          lane.querySelector(`[data-contains-events~="${savedLoc.eventId}"]`)
        if(anchorNode){
          const scrollRect=scroll.getBoundingClientRect()
          const nodeRect=anchorNode.getBoundingClientRect()
          setScrollTop(Math.max(0,scroll.scrollTop+(nodeRect.top-scrollRect.top)+(savedLoc.offset||0)))
          restored=true
        }
      }
      if(!restored)setScrollTop(scroll.scrollHeight)
    }else if(wasNearBottom){
      setScrollTop(scroll.scrollHeight)
    }else if(loadedOlder){
      setScrollTop(prevScrollTop+(scroll.scrollHeight-prevScrollHeight))
    }else{
      setScrollTop(prevScrollTop)
    }
    syncScrollBottomButton()
  }

  function renderInspector(state){
    const visiblePanels=inspectorRegistry.list({state,api:pluginApi})
    const canShow=ui.inspectorOpen&&visiblePanels.length>0
    inspector.hidden=!canShow
    inspectorResizer.hidden=!canShow
    if(!canShow)return

    // Old preference or disabled plugin never opens a missing capability (`实施方案` line 111)
    if(!visiblePanels.some(p=>p.id===ui.inspectorTab)){
      ui.inspectorTab=visiblePanels[0].id
    }
    const activePanel=visiblePanels.find(p=>p.id===ui.inspectorTab)||visiblePanels[0]

    inspector.replaceChildren()
    const head=el(doc,'div','inspector-head')
    head.append(el(doc,'strong','inspector-title',convText('inspector.title')))
    const closeBtn=el(doc,'button','toolbar-icon-btn')
    closeBtn.type='button'
    closeBtn.title=convText('inspector.closeTip')
    closeBtn.setAttribute('aria-label',convText('inspector.closeTip'))
    closeBtn.append(icon(doc,'close'))
    closeBtn.addEventListener('click',()=>{
      ui.inspectorOpen=false
      render(controller.getState())
    })
    head.append(closeBtn)

    const tabs=el(doc,'div','inspector-tabs')
    tabs.setAttribute('role','tablist')
    tabs.addEventListener('keydown',ev=>{
      if(ev.isComposing||ev.keyCode===229||ev.altKey||ev.ctrlKey||ev.metaKey)return
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key))return
      const btns=[...tabs.querySelectorAll('[role="tab"]')]
      if(!btns.length)return
      ev.preventDefault()
      const cur=Math.max(0,btns.indexOf(doc.activeElement))
      const next=ev.key==='Home'?0:ev.key==='End'?btns.length-1:
        (cur+(ev.key==='ArrowRight'?1:btns.length-1))%btns.length
      ui.inspectorTab=visiblePanels[next].id
      render(controller.getState())
      queueMicrotask(()=>{
        inspector.querySelectorAll('[role="tab"]')[next]?.focus()
      })
    })
    for(const panel of visiblePanels){
      const isAct=panel.id===activePanel.id
      const b=el(doc,'button',`inspector-tab${isAct?' is-active':''}`,panel.label)
      b.type='button'
      b.title=convText('inspector.tabSwitchTip',{label:panel.label})
      b.setAttribute('role','tab')
      b.setAttribute('aria-selected',String(isAct))
      b.tabIndex=isAct?0:-1
      b.addEventListener('click',()=>{
        ui.inspectorTab=panel.id
        render(controller.getState())
      })
      tabs.append(b)
    }

    const body=el(doc,'div','inspector-body')
    body.setAttribute('role','tabpanel')
    const content=activePanel.render({doc,state,api:pluginApi})
    if(content)body.append(content)

    inspector.append(head,tabs,body)
  }

  let modalSeq=0
  function renderModal(state){
    modalLayer.replaceChildren()
    const m=ui.modal
    if(!m){
      modalLayer.hidden=true
      return
    }
    modalLayer.hidden=false

    const closeModal=()=>{
      const prevTrigger=lastModalTriggerEl
      lastModalTriggerEl=null
      ui.modal=null
      render(controller.getState())
      if(prevTrigger&&prevTrigger.isConnected){
        queueMicrotask(()=>{try{prevTrigger.focus()}catch{}})
      }
    }

    const backdrop=el(doc,'div','conv-modal-backdrop')
    backdrop.addEventListener('click',ev=>{
      if(ev.target===backdrop)closeModal()
    })

    const titleId=`conv-modal-title-${++modalSeq}`
    const dialog=el(doc,'div','conv-modal-card')
    dialog.setAttribute('role','dialog')
    dialog.setAttribute('aria-modal','true')
    dialog.setAttribute('aria-labelledby',titleId)
    dialog.tabIndex=-1

    // Focus trap inside modal dialog (Tab / Shift+Tab)
    dialog.addEventListener('keydown',ev=>{
      if(ev.key!=='Tab')return
      const focusables=[...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      if(!focusables.length){
        ev.preventDefault()
        return
      }
      const first=focusables[0]
      const last=focusables[focusables.length-1]
      if(ev.shiftKey&&doc.activeElement===first){
        ev.preventDefault()
        last.focus()
      }else if(!ev.shiftKey&&doc.activeElement===last){
        ev.preventDefault()
        first.focus()
      }
    })

    const mkTitle=text=>{
      const h=el(doc,'h3','modal-title',text)
      h.id=titleId
      return h
    }

    if(m.type==='rename'){
      dialog.append(
        mkTitle(convText('modal.renameTaskTitle')),
        el(doc,'p','modal-desc',convText('modal.renameDesc')),
      )
      const input=el(doc,'input','modal-input')
      input.type='text'
      input.maxLength=120
      input.value=m.value||''
      input.title=convText('modal.renameInputTip')
      input.setAttribute('aria-label',convText('modal.renameInputTip'))
      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(input,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',closeModal)
      const saveBtn=el(doc,'button','modal-btn is-primary',convText('modal.save'))
      saveBtn.type='button'
      saveBtn.title=convText('modal.saveTip')
      const commit=async()=>{
        const val=input.value.trim()
        if(!validLocalName(val)){
          errEl.textContent=convText('modal.renameErr')
          errEl.hidden=false
          return
        }
        controller.patchDraft(m.draft.id,{title:val})
        closeModal()
      }
      saveBtn.addEventListener('click',()=>void commit())
      input.addEventListener('keydown',ev=>{
        if(ev.key==='Enter'){ev.preventDefault();void commit()}
      })
      acts.append(cancelBtn,saveBtn)
      dialog.append(acts)
      queueMicrotask(()=>{input.focus();input.select()})
    }else if(m.type==='custom-dialog'){
      if(m.spec?.wide)dialog.classList.add('is-wide')
      m.spec.render({doc,dialog,mkTitle,close:closeModal,state})
    }else if(m.type==='confirm-permission'){
      dialog.append(
        mkTitle(m.preset.confirmTitle||convText('modal.permFallbackTitle',{label:m.preset.label})),
        el(doc,'p','modal-desc',m.preset.confirmMessage||m.preset.hint),
      )
      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',closeModal)
      const okBtn=el(doc,'button','modal-btn is-primary',convText('modal.permConfirmBtn',{label:m.preset.label}))
      okBtn.type='button'
      okBtn.title=convText('modal.permConfirmTip',{label:m.preset.label})
      okBtn.addEventListener('click',()=>{
        controller.patchDraft(m.draft.id,{
          viewState:{...(m.draft.viewState||{}),permissionMode:m.preset.id},
        })
        showToast(convText('toast.permChanged',{label:m.preset.label}))
        closeModal()
      })
      acts.append(cancelBtn,okBtn)
      dialog.append(acts)
      queueMicrotask(()=>okBtn.focus())
    }else if(m.type==='custom-model'){
      const draft=state.activeDraft
      dialog.append(
        mkTitle(convText('modal.customModelTitle')),
        el(doc,'p','modal-desc',convText('modal.customModelDesc')),
      )
      const modelInput=el(doc,'input','modal-input')
      modelInput.placeholder=convText('modal.customModelPlaceholder')
      modelInput.title=convText('modal.customModelInputTip')
      modelInput.setAttribute('aria-label',convText('modal.customModelInputTip'))
      modelInput.value=m.modelId||''

      const descInput=el(doc,'input','modal-input')
      descInput.placeholder=convText('modal.customModelNotePlaceholder')
      descInput.title=convText('modal.customModelNoteTip')
      descInput.setAttribute('aria-label',convText('modal.customModelNoteTip'))

      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(modelInput,descInput,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',closeModal)
      const saveBtn=el(doc,'button','modal-btn is-primary',convText('modal.customModelApply'))
      saveBtn.type='button'
      saveBtn.title=convText('modal.customModelApplyTip')
      saveBtn.addEventListener('click',()=>{
        const idVal=modelInput.value.trim()
        if(!idVal||idVal.length>120){
          errEl.textContent=convText('modal.customModelErr')
          errEl.hidden=false
          return
        }
        if(!ui.customModels.some(cm=>cm.id===idVal)){
          ui.customModels.push({
            id:idVal,
            label:idVal,
            description:descInput.value.trim()||convText('modal.customModelDefaultDesc'),
            selectable:true,
          })
        }
        if(draft){
          controller.patchDraft(draft.id,{model:idVal})
        }
        showToast(convText('toast.modelApplied',{id:idVal}))
        closeModal()
      })
      acts.append(cancelBtn,saveBtn)
      dialog.append(acts)
      queueMicrotask(()=>modelInput.focus())
    }else if(m.type==='plugin-form'){
      // Generic text-form modal offered to sibling plugins (e.g. `shiqi.context`), so the
      // conversation core does not own any plugin-specific dialog logic.
      const f=m.form
      dialog.append(mkTitle(f.title))
      if(f.description)dialog.append(el(doc,'p','modal-desc',f.description))
      const ta=el(doc,'textarea','modal-textarea')
      ta.rows=f.rows||6
      if(f.maxLength)ta.maxLength=f.maxLength
      ta.placeholder=f.placeholder||''
      ta.title=f.placeholder||convText('modal.pluginFormInputTip')
      ta.setAttribute('aria-label',f.title)
      ta.value=f.initialValue||''
      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(ta,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',closeModal)
      acts.append(cancelBtn)
      for(const action of f.actions||[]){
        const b=el(doc,'button',`modal-btn${action.primary?' is-primary':''}`,action.label)
        b.type='button'
        b.title=action.title||action.label
        b.addEventListener('click',()=>{
          let error
          try{
            error=action.run(ta.value,controller.getState())
          }catch(err){
            error=err?.message||convText('modal.actionFailed')
          }
          if(error){
            errEl.textContent=error
            errEl.hidden=false
            return
          }
          closeModal()
        })
        acts.append(b)
      }
      dialog.append(acts)
      queueMicrotask(()=>ta.focus())
    }else if(m.type==='attachment-detail'){
      dialog.append(
        mkTitle(convText('modal.attDetailTitle')),
        el(doc,'p','modal-desc',`[${m.attachment.kind.toUpperCase()}] ${m.attachment.name}`),
        el(doc,'pre','modal-pre',m.attachment.content||m.attachment.path||m.attachment.name),
      )
      const acts=el(doc,'div','modal-actions')
      const closeBtn=el(doc,'button','modal-btn is-primary',convText('modal.close'))
      closeBtn.type='button'
      closeBtn.title=convText('modal.closeTip')
      closeBtn.addEventListener('click',closeModal)
      acts.append(closeBtn)
      dialog.append(acts)
      queueMicrotask(()=>closeBtn.focus())
    }else if(m.type==='markdown-preview'){
      dialog.classList.add('is-wide')
      dialog.append(
        mkTitle(m.title),
        el(doc,'pre','modal-pre',m.content),
      )
      const acts=el(doc,'div','modal-actions')
      const copyBtn=el(doc,'button','modal-btn',convText('modal.copyAgain'))
      copyBtn.type='button'
      copyBtn.title=convText('modal.copyAgainTip')
      copyBtn.addEventListener('click',()=>{
        writeClipboard(m.content)
        showToast(convText('toast.copiedClipboard'))
      })
      const closeBtn=el(doc,'button','modal-btn is-primary',convText('modal.done'))
      closeBtn.type='button'
      closeBtn.title=convText('modal.doneTip')
      closeBtn.addEventListener('click',closeModal)
      acts.append(copyBtn,closeBtn)
      dialog.append(acts)
      queueMicrotask(()=>closeBtn.focus())
    }else if(m.type==='conflict'){
      const c=state.conflict
      dialog.classList.add('is-wide')
      dialog.append(
        mkTitle(convText('modal.conflictTitle')),
        el(
          doc,
          'p',
          'modal-desc',
          c?.unknown
            ?convText('modal.conflictUnknownDesc')
            :(c?.reason||convText('modal.conflictDefaultDesc')),
        ),
      )
      if(c){
        const compare=el(doc,'div','conflict-grid')
        const leftCol=el(doc,'div','conflict-col')
        leftCol.append(
          el(doc,'strong',undefined,convText('modal.conflictLocalHeading',{title:c.local?.title||convText('modal.conflictUntitled')})),
          el(doc,'pre','modal-pre',c.local?.text||convText('modal.conflictEmptyBody')),
        )
        const rightCol=el(doc,'div','conflict-col')
        rightCol.append(
          el(doc,'strong',undefined,c.remote?convText('modal.conflictRemoteHeading',{rev:c.remote.revision}):convText('modal.conflictNoRemote')),
          el(doc,'pre','modal-pre',c.remote?.text||convText('modal.conflictNone')),
        )
        compare.append(leftCol,rightCol)
        dialog.append(compare)

        const acts=el(doc,'div','modal-actions')
        const recheckBtn=el(doc,'button','modal-btn',convText('modal.conflictRecheck'))
        recheckBtn.type='button'
        recheckBtn.title=convText('modal.conflictRecheckTip')
        recheckBtn.addEventListener('click',()=>void controller.reviewConflict(c.id))

        const acceptDisabled=Boolean(c.unknown)||(!c.remote&&String(c.id).startsWith('unsaved-'))
        const acceptBtn=el(doc,'button','modal-btn',convText('modal.conflictAccept'))
        acceptBtn.type='button'
        acceptBtn.disabled=acceptDisabled
        acceptBtn.title=convText(acceptDisabled?'modal.conflictAcceptDisabledTip':'modal.conflictAcceptTip')
        acceptBtn.addEventListener('click',async()=>{
          await controller.acceptStoredVersion(c.id)
          closeModal()
        })

        const keepDisabled=Boolean(c.unknown)
        const keepBtn=el(doc,'button','modal-btn is-primary',convText('modal.conflictKeep'))
        keepBtn.type='button'
        keepBtn.disabled=keepDisabled
        keepBtn.title=convText(keepDisabled?'modal.conflictKeepDisabledTip':'modal.conflictKeepTip')
        keepBtn.addEventListener('click',async()=>{
          await controller.keepLocalAndSave(c.id)
          closeModal()
        })
        acts.append(recheckBtn,acceptBtn,keepBtn)
        dialog.append(acts)
        queueMicrotask(()=>(keepDisabled?recheckBtn:keepBtn).focus())
      }
    }

    backdrop.append(dialog)
    modalLayer.append(backdrop)
  }

  let lastRenderedError=''
  function renderChromeBits(state=controller.getState()){
    toastEl.hidden=!ui.toast
    toastEl.textContent=ui.toast

    const errText=String(state?.lastError||state?.error||'').trim()
    if(errText!==lastRenderedError){
      lastRenderedError=errText
      errorBanner.replaceChildren()
      errorBanner.hidden=!errText
      if(errText){
        const msg=el(doc,'span','conv-error-text',errText)
        const closeErrBtn=el(doc,'button','ghost-mini-btn',convText('error.ack'))
        closeErrBtn.type='button'
        closeErrBtn.title=convText('error.ackTip')
        closeErrBtn.addEventListener('click',()=>{
          if(typeof controller.clearError==='function')controller.clearError()
          else{
            lastRenderedError=''
            errorBanner.hidden=true
          }
        })
        errorBanner.append(icon(doc,'alert','conv-icon'),msg,closeErrBtn)
      }
    }
  }

  function syncStaticLocaleCopy(){
    root.setAttribute('aria-label',convText('wb.aria'))
    sidebarResizer.setAttribute('aria-label',convText('wb.sidebarResizeAria'))
    sidebarResizer.title=convText('wb.sidebarResizeTip')
    inspectorResizer.setAttribute('aria-label',convText('wb.inspectorResizeAria'))
    inspectorResizer.title=convText('wb.inspectorResizeTip')
    inspector.setAttribute('aria-label',convText('inspector.aria'))
    hiddenFileInput.setAttribute('aria-label',convText('wb.fileInputAria'))
    composerTextarea.placeholder=convText('composer.placeholder')
    composerTextarea.title=convText('composer.tip')
    composerTextarea.setAttribute('aria-label',convText('composer.aria'))
    if(stageCache.landingShell){
      stageCache.landingShell._img.alt=convText('landing.brandAlt')
      stageCache.landingShell._sloganZh.textContent=convText('landing.slogan')
      stageCache.landingShell._sloganEn.textContent=convText('landing.sloganEn')
    }
    if(stageCache.findInput){
      stageCache.findInput.placeholder=convText('find.placeholder')
      stageCache.findInput.title=convText('find.inputTip')
      stageCache.findInput.setAttribute('aria-label',convText('find.aria'))
      stageCache.findCloseBtn.title=convText('find.closeTip')
      stageCache.findCloseBtn.setAttribute('aria-label',convText('find.closeTip'))
      stageCache.scrollBottomBtn.title=convText('scroll.bottomTip')
      stageCache.scrollBottomBtn.setAttribute('aria-label',convText('scroll.bottomTip'))
    }
  }

  const unsubLocale=subscribeConversationLocale(()=>{
    if(destroyed)return
    syncStaticLocaleCopy()
    stageCache.laneKey=''
    stageCache.dockKey=''
    lastSidebarKey=''
    lastModalKey=undefined
    lastRenderedError=''
    render(controller.getState())
  })

  function render(state){
    if(destroyed)return
    if((ui.subview==='archive'||ui.subview==='pending')&&!activeSessionManager){
      ui.subview='conversation'
    }
    renderSessionManagerSlot(state)
    renderToolbar(state)
    if((ui.subview==='archive'||ui.subview==='pending')&&activeSessionManager?.renderSubview){
      syncRunTicker(false,0)
      const subNode=activeSessionManager.renderSubview({doc,subview:ui.subview,state,api:sessionControlApi})
      if(subNode)stageCenter.replaceChildren(subNode)
    }else if(ui.subview==='notifications'){
      syncRunTicker(false,0)
      renderNotificationsSubview(state)
    }else{
      renderConversationStage(state)
    }
    renderInspector(state)
    // Modals keep their own input state: rebuild only when a different modal opens
    // (or the conflict comparison changes), so autosave emits never wipe typed text.
    const modalKey=ui.modal?(ui.modal.type==='conflict'?`conflict:${JSON.stringify(state.conflict?.remote?.revision??null)}:${state.conflict?.unknown}`:ui.modal):null
    if(modalKey!==lastModalKey){
      lastModalKey=modalKey
      renderModal(state)
    }
    renderChromeBits(state)
    persistUiPreferences()
  }

  const unsubscribe=controller.subscribe(render)
  render(controller.getState())

  function destroy(){
    if(destroyed)return
    destroyed=true
    hideCustomTooltip()
    clearTimeout(toastTimer)
    clearTimeout(searchTimer)
    clearTimeout(locationTimer)
    syncRunTicker(false,0)
    composerResizeObserver?.disconnect()
    composerResizeObserver=null
    hostRailObserver?.disconnect()
    hostRailObserver=null
    hostHomeBtn?.removeEventListener?.('click',onHostHomeClick,true)
    unsubLocale()
    unsubMenu()
    unsubInspector()
    unsubComposer()
    unsubscribe()
    doc.removeEventListener('pointermove',onPointerMove)
    doc.removeEventListener('pointerup',onPointerUp)
    doc.removeEventListener('click',onDocClick)
    doc.removeEventListener('keydown',onDocKeyDown)
    doc.defaultView?.removeEventListener?.('beforeunload',onBeforeUnload)
    if(root.parentNode===container)root.remove()
  }

  if(signal){
    if(signal.aborted)destroy()
    else signal.addEventListener('abort',destroy,{once:true})
  }
  if(typeof onDispose==='function'){
    onDispose(destroy)
  }

  function setRuntimeCatalog({providers:nextProviders,modelCatalog:nextCatalog,externalModelCatalog:nextExternal}={}){
    if(Array.isArray(nextProviders))liveProviders=[...nextProviders]
    if(Array.isArray(nextCatalog))liveModelCatalog=[...nextCatalog]
    if(Array.isArray(nextExternal))liveExternalModels=[...nextExternal]
    if(!destroyed)render(controller.getState())
  }

  function toggleSidebar(){
    if(!activeSessionManager)return false
    ui.sidebarOpen=!ui.sidebarOpen
    render(controller.getState())
    return Boolean(ui.sidebarOpen)
  }

  return {
    root,
    menuRegistry,
    inspectorRegistry,
    composerRegistry,
    registerSessionManager,
    setRuntimeCatalog,
    toggleSidebar,
    api:pluginApi,
    copyText:pluginApi.copyText,
    openPreviewModal:pluginApi.openPreviewModal,
    openHomeNewTask,
    destroy,
  }
}
