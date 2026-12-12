import {HOST_CONTRIBUTION,admitHostContribution} from '../sdk/host-contribution.mjs'

export const RESOURCES_PACKAGE='shiqi.resources'
export const RESOURCES_BACKEND_ID='resources.backend'
export const RESOURCES_SETTINGS_ID='resources.settings'
export const RESOURCES_PAGE_SIZE=50

export const RESOURCES_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'pkg.settingsTitle':'资源与任务',
  'pkg.settingsBody':'按需观测当前十七°OS 实例的进程树职责、CPU 与内存开销，并自动发现已启用插件的受管任务状态与安全取消回执。',

  'ui.aria':'资源与任务运行诊断面板',
  'ui.eyebrow':'官方运行诊断与任务观测插件 · shiqi.resources（按需采样 · 离开自动释放）',
  'ui.title':'资源与任务',
  'ui.subtitle':'用通俗中文透明呈现当前实例每个进程的真实职责、独占物理内存与 CPU 去向（100% CPU = 1 个逻辑核心），自动发现已启用插件的后台任务并支持一次性授权安全取消。',

  'tab.resources':'资源观测',
  'tab.resourcesTip':'查看当前十七°OS 实例的进程树中文职责说明、CPU 占用（100% = 1 逻辑核心）与专用工作集/提交内存明细',
  'tab.tasks':'任务管理',
  'tab.tasksTip':'查看自动发现的任务来源插件、运行中与近期任务进度，并执行经授权的安全取消或状态核对',

  'badge.live':'实时采样中 · {interval}s',
  'badge.liveTip':'仅在本视图可见时每 {interval} 秒单飞采样一次；暂停、切换标签、隐藏窗口或离开本页后立即释放并退出采样进程',
  'badge.paused':'已暂停 · 后台采样已释放',
  'badge.pausedTip':'已停止定时采样并通知后端立即释放快照缓存，空闲后监控 Worker 自动退出',
  'badge.partial':'部分进程受限覆盖',
  'badge.partialTip':'部分瞬时退出或系统权限受限的子进程未能读取全部内存项，已在对应行标注「不可用」',
  'badge.stale':'快照已过期 · {time}',
  'badge.staleTip':'最近一次采样超时或失败，当前保留的是 {time} 的历史快照，请点击「立即刷新」重试',
  'badge.unsupported':'当前平台暂未开放进程采样',
  'badge.unsupportedTip':'进程树原生采样目前仅在 Windows x64 实测开放；任务自动发现与跨插件管理仍可正常使用',
  'badge.waiting':'正在首次采样…',
  'badge.waitingTip':'正在采集当前实例的首轮进程快照（首轮 CPU 需间隔约 2 秒采集第二轮后计算差值）',

  'act.refreshNow':'立即刷新',
  'act.refreshNowTip':'立即单飞采集一次最新进程树与内存/CPU 读数（2 秒内重复点击复用安全缓存）',
  'act.refreshNowBusyTip':'当前有一轮采样正在执行，请等待本轮返回',
  'act.refreshNowUnsupportedTip':'当前操作系统架构暂未启用原生进程树采样',
  'act.pause':'暂停采样',
  'act.pauseTip':'暂停自动刷新并立即调用 resources.v1.release 释放后端采样器缓存',
  'act.resume':'恢复采样',
  'act.resumeTip':'恢复每 2 秒一次的可见按需实时采样',
  'act.copyRedacted':'复制脱敏快照',
  'act.copyRedactedTip':'复制仅含汇总计数器、采样时间与脱敏任务状态计数的 JSON 诊断摘要（不含任何令牌、进程名、命令行、路径或用户数据）',
  'act.discoverSources':'刷新来源列表',
  'act.discoverSourcesTip':'重新扫描当前已启用且声明了标准任务协议（service:runner / service:job）的签名插件（只读声明，不唤醒后台进程）',
  'act.discoverBusyTip':'正在刷新任务来源列表，请稍候',
  'act.queryAllSources':'查询全部来源任务',
  'act.queryAllSourcesTip':'显式读取当前全部用户级已启用任务来源的最新任务队列与历史快照（按需拉起对应插件 Worker）',
  'act.queryAllEmptyTip':'当前暂无可自动查询的用户级任务来源',

  'metric.privateWs':'专用工作集（主指标）',
  'metric.privateWsSub':'已测 {measured}/{total} 个进程 · 进程独占物理驻留页',
  'metric.privateWsUnavailableSub':'当前系统接口未返回专用工作集指标',
  'metric.privateWsTip':'专用工作集（Private Working Set）是各进程真正独占的物理内存总和，与 Windows 任务管理器默认「内存」列口径一致，不含多进程重复计算的共享 DLL 页，最真实反映本实例的实际物理内存占用。',
  'metric.cpu':'实例 CPU 合计',
  'metric.cpuWaiting':'等待次轮采样…',
  'metric.cpuWaitingSub':'需两次同实例采样差值 · 100% = 1 个逻辑核心',
  'metric.cpuSub':'100% = 1 个逻辑核心 · 已测 {measured}/{total} 个进程',
  'metric.cpuTip':'基于相邻两次采样（间隔约 2 秒）的内核态与用户态 CPU 时间片差值计算；100% 表示占满 1 个逻辑处理器核心（多核机器理论上限为 核心数 × 100%）。',
  'metric.procCount':'观测进程总数',
  'metric.procCountVal':'{count} 个',
  'metric.procCountSub':'平台与业务 {business} 个 · 本监控插件 {monitor} 个',
  'metric.procCountTip':'当前十七°OS 宿主根进程（PID {rootPid}）进程树下的全部活跃进程数量：即使未安装任何插件，桌面微内核也会固定运行「主控内核 + 主界面渲染 + 图形合成 + 安全网络服务」4 个基础隔离进程以保障安全与流畅。',
  'metric.wsAndCommit':'总工作集 / 私有提交量',
  'metric.wsAndCommitSub':'工作集含共享页会重叠；私有提交为虚拟内存承诺',
  'metric.wsAndCommitTip':'总工作集（Working Set）包含各进程共用的系统 DLL 与只读程序页，多进程相加存在共享重叠，因此数值高于实际独占内存；私有提交量（Private Commit）是系统为各进程承诺预留的虚拟内存空间。',
  'metric.unavailable':'不可用',

  'honesty.monitorOnly':'口径与归属说明：已通过进程启动特征自动为您翻译每个系统/插件子进程的具体职责；未安装插件时默认存在的 4 个基础进程属于桌面安全隔离架构，切换至「任务管理」可按签名包精确查看与取消插件任务。最后采样：{time}。',
  'honesty.monitorOnlyTip':'为保护隐私与安全，原生采样器仅在内存侧识别固定的进程职责类别（绝不导出本地路径、命令行参数或凭据）；具体到某个签名插件包的业务归属以「任务管理」页的宿主能力路由为准。',
  'honesty.never':'尚未采样',

  'sort.label':'排序方式：',
  'sort.privateMemory':'按专用内存',
  'sort.privateMemoryTip':'优先按进程专用工作集（不可用时退回私有提交量）从高到低排序，快速定位最占物理内存的进程',
  'sort.cpu':'按 CPU 占用',
  'sort.cpuTip':'按进程单逻辑核 CPU 百分比从高到低排序，快速定位正在消耗算力的进程',
  'sort.workingSet':'按总工作集',
  'sort.workingSetTip':'按含共享系统页的总工作集大小从高到低排序',
  'sort.tree':'按进程树层级',
  'sort.treeTip':'按父子进程树拓扑深度与 PID 升序排列，直观查看谁启动了谁',
  'group.expandAll':'全部展开',
  'group.expandAllTip':'展开全部进程分组查看每一行进程的中文职责说明与指标',
  'group.collapseAll':'全部折叠',
  'group.collapseAllTip':'折叠全部进程分组仅看四大分类汇总开销',

  'group.host.title':'平台公共 · 宿主主进程',
  'group.host.desc':'十七°OS 桌面微内核主控根进程（管理窗口生命周期、插件签名校验与窄 IPC 安全通信）',
  'group.shell.title':'平台公共与插件后台进程',
  'group.shell.desc':'桌面多进程安全隔离基础服务（主界面渲染、沙箱插件界面、图形合成、网络服务及按需插件后台 Worker）',
  'group.tools.title':'受管工具与外部子进程',
  'group.tools.desc':'由插件或终端按需拉起并挂载在当前实例下的 Git、Node.js、Shell、控制台宿主或 Agent CLI 子进程',
  'group.self.title':'资源与任务 · 监控自身开销',
  'group.self.desc':'本诊断插件按需运行的后台协调进程与瞬时 Win32 采样器（关闭或切离本页后自动释放退出）',
  'group.summary':'{count} 个进程 · 专用内存 {mem} · CPU {cpu}',
  'group.summaryTip':'「{title}」当前共包含 {count} 个活跃进程，合计独占物理内存 {mem}，合计 CPU 占用 {cpu}',
  'group.toggleExpandTip':'点击展开「{title}」分组下的 {count} 个进程职责与内存明细',
  'group.toggleCollapseTip':'点击折叠「{title}」分组明细（当前合计专用内存 {mem} · CPU {cpu}）',

  'col.process':'进程职责与程序标识',
  'col.processTip':'上方黑体为该进程的通俗中文功能名称与职责摘要，右侧标签为底层程序文件名与操作系统 PID（点击整行即可展开完整解释）',
  'col.attribution':'角色分类',
  'col.attributionTip':'标识该进程属于宿主内核、界面沙箱、图形/网络基础服务、插件后台 Worker 还是外部工具子进程',
  'col.cpu':'CPU (100%=1核)',
  'col.cpuTip':'最近 2 秒采样周期内的实时 CPU 占用率（100% 等于占满 1 个逻辑核心；新出现进程首次显示「等待采样」）',
  'col.privateWs':'专用工作集',
  'col.privateWsTip':'该进程真正独占的物理驻留内存（不含与其他进程共享的系统只读页），与 Windows 任务管理器内存列一致',
  'col.workingSet':'总工作集',
  'col.workingSetTip':'该进程当前驻留物理内存的全部页面（包含与主程序及其他子进程共享的 DLL 与代码页）',
  'col.action':'详情说明',
  'col.actionTip':'点击「详情」或直接点击任意进程行，展开查看该进程的通俗职责说明、释放机制与 6 项底层指标解释',

  // Role badges + hover tooltips
  'role.host':'宿主主控内核',
  'role.hostTip':'十七°OS 根进程：统管窗口、本地数据安全边界、插件 Ed25519 验签与进程间通信，随整个软件启动和退出',
  'role.shellRenderer':'主界面渲染',
  'role.shellRendererTip':'承载主窗口顶栏、侧栏、首页插槽外壳与设置框架的前端界面进程，与主控进程分离以防界面卡顿影响内核',
  'role.sandboxRenderer':'沙箱界面子帧',
  'role.sandboxRendererTip':'独立跨域沙箱界面进程（s17-plugin:// 或 s17-market://）：隔离运行已打开的插件前端界面，离开该插件页面后自动卸载回收',
  'role.gpu':'图形合成 (GPU)',
  'role.gpuTip':'Chromium 图形合成与光栅化进程：负责窗口画面绘制、滚动合成、壁纸模糊与动画流畅度，属于桌面框架基础常驻进程',
  'role.network':'安全网络服务',
  'role.networkTip':'独立隔离的网络传输进程（NetworkService）：专职处理 HTTPS/TLS 加密连接、系统更新检查与插件市场下载，无本地文件直写权限',
  'role.storage':'存储隔离服务',
  'role.storageTip':'浏览器会话缓存与本地存储辅助服务进程，按需启动并在空闲后由框架管理',
  'role.audio':'音频隔离服务',
  'role.audioTip':'音频播放与媒体输出隔离服务进程，空闲时自动休眠或回收',
  'role.marketSearch':'市场隔离检索',
  'role.marketSearchTip':'插件市场专用受限检索进程：在零网络、零文件权限子进程中执行插件关键词过滤，搜索结束后自动释放',
  'role.pluginWorker':'插件后台服务',
  'role.pluginWorkerTip':'由宿主按需拉起的已启用插件独立后台工作进程（stdio Node Worker），执行耗时 I/O 与工具调用而不卡顿界面，空闲或停用插件后自动退出',
  'role.utility':'框架辅助服务',
  'role.utilityTip':'桌面运行时派生的受限沙箱辅助服务进程，用于隔离特定系统子任务',
  'role.crashpad':'崩溃守护服务',
  'role.crashpadTip':'异常退出状态捕获守护进程，平时处于零 CPU 休眠等待态',
  'role.monitor':'本插件后台服务',
  'role.monitorTip':'「资源与任务」自身的后台协调 Worker：仅在您打开运行状态页时工作，离开本页并空闲后自动退出',
  'role.sampler':'瞬时原生采样器',
  'role.samplerTip':'「资源与任务」内置 Win32 只读进程树采样程序：每 2 秒瞬时读取一次内核计数器即退出，离开或暂停后 0 占用',
  'role.conhost':'系统控制台辅助',
  'role.conhostTip':'Windows 系统自动为无窗口命令行子进程（如采样器、Git、Node）配对的控制台通信宿主，随对应子进程结束自动销毁',
  'role.toolGit':'Git 版本控制',
  'role.toolGitTip':'正在执行仓库状态扫描、Diff 对比、分支图谱读取或远端同步的 Git 命令行子进程',
  'role.toolShell':'Shell 命令进程',
  'role.toolShellTip':'由插件或终端任务按需调用的 POSIX Bash / PowerShell / CMD 脚本执行进程',
  'role.toolNode':'Node 工具进程',
  'role.toolNodeTip':'外部独立 Node.js 运行时或 npm 包管理工具子进程',
  'role.toolSearch':'代码检索进程',
  'role.toolSearchTip':'Ripgrep (rg) 高速全文与文件名搜索子进程，检索完成后立即退出',
  'role.toolAgent':'Agent CLI 引擎',
  'role.toolAgentTip':'由对话或 Agent 接入中心调度的外部 AI 编程智能体 CLI 进程（如 Claude Code、Codex）',
  'role.toolArchive':'归档解压进程',
  'role.toolArchiveTip':'正在执行便携运行环境解压或归档校验的压缩工具子进程，部署完成后立即退出',
  'role.toolChild':'外部工具子进程',
  'role.toolChildTip':'挂载在当前十七°OS 实例进程树下的外部可执行工具子进程，受父进程任务生命周期约束',

  // Semantic process titles, 1-line summaries, full duty explanations, and lifecycle explanations
  'pkind.host-main.title':'十七°OS 主控与窗口内核',
  'pkind.host-main.short':'统管主窗口、插件签名权限校验、皮肤分发与窄 IPC 安全通信总线',
  'pkind.host-main.duty':'这是十七°OS 桌面程序的根进程（Main Process）。它负责创建与管理操作系统窗口、校验每个插件与皮肤的 Ed25519 数字签名、维护数据目录隔离边界，并在前端界面与后台插件之间安全转发窄 IPC 消息。',
  'pkind.host-main.life':'随十七°OS 启动而创建；关闭软件主窗口退出程序时，会一并清理并回收其名下所有受管子进程。',

  'pkind.chromium-renderer-shell.title':'主窗口外壳界面渲染进程',
  'pkind.chromium-renderer-shell.short':'负责顶栏、左侧导航栏、首页工作台框架与系统设置外层界面的渲染响应',
  'pkind.chromium-renderer-shell.duty':'负责绘制十七°OS 主窗口外壳（标题栏、左侧图标轨、首页分栏插槽骨架与设置导航页），处理您的鼠标点击、悬停动画与快捷键输入。它运行在开启沙箱的渲染进程中，不直接接触底层文件系统。',
  'pkind.chromium-renderer-shell.life':'主窗口打开期间常驻以保证毫秒级界面切换响应；主窗口关闭时立即销毁。',

  'pkind.chromium-renderer-sandbox.title':'插件隔离沙箱界面进程',
  'pkind.chromium-renderer-sandbox.short':'在独立跨域沙箱（s17-plugin://）中隔离运行当前打开的插件前端界面',
  'pkind.chromium-renderer-sandbox.duty':'由于十七°OS 采用严格的站点隔离（Out-of-Process Iframe），插件前端视图（例如当前正在显示的「资源与任务」界面、插件市场或首页已挂载面板）在独立于主界面的专属沙箱渲染进程中运行，防止任何单个插件界面异常影响主程序。',
  'pkind.chromium-renderer-sandbox.life':'仅在对应插件界面处于打开或保活状态时存在；当您切离无后台任务的页面、关闭设置页或停用插件时，宿主会立即卸载子帧并由引擎自动回收该进程内存。',

  'pkind.chromium-gpu.title':'图形合成与界面加速进程',
  'pkind.chromium-gpu.short':'负责窗口图层合成、平滑滚动、富皮肤壁纸模糊滤镜与动画帧绘制',
  'pkind.chromium-gpu.duty':'桌面渲染引擎的基础图形合成进程（GPU / WARP Compositor）。所有窗口界面的图层混合、高分屏缩放抗锯齿、毛玻璃背景模糊以及动效帧输出都由该独立进程完成，避免绑死界面逻辑线程。',
  'pkind.chromium-gpu.life':'属于现代桌面客户端4个基础进程之一，主窗口显示期间保持运行；即使没有安装任何业务插件也会正常存在。',

  'pkind.chromium-network.title':'安全网络与下载传输进程',
  'pkind.chromium-network.short':'独立隔离处理 HTTPS/TLS 加密连接、系统在线更新与插件市场流式下载',
  'pkind.chromium-network.duty':'独立于主内核与界面的网络服务进程（NetworkService）。专门承担 TLS 证书握手、GitHub / 镜像源目录拉取与安装包断点流式传输，即使网络波动或解析异常也不会拖垮主程序，且不具备任意本地磁盘读写权限。',
  'pkind.chromium-network.life':'属于现代桌面客户端4个基础进程之一，平时空闲时 CPU 占用为 0%，随主程序一同退出。',

  'pkind.chromium-storage.title':'本地缓存与会话存储服务',
  'pkind.chromium-storage.short':'隔离管理界面缓存与受限沙箱存储读写',
  'pkind.chromium-storage.duty':'负责隔离处理界面层的临时缓存与沙箱存储子系统，避免存储 I/O 抖动影响主窗口点击与动画响应。',
  'pkind.chromium-storage.life':'按需由渲染引擎拉起，长时间无存储访问后自动休眠或回收。',

  'pkind.chromium-audio.title':'音频输出隔离服务进程',
  'pkind.chromium-audio.short':'隔离处理提示音或多媒体音频流输出',
  'pkind.chromium-audio.duty':'负责将音频解码与系统声卡驱动调用隔离在独立沙箱进程内，防止声卡驱动兼容问题影响主窗口稳定性。',
  'pkind.chromium-audio.life':'仅在触发声音输出时按需唤醒，静默一段时间后自动退出回收。',

  'pkind.market-search.title':'插件市场隔离检索服务',
  'pkind.market-search.short':'在零网络、零磁盘权限的独立进程中执行插件市场关键词搜索匹配',
  'pkind.market-search.duty':'当您在插件市场输入关键词搜索时，宿主将插件标识列表交由此受限 Utility 进程匹配过滤，确保复杂搜索词绝对不会阻塞主界面输入法与滚动。',
  'pkind.market-search.life':'首次在插件市场执行搜索时按需启动，关闭或卸载插件市场后自动终止。',

  'pkind.electron-utility-node.title':'桌面受限辅助服务进程',
  'pkind.electron-utility-node.short':'运行宿主内部隔离的非界面辅助计算任务',
  'pkind.electron-utility-node.duty':'由宿主通过 Electron UtilityProcess 启动的受限隔离服务进程，用于在主线程之外执行特定轻量后台子任务。',
  'pkind.electron-utility-node.life':'随对应功能打开按需拉起，任务结束或功能关闭后立即终止释放。',

  'pkind.chromium-utility.title':'框架沙箱辅助服务进程',
  'pkind.chromium-utility.short':'执行数据解码、压缩校验或系统接口隔离调用的轻量沙箱进程',
  'pkind.chromium-utility.duty':'桌面引擎为解析非信任数据（如图片解码、压缩包流处理等）临时派生的最小权限沙箱进程，用完即弃。',
  'pkind.chromium-utility.life':'短生命周期按需进程，对应解码或辅助操作完成后数秒内自动退出。',

  'pkind.chromium-crashpad.title':'异常崩溃守护与诊断进程',
  'pkind.chromium-crashpad.short':'静默监听底层崩溃信号以保护现场，平时零 CPU 休眠',
  'pkind.chromium-crashpad.duty':'负责在发生极端底层硬件或驱动崩溃时安全记录退出状态，日常运行时处于完全挂起等待状态，几乎不消耗 CPU。',
  'pkind.chromium-crashpad.life':'随主程序启动并挂起待命，主程序关闭时同步退出。',

  'pkind.plugin-worker.title':'插件后台工作进程（按需 Node Worker）',
  'pkind.plugin-worker.short':'已启用插件按需拉起的独立 stdio 后台进程，承载耗时逻辑与工具调度',
  'pkind.plugin-worker.duty':'这是某个已安装插件（如对话工作台、Git 版本管理、Agent 接入中心或基础环境插件）的独立后台服务进程。所有文件读写、仓库扫描、环境探测与跨插件 RPC 都放在这里异步执行，保证主界面永远丝滑不卡顿；如需查看具体哪个插件正在执行后台任务，请点击上方「任务管理」。',
  'pkind.plugin-worker.life':'严格按需启动（未使用的插件不会在后台空跑）；当您停用/卸载对应插件或关闭主程序时，宿主会通过生命周期租约确定性终止并回收该进程。',

  'pkind.self-worker.title':'资源与任务 · 后台协调进程',
  'pkind.self-worker.short':'本诊断插件自身的后台协调 Worker，负责调度进程采样与跨插件任务核对',
  'pkind.self-worker.duty':'您当前正在查看的「资源与任务」插件后台工作进程。它负责控制每 2 秒一次的限频单飞采样、计算两次快照间的 CPU 占用差值，并在您点击「任务管理」时通过宿主能力总线安全汇总各插件任务状态。',
  'pkind.self-worker.life':'仅在您进入「设置 → 运行状态」时按需唤醒；当您切换到其他设置项、返回工作台并保持空闲约 30 秒后自动退出，平时零后台常驻。',

  'pkind.self-sampler.title':'资源与任务 · Win32 瞬时采样器',
  'pkind.self-sampler.short':'内置原生只读快照工具，仅在打开本页时每 2 秒瞬时读取一次进程计数器',
  'pkind.self-sampler.duty':'由 Rust 编写并静态编译的极轻量 Win32 原生只读采集器（windows-sampler.exe），受 Windows Job Object 严格托管。每次运行仅用数毫秒读取本实例进程树内存与 CPU 时间片即刻退出，不写任何磁盘文件、不导出任何敏感路径。',
  'pkind.self-sampler.life':'瞬时进程：仅在「资源观测」处于可见激活态时每 2 秒短暂闪现几毫秒；点击「暂停采样」、切往「任务管理」或离开本页后立即彻底停用（0 内存、0 CPU）。',

  'pkind.win-conhost.title':'Windows 控制台通信宿主',
  'pkind.win-conhost.short':'Windows 系统为无窗口命令行子进程自动配对的标准输入/输出管道宿主',
  'pkind.win-conhost.duty':'当桌面程序或插件在 Windows 上以隐藏窗口方式调用原生命令行程序（例如当前的 Win32 瞬时采样器、Git 命令或 Node 工具）时，Windows 内核会自动为其挂载一个极轻量的 conhost.exe 负责管理标准输入输出句柄。',
  'pkind.win-conhost.life':'完全跟随其所服务的命令行子进程（父进程 PID {ppid}）：子进程执行完毕退出的同一瞬间，Windows 会自动销毁此控制台宿主。',

  'pkind.tool-git.title':'Git 版本控制命令行进程',
  'pkind.tool-git.short':'正在执行仓库变更扫描、Diff 对比或提交历史图谱读取的 Git 进程',
  'pkind.tool-git.duty':'由「Git 版本管理」或「Git 基础环境」插件受控调用的 git.exe 进程（并发受信号量严格限制），用于只读解析工作区状态、计算代码差异或执行您确认的提交操作。',
  'pkind.tool-git.life':'单次命令级短进程：单条 Git 指令执行完毕（通常几十毫秒）即刻退出，异常超时由插件自动中止回收。',

  'pkind.tool-git-remote.title':'Git 远端网络同步辅助进程',
  'pkind.tool-git-remote.short':'由 Git 自动派生的 HTTPS 远端仓库拉取 / 推送传输进程',
  'pkind.tool-git-remote.duty':'当您执行抓取（Fetch）、拉取（Pull）或推送（Push）时，Git 主程序派生的 HTTPS 协议通信辅助进程，用于与 GitHub 等远端服务器安全交换 Git 对象。',
  'pkind.tool-git-remote.life':'远端网络同步完成或取消后立即随父级 Git 进程一并退出。',

  'pkind.tool-git-lfs.title':'Git LFS 大文件扩展进程',
  'pkind.tool-git-lfs.short':'处理 Git 仓库大文件指针检出或传输的扩展进程',
  'pkind.tool-git-lfs.duty':'Git Large File Storage 过滤与传输进程（十七°OS 创建隔离 Worktree 时默认自动跳过冗余大文件拉取以节约磁盘与带宽）。',
  'pkind.tool-git-lfs.life':'随当次 Git 检出或推送命令结束立即退出。',

  'pkind.tool-posix-shell.title':'POSIX Shell 脚本执行进程（Git Bash）',
  'pkind.tool-posix-shell.short':'为 Agent CLI 或跨平台工具链提供标准 Bash 脚本执行环境',
  'pkind.tool-posix-shell.duty':'由「Git 基础环境」检测或部署的 POSIX 兼容 Shell（bash.exe / sh.exe），供 Claude Code、Codex 等依赖标准 Shell 语法的智能体工具安全执行本机命令。',
  'pkind.tool-posix-shell.life':'仅在对应命令或任务执行期间运行；任务结束或取消时连同其子进程树一并终止。',

  'pkind.tool-node.title':'Node.js 外部工具运行时进程',
  'pkind.tool-node.short':'运行外部 Node.js 脚本、npm 包安装或 MCP 工具服务的子进程',
  'pkind.tool-node.duty':'由「Node.js 基础环境」、Agent 接入中心或 MCP 服务按需拉起的独立 node.exe 进程，用于执行隔离环境自检、CLI 包部署或本地开发脚本。',
  'pkind.tool-node.life':'自检或安装类进程在执行完毕后立即退出；可在「任务管理」中查看活跃安装进度或授权取消。',

  'pkind.tool-ripgrep.title':'Ripgrep 高速代码搜索进程',
  'pkind.tool-ripgrep.short':'执行工作区高速文本检索与文件索引过滤的原工具进程',
  'pkind.tool-ripgrep.duty':'供智能体与工作台快速检索代码库内容的原生 ripgrep (rg.exe) 子进程，自动忽略无关大目录并流式返回匹配结果。',
  'pkind.tool-ripgrep.life':'单次检索毫秒至数秒内完成后立即退出。',

  'pkind.agent-claude.title':'Claude Code 智能体 CLI 引擎',
  'pkind.agent-claude.short':'正在处理对话推理、代码分析或工具调用的 Claude Code 核心进程',
  'pkind.agent-claude.duty':'由对话工作台经 Agent 接入中心按需调度的 Claude Code 本地 CLI 核心进程，在您授权的工作区范围内执行代码理解与编辑任务。',
  'pkind.agent-claude.life':'对话轮次运行期间活跃；点击对话输入框「停止」或关闭会话后由适配器安全中止释放。',

  'pkind.agent-codex.title':'Codex 智能体 CLI 引擎',
  'pkind.agent-codex.short':'正在处理代码推理、沙箱验证或补丁生成的 Codex 核心进程',
  'pkind.agent-codex.duty':'由对话工作台经 Agent 接入中心按需调度的 OpenAI Codex 本地 CLI 核心进程，负责低 Token 消耗的精准工程任务执行。',
  'pkind.agent-codex.life':'随会话任务启动，任务完成或在对话框点击停止后立即回收。',

  'pkind.tool-shell.title':'系统终端命令外壳进程',
  'pkind.tool-shell.short':'执行本机 PowerShell / CMD 命令或环境探测脚本的系统外壳进程',
  'pkind.tool-shell.duty':'由插件环境探测或终端任务按需调用的 Windows 系统命令解释器（PowerShell / CMD）。',
  'pkind.tool-shell.life':'命令脚本返回退出码后立即结束并释放内存。',

  'pkind.tool-archive.title':'归档解压与完整性部署进程',
  'pkind.tool-archive.short':'正在将已通过 SHA-256 校验的便携环境包解压部署至隔离数据目录',
  'pkind.tool-archive.duty':'由基础环境插件在后台静默安装便携版 Git 或 Node.js 时调用的归档解压工具（7z / tar），仅写入十七°OS 受管数据目录，绝不触碰 C 盘或系统全局变量。',
  'pkind.tool-archive.life':'解压并完成原子目录切换后立即退出；可在上方「任务管理」实时查看阶段进度或授权取消。',

  'pkind.tool-external.title':'受管外部工具子进程（{name}）',
  'pkind.tool-external.short':'由当前实例或插件派生挂载在父进程 #{ppid} 下的外部辅助程序',
  'pkind.tool-external.duty':'挂载在十七°OS 当前实例进程树下的外部可执行程序（原始文件名：{name}，上级父进程 PID：{ppid}），由已启用插件、终端或构建工具按需拉起。',
  'pkind.tool-external.life':'受发起该调用的父进程或插件任务生命周期管理，任务完成、取消或关闭主程序后退出释放。',

  // Process row & detail drawer rich tooltips
  'row.expandBtn':'详情',
  'row.collapseBtn':'收起',
  'row.mainRowTip':'{title}（程序：{name} · PID {pid}）—— {short}。点击此行可{action}完整通俗说明与 6 项内存明细。',
  'row.actionExpand':'展开查看',
  'row.actionCollapse':'收起',
  'row.pidTagTip':'底层可执行文件名：{name} · 操作系统进程号 PID：{pid}（上级父进程 PPID：{ppid}）',
  'row.cpuCellTip':'「{title}」最近 2 秒采样周期内的 CPU 占用为 {val}（100% 代表占满 1 个逻辑核心）',
  'row.cpuCellWaitingTip':'「{title}」刚进入本轮采样快照，将在约 2 秒后的下一次采样自动算出精确 CPU 差值',
  'row.pwsCellTip':'「{title}」当前真正独占的物理驻留内存为 {val}（专用工作集，不含与其他进程共用的系统 DLL 共享页）',
  'row.wsCellTip':'「{title}」当前总工作集为 {val}（包含与其他进程共用的只读代码页与系统库，因此通常大于左侧专用工作集）',
  'row.toggleTip':'点击{action}「{title}」({name} · PID {pid}) 的通俗功能解释、释放时机与三类内存明细',

  'row.explainHeading':'进程通俗说明与释放机制',
  'row.explainDutyLabel':'它是做什么的：',
  'row.explainLifeLabel':'何时自动释放：',
  'row.explainBoxTip':'根据进程启动特征与父子层级自动匹配的通俗职责说明（全程在本地内存完成，不上传或暴露任何隐私路径）',

  'row.detailPid':'程序文件名与父子 PID',
  'row.detailPidVal':'{name} · PID {pid}（父 PPID {ppid}）',
  'row.detailPidTip':'底层操作系统映像名为 {name}，当前进程编号 PID {pid}，由上级父进程 PPID {ppid} 启动（PPID 0 表示它是本实例的顶层根锚点）',
  'row.detailPrivateWs':'专用工作集（独占物理内存）',
  'row.detailPrivateWsTip':'最推荐参考的真实内存指标：仅统计该进程独自占用的物理内存页（与 Windows 任务管理器默认内存列一致），关闭该进程即可完整释放这部分内存',
  'row.detailWorkingSet':'总工作集（含系统共享页）',
  'row.detailWorkingSetTip':'该进程映射在物理内存中的全部页面，其中包含了与主程序及其他子进程共享的只读系统库（DLL），多进程之间不能直接相加',
  'row.detailPrivateCommit':'私有提交量（虚拟内存承诺）',
  'row.detailPrivateCommitTip':'Windows 内存管理器为该进程单独承诺分配的虚拟地址空间大小（包含已预留但尚未实际写入物理内存条的部分）',
  'row.detailCpu':'单逻辑核 CPU 实时占比',
  'row.detailCpuTip':'由相邻两次快照的内核态 + 用户态 CPU 时间片差值除以采样间隔得出，100.0% 等于占满 1 个逻辑 CPU 核心',
  'row.detailInstance':'防复用实例指纹与采样时刻',
  'row.detailInstanceVal':'{instance} · 采样于 {time}',
  'row.detailInstanceTip':'由「PID : 进程创建时间戳（100纳秒精度）」拼合的唯一身份标识，确保进程退出后即使系统把同一 PID 分给新进程也绝不会张冠李戴',
  'row.cpuWaiting':'等待采样',

  'page.info':'第 {page} / {totalPages} 页（共 {total} 个进程，每页上限 {pageSize} 项）',
  'page.prev':'上一页',
  'page.prevTip':'查看上一页进程记录',
  'page.prevDisabledTip':'当前已是第一页',
  'page.next':'下一页',
  'page.nextTip':'查看下一页进程记录',
  'page.nextDisabledTip':'当前已是最后一页',

  'res.emptyInitial':'正在建立首轮进程树快照并识别各进程职责，请稍候…',
  'res.emptyPaused':'采样已暂停且尚未保留历史快照，点击上方「恢复采样」或「立即刷新」即可开始观测。',
  'res.unsupportedCardTitle':'当前操作系统暂未启用原生进程树采样',
  'res.unsupportedCardDesc':'当前环境为 {platform}-{arch}。本版本仅在经真实验证的 Windows x64 环境启用 Win32 原生进程树采集；你仍可切换到上方「任务管理」查看并管理跨插件标准任务。',
  'res.err.sample_timed_out':'采样超时（超过 1.2 秒）：已停止叠加请求。影响范围：当前进程快照未能更新（上次采样：{time}）。',
  'res.err.sample_unavailable':'进程采样暂时不可用：系统拒绝访问或实例正在退出（上次采样：{time}）。',
  'res.err.sampler_not_available':'未找到内置 Win32 只读采样辅助程序，请重新安装完整的资源与任务签名包。',
  'res.err.process_anchor_mismatch':'进程树父子锚点校验未通过（可能遇到 PID 复用或宿主进程切换），请点击立即刷新重新核验。',
  'res.err.generic':'读取资源快照失败（错误码：{code}，上次采样：{time}）。',

  'task.filterLabel':'状态筛选：',
  'task.filter.all':'全部任务',
  'task.filter.allTip':'显示已查询来源下的全部运行中与近期历史任务',
  'task.filter.active':'运行中 / 排队',
  'task.filter.activeTip':'仅显示正在执行、排队中或等待原入口审批的活跃任务',
  'task.filter.canceling':'取消待确认',
  'task.filter.cancelingTip':'仅显示已发送取消请求、等待来源插件最终确认收尾的任务',
  'task.filter.completed':'已完成',
  'task.filter.completedTip':'仅显示已正常执行完成的近期任务记录',
  'task.filter.abnormal':'失败 / 已取消 / 待核对',
  'task.filter.abnormalTip':'仅显示已取消、执行失败或结果待核对（Unknown）的任务记录',

  'task.noSourcesTitle':'暂未发现已接入标准任务协议的启用插件',
  'task.noSourcesDesc':'当你在插件市场安装并启用支持标准任务协议（service:runner 或 service:job）的插件（例如「Git 基础环境」「Node.js 基础环境」）后，本页会自动识别并列出任务来源，无需手工配置。',
  'task.unavailableBanner':'部分任务能力通道当前不可用：{list}。其他已启用来源仍可正常查询。',
  'task.zeroWakeupHint':'零唤醒保护：打开本页仅读取已启用插件的签名声明，不会在后台偷偷拉起未运行的插件进程；点击各来源卡片的「查询任务」才会按需读取实时快照。',
  'task.zeroWakeupHintTip':'宿主直接从已验签插件控制快照返回声明了 service:runner / service:job 的插件清单，零子进程拉起成本；只有您主动点击查询按钮时才按需通信。',

  'source.cap.runner':'运行环境工具链 (service:runner)',
  'source.cap.job':'受管作业服务 (service:job)',
  'source.capBadgeTip':'该插件通过宿主标准能力总线导出了 {cap} 接口，作用范围为「{scope}」',
  'source.scope.user':'用户级',
  'source.scope.workspace':'工作区级',
  'source.scope.session':'会话级',
  'source.scope.task':'任务级',
  'source.scope.run':'单轮运行级',
  'source.supportCancel':'支持授权取消',
  'source.supportCancelTip':'支持通过原插件签发的 60 秒一次性授权码，在此页面跨插件安全取消正在运行的任务',
  'source.supportRetry':'支持授权重试',
  'source.supportRetryTip':'支持通过一次性授权码请求原插件以新修订幂等重试失败任务',
  'source.readOnly':'只读任务观测',
  'source.readOnlyTip':'该任务来源仅开放只读任务进度与历史查询，不开放跨插件远程取消或重试',
  'source.pkgLineTip':'签名插件包标识：{pkg} · 当前已绑定版本号：{ver} · 导出贡献端点：{cid}',
  'source.scopeInputPlaceholder':'输入 {scope} 范围 ID（如工作区或会话标识）…',
  'source.scopeInputTip':'非用户级任务来源需要提供可验证的作用域 ID（scopeId）才能查询对应范围内的任务',
  'source.queryBtn':'查询任务',
  'source.refreshBtn':'刷新任务',
  'source.queryTip':'按需查询「{title}」当前的运行中任务与近期任务记录',
  'source.queryBusyTip':'正在读取「{title}」任务快照…',
  'source.queryScopeMissingTip':'请先在左侧输入框填写该来源所需的作用域 ID',
  'source.unqueriedHint':'尚未读取该来源实时任务（点击右上角「查询任务」按需拉取，避免无谓唤醒空闲插件进程）。',
  'source.verifiedEmpty':'已核实：该来源当前没有运行中或近期保留的任务记录。',
  'source.filteredEmpty':'该来源共有 {total} 条记录，但当前筛选条件下无匹配项。',
  'source.loadMore':'加载更多历史记录',
  'source.loadMoreTip':'按分页游标继续读取「{title}」的下一批近期任务记录',

  'task.kind.toolchain.install':'受管运行环境下载与隔离部署',
  'task.kind.fallback':'受管后台任务 ({kind})',
  'task.kindTip':'任务业务类型：{label}（原始协议标识：{kind}），由「{source}」受管执行',
  'task.state.queued':'排队中',
  'task.state.running':'运行中',
  'task.state.waiting_for_approval':'等待原入口审批',
  'task.state.canceling':'取消待确认',
  'task.state.canceled':'已取消',
  'task.state.completed':'已完成',
  'task.state.failed':'执行失败',
  'task.state.unknown':'结果待核对',
  'task.stateTip':'当前任务生命周期状态：{state}（状态修订号 r{rev}，每次状态跃迁单调递增以防止过期指令误操作）',

  'task.phase.downloading':'正在下载校验归档',
  'task.phase.seed':'正在核验离线内置种子包',
  'task.phase.extracting':'正在解压并原子替换环境',
  'task.phase.builtin-npm':'正在装载宿主内置 npm 工具链',
  'task.phase.fallback':'阶段：{phase}',
  'task.progressTip':'当前执行阶段：{phase} {bytes}',

  'task.metaLine':'任务 ID：{id} · 修订 r{rev} · 开始：{start} · 用时：{duration}',
  'task.metaLineTip':'唯一任务标识 {id}，当前状态修订 r{rev}，启动时刻 {start}，累计耗时 {duration}',
  'task.errorLine':'终止原因码：{code}',
  'task.errorLineTip':'来源插件记录的结构化终止或异常原因代码：{code}',
  'task.approvalHint':'该任务正等待权限或参数审批，请前往发起该任务的原工作台或设置入口处理（资源页不跳级代行审批）。',
  'task.unknownHint':'结果待核对（Unknown）：连接曾中断或超时，为避免重复副作用已禁止自动重试，请点击「核对最新状态」向来源插件确认真实结果。',
  'task.cancelingHint':'已向来源插件传达取消请求，正在等待子进程清理与结账确认（非终态，系统将自动复核）…',

  'task.verifyBtn':'核对最新状态',
  'task.verifyBtnTip':'仅执行只读状态查询，核实该任务的真实终态而不触发任何重复执行',
  'task.cancelOpenBtn':'授权取消…',
  'task.cancelOpenTip':'展开一次性授权码输入栏，安全取消由「{title}」启动的运行中任务',
  'task.retryOpenBtn':'授权重试…',
  'task.retryOpenTip':'展开一次性授权码输入栏，请求「{title}」按幂等新任务重新执行',
  'task.authGuide':'跨插件安全边界：请前往「{title}」设置页点击「签发资源页取消码」（60 秒一次性有效，也可直接在该插件原页面取消），粘贴至下方确认：',
  'task.authPlaceholder':'粘贴 60 秒一次性授权码（仅驻留内存，绝不落盘或写入日志）…',
  'task.authInputTip':'粘贴由任务所属插件签发的一次性授权码，用完即焚',
  'task.authConfirmCancel':'确认取消任务',
  'task.authConfirmCancelTip':'携带一次性授权码与当前修订号 r{rev} 请求来源插件安全中止该任务',
  'task.authConfirmRetry':'确认重试任务',
  'task.authConfirmRetryTip':'携带一次性授权码请求来源插件重新调度执行该任务',
  'task.authTokenEmptyTip':'请先粘贴由来源插件签发的一次性授权码',
  'task.authClose':'收起',
  'task.authCloseTip':'关闭授权码输入栏并清空已输入的临时字符',

  'task.err.task_source_changed':'任务来源插件版本或启用状态已变更，已自动同步最新来源清单，请重新核对。',
  'task.err.task_source_unavailable':'任务来源当前不可用或已断开连接（可能已停用或退出），请刷新来源列表核实。',
  'task.err.task_source_timed_out':'访问任务来源超时（3 秒）：当前结果待核对，系统不会自动重发取消或重试操作，请点击「刷新任务」核实。',
  'task.err.task_changed':'该任务状态或修订号已发生变化（可能已完成或已取消），已为你刷新最新状态，未重复执行旧操作。',
  'task.err.task_cancel_not_authorized':'取消未获授权：一次性授权码无效、已超过 60 秒有效期或不属于该任务修订，请在原插件设置页重新签发或直接取消。',
  'task.err.task_cursor_expired':'分页游标已过期，已自动回到最新第一页任务记录。',
  'task.err.task_scope_required':'该来源属于非用户级作用域，请先输入有效的作用域 ID 后再查询。',
  'task.err.generic':'任务操作未完成（状态码：{code}），已保留安全边界，请刷新核对。',

  'toast.copiedRedacted':'已复制脱敏诊断快照（不含任何路径、进程名、命令或令牌）',
  'toast.released':'已暂停实时采样并通知后台释放快照缓存',
  'toast.resumed':'已恢复实时按需采样',
  'toast.cancelAccepted':'来源已接受取消请求（状态：{state}），正在复核最终收尾状态…',
  'toast.retryAccepted':'来源已接受重试请求（新任务 ID：{id}）',
})

