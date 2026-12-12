/**
 * shiqi.context — task context content plugin.
 *
 * Owns: what is placed into a task's context (context notes, workspace references, per-task
 * context / compaction / memory strategy). It does NOT measure usage (see `shiqi.usage`) and
 * does NOT import conversation internals: it only talks to the conversation workbench through
 * its public extension registries and the narrow `api` passed into each callback.
 */
import {HOST_CONTRIBUTION} from '../sdk/host-contribution.mjs'

export const CONTEXT_PACKAGE='shiqi.context'
const NS=CONTEXT_PACKAGE

export const CONTEXT_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'mode.auto.label':'自动',
  'mode.auto.hint':'按任务复杂度与窗口预算动态装配',
  'mode.saver.label':'精简',
  'mode.saver.hint':'优先提炼摘要，降低长对话 Token 消耗',
  'mode.complete.label':'完整',
  'mode.complete.hint':'保留详尽工具输出与文件片段',
  'mode.private.label':'隐私',
  'mode.private.hint':'不读取全局记忆，结束后也不写入长期记忆',
  'compaction.nearBudget':'接近上限自动压缩',
  'compaction.nearBudget.hint':'在接近模型上下文预算时自动折叠旧轮次摘要',
  'compaction.manualConfirm':'压缩前先让我确认',
  'compaction.manualConfirm.hint':'达到预算前弹出提示，经人工确认后再执行压缩',
  'memory.readonly':'只读记忆',
  'memory.readonly.hint':'仅读取已有长期记忆，不将当前会话写回长期记忆',
  'memory.contribute':'读取并沉淀记忆',
  'memory.contribute.hint':'读取长期记忆并在任务完成后提炼稳定经验沉淀',
  'memory.ephemeral':'临时（不读不写）',
  'memory.ephemeral.hint':'完全隔离长期记忆，不读取也不沉淀任何内容',
  'note.workspaceTemplate':'工作区：{name}\n路径：{path}',
  'modal.title':'添加上下文说明',
  'modal.description':'补充本次任务的背景、约束或验收要求，也可以直接关联当前工作区。',
  'modal.placeholder':'输入与本次任务相关的规则、代码说明或注意事项…',
  'modal.linkWorkspace':'关联当前工作区',
  'modal.linkWorkspaceTip':'将当前活动工作区名称与路径作为上下文说明加入草稿',
  'modal.noWorkspaceErr':'尚未打开工作区，请先在输入框下方选择工作区。',
  'modal.addBtn':'添加',
  'modal.addBtnTip':'将上方输入的上下文说明添加为当前任务附件',
  'modal.emptyErr':'先输入上下文说明。',
  'menu.noteTitle':'上下文说明…',
  'menu.noteSubtitle':'补充约束、规则片段或验收条件',
  'menu.noteTip':'打开上下文说明输入框，补充本次任务的背景或规则约束',
  'menu.wsTitle':'关联工作区：{name}',
  'menu.wsTip':'一键关联工作区「{name}」({path})',
  'toast.wsLinked':'已关联工作区：{name}',
  'tab.label':'上下文',
  'group.workspace':'当前工作区',
  'group.workspaceEmpty':'选择项目后显示工作区范围。',
  'group.attachments':'附件与来源 ({count}/{max})',
  'group.attachmentsEmpty':'尚未添加附件。',
  'kind.context':'说明',
  'kind.image':'图片',
  'kind.file':'文件',
  'item.label':'{kind} · {name}',
  'item.tip':'查看{kind}附件完整内容：{name}',
  'action.addNote':'+ 添加上下文说明',
  'action.addNoteTip':'为当前任务添加一段自定义上下文说明或工作区关联',
  'group.policy':'本任务策略',
  'policy.contextMode':'上下文模式',
  'policy.compactionMode':'压缩策略',
  'policy.memoryPolicy':'记忆策略',
  'policy.selectTip':'选择本任务的{label}（当前：{current}）',
  'group.memory':'记忆与指令',
  'group.memoryHint':'任务上下文与全局记忆、指令分别管理；安装记忆插件后可在此打开管理页。',
})

let activeContextLocale={...CONTEXT_LOCALE_ZH_CN}

export function contextText(key,params){
  const template=Object.hasOwn(activeContextLocale,key)
    ?activeContextLocale[key]
    :(CONTEXT_LOCALE_ZH_CN[key]??String(key))
  if(!params)return template
  return String(template).replace(/\{([A-Za-z0-9_]+)\}/g,(m,k)=>
    Object.hasOwn(params,k)&&params[k]!==undefined?String(params[k]):m
  )
}

