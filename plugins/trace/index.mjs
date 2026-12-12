/**
 * shiqi.trace — execution trajectory & redacted diagnostics plugin. Read-only consumer of
 * conversation state snapshots; no conversation internals imported.
 */
import {HOST_CONTRIBUTION} from '../sdk/host-contribution.mjs'

export const TRACE_PACKAGE='shiqi.trace'

export const TRACE_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'state.idle':'空闲',
  'state.queued':'排队中',
  'state.running':'运行中',
  'state.waiting_approval':'等待确认',
  'state.succeeded':'已完成',
  'state.failed':'运行失败',
  'state.cancelling':'正在停止',
  'state.cancelled':'已停止',
  'state.recovering':'恢复中',
  'state.unknown_outcome':'结果待核实',
  'state.offline':'离线',
  'menu.exportLabel':'导出脱敏诊断记录',
  'menu.exportTip':'生成并预览当前任务已脱敏路径的 JSON 诊断包',
  'modal.previewTitle':'脱敏诊断记录 (JSON)',
  'tab.label':'追踪',
  'group.summary':'事件轨迹与耗时',
  'kv.eventCount':'事件条数',
  'kv.eventCountValue':'{count} 条',
  'kv.runState':'运行状态',
  'kv.totalDuration':'累计耗时',
  'filter.all':'全部',
  'filter.all.tip':'显示当前任务的全部轨迹记录',
  'filter.work':'计划/工具',
  'filter.work.tip':'仅筛选计划、工具执行与测试事件',
  'filter.diff':'文件变更',
  'filter.diff.tip':'仅筛选包含代码或文件差异的变更事件',
  'filter.gate':'审批/异常',
  'filter.gate.tip':'仅筛选权限确认、交接检查点与异常事件',
  'list.empty':'当前筛选条件下暂无轨迹记录。',
  'row.tip':'查看轨迹事件 #{seq} ({kind})：{title}',
  'action.exportBtn':'导出脱敏诊断记录',
  'action.exportBtnTip':'复制并在弹窗中预览已隐藏本地敏感路径的诊断 JSON',
})

let activeTraceLocale={...TRACE_LOCALE_ZH_CN}

export function traceText(key,params){
  const template=Object.hasOwn(activeTraceLocale,key)
    ?activeTraceLocale[key]
    :(TRACE_LOCALE_ZH_CN[key]??String(key))
  if(!params)return template
  return String(template).replace(/\{([A-Za-z0-9_]+)\}/g,(m,k)=>
    Object.hasOwn(params,k)&&params[k]!==undefined?String(params[k]):m
  )
}

export function setTraceLocale(overrides={}){
  if(!overrides||typeof overrides!=='object')return {...activeTraceLocale}
  const next={...activeTraceLocale}
  for(const [k,v] of Object.entries(overrides)){
    if(Object.hasOwn(TRACE_LOCALE_ZH_CN,k)&&typeof v==='string')next[k]=v
  }
  activeTraceLocale=next
  return {...activeTraceLocale}
}

export function resetTraceLocale(){
  activeTraceLocale={...TRACE_LOCALE_ZH_CN}
  return {...activeTraceLocale}
}

const STATE_KEYS=new Set([
  'idle','queued','running','waiting_approval','succeeded',
  'failed','cancelling','cancelled','recovering','unknown_outcome','offline',
])

