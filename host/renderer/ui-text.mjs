// 十七°OS 宿主壳层集中界面语言字典（禁止在组件逻辑中散落硬编码语种文案，便于后续多语言插件无缝接管）
export const SHELL_LOCALE_ZH_CN=Object.freeze({
  'skin.default.label':'宣纸暖白（系统内置）',
  'skin.default.short':'宣纸暖白',
  'skin.default.restored':'已恢复系统内置宣纸暖白外观',
  'skin.switched':'已切换为「{label}」',
  'skin.savedHighContrast':'已保存选择，增强对比度期间使用默认外观',
  'skin.applyFailed':'未能应用所选皮肤',
  'skin.builtinPackageId':'shiqi.skin.warm',
  'skin.modeAuto':'自动',
  'plugin.loading':'正在加载已验签插件界面…',
  'plugin.loadFailed':'暂时无法打开该插件界面。',
  'plugin.revoked':'该插件已停用或卸载。',

  'slot.groupAria':'首页工作台分栏开关',
  'slot.leftExpandTip':'展开对话管理左栏',
  'slot.leftCollapseTip':'收起对话管理左栏',
  'slot.bottomExpandTip':'打开首页底栏面板',
  'slot.bottomCollapseTip':'收起首页底栏面板',
  'slot.rightExpandTip':'打开首页右栏面板',
  'slot.rightCollapseTip':'收起首页右栏面板',

  'dock.tabsAria':'主界面标签',
  'dock.homeTab':'首页',
  'dock.closeGlobalTab':'关闭标签 {label}',
  'dock.paneControlsAria':'分栏面板标签与布局控制',
  'dock.dragTabTip':'{title}（点击切换标签，按住可拖拽至其他分栏）',
  'dock.closeTabTip':'关闭「{title}」面板标签',
  'dock.addTabTip':'在此分栏叠加打开其他已安装的工作台插件',
  'dock.addPopoverTitle':'在此分栏打开插件',
  'dock.addPopoverEmpty':'所有已安装的工作台面板均已在当前分栏打开',
  'dock.splitEqualTip':'平齐分栏：在首页并排新建一列平齐面板',
  'dock.moveRightTip':'将当前面板移至首页右栏',
  'dock.moveBottomTip':'将当前面板移至首页底栏',
  'dock.moveMainTip':'将当前面板移至首页主区平齐分栏',
  'dock.moveTabTip':'将当前面板提升为顶部独立全局标签',
  'dock.maximizeTip':'扩大化：将该面板铺满整个首页工作区',
  'dock.restoreTip':'还原分栏：退出铺满状态并恢复多栏并排比例',
  'dock.closePaneTip':'收起并关闭此分栏区域',
  'dock.resizerRightTip':'左右拖拽调整首页右栏宽度（双击恢复默认比例）',
  'dock.resizerBottomTip':'上下拖拽调整首页底栏高度（双击恢复默认比例）',
  'dock.resizerMainColTip':'左右拖拽调整平齐分栏列宽（双击恢复 50:50 均分）',
  'dock.resizerMainRowTip':'上下拖拽调整分栏高度（双击恢复 50:50 均分）',
  'dock.emptyTitle.right':'首页右栏 · 选择要打开的插件',
  'dock.emptyTitle.bottom':'首页底栏 · 选择要打开的插件',
  'dock.emptyTitle.main':'平齐分栏 · 选择要打开的插件',
  'dock.emptySub':'仅展示本机已安装并启用的工作台面板插件，点击即可在此处装载；收起分栏后无后台任务自动释放资源。',
  'dock.emptyCardTip':'在此分栏打开「{title}」（v{version}）',
  'dock.emptyNoPluginsTitle':'当前尚未安装任何工作台面板插件',
  'dock.emptyNoPluginsDesc':'你可以前往插件市场按需安装 Git 版本管理、终端、代码编辑或视觉画布等面板插件。',
  'dock.emptyOpenMarket':'前往插件市场选装',
  'dock.emptyOpenMarketTip':'打开独立插件市场浏览并安装工作台面板插件',
  'dock.emptyOpenAbout':'前往设置启用插件市场',
  'dock.emptyOpenAboutTip':'打开「设置 → 关于和更新」安装或启用插件市场',
  'dock.panelUnavailable':'该插件面板已停用或不可用。',
  'dock.versionPrefix':'版本 v{version}',

  'settings.ariaNav':'设置页面',
  'settings.navSystemGroup':'系统设置',
  'settings.navPluginsGroup':'功能与扩展',
  'settings.navCoreAbout':'关于和更新',
  'settings.group.runtime':'运行环境',
  'settings.group.agent':'Agent 与模型',
  'settings.group.conversation':'对话与会话',
  'settings.group.devtools':'开发与创作',
  'settings.group.presets':'预设与自动化',
  'settings.group.network':'网络与通道',
  'settings.group.security':'安全与策略',
  'settings.group.extensions':'扩展插件',
  'settings.navSingleTip':'{label}（{item}）',
  'settings.navMergedTip':'{label}（已合并 {count} 项同类设置：{items}）',
  'settings.mergedDesc':'此标签页已自动聚合 {count} 款同类型已启用插件的配置，新安装的同类插件将直接在此页追加。',
  'settings.diagnosticProcesses':'活跃进程数',
  'settings.diagnosticProcessesHint':'包含主程序、隔离沙箱页面与全部插件后台工作进程',
  'settings.diagnosticWorkingSet':'工作集总和',
  'settings.diagnosticWorkingSetHint':'各进程驻留内存之和，包含可能重复计算的共享页面',
  'settings.diagnosticWorkingSetWithPrivate':'专用工作集 {privateWs} · 总工作集含共享驻留页',
  'settings.diagnosticPrivateCommit':'私有提交量',
  'settings.diagnosticPrivateCommitHint':'系统为这些进程独立提交的内存，包含尚未驻留的部分',
  'settings.mergedAttachedDesc':'此标签下有 {count} 款已启用插件的设置。',
  'settings.mergedAll':'全部展开 ({count})',
  'settings.mergedAllTip':'在同一页面完整展开本分类下全部已安装插件的设置内容',
  'settings.mergedFocusTip':'仅查看「{title}」的设置区块',

  'about.title':'关于和更新',
  'about.subtitle':'查看当前极简核心版本，或在此独立安装、启用与更新插件市场。',
  'about.loading':'正在读取版本信息…',
  'about.loadFailed':'无法读取版本。',
  'about.hostRow':'当前系统版本',
  'about.marketRow':'插件市场版本',
  'about.uninstalled':'未安装',
  'about.checkBtn':'检查系统更新',
  'about.checkTip':'从 GitHub 与官网双源检查是否有新的签名核心安装包',
  'about.checking':'正在检查更新…',
  'about.available':'发现新版本 v{version}（已通过 Ed25519 签名目录核验）',
  'about.current':'当前已是最新版本。',
  'about.invalidConfig':'更新地址配置有误。',
  'about.unconfigured':'当前版本暂未配置在线更新地址。',
  'about.checkFailed':'检查更新失败，请检查网络连接后重试。',
  'about.installBtn':'下载并立即更新',
  'about.installTip':'支持自动重试与断点续传，下载经 Ed25519 与 SHA-256 校验的新版安装包并平滑覆盖更新',
  'about.downloading':'正在下载并核验 v{version} 安装包（支持自动重试与断点续传），完成后将自动关闭旧版并启动更新向导…',
  'about.launching':'v{version} 校验通过，正在启动更新并平滑退出当前程序…',
  'about.mounted':'v{version} 校验通过，已在系统中打开安装包（{fileName}），完成覆盖即可。',
  'about.copyBtn':'复制下载地址',
  'about.copyTip':'复制新版本安装包下载地址',
  'about.copied':'已复制 {version} 安装包的下载地址。',
  'about.copyFailed':'暂时无法复制下载地址。',
  'about.networkDisconnected':'下载更新包时网络连接或 TLS 握手中断，系统已自动重试仍未连通；请检查代理/网络状态后再次点击「下载并立即更新」。',
  'about.downloadFailed':'下载系统更新失败，请稍后重试。',

  'dl.aria':'下载与核验进度',
  'dl.phase.starting':'正在连接签名发行源…',
  'dl.phase.downloading':'正在下载 {label}',
  'dl.phase.resuming':'断点续传下载 {label}',
  'dl.phase.retrying':'网络波动，正在自动切换线路重试…',
  'dl.phase.verifying':'下载完成，正在核验 Ed25519 签名与 SHA-256 摘要…',
  'dl.phase.completed':'签名与完整性校验通过',
  'dl.metaKnown':'{done} / {total} · {percent}%',
  'dl.metaUnknown':'已接收 {done}',
  'dl.speed':' · {speed}/s',

  'marketUpdate.openBtn':'打开插件市场',
  'marketUpdate.openTip':'打开已安装的独立插件市场',
  'marketUpdate.enableBtn':'启用插件市场',
  'marketUpdate.enableTip':'启用本机已安装的插件市场',
  'marketUpdate.checkBtn':'检查市场更新',
  'marketUpdate.installBtn':'安装插件市场',
  'marketUpdate.checkTip':'检查插件市场的官方签名新版本',
  'marketUpdate.installTip':'从官方签名源下载并安装独立插件市场',
  'marketUpdate.legacySuffix':'（旧版，需更新）',
  'marketUpdate.disabledSuffix':'（已停用）',
  'marketUpdate.enabling':'正在启用插件市场…',
  'marketUpdate.enabledDone':'插件市场已启用。',
  'marketUpdate.enableFailed':'启用插件市场失败，请稍后重试。',
  'marketUpdate.checking':'正在检查插件市场更新…',
  'marketUpdate.fetching':'正在获取官方插件市场发行包…',
  'marketUpdate.noneAvailable':'暂无可安装的插件市场版本。',
  'marketUpdate.alreadyLatest':'插件市场已是最新版本。',
  'marketUpdate.alreadyLatestDisabled':'插件市场已是最新版本（当前已停用，可点击上方按钮启用）。',
  'marketUpdate.catalogFailed':'获取官方插件市场目录失败，请检查网络后重试。',
  'marketUpdate.actionMigrate':'迁移',
  'marketUpdate.actionUpdate':'更新',
  'marketUpdate.actionInstall':'安装',
  'marketUpdate.confirmBtn':'确认{action}',
  'marketUpdate.confirmTip':'核验官方签名并{action}插件市场',
  'marketUpdate.cancelBtn':'取消',
  'marketUpdate.cancelTip':'取消本次{action}',
  'marketUpdate.applying':'正在下载并{action}插件市场…',
  'marketUpdate.applyDone':'插件市场已{action}至 {version}。',
  'marketUpdate.applyFailed':'未能确认市场{action}结果，请重新检查。',
})

let activeLocaleTable=SHELL_LOCALE_ZH_CN

export function shellText(key,vars=null){
  const raw=activeLocaleTable[key]??SHELL_LOCALE_ZH_CN[key]??key
  if(!vars)return raw
  return raw.replace(/\{([A-Za-z0-9_]+)\}/g,(_,k)=>String(vars[k]??''))
}

export function formatByteSize(bytes){
  const n=Number(bytes)
  if(!Number.isFinite(n)||n<=0)return '0 B'
  if(n<1024)return `${Math.round(n)} B`
  if(n<1024*1024)return `${(n/1024).toFixed(1)} KiB`
  return `${(n/(1024*1024)).toFixed(2)} MiB`
}

export function formatShellIpcError(err,fallbackKey='about.downloadFailed'){
  const raw=String(err?.message||err||'')
    .replace(/^Error invoking remote method '[^']+':\s*/i,'')
    .replace(/^Error:\s*/i,'')
    .trim()
  if(!raw)return shellText(fallbackKey)
  if(/disconnected before secure TLS|ECONNRESET|socket hang up|ETIMEDOUT|UND_ERR|fetch failed|network socket/i.test(raw)){
    return shellText('about.networkDisconnected')
  }
  return raw
}
