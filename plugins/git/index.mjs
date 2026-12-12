import {HOST_CONTRIBUTION,admitHostContribution} from '../sdk/host-contribution.mjs'
import {PAGE_CONTRACT_VERSION} from '../sdk/plugin-page-contracts.mjs'

export const GIT_PACKAGE='shiqi.git'

export const GIT_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'pkg.panelTitle':'Git 版本管理',
  'pkg.panelBody':'提供仓库工作区与暂存区变更管理、逐行 Diff 检视、提交（Commit）、分支与并行 Worktree 管理及交互式 SVG 提交分支图谱；优先协同 Git 基础环境插件并在未安装时自动兼容系统 Git。',
  'pkg.railTitle':'Git 版本管理',
  'pkg.cmdOpen':'打开 Git 版本管理',
  'page.panelTitle':'Git 版本管理',

  'ui.aria':'Git 版本管理工作台',
  'ui.repoPlaceholder':'输入本地仓库或文件夹路径，例如 G:\\Trae AI\\17OS',
  'ui.repoInputTip':'输入本地文件夹路径后按回车或点击「打开目录」加载仓库',
  'ui.openRepo':'打开目录',
  'ui.openRepoTip':'加载并设为当前活动的 Git 仓库目录',
  'ui.repoSelectTip':'切换已登记或来自项目工作区的本地仓库目录',
  'ui.refresh':'刷新',
  'ui.refreshTip':'重新读取当前仓库状态、分支与提交历史',
  'ui.envBadgeManaged':'受管 Git ({version})',
  'ui.envBadgeSystem':'系统 Git ({version})',
  'ui.envBadgeTip':'当前由 {source} 提供底层 Git 执行能力',

  'tab.changes':'变更与提交',
  'tab.changesTip':'查看工作区与暂存区变更文件、逐行 Diff 并创建提交',
  'tab.graph':'提交分支图谱',
  'tab.graphTip':'查看交互式 DAG 提交拓扑分支图谱与任意历史提交详情',
  'tab.branches':'分支与 Worktree',
  'tab.branchesTip':'管理本地/远程分支、并行 Git Worktree 与临时储藏（Stash）',

  'sync.fetch':'抓取',
  'sync.fetchTip':'执行 git fetch 更新远端分支引用状态',
  'sync.pull':'拉取',
  'sync.pullCount':'拉取 ↓{count}',
  'sync.pullTip':'从上游远端分支拉取最新提交（git pull）',
  'sync.push':'推送',
  'sync.pushCount':'推送 ↑{count}',
  'sync.pushTip':'将本地提交推送至远端分支（无上游时自动绑定 -u origin）',
  'sync.noRemoteDisabledTip':'当前仓库尚未配置远端地址（origin）',

  'empty.noRepoTitle':'选择一个本地工程目录开始版本管理',
  'empty.noRepoDesc':'可在上方直接输入任意本地目录路径，或启用「对话管理」插件自动同步项目工作区目录。',
  'empty.notGitTitle':'当前目录尚未初始化 Git 仓库',
  'empty.notGitDesc':'路径：{path}。你可以直接在此初始化一个新的 Git 仓库。',
  'empty.initBtn':'初始化 Git 仓库 (git init)',
  'empty.initBtnTip':'在该目录下执行 git init 初始化新仓库',
  'empty.cleanTitle':'工作区干净，暂无未提交变更',
  'empty.cleanDesc':'所有跟踪文件均与当前 HEAD 一致，可切换至「提交分支图谱」浏览提交历史。',

  'sec.conflicts':'合并冲突 ({count})',
  'sec.staged':'暂存的更改 ({count})',
  'sec.worktree':'工作区更改 ({count})',
  'sec.stageAll':'全部暂存',
  'sec.stageAllTip':'将工作区所有修改与新增文件加入暂存区',
  'sec.unstageAll':'全部取消暂存',
  'sec.unstageAllTip':'将暂存区所有文件撤回工作区（保留文件内容修改）',
  'file.stage':'+',
  'file.stageTip':'暂存文件：{path}',
  'file.unstage':'−',
  'file.unstageTip':'取消暂存文件：{path}',
  'file.discard':'↺',
  'file.discardTip':'放弃此文件的工作区未提交修改：{path}',
  'file.discardConfirm':'确认放弃修改',
  'file.discardConfirmTip':'再次点击确认永久丢弃「{path}」的未暂存更改',
  'file.inspectTip':'点击在右侧查看 {path} 的逐行变更比对',
  'file.renamedFrom':'原路径：{from}',

  'commit.placeholder':'输入本次提交说明（必填，Ctrl+Enter 快捷提交）…',
  'commit.inputTip':'填写清晰的 Git Commit 提交摘要与详细说明',
  'commit.amend':'修订上次提交 (Amend)',
  'commit.amendTip':'勾选后使用 --amend 将当前暂存修改合并入上一次提交',
  'commit.submit':'提交暂存 ({count})',
  'commit.submitAmend':'修订提交',
  'commit.submitTip':'将当前暂存区的更改正式写入本地 Git 历史',
  'commit.disabledNoStagedTip':'请先至少暂存 1 个更改文件（或勾选修订上次提交）',
  'commit.disabledNoMsgTip':'请先输入非空的提交说明文本',

  'diff.selectPrompt':'在左侧点选任意变更文件即可查看逐行 Diff',
  'diff.binary':'此文件为二进制文件，不展示文本逐行差异。',
  'diff.empty':'暂无可显示的文本差异（可能仅权限或空文件变更）。',
  'diff.truncated':'差异内容较大，已安全截断仅展示前 {lines} 行以保证流畅度。',
  'diff.scopeStaged':'暂存区 Diff',
  'diff.scopeWorktree':'工作区 Diff',

  'graph.empty':'当前仓库尚无任何历史提交（Unborn HEAD）。',
  'graph.zoomIn':'放大',
  'graph.zoomInTip':'放大分支拓扑图画布',
  'graph.zoomOut':'缩小',
  'graph.zoomOutTip':'缩小分支拓扑图画布',
  'graph.zoomReset':'重置视图',
  'graph.zoomResetTip':'恢复 100% 缩放并回到顶部最新提交',
  'graph.mainlineBadge':'主干',
  'graph.mergeBadge':'合并',
  'graph.nodeTip':'{shortHash} · {subject}（作者：{author}，点击查看该次提交详情）',
  'graph.detailHeading':'提交详情',
  'graph.detailSelect':'点击左侧拓扑图中的任意提交节点查看完整元数据与变更文件',
  'graph.detailHash':'提交哈希',
  'graph.detailCopyHash':'复制哈希',
  'graph.detailCopyHashTip':'复制完整 40 位提交 SHA 哈希值',
  'graph.detailAuthor':'作者',
  'graph.detailDate':'提交时间',
  'graph.detailParents':'父提交',
  'graph.detailStats':'变更统计：{files} 个文件 · +{add} / −{del}',
  'graph.detailFiles':'涉及文件 ({count})',

  'branch.currentLabel':'当前分支：',
  'branch.detached':'游离 HEAD ({hash})',
  'branch.newPlaceholder':'输入新分支名称，例如 feat/agent-hub',
  'branch.newInputTip':'输入符合 Git 规范的新分支名称',
  'branch.createBtn':'新建并切换分支',
  'branch.createBtnTip':'基于当前 HEAD 创建新分支并立即切换过去',
  'branch.localHeading':'本地分支 ({count})',
  'branch.remoteHeading':'远端跟踪分支 ({count})',
  'branch.checkout':'切换',
  'branch.checkoutTip':'切换到分支「{name}」',
  'branch.currentTag':'当前所在',

  'wt.heading':'并行工作树 (Git Worktrees · 支持多 Agent 隔离并行开发)',
  'wt.newBranchPlaceholder':'输入新 Worktree 分支名，例如 agent/fix-auth',
  'wt.newInputTip':'将自动在同级 worktrees 目录下创建独立隔离工作树',
  'wt.createBtn':'派生独立 Worktree',
  'wt.createBtnTip':'执行 git worktree add 创建互不干扰的并行工作目录',
  'wt.openAsRepo':'设为当前视图',
  'wt.openAsRepoTip':'在当前 Git 面板中直接打开并检视该 Worktree 目录：{path}',
  'wt.remove':'移除',
  'wt.removeTip':'安全移除该链接 Worktree：{path}',
  'wt.primaryTag':'主工作树',

  'stash.heading':'临时储藏箱 (Git Stash)',
  'stash.notePlaceholder':'可选储藏备注…',
  'stash.noteInputTip':'输入储藏说明以便后续区分恢复',
  'stash.pushBtn':'储藏当前更改',
  'stash.pushBtnTip':'将当前未提交修改压入 Git Stash 储藏栈（含未跟踪文件 -u）',
  'stash.popBtn':'弹出恢复',
  'stash.popBtnTip':'恢复并移除此条储藏记录：{ref}',
  'stash.empty':'当前没有储藏记录。',

  'toast.repoOpened':'已加载目录：{path}',
  'toast.inited':'Git 仓库初始化完成',
  'toast.staged':'已更新暂存区',
  'toast.discarded':'已放弃所选文件更改',
  'toast.committed':'提交成功：{summary}',
  'toast.fetched':'远端引用抓取完成',
  'toast.pulled':'拉取更新完成',
  'toast.pushed':'推送远端完成',
  'toast.branchSwitched':'已切换至分支：{name}',
  'toast.worktreeCreated':'已创建独立 Worktree：{path}',
  'toast.worktreeRemoved':'已移除 Worktree',
  'toast.stashSaved':'已储藏当前工作区更改',
  'toast.stashPopped':'已恢复储藏更改',
  'toast.copied':'已复制到剪贴板',
  'err.invalidPath':'文件路径不合法或超出了当前仓库根目录边界。',
  'err.invalidBranch':'分支名称不合法。',
  'err.commitEmpty':'提交说明不能为空。',
})