const KNOWN_SOURCE_TITLES=Object.freeze({
  'shiqi.env.git':'Git 基础环境',
  'shiqi.env.node':'Node.js 基础环境',
  'shiqi.env.python':'Python 基础环境',
  'shiqi.agent-hub':'Agent 接入与管理中心',
  'shiqi.git':'Git 版本管理工作台',
  'shiqi.conversation':'对话工作台',
  'shiqi.sessions':'对话与会话管理',
})

const SEMANTIC_PROCESS_CATALOG=Object.freeze({
  'host-main':{groupKey:'host',roleKey:'role.host',roleTipKey:'role.hostTip'},
  'chromium-renderer-shell':{groupKey:'shell',roleKey:'role.shellRenderer',roleTipKey:'role.shellRendererTip'},
  'chromium-renderer-sandbox':{groupKey:'shell',roleKey:'role.sandboxRenderer',roleTipKey:'role.sandboxRendererTip'},
  'chromium-gpu':{groupKey:'shell',roleKey:'role.gpu',roleTipKey:'role.gpuTip'},
  'chromium-network':{groupKey:'shell',roleKey:'role.network',roleTipKey:'role.networkTip'},
  'chromium-storage':{groupKey:'shell',roleKey:'role.storage',roleTipKey:'role.storageTip'},
  'chromium-audio':{groupKey:'shell',roleKey:'role.audio',roleTipKey:'role.audioTip'},
  'market-search':{groupKey:'shell',roleKey:'role.marketSearch',roleTipKey:'role.marketSearchTip'},
  'electron-utility-node':{groupKey:'shell',roleKey:'role.utility',roleTipKey:'role.utilityTip'},
  'chromium-utility':{groupKey:'shell',roleKey:'role.utility',roleTipKey:'role.utilityTip'},
  'chromium-crashpad':{groupKey:'shell',roleKey:'role.crashpad',roleTipKey:'role.crashpadTip'},
  'plugin-worker':{groupKey:'shell',roleKey:'role.pluginWorker',roleTipKey:'role.pluginWorkerTip'},
  'self-worker':{groupKey:'self',roleKey:'role.monitor',roleTipKey:'role.monitorTip'},
  'self-sampler':{groupKey:'self',roleKey:'role.sampler',roleTipKey:'role.samplerTip'},
  'win-conhost':{groupKey:'tools',roleKey:'role.conhost',roleTipKey:'role.conhostTip'},
  'tool-git':{groupKey:'tools',roleKey:'role.toolGit',roleTipKey:'role.toolGitTip'},
  'tool-git-remote':{groupKey:'tools',roleKey:'role.toolGit',roleTipKey:'role.toolGitTip'},
  'tool-git-lfs':{groupKey:'tools',roleKey:'role.toolGit',roleTipKey:'role.toolGitTip'},
  'tool-posix-shell':{groupKey:'tools',roleKey:'role.toolShell',roleTipKey:'role.toolShellTip'},
  'tool-node':{groupKey:'tools',roleKey:'role.toolNode',roleTipKey:'role.toolNodeTip'},
  'tool-ripgrep':{groupKey:'tools',roleKey:'role.toolSearch',roleTipKey:'role.toolSearchTip'},
  'agent-claude':{groupKey:'tools',roleKey:'role.toolAgent',roleTipKey:'role.toolAgentTip'},
  'agent-codex':{groupKey:'tools',roleKey:'role.toolAgent',roleTipKey:'role.toolAgentTip'},
  'tool-shell':{groupKey:'tools',roleKey:'role.toolShell',roleTipKey:'role.toolShellTip'},
  'tool-archive':{groupKey:'tools',roleKey:'role.toolArchive',roleTipKey:'role.toolArchiveTip'},
  'tool-external':{groupKey:'tools',roleKey:'role.toolChild',roleTipKey:'role.toolChildTip'},
})

