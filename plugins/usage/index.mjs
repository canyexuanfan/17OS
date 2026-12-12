/**
 * shiqi.usage — token meter & session statistics plugin (modelled on DSH token-meter,
 * session-stats and client-ui-stats). Read-only: it consumes immutable state snapshots from the
 * conversation workbench and never writes drafts or timelines. No conversation internals imported.
 */
import {HOST_CONTRIBUTION} from '../sdk/host-contribution.mjs'

export const USAGE_PACKAGE='shiqi.usage'
const encoder=new TextEncoder()
const utf8Bytes=value=>encoder.encode(String(value)).byteLength

export const USAGE_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'stats.systemTrigger':'系统事件',
  'meter.pillLabel':'上下文 ≈{pct}%',
  'meter.pillTip':'上下文占用估算：约 {used} / {budget} tokens · 实际用量以模型返回为准 · 点击查看用量',
  'tab.label':'用量',
  'group.pressure':'上下文占用',
  'pressure.approxPct':'≈{pct}%',
  'pressure.tokensRatio':'{used} / {budget} tokens',
  'pressure.barAria':'上下文窗口占用比例',
  'pressure.barTip':'当前估算占用约 {pct}%（{used} / {budget} tokens）',
  'kv.historyEvents':'会话事件',
  'kv.draftAttachments':'草稿与附件',
  'kv.outputReserve':'输出预留',
  'group.sessionTotals':'本会话',
  'kv.turns':'轮次',
  'kv.events':'事件',
  'kv.recordedDuration':'已记录耗时',
  'kv.modelReported':'模型计量',
  'kv.modelUnconnected':'未连接模型计量',
  'kv.reportedTokens':'{count} tokens',
  'group.perTurn':'按轮次',
  'turn.rowTip':'第 {index} 轮：{trigger}（耗时 {dur}）',
  'footer.estimateNote':'带「≈」的数字为本地按字节估算；连接模型后优先显示模型返回的实际用量。',
})

let activeUsageLocale={...USAGE_LOCALE_ZH_CN}

export function usageText(key,params){
  const template=Object.hasOwn(activeUsageLocale,key)
    ?activeUsageLocale[key]
    :(USAGE_LOCALE_ZH_CN[key]??String(key))
  if(!params)return template
  return String(template).replace(/\{([A-Za-z0-9_]+)\}/g,(m,k)=>
    Object.hasOwn(params,k)&&params[k]!==undefined?String(params[k]):m
  )
}

export function setUsageLocale(overrides={}){
  if(!overrides||typeof overrides!=='object')return {...activeUsageLocale}
  const next={...activeUsageLocale}
  for(const [k,v] of Object.entries(overrides)){
    if(Object.hasOwn(USAGE_LOCALE_ZH_CN,k)&&typeof v==='string')next[k]=v
  }
  activeUsageLocale=next
  return {...activeUsageLocale}
}

export function resetUsageLocale(){
  activeUsageLocale={...USAGE_LOCALE_ZH_CN}
  return {...activeUsageLocale}
}

function ensureStylesheet(doc,href){
  if(!href||!doc?.head)return ()=>{}
  const existing=[...doc.head.querySelectorAll('link[rel="stylesheet"]')].find(l=>l.getAttribute('href')===href)
  if(existing)return ()=>{}
  const link=doc.createElement('link')
  link.rel='stylesheet'
  link.href=href
  link.dataset.pluginPackage=USAGE_PACKAGE
  doc.head.append(link)
  return ()=>link.remove()
}

/** Default planning window; the real window comes from the connected model route. */
export const DEFAULT_CONTEXT_BUDGET=64_000
export const OUTPUT_RESERVE_RATIO=0.20

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

const estimateTokens=bytes=>Math.ceil(bytes/3.2)

function eventBytes(ev){
  return utf8Bytes(ev.text||'')+utf8Bytes(ev.title||'')+utf8Bytes(ev.detail||'')
}

/**
 * Local, deterministic context-pressure estimate (UTF-8 bytes / 3.2), modelled on DSH
 * `token-meter`. Provider-reported usage (`ev.usage`) is preferred wherever it exists.
 */