export function setContextLocale(overrides={}){
  if(!overrides||typeof overrides!=='object')return {...activeContextLocale}
  const next={...activeContextLocale}
  for(const [k,v] of Object.entries(overrides)){
    if(Object.hasOwn(CONTEXT_LOCALE_ZH_CN,k)&&typeof v==='string')next[k]=v
  }
  activeContextLocale=next
  return {...activeContextLocale}
}

export function resetContextLocale(){
  activeContextLocale={...CONTEXT_LOCALE_ZH_CN}
  return {...activeContextLocale}
}

export const CONTEXT_MODES=Object.freeze([
  Object.freeze({id:'auto',get label(){return contextText('mode.auto.label')},get hint(){return contextText('mode.auto.hint')}}),
  Object.freeze({id:'saver',get label(){return contextText('mode.saver.label')},get hint(){return contextText('mode.saver.hint')}}),
  Object.freeze({id:'complete',get label(){return contextText('mode.complete.label')},get hint(){return contextText('mode.complete.hint')}}),
  Object.freeze({id:'private',get label(){return contextText('mode.private.label')},get hint(){return contextText('mode.private.hint')}}),
])

export const COMPACTION_MODES=Object.freeze([
  Object.freeze({id:'near-budget',get label(){return contextText('compaction.nearBudget')},get hint(){return contextText('compaction.nearBudget.hint')}}),
  Object.freeze({id:'manual-confirm',get label(){return contextText('compaction.manualConfirm')},get hint(){return contextText('compaction.manualConfirm.hint')}}),
])

export const MEMORY_POLICIES=Object.freeze([
  Object.freeze({id:'readonly',get label(){return contextText('memory.readonly')},get hint(){return contextText('memory.readonly.hint')}}),
  Object.freeze({id:'contribute',get label(){return contextText('memory.contribute')},get hint(){return contextText('memory.contribute.hint')}}),
  Object.freeze({id:'ephemeral',get label(){return contextText('memory.ephemeral')},get hint(){return contextText('memory.ephemeral.hint')}}),
])

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function ensureStylesheet(doc,href){
  if(!href||!doc?.head)return ()=>{}
  const existing=[...doc.head.querySelectorAll('link[rel="stylesheet"]')].find(l=>l.getAttribute('href')===href)
  if(existing)return ()=>{}
  const link=doc.createElement('link')
  link.rel='stylesheet'
  link.href=href
  link.dataset.pluginPackage=NS
  doc.head.append(link)
  return ()=>link.remove()
}

export function contextHostContributions(packageId=CONTEXT_PACKAGE){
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
      row('context.inspector','view','panel','session'),
      row('context.composer','action','command','session'),
    ],
  }
}

const workspaceNote=ws=>contextText('note.workspaceTemplate',{name:ws.name,path:ws.path})

function openAddContext(api){
  api.openFormModal({
    title:contextText('modal.title'),
    description:contextText('modal.description'),
    placeholder:contextText('modal.placeholder'),
    maxLength:16000,
    rows:6,
    actions:[
      {
        label:contextText('modal.linkWorkspace'),
        title:contextText('modal.linkWorkspaceTip'),
        run:(_value,state)=>{
          if(!state.workspace)return contextText('modal.noWorkspaceErr')
          return api.addAttachment({kind:'context',content:workspaceNote(state.workspace)})
        },
      },
      {
        label:contextText('modal.addBtn'),
        title:contextText('modal.addBtnTip'),
        primary:true,
        run:value=>{
          if(!String(value||'').trim())return contextText('modal.emptyErr')
          return api.addAttachment({kind:'context',content:value})
        },
      },
    ],
  })
}

/**
 * Mounts `shiqi.context` into a conversation workbench. Returns a disposer that withdraws
 * every contribution (inspector tab, `+` menu entries, stylesheet).
 */