let currentLocale='zh-CN'
const localeListeners=new Set()

export function resourcesText(key,vars=null){
  const raw=RESOURCES_LOCALE_ZH_CN[key]??key
  if(!vars)return raw
  return raw.replace(/\{([a-zA-Z0-9_]+)\}/g,(_,k)=>vars[k]!==undefined&&vars[k]!==null?String(vars[k]):'')
}

export function subscribeResourcesLocale(fn){
  if(typeof fn!=='function')return ()=>{}
  localeListeners.add(fn)
  return ()=>localeListeners.delete(fn)
}

export function getResourcesLocale(){
  return currentLocale
}

export function friendlySourceTitle(source){
  const raw=typeof source?.title==='string'?source.title.trim():''
  if(raw&&raw!==source?.packageId)return raw
  return KNOWN_SOURCE_TITLES[source?.packageId]||raw||String(source?.packageId||'')
}

export function resourcesHostContributions(packageId=RESOURCES_PACKAGE){
  const rows=[
    {
      contract:HOST_CONTRIBUTION,
      id:RESOURCES_BACKEND_ID,
      family:'service',
      point:'service',
      scope:'user',
      required:true,
      permissions:['process.spawn'],
    },
    {
      contract:HOST_CONTRIBUTION,
      id:RESOURCES_SETTINGS_ID,
      family:'view',
      point:'settings',
      scope:'user',
      required:true,
      permissions:[],
    },
  ]
  for(const row of rows){
    const res=admitHostContribution(row,()=>true)
    if(res.status!=='supported')throw Error(`invalid resources contribution: ${row.id}`)
  }
  return {contract:HOST_CONTRIBUTION,packageId,contributions:rows}
}

