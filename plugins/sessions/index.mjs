/**
 * shiqi.sessions — Standalone Conversation & Project Session Management Plugin.
 *
 * Owns: multi-session directory (pinned, project groups, recent, search, cursor pagination),
 * session context menu (`···` / right-click: rename, pin, fork, move project, read/unread,
 * copy ID, export Markdown, archive/restore, delete), archive & pending-attention subviews,
 * and project workspace binding. Zero internal imports from `../conversation/`.
 */
import {HOST_CONTRIBUTION} from '../sdk/host-contribution.mjs'
import {PAGE_CONTRACT_VERSION} from '../sdk/plugin-page-contracts.mjs'

export const SESSIONS_PACKAGE='shiqi.sessions'

export const SESSIONS_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'pkg.panelTitle':'对话管理',
  'pkg.panelBody':'负责多会话目录（置顶、项目分组、最近、搜索、分页）、会话分支、归档恢复与项目工作区归组管理。',
  'pkg.archiveTitle':'已归档对话',
  'pkg.search.newDraft':'新建任务草稿',
  'pkg.search.catalog':'置顶与最近会话目录',
  'pkg.search.projects':'项目工作区分组对话',
  'pkg.search.archive':'已归档对话恢复与清理',
  'pkg.search.fork':'从当前会话创建分支',

  'time.justNow':'刚刚',
  'time.minutes':'{count}分钟',
  'time.hours':'{count}小时',
  'time.days':'{count}天',
  'row.state.running':'运行中',
  'row.state.waitingApproval':'待确认',
  'row.state.unknown':'待核实',
  'row.state.failed':'失败',

  'sidebar.aria':'项目与任务目录',
  'sidebar.newTask':'新建任务',
  'sidebar.newTaskTip':'新建空白任务草稿 (Ctrl+N)',
  'sidebar.searchPlaceholder':'搜索任务…',
  'sidebar.searchAria':'搜索任务',
  'sidebar.searchTip':'按任务标题、Agent 或模型名称检索会话',
  'sidebar.searchClearTip':'清空搜索关键字',
  'sidebar.attention':'需要处理',
  'sidebar.attentionTip':'查看 {count} 项等待权限确认、异常或待核实的任务',
  'sidebar.searchSection':'搜索结果',
  'sidebar.searchEmpty':'没有匹配的任务',
  'sidebar.pinnedSection':'置顶',
  'sidebar.pinnedEmpty':'常用任务可在 ··· 菜单中置顶',
  'sidebar.activeOutside':'当前打开的任务',
  'sidebar.retainedOutside':'待保存的任务',
  'sidebar.projectsSection':'项目',
  'sidebar.addProjectTip':'添加项目工作区',
  'sidebar.projectsEmpty':'可添加本地目录按项目归组对话',
  'sidebar.projectActiveBadge':'当前',
  'sidebar.projectToggleTip':'展开或收起项目「{name}」({path})',
  'sidebar.newInProjectTip':'在「{name}」新建任务',
  'sidebar.projectMoreTip':'打开项目「{name}」操作菜单',
  'sidebar.projMenu.alreadyActive':'已是当前活动工作区',
  'sidebar.projMenu.setActive':'设为当前活动工作区',
  'sidebar.projMenu.newTask':'在此项目新建任务',
  'sidebar.projMenu.rename':'重命名项目…',
  'sidebar.projMenu.copyPath':'复制工作区路径',
  'sidebar.projectTasksEmpty':'暂无任务',
  'sidebar.recentSection':'最近任务',
  'sidebar.recentEmpty':'所有最近任务均已归入项目或置顶',
  'sidebar.archivedEntry':'已归档任务',
  'sidebar.archivedEntryTip':'打开或关闭已归档任务列表',
  'row.inlineRenameTip':'输入新任务标题，按 Enter 保存，按 Esc 取消',
  'row.titleTip':'{title}（点击切换会话，双击重命名）',
  'row.moreTip':'会话操作菜单',
  'row.moreAria':'{title} 更多操作',

  'pager.aria':'任务目录分页',
  'pager.loading':'正在读取…',
  'pager.status':'当前页 · {count} 项',
  'pager.first':'首页',
  'pager.firstTip':'返回任务目录第一页',
  'pager.firstDisabledTip':'当前已在第一页',
  'pager.prev':'上一页',
  'pager.prevTip':'查看上一页任务记录',
  'pager.prevDisabledTip':'没有更早的分页记录',
  'pager.next':'下一页',
  'pager.nextTip':'加载下一页任务记录',
  'pager.nextDisabledTip':'已到达最后一页',
  'pager.refresh':'刷新',
  'pager.refreshTip':'重新读取当前页目录数据',
  'pager.retry':'重试',
  'pager.retryTip':'重新尝试读取此目录分页',
  'pager.loadingDisabledTip':'正在读取目录分页，请稍候',

  'menu.rename':'重命名',
  'menu.renameTip':'重命名此任务 (F2)',
  'menu.unpin':'取消置顶',
  'menu.pin':'置顶任务',
  'menu.fork':'创建分支对话',
  'menu.moveProject':'移至项目…',
  'menu.markRead':'标记为已读',
  'menu.markUnread':'标记为未读',
  'menu.copyId':'复制会话 ID',
  'menu.exportMd':'导出 Markdown',
  'menu.restoreFromArchive':'恢复到列表',
  'menu.archive':'归档任务',
  'menu.delete':'删除任务…',

  'ws.pickLabel':'选择工作区',
  'ws.btnTipBound':'当前任务绑定工作区：{name} ({path})，点击切换',
  'ws.btnTipUnbound':'为当前任务绑定本地项目工作区',
  'ws.heading':'绑定项目工作区',
  'ws.none':'不归属特定项目（最近任务）',
  'ws.noneTip':'将此任务保留在未归组最近任务列表',
  'ws.add':'+ 添加新项目工作区…',
  'ws.addTip':'添加并绑定新的本地项目目录',

  'subview.crumbArchive':'已归档任务',
  'subview.crumbPending':'需要处理的任务',
  'subview.back':'返回任务',
  'subview.backTip':'返回当前对话视图',
  'subview.archiveEyebrow':'归档目录',
  'subview.archiveTitle':'已归档任务',
  'subview.archiveDesc':'归档后仍保留对话内容和项目关联，随时可以恢复到任务列表。',
  'subview.archiveEmpty':'没有已归档任务',
  'subview.updatedAt':'更新于 {time}',
  'subview.restore':'恢复',
  'subview.restoreTip':'将「{title}」恢复到活动任务列表',
  'subview.delete':'删除…',
  'subview.deleteTip':'永久删除已归档任务「{title}」',
  'subview.pendingEyebrow':'待办事项',
  'subview.pendingTitle':'需要处理',
  'subview.pendingDesc':'集中查看所有等待权限确认、运行失败和待核实结果的任务。',
  'subview.pendingEmpty':'目前没有待处理事项',
  'subview.statusMeta':'状态：{label}',
  'subview.goHandle':'前往处理',
  'subview.goHandleTip':'切换到「{title}」处理待办事项',

  'modal.cancel':'取消',
  'modal.cancelTip':'放弃更改并关闭弹窗 (Esc)',
  'modal.close':'关闭',
  'modal.closeTip':'关闭此窗口 (Esc)',
  'modal.save':'保存',
  'modal.saveTip':'保存修改 (Enter)',
  'modal.deleteBtn':'删除',
  'modal.deleteConfirmTip':'确认删除该任务对话记录',
  'modal.deleteTitle':'删除任务',
  'modal.deleteDesc':'确定删除「{title}」吗？这只会移除对话记录，不会改动本地代码或文件。',
  'modal.renameProjTitle':'重命名项目',
  'modal.renameDesc':'请输入新名称（最多 120 个字符）。',
  'modal.renameInputTip':'输入新名称（1~120 个字符），按 Enter 保存',
  'modal.renameErr':'名称不能为空，且不超过 256 字节。',
  'modal.addProjTitle':'添加项目工作区',
  'modal.addProjDesc':'选择或输入本地工程目录作为工作区，按项目归组多条任务对话。',
  'modal.addProjNamePlaceholder':'项目名称，例如：17OS 核心工作区',
  'modal.addProjNameTip':'输入在左侧项目分组中显示的名称',
  'modal.addProjPathPlaceholder':'本地路径，例如：G:\\Trae AI\\17OS',
  'modal.addProjPathTip':'输入对应的本地文件夹路径',
  'modal.addProjSubmit':'添加并打开',
  'modal.addProjSubmitTip':'创建项目工作区并关联到当前会话',
  'modal.addProjFailed':'添加项目失败',
  'modal.moveProjTitle':'移至项目',
  'modal.moveProjDesc':'为「{title}」选择所属项目分组：',
  'modal.moveProjNone':'不归属项目（放入最近任务）',
  'modal.moveProjNoneTip':'取消项目归属，移回最近任务列表',
  'modal.moveProjItemTip':'将任务移入项目「{name}」({path})',

  'toast.unpinned':'已取消置顶',
  'toast.pinned':'已置顶该任务',
  'toast.forked':'已创建分支：{title}',
  'toast.forkFailed':'创建分支失败',
  'toast.markedUnread':'已标记为未读',
  'toast.markedRead':'已标记为已读',
  'toast.copiedSessionId':'已复制会话 ID：{id}',
  'toast.archived':'任务已移入归档',
  'toast.restoredToList':'任务已恢复到列表',
  'toast.restoredTitle':'已恢复：{title}',
  'toast.deletedTask':'已删除该任务记录',
  'toast.copiedPath':'已复制路径：{path}',
  'toast.projectOpened':'项目工作区已打开',
  'toast.movedToProject':'已移至项目：{name}',

  'store.invalidRequest':'会话目录请求参数无效。',
  'store.notFound':'找不到目标会话或项目记录。',
  'store.nameInvalid':'名称不能为空，且不超过 256 UTF-8 字节。',
  'store.queryTooLong':'搜索关键字最多支持 256 UTF-8 字节。',
  'store.limitInvalid':'分页大小必须在 1 至 100 之间。',
  'store.cursorInvalid':'分页游标格式无效。',
  'store.forkSuffix':'{title} (分支)',
  'export.sessionId':'会话 ID',
  'export.agentModel':'Agent 核心 / 模型',
  'export.updatedAt':'更新时间',
  'export.unsentDraft':'未发送草稿',

  'mgr.aria':'对话与项目工作区管理中心',
  'mgr.eyebrow':'独立会话管理插件 · shiqi.sessions',
  'mgr.title':'对话与项目管理',
  'mgr.subtitle':'集中管理多会话目录、置顶、项目工作区分组与已归档记录；与对话插件跨进程安全协作。',
  'mgr.refresh':'刷新目录',
  'mgr.refreshTip':'重新读取独立会话存储中的最新项目与任务目录',
  'mgr.addProj':'添加项目工作区',
  'mgr.addProjTip':'新增一个本地工程目录分组以归类多条对话',
  'mgr.statActive':'活动任务',
  'mgr.statPinned':'已置顶',
  'mgr.statAttention':'需要处理',
  'mgr.statArchived':'已归档',
  'mgr.statProjects':'项目工作区',
  'mgr.filterAll':'全部活动',
  'mgr.filterAllTip':'查看所有未归档的活动对话',
  'mgr.filterPinned':'置顶',
  'mgr.filterPinnedTip':'仅查看已置顶的重要对话',
  'mgr.filterAttention':'需要处理',
  'mgr.filterAttentionTip':'仅查看等待权限确认、异常或待核实的对话',
  'mgr.filterArchived':'已归档',
  'mgr.filterArchivedTip':'查看归档回收站中的历史对话',
  'mgr.projectsTitle':'项目工作区分组',
  'mgr.projAll':'全部项目',
  'mgr.projAllTip':'显示所有项目与未归组对话',
  'mgr.projSetCurrent':'设为当前',
  'mgr.projSetCurrentTip':'将「{name}」设为默认活动工作区',
  'mgr.projCurrentBadge':'当前工作区',
  'mgr.emptyList':'当前筛选条件下暂无会话记录',
  'mgr.emptyHint':'在首页对话框发送任务后，会话摘要将自动同步至此目录持久保存。',
  'mgr.openInConv':'在对话中打开',
  'mgr.openInConvTip':'将「{title}」设为对话插件的当前活动会话（点击左上主页即可查看）',
  'mgr.openedToast':'已激活会话「{title}」，返回首页即可继续对话',
  'mgr.convUnavailableToast':'当前未检测到已启用的对话插件（shiqi.conversation）',
  'mgr.unassignedProj':'未归属项目',
  'mgr.pinShort':'置顶',
  'mgr.unpinShort':'取消置顶',
  'mgr.archiveShort':'归档',
  'mgr.restoreShort':'恢复',
  'mgr.deleteShort':'删除',
  'mgr.filterExternal':'本机 CC / Codex 历史',
  'mgr.filterExternalTip':'自动只读发现本机 ~/.claude 与 ~/.codex 中的原生对话历史并支持一键导入',
  'mgr.groupByTime':'按时间分桶',
  'mgr.groupByTimeTip':'按「今天 / 昨天 / 近 7 天 / 近 30 天 / 更早」分组展示会话',
  'mgr.groupByProject':'按项目分组',
  'mgr.groupByProjectTip':'按绑定的工程目录工作区分组展示会话',
  'mgr.bucket.today':'今天',
  'mgr.bucket.yesterday':'昨天',
  'mgr.bucket.week':'近 7 天',
  'mgr.bucket.month':'近 30 天',
  'mgr.bucket.older':'更早',
  'mgr.batchMode':'批量选择',
  'mgr.batchModeExit':'退出批量',
  'mgr.batchModeTip':'开启多选模式（也支持 Ctrl+点击 / Shift+点击连选），执行批量归档、导出或删除',
  'mgr.batchSelectAll':'全选当前页',
  'mgr.batchSelectAllTip':'选中或取消当前列表中的全部会话',
  'mgr.batchCount':'已选 {count} 项',
  'mgr.batchArchive':'批量归档',
  'mgr.batchArchiveTip':'将所选会话批量移入归档回收站',
  'mgr.batchRestore':'批量恢复',
  'mgr.batchRestoreTip':'将所选归档会话批量恢复到活动列表',
  'mgr.batchPin':'批量置顶',
  'mgr.batchPinTip':'将所选会话批量置顶',
  'mgr.batchExportJson':'导出 JSON 包',
  'mgr.batchExportJsonTip':'导出标准 s17.sessions.bundle/1 结构化备份（复制到剪贴板并预览）',
  'mgr.batchExportMd':'导出 Markdown',
  'mgr.batchExportMdTip':'将会话摘要与记录导出为 Markdown 文本',
  'mgr.batchDelete':'批量删除',
  'mgr.batchDeleteTip':'永久删除所选会话索引记录',
  'mgr.importBtn':'导入会话包',
  'mgr.importBtnTip':'粘贴或导入 s17.sessions.bundle/1 JSON 会话备份包',
  'mgr.exportAllBtn':'导出备份',
  'mgr.exportAllBtnTip':'导出全部或当前筛选会话的 JSON 备份包',
  'mgr.moveUpTip':'在置顶列表中上移此会话',
  'mgr.moveDownTip':'在置顶列表中下移此会话',
  'mgr.checkboxTip':'勾选「{title}」（支持 Shift+点击区间连选）',
  'mgr.extScanBtn':'重新扫描本机历史',
  'mgr.extScanBtnTip':'重新只读扫描 ~/.claude/projects 与 ~/.codex/sessions 目录（零改动原文件）',
  'mgr.extSourceAll':'全部来源 ({count})',
  'mgr.extSourceCC':'Claude Code ({count})',
  'mgr.extSourceCodex':'Codex ({count})',
  'mgr.extSourceFilterTip':'按本机 CLI Agent 历史来源筛选',
  'mgr.extEmpty':'未在本机检测到 Claude Code 或 Codex 历史会话',
  'mgr.extEmptyHint':'当本机 ~/.claude/projects 或 ~/.codex/sessions 存在 JSONL 会话记录时，此处会自动只读列出并支持一键导入接力。',
  'mgr.extImportOpen':'导入并打开',
  'mgr.extImportOpenTip':'只读解析「{title}」的完整消息、思考与工具调用，导入十七°OS 并在首页对话框打开（不改动原 CLI 文件）',
  'mgr.extImportedToast':'已只读导入「{title}」（共 {count} 条事件）',
  'mgr.extMsgCount':'{count} 条消息',
  'mgr.sourceBadgeCC':'CC 导入',
  'mgr.sourceBadgeCodex':'Codex 导入',
  'mgr.sourceBadgeImported':'外部导入',
  'mgr.contentHitsBadge':'正文命中 {count} 处',
  'mgr.importModalTitle':'导入会话备份包 (JSON)',
  'mgr.importModalDesc':'粘贴导出的 s17.sessions.bundle/1 JSON 内容，系统将自动消解 ID 冲突并关联项目工作区：',
  'mgr.importPlaceholder':'{"schema":"s17.sessions.bundle/1","sessions":[...]}',
  'mgr.importTextareaTip':'粘贴 JSON 格式会话包内容',
  'mgr.importSubmit':'确认导入',
  'mgr.importSubmitTip':'校验并导入会话记录',
  'mgr.importedToast':'成功导入 {count} 条会话记录',
  'mgr.exportModalTitle':'会话导出预览（已复制到剪贴板）',
  'mgr.exportCopyAgain':'再次复制',
  'mgr.exportCopyAgainTip':'将导出内容重新复制到系统剪贴板',
  'mgr.copiedToast':'导出内容已复制到剪贴板',
  'mgr.batchDoneToast':'批量操作完成（共处理 {count} 项）',
  'store.bundleInvalid':'导入的会话包格式无效（需为 s17.sessions.bundle/1 JSON）。',
  'sidebar.groupProject':'按项目',
  'sidebar.groupProjectTip':'按项目工作区目录归组展示会话',
  'sidebar.groupTime':'按时间',
  'sidebar.groupTimeTip':'按今天、昨天、近 7 天、近 30 天时间分桶展示会话',
  'sidebar.showMoreProj':'展开其余 {count} 条会话',
  'sidebar.showMoreProjTip':'显示该项目下折叠的其余 {count} 条历史会话',
  'sidebar.showLessProj':'收起较早会话',
  'sidebar.showLessProjTip':'仅保留最近 5 条与活动会话',
  'sidebar.extBtn':'导入 CC / Codex',
  'sidebar.extBtnTip':'自动扫描并一键导入本机 Claude Code (~/.claude) 与 Codex (~/.codex) 历史会话',
  'modal.extTitle':'本机 Claude Code / Codex 历史会话发现',
  'modal.extDesc':'只读扫描本机 ~/.claude/projects 与 ~/.codex/sessions 目录，可一键导入并在十七°OS 对话界面中继续查看或分支（绝不修改原文件）。',
  'modal.extSearchPlaceholder':'筛选标题、项目路径或模型…',
  'modal.extSearchTip':'输入关键字筛选本机外部 CLI 会话',
  'modal.extLoading':'正在只读扫描本机历史会话…',
})

