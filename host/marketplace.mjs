import {randomUUID} from 'node:crypto'
import {compareVersions} from '../plugins/sdk/semver.mjs'
import {MARKETPLACE,CATALOG_LIMIT,MARKETPLACE_ARCHIVE_LIMIT,OFFICIAL_PLUGIN_ARCHIVE_LIMIT,
  acquireMarketplace,acquireOfficialPlugin,admitCatalog,admitMarketplace,admitOfficialPluginArchive,
  fetchVerifiedCatalog,resolveCatalogUrls} from '../plugins/marketplace/catalog.mjs'
import {acquireAndVerifyCommunityPlugin,acquireCommunityRelease,verifyStoredCommunityArchive} from '../plugins/marketplace/community-feed.mjs'
import {assertAuthorCompatibility,inspectAuthorPackage,AUTHOR_DECLARATION,AUTHOR_RUNTIME_ARCHIVE_BYTES,
  AUTHOR_RUNTIME_DELIVERY,AUTHOR_RUNTIME_PACKAGES,AUTHOR_VIEW_PACKAGES} from './plugin-interface.mjs'
import {AUTHOR_VIEW_ARCHIVE_BYTES} from '../plugins/sdk/author-contribution.mjs'
import {OFFICIAL_PLUGIN,OFFICIAL_SKIN,COMMUNITY_SKIN,isAuthorSkin} from '../plugins/marketplace/author-market-release.mjs'
import {acquireSkinRelease,readInstalledSkin} from '../plugins/marketplace/skin-release.mjs'
import {installedDockContributions} from './dock-contributions.mjs'
import {AUTHOR_SETTINGS_BYTES,validateAuthorSettings} from '../plugins/sdk/author-frontend.mjs'
import {isDarkPalette,SKIN_ARCHIVE_MAX_BYTES,SKIN_COMMUNITY_ARCHIVE_MAX_BYTES} from '../plugins/sdk/skin-contract.mjs'
import {canonicalJson,sha256} from '../plugins/sdk/sign.mjs'
import {PagedDirectory} from '../plugins/marketplace/paged-directory.mjs'

const skinReference=(publisher,signingKey,packageId,id)=>'skin:'+sha256(canonicalJson([publisher,signingKey,packageId,id]))
const admitSkinCatalog=(bytes,source,now)=>{
  const catalog=admitCatalog(bytes,source,now)
  if([...catalog.entries.values()].some(row=>!isAuthorSkin(row.packageId)))throw Error('skin directory contains a plugin')
  return catalog
}
const catalogWitness=({sequence,hash})=>({sequence,hash})
const matchesWatermark=(catalog,watermark)=>Boolean(catalog&&watermark&&
  catalog.sequence===watermark.sequence&&catalog.hash===watermark.hash)
const acceptsWatermark=(catalog,watermark)=>!watermark||catalog.sequence>watermark.sequence||
  matchesWatermark(catalog,watermark)