export function formatBytesMetric(bytes,unavailableLabel=resourcesText('metric.unavailable')){
  if(!Number.isFinite(bytes)||bytes<0)return unavailableLabel
  if(bytes>=1024**3)return `${(bytes/1024**3).toFixed(2)} GiB`
  if(bytes>=1024**2)return `${(bytes/1024**2).toFixed(1)} MiB`
  if(bytes>=1024)return `${(bytes/1024).toFixed(0)} KiB`
  return `${Math.round(bytes)} B`
}

export function formatCpuMetric(cpu,waitingLabel=resourcesText('row.cpuWaiting')){
  if(cpu===null||cpu===undefined||!Number.isFinite(cpu))return waitingLabel
  return `${cpu.toFixed(1)}%`
}

function inferSemanticKind(row,rootPid,rootExe){
  if(row.role==='host'||row.pid===rootPid)return 'host-main'
  if(row.role==='monitor')return 'self-worker'
  if(row.role==='sampler')return 'self-sampler'

  const reported=typeof row.processKind==='string'?row.processKind.trim():''
  if(reported&&Object.hasOwn(SEMANTIC_PROCESS_CATALOG,reported))return reported
  if(reported==='chromium-renderer')return 'chromium-renderer-sandbox'

  const lower=String(row.name||'').toLowerCase()
  if(rootExe&&lower===rootExe&&row.ppid===rootPid)return 'plugin-worker'
  if(lower==='conhost.exe'||lower==='openconsole.exe')return 'win-conhost'
  if(lower==='git.exe')return 'tool-git'
  if(lower==='git-remote-https.exe'||lower==='git-remote-http.exe')return 'tool-git-remote'
  if(lower==='git-lfs.exe')return 'tool-git-lfs'
  if(lower==='bash.exe'||lower==='sh.exe'||lower==='bash'||lower==='sh')return 'tool-posix-shell'
  if(lower==='node.exe'||lower==='node')return 'tool-node'
  if(lower==='rg.exe'||lower==='rg')return 'tool-ripgrep'
  if(lower==='claude.exe'||lower==='claude')return 'agent-claude'
  if(lower==='codex.exe'||lower==='codex')return 'agent-codex'
  if(lower==='powershell.exe'||lower==='pwsh.exe'||lower==='cmd.exe')return 'tool-shell'
  if(lower==='7z.exe'||lower==='7za.exe'||lower==='tar.exe')return 'tool-archive'
  return 'tool-external'
}