let activeSessionsLocale={...SESSIONS_LOCALE_ZH_CN}
const localeListeners=new Set()

export function sessionsText(key,params){
  const template=Object.hasOwn(activeSessionsLocale,key)
    ?activeSessionsLocale[key]
    :(SESSIONS_LOCALE_ZH_CN[key]??String(key))
  if(!params)return template
  return String(template).replace(/\{([A-Za-z0-9_]+)\}/g,(m,k)=>
    Object.hasOwn(params,k)&&params[k]!==undefined?String(params[k]):m
  )
}

export function setSessionsLocale(overrides={}){
  if(!overrides||typeof overrides!=='object')return {...activeSessionsLocale}
  const next={...activeSessionsLocale}
  for(const [k,v] of Object.entries(overrides)){
    if(Object.hasOwn(SESSIONS_LOCALE_ZH_CN,k)&&typeof v==='string')next[k]=v
  }
  activeSessionsLocale=next
  for(const fn of [...localeListeners]){try{fn({...activeSessionsLocale})}catch{}}
  return {...activeSessionsLocale}
}

export function resetSessionsLocale(){
  activeSessionsLocale={...SESSIONS_LOCALE_ZH_CN}
  for(const fn of [...localeListeners]){try{fn({...activeSessionsLocale})}catch{}}
  return {...activeSessionsLocale}
}