const OFFICIAL_METADATA={
  'shiqi.marketplace':{
    title:'插件市场',
    summary:'浏览、搜索并管理官方与第三方插件，支持版本升级、停用与一键回退。',
    overview:[
      '## 功能简介',
      '插件市场为您提供统一的桌面扩展发现与版本管理界面，将**官方插件**与**第三方插件**分栏独立呈现，互不混排。',
      '## 主要特性',
      '- **官方与第三方严格分轨**：官方插件仅通过十七°OS 内嵌根公钥签名的官方目录发布；第三方插件由开发者独立托管并自签名，首次安装自动锁定作者公钥。',
      '- **独立搜索进程**：检索词在受限独立进程中匹配，不阻塞主界面交互。',
      '- **安全升级与回退**：保留上一已核验版本快照，升级后可随时一键回退或停用。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'核心扩展',
    requestedPermissions:[],
  },
  'shiqi.skin.warm':{
    title:'宣纸暖白',
    summary:'十七°OS 系统内置默认主题：温润宣纸暖白底色配松石青点缀，柔和护眼，适合日间长时间阅读、写作与代码协作。',
    overview:[
      '## 主题色彩与特点',
      '采用十七°OS 标志性的温润宣纸暖白底色与松石青品牌点缀色，降低纯白背景刺眼感，让文字层级清晰温润，同时作为系统默认安全基线常驻可用。',
      '## 细节与体验',
      '- **高可读对比度**：所有正文、次级说明与强调按钮均通过 WCAG 2.1 AA 对比度自动核验。',
      '- **系统内置默认合一**：无需重复下载安装，随时可在「我的皮肤」或「常规外观」一键切回。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.night':{
    title:'玄墨夜青',
    summary:'深邃玄黑墨底配碧玉夜青点缀，具备「沉墨外框 → 低眩光主岛 → 悬浮卡片」三级暗夜景深，深夜久看不刺眼。',
    overview:[
      '## 主题色彩与特点',
      '专为夜间与暗光工作环境精调的三级景深深色主题：外框玄墨黑沉底、工作区浮岛与悬浮卡片层次分明，搭配莹润夜青强调色，避免纯黑高反差光晕感。',
      '## 细节与体验',
      '- **默认深色优先**：选中后立即进入深色模式，最低对比度 ≥ 6.64:1。',
      '- **零权限纯外观包**：仅包含经过签名的色彩令牌配置，不申请任何系统权限。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.ocean':{
    title:'深海极光',
    summary:'深邃北极海蓝配极光流体壁纸、磨砂玻璃主岛、极光漂移动效与全胶囊圆润窗控，沉浸感十足。',
    overview:[
      '## 主题特点（Rich Skin v1.1 动态壁纸与形态皮肤）',
      '- **内置极光波纹矢量壁纸 + 磨砂玻璃浮岛**：自带本地极光流体壁纸图层与半透明毛玻璃主岛，零外网请求即可呈现深海景深。',
      '- **极光漂移动效 + 胶囊窗控簇**：搭载低功耗 GPU `aurora-drift` 环境极光呼吸动效（开启减少动画时自动静止），并将按钮与顶栏窗控簇统一重塑为圆润胶囊形态。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.obsidian':{
    title:'曜石霓虹',
    summary:'黑曜石赛博网格背景融合霓虹脉冲光效、斜切机甲棱角控件与发光边框主岛，极具未来终端氛围。',
    overview:[
      '## 主题特点（Rich Skin v1.1 赛博机甲形态皮肤）',
      '- **赛博网格背景 + 霓虹脉冲动效**：主画布与浮岛呈现精密紫晶赛博网格与底部 `cyber-pulse` 呼吸光晕。',
      '- **斜切棱角窗控与发光主岛**：全局按钮、顶栏窗控与侧栏采用 `cyber-cut` 45° 机甲斜切多边形轮廓与 `neon-frame` 霓虹描边主岛。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.nordic':{
    title:'北欧雾蓝',
    summary:'斯堪的纳维亚冰川晨雾浅色与峡湾深色双模式主题，干净清爽、现代理性。',
    overview:[
      '## 主题特点',
      '日间冰川雾蓝白底色配皇室蓝，夜间平滑过渡至静谧峡湾夜蓝，支持浅色/深色双模式切换。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.sakura':{
    title:'樱粉微光',
    summary:'自带春樱花瓣微光壁纸、丝绸流光动效、圆润珠点窗控与悬浮玻璃侧栏，轻盈灵动且高对比度清晰可读。',
    overview:[
      '## 主题特点（Rich Skin v1.1 双模式壁纸与圆珠窗控皮肤）',
      '- **双模式春樱花瓣矢量壁纸**：内置日间春樱瓷白与夜间晚樱丝绒两套专属本地壁纸及遮罩层，兼顾唯美纹理与高对比阅读。',
      '- **圆珠窗控 + 悬浮侧栏 + 弹跳微交互**：顶栏窗控与侧栏按钮重塑为精致圆珠形态（`orb-dots` + `floating-dock`），悬停自带轻盈微弹反馈。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.forest':{
    title:'松林苔影',
    summary:'汲取雨后冷杉与青苔色泽的自然森系双模式主题，舒缓眼部压力，带来沉静呼吸感。',
    overview:[
      '## 主题特点',
      '日间苔藓雾绿纸面配冷杉深绿，夜间化作幽静夜林与新叶翠绿，适合长时间深度写作与调研。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.skin.amber':{
    title:'琥珀拿铁',
    summary:'复古羊皮卷与烘焙浓缩咖啡色调的人文书卷风双模式主题，温暖醇厚、质感十足。',
    overview:[
      '## 主题特点',
      '日间醇厚羊皮纸米色配焦糖赤陶，夜间深烘浓缩咖啡暗色配暖琥珀金，大幅减少蓝光刺激。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'主题外观',
    requestedPermissions:[],
  },
  'shiqi.conversation':{
    title:'对话工作台',
    summary:'统一首页 AI 对话输入框与时间线工作区，支持多草稿记忆、图片粘贴、过程追踪与按需接入任意 Agent 核心。',
    overview:[
      '## 功能简介',
      '对话工作台直接融入十七°OS 原生首页，为您提供「进程序即新建任务」的极简 AI 协作入口，并与右侧/底部分栏面板同屏并排协作。',
      '## 主要特性',
      '- **完全物理与进程解耦**：未安装 Agent 核心时零空壳残留；接入任意 Agent 核心或对话管理插件后毫秒级动态挂载能力。',
      '- **多草稿与阅读进度记忆**：切换不同任务时自动恢复未发送草稿与上次滚动位置，中断运行在重启后自动失败关闭保护。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'对话与会话',
    requestedPermissions:[],
  },
  'shiqi.sessions':{
    title:'对话管理',
    summary:'独立的多项目目录、会话树、置顶归档与任务检索插件，激活顶栏 [◧] 首页左栏与全局对话管理面板。',
    overview:[
      '## 功能简介',
      '对话管理为十七°OS 提供跨项目的多会话组织、工作区目录绑定、置顶/归档回收站与万级会话毫秒级检索能力。',
      '## 主要特性',
      '- **顶栏 [◧] 空间联动**：启用后自动点亮宿主顶栏右上角 `[◧]` 空间槽位开关，随时收展 `252px` 首页项目与任务目录树。',
      '- **独立进程与存储**：会话目录独立持久化于专属插件数据区，支持单装浏览管理或与对话工作台无缝热插拔协同。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'对话与会话',
    requestedPermissions:[],
  },
  'shiqi.env.node':{
    title:'Node.js 基础环境',
    summary:'跨平台（Windows / macOS / Linux）自动检测与多源镜像免管理员静默补齐 Node.js & npm 运行时环境。',
    overview:[
      '## 功能简介',
      '为 Claude Code、Codex、Gemini CLI、Qwen Code、OpenCode 及各类 `npx` MCP 工具提供开箱即用的底层 Node.js 与 npm 运行时支撑。',
      '## 主要特性',
      '- **全平台深度探测**：自动扫描系统 PATH、nvm、fnm、Volta、Homebrew 等安装路径，图形界面冷启动不漏检。',
      '- **缺失即多源自动静默安装**：本机未安装或版本低于 v18 时，无需弹窗打断，后台自动优选国内高速镜像（淘宝 npmmirror / 华为云 / 腾讯云 / 清华 TUNA / 官方源自动回退）下载官方便携版并强校验 `SHASUMS256` 解压至十七°OS 数据目录，不写 C 盘、不污染系统环境变量。',
    ].join('\n'),
    licenseType:'open-source',
    license:'MIT',
    repositoryUrl:'https://github.com/canyexuanfan/17OS',
    category:'运行环境',
    requestedPermissions:['network.https','process.spawn'],
  },
  'shiqi.env.git':{
    title:'Git 基础环境',
    summary:'跨平台自动识别与多源镜像免管理员静默部署便携版 Git 及 Git Bash（自动规避 macOS Xcode 弹窗与 WSL 空壳）。',
    overview:[
      '## 功能简介',
      '为 Git 版本管理面板及 Claude Code（`CLAUDE_CODE_GIT_BASH_PATH`）、Codex 等全部 Agent CLI 提供可靠的跨系统 Git 与 POSIX Bash 环境。',
      '## 主要特性',
      '- **零弹窗安全探测**：自动过滤 Windows `System32\\bash.exe` WSL 空壳与未装 Xcode CLT 时的 macOS `/usr/bin/git` 系统弹窗桩。',
      '- **六端便携包多源自动补齐**：检测到缺失时后台自动从国内高速镜像与官方源回退下载校验便携版 Git（Windows 部署含完整 Git Bash 的 PortableGit，macOS / Linux 部署自包含可重定位 Git 与 CA 证书），开箱即用。',
    ].join('\n'),
    licenseType:'open-source',
    license:'MIT',
    repositoryUrl:'https://github.com/canyexuanfan/17OS',
    category:'运行环境',
    requestedPermissions:['network.https','process.spawn'],
  },
  'shiqi.git':{
    title:'Git 版本管理',
    summary:'首页内嵌式可视化 Git 工作台面板：暂存区/工作区双域变更、双列行号 Diff、贝塞尔分支合并图谱与多 Agent Worktree 管理。',
    overview:[
      '## 功能简介',
      '专为 AI 辅助研发打造的首页分栏 Git 版本管理面板，通过顶栏右上角 `[◨]` 右栏或 `[⬓]` 底栏即可与首页对话同屏并排打开，也可一键 `[⤢]` 扩大化铺满整个首页。',
      '## 主要特性',
      '- **双域变更与精细 Diff**：清晰拆分暂存区与工作区修改，支持单文件双列行号 Unified Diff 检视、二次确认放弃修改与快捷 Commit / Amend。',
      '- **DAG 提交分支图谱与隔离 Worktree**：内置三次贝塞尔 SVG 分支拓扑图、Stash 贮藏及 `GIT_LFS_SKIP_SMUDGE=1` 轻量 Worktree 创建；安装 `Git 基础环境` 后在裸机亦可零配置运行。',
    ].join('\n'),
    licenseType:'open-source',
    license:'MIT',
    repositoryUrl:'https://github.com/canyexuanfan/17OS',
    category:'开发与创作',
    requestedPermissions:['process.spawn','workspace.read','workspace.write'],
  },
  'shiqi.env.python':{
    title:'Python 基础环境',
    summary:'跨平台（Windows / macOS / Linux）自动检测与多源镜像免管理员静默补齐 Python 3.12 & uv 运行时环境。',
    overview:[
      '## 功能简介',
      '为 Kimi Code CLI、Aider、各类 uvx / Python MCP 服务及自动化脚本提供零配置、跨平台隔离的 Python 与 `uv` 高速包管理工具链。',
      '## 主要特性',
      '- **深度识别并过滤系统假桩**：自动扫描本机 PythonCore 注册表、Anaconda / Miniforge、pyenv、Homebrew 与非 C 盘目录，自动过滤 Windows `WindowsApps\\python.exe` 商店空壳桩与未装 CLT 时的 macOS `/usr/bin/python3` 弹窗桩。',
      '- **免管理员多源静默部署**：本机未安装合格 Python (>= 3.10) 或 `uv` 时，自动多源回退下载 SHA-256 锁定的官方 `uv` 并在插件数据目录内部署便携版 CPython 3.12，内置清华 TUNA / 阿里云 / 腾讯云 / 华为云 PyPI 镜像加速，全程不写 C 盘、不改全局环境变量。',
    ].join('\n'),
    licenseType:'open-source',
    license:'MIT',
    repositoryUrl:'https://github.com/canyexuanfan/17OS',
    category:'运行环境',
    requestedPermissions:['network.https','process.spawn'],
  },
  'shiqi.agent-hub':{
    title:'Agent 接入与管理',
    summary:'自动探测本机 20+ 款国内外 CLI Agent 与桌面 IDE，支持联动插件市场自动补齐 Node.js / Python / Git 环境并一键内置安装。',
    overview:[
      '## 功能简介',
      '统一扫描并管理 Claude Code、Codex、Gemini CLI、Qwen Code、DeepSeek Harness、Kimi CLI、Aider、Antigravity、Trae、Cursor、Qoder、ZCode、CodeBuddy 等全谱系研发 Agent。',
      '## 主要特性',
      '- **全盘与注册表深度探测**：自动识别非系统盘安装、Windows 注册表、macOS 应用包及用户目录中的 CLI 与 IDE 本体。',
      '- **跨插件自动补齐运行环境**：点击一键内置安装时，若缺失所需的 `Node.js / Python / Git 基础环境` 插件，自动通过跨插件市场总线下载验签安装并启用，单次点击开箱即用。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'Agent 与模型',
    requestedPermissions:['network.https','process.spawn','workspace.read','workspace.write'],
  },
  'shiqi.resources':{
    title:'资源与任务',
    summary:'融入「设置 → 运行状态」的通俗化进程职责解读、独占物理内存/CPU 实时观测与跨插件后台任务安全取消面板。',
    overview:[
      '## 功能简介',
      '用大白话清晰翻译每个子进程的真实职责与自动释放时机，实时观测专用工作集与单核 CPU 占比，并按需发现、安全取消各插件后台任务。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'运行状态',
    requestedPermissions:['process.spawn'],
  },
  'shiqi.terminal':{
    title:'命令行终端',
    summary:'内置在工作台分栏中的多标签电脑命令行窗口：自动识别 PowerShell、CMD、Git Bash、WSL、Node.js 与 Python，一键复制粘贴与停止命令。',
    overview:[
      '## 功能简介',
      '为您提供开箱即用的内嵌命令行终端面板，可随时通过窗口右上角「底部分栏」或「右侧分栏」图标打开，与 AI 对话助手或专业插件同屏并排协作。',
      '## 主要特性',
      '- **自动识别本机环境**：无需手动填写路径，自动检测电脑上的 PowerShell、CMD、Git Bash、WSL、Zsh、Bash、Node.js 与 Python 交互环境，点下拉箭头即可一键切换新建。',
      '- **小白友好的快捷操作**：自带「复制」「粘贴」「停止命令 (Ctrl+C)」「清屏」「重开」快捷按钮，并自动跟随当前主题皮肤实时切换深浅配色。',
      '- **零残留进程自动回收**：关闭终端标签或停用插件时，后台自动清理对应命令行及子进程，绝不残留后台占用。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'开发与创作 · 基础必备',
    requestedPermissions:['process.spawn'],
  },
  'chatinsight.core':{
    title:'ChatInsight 微信分析',
    summary:'微信聊天记录检索、群聊重点总结与待办提炼工作台底座，支持随时呼出右侧 AI 对话助手与底部分栏并排协作。',
    overview:[
      '## 功能简介',
      '在左侧导航栏挂载专属的微信分析工作区入口，采用纯净无打扰的单页沉浸布局，并可按需选装聊天检索、群聊总结等微信分析扩展包。',
    ].join('\n'),
    licenseType:'proprietary',
    license:null,
    repositoryUrl:null,
    category:'微信分析',
    requestedPermissions:[],
  },
}

const isDeliveredPluginRecord=record=>record?.delivery===AUTHOR_DECLARATION||
  record?.delivery===AUTHOR_RUNTIME_DELIVERY||record?.delivery===OFFICIAL_PLUGIN

function publicCommunityEntry({archiveSignature,catalog,catalogDigest,previous,uiActivation,uiSettings,...entry}){
  return previous?{...entry,previousVersion:previous.version}:entry
}

function publicProjection(row,entry){
  const lease=entry.uiActivation?{digest:entry.sha256,activation:entry.uiActivation}:undefined
  const rawMetaCat=entry.category||OFFICIAL_METADATA[entry.packageId]?.category||''
  const rawPkgTitle=entry.title||OFFICIAL_METADATA[entry.packageId]?.title||''
  const withCat=obj=>({
    ...obj,
    ...(rawMetaCat?{category:rawMetaCat}:{}),
    ...(rawPkgTitle?{packageTitle:rawPkgTitle}:{}),
  })
  if(row.kind==='action'){
    if(!lease)return
    const {effect,...action}=row
    return {...action,lease}
  }
  if(row.kind==='service'||row.kind==='skin'||row.kind==='runtime-capability'||
    row.kind==='conversation-tab'||row.kind==='artifact'||row.kind==='open-file'||
    row.kind==='layout-grant')return
  if(row.delivery===AUTHOR_RUNTIME_DELIVERY){
    return lease?withCat({...row,lease}):undefined
  }
  if(row.kind==='composer')return lease?{...row,lease}:undefined
  if(row.form||row.actions?.length){
    if(lease)return withCat({...row,lease})
    const {form,actions,...text}=row
    return withCat(text)
  }
  return row.kind==='settings'?withCat(row):row
}

function currentSettings(entry,form){
  const stored=entry.uiSettings&&Object.hasOwn(entry.uiSettings,form.id)?entry.uiSettings[form.id]:undefined
  const valid=stored?.version===form.version?validateAuthorSettings(form.fields,stored.values):undefined
  const values=valid?.status==='valid'?valid.values:Object.fromEntries(form.fields.map(field=>[field.id,field.default]))
  return {revision:stored?.revision??0,values}
}

const legacyMarketVersion=version=>version==='1.0.0'||version==='2.0.0'
const marketInterfaceVersion=version=>!legacyMarketVersion(version)&&compareVersions(version,'0.2.0')>=0
const migrationMarketVersion=version=>typeof version==='string'&&/^0\.2\.[0-9]+$/.test(version)
const marketRecordDigests=state=>[state.active,state.previous]
  .flatMap(record=>[record?.archiveDigest,record?.catalogDigest]).filter(Boolean)
const marketSummary=verified=>verified?{version:verified.version,sha256:verified.sha256,search:verified.search}:null

function projectOfficialRelease(id,row){
  const meta={...(OFFICIAL_METADATA[row.packageId]??{}),...(row.meta??{})}
  const isSkin=isAuthorSkin(row.packageId)
  const skinName={'shiqi.skin.warm':'宣纸暖白','shiqi.skin.night':'玄墨夜青'}[row.packageId]
  return {
    id,
    packageId:row.packageId,
    version:row.version,
    publisher:row.authorPublisher,
    signingKey:row.signingKey,
    packageSha256:row.packageSha256,
    sourceUrl:row.source,
    supported:row.packageId===MARKETPLACE?marketInterfaceVersion(row.version):true,
    title:meta.title??(isSkin?(skinName??('主题外观 · '+row.packageId.slice('shiqi.skin.'.length))):row.packageId),
    summary:meta.summary??(isSkin?'十七°OS 官方设计的界面配色主题包，零系统权限即可安全切换。':'十七°OS 官方发布与维护的功能扩展插件。'),
    overview:meta.overview??'',
    licenseType:meta.licenseType??'proprietary',
    license:meta.license??null,
    repositoryUrl:meta.repositoryUrl??null,
    category:meta.category??(isSkin?'主题外观':'官方插件'),
    requestedPermissions:meta.requestedPermissions??[],
  }
}

export class Marketplace {
  #paged
  #catalog
  #skinCatalog
  #plan
  #busy=false
  #serviceBusy=false
  #view=0
  #directory
  #skinDirectory
  #inspectedCache=new Map()
  constructor({store,source,skinSource=null,fetcher,archives,marketArchives,communityCatalog=new Map(),communitySkinCatalog=new Map(),
    catalogCache=null,skinCatalogCache=null,onDownloadProgress=null,now=Date.now}){
    this.store=store
    this.source=source
    this.#paged=new PagedDirectory({source,fetcher,now})
    this.skinSource=skinSource
    this.fetcher=fetcher
    this.communityCatalog=communityCatalog
    this.communitySkinCatalog=communitySkinCatalog
    this.catalogCache=catalogCache
    this.skinCatalogCache=skinCatalogCache
    this.archives=archives
    this.marketArchives=marketArchives
    this.onDownloadProgress=typeof onDownloadProgress==='function'?onDownloadProgress:null
    this.now=now
  }
  #progressReporter(scope,packageId,version=null){
    if(!this.onDownloadProgress)return null
    const startedAt=Date.now()
    let lastEmitAt=0
    return (ev={})=>{
      try{
        const nowMs=Date.now()
        const phase=ev.phase||'downloading'
        const done=Math.max(0,Number(ev.downloadedBytes)||0)
        const total=Math.max(0,Number(ev.totalBytes)||0)
        const isEdge=phase!=='downloading'||done===0||(total>0&&done>=total)
        if(!isEdge&&nowMs-lastEmitAt<90)return
        lastEmitAt=nowMs
        const elapsedMs=Math.max(1,nowMs-startedAt)
        const speedBps=elapsedMs>=80&&done>0?Math.round((done*1000)/elapsedMs):0
        const percent=total>0?Math.min(100,Math.round((done/total)*100)):null
        this.onDownloadProgress({
          scope,
          packageId,
          version,
          phase,
          downloadedBytes:done,
          totalBytes:total,
          percent,
          speedBps,
        })
      }catch{}
    }
  }
  async #installedWitness(record){
    if(!record)return null
    const {catalog,archive,catalogDigest,archiveDigest,signature,installedAt,releaseId}=record
    if(!Number.isSafeInteger(installedAt)||installedAt>this.now())throw Error('invalid installation witness')
    const catalogBytes=catalogDigest?await this.marketArchives.read(catalogDigest,CATALOG_LIMIT):Buffer.from(catalog,'base64')
    const proof=admitCatalog(catalogBytes,this.source,installedAt)
    const release=proof.entries.get(releaseId)
    if(!release||archiveDigest&&archiveDigest!==release.packageSha256)throw Error('installed release is not signed')
    const archiveBytes=archiveDigest?await this.marketArchives.read(archiveDigest,MARKETPLACE_ARCHIVE_LIMIT):Buffer.from(archive,'base64')
    return {...admitMarketplace(release,archiveBytes,Buffer.from(signature,'base64')),release}
  }
  async resolveMarketUi(live=()=>true){
    const state=await this.store.read()
    if(!state.enabled||!state.active)return null
    const verified=await this.#installedWitness(state.active)
    if(!verified?.uiFiles||!live()||(await this.store.read()).revision!==state.revision||!live())return null
    return verified
  }
  #communityDirectory(){
    return this.#directory??=Promise.resolve().then(()=>typeof this.communityCatalog==='function'
      ?this.communityCatalog():this.communityCatalog).catch(()=>null)
  }
  #communitySkinDirectory(){
    return this.#skinDirectory??=Promise.resolve().then(()=>typeof this.communitySkinCatalog==='function'
      ?this.communitySkinCatalog():this.communitySkinCatalog).catch(()=>null)
  }
  async #verifiedCachedReleases(state){
    if(this.#catalog&&this.now()<this.#catalog.expires&&
      (!state.watermark||(this.#catalog.sequence===state.watermark.sequence&&this.#catalog.hash===state.watermark.hash))){
      return [...this.#catalog.entries].map(([id,row])=>projectOfficialRelease(id,row))
    }
    if(!this.catalogCache)return undefined
    try{
      const bytes=await this.catalogCache.read()
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>CATALOG_LIMIT)return undefined
      const signed=admitCatalog(bytes,this.source,this.now())
      const wm=state.watermark
      if(wm&&(signed.sequence<wm.sequence||(signed.sequence===wm.sequence&&signed.hash!==wm.hash)))return undefined
      this.#catalog=signed
      return [...signed.entries].map(([id,row])=>projectOfficialRelease(id,row))
    }catch{
      return undefined
    }
  }
  async #verifiedCachedSkinReleases(watermark){
    if(!watermark)return undefined
    if(matchesWatermark(this.#skinCatalog,watermark)&&this.now()<this.#skinCatalog.expires){
      return [...this.#skinCatalog.entries].filter(([,row])=>isAuthorSkin(row.packageId))
        .map(([id,row])=>projectOfficialRelease(id,row))
    }
    if(!this.skinSource||!this.skinCatalogCache)return undefined
    try{
      const bytes=await this.skinCatalogCache.read()
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>CATALOG_LIMIT)return undefined
      const signed=admitSkinCatalog(bytes,this.skinSource,this.now())
      if(!matchesWatermark(signed,watermark))return undefined
      this.#skinCatalog=signed
      return [...signed.entries].filter(([,row])=>isAuthorSkin(row.packageId))
        .map(([id,row])=>projectOfficialRelease(id,row))
    }catch{
      return undefined
    }
  }
  async status(includeDirectory=false){
    const state=await this.store.read()
    const [verified,previousWitness]=await Promise.all([
      this.#installedWitness(state.active),this.#installedWitness(state.previous),
    ])
    const installed=marketSummary(verified),previous=marketSummary(previousWitness)
    const directory=includeDirectory?await this.#communityDirectory():undefined
    const skinDirectory=includeDirectory?await this.#communitySkinDirectory():undefined
    const cachedReleases=includeDirectory?await this.#verifiedCachedReleases(state):undefined
    const cachedSkinReleases=includeDirectory?await this.#verifiedCachedSkinReleases(state.watermark?.skin):undefined
    const plugins=state.community??[]
    const skins=await this.#publicSkins(plugins.filter(row=>row.delivery===OFFICIAL_SKIN))
    return {revision:state.revision,enabled:state.enabled,installed,previous,marketUiAvailable:Boolean(verified?.uiFiles),
      search:state.enabled&&installed?.search===true,
      skins,
      officialPlugins:plugins.filter(row=>row.delivery===OFFICIAL_PLUGIN).map(publicCommunityEntry),
      community:plugins.filter(row=>row.delivery!==OFFICIAL_SKIN&&row.delivery!==COMMUNITY_SKIN).map(publicCommunityEntry),
      communitySkins:plugins.filter(row=>row.delivery===COMMUNITY_SKIN).map(publicCommunityEntry),
      ...(includeDirectory?{
        communityCatalog:[...(directory?.values()??[])],
        communityCatalogUnavailable:directory===null,
        communitySkinCatalog:[...(skinDirectory?.values()??[])],
        communitySkinCatalogUnavailable:skinDirectory===null,
        ...(cachedReleases?{cachedReleases}:{}),
        ...(state.watermark?.skin?{cachedSkinReleases:cachedSkinReleases??[]}:{})
      }:{})}
  }
  async #readOfficialSkinWitness(record){
    let archiveBytes=null,catalogBytes=null
    if(record?.sha256||record?.catalogDigest){
      if(!this.archives)throw Error('皮肤签名档案库不可用')
      if(record.sha256)archiveBytes=await this.archives.read(record.sha256,SKIN_ARCHIVE_MAX_BYTES)
      if(record.catalogDigest)catalogBytes=await this.archives.read(record.catalogDigest,CATALOG_LIMIT)
    }
    try{return readInstalledSkin(record,this.source,this.now(),archiveBytes,catalogBytes)}
    catch(err){
      if(this.skinSource)return readInstalledSkin(record,this.skinSource,this.now(),archiveBytes,catalogBytes)
      throw err
    }
  }
  async #publicSkins(records){
    const skins=[]
    for(const record of records){
      try{
        const {release,skin}=await this.#readOfficialSkinWitness(record)
        const meta=projectOfficialRelease(record.releaseId,release)
        let previousVersion
        if(record.previous){
          try{previousVersion=(await this.#readOfficialSkinWitness(record.previous)).release.version}
          catch{/* Keep the verified current skin available. */}
        }
        skins.push({...meta,title:skin.name,enabled:record.enabled,previousVersion})
      }catch{/* A stale or corrupt witness cannot publish a skin. */}
    }
    return skins
  }
  async verifiedSkins(live=()=>true){
    const state=await this.store.read()
    const records=state.community??[]
    const out=[]
    for(const record of records){
      if(!live())return {revision:state.revision,settled:false,skins:[]}
      if(!record.enabled)continue
      if(record.delivery===OFFICIAL_SKIN){
        try{
          const {release,skin}=await this.#readOfficialSkinWitness(record)
          const defaultScheme=record.packageId.endsWith('.night')||
            (isDarkPalette(skin.light)&&isDarkPalette(skin.dark))?'dark':'light'
          out.push({
            packageId:record.packageId,
            version:release.version,
            publisher:'shiqi',
            scope:'official',
            ref:skinReference(release.authorPublisher,release.signingKey,release.packageId,skin.id),
            id:skin.id,
            title:OFFICIAL_METADATA[record.packageId]?.title??skin.name,
            defaultScheme,
            light:skin.light,
            dark:skin.dark,
            ...(skin.style?{style:skin.style}:{}),
            ...(skin.wallpapers?{wallpapers:skin.wallpapers}:{}),
          })
        }catch{/* Corrupt or expired witness cannot supply an active skin. */}
      }else if(record.delivery===COMMUNITY_SKIN&&this.archives){
        try{
          const archive=await this.archives.read(record.sha256,SKIN_COMMUNITY_ARCHIVE_MAX_BYTES)
          const verified=verifyStoredCommunityArchive(record,archive)
          const skin=verified.skinDefinition
          if(skin){
            const defaultScheme=isDarkPalette(skin.light)&&isDarkPalette(skin.dark)?'dark':'light'
            out.push({
              packageId:record.packageId,
              version:record.version,
              publisher:record.publisherName||record.publisher,
              scope:'community',
              ref:skinReference(verified.publisher,verified.signingKey,verified.packageId,skin.id),
              id:skin.id,
              title:record.title||skin.name,
              defaultScheme,
              light:skin.light,
              dark:skin.dark,
              ...(skin.style?{style:skin.style}:{}),
              ...(skin.wallpapers?{wallpapers:skin.wallpapers}:{}),
            })
          }
        }catch{/* Tampered or unreadable community skin is automatically withdrawn. */}
      }else if(isDeliveredPluginRecord(record)&&this.archives){
        try{
          const rows=await this.#authorProjection(record)
          for(const row of rows){
            if(row.kind!=='skin')continue
            const defaultScheme=isDarkPalette(row.light)&&isDarkPalette(row.dark)?'dark':'light'
            out.push({
              packageId:record.packageId,
              version:record.version,
              publisher:record.publisherName||record.publisher,
              scope:record.delivery===OFFICIAL_PLUGIN?'official':'community',
              ref:skinReference(record.publisher,record.signingKey,record.packageId,row.id),
              id:row.id,
              title:record.title||row.title,
              defaultScheme,
              light:row.light,
              dark:row.dark,
              ...(row.style?{style:row.style}:{}),
              ...(row.wallpapers?{wallpapers:row.wallpapers}:{}),
            })
          }
        }catch{/* Invalid author declaration is automatically withdrawn. */}
      }
    }
    const current=await this.store.read()
    if(!live()||current.revision!==state.revision)return {revision:current.revision,settled:false,skins:[]}
    return {revision:state.revision,settled:true,skins:out}
  }
  async dockContributions(live=()=>true){
    for(let attempt=0;attempt<4;attempt++){
      const state=await this.store.read()
      const verified=await this.#installedWitness(state.active).catch(()=>null)
      const entries=installedDockContributions({installed:verified?.uiFiles?marketSummary(verified):null,enabled:state.enabled})
      const authors=[...(state.community??[])].reverse()
        .filter(row=>row.enabled&&isDeliveredPluginRecord(row))
        .slice(0,AUTHOR_VIEW_PACKAGES+AUTHOR_RUNTIME_PACKAGES+64)
      for(const entry of authors){
        if(!live())return []
        try{
          entries.push(...(await this.#authorProjection(entry)).map(row=>publicProjection(row,entry)).filter(Boolean))
        }catch{/* An unavailable author projection does not withdraw other packages. */}
      }
      if(!authors.length&&!verified)return entries
      const after=await this.store.read()
      if(after.revision===state.revision)return entries
      if(!live())return []
    }
    return []
  }
  async #inspectStoredPlugin(entry){
    if(!this.archives)throw Error('插件签名档案库不可用')
    const byteBudget=entry.delivery===AUTHOR_DECLARATION?AUTHOR_VIEW_ARCHIVE_BYTES:
      entry.delivery===OFFICIAL_PLUGIN?OFFICIAL_PLUGIN_ARCHIVE_LIMIT:AUTHOR_RUNTIME_ARCHIVE_BYTES
    const canMemo=typeof this.archives.statKey==='function'&&typeof entry.sha256==='string'&&
      (entry.delivery!==OFFICIAL_PLUGIN||typeof entry.catalogDigest==='string')
    let memoKey=null
    if(canMemo){
      const archStat=await this.archives.statKey(entry.sha256,byteBudget).catch(()=>null)
      const catStat=entry.delivery===OFFICIAL_PLUGIN
        ?await this.archives.statKey(entry.catalogDigest,CATALOG_LIMIT).catch(()=>null)
        :'inline'
      if(archStat&&catStat){
        memoKey=[
          entry.delivery,
          entry.packageId,
          entry.version,
          entry.releaseId||'',
          entry.signingKey||'',
          entry.installedAt||0,
          entry.sha256,
          entry.catalogDigest||'',
          entry.archiveSignature||'',
          archStat,
          catStat,
        ].join('|')
        const cached=this.#inspectedCache.get(memoKey)
        if(cached)return cached
      }
    }
    const archive=await this.archives.read(entry.sha256,byteBudget)
    let verified
    if(entry.delivery===OFFICIAL_PLUGIN){
      if((typeof entry.catalogDigest!=='string'&&typeof entry.catalog!=='string')||typeof entry.archiveSignature!=='string'||
        !Number.isSafeInteger(entry.installedAt)||entry.installedAt>this.now())
        throw Error('invalid official plugin witness')
      const catalogBytes=typeof entry.catalogDigest==='string'
        ?await this.archives.read(entry.catalogDigest,CATALOG_LIMIT)
        :Buffer.from(entry.catalog,'base64')
      const proof=admitCatalog(catalogBytes,this.source,entry.installedAt)
      const release=proof.entries.get(entry.releaseId)
      if(!release||release.packageSha256!==entry.sha256)throw Error('installed official plugin is not signed')
      verified=admitOfficialPluginArchive(release,archive,Buffer.from(entry.archiveSignature,'base64'))
    }else{
      verified=verifyStoredCommunityArchive(entry,archive)
    }
    const inspected=inspectAuthorPackage(verified)
    const out={verified,contributions:inspected.contributions,runtime:inspected.runtime}
    if(memoKey){
      if(this.#inspectedCache.size>=128){
        const oldest=this.#inspectedCache.keys().next().value
        if(oldest!==undefined)this.#inspectedCache.delete(oldest)
      }
      this.#inspectedCache.set(memoKey,out)
    }
    return out
  }
  async #authorProjection(entry){
    return (await this.#inspectStoredPlugin(entry)).contributions
  }
  async activeRuntimeSnapshots(){
    const state=await this.store.read()
    const map=new Map()
    for(const row of state.community??[]){
      if(row.enabled&&(row.delivery===AUTHOR_RUNTIME_DELIVERY||row.delivery===OFFICIAL_PLUGIN)&&row.sha256&&row.uiActivation){
        map.set(row.packageId,{
          packageId:row.packageId,
          version:row.version,
          sha256:row.sha256,
          activation:row.uiActivation,
          revision:state.revision,
        })
      }
    }
    return {revision:state.revision,packages:map}
  }
  async resolveRuntimePackage(packageId,live=()=>true){
    for(let attempt=0;attempt<4;attempt++){
      const state=await this.store.read()
      const entry=state.community?.find(row=>row.packageId===packageId&&row.enabled&&
        (row.delivery===AUTHOR_RUNTIME_DELIVERY||row.delivery===OFFICIAL_PLUGIN))
      if(!entry||!entry.uiActivation)return null
      const {verified,contributions,runtime}=await this.#inspectStoredPlugin(entry)
      if(!runtime||!live())return null
      const after=await this.store.read()
      if(!live())return null
      if(after.revision===state.revision){
        return {
          revision:state.revision,
          packageId:entry.packageId,
          version:entry.version,
          title:entry.title||entry.packageId,
          publisher:verified.publisher,
          signingKey:verified.signingKey,
          sha256:entry.sha256,
          activation:entry.uiActivation,
          requestedPermissions:verified.requestedPermissions,
          entries:verified.envelope.entries,
          contributions,
          runtime,
        }
      }
    }
    return null
  }
  async listRuntimeProviders(capability,live=()=>true){
    for(let attempt=0;attempt<4;attempt++){
      const state=await this.store.read()
      const candidates=(state.community??[]).filter(row=>row.enabled&&
        (row.delivery===AUTHOR_RUNTIME_DELIVERY||row.delivery===OFFICIAL_PLUGIN))
      const providers=[]
      for(const entry of candidates){
        if(!live())return []
        try{
          const {verified,contributions,runtime}=await this.#inspectStoredPlugin(entry)
          if(!runtime?.worker)continue
          for(const item of contributions){
            if(item.kind==='runtime-capability'&&item.capability===capability){
              providers.push({
                packageId:entry.packageId,
                version:entry.version,
                publisher:verified.publisher,
                title:entry.title||entry.packageId,
                contributionId:item.id,
                capability:item.capability,
                scope:item.scope,
                methods:[...item.methods],
              })
            }
          }
        }catch{/* Withdrawn or unreadable package never advertises runtime capabilities. */}
      }
      if(!candidates.length)return providers
      const after=await this.store.read()
      if(after.revision===state.revision)return providers
      if(!live())return []
    }
    return []
  }
  async #frontendGrant(binding,kind,live){
    const view=this.#view
    const state=await this.store.read()
    const entry=state.community?.find(row=>row.enabled&&isDeliveredPluginRecord(row)&&
      row.sha256===binding.digest&&row.uiActivation===binding.activation)
    if(!entry)throw Error('plugin frontend grant unavailable')
    const projection=await this.#authorProjection(entry)
    const record=projection.find(row=>row.kind===kind&&
      (kind==='action'?row.id===binding.id:row.form&&row.panelId===binding.id))
    const current=()=>live()&&view===this.#view
    if(!record||!current()||(await this.store.read()).revision!==state.revision||!current())
      throw Error('plugin frontend grant unavailable')
    return {entry,state,record,current}
  }
  async runAuthorAction(binding,live=()=>true){
    const {record}=await this.#frontendGrant(binding,'action',live)
    return record.effect
  }
  async readAuthorSettings(binding,live=()=>true){
    const {entry,record}=await this.#frontendGrant(binding,'settings',live)
    return currentSettings(entry,record.form)
  }
  async saveAuthorSettings(binding,revision,values,live=()=>true){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    try{
      const {entry,state,record,current}=await this.#frontendGrant(binding,'settings',live)
      const form=record.form, saved=currentSettings(entry,form)
      if(revision!==saved.revision)return {status:'conflict'}
      const checked=validateAuthorSettings(form.fields,values)
      if(checked.status==='invalid')return checked
      if(Buffer.byteLength(JSON.stringify(checked.values))>AUTHOR_SETTINGS_BYTES)
        return {status:'too-large'}
      const nextRevision=revision+1
      if(!Number.isSafeInteger(nextRevision)||!current())throw Error('plugin frontend grant unavailable')
      const uiSettings={...entry.uiSettings,[form.id]:{version:form.version,revision:nextRevision,values:checked.values}}
      if(Object.keys(uiSettings).length>16)return {status:'too-large'}
      const next={...state,revision:state.revision+1,
        community:state.community.map(item=>item===entry?{...entry,uiSettings}:item)}
      await this.store.write(next,state)
      return {status:'saved',revision:nextRevision,values:checked.values}
    }finally{this.#busy=false}
  }
  async searchAuthorService(packageId,id,query,search,live=()=>true){
    if(this.#serviceBusy)throw Error('plugin service is busy')
    this.#serviceBusy=true
    const view=this.#view
    try{
      const state=await this.store.read()
      const entry=state.community?.find(row=>row.packageId===packageId&&row.enabled&&isDeliveredPluginRecord(row))
      if(!entry)throw Error('plugin service grant unavailable')
      const service=(await this.#authorProjection(entry)).find(row=>row.kind==='service'&&row.id===id)
      const fresh=async()=>live()&&view===this.#view&&(await this.store.read()).revision===state.revision&&live()&&view===this.#view
      if(!service||!await fresh())throw Error('plugin service grant unavailable')
      const result=await search(service.records,query)
      if(!await fresh())throw Error('plugin service grant changed')
      if(!Array.isArray(result)||result.length>service.records.length||
        new Set(result).size!==result.length||result.some(item=>!service.records.includes(item)))
        throw Error('invalid plugin search response')
      return result
    }finally{this.#serviceBusy=false}
  }
  async catalog(live=()=>true){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    this.#plan=undefined
    const view=this.#view
    try{
      const fetchCatalog=(source,timeout,admit=admitCatalog)=>fetchVerifiedCatalog(source,timeout,admit,this.fetcher,this.now())
      const mainUrls=resolveCatalogUrls(this.source),skinUrls=resolveCatalogUrls(this.skinSource)
      const separate=skinUrls.length>0&&skinUrls.join('\n')!==mainUrls.join('\n')
      const [main,skin]=await Promise.allSettled([
        fetchCatalog(this.source,15000),separate?fetchCatalog(this.skinSource,8000,admitSkinCatalog):undefined,
      ])
      const state=await this.store.read()
      const old=state.watermark
      const signed=main.status==='fulfilled'&&acceptsWatermark(main.value,old)?main.value:undefined
      const signedSkins=skin.status==='fulfilled'&&skin.value&&acceptsWatermark(skin.value,old?.skin)
        ?skin.value:undefined
      if(!signed&&!signedSkins)throw main.status==='rejected'?main.reason:Error('catalog replay rejected')
      if(!live()||view!==this.#view)throw Error('market view closed')
      const nextMain=signed?catalogWitness(signed):catalogWitness(old??{sequence:0,hash:''})
      const nextSkin=signedSkins?catalogWitness(signedSkins):old?.skin
      if(signed&&!matchesWatermark(signed,old)||signedSkins&&!matchesWatermark(signedSkins,old?.skin)){
        await this.store.write({...state,watermark:{...old,...nextMain,...(nextSkin?{skin:nextSkin}:{})}},state)
      }
      if(!live()||view!==this.#view)throw Error('market view closed')
      if(signed)this.#catalog=signed
      if(signedSkins)this.#skinCatalog=signedSkins
      await Promise.all([
        signed&&this.catalogCache?.write(signed.bytes),
        signedSkins&&this.skinCatalogCache?.write(signedSkins.bytes),
      ])
      const status=await this.status(true)
      if(!live()||view!==this.#view)throw Error('market view closed')
      const allProjected=status.cachedReleases??[]
      return {
        releases:allProjected,
        pluginReleases:allProjected.filter(item=>!isAuthorSkin(item.packageId)),
        skinReleases:nextSkin?status.cachedSkinReleases??[]:allProjected.filter(item=>isAuthorSkin(item.packageId)),
        community:status.community,
        communitySkins:status.communitySkins,
        status,
      }
    }catch(error){this.#catalog=undefined;throw error}
    finally{this.#busy=false}
  }
  async directoryPage(input,live=()=>true,deadline){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    try{
      const state=await this.store.read()
      const view=this.#view
      const fresh=()=>live()&&view===this.#view
      const watermark=state.watermark?.directory
      const result=await this.#paged.read(input,watermark,async directory=>{
        if(matchesWatermark(directory,watermark))return
        await this.store.write({...state,watermark:{sequence:0,hash:'',...state.watermark,directory}},state)
      },fresh,deadline)
      if(!fresh())throw Error('market view closed')
      if(!result.available)return result
      return {...result,rows:result.rows.map(row=>projectOfficialRelease(row.packageId+'@'+row.version,row))}
    }finally{this.#busy=false}
  }

  async findDirectoryRelease(packageId,version,live=()=>true){
    if(isAuthorSkin(packageId))return
    const deadline=AbortSignal.timeout(18000)
    let cursor=null
    do{
      const page=await this.directoryPage({cursor,packageId:null,query:packageId},live,deadline)
      if(!page.available)return
      const latest=page.rows.find(row=>row.packageId===packageId)
      if(latest){
        if(!version||latest.version===version)return latest.supported!==false?latest:undefined
        let historyCursor=null
        do{
          const history=await this.directoryPage({cursor:historyCursor,packageId,query:''},live,deadline)
          const release=history.rows.find(row=>row.version===version&&row.supported!==false)
          if(release)return release
          historyCursor=history.next
        }while(historyCursor)
        return
      }
      cursor=page.next
    }while(cursor)
  }

  #currentPage(witness,state){
    return witness&&this.#paged.current(witness.root)&&matchesWatermark(witness.root,state.watermark?.directory)
  }

  async prepare(action,releaseId){
    if(this.#busy)throw Error('market transaction is busy')
    this.#plan=undefined
    const view=this.#view
    const state=await this.store.read()
    if(view!==this.#view)throw Error('market view closed')
    const skinEntry=action==='install'&&matchesWatermark(this.#skinCatalog,state.watermark?.skin)
      ?this.#skinCatalog.entries.get(releaseId):undefined
    const candidate=action==='install'?this.#paged.witness(releaseId):undefined
    const paged=this.#currentPage(candidate,state)?candidate:undefined
    const mainEntry=action==='install'
      ?(paged?.proof??this.#catalog)?.entries.get(releaseId):undefined
    const release=skinEntry??(state.watermark?.skin&&isAuthorSkin(mainEntry?.packageId)?undefined:mainEntry)
    if(isAuthorSkin(release?.packageId)||isAuthorSkin(typeof releaseId==='string'&&releaseId.split('@',1)[0])){
      return this.#prepareSkin(action,releaseId,release,skinEntry?this.#skinCatalog:this.#catalog,Boolean(skinEntry),state,view)
    }
    const officialPkgTarget=action==='install'
      ?(release?.packageId&&release.packageId!==MARKETPLACE?release.packageId:null)
      :(typeof releaseId==='string'&&releaseId!==MARKETPLACE&&
        (state.community??[]).some(r=>r.packageId===releaseId&&r.delivery===OFFICIAL_PLUGIN)?releaseId:null)
    if(officialPkgTarget){
      return this.#prepareOfficialPlugin(action,releaseId,release,officialPkgTarget,state,view,paged)
    }
    const [current,previous]=await Promise.all([
      this.#installedWitness(state.active),this.#installedWitness(state.previous),
    ])
    if(view!==this.#view)throw Error('market view closed')
    let next,releaseMeta=null,migration=false
    if(action==='install'){
      const catalog=paged?.proof??this.#catalog
      next=catalog?.entries.get(releaseId)
      if(next?.packageId!==MARKETPLACE||this.now()>=catalog.expires||current?.uiFiles&&legacyMarketVersion(next.version))
        throw Error('release unavailable')
      migration=Boolean(current&&!current.uiFiles&&legacyMarketVersion(current.version)&&
        migrationMarketVersion(next.version)&&next.signingKey===current.release.signingKey&&
        next.authorPublisher===current.release.authorPublisher&&
        (!previous?.uiFiles||compareVersions(next.version,previous.version)>0||next.packageSha256===previous.sha256))
      if(current&&compareVersions(next.version,current.version)<=0&&!migration)throw Error('release unavailable or not an upgrade')
      releaseMeta=projectOfficialRelease(releaseId,next)
    }else if(action==='rollback'){
      if(!current||!previous)throw Error('no verified rollback')
      next=previous
    }else if(action==='uninstall'){
      if(!current)throw Error('marketplace is not installed')
      next=undefined
    }else if(!current||action!==(state.enabled?'disable':'enable'))throw Error('invalid lifecycle action')
    const id=randomUUID()
    this.#plan={id,scope:'official',action,releaseId,view,revision:state.revision,catalog:paged?.proof??this.#catalog,
      paged,migration,expires:this.now()+60000}
    return {
      id,
      scope:'official',
      action,
      migration,
      packageId:MARKETPLACE,
      before:current?.version??null,
      after:action==='uninstall'?null:(next?.version??current?.version??null),
      plugin:releaseMeta,
    }
  }
  async #prepareSkin(action,releaseId,release,activeCatalog,fromDedicatedSkinCatalog,state,view){
    const packageId=release?.packageId??releaseId
    const current=state.community?.find(record=>record.packageId===packageId&&record.delivery===OFFICIAL_SKIN)
    const installed=current?(await this.#readOfficialSkinWitness(current)).release:undefined
    let next=installed
    if(action==='install'){
      if(!release||!activeCatalog||this.now()>=activeCatalog.expires)throw Error('skin release unavailable')
      if(installed&&(compareVersions(release.version,installed.version)<=0||
        release.signingKey!==installed.signingKey||release.authorPublisher!==installed.authorPublisher))
        throw Error('skin release is not an upgrade by the installed publisher')
      next=release
    }else if(!current){
      throw Error('skin is not installed')
    }else if(action==='rollback'){
      if(!current.previous)throw Error('no verified skin rollback')
      next=(await this.#readOfficialSkinWitness(current.previous)).release
      if(next.signingKey!==installed.signingKey||next.authorPublisher!==installed.authorPublisher||
        compareVersions(next.version,installed.version)>=0)throw Error('skin rollback identity changed')
    }else if(action==='uninstall'){
      next=undefined
    }else if(action!==(current.enabled?'disable':'enable')){
      throw Error('invalid skin lifecycle action')
    }
    if(view!==this.#view)throw Error('market view closed')
    const id=randomUUID()
    this.#plan={id,scope:'skin',action,releaseId,packageId,catalog:activeCatalog,fromDedicatedSkinCatalog,view,
      revision:state.revision,expires:this.now()+60000}
    return {id,scope:'official',action:action==='install'&&installed?'upgrade':action,packageId,
      before:installed?.version??null,after:next?.version??null,
      plugin:next?projectOfficialRelease(next.packageId+'@'+next.version,next):null}
  }

  async #commitSkin(plan,state,obsolete=[],onStaged=()=>{}){
    const records=[...(state.community??[])]
    const index=records.findIndex(record=>record.packageId===plan.packageId&&record.delivery===OFFICIAL_SKIN)
    const current=records[index]
    if(plan.action==='install'){
      const catalog=plan.catalog
      const validCatalog=plan.fromDedicatedSkinCatalog
        ?catalog===this.#skinCatalog&&matchesWatermark(catalog,state.watermark?.skin)
        :!state.watermark?.skin&&catalog===this.#catalog&&matchesWatermark(catalog,state.watermark)
      if(!catalog||!validCatalog||this.now()>=catalog.expires)
        throw Error('catalog changed before skin install')
      const release=catalog.entries.get(plan.releaseId)
      const activeSource=plan.fromDedicatedSkinCatalog?this.skinSource:this.source
      const report=this.#progressReporter('market-install',plan.packageId,release.version)
      report?.({phase:'starting',downloadedBytes:0,totalBytes:release.archiveBytes})
      const {archive,signature}=await acquireSkinRelease(release,AbortSignal.timeout(30000),this.fetcher,activeSource,report)
      report?.({phase:'completed',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
      const installedAt=this.now()
      if(installedAt>=catalog.expires)throw Error('catalog expired during skin install')
      let storageFields
      if(this.archives){
        if(await this.archives.put(release.packageSha256,archive))onStaged(release.packageSha256)
        if(await this.archives.put(catalog.hash,catalog.bytes))onStaged(catalog.hash)
        storageFields={sha256:release.packageSha256,catalogDigest:catalog.hash}
      }else{
        storageFields={catalog:catalog.bytes.toString('base64'),archive:archive.toString('base64')}
      }
      const record={packageId:plan.packageId,version:release.version,signingKey:release.signingKey,
        sourceUrl:release.source,licenseType:'proprietary',requestedPermissions:[],delivery:OFFICIAL_SKIN,
        releaseId:plan.releaseId,...storageFields,
        signature:signature.toString('base64'),installedAt,enabled:current?.enabled??true}
      if(current){
        if(current.previous?.sha256)obsolete.push(current.previous.sha256)
        if(current.previous?.catalogDigest)obsolete.push(current.previous.catalogDigest)
        const {previous,...witness}=current
        records[index]={...record,previous:witness}
      }else records.push(record)
    }else if(plan.action==='rollback'){
      await this.#readOfficialSkinWitness(current.previous)
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      records[index]={...current.previous,enabled:current.enabled}
    }else if(plan.action==='uninstall'){
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      if(current.previous?.sha256)obsolete.push(current.previous.sha256)
      if(current.previous?.catalogDigest)obsolete.push(current.previous.catalogDigest)
      records.splice(index,1)
    }else{
      if(plan.action==='enable')await this.#readOfficialSkinWitness(current)
      records[index]={...current,enabled:plan.action==='enable'}
    }
    return records
  }

  #prepareOfficialPlugin(action,releaseId,release,packageId,state,view,paged){
    if(!this.archives)throw Error('官方插件签名档案库不可用')
    const current=state.community?.find(record=>record.packageId===packageId&&record.delivery===OFFICIAL_PLUGIN)
    let nextVersion=current?.version??null
    let pluginMeta=current?publicCommunityEntry(current):null
    const catalog=paged?.proof??this.#catalog
    if(action==='install'){
      if(!release||!catalog||this.now()>=catalog.expires||release.authorPublisher!=='shiqi')
        throw Error('official plugin release unavailable')
      if(current&&(compareVersions(release.version,current.version)<=0||
        release.signingKey!==current.signingKey||release.authorPublisher!==current.publisher))
        throw Error('official plugin release is not an upgrade by the installed publisher')
      nextVersion=release.version
      pluginMeta=projectOfficialRelease(releaseId,release)
    }else if(!current){
      throw Error('official plugin is not installed')
    }else if(action==='rollback'){
      if(!current.previous)throw Error('no verified official plugin rollback')
      if(current.previous.signingKey!==current.signingKey||current.previous.publisher!==current.publisher||
        compareVersions(current.previous.version,current.version)>=0)
        throw Error('official plugin rollback identity changed')
      nextVersion=current.previous.version
    }else if(action==='uninstall'){
      nextVersion=null
    }else if(action!==(current.enabled?'disable':'enable')){
      throw Error('invalid official plugin lifecycle action')
    }
    const id=randomUUID()
    this.#plan={id,scope:'official-plugin',action,releaseId,packageId,catalog,paged,view,
      revision:state.revision,expires:this.now()+60000}
    return {
      id,
      scope:'official',
      action:action==='install'&&current?'upgrade':action,
      packageId,
      before:current?.version??null,
      after:nextVersion,
      plugin:pluginMeta,
    }
  }

  async #commitOfficialPlugin(plan,state,obsolete,onStaged){
    const records=[...(state.community??[])]
    const index=records.findIndex(record=>record.packageId===plan.packageId&&record.delivery===OFFICIAL_PLUGIN)
    const current=records[index]
    if(plan.action==='install'){
      const catalog=plan.catalog
      if(!catalog||this.now()>=catalog.expires||(plan.paged?!this.#currentPage(plan.paged,state):
        catalog!==this.#catalog||!matchesWatermark(catalog,state.watermark)))
        throw Error('catalog changed before official plugin install')
      const release=catalog.entries.get(plan.releaseId)
      const report=this.#progressReporter('market-install',plan.packageId,release.version)
      report?.({phase:'starting',downloadedBytes:0,totalBytes:release.archiveBytes})
      const {archive,signature,verified}=await acquireOfficialPlugin(release,AbortSignal.timeout(30000),this.fetcher,this.source,report)
      inspectAuthorPackage(verified)
      report?.({phase:'completed',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
      const installedAt=this.now()
      if(installedAt>=catalog.expires)throw Error('catalog expired during official plugin install')
      if(await this.archives.put(verified.sha256,archive))onStaged(verified.sha256)
      if(await this.archives.put(catalog.hash,catalog.bytes))onStaged(catalog.hash)
      const meta=projectOfficialRelease(plan.releaseId,release)
      const {previous,uiSettings,...installedWitness}=current??{}
      if(previous?.sha256)obsolete.push(previous.sha256)
      if(previous?.catalogDigest)obsolete.push(previous.catalogDigest)
      const record={
        packageId:plan.packageId,
        version:release.version,
        publisher:verified.publisher,
        publisherName:verified.publisherName,
        signingKey:release.signingKey,
        sourceUrl:release.source,
        licenseType:meta.licenseType,
        license:meta.license,
        repositoryUrl:meta.repositoryUrl,
        category:meta.category,
        title:meta.title,
        summary:meta.summary,
        ...(meta.overview?{overview:meta.overview}:{}),
        requestedPermissions:verified.requestedPermissions,
        delivery:OFFICIAL_PLUGIN,
        releaseId:plan.releaseId,
        sha256:verified.sha256,
        catalogDigest:catalog.hash,
        archiveSignature:signature.toString('base64'),
        uiActivation:randomUUID(),
        installedAt,
        enabled:current?.enabled??true,
        ...(installedWitness.archiveSignature?{previous:installedWitness}:{}),
        ...(uiSettings&&installedWitness.publisher===verified.publisher?{uiSettings}:{}),
      }
      if(index>=0)records[index]=record
      else records.unshift(record)
    }else if(plan.action==='rollback'){
      await this.#inspectStoredPlugin(current.previous)
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      records[index]={
        ...current.previous,
        enabled:current.enabled,
        uiActivation:randomUUID(),
        ...(current.uiSettings&&current.publisher===current.previous.publisher?{uiSettings:current.uiSettings}:{}),
      }
    }else if(plan.action==='uninstall'){
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      if(current.previous?.sha256)obsolete.push(current.previous.sha256)
      if(current.previous?.catalogDigest)obsolete.push(current.previous.catalogDigest)
      records.splice(index,1)
    }else{
      if(plan.action==='enable')await this.#inspectStoredPlugin(current)
      records[index]={...current,enabled:plan.action==='enable',uiActivation:randomUUID()}
    }
    return records
  }

  async inspectCommunity(sourceUrl,live=()=>true,expectedKind='plugin'){
    const report=this.#progressReporter('market-install','community',null)
    return this.#inspectCommunity(signal=>acquireAndVerifyCommunityPlugin(sourceUrl,signal,this.fetcher,report),live,expectedKind)
  }
  async inspectCommunityListing(packageId,live=()=>true,expectedKind='plugin'){
    const dir=expectedKind==='skin'?await this.#communitySkinDirectory():await this.#communityDirectory()
    const listing=dir?.get(packageId)
    if(!listing||listing.previewOnly)throw Error(expectedKind==='skin'?'未在第三方皮肤目录中找到该皮肤包':'该条目没有十七°OS 签名适配包')
    const report=this.#progressReporter('market-install',listing.packageId,listing.version)
    return this.#inspectCommunity(signal=>acquireCommunityRelease(listing,signal,this.fetcher,report),live,expectedKind)
  }
  async #inspectCommunity(acquire,live,expectedKind='plugin'){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    this.#plan=undefined
    const view=this.#view
    try{
      const state=await this.store.read()
      const {envelope,...candidate}=await acquire(AbortSignal.timeout(20000))
      if(!live()||view!==this.#view)throw Error('market view closed')
      if(candidate.kind==='deepseek-index'){
        if(expectedKind==='skin')throw Error('皮肤市场不支持导入插件生态索引，请切换到「插件市场」。')
        return candidate
      }
      const isSkinCandidate=candidate.artifactKind==='skin'
      if(expectedKind==='skin'&&!isSkinCandidate){
        throw Error('该地址不是纯外观皮肤包（皮肤包不可申请任何系统权限或携带执行脚本），请在「插件市场」中安装。')
      }
      if(expectedKind==='plugin'&&isSkinCandidate){
        throw Error('这是一个外观皮肤包，请切换到上方的「皮肤市场」进行安装。')
      }
      const contributions=isSkinCandidate&&!envelope.contributionBytes?[]:assertAuthorCompatibility({...candidate,envelope})
      const isRuntimeCandidate=!isSkinCandidate&&Boolean(envelope.runtimeBytes)
      const list=state.community??[]
      if(!isSkinCandidate&&!isRuntimeCandidate&&contributions.length&&
        list.filter(item=>item.packageId!==candidate.packageId&&item.delivery===AUTHOR_DECLARATION)
          .length>=AUTHOR_VIEW_PACKAGES)throw Error('已达到文本视图插件上限')
      if(isRuntimeCandidate&&
        list.filter(item=>item.packageId!==candidate.packageId&&item.delivery===AUTHOR_RUNTIME_DELIVERY)
          .length>=AUTHOR_RUNTIME_PACKAGES)throw Error('已达到运行时插件安装上限')
      const existing=list.find(item=>item.packageId===candidate.packageId)
      if(existing){
        if(existing.delivery===OFFICIAL_SKIN||existing.delivery===OFFICIAL_PLUGIN)
          throw Error('第三方包不可覆盖官方签名包')
        if((existing.delivery===COMMUNITY_SKIN)!==isSkinCandidate)
          throw Error('该包名已在另一分类中注册，插件与皮肤不可混用同一包 ID')
        if(existing.signingKey!==candidate.signingKey)
          throw Error('公钥锁定拦截：该包名已绑定其他作者 Ed25519 公钥')
        if(existing.publisher!==undefined&&existing.publisher!==candidate.publisher)
          throw Error('发布者锁定拦截：该包名已绑定其他签名发布者')
        const order=compareVersions(candidate.version,existing.version)
        if(order<0||order===0&&existing.archiveSignature)
          throw Error('当前已安装 v'+existing.version+'（远端版本 v'+candidate.version+' 无更新）')
        if(order===0&&existing.sha256!==candidate.sha256)throw Error('同版签名包的摘要与原登记不同')
      }
      const action=existing?'upgrade':'install'
      const prevPerms=new Set(existing?.requestedPermissions??[])
      const addedPermissions=(candidate.requestedPermissions??[]).filter(p=>!prevPerms.has(p))
      const id=randomUUID()
      const delivery=isSkinCandidate?COMMUNITY_SKIN:(isRuntimeCandidate?AUTHOR_RUNTIME_DELIVERY:(contributions.length?AUTHOR_DECLARATION:'stored'))
      this.#plan={id,scope:'community',artifactKind:isSkinCandidate?'skin':'plugin',action,candidate,envelope,view,
        revision:state.revision,expires:this.now()+60000,delivery}
      return {
        id,
        scope:'community',
        artifactKind:isSkinCandidate?'skin':'plugin',
        action,
        packageId:candidate.packageId,
        before:existing?.version??null,
        after:candidate.version,
        ...(addedPermissions.length?{addedPermissions}:{}),
        plugin:candidate,
      }
    }finally{this.#busy=false}
  }
  async prepareCommunity(action,packageId){
    if(this.#busy)throw Error('market transaction is busy')
    if(!['enable','disable','uninstall','rollback'].includes(action))throw Error('invalid community action')
    this.#plan=undefined
    const view=this.#view
    const state=await this.store.read()
    if(view!==this.#view)throw Error('market view closed')
    const existing=(state.community??[]).find(item=>item.packageId===packageId)
    if(!existing||existing.delivery===OFFICIAL_SKIN)throw Error('community plugin not found')
    if(existing.delivery===OFFICIAL_PLUGIN){
      return this.#prepareOfficialPlugin(action,packageId,undefined,packageId,state,view)
    }
    if((action==='enable'&&existing.enabled)||(action==='disable'&&!existing.enabled))
      throw Error('invalid community lifecycle state')
    if(action==='rollback'&&!existing.previous)throw Error('没有可回滚的已签名插件版本')
    const id=randomUUID()
    const artifactKind=existing.delivery===COMMUNITY_SKIN?'skin':'plugin'
    this.#plan={id,scope:'community',artifactKind,action,packageId,view,revision:state.revision,expires:this.now()+60000}
    return {
      id,
      scope:'community',
      artifactKind,
      action,
      packageId,
      before:existing.version,
      after:action==='uninstall'?null:action==='rollback'?existing.previous.version:existing.version,
      plugin:publicCommunityEntry(existing),
    }
  }
  async commit(id,live=()=>true){
    if(this.#busy)throw Error('market transaction is busy')
    const plan=this.#plan
    if(!plan||plan.id!==id||this.now()>=plan.expires||!live())throw Error('confirmation expired')
    this.#plan=undefined
    this.#busy=true
    const stagedDigests=[]
    const obsolete=[]
    const stagedMarket=[]
    const isCommunityDigestRetained=(list,digest)=>Boolean(list?.some(item=>
      item.sha256===digest||item.catalogDigest===digest||
      item.previous?.sha256===digest||item.previous?.catalogDigest===digest))
    try{
      const state=await this.store.read()
      if(state.revision!==plan.revision)throw Error('plugin state changed')
      let next={...state,revision:state.revision+1}
      if(plan.scope==='skin'){
        next={...next,community:await this.#commitSkin(plan,state,obsolete,digest=>{stagedDigests.push(digest)})}
      }else if(plan.scope==='official-plugin'){
        next={...next,community:await this.#commitOfficialPlugin(plan,state,obsolete,digest=>{stagedDigests.push(digest)})}
      }else if(plan.scope==='community'){
        const list=[...(state.community??[])]
        if(plan.action==='install'||plan.action==='upgrade'){
          const c=plan.candidate
          const idx=list.findIndex(item=>item.packageId===c.packageId)
          if(!this.archives||!plan.envelope)throw Error('第三方签名包存储不可用')
          if(await this.archives.put(c.sha256,plan.envelope.archive))stagedDigests.push(c.sha256)
          const {previous,uiSettings,...installed}=idx>=0?list[idx]:{}
          if(previous)obsolete.push(previous.sha256)
          const record={
            packageId:c.packageId,
            version:c.version,
            publisher:c.publisher,
            publisherName:c.publisherName,
            signingKey:c.signingKey,
            licenseType:c.licenseType,
            license:c.license,
            repositoryUrl:c.repositoryUrl,
            category:c.category,
            title:c.title,
            summary:c.summary,
            ...(c.overview?{overview:c.overview}:{}),
            requestedPermissions:c.requestedPermissions,
            sourceUrl:c.sourceUrl,
            sha256:c.sha256,
            archiveSignature:plan.envelope.signature.toString('base64'),
            delivery:plan.delivery,
            uiActivation:randomUUID(),
            enabled:idx>=0?list[idx].enabled:true,
            installedAt:this.now(),
            ...(installed.archiveSignature?{previous:installed}:{}),
            ...(uiSettings&&installed.publisher===c.publisher?{uiSettings}:{}),
          }
          if(idx>=0)list[idx]=record
          else list.unshift(record)
        }else if(plan.action==='uninstall'){
          const idx=list.findIndex(item=>item.packageId===plan.packageId)
          if(idx<0)throw Error('community plugin missing')
          if(list[idx].archiveSignature)obsolete.push(list[idx].sha256)
          if(list[idx].previous)obsolete.push(list[idx].previous.sha256)
          list.splice(idx,1)
        }else if(plan.action==='rollback'){
          const idx=list.findIndex(item=>item.packageId===plan.packageId)
          const current=list[idx], predecessor=current?.previous
          if(!this.archives||!predecessor||predecessor.previous||predecessor.packageId!==current.packageId||
            predecessor.signingKey!==current.signingKey||predecessor.publisher!==current.publisher||
            predecessor.delivery!==current.delivery&&[predecessor.delivery,current.delivery].includes(COMMUNITY_SKIN)||
            compareVersions(predecessor.version,current.version)>=0)
            throw Error('已安装版本与回滚记录不匹配')
          const verified=verifyStoredCommunityArchive(predecessor,await this.archives.read(predecessor.sha256))
          if(current.delivery!==COMMUNITY_SKIN)assertAuthorCompatibility(verified)
          if(current.archiveSignature)obsolete.push(current.sha256)
          list[idx]={...predecessor,enabled:current.enabled,uiActivation:randomUUID(),
            ...(current.uiSettings&&current.publisher===predecessor.publisher?{uiSettings:current.uiSettings}:{})}
        }else{
          const idx=list.findIndex(item=>item.packageId===plan.packageId)
          if(idx<0)throw Error('community plugin missing')
          if(plan.action==='enable'){
            const entry=list[idx]
            if(!entry.archiveSignature||!this.archives)throw Error('请从原发行源重新核验并安装签名包')
            const verified=verifyStoredCommunityArchive(entry,await this.archives.read(entry.sha256))
            if(entry.delivery!==COMMUNITY_SKIN)assertAuthorCompatibility(verified)
          }
          list[idx]={...list[idx],enabled:plan.action==='enable',uiActivation:randomUUID()}
        }
        next={...next,community:list}
      }else if(plan.action==='install'){
        const signed=plan.catalog,release=signed.entries.get(plan.releaseId)
        if(this.now()>=signed.expires||(plan.paged?!this.#currentPage(plan.paged,state):
          signed!==this.#catalog||!matchesWatermark(signed,state.watermark)))
          throw Error('catalog changed before install')
        const report=this.#progressReporter('market-bootstrap',MARKETPLACE,release.version)
        report?.({phase:'starting',downloadedBytes:0,totalBytes:release.archiveBytes})
        const {archive,signature,projection}=await acquireMarketplace(release,AbortSignal.timeout(30000),this.fetcher,this.source,report)
        report?.({phase:'completed',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
        if((plan.migration||marketInterfaceVersion(release.version))&&!projection.uiFiles)
          throw Error('this market release has no signed interface')
        if(state.active){
          const current=await this.#installedWitness(state.active)
          if(current.release.signingKey!==release.signingKey||current.release.authorPublisher!==release.authorPublisher)
            throw Error('market signer changed')
        }
        const active={signature:signature.toString('base64'),releaseId:plan.releaseId}
        if(this.marketArchives){
          active.catalogDigest=signed.hash
          active.archiveDigest=release.packageSha256
          for(const [digest,bytes] of [[active.catalogDigest,signed.bytes],[active.archiveDigest,archive]]){
            if(await this.marketArchives.put(digest,bytes))stagedMarket.push(digest)
          }
        }else{
          active.catalog=signed.bytes.toString('base64')
          active.archive=archive.toString('base64')
        }
        if(this.now()>=signed.expires)throw Error('catalog expired during install')
        active.installedAt=this.now()
        next={...next,previous:state.active,active}
      }else if(plan.action==='rollback'){
        if(!await this.#installedWitness(state.previous))throw Error('no verified rollback')
        next={...next,active:state.previous,previous:state.active}
      }else if(plan.action==='uninstall'){
        next={...next,active:null,previous:null,enabled:true}
      }else next={...next,enabled:plan.action==='enable'}
      if(!live()||plan.view!==this.#view)throw Error('owner view has left')
      await this.store.write(next,state)
      if(this.marketArchives&&plan.scope==='official'){
        const retained=marketRecordDigests(next)
        for(const digest of new Set(marketRecordDigests(state))){
          if(!retained.includes(digest))await this.marketArchives.remove(digest).catch(()=>{})
        }
      }
      for(const digest of new Set(obsolete)){
        if(this.archives&&!isCommunityDigestRetained(next.community,digest))
          await this.archives.remove(digest).catch(()=>{})
      }
      return this.status(true)
    }catch(error){
      if(stagedMarket.length){
        const observed=await this.store.read().catch(()=>null)
        if(observed){
          const retained=marketRecordDigests(observed)
          for(const digest of stagedMarket){
            if(!retained.includes(digest))await this.marketArchives.remove(digest).catch(()=>{})
          }
        }
      }
      if(stagedDigests.length&&this.archives){
        const observed=await this.store.read().catch(()=>null)
        if(observed){
          for(const digest of new Set(stagedDigests)){
            if(!isCommunityDigestRetained(observed.community,digest))
              await this.archives.remove(digest).catch(()=>{})
          }
        }
      }
      throw error
    }finally{this.#busy=false}
  }
  async search(query,worker,live){
    const view=this.#view, catalog=this.#catalog
    const status=await this.status()
    if(!status.search||!catalog||view!==this.#view||!live())throw Error('market search grant unavailable')
    const ids=[...new Set([...catalog.entries.values()].map(entry=>entry.packageId))]
    const result=await worker.search(ids,query)
    const current=await this.status()
    if(!current.search||current.revision!==status.revision||view!==this.#view||catalog!==this.#catalog||!live())
      throw Error('market search grant changed')
    if(!Array.isArray(result)||result.length>ids.length||result.some(id=>!ids.includes(id)))
      throw Error('invalid market search response')
    return result
  }
  cancel(){this.#view++;this.#plan=undefined;this.#paged.cancel()}
}