/**
 * Computes tree depth, semantic group classification, and plain-Chinese human explanations
 * from verified OS process rows without fabricating package attribution or exposing paths.
 */
export function computeResidentSnapshotSummary(snapshot){
  const rawRows=Array.isArray(snapshot?.processes)?snapshot.processes:[]
  const liveRows=rawRows.filter(row=>row&&row.role!=='sampler')
  const metrics=['workingSetBytes','privateCommitBytes','privateWorkingSetBytes','cpuPercentOfCore']
  const totals=Object.fromEntries(metrics.map(metric=>{
    const measured=liveRows.filter(row=>row[metric]!==null&&row[metric]!==undefined&&Number.isFinite(row[metric]))
    return [metric,{
      value:measured.length?measured.reduce((acc,row)=>acc+row[metric],0):null,
      measured:measured.length,
    }]
  }))
  return {
    totalCount:liveRows.length,
    totals,
    liveRows,
  }
}

export function classifyProcessRows(snapshot,{excludeTransientSampler=false}={}){
  const rawRows=Array.isArray(snapshot?.processes)?snapshot.processes:[]
  const rows=excludeTransientSampler?rawRows.filter(r=>r&&r.role!=='sampler'):rawRows
  const byPid=new Map(rows.map(r=>[r.pid,r]))
  const rootRow=rows.find(r=>r.pid===snapshot?.rootPid)||rows.find(r=>r.role==='host')||null
  const rootExe=(rootRow?.name||'').toLowerCase()

  const depthCache=new Map()
  const getDepth=(pid,guard=0)=>{
    if(depthCache.has(pid))return depthCache.get(pid)
    const row=byPid.get(pid)
    if(!row||row.pid===snapshot?.rootPid||!row.ppid||!byPid.has(row.ppid)||guard>32){
      depthCache.set(pid,0)
      return 0
    }
    const d=1+getDepth(row.ppid,guard+1)
    depthCache.set(pid,d)
    return d
  }

  return rows.map(row=>{
    const depth=getDepth(row.pid)
    const semanticKind=inferSemanticKind(row,snapshot?.rootPid,rootExe)
    const spec=SEMANTIC_PROCESS_CATALOG[semanticKind]||SEMANTIC_PROCESS_CATALOG['tool-external']
    const vars={name:row.name||'unknown',pid:row.pid,ppid:row.ppid}
    return {
      ...row,
      depth,
      semanticKind,
      groupKey:spec.groupKey,
      roleKey:spec.roleKey,
      roleTipKey:spec.roleTipKey,
      displayTitle:resourcesText(`pkind.${semanticKind}.title`,vars),
      shortSummary:resourcesText(`pkind.${semanticKind}.short`,vars),
      dutyExplain:resourcesText(`pkind.${semanticKind}.duty`,vars),
      lifecycleExplain:resourcesText(`pkind.${semanticKind}.life`,vars),
    }
  })
}