export function subscribeSessionsLocale(listener){
  if(typeof listener!=='function')return ()=>{}
  localeListeners.add(listener)
  return ()=>localeListeners.delete(listener)
}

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
  shield:['M12 3.5 5.5 6v5.3c0 4.4 2.8 7.8 6.5 9.2 3.7-1.4 6.5-4.8 6.5-9.2V6z'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
}

const encoder=new TextEncoder()
const validName=v=>typeof v==='string'&&v.trim().length>0&&encoder.encode(v.trim()).byteLength<=256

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
  for(const d of ICONS[name]||[]){
    const p=doc.createElementNS(SVG_NS,'path')
    p.setAttribute('d',d)
    svg.append(p)
  }
  return svg
}

function formatRelTime(isoOrMs,nowMs=Date.now()){
  const ts=typeof isoOrMs==='number'?isoOrMs:Date.parse(String(isoOrMs||''))
  if(!Number.isFinite(ts))return ''
  const diffSec=Math.max(0,Math.floor((nowMs-ts)/1000))
  if(diffSec<60)return sessionsText('time.justNow')
  const diffMin=Math.floor(diffSec/60)
  if(diffMin<60)return sessionsText('time.minutes',{count:diffMin})
  const diffHr=Math.floor(diffMin/60)
  if(diffHr<24)return sessionsText('time.hours',{count:diffHr})
  const diffDay=Math.floor(diffHr/24)
  if(diffDay<7)return sessionsText('time.days',{count:diffDay})
  const d=new Date(ts)
  return `${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

function rowStatusTone(item,activeTimeline,isSelected){
  const state=isSelected&&activeTimeline?activeTimeline.state:(item.statusMeta?.state||'idle')
  const unread=isSelected?false:Boolean(item.statusMeta?.unread)
  const pendingKind=item.statusMeta?.pendingKind
  if(state==='running'||state==='queued'||state==='recovering')return 'running'
  if(state==='waiting_approval'||pendingKind==='approval')return 'waiting'
  if(state==='unknown_outcome'||pendingKind==='unknown_outcome'||pendingKind==='unknown')return 'waiting'
  if(state==='failed'||pendingKind==='error')return 'failed'
  if(unread)return 'unread'
  return 'idle'
}

function rowTrailingText(item,activeTimeline,isSelected){
  const state=isSelected&&activeTimeline?activeTimeline.state:(item.statusMeta?.state||'idle')
  const pendingKind=item.statusMeta?.pendingKind
  if(state==='running')return sessionsText('row.state.running')
  if(state==='waiting_approval'||pendingKind==='approval')return sessionsText('row.state.waitingApproval')
  if(state==='unknown_outcome'||pendingKind==='unknown_outcome'||pendingKind==='unknown')return sessionsText('row.state.unknown')
  if(state==='failed'||pendingKind==='error')return sessionsText('row.state.failed')
  return formatRelTime(item.updatedAt)
}

function collectAttentionItems(state){
  const list=[]
  const seen=new Set()
  const all=[...(state?.catalogs?.pinned?.items||[]),...(state?.catalogs?.navigation?.items||[])]
  for(const item of all){
    if(seen.has(item.id))continue
    seen.add(item.id)
    const st=state.selectedId===item.id&&state.activeTimeline
      ?state.activeTimeline.state
      :item.statusMeta?.state
    const pk=item.statusMeta?.pendingKind
    if(st==='waiting_approval'||st==='unknown_outcome'||st==='failed'||pk){
      list.push(item)
    }
  }
  return list
}

export function sessionsHostContributions(packageId=SESSIONS_PACKAGE){
  const row=(id,family,point,scope,required=false)=>({
    contract:HOST_CONTRIBUTION,id,family,point,scope,required,permissions:[],
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions:[
      row('sessions.provider','provider','sessions','user',false),
      row('sessions.panel','view','panel','user',false),
      row('sessions.rail','view','rail','user',false),
      row('sessions.menu','action','task-menu','session',false),
      row('sessions.search','service','service','user',false),
    ],
  }
}

export function sessionsPageContributions(packageId=SESSIONS_PACKAGE){
  return [
    {
      contract:PAGE_CONTRACT_VERSION,
      pageId:'sessions.catalog',
      packageId,
      title:sessionsText('pkg.panelTitle'),
      icon:'inbox',
      entry:'sessions/index.mjs',
      permissions:[],
      workspaces:'all',
    },
    {
      contract:PAGE_CONTRACT_VERSION,
      pageId:'sessions.archive',
      packageId,
      title:sessionsText('pkg.archiveTitle'),
      icon:'archive',
      entry:'sessions/index.mjs',
      permissions:[],
      workspaces:'all',
    },
  ]
}

export function registerSessionsPlugin(registry,packageId=SESSIONS_PACKAGE){
  registry.register(packageId,sessionsPageContributions(packageId))
  return ()=>registry.unregister(packageId)
}

function attachRovingNav(doc,container,selector){
  container.addEventListener('keydown',ev=>{
    if(ev.isComposing||ev.keyCode===229||ev.altKey||ev.ctrlKey||ev.metaKey)return
    if(!['ArrowDown','ArrowUp','Home','End'].includes(ev.key))return
    const items=[...container.querySelectorAll(selector)]
    if(!items.length)return
    ev.preventDefault()
    ev.stopPropagation()
    const cur=items.indexOf(doc.activeElement)
    const next=ev.key==='Home'?0:ev.key==='End'?items.length-1:
      cur<0?(ev.key==='ArrowUp'?items.length-1:0):(cur+(ev.key==='ArrowDown'?1:items.length-1))%items.length
    items[next]?.focus()
  })
}

function buildMenuNode(doc,actions,{isDropup=false,onClose}={}){
  const menu=el(doc,'div',`conv-context-menu${isDropup?' is-dropup':''}`)
  menu.setAttribute('role','menu')
  attachRovingNav(doc,menu,'[role="menuitem"]:not(:disabled)')
  for(const act of actions){
    if(act.dividerBefore)menu.append(el(doc,'div','conv-menu-divider'))
    const btn=el(doc,'button',`conv-menu-item${act.danger?' is-danger':''}`)
    btn.type='button'
    btn.setAttribute('role','menuitem')
    btn.title=act.tip||act.title||act.label
    btn.append(el(doc,'span','conv-menu-label',act.label))
    if(act.shortcut)btn.append(el(doc,'kbd','conv-menu-kbd',act.shortcut))
    btn.addEventListener('click',ev=>{
      ev.stopPropagation()
      onClose?.()
      act.run()
    })
    menu.append(btn)
  }
  queueMicrotask(()=>{
    menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus()
  })
  return menu
}

function buildCatalogPager(doc,kind,page,api){
  if(!page||(!page.loading&&!page.error&&!page.cursor&&!page.history?.length&&!page.nextCursor))return null
  const pagerWrap=el(doc,'div','catalog-pager-wrap')
  if(page.error){
    const errAlert=el(doc,'p','sessions-hint is-error catalog-pager-error',page.error)
    errAlert.setAttribute('role','alert')
    pagerWrap.append(errAlert)
  }
  const pager=el(doc,'div','catalog-pager')
  pager.setAttribute('role','group')
  pager.setAttribute('aria-label',sessionsText('pager.aria'))

  const status=el(
    doc,
    'span',
    'pager-status',
    page.loading?sessionsText('pager.loading'):sessionsText('pager.status',{count:page.items?.length||0}),
  )
  status.setAttribute('role','status')
  pager.append(status)

  const btns=el(doc,'div','pager-actions')
  const atFirst=!page.cursor&&!(page.history?.length)
  const firstBtn=el(doc,'button','pager-btn',sessionsText('pager.first'))
  firstBtn.type='button'
  firstBtn.disabled=atFirst||page.loading
  firstBtn.title=page.loading?sessionsText('pager.loadingDisabledTip'):(atFirst?sessionsText('pager.firstDisabledTip'):sessionsText('pager.firstTip'))
  firstBtn.addEventListener('click',()=>void api.turnCatalog(kind,'first'))

  const noPrev=!(page.history?.length)
  const prevBtn=el(doc,'button','pager-btn',sessionsText('pager.prev'))
  prevBtn.type='button'
  prevBtn.disabled=noPrev||page.loading
  prevBtn.title=page.loading?sessionsText('pager.loadingDisabledTip'):(noPrev?sessionsText('pager.prevDisabledTip'):sessionsText('pager.prevTip'))
  prevBtn.addEventListener('click',()=>void api.turnCatalog(kind,'prev'))

  const noNext=!page.nextCursor
  const nextBtn=el(doc,'button','pager-btn',sessionsText('pager.next'))
  nextBtn.type='button'
  nextBtn.disabled=noNext||page.loading
  nextBtn.title=page.loading?sessionsText('pager.loadingDisabledTip'):(noNext?sessionsText('pager.nextDisabledTip'):sessionsText('pager.nextTip'))
  nextBtn.addEventListener('click',()=>void api.turnCatalog(kind,'next'))

  const refreshBtn=el(doc,'button','pager-btn',sessionsText(page.error?'pager.retry':'pager.refresh'))
  refreshBtn.type='button'
  refreshBtn.disabled=page.loading
  refreshBtn.title=page.loading?sessionsText('pager.loadingDisabledTip'):sessionsText(page.error?'pager.retryTip':'pager.refreshTip')
  refreshBtn.addEventListener('click',()=>void api.turnCatalog(kind,'refresh'))

  btns.append(firstBtn,prevBtn,nextBtn,refreshBtn)
  pager.append(btns)
  pagerWrap.append(pager)
  return pagerWrap
}

function openAddProjectDialog(api,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close,state}){
      dialog.append(
        mkTitle(sessionsText('modal.addProjTitle')),
        el(doc,'p','modal-desc',sessionsText('modal.addProjDesc')),
      )
      const nameInput=el(doc,'input','modal-input')
      nameInput.placeholder=sessionsText('modal.addProjNamePlaceholder')
      nameInput.title=sessionsText('modal.addProjNameTip')
      nameInput.setAttribute('aria-label',sessionsText('modal.addProjNameTip'))
      const pathInput=el(doc,'input','modal-input')
      pathInput.placeholder=sessionsText('modal.addProjPathPlaceholder')
      pathInput.title=sessionsText('modal.addProjPathTip')
      pathInput.setAttribute('aria-label',sessionsText('modal.addProjPathTip'))
      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(nameInput,pathInput,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',sessionsText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=sessionsText('modal.cancelTip')
      cancelBtn.addEventListener('click',close)
      const saveBtn=el(doc,'button','modal-btn is-primary',sessionsText('modal.addProjSubmit'))
      saveBtn.type='button'
      saveBtn.title=sessionsText('modal.addProjSubmitTip')
      saveBtn.addEventListener('click',async()=>{
        try{
          const ws=await api.addProject({name:nameInput.value.trim(),path:pathInput.value.trim()})
          if(ws&&state?.activeDraft){
            api.moveToProject(state.activeDraft.id,ws.projectId)
          }
          api.showToast(sessionsText('toast.projectOpened'))
          close()
        }catch(err){
          errEl.textContent=err?.message||sessionsText('modal.addProjFailed')
          errEl.hidden=false
        }
      })
      acts.append(cancelBtn,saveBtn)
      dialog.append(acts)
      queueMicrotask(()=>nameInput.focus())
    },
  },trigger)
}

function openRenameProjectDialog(api,project,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close}){
      dialog.append(
        mkTitle(sessionsText('modal.renameProjTitle')),
        el(doc,'p','modal-desc',sessionsText('modal.renameDesc')),
      )
      const input=el(doc,'input','modal-input')
      input.type='text'
      input.maxLength=120
      input.value=project.name||''
      input.title=sessionsText('modal.renameInputTip')
      input.setAttribute('aria-label',sessionsText('modal.renameInputTip'))
      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(input,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',sessionsText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=sessionsText('modal.cancelTip')
      cancelBtn.addEventListener('click',close)
      const saveBtn=el(doc,'button','modal-btn is-primary',sessionsText('modal.save'))
      saveBtn.type='button'
      saveBtn.title=sessionsText('modal.saveTip')
      const commit=async()=>{
        const val=input.value.trim()
        if(!validName(val)){
          errEl.textContent=sessionsText('modal.renameErr')
          errEl.hidden=false
          return
        }
        await api.renameProject(project.id,val)
        close()
      }
      saveBtn.addEventListener('click',()=>void commit())
      input.addEventListener('keydown',ev=>{
        if(ev.key==='Enter'){ev.preventDefault();void commit()}
      })
      acts.append(cancelBtn,saveBtn)
      dialog.append(acts)
      queueMicrotask(()=>{input.focus();input.select()})
    },
  },trigger)
}

function openMoveProjectDialog(api,draft,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close,state}){
      dialog.append(
        mkTitle(sessionsText('modal.moveProjTitle')),
        el(doc,'p','modal-desc',sessionsText('modal.moveProjDesc',{title:draft.title})),
      )
      const list=el(doc,'div','modal-option-list')
      const noneBtn=el(doc,'button',`modal-option-btn${!draft.projectId?' is-selected':''}`,sessionsText('modal.moveProjNone'))
      noneBtn.type='button'
      noneBtn.title=sessionsText('modal.moveProjNoneTip')
      noneBtn.addEventListener('click',()=>{
        api.moveToProject(draft.id,undefined)
        close()
      })
      list.append(noneBtn)
      for(const proj of (state?.projects||[]).filter(p=>!p.archived)){
        const b=el(doc,'button',`modal-option-btn${draft.projectId===proj.id?' is-selected':''}`,`${proj.name}  (${proj.path})`)
        b.type='button'
        b.title=sessionsText('modal.moveProjItemTip',{name:proj.name,path:proj.path})
        b.addEventListener('click',()=>{
          api.moveToProject(draft.id,proj.id)
          api.showToast(sessionsText('toast.movedToProject',{name:proj.name}))
          close()
        })
        list.append(b)
      }
      dialog.append(list)
      const acts=el(doc,'div','modal-actions')
      const closeBtn=el(doc,'button','modal-btn',sessionsText('modal.close'))
      closeBtn.type='button'
      closeBtn.title=sessionsText('modal.closeTip')
      closeBtn.addEventListener('click',close)
      acts.append(closeBtn)
      dialog.append(acts)
      queueMicrotask(()=>noneBtn.focus())
    },
  },trigger)
}

function openDeleteSessionDialog(api,draft,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close}){
      dialog.append(
        mkTitle(sessionsText('modal.deleteTitle')),
        el(doc,'p','modal-desc',sessionsText('modal.deleteDesc',{title:draft.title})),
      )
      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',sessionsText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=sessionsText('modal.cancelTip')
      cancelBtn.addEventListener('click',close)
      const delBtn=el(doc,'button','modal-btn is-danger',sessionsText('modal.deleteBtn'))
      delBtn.type='button'
      delBtn.title=sessionsText('modal.deleteConfirmTip')
      delBtn.addEventListener('click',async()=>{
        await api.deleteSession(draft.id)
        api.showToast(sessionsText('toast.deletedTask'))
        close()
      })
      acts.append(cancelBtn,delBtn)
      dialog.append(acts)
      queueMicrotask(()=>cancelBtn.focus())
    },
  },trigger)
}

function classifySessionTimeBucket(isoOrMs,nowMs=Date.now()){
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

function computeProjectPathSuffixes(projects){
  const list=Array.isArray(projects)?projects:[]
  const byName=new Map()
  for(const p of list){
    if(!p?.id)continue
    const k=String(p.name||'').trim().toLowerCase()
    const arr=byName.get(k)||[]
    arr.push(p)
    byName.set(k,arr)
  }
  const out=new Map()
  for(const group of byName.values()){
    if(group.length<=1)continue
    const splitMap=new Map(group.map(p=>[p.id,String(p.path||'').replace(/\\/g,'/').split('/').filter(Boolean).slice(0,-1)]))
    for(const p of group){
      const parents=splitMap.get(p.id)||[]
      if(!parents.length)continue
      let depth=1
      while(depth<parents.length){
        const cand=parents.slice(-depth).join('/')
        if(!group.some(o=>o.id!==p.id&&(splitMap.get(o.id)||[]).slice(-depth).join('/')===cand))break
        depth+=1
      }
      out.set(p.id,parents.slice(-depth).join('/'))
    }
  }
  return out
}

function openExternalSessionsDialog(api,trigger){
  api?.openCustomDialog?.({
    wide:true,
    render({doc,dialog,mkTitle,close}){
      dialog.append(
        mkTitle(sessionsText('modal.extTitle')),
        el(doc,'p','modal-desc',sessionsText('modal.extDesc')),
      )
      let sourceFilter='all'
      let queryText=''
      let counts={total:0,claudeCode:0,codex:0}
      let items=[]
      let loading=true

      const bar=el(doc,'div','sessions-ext-bar')
      const tabs=el(doc,'div','sessions-ext-tabs')
      const searchIn=el(doc,'input','modal-input sessions-ext-search')
      searchIn.type='search'
      searchIn.placeholder=sessionsText('modal.extSearchPlaceholder')
      searchIn.title=sessionsText('modal.extSearchTip')
      searchIn.setAttribute('aria-label',sessionsText('modal.extSearchTip'))
      bar.append(tabs,searchIn)

      const listBox=el(doc,'div','sessions-ext-list')
      dialog.append(bar,listBox)

      const renderList=()=>{
        tabs.replaceChildren()
        for(const [id,lbl] of [
          ['all',sessionsText('mgr.extSourceAll',{count:counts.total||0})],
          ['claude-code',sessionsText('mgr.extSourceCC',{count:counts.claudeCode||0})],
          ['codex',sessionsText('mgr.extSourceCodex',{count:counts.codex||0})],
        ]){
          const b=el(doc,'button',`ses-mgr-seg-btn${sourceFilter===id?' is-active':''}`,lbl)
          b.type='button'
          b.title=sessionsText('mgr.extSourceFilterTip')
          b.addEventListener('click',()=>{sourceFilter=id;void refresh()})
          tabs.append(b)
        }
        listBox.replaceChildren()
        if(loading){
          listBox.append(el(doc,'p','sessions-hint',sessionsText('modal.extLoading')))
          return
        }
        if(!items.length){
          listBox.append(el(doc,'p','sessions-hint',sessionsText('mgr.extEmpty')))
          return
        }
        for(const it of items){
          const card=el(doc,'div','ses-mgr-card')
          const info=el(doc,'div','ses-mgr-card-info')
          const top=el(doc,'div','ses-mgr-card-top')
          top.append(
            el(doc,'span','ses-mgr-ext-badge',it.source==='claude-code'?'Claude Code':'Codex'),
            el(doc,'strong','ses-mgr-card-title',it.title),
          )
          info.append(
            top,
            el(doc,'div','ses-mgr-card-meta',`${it.projectName||''} · ${it.model||''} · ${sessionsText('mgr.extMsgCount',{count:it.messageCount||0})} · ${formatRelTime(it.updatedAt)}`),
          )
          const impBtn=el(doc,'button','modal-btn is-primary',sessionsText('mgr.extImportOpen'))
          impBtn.type='button'
          impBtn.title=sessionsText('mgr.extImportOpenTip',{title:it.title})
          impBtn.addEventListener('click',async()=>{
            impBtn.disabled=true
            try{
              const res=await api.importExternalSession?.({externalId:it.externalId,activate:true})
              api.showToast(sessionsText('mgr.extImportedToast',{title:it.title,count:res?.eventCount||0}))
              close()
            }catch(err){
              impBtn.disabled=false
              api.showToast(err?.message||sessionsText('modal.addProjFailed'))
            }
          })
          card.append(info,impBtn)
          listBox.append(card)
        }
      }

      const refresh=async()=>{
        loading=true
        renderList()
        const res=await api.discoverExternalSessions?.({source:sourceFilter,query:queryText,limit:60})
        counts=res?.counts||{total:0,claudeCode:0,codex:0}
        items=Array.isArray(res?.items)?res.items:[]
        loading=false
        renderList()
      }

      let timer=null
      searchIn.addEventListener('input',()=>{
        queryText=searchIn.value
        clearTimeout(timer)
        timer=setTimeout(()=>void refresh(),150)
      })

      const acts=el(doc,'div','modal-actions')
      const closeBtn=el(doc,'button','modal-btn',sessionsText('modal.close'))
      closeBtn.type='button'
      closeBtn.title=sessionsText('modal.closeTip')
      closeBtn.addEventListener('click',close)
      acts.append(closeBtn)
      dialog.append(acts)
      void refresh()
      queueMicrotask(()=>searchIn.focus())
    },
  },trigger)
}

export function mountSessionsPlugin(workbench,{
  stylesheetHref=new URL('./sessions.css',import.meta.url).href,
}={}){
  const doc=workbench.root?.ownerDocument
  let styleEl=null
  if(doc?.head&&stylesheetHref){
    const exists=[...doc.head.querySelectorAll('link[rel="stylesheet"]')].some(l=>l.getAttribute('href')===stylesheetHref)
    if(!exists){
      styleEl=doc.createElement('link')
      styleEl.rel='stylesheet'
      styleEl.href=stylesheetHref
      doc.head.append(styleEl)
    }
  }

  let boundApi=null
  const local={
    searchValue:'',
    searchTimer:null,
    collapsedProjects:new Set(),
    expandedWatermarks:new Set(),
    inlineRenameId:'',
    openRowMenuId:'',
    openRowMenuDropup:false,
    openProjectMenuId:'',
    lastTrigger:null,
    shell:null,
  }

  function closeLocalMenus({restoreFocus=false}={}){
    if(!local.openRowMenuId&&!local.openProjectMenuId)return
    const prev=local.lastTrigger
    local.lastTrigger=null
    local.openRowMenuId=''
    local.openProjectMenuId=''
    boundApi?.rerender?.()
    if(restoreFocus&&prev?.isConnected){
      queueMicrotask(()=>{try{prev.focus()}catch{}})
    }
  }

  function ensureSidebarDom(d){
    if(local.shell&&local.shell.doc===d)return local.shell
    const aside=el(d,'aside','sessions-sidebar')
    aside.setAttribute('aria-label',sessionsText('sidebar.aria'))

    const head=el(d,'div','sessions-head')
    const newBtn=el(d,'button','sessions-new-btn')
    newBtn.type='button'
    newBtn.title=sessionsText('sidebar.newTaskTip')
    const newLeft=el(d,'span','sessions-new-label')
    const newText=el(d,'span',undefined,sessionsText('sidebar.newTask'))
    newLeft.append(icon(d,'plus'),newText)
    newBtn.append(newLeft,el(d,'kbd','conv-kbd','Ctrl N'))
    newBtn.addEventListener('click',()=>{
      closeLocalMenus()
      boundApi?.openHomeNewTask?.()
    })

    const searchBox=el(d,'div','sessions-search-box')
    const searchInput=el(d,'input','sessions-search-input')
    searchInput.type='search'
    searchInput.placeholder=sessionsText('sidebar.searchPlaceholder')
    searchInput.title=sessionsText('sidebar.searchTip')
    searchInput.setAttribute('aria-label',sessionsText('sidebar.searchAria'))
    const clearBtn=el(d,'button','sessions-search-clear','×')
    clearBtn.type='button'
    clearBtn.title=sessionsText('sidebar.searchClearTip')
    clearBtn.setAttribute('aria-label',sessionsText('sidebar.searchClearTip'))
    clearBtn.hidden=true
    searchInput.addEventListener('input',()=>{
      local.searchValue=searchInput.value
      clearBtn.hidden=!local.searchValue.trim()
      clearTimeout(local.searchTimer)
      local.searchTimer=setTimeout(()=>{
        void boundApi?.searchCatalog?.(local.searchValue)
      },120)
    })
    clearBtn.addEventListener('click',()=>{
      local.searchValue=''
      searchInput.value=''
      clearBtn.hidden=true
      void boundApi?.searchCatalog?.('')
      searchInput.focus()
    })
    searchBox.append(icon(d,'search','conv-icon sessions-search-lead'),searchInput,clearBtn)

    const attentionSlot=el(d,'div','sessions-attention-slot')
    head.append(newBtn,searchBox,attentionSlot)

    const scroll=el(d,'div','sessions-scroll')
    const foot=el(d,'div','sessions-foot')
    aside.append(head,scroll,foot)
    local.shell={doc:d,aside,newBtn,newText,searchInput,clearBtn,attentionSlot,scroll,foot}
    return local.shell
  }

  function buildSessionRow(d,item,state,api,scrollEl){
    const subview=api.getSubview()
    const isSelected=state.selectedId===item.id&&subview==='conversation'
    const isMenuOpen=local.openRowMenuId===item.id
    const tone=rowStatusTone(item,state.activeTimeline,isSelected)

    const row=el(d,'div',`sessions-row${isSelected?' is-selected':''}${isMenuOpen?' is-menu-open':''}`)
    row.dataset.sessionId=item.id

    const lead=el(d,'span','sessions-row-lead')
    if(tone!=='idle')lead.append(el(d,'span',`sessions-dot sessions-dot--${tone}`))
    row.append(lead)

    if(local.inlineRenameId===item.id){
      const input=el(d,'input','sessions-inline-rename')
      input.type='text'
      input.value=item.title
      input.title=sessionsText('row.inlineRenameTip')
      input.setAttribute('aria-label',sessionsText('row.inlineRenameTip'))
      let committed=false
      const finish=save=>{
        if(committed)return
        committed=true
        const nextTitle=input.value.trim()
        local.inlineRenameId=''
        if(save&&validName(nextTitle)&&nextTitle!==item.title){
          api.renameSession(item.id,nextTitle)
        }else{
          api.rerender()
        }
      }
      input.addEventListener('keydown',ev=>{
        ev.stopPropagation()
        if(ev.key==='Enter'){ev.preventDefault();finish(true)}
        if(ev.key==='Escape'){ev.preventDefault();finish(false)}
      })
      input.addEventListener('blur',()=>finish(true))
      input.addEventListener('click',ev=>ev.stopPropagation())
      row.append(input)
      queueMicrotask(()=>{input.focus();input.select()})
    }else{
      const titleBtn=el(d,'button','sessions-row-title-btn')
      titleBtn.type='button'
      titleBtn.title=sessionsText('row.titleTip',{title:item.title})
      titleBtn.append(el(d,'span','sessions-row-title-text',item.title))
      const snippetObj=item.contentSnippet?.text?item.contentSnippet:(item.matchSnippet?.highlights?.length?item.matchSnippet:null)
      if(snippetObj?.text){
        const snip=el(d,'span','ses-mgr-snippet')
        const rawText=String(snippetObj.text)
        const ranges=Array.isArray(snippetObj.highlights)?snippetObj.highlights:[]
        let cursor=0
        for(const r of ranges){
          if(r.start>cursor)snip.append(d.createTextNode(rawText.slice(cursor,r.start)))
          snip.append(el(d,'mark','ses-mgr-mark',rawText.slice(r.start,r.end)))
          cursor=r.end
        }
        if(cursor<rawText.length)snip.append(d.createTextNode(rawText.slice(cursor)))
        titleBtn.append(snip)
        row.classList.add('has-snippet')
      }
      titleBtn.addEventListener('click',()=>{
        closeLocalMenus()
        void api.selectSession(item.id)
      })
      titleBtn.addEventListener('dblclick',ev=>{
        ev.stopPropagation()
        local.inlineRenameId=item.id
        api.rerender()
      })
      row.append(titleBtn)
    }

    const tail=el(d,'div','sessions-row-tail')
    const resting=el(d,'span','sessions-row-resting')
    const timeText=rowTrailingText(item,state.activeTimeline,isSelected)
    if(timeText){
      resting.append(el(d,'span',`sessions-row-time${tone==='waiting'||tone==='failed'?' is-alert':''}`,timeText))
    }
    if(item.pinned)resting.append(icon(d,'pin','conv-icon sessions-pin-icon'))

    const actions=el(d,'span','sessions-row-actions')
    const moreBtn=el(d,'button','sessions-row-more-btn')
    moreBtn.type='button'
    moreBtn.title=sessionsText('row.moreTip')
    moreBtn.setAttribute('aria-label',sessionsText('row.moreAria',{title:item.title}))
    moreBtn.setAttribute('aria-expanded',String(isMenuOpen))
    moreBtn.append(icon(d,'more'))

    const toggleRowMenu=()=>{
      if(local.openRowMenuId===item.id){
        closeLocalMenus({restoreFocus:true})
        return
      }
      api.closeWorkbenchMenus?.({restoreFocus:false})
      local.lastTrigger=moreBtn
      const sr=scrollEl.getBoundingClientRect()
      const rr=row.getBoundingClientRect()
      local.openRowMenuDropup=(sr.bottom-rr.bottom)<240&&(rr.top-sr.top)>180
      local.openRowMenuId=item.id
      local.openProjectMenuId=''
      api.rerender()
    }
    moreBtn.addEventListener('click',ev=>{ev.stopPropagation();toggleRowMenu()})
    row.addEventListener('contextmenu',ev=>{ev.preventDefault();ev.stopPropagation();toggleRowMenu()})
    actions.append(moreBtn)
    tail.append(resting,actions)
    row.append(tail)

    if(isMenuOpen){
      const resolved=api.resolveMenuActions({draft:item,state})
      row.append(buildMenuNode(d,resolved,{
        isDropup:local.openRowMenuDropup,
        onClose:()=>{local.openRowMenuId='';local.openProjectMenuId=''},
      }))
    }
    return row
  }

  // 1. Register 8 core multi-session menu items into `workbench.menuRegistry`
  const disposeMenus=[
    workbench.menuRegistry.register({
      id:'sessions.rename',
      order:100,
      resolve:({draft})=>!draft?[]:[{
        id:'rename',
        label:sessionsText('menu.rename'),
        tip:sessionsText('menu.renameTip'),
        shortcut:'F2',
        run:()=>boundApi?.openRenameModal?.(draft),
      }],
    }),
    workbench.menuRegistry.register({
      id:'sessions.pin',
      order:150,
      resolve:({draft})=>!draft||draft.archived?[]:[{
        id:'pin',
        label:draft.pinned?sessionsText('menu.unpin'):sessionsText('menu.pin'),
        tip:draft.pinned?sessionsText('menu.unpin'):sessionsText('menu.pin'),
        run:()=>{
          boundApi?.setPinned?.(draft.id,!draft.pinned)
          boundApi?.showToast?.(sessionsText(draft.pinned?'toast.unpinned':'toast.pinned'))
        },
      }],
    }),
    workbench.menuRegistry.register({
      id:'sessions.fork',
      order:200,
      resolve:({draft})=>!draft?[]:[{
        id:'fork',
        label:sessionsText('menu.fork'),
        tip:sessionsText('menu.fork'),
        run:()=>void boundApi?.forkSession?.(draft.id).then(forked=>{
          if(forked){
            boundApi?.setSubview?.('conversation')
            boundApi?.showToast?.(sessionsText('toast.forked',{title:forked.title}))
          }
        }).catch(err=>boundApi?.showToast?.(err?.message||sessionsText('toast.forkFailed'))),
      }],
    }),
    workbench.menuRegistry.register({
      id:'sessions.project',
      order:250,
      resolve:({draft})=>!draft?[]:[{
        id:'move-project',
        label:sessionsText('menu.moveProject'),
        tip:sessionsText('menu.moveProject'),
        run:()=>openMoveProjectDialog(boundApi,draft),
      }],
    }),
    workbench.menuRegistry.register({
      id:'sessions.read',
      order:300,
      resolve:({draft})=>{
        if(!draft||String(draft.id).startsWith('unsaved-'))return []
        const isUnread=Boolean(draft.statusMeta?.unread)
        const lbl=isUnread?sessionsText('menu.markRead'):sessionsText('menu.markUnread')
        return [{
          id:'toggle-unread',
          label:lbl,
          tip:lbl,
          run:()=>void boundApi?.markUnread?.(draft.id,!isUnread).then(()=>{
            boundApi?.showToast?.(sessionsText(!isUnread?'toast.markedUnread':'toast.markedRead'))
          }),
        }]
      },
    }),
    workbench.menuRegistry.register({
      id:'sessions.export',
      order:400,
      resolve:({draft})=>!draft?[]:[
        {
          id:'copy-id',
          label:sessionsText('menu.copyId'),
          tip:sessionsText('menu.copyId'),
          dividerBefore:true,
          run:()=>{
            boundApi?.copyText?.(draft.id)
            boundApi?.showToast?.(sessionsText('toast.copiedSessionId',{id:draft.id}))
          },
        },
        {
          id:'export-md',
          label:sessionsText('menu.exportMd'),
          tip:sessionsText('menu.exportMd'),
          run:()=>void boundApi?.exportMarkdown?.(draft.id).then(md=>{
            if(!md)return
            boundApi?.copyText?.(md)
            boundApi?.openPreviewModal?.(`${draft.title}.md`,md)
          }),
        },
      ],
    }),
    workbench.menuRegistry.register({
      id:'sessions.archive',
      order:800,
      resolve:({draft})=>{
        if(!draft)return []
        const lbl=draft.archived?sessionsText('menu.restoreFromArchive'):sessionsText('menu.archive')
        return [{
          id:'archive',
          label:lbl,
          tip:lbl,
          dividerBefore:true,
          run:()=>{
            const nextArchived=!draft.archived
            boundApi?.setArchived?.(draft.id,nextArchived)
            boundApi?.showToast?.(sessionsText(nextArchived?'toast.archived':'toast.restoredToList'))
          },
        }]
      },
    }),
    workbench.menuRegistry.register({
      id:'sessions.delete',
      order:900,
      resolve:({draft})=>!draft?[]:[{
        id:'delete',
        label:sessionsText('menu.delete'),
        tip:sessionsText('menu.delete'),
        danger:true,
        run:()=>openDeleteSessionDialog(boundApi,draft),
      }],
    }),
  ]

  // 2. Register Project Workspace Picker into `workbench.composerRegistry` (`meta-left`)
  const disposeComposer=workbench.composerRegistry.register({
    id:'sessions.workspace-picker',
    slot:'meta-left',
    order:100,
    render({doc:d,state,popoverOpen,togglePopover,closePopover}){
      const draft=state.activeDraft
      if(!draft)return null
      const boundProj=draft.projectId
        ?(state.projects||[]).find(p=>p.id===draft.projectId)
        :state.workspace
      const wsAnchor=el(d,'div','popover-anchor')
      const wsTrigger=el(d,'button',`sessions-ws-picker-btn${popoverOpen?' is-active':''}`)
      wsTrigger.type='button'
      wsTrigger.title=boundProj
        ?sessionsText('ws.btnTipBound',{name:boundProj.name,path:boundProj.path})
        :sessionsText('ws.btnTipUnbound')
      wsTrigger.setAttribute('aria-expanded',String(Boolean(popoverOpen)))
      wsTrigger.append(
        icon(d,'folder','conv-icon pill-lead-icon'),
        el(d,'span',undefined,boundProj?boundProj.name:sessionsText('ws.pickLabel')),
        icon(d,'chevronDown','conv-icon pill-chevron'),
      )
      wsTrigger.addEventListener('click',ev=>{
        ev.stopPropagation()
        closeLocalMenus()
        togglePopover(wsTrigger)
      })
      wsAnchor.append(wsTrigger)

      if(popoverOpen){
        const pop=el(d,'div','conv-popover')
        pop.setAttribute('role','menu')
        pop.setAttribute('aria-label',sessionsText('ws.heading'))
        attachRovingNav(d,pop,'button:not(:disabled)')
        pop.append(el(d,'div','popover-heading',sessionsText('ws.heading')))

        const noneOpt=el(d,'button',`popover-option${!draft.projectId?' is-selected':''}`)
        noneOpt.type='button'
        noneOpt.title=sessionsText('ws.noneTip')
        noneOpt.append(el(d,'strong',undefined,sessionsText('ws.none')))
        noneOpt.addEventListener('click',()=>{
          closePopover({restoreFocus:false})
          boundApi?.moveToProject?.(draft.id,undefined)
        })
        pop.append(noneOpt)

        for(const proj of (state.projects||[]).filter(p=>!p.archived)){
          const active=draft.projectId===proj.id
          const b=el(d,'button',`popover-option${active?' is-selected':''}`)
          b.type='button'
          b.title=`${proj.name} (${proj.path})`
          const rowTop=el(d,'span','popover-opt-top')
          rowTop.append(el(d,'strong',undefined,proj.name))
          if(active)rowTop.append(icon(d,'check','conv-icon opt-check'))
          b.append(rowTop,el(d,'span',undefined,proj.path))
          b.addEventListener('click',()=>{
            closePopover({restoreFocus:false})
            boundApi?.moveToProject?.(draft.id,proj.id)
            void boundApi?.openProject?.(proj.id)
          })
          pop.append(b)
        }

        pop.append(el(d,'div','popover-divider'))
        const addWsOpt=el(d,'button','popover-option')
        addWsOpt.type='button'
        addWsOpt.title=sessionsText('ws.addTip')
        addWsOpt.append(el(d,'strong',undefined,sessionsText('ws.add')))
        addWsOpt.addEventListener('click',()=>{
          closePopover({restoreFocus:false})
          openAddProjectDialog(boundApi,wsTrigger)
        })
        pop.append(addWsOpt)
        wsAnchor.append(pop)
      }
      return wsAnchor
    },
  })

  // 3. Register Session Manager Sidebar & Archive/Pending Subviews
  const sessionManagerProvider={
    id:SESSIONS_PACKAGE,
    bind(api){boundApi=api},
    getRenderKey:()=>`${local.searchValue.trim()}:${local.inlineRenameId}:${local.openRowMenuId}:${local.openRowMenuDropup?1:0}:${local.openProjectMenuId}:${[...local.collapsedProjects].sort().join(',')}:${[...local.expandedWatermarks].sort().join(',')}`,
    isInlineEditing:()=>Boolean(local.inlineRenameId),
    onOutsideClick(target){
      if(
        target.closest?.('.conv-context-menu')||
        target.closest?.('.sessions-row-more-btn')||
        target.closest?.('.sessions-proj-more-btn')
      )return
      closeLocalMenus()
    },
    handleEscape(){
      if(local.inlineRenameId){
        local.inlineRenameId=''
        boundApi?.rerender?.()
        return true
      }
      if(local.openRowMenuId||local.openProjectMenuId){
        closeLocalMenus({restoreFocus:true})
        return true
      }
      return false
    },
    closeMenus:opts=>closeLocalMenus(opts),
    subviewTitle(subview){
      return sessionsText(subview==='archive'?'subview.crumbArchive':'subview.crumbPending')
    },
    renderSidebar({doc:d,container,state,api}){
      boundApi=api
      const sh=ensureSidebarDom(d)
      if(container.firstChild!==sh.aside)container.replaceChildren(sh.aside)
      sh.aside.setAttribute('aria-label',sessionsText('sidebar.aria'))
      sh.newBtn.title=sessionsText('sidebar.newTaskTip')
      sh.newText.textContent=sessionsText('sidebar.newTask')
      sh.searchInput.placeholder=sessionsText('sidebar.searchPlaceholder')
      sh.searchInput.title=sessionsText('sidebar.searchTip')
      sh.searchInput.setAttribute('aria-label',sessionsText('sidebar.searchAria'))
      sh.clearBtn.title=sessionsText('sidebar.searchClearTip')
      sh.clearBtn.setAttribute('aria-label',sessionsText('sidebar.searchClearTip'))

      const subview=api.getSubview()
      const attentionItems=collectAttentionItems(state)
      sh.attentionSlot.replaceChildren()
      if(attentionItems.length>0){
        const attBtn=el(d,'button',`sessions-attention-btn${subview==='pending'?' is-active':''}`)
        attBtn.type='button'
        attBtn.title=sessionsText('sidebar.attentionTip',{count:attentionItems.length})
        const left=el(d,'span','sessions-attention-left')
        left.append(icon(d,'shield','conv-icon sessions-attention-icon'),el(d,'span',undefined,sessionsText('sidebar.attention')))
        attBtn.append(left,el(d,'span','sessions-attention-badge',String(attentionItems.length)))
        attBtn.addEventListener('click',()=>api.setSubview(subview==='pending'?'conversation':'pending'))
        sh.attentionSlot.append(attBtn)
      }

      const prevScrollTop=sh.scroll.scrollTop
      sh.scroll.replaceChildren()
      if(local.searchValue.trim()){
        const sec=el(d,'section','sessions-section')
        const head=el(d,'div','sessions-sec-head')
        head.append(el(d,'span','sessions-sec-title',sessionsText('sidebar.searchSection')))
        sec.append(head)
        const sPage=state.catalogs.search
        if(sPage.items.length===0&&!sPage.error&&!sPage.loading){
          sec.append(el(d,'p','sessions-hint',sessionsText('sidebar.searchEmpty')))
        }else if(sPage.items.length>0){
          const list=el(d,'div','sessions-list')
          for(const item of sPage.items)list.append(buildSessionRow(d,item,state,api,sh.scroll))
          sec.append(list)
        }
        const pager=buildCatalogPager(d,'search',sPage,api)
        if(pager)sec.append(pager)
        sh.scroll.append(sec)
      }else{
        const pinnedItems=state.catalogs.pinned.items
        const visibleNavItems=state.catalogs.navigation.items
        const unsavedActive=state.activeDraft&&String(state.activeDraft.id).startsWith('unsaved-')?state.activeDraft:null

        const pinnedSec=el(d,'section','sessions-section')
        const pinHead=el(d,'div','sessions-sec-head')
        pinHead.append(el(d,'span','sessions-sec-title',sessionsText('sidebar.pinnedSection')))
        pinnedSec.append(pinHead)
        if(pinnedItems.length===0&&!state.catalogs.pinned.error){
          pinnedSec.append(el(d,'p','sessions-hint',sessionsText('sidebar.pinnedEmpty')))
        }else if(pinnedItems.length>0){
          const list=el(d,'div','sessions-list')
          for(const item of pinnedItems)list.append(buildSessionRow(d,item,state,api,sh.scroll))
          pinnedSec.append(list)
        }
        const pinnedPager=buildCatalogPager(d,'pinned',state.catalogs.pinned,api)
        if(pinnedPager)pinnedSec.append(pinnedPager)
        sh.scroll.append(pinnedSec)

        const activeDraft=state.activeDraft
        const isSelectedVisible=!activeDraft||String(activeDraft.id).startsWith('unsaved-')||
          pinnedItems.some(i=>i.id===activeDraft.id)||visibleNavItems.some(i=>i.id===activeDraft.id)
        if(activeDraft&&!isSelectedVisible&&!activeDraft.archived){
          const outSec=el(d,'section','sessions-section')
          const h=el(d,'div','sessions-sec-head')
          h.append(el(d,'span','sessions-sec-title',sessionsText('sidebar.activeOutside')))
          outSec.append(h,buildSessionRow(d,activeDraft,state,api,sh.scroll))
          sh.scroll.append(outSec)
        }

        const retainedOutside=(state.retainedDrafts||[]).filter(dr=>
          dr.id!==activeDraft?.id&&!String(dr.id).startsWith('unsaved-')&&
          !pinnedItems.some(i=>i.id===dr.id)&&!visibleNavItems.some(i=>i.id===dr.id)
        )
        if(retainedOutside.length>0){
          const retSec=el(d,'section','sessions-section')
          const h=el(d,'div','sessions-sec-head')
          h.append(el(d,'span','sessions-sec-title',sessionsText('sidebar.retainedOutside')))
          const list=el(d,'div','sessions-list')
          for(const item of retainedOutside)list.append(buildSessionRow(d,item,state,api,sh.scroll))
          retSec.append(h,list)
          sh.scroll.append(retSec)
        }

        const navItems=[...(unsavedActive?[unsavedActive]:[]),...visibleNavItems]
        const activeProjects=(state.projects||[]).filter(p=>!p.archived)
        const suffixMap=computeProjectPathSuffixes(activeProjects)
        const groupMode=api.getSidebarGroupBy?.()||'project'

        const modeRow=el(d,'div','sessions-group-switch')
        for(const [mKey,lblKey,tipKey] of [
          ['project','sidebar.groupProject','sidebar.groupProjectTip'],
          ['time','sidebar.groupTime','sidebar.groupTimeTip'],
        ]){
          const mBtn=el(d,'button',`sessions-group-btn${groupMode===mKey?' is-active':''}`,sessionsText(lblKey))
          mBtn.type='button'
          mBtn.title=sessionsText(tipKey)
          mBtn.addEventListener('click',()=>api.setSidebarGroupBy?.(mKey))
          modeRow.append(mBtn)
        }
        sh.scroll.append(modeRow)

        if(groupMode==='time'){
          const buckets={today:[],yesterday:[],week:[],month:[],older:[]}
          for(const item of navItems){
            const bKey=classifySessionTimeBucket(item.updatedAt)
            ;(buckets[bKey]||buckets.older).push(item)
          }
          for(const bKey of ['today','yesterday','week','month','older']){
            const bItems=buckets[bKey]
            if(!bItems.length)continue
            const bSec=el(d,'section','sessions-section')
            const bHead=el(d,'div','sessions-sec-head')
            bHead.append(el(d,'span','sessions-sec-title',sessionsText(`mgr.bucket.${bKey}`)))
            bSec.append(bHead)
            const list=el(d,'div','sessions-list')
            for(const item of bItems)list.append(buildSessionRow(d,item,state,api,sh.scroll))
            bSec.append(list)
            sh.scroll.append(bSec)
          }
          const navPager=buildCatalogPager(d,'navigation',state.catalogs.navigation,api)
          if(navPager)sh.scroll.append(navPager)
        }else{
        const projSec=el(d,'section','sessions-section')
        const projHead=el(d,'div','sessions-sec-head')
        projHead.append(el(d,'span','sessions-sec-title',sessionsText('sidebar.projectsSection')))
        const addProjBtn=el(d,'button','sessions-sec-icon-btn')
        addProjBtn.type='button'
        addProjBtn.title=sessionsText('sidebar.addProjectTip')
        addProjBtn.setAttribute('aria-label',sessionsText('sidebar.addProjectTip'))
        addProjBtn.append(icon(d,'plus'))
        addProjBtn.addEventListener('click',()=>openAddProjectDialog(api,addProjBtn))
        projHead.append(addProjBtn)
        projSec.append(projHead)

        if(activeProjects.length===0){
          projSec.append(el(d,'p','sessions-hint',sessionsText('sidebar.projectsEmpty')))
        }else{
          const projList=el(d,'div','sessions-proj-groups')
          for(const proj of activeProjects){
            const collapsed=local.collapsedProjects.has(proj.id)
            const isCurrentWs=state.workspace?.projectId===proj.id
            const projTasks=navItems.filter(it=>it.projectId===proj.id)
            const isProjMenuOpen=local.openProjectMenuId===proj.id
            const pathSuffix=proj.pathSuffix||suffixMap.get(proj.id)||''

            const group=el(d,'div',`sessions-proj-group${collapsed?' is-collapsed':''}`)
            const pRow=el(d,'div',`sessions-proj-row${isCurrentWs?' is-active-ws':''}${isProjMenuOpen?' is-menu-open':''}`)

            const toggleBtn=el(d,'button','sessions-proj-toggle')
            toggleBtn.type='button'
            toggleBtn.title=sessionsText('sidebar.projectToggleTip',{name:proj.name,path:proj.path})
            toggleBtn.setAttribute('aria-expanded',String(!collapsed))
            const iconSlot=el(d,'span','sessions-proj-icon-slot')
            iconSlot.append(
              icon(d,'folder','conv-icon sessions-proj-folder'),
              icon(d,collapsed?'chevronRight':'chevronDown','conv-icon sessions-proj-chevron'),
            )
            toggleBtn.append(iconSlot,el(d,'span','sessions-proj-name',proj.name))
            if(pathSuffix)toggleBtn.append(el(d,'span','ses-mgr-path-suffix',pathSuffix))
            if(isCurrentWs)toggleBtn.append(el(d,'span','sessions-proj-badge',sessionsText('sidebar.projectActiveBadge')))
            toggleBtn.addEventListener('click',()=>{
              if(collapsed)local.collapsedProjects.delete(proj.id)
              else local.collapsedProjects.add(proj.id)
              api.rerender()
            })

            const pActions=el(d,'span','sessions-proj-actions')
            const newInProjBtn=el(d,'button','sessions-proj-icon-btn')
            newInProjBtn.type='button'
            newInProjBtn.title=sessionsText('sidebar.newInProjectTip',{name:proj.name})
            newInProjBtn.setAttribute('aria-label',newInProjBtn.title)
            newInProjBtn.append(icon(d,'plus'))
            newInProjBtn.addEventListener('click',ev=>{
              ev.stopPropagation()
              local.collapsedProjects.delete(proj.id)
              api.openHomeNewTask({projectId:proj.id})
            })

            const pMoreBtn=el(d,'button','sessions-proj-icon-btn sessions-proj-more-btn')
            pMoreBtn.type='button'
            pMoreBtn.title=sessionsText('sidebar.projectMoreTip',{name:proj.name})
            pMoreBtn.setAttribute('aria-label',pMoreBtn.title)
            pMoreBtn.setAttribute('aria-expanded',String(isProjMenuOpen))
            pMoreBtn.append(icon(d,'more'))
            pMoreBtn.addEventListener('click',ev=>{
              ev.stopPropagation()
              if(isProjMenuOpen){closeLocalMenus({restoreFocus:true});return}
              api.closeWorkbenchMenus?.({restoreFocus:false})
              local.lastTrigger=pMoreBtn
              local.openProjectMenuId=proj.id
              local.openRowMenuId=''
              api.rerender()
            })
            pActions.append(newInProjBtn,pMoreBtn)
            pRow.append(toggleBtn,pActions)

            if(isProjMenuOpen){
              pRow.append(buildMenuNode(d,[
                {
                  label:sessionsText(isCurrentWs?'sidebar.projMenu.alreadyActive':'sidebar.projMenu.setActive'),
                  run:()=>void api.openProject(proj.id),
                },
                {
                  label:sessionsText('sidebar.projMenu.newTask'),
                  run:()=>{local.collapsedProjects.delete(proj.id);api.openHomeNewTask({projectId:proj.id})},
                },
                {
                  label:sessionsText('sidebar.projMenu.rename'),
                  run:()=>openRenameProjectDialog(api,proj,pMoreBtn),
                },
                {
                  label:sessionsText('sidebar.projMenu.copyPath'),
                  dividerBefore:true,
                  run:()=>{api.copyText(proj.path);api.showToast(sessionsText('toast.copiedPath',{path:proj.path}))},
                },
              ],{onClose:()=>{local.openProjectMenuId=''}}))
            }
            group.append(pRow)

            if(!collapsed){
              const nested=el(d,'div','sessions-proj-tasks')
              if(projTasks.length===0){
                nested.append(el(d,'p','sessions-proj-empty',sessionsText('sidebar.projectTasksEmpty')))
              }else{
                const wmOpen=local.expandedWatermarks.has(proj.id)
                const visibleTasks=wmOpen||projTasks.length<=5
                  ?projTasks
                  :projTasks.filter((t,idx)=>idx<5||t.id===state.selectedId||rowStatusTone(t,state.activeTimeline,t.id===state.selectedId)!=='idle')
                const hiddenCount=projTasks.length-visibleTasks.length
                for(const task of visibleTasks)nested.append(buildSessionRow(d,task,state,api,sh.scroll))
                if(hiddenCount>0||(wmOpen&&projTasks.length>5)){
                  const wmBtn=el(d,'button','sessions-more-proj-btn',wmOpen?sessionsText('sidebar.showLessProj'):sessionsText('sidebar.showMoreProj',{count:hiddenCount}))
                  wmBtn.type='button'
                  wmBtn.title=wmOpen?sessionsText('sidebar.showLessProjTip'):sessionsText('sidebar.showMoreProjTip',{count:hiddenCount})
                  wmBtn.addEventListener('click',()=>{
                    if(wmOpen)local.expandedWatermarks.delete(proj.id)
                    else local.expandedWatermarks.add(proj.id)
                    api.rerender()
                  })
                  nested.append(wmBtn)
                }
              }
              group.append(nested)
            }
            projList.append(group)
          }
          projSec.append(projList)
        }
        sh.scroll.append(projSec)

        const projectIds=new Set(activeProjects.map(p=>p.id))
        const recentTasks=navItems.filter(it=>!it.projectId||!projectIds.has(it.projectId))
        const recentSec=el(d,'section','sessions-section')
        const recHead=el(d,'div','sessions-sec-head')
        recHead.append(el(d,'span','sessions-sec-title',sessionsText('sidebar.recentSection')))
        recentSec.append(recHead)
        if(recentTasks.length===0&&!state.catalogs.navigation.error){
          recentSec.append(el(d,'p','sessions-hint',sessionsText('sidebar.recentEmpty')))
        }else if(recentTasks.length>0){
          const list=el(d,'div','sessions-list')
          for(const item of recentTasks)list.append(buildSessionRow(d,item,state,api,sh.scroll))
          recentSec.append(list)
        }
        const navPager=buildCatalogPager(d,'navigation',state.catalogs.navigation,api)
        if(navPager)recentSec.append(navPager)
        sh.scroll.append(recentSec)
        }
      }

      sh.foot.replaceChildren()
      const extBtn=el(d,'button','sessions-foot-btn')
      extBtn.type='button'
      extBtn.title=sessionsText('sidebar.extBtnTip')
      const extLeft=el(d,'span','sessions-foot-left')
      extLeft.append(icon(d,'folder'),el(d,'span',undefined,sessionsText('sidebar.extBtn')))
      extBtn.append(extLeft)
      extBtn.addEventListener('click',()=>openExternalSessionsDialog(api,extBtn))
      sh.foot.append(extBtn)
      const archCount=state.catalogs.archive.items.length
      const archBtn=el(d,'button',`sessions-foot-btn${subview==='archive'?' is-active':''}`)
      archBtn.type='button'
      archBtn.title=sessionsText('sidebar.archivedEntryTip')
      const archLeft=el(d,'span','sessions-foot-left')
      archLeft.append(icon(d,'archive'),el(d,'span',undefined,sessionsText('sidebar.archivedEntry')))
      archBtn.append(archLeft)
      if(archCount>0)archBtn.append(el(d,'span','sessions-foot-count',archCount+(state.catalogs.archive.nextCursor?'+':'')))
      archBtn.addEventListener('click',()=>api.setSubview(subview==='archive'?'conversation':'archive'))
      sh.foot.append(archBtn)
      sh.scroll.scrollTop=prevScrollTop
    },
    renderSubview({doc:d,subview,state,api}){
      boundApi=api
      const isPending=subview==='pending'
      const wrap=el(d,'div','conv-subview')
      const inner=el(d,'div','conv-subview-inner')
      const head=el(d,'div','subview-header')
      const titleBlock=el(d,'div')
      titleBlock.append(
        el(d,'div','subview-eyebrow',sessionsText(isPending?'subview.pendingEyebrow':'subview.archiveEyebrow')),
        el(d,'h2','subview-title',sessionsText(isPending?'subview.pendingTitle':'subview.archiveTitle')),
        el(d,'p','subview-desc',sessionsText(isPending?'subview.pendingDesc':'subview.archiveDesc')),
      )
      const backBtn=el(d,'button','subview-back-btn',sessionsText('subview.back'))
      backBtn.type='button'
      backBtn.title=sessionsText('subview.backTip')
      backBtn.addEventListener('click',()=>api.setSubview('conversation'))
      head.append(titleBlock,backBtn)
      inner.append(head)

      if(isPending){
        const items=collectAttentionItems(state)
        if(items.length===0){
          inner.append(el(d,'div','subview-empty',sessionsText('subview.pendingEmpty')))
        }else{
          const list=el(d,'div','archive-card-list')
          for(const item of items){
            const row=el(d,'div','archive-card')
            const info=el(d,'div','archive-info')
            const label=rowTrailingText(item,state.activeTimeline,state.selectedId===item.id)
            info.append(
              el(d,'strong','archive-title',item.title),
              el(d,'span','archive-meta',sessionsText('subview.statusMeta',{label})),
            )
            const openBtn=el(d,'button','subview-action-btn is-primary',sessionsText('subview.goHandle'))
            openBtn.type='button'
            openBtn.title=sessionsText('subview.goHandleTip',{title:item.title})
            openBtn.addEventListener('click',()=>void api.selectSession(item.id))
            row.append(info,openBtn)
            list.append(row)
          }
          inner.append(list)
        }
      }else{
        const items=state.catalogs.archive.items
        if(items.length===0&&!state.catalogs.archive.error){
          inner.append(el(d,'div','subview-empty',sessionsText('subview.archiveEmpty')))
        }else if(items.length>0){
          const list=el(d,'div','archive-card-list')
          for(const item of items){
            const row=el(d,'div','archive-card')
            const info=el(d,'div','archive-info')
            info.append(
              el(d,'strong','archive-title',item.title),
              el(d,'span','archive-meta',sessionsText('subview.updatedAt',{time:formatRelTime(item.updatedAt)})),
            )
            const acts=el(d,'div','archive-actions')
            const restoreBtn=el(d,'button','subview-action-btn',sessionsText('subview.restore'))
            restoreBtn.type='button'
            restoreBtn.title=sessionsText('subview.restoreTip',{title:item.title})
            restoreBtn.addEventListener('click',()=>{
              api.setArchived(item.id,false)
              api.showToast(sessionsText('toast.restoredTitle',{title:item.title}))
            })
            const delBtn=el(d,'button','subview-action-btn is-danger',sessionsText('subview.delete'))
            delBtn.type='button'
            delBtn.title=sessionsText('subview.deleteTip',{title:item.title})
            delBtn.addEventListener('click',()=>openDeleteSessionDialog(api,item,delBtn))
            acts.append(restoreBtn,delBtn)
            row.append(info,acts)
            list.append(row)
          }
          inner.append(list)
        }
        const pager=buildCatalogPager(d,'archive',state.catalogs.archive,api)
        if(pager)inner.append(pager)
      }
      wrap.append(inner)
      return wrap
    },
  }

  const disposeManager=typeof workbench.registerSessionManager==='function'
    ?workbench.registerSessionManager(sessionManagerProvider)
    :()=>{}
  const unsubLocale=subscribeSessionsLocale(()=>boundApi?.rerender?.())

  return ()=>{
    clearTimeout(local.searchTimer)
    unsubLocale()
    disposeManager()
    disposeComposer()
    for(const fn of disposeMenus)fn()
    styleEl?.remove()
    boundApi=null
  }
}

export default {
  packageId:SESSIONS_PACKAGE,
  hostContributions:sessionsHostContributions,
  pageContributions:sessionsPageContributions,
  registerSessionsPlugin,
  mountSessionsPlugin,
}