export function mountContextPlugin(workbench,{stylesheetHref}={}){
  if(!workbench?.inspectorRegistry||!workbench?.composerRegistry){
    throw Error('mountContextPlugin requires a conversation workbench with extension registries')
  }
  const disposers=[]
  const doc=workbench.root?.ownerDocument
  if(doc)disposers.push(ensureStylesheet(doc,stylesheetHref))

  // 1. `+` attachment menu entries
  disposers.push(workbench.composerRegistry.register({
    id:'context.attach-note',
    slot:'attachment-menu',
    order:200,
    resolve({state,api}){
      const items=[
        {
          title:contextText('menu.noteTitle'),
          subtitle:contextText('menu.noteSubtitle'),
          tip:contextText('menu.noteTip'),
          run:()=>openAddContext(api),
        },
      ]
      if(state.workspace){
        items.push({
          title:contextText('menu.wsTitle',{name:state.workspace.name}),
          subtitle:state.workspace.path,
          tip:contextText('menu.wsTip',{name:state.workspace.name,path:state.workspace.path}),
          run:()=>{
            const err=api.addAttachment({kind:'context',content:workspaceNote(state.workspace)})
            api.showToast(err||contextText('toast.wsLinked',{name:state.workspace.name}))
          },
        })
      }
      return items
    },
  }))

  // 2. `上下文` inspector tab
  const panelSpec={
    id:'context',
    get label(){return contextText('tab.label')},
    order:200,
    render({doc:d,state,api}){
      const frag=d.createDocumentFragment()
      const draft=state.activeDraft
      const proj=draft?.projectId
        ?state.projects.find(p=>p.id===draft.projectId)
        :state.workspace
      const max=api.limits.maxAttachments

      const wsGroup=el(d,'div','inspector-group')
      wsGroup.append(el(d,'h4','inspector-group-title',contextText('group.workspace')))
      wsGroup.append(el(d,'p','inspector-mono',proj?`${proj.name}\n${proj.path}`:contextText('group.workspaceEmpty')))
      frag.append(wsGroup)

      const attGroup=el(d,'div','inspector-group')
      attGroup.append(el(d,'h4','inspector-group-title',contextText('group.attachments',{count:draft?.attachments?.length||0,max})))
      if(!(draft?.attachments?.length)){
        attGroup.append(el(d,'p','inspector-muted',contextText('group.attachmentsEmpty')))
      }else{
        for(const att of draft.attachments){
          const kindLabel=att.kind==='context'?contextText('kind.context'):att.kind==='image'?contextText('kind.image'):contextText('kind.file')
          const item=el(d,'button','inspector-list-item',contextText('item.label',{kind:kindLabel,name:att.name}))
          item.type='button'
          item.title=contextText('item.tip',{kind:kindLabel,name:att.name})
          item.addEventListener('click',()=>api.openAttachmentDetail(att))
          attGroup.append(item)
        }
      }
      const addBtn=el(d,'button','inspector-action-btn',contextText('action.addNote'))
      addBtn.type='button'
      addBtn.title=contextText('action.addNoteTip')
      addBtn.addEventListener('click',()=>openAddContext(api))
      attGroup.append(addBtn)
      frag.append(attGroup)

      if(draft){
        const policyGroup=el(d,'div','inspector-group')
        policyGroup.append(el(d,'h4','inspector-group-title',contextText('group.policy')))
        const makeSelectRow=(label,options,key,fallback)=>{
          const wrap=el(d,'label','ctx-select-row')
          wrap.append(el(d,'span','ctx-select-label',label))
          const sel=el(d,'select','ctx-select')
          const current=api.getTaskSetting(NS,key)||fallback
          const activeOpt=options.find(opt=>opt.id===current)||options[0]
          sel.title=contextText('policy.selectTip',{label,current:activeOpt?.label||current})
          for(const opt of options){
            const o=el(d,'option',undefined,opt.label)
            o.value=opt.id
            o.selected=opt.id===current
            if(opt.hint)o.title=opt.hint
            sel.append(o)
          }
          sel.addEventListener('change',()=>api.setTaskSetting(NS,key,sel.value))
          wrap.append(sel)
          return wrap
        }
        policyGroup.append(
          makeSelectRow(contextText('policy.contextMode'),CONTEXT_MODES,'contextMode','auto'),
          makeSelectRow(contextText('policy.compactionMode'),COMPACTION_MODES,'compactionMode','near-budget'),
          makeSelectRow(contextText('policy.memoryPolicy'),MEMORY_POLICIES,'memoryPolicy','readonly'),
        )
        frag.append(policyGroup)
      }

      const memGroup=el(d,'div','inspector-group')
      memGroup.append(el(d,'h4','inspector-group-title',contextText('group.memory')))
      memGroup.append(el(d,'p','inspector-muted',contextText('group.memoryHint')))
      frag.append(memGroup)

      return frag
    },
  }
  disposers.push(workbench.inspectorRegistry.register(panelSpec))

  return function dispose(){
    while(disposers.length){
      const fn=disposers.pop()
      try{fn()}catch{}
    }
  }
}

export default {
  packageId:CONTEXT_PACKAGE,
  hostContributions:contextHostContributions,
  mountContextPlugin,
}