export function estimateContextUsage(state,budgetTokens=DEFAULT_CONTEXT_BUDGET){
  const draft=state?.activeDraft
  const events=state?.activeTimeline?.events||[]
  let historyBytes=0
  for(const ev of events)historyBytes+=eventBytes(ev)
  let attachmentBytes=0
  for(const att of draft?.attachments||[]){
    attachmentBytes+=utf8Bytes(att.content||att.path||att.name||'')
  }
  const draftBytes=utf8Bytes(draft?.text||'')
  const historyTokens=estimateTokens(historyBytes)
  const attachmentTokens=estimateTokens(attachmentBytes+draftBytes)
  const usedTokens=historyTokens+attachmentTokens
  const reserveTokens=Math.round(budgetTokens*OUTPUT_RESERVE_RATIO)
  const pct=usedTokens===0?0:Math.min(100,Math.max(1,Math.round((usedTokens/budgetTokens)*100)))
  return {budgetTokens,reserveTokens,historyTokens,attachmentTokens,usedTokens,pct,estimated:true}
}

/** Per-turn statistics derived from the full session event log (DSH `session-stats` style). */
export function sessionStats(state){
  const events=state?.activeTimeline?.events||[]
  const turns=[]
  let current=null
  for(const ev of events){
    if(ev.kind==='user'||!current){
      current={index:turns.length+1,trigger:ev.kind==='user'?(ev.text||'').trim():usageText('stats.systemTrigger'),events:0,tokens:0,durationMs:0,reported:null}
      turns.push(current)
    }
    current.events+=1
    current.tokens+=estimateTokens(eventBytes(ev))
    current.durationMs+=Number(ev.durationMs)||0
    if(ev.usage&&Number.isFinite(ev.usage.totalTokens)){
      current.reported=(current.reported||0)+ev.usage.totalTokens
    }
  }
  const totals=turns.reduce((acc,t)=>({
    events:acc.events+t.events,
    tokens:acc.tokens+t.tokens,
    durationMs:acc.durationMs+t.durationMs,
    reported:t.reported===null?acc.reported:(acc.reported||0)+t.reported,
  }),{events:0,tokens:0,durationMs:0,reported:null})
  return {turns,totals}
}

function formatK(tokens){
  return tokens>=1000?`${(tokens/1000).toFixed(1)}k`:String(tokens)
}

function formatDuration(ms){
  if(!ms)return '—'
  return ms>=1000?`${(ms/1000).toFixed(1)}s`:`${ms}ms`
}