function ensureStylesheet(doc,href){
  if(!href||!doc?.head)return ()=>{}
  const existing=[...doc.head.querySelectorAll('link[rel="stylesheet"]')].find(l=>l.getAttribute('href')===href)
  if(existing)return ()=>{}
  const link=doc.createElement('link')
  link.rel='stylesheet'
  link.href=href
  link.dataset.pluginPackage=TRACE_PACKAGE
  doc.head.append(link)
  return ()=>link.remove()
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function redactPaths(value){
  return String(value||'')
    .replace(/[A-Za-z]:\\[^\s"'`]+/g,'<WORKSPACE_PATH>')
    .replace(/\/Users\/[^\s"'`]+/g,'<USER_PATH>')
}

export function buildRedactedTraceBundle(state){
  const draft=state?.activeDraft
  const tl=state?.activeTimeline
  return JSON.stringify({
    schema:'s17.trace.diagnostic/1',
    exportedAt:new Date().toISOString(),
    taskId:draft?.id||'unknown',
    model:draft?.model||'Auto',
    reasoning:draft?.reasoning||'Balanced',
    cursor:tl?.cursor??0,
    state:tl?.state||'idle',
    events:(tl?.events||[]).map(ev=>({
      sequence:ev.sequence,
      id:ev.id,
      kind:ev.kind,
      status:ev.status||'succeeded',
      durationMs:ev.durationMs??null,
      title:redactPaths(ev.title||''),
      files:(ev.files||[]).map(f=>({
        path:redactPaths(f.path),
        additions:f.additions??0,
        deletions:f.deletions??0,
      })),
    })),
  },null,2)
}

export function traceHostContributions(packageId=TRACE_PACKAGE){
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
      row('trace.inspector','view','panel','session'),
      row('trace.export','action','command','session'),
    ],
  }
}

/**
 * Mounts standalone `shiqi.trace` (Trajectory & Diagnostics Plugin) into a Conversation Workbench.
 * When disabled/uninstalled, ordinary users are not exposed to Trace tabs or diagnostic overhead.
 */
export function mountTracePlugin(workbench,{stylesheetHref}={}){
  if(!workbench?.inspectorRegistry||!workbench?.menuRegistry){
    throw Error('mountTracePlugin requires a conversation workbench with extension registries')
  }

  let activeFilter='all' // 'all' | 'work' | 'diff' | 'gate'
  const disposers=[]
  const doc0=workbench.root?.ownerDocument
  if(doc0)disposers.push(ensureStylesheet(doc0,stylesheetHref))

  // 1. Contribute `导出脱敏诊断记录` into Session Context Menu
  disposers.push(workbench.menuRegistry.register({
    id:'trace.export-diagnostic',
    order:460,
    resolve({state}){
      return [
        {
          id:'export-trace',
          label:traceText('menu.exportLabel'),
          tip:traceText('menu.exportTip'),
          run:()=>{
            const json=buildRedactedTraceBundle(state)
            workbench.copyText(json)
            workbench.openPreviewModal(traceText('modal.previewTitle'),json)
          },
        },
      ]
    },
  }))

  // 2. Contribute `追踪` Tab into Right Task Inspector
  const panelSpec={
    id:'trace',
    get label(){return traceText('tab.label')},
    order:300,
    render({doc,state,api}){
      const frag=doc.createDocumentFragment()
      const tl=state.activeTimeline
      const events=tl?.events||[]
      const totalDurationMs=events.reduce((acc,ev)=>acc+(Number(ev.durationMs)||0),0)
      const st=tl?.state||'idle'

      // Summary header
      const summaryGroup=el(doc,'div','inspector-group')
      summaryGroup.append(el(doc,'h4','inspector-group-title',traceText('group.summary')))
      const kv=el(doc,'dl','inspector-kv')
      const rows=[
        [traceText('kv.eventCount'),traceText('kv.eventCountValue',{count:events.length})],
        [traceText('kv.runState'),STATE_KEYS.has(st)?traceText(`state.${st}`):st],
        [traceText('kv.totalDuration'),totalDurationMs>0?`${(totalDurationMs/1000).toFixed(2)}s`:'—'],
      ]
      for(const [k,v] of rows){
        const r=el(doc,'div','inspector-kv-row')
        r.append(el(doc,'dt',undefined,k),el(doc,'dd',undefined,v))
        kv.append(r)
      }
      summaryGroup.append(kv)
      frag.append(summaryGroup)

      // Filter pills
      const filterRow=el(doc,'div','trace-filter-bar')
      const filters=[
        {id:'all',label:traceText('filter.all'),tip:traceText('filter.all.tip')},
        {id:'work',label:traceText('filter.work'),tip:traceText('filter.work.tip')},
        {id:'diff',label:traceText('filter.diff'),tip:traceText('filter.diff.tip')},
        {id:'gate',label:traceText('filter.gate'),tip:traceText('filter.gate.tip')},
      ]
      for(const f of filters){
        const b=el(doc,'button',`trace-filter-btn${activeFilter===f.id?' is-active':''}`,f.label)
        b.type='button'
        b.title=f.tip
        b.addEventListener('click',()=>{
          activeFilter=f.id
          api.rerender()
        })
        filterRow.append(b)
      }
      frag.append(filterRow)

      // Filtered Trajectory Table
      const filtered=events.filter(ev=>{
        if(activeFilter==='work')return ['plan','tool','test'].includes(ev.kind)
        if(activeFilter==='diff')return ev.kind==='diff'
        if(activeFilter==='gate')return ['approval','error','handoff','checkpoint'].includes(ev.kind)||ev.status==='unknown_outcome'
        return true
      })

      if(filtered.length===0){
        frag.append(el(doc,'p','inspector-muted',traceText('list.empty')))
      }else{
        const list=el(doc,'div','inspector-trace-list')
        for(const ev of filtered.slice(-100)){
          const btn=el(doc,'button','inspector-trace-row')
          btn.type='button'
          const displayTitle=ev.title||ev.text?.slice(0,36)||ev.kind
          btn.title=traceText('row.tip',{seq:ev.sequence,kind:ev.kind.toUpperCase(),title:displayTitle})
          btn.append(
            el(doc,'span','trace-seq',`#${ev.sequence}`),
            el(doc,'span','trace-kind',ev.kind.toUpperCase()),
            el(doc,'span','trace-title',displayTitle),
          )
          if(ev.durationMs){
            btn.append(el(doc,'span','trace-dur',`${(ev.durationMs/1000).toFixed(1)}s`))
          }
          btn.addEventListener('click',()=>api.openEventDetail(ev.id))
          list.append(btn)
        }
        frag.append(list)
      }

      // Export Redacted Diagnostic Bundle button
      const exportBtn=el(doc,'button','inspector-action-btn',traceText('action.exportBtn'))
      exportBtn.type='button'
      exportBtn.title=traceText('action.exportBtnTip')
      exportBtn.addEventListener('click',()=>{
        const json=buildRedactedTraceBundle(state)
        workbench.copyText(json)
        workbench.openPreviewModal(traceText('modal.previewTitle'),json)
      })
      frag.append(exportBtn)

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
  packageId:TRACE_PACKAGE,
  hostContributions:traceHostContributions,
  mountTracePlugin,
}