let activeLocale={...GIT_LOCALE_ZH_CN}
const localeListeners=new Set()

export function gitText(key,vars){
  const template=Object.hasOwn(activeLocale,key)?activeLocale[key]:(GIT_LOCALE_ZH_CN[key]??key)
  if(!vars)return template
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g,(m,k)=>Object.hasOwn(vars,k)?String(vars[k]):m)
}

export function setGitLocale(overrides={}){
  activeLocale={...GIT_LOCALE_ZH_CN,...(overrides||{})}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function resetGitLocale(){
  activeLocale={...GIT_LOCALE_ZH_CN}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function subscribeGitLocale(listener){
  if(typeof listener!=='function')return ()=>{}
  localeListeners.add(listener)
  return ()=>localeListeners.delete(listener)
}

export function gitHostContributions(packageId=GIT_PACKAGE){
  const raw=[
    {
      contract:HOST_CONTRIBUTION,
      id:'git.panel',
      family:'view',
      point:'panel',
      scope:'user',
      required:true,
      permissions:['process.spawn','workspace.read','workspace.write'],
    },
    {
      contract:HOST_CONTRIBUTION,
      id:'git.open',
      family:'action',
      point:'command',
      scope:'user',
      required:false,
      permissions:[],
    },
  ]
  const contributions=raw.map(item=>{
    const res=admitHostContribution(item,()=>true)
    if(res.status!=='supported')throw Error(`invalid git contribution: ${item.id}`)
    return res.declaration
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions,
  }
}

export function gitPageContributions(packageId=GIT_PACKAGE){
  return Object.freeze([
    Object.freeze({
      contractVersion:PAGE_CONTRACT_VERSION,
      id:'git.panel',
      kind:'workspace-page',
      slot:'main',
      scope:'user',
      title:gitText('page.panelTitle'),
      order:180,
      packageId,
      requiresCapabilities:Object.freeze(['process.spawn']),
      settingsKeys:Object.freeze([]),
    }),
  ])
}

export function registerGitPlugin(registry,packageId=GIT_PACKAGE){
  registry.register(packageId,gitPageContributions(packageId))
  return ()=>registry.unregister(packageId)
}