export function usageHostContributions(packageId=USAGE_PACKAGE){
  const row=(id,family,point,scope)=>({
    contract:HOST_CONTRIBUTION,
    id,
    family,
    point,
    scope,
    required:false,
    permissions:[],
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions:[
      row('usage.inspector','view','panel','session'),
      row('usage.meter','provider','usage','session'),
    ],
  }
}

/**
 * Mounts standalone `shiqi.usage` (token meter + session statistics) into a Conversation Workbench.
 * Disposing withdraws the composer pressure pill and the `用量` inspector tab.
 */
export function mountUsagePlugin(workbench,{stylesheetHref}={}){
  if(!workbench?.inspectorRegistry||!workbench?.composerRegistry){
    throw Error('mountUsagePlugin requires a conversation workbench with extension registries')
  }
  const disposers=[]
  const doc0=workbench.root?.ownerDocument
  if(doc0)disposers.push(ensureStylesheet(doc0,stylesheetHref))

  // 1. Context-pressure pill under the composer (hidden when there is nothing to measure)
  disposers.push(workbench.composerRegistry.register({
    id:'usage.pressure-meter',
    slot:'meta-right',
    order:100,
    render({doc,state,api}){
      const usage=estimateContextUsage(state)
      if(usage.usedTokens===0)return null
      const btn=el(doc,'button','context-meter-pill')
      btn.type='button'
      btn.title=usageText('meter.pillTip',{used:formatK(usage.usedTokens),budget:formatK(usage.budgetTokens)})
      btn.append(
        el(doc,'span',`context-meter-dot${usage.pct>=75?' is-warn':''}`),
        el(doc,'span',undefined,usageText('meter.pillLabel',{pct:usage.pct})),
      )
      btn.addEventListener('click',()=>api.openInspectorTab('usage'))
      return btn
    },
  }))

  // 2. `用量` inspector tab
  const panelSpec={
    id:'usage',
    get label(){return usageText('tab.label')},
    order:250,
    render({doc,state}){
      const frag=doc.createDocumentFragment()
      const usage=estimateContextUsage(state)
      const stats=sessionStats(state)

      // Context pressure with a proportional bar
      const pressure=el(doc,'div','inspector-group')
      pressure.append(el(doc,'h4','inspector-group-title',usageText('group.pressure')))
      const card=el(doc,'div','usage-pressure-card')
      const head=el(doc,'div','usage-pressure-head')
      head.append(
        el(doc,'strong',undefined,usageText('pressure.approxPct',{pct:usage.pct})),
        el(doc,'span',undefined,usageText('pressure.tokensRatio',{used:formatK(usage.usedTokens),budget:formatK(usage.budgetTokens)})),
      )
      const bar=el(doc,'div','usage-bar')
      bar.setAttribute('role','meter')
      bar.setAttribute('aria-label',usageText('pressure.barAria'))
      bar.setAttribute('aria-valuemin','0')
      bar.setAttribute('aria-valuemax','100')
      bar.setAttribute('aria-valuenow',String(usage.pct))
      bar.title=usageText('pressure.barTip',{pct:usage.pct,used:formatK(usage.usedTokens),budget:formatK(usage.budgetTokens)})
      const fill=el(doc,'span',`usage-bar-fill${usage.pct>=75?' is-warn':''}`)
      fill.dataset.pct=String(Math.min(100,Math.round(usage.pct/5)*5))
      bar.append(fill)
      card.append(head,bar)
      const kv=el(doc,'dl','inspector-kv is-flat')
      for(const [k,v] of [
        [usageText('kv.historyEvents'),`≈${formatK(usage.historyTokens)}`],
        [usageText('kv.draftAttachments'),`≈${formatK(usage.attachmentTokens)}`],
        [usageText('kv.outputReserve'),`${Math.round(OUTPUT_RESERVE_RATIO*100)}%`],
      ]){
        const r=el(doc,'div','inspector-kv-row')
        r.append(el(doc,'dt',undefined,k),el(doc,'dd',undefined,v))
        kv.append(r)
      }
      card.append(kv)
      pressure.append(card)
      frag.append(pressure)

      // Session totals
      const totals=el(doc,'div','inspector-group')
      totals.append(el(doc,'h4','inspector-group-title',usageText('group.sessionTotals')))
      const tkv=el(doc,'dl','inspector-kv')
      for(const [k,v] of [
        [usageText('kv.turns'),String(stats.turns.length)],
        [usageText('kv.events'),String(stats.totals.events)],
        [usageText('kv.recordedDuration'),formatDuration(stats.totals.durationMs)],
        [usageText('kv.modelReported'),stats.totals.reported===null?usageText('kv.modelUnconnected'):usageText('kv.reportedTokens',{count:formatK(stats.totals.reported)})],
      ]){
        const r=el(doc,'div','inspector-kv-row')
        r.append(el(doc,'dt',undefined,k),el(doc,'dd',undefined,v))
        tkv.append(r)
      }
      totals.append(tkv)
      frag.append(totals)

      // Per-turn breakdown (DSH ui-stats style)
      if(stats.turns.length>0){
        const perTurn=el(doc,'div','inspector-group')
        perTurn.append(el(doc,'h4','inspector-group-title',usageText('group.perTurn')))
        const list=el(doc,'div','usage-turn-list')
        for(const t of stats.turns.slice(-50).reverse()){
          const row=el(doc,'div','usage-turn-row')
          const dur=formatDuration(t.durationMs)
          row.title=usageText('turn.rowTip',{index:t.index,trigger:t.trigger||'—',dur})
          const left=el(doc,'div','usage-turn-left')
          left.append(
            el(doc,'span','usage-turn-index',`#${t.index}`),
            el(doc,'span','usage-turn-trigger',t.trigger||'—'),
          )
          left.lastChild.title=t.trigger||'—'
          const right=el(doc,'div','usage-turn-right')
          right.append(
            el(doc,'span',undefined,t.reported!==null?`${formatK(t.reported)}`:`≈${formatK(t.tokens)}`),
            el(doc,'span','usage-turn-dur',dur),
          )
          row.append(left,right)
          list.append(row)
        }
        perTurn.append(list)
        frag.append(perTurn)
      }

      frag.append(el(doc,'p','inspector-muted',usageText('footer.estimateNote')))
      return frag
    },
  }
  disposers.push(workbench.inspectorRegistry.register(panelSpec))

  return function dispose(){
    while(disposers.length){
      const d=disposers.pop()
      try{d()}catch{}
    }
  }
}

export default {
  packageId:USAGE_PACKAGE,
  hostContributions:usageHostContributions,
  mountUsagePlugin,
}