export function sortProcessRows(rows,sortBy='privateMemory'){
  const list=[...rows]
  const primaryMem=r=>r.privateWorkingSetBytes??r.privateCommitBytes??r.workingSetBytes??-1
  if(sortBy==='cpu'){
    list.sort((a,b)=>(b.cpuPercentOfCore??-1)-(a.cpuPercentOfCore??-1)||primaryMem(b)-primaryMem(a)||a.pid-b.pid)
  }else if(sortBy==='workingSet'){
    list.sort((a,b)=>(b.workingSetBytes??-1)-(a.workingSetBytes??-1)||primaryMem(b)-primaryMem(a)||a.pid-b.pid)
  }else if(sortBy==='tree'){
    list.sort((a,b)=>a.depth-b.depth||a.pid-b.pid)
  }else{
    list.sort((a,b)=>primaryMem(b)-primaryMem(a)||(b.cpuPercentOfCore??-1)-(a.cpuPercentOfCore??-1)||a.pid-b.pid)
  }
  return list
}

/**
 * Strictly redacted diagnostic export:
 * NEVER includes tokens, process names, PIDs, command lines, file paths, task IDs, or user data!
 */
export function buildRedactedDiagnosticReport({describe,snapshot,sources,tasksBySourceKey,exportedAt=Date.now()}){
  const processes=Array.isArray(snapshot?.processes)?snapshot.processes:[]
  const roleCounts={host:0,monitor:0,sampler:0,descendant:0}
  for(const p of processes){
    if(Object.hasOwn(roleCounts,p.role))roleCounts[p.role]+=1
  }
  const taskStates={queued:0,running:0,waiting_for_approval:0,canceling:0,canceled:0,completed:0,failed:0,unknown:0}
  let queriedSources=0
  if(tasksBySourceKey instanceof Map){
    for(const entry of tasksBySourceKey.values()){
      if(!entry?.loaded)continue
      queriedSources+=1
      for(const item of entry.items||[]){
        if(Object.hasOwn(taskStates,item.state))taskStates[item.state]+=1
      }
    }
  }
  return {
    schema:'s17.resources.redacted-diagnostic/1',
    exportedAt,
    backend:{
      schema:describe?.schema??null,
      supportsProcessSampling:Boolean(describe?.supportsProcessSampling),
      packageAttribution:snapshot?.packageAttribution??describe?.packageAttribution??'monitor-only',
    },
    resources:snapshot?{
      status:snapshot.status,
      capturedAt:snapshot.capturedAt??null,
      platform:snapshot.platform??null,
      arch:snapshot.arch??null,
      observedProcessCount:snapshot.observedProcessCount??processes.length,
      roleCounts,
      totals:snapshot.totals??null,
    }:null,
    tasks:{
      discoveredSourceCount:Array.isArray(sources)?sources.length:0,
      queriedSourceCount:queriedSources,
      stateCounts:taskStates,
    },
  }
}
