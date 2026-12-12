// 十七°OS 独立市场插件前端视图（shiqi.marketplace/ui/market-view.mjs — 零宿主相对导入，支持从已验签 .s17plugin 独立解包挂载）

const SEMVER_RE=/^([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
function parseSemver(raw){
  const m=SEMVER_RE.exec(String(raw??'').trim())
  if(!m)return null
  return {
    major:Number(m[1]),
    minor:Number(m[2]),
    patch:Number(m[3]),
    pre:m[4]?m[4].split('.'):[],
  }
}
function compareVersions(a,b){
  const va=parseSemver(a),vb=parseSemver(b)
  if(!va||!vb)return String(a??'').localeCompare(String(b??''))
  if(va.major!==vb.major)return va.major-vb.major
  if(va.minor!==vb.minor)return va.minor-vb.minor
  if(va.patch!==vb.patch)return va.patch-vb.patch
  if(!va.pre.length&&!vb.pre.length)return 0
  if(!va.pre.length)return 1
  if(!vb.pre.length)return -1
  const len=Math.max(va.pre.length,vb.pre.length)
  for(let i=0;i<len;i++){
    const pa=va.pre[i],pb=vb.pre[i]
    if(pa===undefined)return -1
    if(pb===undefined)return 1
    if(pa===pb)continue
    const na=/^[0-9]+$/.test(pa),nb=/^[0-9]+$/.test(pb)
    if(na&&nb)return Number(pa)-Number(pb)
    if(na!==nb)return na?-1:1
    return pa<pb?-1:1
  }
  return 0
}

let sessionCatalogCache=null
let sessionFetchedAt=0
let sessionExternalIndex=[]
let sessionMarketKind='plugin'
let sessionPluginTab='official'
let sessionSkinTab='official'
const AUTO_SYNC_TTL_MS=5*60*1000

const isOfficialSkinId=pkgId=>typeof pkgId==='string'&&/^shiqi\.skin\.[a-z0-9][a-z0-9-]{0,47}$/.test(pkgId)
const BUILTIN_DEFAULT_SKIN_ID='shiqi.skin.warm'
const DEFAULT_WARM_PALETTE=Object.freeze({
  paper:'#faf9f5',
  raised:'#ffffff',
  soft:'#f3f2ed',
  ink:'#172624',
  accent:'#146c62',
})

// 集中式界面语言字典（禁止散落硬编码语种文案，为后续多语言插件动态切换提供统一事实源）
const MARKET_LOCALE_ZH_CN=Object.freeze({
  'skin.builtin.badge':'系统内置',
  'skin.builtin.version':'内置',
  'skin.builtin.publisher':'十七°OS 系统内置',
  'skin.builtin.title':'宣纸暖白',
  'skin.builtin.detailHeading':'宣纸暖白（系统内置默认）',
  'skin.builtin.summary':'十七°OS 系统内置默认主题：温润宣纸暖白底色配松石青点缀，柔和护眼、高可读对比度，无需安装随时一键切回。',
  'skin.builtin.lead':'十七°OS 原生内置的宣纸暖白与松石青默认配色基线，与官方宣纸暖白主题完全合一，作为所有主题停用或卸载后的安全回退外观。',
  'skin.builtin.cleanLegacyBtn':'清理旧版重复安装包',
  'skin.builtin.cleanLegacyTip':'移除旧版单独下载的暖白安装包（不影响系统内置宣纸暖白默认主题）',
  'skin.activeBadge':'当前使用中',
  'skin.currentBtn':'当前使用',
  'skin.currentTip':'当前正在使用此主题皮肤',
  'skin.switchBtn':'切换使用',
  'skin.switchTip':'立即切换并应用此主题皮肤配色',
  'skin.restoreDefaultBtn':'恢复默认',
  'skin.restoreDefaultTip':'切换回系统内置宣纸暖白默认外观',
  'skin.switchedBuiltinToast':'皮肤市场：已切换为「宣纸暖白（系统内置）」',
  'skin.switchedToast':'皮肤市场：已切换主题皮肤为「{title}」',
  'action.uninstall':'卸载',
  'action.uninstallOfficialPluginTip':'卸载并移除此官方插件',
  'action.uninstallMarketSelfTip':'卸载独立插件市场并退回纯极简核心（后续可在设置→关于和更新重新安装）',
  'action.uninstallCommunityPluginTip':'卸载并移除此第三方插件及本地缓存',
  'action.uninstallOfficialSkinTip':'卸载此官方皮肤；若当前正在使用将自动恢复系统默认宣纸暖白',
  'action.uninstallCommunitySkinTip':'卸载此第三方皮肤；若当前正在使用将自动恢复系统默认宣纸暖白',
  'error.networkDisconnected':'网络连接或 TLS 握手中断，请检查网络或代理设置后重试。',
  'cat.barLabel':'功能分类：',
  'cat.barAria':'按插件功能类型筛选',
  'cat.all':'全部类型',
  'cat.allTip':'显示全部功能类型的插件',
  'cat.essentials':'基础必备',
  'cat.essentialsTip':'筛选新手入门与日常 AI 协作最基础必备的核心插件（对话、Git 与跨系统基础运行环境）',
  'cat.conversation':'对话与会话',
  'cat.conversationTip':'筛选统一首页对话输入、多项目会话目录与上下文管理插件',
  'cat.agent':'Agent 核心',
  'cat.agentTip':'筛选 Claude Code、Codex、内置核心及多模型接入插件',
  'cat.runtime':'运行环境',
  'cat.runtimeTip':'筛选 Node.js、Git / Bash 等跨平台免管理员自动静默补齐的基础运行环境插件',
  'cat.devtools':'开发与创作',
  'cat.devtoolsTip':'筛选 Git 版本管理、终端、文件回退与可视化创作面板插件',
  'cat.presets':'预设与效率',
  'cat.presetsTip':'筛选工作台布局预设、扩展管理、记忆知识库与效率工具插件',
  'badge.essential':'基础必备',
  'badge.essentialTip':'新手入门与日常 AI 协作推荐的基础必备插件',
  'dl.starting':'准备下载{ver}…',
  'dl.downloading':'正在下载{ver}…',
  'dl.retrying':'正在切换镜像源重试…',
  'dl.verifying':'正在核验 Ed25519 签名…',
  'dl.completed':'核验通过，正在启用…',
  'dl.inspecting':'正在下载并核验签名包…',
})

const PLUGIN_CATEGORY_CHOICES=Object.freeze([
  Object.freeze({id:'all',labelKey:'cat.all',tipKey:'cat.allTip',essential:false}),
  Object.freeze({id:'essentials',labelKey:'cat.essentials',tipKey:'cat.essentialsTip',essential:true}),
  Object.freeze({id:'conversation',labelKey:'cat.conversation',tipKey:'cat.conversationTip',essential:false}),
  Object.freeze({id:'agent',labelKey:'cat.agent',tipKey:'cat.agentTip',essential:false}),
  Object.freeze({id:'runtime',labelKey:'cat.runtime',tipKey:'cat.runtimeTip',essential:false}),
  Object.freeze({id:'devtools',labelKey:'cat.devtools',tipKey:'cat.devtoolsTip',essential:false}),
  Object.freeze({id:'presets',labelKey:'cat.presets',tipKey:'cat.presetsTip',essential:false}),
])

const VALID_CATEGORY_IDS=new Set(PLUGIN_CATEGORY_CHOICES.map(c=>c.id))

const ESSENTIAL_PLUGIN_IDS=new Set([
  'shiqi.conversation',
  'shiqi.sessions',
  'shiqi.env.node',
  'shiqi.env.git',
  'shiqi.git',
])

function formatTransferBytes(bytes){
  const n=Number(bytes)||0
  if(n>=1024*1024)return (n/(1024*1024)).toFixed(2)+' MiB'
  if(n>=1024)return (n/1024).toFixed(1)+' KiB'
  return Math.max(0,Math.round(n))+' B'
}

function marketText(key,vars=null){
  const raw=MARKET_LOCALE_ZH_CN[key]??key
  if(!vars)return raw
  return raw.replace(/\{([A-Za-z0-9_]+)\}/g,(_,k)=>String(vars[k]??''))
}

const OFFICIAL_SKIN_PRESETS=Object.freeze({
  'shiqi.skin.warm':{
    title:'宣纸暖白',
    summary:'十七°OS 系统内置默认主题：温润宣纸暖白底色配松石青点缀，支持浅色与玄墨深色自动切换，无需重复安装即可直接使用。',
    overview:[
      '## 主题色彩与风格',
      '延续十七°OS 标志性的温润宣纸暖白底色（`#faf9f5` / `#f6f4ee`）与松石青（`#146c62` / `#0f766a`）点缀色，告别纯白强光刺激；与系统内置默认主题完全合一，常驻可用。',
      '## 视觉与安全保障',
      '- **系统默认合一常驻**：无需额外下载安装，任何其他皮肤停用或卸载后均自动无感回退至本主题，全套 14 组前景/背景对比度均 ≥ 5.50:1。',
      '- **零权限纯外观基线**：纯色彩变量驱动，不运行脚本，不请求任何系统权限。',
    ].join('\n'),
    defaultScheme:'light',
    iconPath:'M12 4v2M12 18v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M4 12h2M18 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    light:{paper:'#faf9f5',raised:'#ffffff',soft:'#f3f2ed',ink:'#172624',accent:'#146c62'},
    dark:{paper:'#131b1a',raised:'#1b2524',soft:'#0d1312',ink:'#edf3f1',accent:'#45cbb9'},
  },
  'shiqi.skin.night':{
    title:'玄墨夜青',
    summary:'深邃玄黑墨底配碧玉夜青点缀，具备「沉墨外框 → 低眩光主岛 → 悬浮卡片」三级暗夜景深，深夜久看不刺眼。',
    overview:[
      '## 主题色彩与风格',
      '专为深夜编码与暗光专注场景打造：外层窗口采用玄墨黑沉底（`#0c1111`），主工作区浮岛（`#131a1a`）与交互卡片（`#1b2424`）层层递进，搭配莹润碧玉夜青强调色（`#3fd0be`），消除纯黑反差眩光。',
      '## 视觉与安全保障',
      '- **默认深色优先**：选中后即刻进入护眼玄墨夜青深色模式；支持在「深色（沉墨深夜）」与「浅色（微光暮青）」两档暗色景深间调节，最低对比度 ≥ 6.64:1。',
      '- **全局控件同步**：滚动条、开关滑块、悬浮提示与已挂载沙箱插件同步进入 31 项深色变量体系。',
    ].join('\n'),
    defaultScheme:'dark',
    iconPath:'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
    light:{paper:'#161f1e',raised:'#1f2a29',soft:'#101716',ink:'#ecf3f1',accent:'#42ccb9'},
    dark:{paper:'#131a1a',raised:'#1b2424',soft:'#0c1111',ink:'#ebf2f0',accent:'#3fd0be'},
  },
  'shiqi.skin.ocean':{
    title:'深海极光',
    summary:'深邃北极深海蓝暗夜底色搭配清澈冰川蓝光点缀，冷冽克制、层次分明，适合高专注工程开发。',
    overview:[
      '## 主题风格',
      '灵感源自北极夜空下的深海峡湾：以冷冽深海军蓝（`#0a0f1a` → `#101827` → `#172236`）构建沉静工作台，辅以高辨识度的极光冰川蓝（`#58a6ff`）焦点高光。',
      '## 视觉与安全保障',
      '- **默认深色优先**：切换后直接启用深海暗夜配色，全表最低对比度 ≥ 6.63:1，代码与长文本阅读干净利落。',
      '- **零权限纯外观包**：纯声明式 S17SKN01 签名色彩包，安全轻量。',
    ].join('\n'),
    defaultScheme:'dark',
    iconPath:'M2 15c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.5 5-.5M2 19c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.5 5-.5M12 3l1.6 3.6L17 8.2l-3.4 1.6L12 13.4l-1.6-3.6L7 8.2l3.4-1.6z',
    light:{paper:'#141e30',raised:'#1c2940',soft:'#0d1522',ink:'#eaf0fb',accent:'#66b0ff'},
    dark:{paper:'#101827',raised:'#172236',soft:'#0a0f1a',ink:'#e8eef9',accent:'#58a6ff'},
  },
  'shiqi.skin.obsidian':{
    title:'曜石霓虹',
    summary:'黑曜石碳黑暗夜基底融合赛博紫晶霓虹高光，极具现代科技感与终端极客氛围。',
    overview:[
      '## 主题风格',
      '采用微带紫调的黑曜石暗色基底（`#0b0a11` → `#12111b` → `#1a1827`），搭配通透灵动的电光紫晶（`#b084ff`）主操作色，让工作台呈现现代 AI 实验室般的锋利质感。',
      '## 视觉与安全保障',
      '- **默认深色优先**：全套文字与紫晶按钮均通过严格高对比校验（最低对比度 ≥ 6.90:1），霓虹炫酷却绝不刺眼。',
      '- **零权限纯外观包**：不运行任何代码，停用或卸载后毫秒级无痕恢复默认外观。',
    ].join('\n'),
    defaultScheme:'dark',
    iconPath:'M6 3h12l4 6-10 12L2 9zM2 9h20M12 21L8 9l4-6 4 6z',
    light:{paper:'#161422',raised:'#201d30',soft:'#0f0e18',ink:'#f0eef9',accent:'#b78eff'},
    dark:{paper:'#12111b',raised:'#1a1827',soft:'#0b0a11',ink:'#efeef8',accent:'#b084ff'},
  },
  'shiqi.skin.nordic':{
    title:'北欧雾蓝',
    summary:'斯堪的纳维亚冰川晨雾浅色与峡湾深色双模式主题，干净清爽、现代理性。',
    overview:[
      '## 主题风格',
      '日间模式采用通透清爽的冰川雾蓝白底色（`#f3f7fb`）与深邃皇室蓝强调色（`#1b5bbf`）；深色模式平滑过渡至静谧峡湾夜蓝（`#121a26`），带来极简理性的北欧桌面美学。',
      '## 视觉与安全保障',
      '- **浅/深双模式完备**：浅色最低对比度 ≥ 5.99:1，深色最低对比度 ≥ 6.44:1，兼顾白昼明亮办公与夜间沉浸。',
      '- **零权限纯外观包**：官方根密钥签名核验，即装即享。',
    ].join('\n'),
    defaultScheme:'light',
    iconPath:'M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07M12 8l2 4-2 4-2-4z',
    light:{paper:'#f3f7fb',raised:'#ffffff',soft:'#e6edf5',ink:'#122033',accent:'#1b5bbf'},
    dark:{paper:'#121a26',raised:'#1a2535',soft:'#0c121b',ink:'#e8eff8',accent:'#5ca3ff'},
  },
  'shiqi.skin.sakura':{
    title:'樱粉微光',
    summary:'轻盈温婉的春樱瓷白浅色与晚樱丝绒深色双模式主题，柔和灵动且保持高对比度清晰阅读。',
    overview:[
      '## 主题风格',
      '日间模式以微泛绯粉的春樱薄雾底色（`#fbf5f7`）搭配绛梅红强调色（`#b32d63`），告别传统粉色主题字迹发虚的问题；深色模式切换为丝绒晚樱暗色（`#1c1318`）与柔粉高光（`#f47ca9`）。',
      '## 视觉与安全保障',
      '- **高颜值与高可读兼得**：浅色最低对比度 ≥ 6.05:1，深色最低对比度高达 7.31:1（达 WCAG AAA 级水准）。',
      '- **零权限纯外观包**：纯色彩令牌驱动，所有工作台插件自动联动换色。',
    ].join('\n'),
    defaultScheme:'light',
    iconPath:'M12 7.5a4.5 4.5 0 1 1 4.5 4.5M12 7.5A4.5 4.5 0 1 0 7.5 12M12 7.5V9m-4.5 3a4.5 4.5 0 1 0 4.5 4.5M7.5 12H9m7.5 0a4.5 4.5 0 1 1-4.5 4.5m4.5-4.5H15m-3 4.5V15',
    light:{paper:'#fbf5f7',raised:'#ffffff',soft:'#f2e6eb',ink:'#2b1520',accent:'#b32d63'},
    dark:{paper:'#1c1318',raised:'#261a21',soft:'#130c10',ink:'#f6e9ef',accent:'#f47ca9'},
  },
  'shiqi.skin.forest':{
    title:'松林苔影',
    summary:'汲取雨后冷杉与青苔色泽的自然森系双模式主题，舒缓眼部压力，带来沉静呼吸感。',
    overview:[
      '## 主题风格',
      '日间模式以清润的苔藓雾绿纸面（`#f3f7f2`）配冷杉深绿主色（`#216936`）；深色模式化作幽静夜林（`#111b14`）与新叶翠绿（`#56c977`），非常适合长时间深度写作、调研与思考。',
      '## 视觉与安全保障',
      '- **自然护眼高对比**：浅色最低对比度 ≥ 6.12:1，深色最低对比度 ≥ 6.88:1，持久盯屏不易疲倦。',
      '- **零权限纯外观包**：官方签名校验，随时在「我的皮肤」中一键切换。',
    ].join('\n'),
    defaultScheme:'light',
    iconPath:'M12 3l6 7h-3l4 6h-5v5h-4v-5H5l4-6H6z',
    light:{paper:'#f3f7f2',raised:'#ffffff',soft:'#e5eee4',ink:'#142417',accent:'#216936'},
    dark:{paper:'#111b14',raised:'#18261c',soft:'#0b120d',ink:'#e7f2e9',accent:'#56c977'},
  },
  'shiqi.skin.amber':{
    title:'琥珀拿铁',
    summary:'复古羊皮卷与烘焙浓缩咖啡色调的人文书卷风双模式主题，温暖醇厚、质感十足。',
    overview:[
      '## 主题风格',
      '致敬经典人文杂志与精品手冲咖啡馆的温暖色调：日间模式采用醇厚羊皮纸米色（`#faf4ec`）与焦糖赤陶主色（`#a34711`）；深色模式呈现深烘浓缩咖啡暗色（`#1c1610`）与暖琥珀金（`#f0944d`）。',
      '## 视觉与安全保障',
      '- **书卷级阅读舒适度**：大幅减少蓝光比例，浅色最低对比度 ≥ 6.06:1，深色最低对比度高达 7.28:1。',
      '- **零权限纯外观包**：纯声明式色彩注入，兼顾复古审美与极致流畅度。',
    ].join('\n'),
    defaultScheme:'light',
    iconPath:'M17 8h1a4 4 0 1 1 0 8h-1M3 8h14v7a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8zM6 2v3M10 2v3M14 2v3',
    light:{paper:'#faf4ec',raised:'#ffffff',soft:'#efe5d8',ink:'#291b10',accent:'#a34711'},
    dark:{paper:'#1c1610',raised:'#261e17',soft:'#130e0a',ink:'#f5ece2',accent:'#f0944d'},
  },
})

const OFFICIAL_PLUGIN_PRESETS=Object.freeze({
  'shiqi.conversation':{
    title:'对话工作台',
    summary:'融入统一首页的 1v1 极简与多核对话入口，内置按需挂载的 Agent 核心插槽与独立模型选择插槽，可与右侧/底部分栏同屏协作。',
    overview:[
      '## 功能简介',
      '对话工作台直接融入十七°OS 统一首页主舞台，单独安装即可获得极简清爽的首页对话框与本地草稿自动持久化；与对话管理插件、任意 Agent 核心插件及首页分栏面板完全解耦协同。',
      '## 主要特性',
      '- **统一首页与多栏同屏并排**：保留首页居中品牌与双语标语，零重复页面拆分，支持与右侧/底部 Git 等辅助面板同屏并排协作，跟随全部 31 项主题皮肤变量实时换色。',
      '- **Agent 核心与模型选择解耦**：未安装 Agent 核心时零空壳组件残留；装入核心后自动读取本机 Agent（如 Claude Code、Codex）自带模型并显式透传参数。',
      '- **独立进程与隔离存储**：后端运行于受控 `stdio` 独立工作进程，草稿与消息原子落盘于插件专属数据目录，停用后立即退回纯空壳首页。',
    ].join('\n'),
    category:'对话与会话',
    categoryGroup:'conversation',
    essential:true,
    iconPath:'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
  },
  'shiqi.sessions':{
    title:'对话管理',
    summary:'与对话工作台完全物理隔离的多项目工作区与会话目录插件，激活顶栏 [◧] 首页左栏，支持置顶、分支、归档恢复与万级会话检索。',
    overview:[
      '## 功能简介',
      '对话管理提供多项目工作区与历史会话全生命周期管理。启用后自动激活宿主顶栏右上角 `[◧]` 空间槽位开关（实心/空心双态指示），并自带独立「对话管理」中心面板。',
      '## 主要特性',
      '- **完全物理与进程解耦**：零跨插件内部代码引用、独立 `stdio` 工作进程与独立原子 JSON 存储，单独安装亦可直接打开「对话管理」面板管理与导出历史记录。',
      '- **万级会话游标检索**：后端完成分页过滤、全文检索、置顶分组、待处理聚合、会话分叉与归档恢复，交互延迟 P95 < 100ms。',
    ].join('\n'),
    category:'对话与会话',
    categoryGroup:'conversation',
    essential:true,
    iconPath:'M3 6h18M3 12h12M3 18h15M19 11l2 2-2 2',
  },
  'shiqi.env.node':{
    title:'Node.js 基础环境',
    summary:'跨平台（Windows / macOS / Linux）自动检测本机 Node.js / npm，缺失时后台多源镜像免管理员自动静默补齐官方便携版。',
    overview:[
      '## 功能简介',
      '为 Claude Code、Codex、Gemini CLI、Qwen Code、OpenCode 及各类 `npx` MCP 服务提供开箱即用的底层 Node.js 与 npm 运行时支撑。',
      '## 主要特性',
      '- **全平台深度探测**：自动扫描系统 PATH、Homebrew、nvm、fnm、Volta、mise、Scoop 等路径，图形界面冷启动不漏检；本机已有 `>= v18` 时直接零下载复用。',
      '- **缺失即多源自动静默补齐**：机器未安装时零弹窗打断，后台自动从国内多源镜像（npmmirror / 华为云 / 腾讯云 / 清华 TUNA / 官方源自动故障回退）流式下载官方便携版，强校验 `SHASUMS256` 后解压至十七°OS 数据目录（不写 C 盘、不改系统环境变量）。',
    ].join('\n'),
    category:'运行环境',
    categoryGroup:'runtime',
    essential:true,
    iconPath:'M12 2l8.5 4.9v10.2L12 22l-8.5-4.9V6.9L12 2zm0 5.2v9.6m-4.2-7.2L12 12l4.2-2.4',
  },
  'shiqi.env.git':{
    title:'Git 基础环境',
    summary:'跨平台自动识别与多源镜像免管理员静默部署便携版 Git 及 Git Bash（自动排除 macOS Xcode 系统弹窗桩与 Windows WSL 空壳）。',
    overview:[
      '## 功能简介',
      '为 Git 版本管理面板及 Claude Code（`CLAUDE_CODE_GIT_BASH_PATH`）、Codex 等全部 Agent CLI 提供可靠的跨系统 Git 与 POSIX Bash 环境。',
      '## 主要特性',
      '- **零弹窗安全探测**：自动跳过未装 Xcode CLT 时的 macOS `/usr/bin/git` 系统弹窗桩与 Windows `System32\\bash.exe` WSL 空壳，杜绝误触系统安装弹窗。',
      '- **六端便携包多源自动补齐**：检测到缺失时后台自动从国内高速镜像与官方源回退下载并强校验 SHA-256（Windows 部署含完整 Git Bash 的 PortableGit，macOS / Linux 部署自包含可重定位 Git 与 CA 证书）。',
    ].join('\n'),
    category:'运行环境',
    categoryGroup:'runtime',
    essential:true,
    iconPath:'M15 3l6 6-12 12-6-6L15 3zm-2.5 2.5l6 6M9 12a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm6 3a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  },
  'shiqi.git':{
    title:'Git 版本管理',
    summary:'首页内嵌可视化 Git 工作台面板：通过顶栏 [◨] / [⬓] 与对话同屏并排查看双域变更、双列行号 Diff、贝塞尔分支图谱与 Worktree。',
    overview:[
      '## 功能简介',
      '专为 AI 辅助研发打造的首页分栏 Git 版本管理面板。安装后点击顶栏右上角 `[◨]` 右栏或 `[⬓]` 底栏即可在空面板选择器中一键打开，与首页对话同屏并排协作，也可点击 `[⤢]` 扩大化铺满整个首页。',
      '## 主要特性',
      '- **暂存区/工作区双域变更与双列行号 Diff**：精细展示单文件 Unified Diff、二次点击防误触放弃修改及快捷 Commit / Amend。',
      '- **三次贝塞尔提交分支图谱与多 Agent Worktree**：内置 SVG 分支合并拓扑图、Stash 贮藏及 `GIT_LFS_SKIP_SMUDGE=1` 轻量隔离 Worktree 创建；搭配 `Git 基础环境` 在裸机亦可零配置使用。',
    ].join('\n'),
    category:'开发与创作',
    categoryGroup:'devtools',
    essential:true,
    iconPath:'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  },
})

function isEssentialPlugin(pkgId,item=null){
  if(ESSENTIAL_PLUGIN_IDS.has(pkgId))return true
  if(OFFICIAL_PLUGIN_PRESETS[pkgId]?.essential)return true
  return Boolean(item?.essential||String(item?.category??'').includes('基础必备'))
}

function matchesPluginCategory(pkgId,rawCategory,activeCat){
  if(!activeCat||activeCat==='all')return true
  if(activeCat==='essentials')return isEssentialPlugin(pkgId,{category:rawCategory})
  const presetGroup=OFFICIAL_PLUGIN_PRESETS[pkgId]?.categoryGroup
  if(presetGroup)return presetGroup===activeCat
  const cat=String(rawCategory||'').toLowerCase()
  const id=String(pkgId||'').toLowerCase()
  if(activeCat==='conversation'){
    return cat.includes('对话')||cat.includes('会话')||id.includes('conversation')||id.includes('session')||id.includes('context')||id.includes('trace')||id.includes('usage')
  }
  if(activeCat==='agent'){
    return cat.includes('agent')||cat.includes('模型')||cat.includes('核心')&&!id.includes('marketplace')||id.includes('harness')||id.includes('agent')||id.includes('model')||id.includes('credential')
  }
  if(activeCat==='runtime'){
    return cat.includes('运行环境')||cat.includes('环境')||id.startsWith('shiqi.env.')||id.includes('.env.')
  }
  if(activeCat==='devtools'){
    return cat.includes('开发')||cat.includes('创作')||cat.includes('git')||cat.includes('终端')||id.includes('git')||id.includes('terminal')||id.includes('ide')||id.includes('create')||id.includes('checkpoint')
  }
  if(activeCat==='presets'){
    return cat.includes('预设')||cat.includes('效率')||cat.includes('核心扩展')||id==='shiqi.marketplace'||id.includes('preset')||id.includes('memory')||id.includes('cron')
  }
  return true
}

function ensureMarketStylesheet(styleUrl){
  const href=styleUrl||'market.css'
  let sheet=document.head.querySelector('link[data-market-style="1"]')
  if(!sheet){
    sheet=document.createElement('link')
    sheet.rel='stylesheet'
    sheet.dataset.marketStyle='1'
    sheet.href=href
    document.head.append(sheet)
  }else if(sheet.href!==href){
    sheet.href=href
  }
}

function withTimeout(promise,ms,label='请求超时'){
  let timer
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms)}),
  ]).finally(()=>clearTimeout(timer))
}

export function createMarketController({
  bridge,
  area,
  show,
  platform,
  el,
  button,
  message,
  isActiveView,
  styleUrl,
  marketVersion,
  appearance,
  openInstalledPlugin,
  initialState,
  onStateChange,
}){
  ensureMarketStylesheet(styleUrl)
  if(initialState&&typeof initialState==='object'){
    if(initialState.marketKind==='plugin'||initialState.marketKind==='skin')sessionMarketKind=initialState.marketKind
    if(['official','community','mine'].includes(initialState.pluginTab))sessionPluginTab=initialState.pluginTab
    if(['official','community','mine'].includes(initialState.skinTab))sessionSkinTab=initialState.skinTab
  }
  let marketKind=sessionMarketKind
  let tab=(initialState&&['official','community','mine'].includes(initialState.tab))
    ?initialState.tab
    :(marketKind==='skin'?sessionSkinTab:sessionPluginTab)
  let licenseFilter=(initialState&&['all','open-source','proprietary','official','community'].includes(initialState.licenseFilter))
    ?initialState.licenseFilter
    :'all'
  let categoryFilter=(initialState&&typeof initialState.categoryFilter==='string'&&VALID_CATEGORY_IDS.has(initialState.categoryFilter))
    ?initialState.categoryFilter
    :'all'
  let query=(initialState&&typeof initialState.query==='string')?initialState.query.slice(0,120):''
  let officialMatchedIds=null
  let urlDrawerOpen=Boolean(initialState?.urlDrawerOpen)
  let pendingUrl=(initialState&&typeof initialState.pendingUrl==='string')?initialState.pendingUrl.slice(0,512):''
  let selectedDetail=(initialState?.selectedDetail&&typeof initialState.selectedDetail.packageId==='string'&&
    ['official','community','builtin'].includes(initialState.selectedDetail.scope))
    ?{scope:initialState.selectedDetail.scope,packageId:initialState.selectedDetail.packageId}
    :null
  let historyOpen=Boolean(initialState?.historyOpen)
  let pendingRestoreScrollTop=(Number.isFinite(initialState?.scrollTop)&&initialState.scrollTop>0)
    ?Math.round(initialState.scrollTop)
    :0
  let inlineError=''
  let offlineFallback=false
  let syncingRemote=false
  let catalogData=sessionCatalogCache
  let externalIndex=sessionExternalIndex
  let verifiedSkins=appearance?.verifiedSkinsSnapshot?.()??[]
  let busy=false
  let applyingPlan=false
  let scrollSyncTimer=0
  let searchCleanup=()=>{}
  let detailKeyCleanup=()=>{}
  const activeDownloads=new Map()
  const progressBindings=new Set()

  function formatDownloadProgress(progress){
    const verSuffix=progress?.version?` v${progress.version}`:''
    const phase=progress?.phase||'downloading'
    const phaseText=phase==='starting'
      ?marketText('dl.starting',{ver:verSuffix})
      :phase==='retrying'
        ?marketText('dl.retrying')
        :phase==='verifying'
          ?marketText('dl.verifying')
          :phase==='completed'
            ?marketText('dl.completed')
            :progress?.packageId==='community'
              ?marketText('dl.inspecting')
              :marketText('dl.downloading',{ver:verSuffix})
    const done=Math.max(0,Number(progress?.downloadedBytes)||0)
    const total=Math.max(0,Number(progress?.totalBytes)||0)
    const pct=Number.isFinite(progress?.percent)&&progress.percent!==null
      ?Math.max(0,Math.min(100,Math.round(progress.percent)))
      :(total>0?Math.min(100,Math.round((done/total)*100)):null)
    const speed=Number(progress?.speedBps)>0?`${formatTransferBytes(progress.speedBps)}/s`:''
    const statsParts=[]
    if(total>0)statsParts.push(`${formatTransferBytes(done)} / ${formatTransferBytes(total)}`)
    else if(done>0)statsParts.push(formatTransferBytes(done))
    if(pct!==null)statsParts.push(`${pct}%`)
    if(speed)statsParts.push(speed)
    const statsText=statsParts.join(' · ')
    return {phaseText,statsText,pct,tooltip:[phaseText,statsText].filter(Boolean).join(' · ')}
  }

  function createDownloadProgressWidget(targetPkgId,{compact=false}={}){
    const box=el('div',undefined,'market-download-progress'+(compact?' is-compact':''))
    box.setAttribute('role','status')
    box.dataset.downloadPkg=targetPkgId
    const head=el('div',undefined,'market-download-head')
    const phaseNode=el('span','','market-download-phase')
    const statsNode=el('span','','market-download-stats')
    head.append(phaseNode,statsNode)
    const bar=el('progress',undefined,'market-download-bar')
    bar.max=100
    bar.value=0
    box.append(head,bar)

    const update=(progress)=>{
      if(!progress){
        box.hidden=true
        return
      }
      const {phaseText,statsText,pct,tooltip}=formatDownloadProgress(progress)
      phaseNode.textContent=phaseText
      statsNode.textContent=statsText
      if(pct!==null){
        bar.max=100
        bar.value=pct
      }else{
        bar.removeAttribute('value')
      }
      box.title=tooltip
      box.hidden=false
    }

    const cur=activeDownloads.get(targetPkgId)
    update(cur||null)
    const binding={pkgId:targetPkgId,box,update}
    progressBindings.add(binding)
    return {box,update,dispose:()=>progressBindings.delete(binding)}
  }

  function notifyProgressBindings(pkgId,progress){
    for(const b of [...progressBindings]){
      if(!b.box.isConnected&&b.pkgId!==pkgId){
        progressBindings.delete(b)
        continue
      }
      if(b.pkgId===pkgId){
        b.update(progress)
      }
    }
  }

  const unsubDownloadProgress=bridge?.onDownloadProgress?.(progress=>{
    if(!progress||typeof progress.packageId!=='string')return
    const pkgId=progress.packageId
    if(progress.phase==='completed'){
      activeDownloads.set(pkgId,progress)
      notifyProgressBindings(pkgId,progress)
      setTimeout(()=>{
        if(activeDownloads.get(pkgId)===progress){
          activeDownloads.delete(pkgId)
          notifyProgressBindings(pkgId,null)
        }
      },650)
    }else{
      activeDownloads.set(pkgId,progress)
      notifyProgressBindings(pkgId,progress)
    }
  })??null

  function captureViewState(){
    return {
      marketKind,
      pluginTab:sessionPluginTab,
      skinTab:sessionSkinTab,
      tab,
      licenseFilter,
      categoryFilter,
      query,
      urlDrawerOpen,
      pendingUrl,
      selectedDetail,
      historyOpen,
      scrollTop:Math.max(0,Math.round(area?.scrollTop||0)),
    }
  }

  function emitStateChange(){
    try{
      onStateChange?.({snapshot:captureViewState(),busy:Boolean(busy||applyingPlan)})
    }catch{}
  }

  function commitShow(heading,node){
    show(heading,node)
    if(catalogData&&pendingRestoreScrollTop>0){
      const targetScroll=pendingRestoreScrollTop
      pendingRestoreScrollTop=0
      area.scrollTop=targetScroll
      if(typeof requestAnimationFrame==='function'){
        requestAnimationFrame(()=>{area.scrollTop=targetScroll;emitStateChange()})
      }
    }
    emitStateChange()
  }

  const onAreaScroll=()=>{
    if(scrollSyncTimer)return
    scrollSyncTimer=setTimeout(()=>{
      scrollSyncTimer=0
      emitStateChange()
    },120)
  }
  area?.addEventListener?.('scroll',onAreaScroll,{passive:true})

  const isSkinMode=()=>marketKind==='skin'
  const noun=()=>isSkinMode()?'皮肤':'插件'
  const marketTitle=()=>isSkinMode()?'皮肤市场':'插件市场'
  const activeSkinPkg=()=>appearance?.activeSkinPackageId?.()??'default'
  const activeSkinRef=()=>appearance?.activeSkinRef?.()??'default'

  function setSubTab(nextTab){
    tab=nextTab
    if(isSkinMode())sessionSkinTab=nextTab
    else sessionPluginTab=nextTab
  }

  function cleanup(){
    searchCleanup()
    searchCleanup=()=>{}
    detailKeyCleanup()
    detailKeyCleanup=()=>{}
    for(const b of [...progressBindings]){
      if(!b.box.isConnected)progressBindings.delete(b)
    }
    area.querySelector('.market-modal-backdrop')?.remove()
  }

  function saveSessionCache(next,fetchedNow=false){
    catalogData=next
    sessionCatalogCache=next
    if(fetchedNow)sessionFetchedAt=Date.now()
  }

  function hydrateFromStatus(localStatus){
    const cachedAll=localStatus.cachedReleases??[]
    const cachedSkins=(localStatus.cachedSkinReleases??cachedAll).filter(r=>isOfficialSkinId(r.packageId))
    return {
      releases:cachedAll,
      pluginReleases:cachedAll.filter(r=>!isOfficialSkinId(r.packageId)),
      skinReleases:cachedSkins,
      community:localStatus.community??[],
      communitySkins:localStatus.communitySkins??[],
      status:localStatus,
    }
  }

  async function refreshVerifiedSkins(){
    try{
      if(appearance?.syncVerifiedAppearance){
        const list=await withTimeout(appearance.syncVerifiedAppearance(),3500,'皮肤列表同步超时')
        if(Array.isArray(list))verifiedSkins=list
      }else if(bridge?.verifiedSkins){
        const res=await withTimeout(bridge.verifiedSkins(),3500,'皮肤列表读取超时')
        if(res?.settled&&Array.isArray(res.skins))verifiedSkins=res.skins
      }
    }catch{}
  }

  function buildSkeletonCards(count=3){
    const frag=document.createDocumentFragment()
    for(let i=0;i<count;i++){
      const card=el('div',undefined,'market-card market-skeleton-card')
      card.setAttribute('aria-hidden','true')
      const top=el('div',undefined,'market-skel-row')
      top.append(el('span',undefined,'market-skel-block is-pill'),el('span',undefined,'market-skel-block is-ver'))
      const head=el('div',undefined,'market-skel-head')
      head.append(el('span',undefined,'market-skel-block is-icon'),
        (()=>{
          const col=el('div',undefined,'market-skel-col')
          col.append(el('span',undefined,'market-skel-block is-title'),el('span',undefined,'market-skel-block is-sub'))
          return col
        })())
      const desc=el('div',undefined,'market-skel-col')
      desc.append(el('span',undefined,'market-skel-block is-line'),el('span',undefined,'market-skel-block is-line-short'))
      const foot=el('div',undefined,'market-skel-foot')
      foot.append(el('span',undefined,'market-skel-block is-btn'),el('span',undefined,'market-skel-block is-link'))
      card.append(top,head,desc,foot)
      frag.append(card)
    }
    return frag
  }

  function renderInitialSkeleton(statusText='正在读取本地已验签缓存与同步官方目录…'){
    if(!isActiveView())return
    const root=el('div',undefined,'content market-content')
    root.append(buildMarketKindBar())
    const notice=el('div',undefined,'market-banner-info market-sync-banner')
    notice.setAttribute('role','status')
    const dot=el('span',undefined,'market-sync-pulse')
    dot.setAttribute('aria-hidden','true')
    const left=el('div',undefined,'market-sync-banner-left')
    left.append(dot,el('span',statusText))
    notice.append(left)
    root.append(notice)
    const grid=el('div',undefined,'market-grid')
    grid.append(buildSkeletonCards(3))
    root.append(grid)
    show(marketTitle(),root)
  }

  async function syncRemoteCatalog(manual=false){
    if(syncingRemote)return
    syncingRemote=true
    if(manual){
      inlineError=''
    }
    if(isActiveView()&&catalogData&&!area.querySelector('.market-modal-backdrop')){
      render()
    }
    try{
      const next=await withTimeout(bridge.catalog(),9000,'连接远程签名目录超时')
      offlineFallback=false
      saveSessionCache(next,true)
    }catch{
      const hasAnyOfficial=(catalogData?.releases?.length??0)>0||(catalogData?.skinReleases?.length??0)>0
      if(!hasAnyOfficial){
        offlineFallback=true
      }else if(manual){
        inlineError='连接远程目录超时，当前继续展示本地已验签缓存的列表。'
      }
    }finally{
      syncingRemote=false
      if(isActiveView()&&catalogData&&!area.querySelector('.market-modal-backdrop')){
        const activeSearch=area.querySelector('.market-search')
        const hadSearchFocus=activeSearch&&document.activeElement===activeSearch
        render()
        if(hadSearchFocus){
          const nextSearch=area.querySelector('.market-search')
          if(nextSearch){
            nextSearch.focus()
            nextSearch.setSelectionRange(query.length,query.length)
          }
        }
      }
    }
  }

  async function openMarket(){
    cleanup()
    inlineError=''

    if(sessionCatalogCache){
      catalogData=sessionCatalogCache
      render()
      void refreshVerifiedSkins().then(()=>{if(isActiveView()&&!area.querySelector('.market-modal-backdrop'))render()})
      if(Date.now()-sessionFetchedAt>AUTO_SYNC_TTL_MS){
        void syncRemoteCatalog(false)
      }
      return
    }

    // 0ms immediate skeleton paint so the user never stares at a static loading line
    renderInitialSkeleton()

    try{
      const localStatus=await withTimeout(bridge.marketStatus(),4000,'读取本地市场状态超时')
      if(!isActiveView())return
      saveSessionCache(hydrateFromStatus(localStatus),false)
      offlineFallback=false
      syncingRemote=true
      render()
      syncingRemote=false
      void refreshVerifiedSkins().then(()=>{if(isActiveView()&&catalogData&&!area.querySelector('.market-modal-backdrop'))render()})
      void syncRemoteCatalog(false)
    }catch{
      if(!isActiveView())return
      renderInitialSkeleton('正在尝试从远程镜像拉取签名目录…')
      await syncRemoteCatalog(true)
      if(!isActiveView())return
      if(!catalogData){
        const wait=el('div',undefined,'content market-content')
        wait.append(buildMarketKindBar())
        const empty=el('div',undefined,'market-empty')
        empty.append(message('暂时无法加载目录，请检查网络连接后重试。',true))
        const retryBtn=button('重新加载市场',openMarket,'重新拉取并核验官方签名目录')
        retryBtn.className='btn-primary btn-sm'
        empty.append(retryBtn)
        wait.append(empty)
        show(marketTitle(),wait)
      }
    }
  }

  async function copyWithFeedback(btn,text,doneLabel='已复制'){
    const prev=btn.textContent
    try{
      await bridge.copyText(text)
      btn.textContent=doneLabel
      setTimeout(()=>{if(btn.isConnected)btn.textContent=prev},1500)
    }catch{}
  }

  function groupOfficialItems(releases,state,forSkins){
    const groups=new Map()
    for(const rawRel of releases){
      if(Boolean(isOfficialSkinId(rawRel.packageId))!==forSkins)continue
      const preset=forSkins?OFFICIAL_SKIN_PRESETS[rawRel.packageId]:OFFICIAL_PLUGIN_PRESETS[rawRel.packageId]
      const rel=preset?{
        ...rawRel,
        title:preset.title,
        summary:preset.summary,
        overview:preset.overview,
        category:forSkins?'主题外观':(preset.category||rawRel.category||'官方插件'),
      }:rawRel
      if(!groups.has(rel.packageId))groups.set(rel.packageId,[])
      groups.get(rel.packageId).push(rel)
    }
    if(!forSkins){
      for(const inst of state.officialPlugins??[]){
        if(isOfficialSkinId(inst.packageId)||groups.has(inst.packageId))continue
        const preset=OFFICIAL_PLUGIN_PRESETS[inst.packageId]
        groups.set(inst.packageId,[{
          id:inst.releaseId??`${inst.packageId}@${inst.version}`,
          packageId:inst.packageId,
          version:inst.version,
          publisher:'shiqi',
          supported:true,
          title:preset?.title??inst.title??inst.packageId,
          summary:preset?.summary??inst.summary??'十七°OS 官方发布与维护的功能扩展插件。',
          overview:preset?.overview??inst.overview??'',
          licenseType:inst.licenseType??'proprietary',
          license:inst.license??null,
          repositoryUrl:inst.repositoryUrl??null,
          category:preset?.category??inst.category??'官方插件',
          requestedPermissions:inst.requestedPermissions??[],
        }])
      }
    }
    if(!forSkins&&!groups.has('shiqi.marketplace')&&state.installed){
      groups.set('shiqi.marketplace',[{
        id:'shiqi.marketplace@'+state.installed.version,
        packageId:'shiqi.marketplace',
        version:state.installed.version,
        publisher:'shiqi',
        supported:true,
        title:'插件市场',
        summary:'独立于极简核心的插件与皮肤分发管理插件，支持版本升级、停用、回退与卸载。',
        overview:[
          '## 功能简介',
          '插件市场作为独立插件运行，为您提供统一的插件与主题皮肤发现、安装与日常管理工作空间。',
          '## 主要特性',
          '- **与极简核心完全解耦**：仅在安装启用后挂载市场入口；停用或移除后立即退回纯空壳核心，随时可在「设置 → 关于和更新」重新安装。',
          '- **我的插件（打开）与我的皮肤（切换）**：集中打开已安装插件界面，或一键切换已安装主题皮肤与明暗模式。',
        ].join('\n'),
        licenseType:'proprietary',
        license:null,
        repositoryUrl:null,
        category:'核心扩展',
        requestedPermissions:[],
      }])
    }
    for(const list of groups.values()){
      list.sort((a,b)=>compareVersions(b.version,a.version))
    }
    return groups
  }

  function buildMarketKindBar(){
    const bar=el('div',undefined,'market-kind-bar')
    const leftTabs=el('div',undefined,'market-kind-tabs')
    leftTabs.setAttribute('role','tablist')
    leftTabs.setAttribute('aria-label','市场类型切换')

    const makeKindBtn=(kind,label,tip,svgPath)=>{
      const btn=el('button',undefined,'market-kind-tab'+(marketKind===kind?' is-active':''))
      btn.type='button'
      btn.title=tip
      btn.setAttribute('role','tab')
      btn.setAttribute('aria-selected',String(marketKind===kind))
      const ns='http://www.w3.org/2000/svg'
      const svg=document.createElementNS(ns,'svg')
      svg.setAttribute('aria-hidden','true')
      svg.setAttribute('viewBox','0 0 24 24')
      const path=document.createElementNS(ns,'path')
      path.setAttribute('d',svgPath)
      svg.append(path)
      btn.append(svg,el('span',label))
      btn.addEventListener('click',()=>{
        if(marketKind===kind)return
        marketKind=kind
        sessionMarketKind=kind
        tab=kind==='skin'?sessionSkinTab:sessionPluginTab
        selectedDetail=null
        historyOpen=false
        urlDrawerOpen=false
        officialMatchedIds=null
        inlineError=''
        render()
      })
      return btn
    }

    leftTabs.append(
      makeKindBtn('plugin','插件市场','切换到插件市场（官方插件、第三方插件、我的插件）','M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 17h6M17 14v6'),
      makeKindBtn('skin','皮肤市场','切换到皮肤市场（官方皮肤、第三方皮肤、我的皮肤切换）','M12 3a9 9 0 1 0 9 9c0-.83-.67-1.5-1.5-1.5H17a2 2 0 0 1-2-2V6.5C15 4.57 13.66 3 12 3zM7.5 10.5h.01M10.5 7.5h.01M7.5 14.5h.01'),
    )
    const verText=marketVersion||catalogData?.status?.installed?.version||'0.2.1'
    const trustPill=el('span',undefined,'market-trust-pill')
    trustPill.title='独立市场插件当前运行版本，所有扩展包均强制执行 Ed25519 签名与 SHA-256 完整性核验'
    const shieldNs='http://www.w3.org/2000/svg'
    const shieldSvg=document.createElementNS(shieldNs,'svg')
    shieldSvg.setAttribute('aria-hidden','true')
    shieldSvg.setAttribute('viewBox','0 0 24 24')
    const shieldPath=document.createElementNS(shieldNs,'path')
    shieldPath.setAttribute('d','M12 3l7 3v5c0 4.6-2.9 8.6-7 10-4.1-1.4-7-5.4-7-10V6l7-3zm-2.5 9l1.8 1.8 3.6-3.6')
    shieldSvg.append(shieldPath)
    trustPill.append(shieldSvg,el('span',`Ed25519 已验签 · v${verText}`))
    bar.append(leftTabs,trustPill)
    return bar
  }

  function buildPaletteSwatchSvg(palette){
    if(!palette)return null
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg')
    svg.setAttribute('class','market-swatch-svg')
    svg.setAttribute('viewBox','0 0 62 16')
    svg.setAttribute('aria-hidden','true')
    const colors=[palette.paper,palette.soft,palette.ink,palette.accent].filter(Boolean)
    colors.forEach((hex,idx)=>{
      const circle=document.createElementNS(ns,'circle')
      circle.setAttribute('cx',String(9+idx*14))
      circle.setAttribute('cy','8')
      circle.setAttribute('r','5.5')
      circle.setAttribute('fill',hex)
      circle.style.stroke='var(--line-strong)'
      circle.setAttribute('stroke-width','1')
      svg.append(circle)
    })
    return svg
  }

  function isSkinCurrentlySelected(refOrPkgId,pkgId){
    const curRef=activeSkinRef()
    const curPkg=activeSkinPkg()
    const curIsBuiltin=curRef==='default'||curPkg===BUILTIN_DEFAULT_SKIN_ID
    if(refOrPkgId==='default'||refOrPkgId===BUILTIN_DEFAULT_SKIN_ID||pkgId===BUILTIN_DEFAULT_SKIN_ID)return curIsBuiltin
    if(refOrPkgId&&curRef===refOrPkgId)return true
    return !curIsBuiltin&&!refOrPkgId&&curPkg===pkgId
  }

  async function handleSwitchSkin(targetRefOrPkg,displayTitle){
    if(!appearance?.selectActiveSkin)return
    const normalized=(targetRefOrPkg==='default'||targetRefOrPkg===BUILTIN_DEFAULT_SKIN_ID)?'default':targetRefOrPkg
    await appearance.selectActiveSkin(normalized)
    await refreshVerifiedSkins()
    if(platform?.record){
      platform.record(normalized==='default'
        ?marketText('skin.switchedBuiltinToast')
        :marketText('skin.switchedToast',{title:displayTitle}))
    }
    if(isActiveView())render()
  }

  async function handleOpenPlugin(entry){
    if(openInstalledPlugin){
      const opened=await openInstalledPlugin(entry)
      if(opened)return
    }
    openDetail(entry.scope,entry.packageId)
    platform?.record?.(`「${entry.title||entry.packageId}」已启用运行（该组件无独立面板，已打开详情管理页）`)
  }

  function openDetail(scope,packageId){
    selectedDetail={scope,packageId}
    historyOpen=false
    inlineError=''
    render()
  }

  function closeDetail(){
    if(!selectedDetail)return
    selectedDetail=null
    historyOpen=false
    inlineError=''
    render()
  }

  function collectMyPlugins(officialGroups,listed,state){
    const items=[]
    if(state.installed){
      const versions=officialGroups.get('shiqi.marketplace')??[]
      const latest=versions[0]
      items.push({
        scope:'official',
        isMarketSelf:true,
        packageId:'shiqi.marketplace',
        title:latest?.title??'插件市场',
        summary:latest?.summary??'独立插件市场与皮肤市场管理插件。',
        version:state.installed.version,
        latestVersion:latest?.version??state.installed.version,
        latestReleaseId:latest?.id??null,
        supported:latest?.supported??true,
        enabled:Boolean(state.enabled),
        publisher:'shiqi',
        publisherLabel:'十七°OS 官方',
        licenseType:latest?.licenseType??'proprietary',
        license:latest?.license??null,
        versionsCount:versions.length,
      })
    }
    const officialPluginIds=new Set((state.officialPlugins??[]).map(item=>item.packageId))
    for(const item of state.officialPlugins??[]){
      const versions=officialGroups.get(item.packageId)??[]
      const latest=versions[0]
      const preset=OFFICIAL_PLUGIN_PRESETS[item.packageId]
      items.push({
        scope:'official',
        isMarketSelf:false,
        packageId:item.packageId,
        title:preset?.title||latest?.title||item.title||item.packageId,
        summary:preset?.summary||latest?.summary||item.summary||'十七°OS 官方签名功能插件。',
        category:preset?.category||latest?.category||item.category||'官方插件',
        version:item.version,
        latestVersion:latest?.version??item.version,
        latestReleaseId:latest?.id??item.releaseId??null,
        supported:latest?.supported??true,
        enabled:item.enabled!==false,
        publisher:'shiqi',
        signingKey:item.signingKey,
        publisherLabel:'十七°OS 官方',
        licenseType:item.licenseType??latest?.licenseType??'proprietary',
        license:item.license??latest?.license??null,
        versionsCount:Math.max(1,versions.length),
      })
    }
    for(const item of state.community??[]){
      if(item.delivery==='official-plugin-v1'||officialPluginIds.has(item.packageId))continue
      const merged=listed.get(item.packageId)??item
      const preset=item.publisher==='shiqi'?OFFICIAL_PLUGIN_PRESETS[item.packageId]:null
      items.push({
        scope:'community',
        isMarketSelf:false,
        packageId:item.packageId,
        title:preset?.title||merged.title||item.packageId,
        summary:preset?.summary||merged.summary||'已安装的第三方签名插件。',
        category:preset?.category||merged.category||item.category||'第三方插件',
        version:item.version,
        listing:merged.listing??null,
        enabled:item.enabled!==false,
        publisher:item.publisher,
        signingKey:item.signingKey,
        publisherLabel:item.publisherName||item.publisher,
        licenseType:item.licenseType,
        license:item.license,
        sourceUrl:item.sourceUrl,
      })
    }
    return items
  }

  function collectMySkins(officialGroups,listed,state){
    const items=[
      {
        scope:'builtin',
        packageId:'default',
        ref:'default',
        title:marketText('skin.builtin.title'),
        summary:marketText('skin.builtin.summary'),
        version:marketText('skin.builtin.version'),
        enabled:true,
        publisherLabel:marketText('skin.builtin.publisher'),
        licenseType:'proprietary',
        palette:DEFAULT_WARM_PALETTE,
      },
    ]

    const verifiedByPkg=new Map()
    for(const v of verifiedSkins){
      if(!verifiedByPkg.has(v.packageId))verifiedByPkg.set(v.packageId,[])
      verifiedByPkg.get(v.packageId).push(v)
    }
    const preferDarkNow=appearance?.getColorMode?.()==='深色'

    for(const skin of state.skins??[]){
      if(skin.packageId===BUILTIN_DEFAULT_SKIN_ID)continue
      const versions=officialGroups.get(skin.packageId)??[]
      const latest=versions[0]
      const vEntries=verifiedByPkg.get(skin.packageId)??[]
      const v0=vEntries[0]
      const previewPalette=v0?(preferDarkNow||v0.defaultScheme==='dark'?v0.dark:v0.light):null
      items.push({
        scope:'official',
        packageId:skin.packageId,
        ref:v0?.ref??null,
        title:latest?.title??skin.title??skin.packageId,
        summary:latest?.summary??'十七°OS 官方签名发布的界面主题皮肤。',
        version:skin.version,
        latestVersion:latest?.version??skin.version,
        latestReleaseId:latest?.id??null,
        supported:latest?.supported??true,
        enabled:Boolean(skin.enabled),
        publisherLabel:'十七°OS 官方',
        licenseType:latest?.licenseType??'proprietary',
        license:latest?.license??null,
        palette:previewPalette,
        versionsCount:versions.length,
      })
    }

    for(const item of state.communitySkins??[]){
      const merged=listed.get(item.packageId)??item
      const vEntries=verifiedByPkg.get(item.packageId)??[]
      if(vEntries.length>1){
        for(const v of vEntries){
          items.push({
            scope:'community',
            packageId:item.packageId,
            ref:v.ref,
            title:`${merged.title||item.packageId} · ${v.id}`,
            summary:merged.summary||'已安装的第三方多主题皮肤包。',
            version:item.version,
            listing:merged.listing??null,
            enabled:item.enabled!==false,
            publisherLabel:item.publisherName||item.publisher,
            licenseType:item.licenseType,
            license:item.license,
            palette:preferDarkNow||v.defaultScheme==='dark'?v.dark:v.light,
          })
        }
      }else{
        const v0=vEntries[0]
        items.push({
          scope:'community',
          packageId:item.packageId,
          ref:v0?.ref??null,
          title:merged.title||item.packageId,
          summary:merged.summary||'已安装的第三方零权限主题皮肤。',
          version:item.version,
          listing:merged.listing??null,
          enabled:item.enabled!==false,
          publisherLabel:item.publisherName||item.publisher,
          licenseType:item.licenseType,
          license:item.license,
          palette:v0?(preferDarkNow||v0.defaultScheme==='dark'?v0.dark:v0.light):null,
        })
      }
    }

    // Also surface verified declaration:skin themes contributed by enabled composite plugins!
    const pureSkinIds=new Set([
      ...(state.skins??[]).map(s=>s.packageId),
      ...(state.communitySkins??[]).map(s=>s.packageId),
    ])
    for(const v of verifiedSkins){
      if(pureSkinIds.has(v.packageId))continue
      items.push({
        scope:'composite',
        packageId:v.packageId,
        ref:v.ref,
        title:v.title||v.packageId,
        summary:`由已启用的组合插件（${v.packageId}）附带提供的声明式主题配色。`,
        version:v.version,
        enabled:true,
        publisherLabel:v.publisher,
        licenseType:'open-source',
        palette:preferDarkNow||v.defaultScheme==='dark'?v.dark:v.light,
      })
    }

    return items
  }

  function render(){
    cleanup()
    if(!catalogData||!isActiveView())return
    const state=catalogData.status
    const skinMode=isSkinMode()
    const itemNoun=noun()

    const baseReleases=skinMode
      ?(catalogData.skinReleases??(catalogData.releases??[]).filter(r=>isOfficialSkinId(r.packageId)))
      :(catalogData.pluginReleases??(catalogData.releases??[]).filter(r=>!isOfficialSkinId(r.packageId)))
    const extraInstalledSkins=skinMode
      ?(state.skins??[]).filter(skin=>!baseReleases.some(release=>release.id===skin.id))
      :[]
    const officialGroups=groupOfficialItems([...baseReleases,...extraInstalledSkins],state,skinMode)

    const directorySource=skinMode
      ?(state.communitySkinCatalog??[])
      :[...externalIndex,...(state.communityCatalog??[])]
    const listed=new Map(directorySource.map(item=>[item.packageId,{...item,listing:item}]))
    const officialPluginIds=new Set((state.officialPlugins??[]).map(item=>item.packageId))
    const installedCommunitySource=skinMode
      ?(catalogData.communitySkins??state.communitySkins??[])
      :(catalogData.community??state.community??[]).filter(item=>item.delivery!=='official-plugin-v1'&&!officialPluginIds.has(item.packageId))
    for(const item of installedCommunitySource){
      listed.set(item.packageId,{...listed.get(item.packageId),...item,installed:true})
    }
    const communityList=[...listed.values()]
    const myItems=skinMode
      ?collectMySkins(officialGroups,listed,state)
      :collectMyPlugins(officialGroups,listed,state)

    if(selectedDetail){
      if((selectedDetail.scope==='builtin'&&selectedDetail.packageId==='default')||
         (selectedDetail.scope==='official'&&selectedDetail.packageId===BUILTIN_DEFAULT_SKIN_ID)){
        renderBuiltinDefaultSkinDetail(state)
        return
      }
      if(selectedDetail.scope==='official'){
        const versions=officialGroups.get(selectedDetail.packageId)
        if(versions?.length){
          renderOfficialDetail(versions,state)
          return
        }
      }else{
        const item=listed.get(selectedDetail.packageId)
        if(item){
          renderCommunityDetail(item)
          return
        }
      }
      selectedDetail=null
      historyOpen=false
    }

    const root=el('div',undefined,'content market-content')

    // 0. Top-Level Market Switcher: 插件市场 | 皮肤市场
    root.append(buildMarketKindBar())

    // 1. Sub-Tab Switcher: 官方 | 第三方 | 我的插件 / 我的皮肤
    const topBar=el('div',undefined,'market-top-bar')
    const tabsWrap=el('div',undefined,'market-top-tabs')
    tabsWrap.setAttribute('role','tablist')
    tabsWrap.setAttribute('aria-label',itemNoun+'分类与已安装管理')

    const makeTab=(id,label,count,tip)=>{
      const btn=el('button',undefined,'market-tab-btn'+(tab===id?' is-active':''))
      btn.type='button'
      btn.title=tip
      btn.setAttribute('role','tab')
      btn.setAttribute('aria-selected',String(tab===id))
      const countBadge=el('span',String(count),'market-tab-count')
      btn.append(el('span',label),countBadge)
      btn.addEventListener('click',()=>{
        if(tab===id)return
        setSubTab(id)
        inlineError=''
        render()
      })
      return btn
    }

    tabsWrap.append(
      makeTab('official','官方'+itemNoun,officialGroups.size,`浏览十七°OS 官方签名发布的${itemNoun}`),
      makeTab('community','第三方'+itemNoun,communityList.length,`浏览或从网址安装第三方开发者自签名${itemNoun}`),
      makeTab('mine','我的'+itemNoun,myItems.length,skinMode?'一键切换当前使用的主题皮肤或管理已安装皮肤':'打开已安装插件界面，或管理启停、升级与移除'),
    )
    topBar.append(tabsWrap)

    const topRight=el('div',undefined,'market-filter-group')
    if(tab==='community'){
      const unavailable=skinMode?state.communitySkinCatalogUnavailable:state.communityCatalogUnavailable
      if(unavailable)root.append(message('暂时无法读取第三方'+itemNoun+'收录目录。',true))
      const addBtn=button(urlDrawerOpen?'收起地址栏':'+ 从网址安装 / 更新'+itemNoun,()=>{
        urlDrawerOpen=!urlDrawerOpen
        inlineError=''
        render()
      },'输入 GitHub 仓库地址或自托管 latest.json 地址')
      addBtn.className='btn-primary btn-sm'
      topRight.append(addBtn)
    }else if(tab==='mine'&&skinMode&&appearance?.setColorMode){
      topRight.append(el('span','明暗模式：','market-mode-label'))
      const curMode=appearance.getColorMode?.()||'自动'
      for(const mode of ['自动','浅色','深色']){
        const modeBtn=button(mode,()=>{
          appearance.setColorMode(mode)
          render()
        },`切换皮肤明暗模式为「${mode}」`)
        modeBtn.className='btn-pill'+(curMode===mode?' is-active':'')
        topRight.append(modeBtn)
      }
    }else{
      if(syncingRemote){
        topRight.append(el('span','正在同步最新目录…','market-search-note'))
      }
      const refreshBtn=button('',()=>syncRemoteCatalog(true),'从官方多源镜像重新拉取并核验签名目录',syncingRemote)
      refreshBtn.className='btn-sm market-refresh-btn'+(syncingRemote?' is-syncing':'')
      const rNs='http://www.w3.org/2000/svg'
      const rSvg=document.createElementNS(rNs,'svg')
      rSvg.setAttribute('aria-hidden','true')
      rSvg.setAttribute('viewBox','0 0 24 24')
      const rPath=document.createElementNS(rNs,'path')
      rPath.setAttribute('d','M20 11a8 8 0 0 0-14.5-4.6M4 4v4h4M4 13a8 8 0 0 0 14.5 4.6M20 20v-4h-4')
      rSvg.append(rPath)
      refreshBtn.append(rSvg,el('span',syncingRemote?'同步中…':'刷新目录'))
      topRight.append(refreshBtn)
    }
    topBar.append(topRight)
    root.append(topBar)

    // 2. Context Banner
    if(tab==='official'){
      const info=el('div',undefined,'market-banner-info')
      info.append(el('span',offlineFallback
        ?`当前处于离线状态或无法连接服务器，仅显示本机已安装的官方${itemNoun}。`
        :skinMode
          ?'这里展示由十七°OS 官方设计与签名发布的界面皮肤，零系统权限即可安全安装，并在「我的皮肤」中一键切换。'
          :'这里展示由十七°OS 官方签名目录发布的插件。点击任意卡片可查看详细介绍与历史版本。'))
      if(offlineFallback){
        const retryBtn=button('重新连接',()=>syncRemoteCatalog(true),'重新尝试连接官方目录',syncingRemote)
        retryBtn.className='btn-sm'
        info.append(retryBtn)
      }
      root.append(info)
    }else if(tab==='community'){
      root.append(buildCommunityRiskBanner(skinMode))
    }else{
      const mineInfo=el('div',undefined,'market-banner-info')
      const highContrastOn=skinMode&&appearance?.isHighContrast?.()
      mineInfo.append(el('span',highContrastOn
        ?'当前已在设置中开启「增强对比度」，系统优先保持高对比度默认外观；关闭增强对比度后将立即显示您切换的主题皮肤。'
        :skinMode
          ?'在「我的皮肤」中点击「切换使用」即可立即切换界面配色与标题栏；停用或移除正在使用的皮肤会自动恢复默认暖白。'
          :'在「我的插件」中点击「打开」即可直接进入插件的工作台面板或配置页；点击卡片可查看详情、回退版本或移除插件。'))
      root.append(mineInfo)
    }

    if(inlineError){
      const err=el('div',inlineError,'market-banner-error')
      err.setAttribute('role','alert')
      root.append(err)
    }

    // 3. Optional Single-URL Add Drawer on Community Tab
    if(tab==='community'&&urlDrawerOpen){
      const drawer=el('section',undefined,'market-url-drawer')
      const lbl=el('label',`输入${itemNoun}下载地址（支持 GitHub 仓库地址 或 自托管 latest.json 地址）`)
      const row=el('div',undefined,'market-url-row')
      const input=el('input',undefined,'market-url-input')
      input.type='url'
      input.maxLength=512
      input.placeholder=skinMode
        ?'https://github.com/owner/theme-repo 或 https://example.com/skin/latest.json'
        :'https://github.com/owner/repo 或 https://example.com/plugin/latest.json'
      input.value=pendingUrl
      input.title=`输入第三方${itemNoun}的公开 HTTPS 下载清单或仓库地址`
      input.setAttribute('aria-label',`第三方${itemNoun}源地址`)
      input.addEventListener('input',()=>{pendingUrl=input.value;emitStateChange()})

      const inspectBtn=button('核验并准备安装',async()=>{
        const targetUrl=input.value.trim()
        if(!targetUrl||busy)return
        busy=true
        emitStateChange()
        inspectBtn.disabled=true
        inspectBtn.textContent='正在核验签名包…'
        inlineError=''
        try{
          const plan=await bridge.inspectCommunity(targetUrl,marketKind)
          if(!isActiveView())return
          showCommunityInspection(plan)
        }catch(e){
          if(!isActiveView())return
          inlineError=cleanErrorMessage(e)
          render()
        }finally{
          busy=false
          emitStateChange()
          if(inspectBtn.isConnected){
            inspectBtn.disabled=false
            inspectBtn.textContent='核验并准备安装'
          }
        }
      },`下载并核验第三方${itemNoun}数字签名`)
      inspectBtn.className='btn-primary'

      input.addEventListener('keydown',ev=>{
        if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();inspectBtn.click()}
      })

      row.append(input,inspectBtn)
      const drawerProgress=createDownloadProgressWidget('community')
      const hint=el('p',skinMode
        ?'皮肤包仅允许包含纯色彩令牌，系统会自动校验文字对比度并拦截任何系统权限申请。'
        :'首次安装会自动记住开发者签名公钥；后续更新时会自动核对同一开发者签名，防止被篡改。','market-url-hint')
      drawer.append(lbl,row,drawerProgress.box,hint)
      root.append(drawer)
    }

    // 3.5 Functional Category Filter Pills (Plugin Market Mode: Orthogonal to License / Origin Filter)
    if(!skinMode){
      const catBar=el('div',undefined,'market-category-bar')
      catBar.setAttribute('role','group')
      catBar.setAttribute('aria-label',marketText('cat.barAria'))
      catBar.append(el('span',marketText('cat.barLabel'),'market-category-label'))
      const activeCat=VALID_CATEGORY_IDS.has(categoryFilter)?categoryFilter:'all'
      for(const choice of PLUGIN_CATEGORY_CHOICES){
        const isCurrent=activeCat===choice.id
        const cls='market-cat-pill'+(choice.essential?' is-essential':'')+(isCurrent?' is-active':'')
        const catBtn=button('',()=>{
          if(categoryFilter===choice.id)return
          categoryFilter=choice.id
          render()
        },marketText(choice.tipKey))
        catBtn.className=cls
        catBtn.setAttribute('aria-pressed',String(isCurrent))
        if(choice.essential){
          const ns='http://www.w3.org/2000/svg'
          const svg=document.createElementNS(ns,'svg')
          svg.setAttribute('aria-hidden','true')
          svg.setAttribute('viewBox','0 0 24 24')
          const p=document.createElementNS(ns,'path')
          p.setAttribute('d','M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.3l6.1-.7L12 3z')
          svg.append(p)
          catBtn.append(svg)
        }
        catBtn.append(el('span',marketText(choice.labelKey)))
        catBar.append(catBtn)
      }
      root.append(catBar)
    }

    // 4. Filter Pills + Search Input
    const toolbar=el('div',undefined,'market-toolbar')
    const filterGroup=el('div',undefined,'market-filter-group')
    const filterChoices=tab==='mine'
      ?[['all','全部'],['official','官方'],['community','第三方']]
      :[['all','全部'],['open-source','仅看开源'],['proprietary','仅看闭源']]
    const normalizedFilter=filterChoices.some(([v])=>v===licenseFilter)?licenseFilter:'all'
    for(const [val,label] of filterChoices){
      const pill=button(label,()=>{
        licenseFilter=val
        render()
      },`按「${label}」筛选当前列表`)
      pill.className='btn-pill'+(normalizedFilter===val?' is-active':'')
      filterGroup.append(pill)
    }

    const searchInput=el('input',undefined,'market-search')
    searchInput.type='search'
    searchInput.maxLength=120
    searchInput.placeholder=`搜索${itemNoun}名称、包 ID 或发布者…`
    searchInput.title=`输入关键词搜索${itemNoun}`
    searchInput.value=query
    searchInput.setAttribute('aria-label','搜索'+itemNoun)

    const grid=el('div',undefined,'market-grid')
    const searchNote=el('span',undefined,'market-search-note')

    function populateGrid(){
      grid.replaceChildren()
      if(tab==='official'){
        renderOfficialCards(grid,officialGroups,state,normalizedFilter)
      }else if(tab==='community'){
        renderCommunityCards(grid,communityList,normalizedFilter)
      }else if(skinMode){
        renderMySkinCards(grid,myItems,normalizedFilter)
      }else{
        renderMyPluginCards(grid,myItems,normalizedFilter)
      }
    }

    let timer,disposed=false,searching=false,latestIssued=query
    async function triggerSearch(){
      if(disposed)return
      const q=searchInput.value.trim()
      query=q
      searchNote.textContent=''
      // Always apply instant <2ms local filtering first so typing never lags on cold worker startup
      officialMatchedIds=null
      populateGrid()
      if(tab==='official'&&!skinMode&&state.search&&!offlineFallback&&q){
        if(searching)return
        searching=true
        latestIssued=q
        try{
          const ids=await withTimeout(bridge.search(q),2500,'搜索进程响应超时')
          if(!disposed&&latestIssued===searchInput.value.trim()){
            officialMatchedIds=new Set(ids)
            populateGrid()
          }
        }catch{
          if(!disposed&&latestIssued===searchInput.value.trim()){
            officialMatchedIds=null
            populateGrid()
          }
        }finally{
          searching=false
          if(!disposed&&latestIssued!==searchInput.value.trim())void triggerSearch()
        }
      }
    }

    searchInput.addEventListener('input',()=>{
      query=searchInput.value
      emitStateChange()
      clearTimeout(timer)
      timer=setTimeout(triggerSearch,140)
    })
    searchCleanup=()=>{disposed=true;clearTimeout(timer)}

    const rightSearchWrap=el('div',undefined,'market-filter-group')
    rightSearchWrap.append(searchNote,searchInput)
    toolbar.append(filterGroup,rightSearchWrap)
    root.append(toolbar)

    populateGrid()
    root.append(grid)

    commitShow(marketTitle(),root)
  }

  function buildCommunityRiskBanner(skinMode){
    const risk=el('div',undefined,'market-banner-risk')
    risk.setAttribute('role','alert')
    if(skinMode){
      risk.append(
        el('strong','第三方皮肤说明'),
        el('span','本栏皮肤来自独立的第三方皮肤目录或您手动输入的网址，由创作者自行托管并自签名。第三方皮肤严格受限于零系统权限与纯色彩配置，无法运行后台脚本或读取本地文件。'),
      )
    }else{
      risk.append(
        el('strong','第三方插件安全与免责提示'),
        el('span','本栏插件来自独立的第三方插件目录或您手动输入的网址，由开发者自行托管并自签名，未经十七°OS 官方人工安全审核（标为「闭源」的插件无法公开核查源码）。安装前请在详情页仔细核对源码仓库与申请权限，风险由用户自行承担。'),
      )
    }
    return risk
  }

  function matchesLocalQuery(fields,q){
    if(!q)return true
    const needle=q.trim().toLowerCase()
    return fields.some(f=>String(f||'').toLowerCase().includes(needle))
  }

  function buildPluginEmblem(pkgId,isCommunity,isHero=false){
    const cls='market-plugin-emblem'+(isCommunity?' is-community':'')+(isHero?' is-hero':'')
    const box=el('span',undefined,cls)
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg')
    svg.setAttribute('aria-hidden','true')
    svg.setAttribute('viewBox','0 0 24 24')
    const skinMode=isSkinMode()
    const d=OFFICIAL_SKIN_PRESETS[pkgId]?.iconPath
      ?OFFICIAL_SKIN_PRESETS[pkgId].iconPath
      :!skinMode&&OFFICIAL_PLUGIN_PRESETS[pkgId]?.iconPath
      ?OFFICIAL_PLUGIN_PRESETS[pkgId].iconPath
      :pkgId==='default'
      ?'M12 4v2M12 18v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M4 12h2M18 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'
      :skinMode
      ?'M12 3a9 9 0 1 0 9 9c0-.83-.67-1.5-1.5-1.5H17a2 2 0 0 1-2-2V6.5C15 4.57 13.66 3 12 3zM7.5 10.5h.01M10.5 7.5h.01M7.5 14.5h.01'
      :pkgId==='shiqi.marketplace'
      ?'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 17h6M17 14v6'
      :pkgId.includes('git')
      ?'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9a9 9 0 0 1-9 9'
      :pkgId.includes('ide')||pkgId.includes('code')
      ?'m8 9-4 3 4 3M16 9l4 3-4 3M13 6l-2 12'
      :isCommunity
      ?'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5'
      :'M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4'
    const path=document.createElementNS(ns,'path')
    path.setAttribute('d',d)
    svg.append(path)
    box.append(svg)
    return box
  }

  function buildLicenseBadge(licenseType,license){
    if(!licenseType)return el('span','许可未标注','badge-pill badge-category')
    if(licenseType==='open-source'){
      return el('span','开源'+(license?' · '+license:''),'badge-pill badge-open')
    }
    return el('span','闭源','badge-pill badge-proprietary')
  }

  function buildPermissionStrip(perms){
    const strip=el('div',undefined,'perm-strip')
    if(!perms||!perms.length){
      strip.append(el('span','无额外系统权限','perm-chip'))
    }else{
      for(const p of perms)strip.append(el('span',p,'perm-chip'))
    }
    return strip
  }

  function attachDetailClick(card,scope,pkgId){
    card.title='点击查看详细介绍与版本管理'
    card.addEventListener('click',ev=>{
      if(ev.target.closest('button'))return
      openDetail(scope,pkgId)
    })
  }

  function renderMyPluginCards(grid,items,originFilter){
    const filtered=items.filter(item=>{
      if(originFilter==='official'&&item.scope!=='official')return false
      if(originFilter==='community'&&item.scope!=='community')return false
      if(!matchesPluginCategory(item.packageId,item.category,categoryFilter))return false
      return matchesLocalQuery([item.packageId,item.title,item.summary,item.publisherLabel],query)
    })

    if(filtered.length===0){
      const empty=el('div',undefined,'market-empty')
      empty.append(el('p',items.length===0
        ?'本机暂未安装其他插件。您可以在「官方插件」或「第三方插件」中挑选安装。'
        :'没有符合筛选条件的已安装插件。'))
      if(items.length===0){
        const browseBtn=button('去浏览官方插件',()=>{setSubTab('official');render()},'切换到官方插件目录')
        browseBtn.className='btn-primary btn-sm'
        empty.append(browseBtn)
      }
      grid.replaceChildren(empty)
      return
    }

    for(const item of filtered){
      const isCommunity=item.scope==='community'
      const card=el('article',undefined,'market-card')
      attachDetailClick(card,item.scope,item.packageId)

      const upper=el('div',undefined,'market-card-upper')
      const top=el('div',undefined,'market-card-top')
      const badges=el('div',undefined,'market-badges')
      badges.append(
        el('span',isCommunity?'第三方插件':'官方插件','badge-pill '+(isCommunity?'badge-community-channel':'badge-open')),
        el('span',item.enabled?'已启用':'已停用','badge-pill badge-installed'),
      )
      if(item.isMarketSelf&&item.enabled){
        badges.append(el('span','当前打开','badge-pill badge-active-use'))
      }
      top.append(badges,el('code','v'+item.version,'market-ver'))

      const titleRow=el('div',undefined,'market-title-row')
      const titleCol=el('div',undefined,'market-title-col')
      titleCol.append(
        el('h2',item.title,'market-card-title'),
        (()=>{
          const m=el('div',undefined,'market-card-meta')
          m.append(el('code',item.packageId),document.createTextNode(' · '+item.publisherLabel))
          return m
        })(),
      )
      titleRow.append(buildPluginEmblem(item.packageId,isCommunity),titleCol)

      const desc=el('p',item.summary,'market-card-desc')
      upper.append(top,titleRow,desc)

      const actions=el('div',undefined,'market-card-actions')
      const primaryGroup=el('div',undefined,'market-card-primary-group')

      if(!item.enabled){
        const enableBtn=button('启用',()=>isCommunity
          ?requestCommunityAction('enable',item.packageId)
          :requestOfficialAction('enable',item.isMarketSelf?null:item.packageId),
        '启用此插件后即可打开使用')
        enableBtn.className='btn-primary btn-sm'
        primaryGroup.append(enableBtn)
      }else if(item.isMarketSelf){
        const curBtn=button('当前已打开',()=>{},'当前正在使用插件市场界面',true)
        curBtn.className='btn-sm'
        primaryGroup.append(curBtn)
        const disBtn=button('停用',()=>requestOfficialAction('disable',null),'停用插件市场并退回纯极简核心（可在设置→关于页重新启用）')
        disBtn.className='btn-sm'
        primaryGroup.append(disBtn)
      }else{
        const openBtn=button('打开',()=>void handleOpenPlugin(item),'打开该插件的工作台面板、配置页或详情')
        openBtn.className='btn-primary btn-sm'
        primaryGroup.append(openBtn)
        const disBtn=button('停用',()=>isCommunity
          ?requestCommunityAction('disable',item.packageId)
          :requestOfficialAction('disable',item.packageId),
        '停用此插件并释放挂载视图')
        disBtn.className='btn-sm'
        primaryGroup.append(disBtn)
      }

      const hasOfficialUpg=!isCommunity&&item.supported&&item.latestVersion&&compareVersions(item.latestVersion,item.version)>0
      const hasCommUpg=isCommunity&&item.listing&&compareVersions(item.listing.version,item.version)>0
      if(hasOfficialUpg){
        const upgBtn=button('升级 v'+item.latestVersion,()=>requestOfficialAction('install',item.latestReleaseId),'升级到最新官方签名版本')
        upgBtn.className='btn-sm'
        primaryGroup.append(upgBtn)
      }else if(hasCommUpg){
        const upgBtn=button('升级 v'+item.listing.version,()=>triggerCommunityInspect(upgBtn,item,true),'升级到最新第三方签名版本')
        upgBtn.className='btn-sm'
        primaryGroup.append(upgBtn)
      }

      const uninstallPluginBtn=button(marketText('action.uninstall'),()=>isCommunity
        ?requestCommunityAction('uninstall',item.packageId)
        :requestOfficialAction('uninstall',item.isMarketSelf?null:item.packageId),
      isCommunity
        ?marketText('action.uninstallCommunityPluginTip')
        :(item.isMarketSelf?marketText('action.uninstallMarketSelfTip'):marketText('action.uninstallOfficialPluginTip')))
      uninstallPluginBtn.className='btn-danger btn-sm'
      primaryGroup.append(uninstallPluginBtn)

      const detailBtn=button('详情 →',()=>openDetail(item.scope,item.packageId),'查看详细介绍、版本回退或移除插件')
      detailBtn.className='btn-sm btn-ghost-detail'
      const cardProgress=createDownloadProgressWidget(item.packageId,{compact:true})
      actions.append(primaryGroup,cardProgress.box,detailBtn)

      card.append(upper,actions)
      grid.append(card)
    }
  }

  function renderMySkinCards(grid,items,originFilter){
    const filtered=items.filter(item=>{
      if(originFilter==='official'&&item.scope!=='official'&&item.scope!=='builtin')return false
      if(originFilter==='community'&&item.scope!=='community'&&item.scope!=='composite')return false
      return matchesLocalQuery([item.packageId,item.title,item.summary,item.publisherLabel],query)
    })

    if(filtered.length===0){
      grid.replaceChildren(el('div','没有符合筛选条件的已安装皮肤。','market-empty'))
      return
    }

    for(const item of filtered){
      const isBuiltin=item.scope==='builtin'
      const isCommunity=item.scope==='community'||item.scope==='composite'
      const isComposite=item.scope==='composite'
      const targetKey=isBuiltin?'default':(item.ref||item.packageId)
      const isActive=item.enabled&&isSkinCurrentlySelected(item.ref,item.packageId)

      const card=el('article',undefined,'market-card'+(isActive?' is-active-skin':''))
      if(isComposite){
        card.title='点击前往插件市场查看该组合插件详情'
        card.addEventListener('click',ev=>{
          if(ev.target.closest('button'))return
          marketKind='plugin'
          sessionMarketKind='plugin'
          openDetail('community',item.packageId)
        })
      }else{
        attachDetailClick(card,item.scope,item.packageId)
      }

      const upper=el('div',undefined,'market-card-upper')
      const top=el('div',undefined,'market-card-top')
      const badges=el('div',undefined,'market-badges')
      badges.append(
        el('span',
          isBuiltin?'系统内置':isComposite?'插件附带皮肤':isCommunity?'第三方皮肤':'官方皮肤',
          'badge-pill '+(isCommunity?'badge-community-channel':'badge-open')),
      )
      if(isActive){
        badges.append(el('span','当前使用中','badge-pill badge-active-use'))
      }else if(!isBuiltin){
        badges.append(el('span',item.enabled?'已启用':'已停用','badge-pill badge-installed'))
      }

      const topRight=el('div',undefined,'market-top-right')
      const swatch=buildPaletteSwatchSvg(item.palette)
      if(swatch)topRight.append(swatch)
      topRight.append(el('code',isBuiltin?item.version:'v'+item.version,'market-ver'))
      top.append(badges,topRight)

      const titleRow=el('div',undefined,'market-title-row')
      const titleCol=el('div',undefined,'market-title-col')
      titleCol.append(
        el('h2',item.title,'market-card-title'),
        (()=>{
          const m=el('div',undefined,'market-card-meta')
          m.append(el('code',item.packageId),document.createTextNode(' · '+item.publisherLabel))
          return m
        })(),
      )
      titleRow.append(buildPluginEmblem(item.packageId,isCommunity),titleCol)

      const desc=el('p',item.summary,'market-card-desc')
      upper.append(top,titleRow,desc)

      const actions=el('div',undefined,'market-card-actions')
      const primaryGroup=el('div',undefined,'market-card-primary-group')

      if(!item.enabled){
        const enableBtn=button('启用',()=>isCommunity
          ?requestCommunityAction('enable',item.packageId)
          :requestOfficialAction('enable',item.packageId),
        '启用此皮肤后即可切换使用')
        enableBtn.className='btn-primary btn-sm'
        primaryGroup.append(enableBtn)
      }else if(isActive){
        const curBtn=button(marketText('skin.currentBtn'),()=>{},marketText('skin.currentTip'),true)
        curBtn.className='btn-sm'
        primaryGroup.append(curBtn)
        if(!isBuiltin&&!isComposite){
          const disBtn=button('停用',()=>isCommunity
            ?requestCommunityAction('disable',item.packageId)
            :requestOfficialAction('disable',item.packageId),
          '停用此皮肤并自动恢复系统默认宣纸暖白')
          disBtn.className='btn-sm'
          primaryGroup.append(disBtn)
        }
      }else{
        const switchBtn=button(marketText('skin.switchBtn'),()=>void handleSwitchSkin(targetKey,item.title),marketText('skin.switchTip'))
        switchBtn.className='btn-primary btn-sm'
        primaryGroup.append(switchBtn)
        if(!isBuiltin&&!isComposite){
          const disBtn=button('停用',()=>isCommunity
            ?requestCommunityAction('disable',item.packageId)
            :requestOfficialAction('disable',item.packageId),
          '停用此皮肤')
          disBtn.className='btn-sm'
          primaryGroup.append(disBtn)
        }
      }
      if(!isBuiltin&&!isComposite){
        const uninstallSkinBtn=button(marketText('action.uninstall'),()=>isCommunity
          ?requestCommunityAction('uninstall',item.packageId)
          :requestOfficialAction('uninstall',item.packageId),
        isCommunity?marketText('action.uninstallCommunitySkinTip'):marketText('action.uninstallOfficialSkinTip'))
        uninstallSkinBtn.className='btn-danger btn-sm'
        primaryGroup.append(uninstallSkinBtn)
      }

      const detailBtn=button(isComposite?'所属插件 →':'详情 →',()=>{
        if(isComposite){
          marketKind='plugin'
          sessionMarketKind='plugin'
          openDetail('community',item.packageId)
        }else{
          openDetail(item.scope,item.packageId)
        }
      },isComposite?'查看提供此皮肤的组合插件详情':'查看皮肤详情、历史版本回退或移除')
      detailBtn.className='btn-sm btn-ghost-detail'
      actions.append(primaryGroup,detailBtn)

      card.append(upper,actions)
      grid.append(card)
    }
  }

  function renderOfficialCards(grid,groups,state,activeLicenseFilter){
    const itemNoun=noun()
    const skinMode=isSkinMode()
    let renderedCount=0
    for(const [pkgId,versions] of groups.entries()){
      const latest=versions[0]
      if(activeLicenseFilter!=='all'&&latest.licenseType!==activeLicenseFilter)continue
      if(!skinMode&&!matchesPluginCategory(pkgId,latest.category,categoryFilter))continue
      if(officialMatchedIds&&!officialMatchedIds.has(pkgId))continue
      if(!officialMatchedIds&&!matchesLocalQuery([pkgId,latest.title,latest.summary,latest.publisher],query))continue

      renderedCount++
      const isMarketPkg=pkgId==='shiqi.marketplace'
      const isBuiltinWarm=isSkinMode()&&pkgId===BUILTIN_DEFAULT_SKIN_ID
      const skin=state.skins?.find(item=>item.packageId===pkgId)
      const officialPlugin=!isSkinMode()?state.officialPlugins?.find(item=>item.packageId===pkgId):null
      const installedVer=isBuiltinWarm?marketText('skin.builtin.version'):(isMarketPkg?state.installed?.version:(skin?.version??officialPlugin?.version))
      const enabled=isBuiltinWarm?true:(isMarketPkg?state.enabled:(skin?skin.enabled:officialPlugin?.enabled))
      const hasUpgrade=!isBuiltinWarm&&latest.supported&&installedVer&&compareVersions(latest.version,installedVer)>0
      const verifiedSkin=isSkinMode()?verifiedSkins.find(v=>v.packageId===pkgId):null
      const isUsingSkin=isSkinMode()&&enabled&&isSkinCurrentlySelected(isBuiltinWarm?'default':verifiedSkin?.ref,pkgId)

      const card=el('article',undefined,'market-card'+(isUsingSkin?' is-active-skin':''))
      attachDetailClick(card,isBuiltinWarm?'builtin':'official',isBuiltinWarm?'default':pkgId)

      const upper=el('div',undefined,'market-card-upper')
      const top=el('div',undefined,'market-card-top')
      const badges=el('div',undefined,'market-badges')
      if(isBuiltinWarm){
        badges.append(
          el('span',marketText('skin.builtin.badge'),'badge-pill badge-open'),
          el('span',latest.category||('官方'+itemNoun),'badge-pill badge-category'),
        )
        if(isUsingSkin)badges.append(el('span',marketText('skin.activeBadge'),'badge-pill badge-active-use'))
      }else{
        badges.append(
          buildLicenseBadge(latest.licenseType,latest.license),
          el('span',latest.category||('官方'+itemNoun),'badge-pill badge-category'),
        )
        if(!skinMode&&isEssentialPlugin(pkgId,latest)){
          const essBadge=el('span',marketText('badge.essential'),'badge-pill badge-essential')
          essBadge.title=marketText('badge.essentialTip')
          badges.append(essBadge)
        }
        if(installedVer){
          if(isUsingSkin){
            badges.append(el('span',marketText('skin.activeBadge'),'badge-pill badge-active-use'))
          }else{
            badges.append(el('span',enabled?'已启用':'已停用','badge-pill badge-installed'))
          }
        }
      }
      const topRight=el('div',undefined,'market-top-right')
      if(isSkinMode()){
        const curMode=appearance?.getColorMode?.()||'自动'
        const preset=OFFICIAL_SKIN_PRESETS[pkgId]
        const useDark=curMode==='深色'?true:curMode==='浅色'?false:
          ((verifiedSkin?.defaultScheme??preset?.defaultScheme)==='dark')
        const pal=isBuiltinWarm&&!useDark
          ?DEFAULT_WARM_PALETTE
          :(verifiedSkin?(useDark?verifiedSkin.dark:verifiedSkin.light):(preset?(useDark?preset.dark:preset.light):null))
        const swatch=buildPaletteSwatchSvg(pal)
        if(swatch)topRight.append(swatch)
      }
      topRight.append(el('code',isBuiltinWarm?marketText('skin.builtin.version'):('v'+latest.version),'market-ver'))
      top.append(badges,topRight)

      const titleRow=el('div',undefined,'market-title-row')
      const titleCol=el('div',undefined,'market-title-col')
      const title=el('h2',latest.title,'market-card-title')
      const meta=el('div',undefined,'market-card-meta')
      meta.append(el('code',pkgId),document.createTextNode(isBuiltinWarm?(' · '+marketText('skin.builtin.publisher')):' · 十七°OS 官方'))
      titleCol.append(title,meta)
      titleRow.append(buildPluginEmblem(pkgId,false),titleCol)

      const desc=el('p',latest.summary,'market-card-desc')
      upper.append(top,titleRow,desc)

      const actions=el('div',undefined,'market-card-actions')
      const primaryGroup=el('div',undefined,'market-card-primary-group')

      if(isBuiltinWarm){
        if(isUsingSkin){
          const curBtn=button(marketText('skin.currentBtn'),()=>{},marketText('skin.currentTip'),true)
          curBtn.className='btn-sm'
          primaryGroup.append(curBtn)
        }else{
          const switchBtn=button(marketText('skin.switchBtn'),()=>void handleSwitchSkin('default',latest.title),marketText('skin.switchTip'))
          switchBtn.className='btn-primary btn-sm'
          primaryGroup.append(switchBtn)
        }
      }else if(!installedVer){
        const installBtn=button(latest.supported?'安装 v'+latest.version:'待开放接入',
          ()=>requestOfficialAction('install',latest.id),
          latest.supported?'核验官方签名并安装':'当前版本暂未开放此项',!latest.supported)
        installBtn.className=latest.supported?'btn-primary btn-sm':'btn-sm'
        primaryGroup.append(installBtn)
      }else if(hasUpgrade){
        const upgBtn=button('升级至 v'+latest.version,()=>requestOfficialAction('install',latest.id),'核验官方签名并升级')
        upgBtn.className='btn-primary btn-sm'
        primaryGroup.append(upgBtn)
      }else{
        if(isSkinMode()&&enabled){
          const switchBtn=button(isUsingSkin?marketText('skin.restoreDefaultBtn'):marketText('skin.switchBtn'),
            ()=>void handleSwitchSkin(isUsingSkin?'default':(verifiedSkin?.ref??pkgId),latest.title),
            isUsingSkin?marketText('skin.restoreDefaultTip'):marketText('skin.switchTip'))
          switchBtn.className=isUsingSkin?'btn-sm':'btn-primary btn-sm'
          primaryGroup.append(switchBtn)
        }else if(!isSkinMode()&&enabled&&!isMarketPkg){
          const openBtn=button('打开',()=>void handleOpenPlugin({scope:'official',packageId:pkgId,title:latest.title}),'打开此插件')
          openBtn.className='btn-primary btn-sm'
          primaryGroup.append(openBtn)
        }
        const target=isMarketPkg?null:pkgId
        const toggleBtn=button(enabled?'停用':'启用',()=>requestOfficialAction(enabled?'disable':'enable',target),(enabled?'停用':'启用')+'此'+itemNoun)
        toggleBtn.className='btn-sm'
        primaryGroup.append(toggleBtn)
      }

      const detailBtn=button(
        isBuiltinWarm?'详情 →':('详情'+(versions.length>1?` · ${versions.length}个版本`:'')+' →'),
        ()=>openDetail(isBuiltinWarm?'builtin':'official',isBuiltinWarm?'default':pkgId),
        '查看详细介绍与版本信息')
      detailBtn.className='btn-sm btn-ghost-detail'
      const cardProgress=createDownloadProgressWidget(pkgId,{compact:true})
      actions.append(primaryGroup,cardProgress.box,detailBtn)

      card.append(upper,actions)
      grid.append(card)
    }

    if(renderedCount===0){
      if(syncingRemote&&!query&&activeLicenseFilter==='all'&&categoryFilter==='all'){
        grid.replaceChildren(buildSkeletonCards(3))
      }else{
        grid.replaceChildren(el('div',`没有匹配的官方${itemNoun}。`,'market-empty'))
      }
    }
  }

  function renderCommunityCards(grid,list,activeLicenseFilter){
    const itemNoun=noun()
    const skinMode=isSkinMode()
    const filtered=list.filter(item=>{
      if(activeLicenseFilter!=='all'&&item.licenseType!==activeLicenseFilter)return false
      if(!skinMode&&!matchesPluginCategory(item.packageId,item.category,categoryFilter))return false
      return matchesLocalQuery([item.packageId,item.title,item.summary,item.publisher,item.publisherName],query)
    })

    if(filtered.length===0){
      const empty=el('div',undefined,'market-empty')
      empty.append(
        el('p',list.length===0
          ?`当前目录暂未收录第三方${itemNoun}。你可以通过上方按钮，从创作者的 GitHub 仓库或发布清单加入。`
          :`没有符合筛选条件的第三方${itemNoun}。`),
      )
      if(list.length===0&&!urlDrawerOpen){
        const openBtn=button(`+ 从网址添加第三方${itemNoun}`,()=>{urlDrawerOpen=true;render()},`展开第三方${itemNoun}网址安装栏`)
        openBtn.className='btn-primary btn-sm'
        empty.append(openBtn)
      }
      grid.replaceChildren(empty)
      return
    }

    for(const item of filtered){
      const verifiedSkin=isSkinMode()?verifiedSkins.find(v=>v.packageId===item.packageId):null
      const isUsingSkin=isSkinMode()&&item.installed&&item.enabled!==false&&isSkinCurrentlySelected(verifiedSkin?.ref,item.packageId)
      const card=el('article',undefined,'market-card'+(isUsingSkin?' is-active-skin':''))
      attachDetailClick(card,'community',item.packageId)

      const upper=el('div',undefined,'market-card-upper')
      const top=el('div',undefined,'market-card-top')
      const badges=el('div',undefined,'market-badges')
      badges.append(
        buildLicenseBadge(item.licenseType,item.license),
        isUsingSkin
          ?el('span','当前使用中','badge-pill badge-active-use')
          :el('span',item.previewOnly?'需适配':item.installed?
            (item.enabled===false?'已停用':'已启用'):'第三方收录',
          'badge-pill '+(item.installed?'badge-installed':'badge-category')),
      )
      top.append(badges,el('code','v'+item.version,'market-ver'))

      const titleRow=el('div',undefined,'market-title-row')
      const titleCol=el('div',undefined,'market-title-col')
      const title=el('h2',item.title||item.packageId,'market-card-title')
      const meta=el('div',undefined,'market-card-meta')
      meta.append(el('code',item.packageId),document.createTextNode(' · '+(item.publisherName||item.publisher)))
      titleCol.append(title,meta)
      titleRow.append(buildPluginEmblem(item.packageId,true),titleCol)

      const desc=el('p',item.summary||`点击卡片查看${itemNoun}详细介绍与版本记录。`,'market-card-desc')
      upper.append(top,titleRow,desc)

      const actions=el('div',undefined,'market-card-actions')
      const primaryGroup=el('div',undefined,'market-card-primary-group')

      if(!item.previewOnly){
        const hasNewListing=item.listing&&(!item.installed||compareVersions(item.listing.version,item.version)>0)
        if(isSkinMode()&&item.installed&&item.enabled!==false&&!hasNewListing){
          const switchBtn=button(isUsingSkin?'恢复默认':'切换使用',
            ()=>void handleSwitchSkin(isUsingSkin?'default':(verifiedSkin?.ref??item.packageId),item.title||item.packageId),
            isUsingSkin?'切换回系统内置默认暖白外观':'立即切换并应用此主题皮肤')
          switchBtn.className=isUsingSkin?'btn-sm':'btn-primary btn-sm'
          primaryGroup.append(switchBtn)
        }else if(!isSkinMode()&&item.installed&&item.enabled!==false&&!hasNewListing){
          const openBtn=button('打开',()=>void handleOpenPlugin({
            scope:'community',
            packageId:item.packageId,
            publisher:item.publisher,
            signingKey:item.signingKey,
            title:item.title||item.packageId,
          }),'打开该插件的工作台面板或配置页')
          openBtn.className='btn-primary btn-sm'
          primaryGroup.append(openBtn)
        }else{
          const checkBtn=button(item.installed?(hasNewListing?'升级至 v'+item.listing.version:'检查更新'):'查看并安装',async()=>{
            await triggerCommunityInspect(checkBtn,item,hasNewListing)
          },'核对签名包与版本更新')
          checkBtn.className='btn-primary btn-sm'
          primaryGroup.append(checkBtn)
        }
      }else{
        primaryGroup.append(el('span','仅索引预览','badge-pill badge-category'))
      }

      const detailBtn=button('详情 →',()=>openDetail('community',item.packageId),`查看${itemNoun}详情与版本管理`)
      detailBtn.className='btn-sm btn-ghost-detail'
      const cardProgress=createDownloadProgressWidget(item.packageId,{compact:true})
      actions.append(primaryGroup,cardProgress.box,detailBtn)

      card.append(upper,actions)
      grid.append(card)
    }
  }

  async function triggerCommunityInspect(btn,item,hasNewListing){
    if(busy)return
    busy=true
    if(btn)btn.disabled=true
    inlineError=''
    try{
      const plan=await (hasNewListing
        ?bridge.inspectCommunityListing(item.packageId,marketKind)
        :bridge.inspectCommunity(item.sourceUrl,marketKind))
      if(!isActiveView())return
      showCommunityInspection(plan)
    }catch(e){
      if(!isActiveView())return
      inlineError=cleanErrorMessage(e)
      render()
    }finally{
      busy=false
      if(btn?.isConnected)btn.disabled=false
    }
  }

  function appendInlineFormatting(parent,text){
    const tokenRe=/(\*\*([^*]+)\*\*|`([^`]+)`)/g
    let last=0,match
    while((match=tokenRe.exec(text))!==null){
      if(match.index>last){
        parent.append(document.createTextNode(text.slice(last,match.index)))
      }
      if(match[2]!==undefined){
        parent.append(el('strong',match[2]))
      }else if(match[3]!==undefined){
        parent.append(el('code',match[3]))
      }
      last=match.index+match[0].length
    }
    if(last<text.length){
      parent.append(document.createTextNode(text.slice(last)))
    }
  }

  function buildOverviewProse(rawOverview,fallbackLines){
    const wrap=el('div',undefined,'market-overview-prose')
    const source=String(rawOverview||'').trim()||fallbackLines.join('\n')
    const lines=source.split(/\r?\n/)
    let i=0
    while(i<lines.length){
      const line=lines[i].trim()
      if(!line){i++;continue}
      if(line.startsWith('```')){
        const codeLines=[]
        i++
        while(i<lines.length&&!lines[i].trim().startsWith('```')){
          codeLines.push(lines[i])
          i++
        }
        if(i<lines.length)i++
        const pre=el('pre')
        pre.append(el('code',codeLines.join('\n')))
        wrap.append(pre)
        continue
      }
      const hMatch=/^(#{1,3})\s+(.+)$/.exec(line)
      if(hMatch){
        const tag=hMatch[1].length<=2?'h3':'h4'
        const heading=el(tag)
        appendInlineFormatting(heading,hMatch[2].trim())
        wrap.append(heading)
        i++
        continue
      }
      if(/^[-*]\s+/.test(line)){
        const ul=el('ul')
        while(i<lines.length&&/^[-*]\s+/.test(lines[i].trim())){
          const li=el('li')
          appendInlineFormatting(li,lines[i].trim().replace(/^[-*]\s+/,''))
          ul.append(li)
          i++
        }
        wrap.append(ul)
        continue
      }
      if(/^\d+\.\s+/.test(line)){
        const ol=el('ol')
        while(i<lines.length&&/^\d+\.\s+/.test(lines[i].trim())){
          const li=el('li')
          appendInlineFormatting(li,lines[i].trim().replace(/^\d+\.\s+/,''))
          ol.append(li)
          i++
        }
        wrap.append(ol)
        continue
      }
      const paraLines=[]
      while(i<lines.length){
        const cur=lines[i].trim()
        if(!cur||cur.startsWith('```')||/^#{1,3}\s+/.test(cur)||/^[-*]\s+/.test(cur)||/^\d+\.\s+/.test(cur))break
        paraLines.push(cur)
        i++
      }
      const p=el('p')
      appendInlineFormatting(p,paraLines.join(' '))
      wrap.append(p)
    }
    return wrap
  }

  function attachDetailEscapeHandler(){
    const onKey=ev=>{
      if(ev.key==='Escape'&&selectedDetail&&!area.querySelector('.market-modal-backdrop')){
        ev.preventDefault()
        ev.stopPropagation()
        closeDetail()
      }
    }
    window.addEventListener('keydown',onKey,true)
    detailKeyCleanup=()=>window.removeEventListener('keydown',onKey,true)
  }

  function renderBuiltinDefaultSkinDetail(state){
    attachDetailEscapeHandler()
    const isUsing=isSkinCurrentlySelected('default',BUILTIN_DEFAULT_SKIN_ID)
    const legacyWarmInstalled=state?.skins?.find(s=>s.packageId===BUILTIN_DEFAULT_SKIN_ID)
    const root=el('div',undefined,'content market-content market-detail')
    const nav=el('div',undefined,'market-detail-nav')
    const backBtn=button('← 返回皮肤列表',closeDetail,'返回皮肤列表')
    backBtn.className='market-back-btn'
    const navRight=el('div',undefined,'market-filter-group')
    navRight.append(el('span','系统内置基线','badge-pill badge-open'))
    nav.append(backBtn,navRight)
    root.append(nav)

    const hero=el('section',undefined,'market-detail-hero')
    const heroTop=el('div',undefined,'market-detail-hero-top')
    const identity=el('div',undefined,'market-detail-identity')
    const titleWrap=el('div',undefined,'market-detail-title-wrap')
    const badges=el('div',undefined,'market-detail-badges')
    badges.append(
      el('span',marketText('skin.builtin.badge'),'badge-pill badge-open'),
      el('span',isUsing?marketText('skin.activeBadge'):'随时可切回','badge-pill '+(isUsing?'badge-active-use':'badge-installed')),
    )
    const swatch=buildPaletteSwatchSvg(DEFAULT_WARM_PALETTE)
    if(swatch)badges.append(swatch)
    titleWrap.append(
      badges,
      el('h2',marketText('skin.builtin.detailHeading'),'market-detail-title'),
      el('p',marketText('skin.builtin.lead'),'market-detail-lead'),
    )
    identity.append(buildPluginEmblem('default',false,true),titleWrap)
    heroTop.append(identity)

    const actions=el('div',undefined,'market-detail-actions')
    const switchBtn=button(isUsing?'当前正在使用':'切换至此默认皮肤',()=>void handleSwitchSkin('default',marketText('skin.builtin.title')),
      isUsing?marketText('skin.currentTip'):marketText('skin.restoreDefaultTip'),isUsing)
    if(!isUsing)switchBtn.className='btn-primary'
    actions.append(switchBtn)
    if(legacyWarmInstalled){
      const cleanBtn=button(marketText('skin.builtin.cleanLegacyBtn'),()=>requestOfficialAction('uninstall',BUILTIN_DEFAULT_SKIN_ID),
        marketText('skin.builtin.cleanLegacyTip'))
      cleanBtn.className='btn-danger'
      actions.append(cleanBtn)
    }
    hero.append(heroTop,actions)
    root.append(hero)

    const grid=el('div',undefined,'market-detail-grid')
    const mainCol=el('div',undefined,'market-detail-main')
    const overviewCard=el('section',undefined,'market-section-card')
    overviewCard.append(
      el('h3','详细介绍','market-section-title'),
      buildOverviewProse('',[
        '## 视觉色彩特点',
        '- 采用柔和护眼的宣纸暖白底色（`#faf9f5` / `#f3f2ed`）搭配高对比度墨青文字（`#172624`）与松石青强调色（`#146c62`）。',
        '## 默认合一与安全保底机制',
        '- 本主题与官方目录中的 `shiqi.skin.warm` 完全合一，由极简核心原生内置、始终常驻可用，无需重复下载安装。当任何其他官方或第三方皮肤被停用、卸载或校验异常时，系统会自动无感切回本默认外观。',
      ]),
    )
    mainCol.append(overviewCard)

    const sideCol=el('aside',undefined,'market-detail-side')
    const metaCard=el('section',undefined,'market-section-card')
    metaCard.append(el('h3','皮肤信息','market-section-title'))
    const metaList=el('div',undefined,'market-meta-list')
    appendMetaRow(metaList,'皮肤标识','default / shiqi.skin.warm',true)
    appendMetaRow(metaList,'来源','十七°OS 极简核心内置（官方默认）')
    const permItem=el('div',undefined,'market-meta-item')
    permItem.append(el('div','所需系统权限','market-meta-label'),buildPermissionStrip([]))
    metaList.append(permItem)
    metaCard.append(metaList)
    sideCol.append(metaCard)

    grid.append(mainCol,sideCol)
    root.append(grid)
    commitShow('皮肤市场 · '+marketText('skin.builtin.title'),root)
  }

  function renderOfficialDetail(versions,state){
    attachDetailEscapeHandler()
    const itemNoun=noun()
    const baseHeading=marketTitle()
    const latest=versions[0]
    const pkgId=latest.packageId
    const isMarketPkg=pkgId==='shiqi.marketplace'
    const skin=state.skins?.find(item=>item.packageId===pkgId)
    const officialPlugin=!isSkinMode()?state.officialPlugins?.find(item=>item.packageId===pkgId):null
    const installedVer=isMarketPkg?state.installed?.version:(skin?.version??officialPlugin?.version)
    const enabled=isMarketPkg?state.enabled:(skin?skin.enabled:officialPlugin?.enabled)
    const rollbackVersion=isMarketPkg?state.previous?.version:(skin?.previousVersion??officialPlugin?.previousVersion)
    const hasUpgrade=latest.supported&&installedVer&&compareVersions(latest.version,installedVer)>0
    const verifiedSkin=isSkinMode()?verifiedSkins.find(v=>v.packageId===pkgId):null
    const isUsingSkin=isSkinMode()&&enabled&&isSkinCurrentlySelected(verifiedSkin?.ref,pkgId)

    const root=el('div',undefined,'content market-content market-detail')

    const nav=el('div',undefined,'market-detail-nav')
    const backBtn=button(`← 返回${itemNoun}列表`,closeDetail,`返回${itemNoun}列表`)
    backBtn.className='market-back-btn'
    const navRight=el('div',undefined,'market-filter-group')
    navRight.append(el('span','官方'+itemNoun,'badge-pill badge-open'))
    nav.append(backBtn,navRight)
    root.append(nav)

    if(inlineError){
      const err=el('div',inlineError,'market-banner-error')
      err.setAttribute('role','alert')
      root.append(err)
    }

    const hero=el('section',undefined,'market-detail-hero')
    const heroTop=el('div',undefined,'market-detail-hero-top')
    const identity=el('div',undefined,'market-detail-identity')
    const titleWrap=el('div',undefined,'market-detail-title-wrap')
    const badges=el('div',undefined,'market-detail-badges')
    badges.append(
      buildLicenseBadge(latest.licenseType,latest.license),
      el('span',latest.category||('官方'+itemNoun),'badge-pill badge-category'),
      el('code','最新 v'+latest.version,'market-ver'),
    )
    if(installedVer){
      badges.append(el('span',(enabled?'已启用':'已停用')+' v'+installedVer,'badge-pill badge-installed'))
      if(isUsingSkin)badges.append(el('span','当前使用中','badge-pill badge-active-use'))
    }
    if(isSkinMode()){
      const curMode=appearance?.getColorMode?.()||'自动'
      const preset=OFFICIAL_SKIN_PRESETS[pkgId]
      const useDark=curMode==='深色'?true:curMode==='浅色'?false:
        ((verifiedSkin?.defaultScheme??preset?.defaultScheme)==='dark')
      const pal=verifiedSkin?(useDark?verifiedSkin.dark:verifiedSkin.light)
        :(preset?(useDark?preset.dark:preset.light):null)
      const swatch=buildPaletteSwatchSvg(pal)
      if(swatch)badges.append(swatch)
    }
    titleWrap.append(
      badges,
      el('h2',latest.title,'market-detail-title'),
      el('p',latest.summary,'market-detail-lead'),
    )
    identity.append(buildPluginEmblem(pkgId,false,true),titleWrap)
    heroTop.append(identity)

    const actions=el('div',undefined,'market-detail-actions')
    if(!installedVer){
      const installBtn=button(latest.supported?'安装 v'+latest.version:'待开放接入',
        ()=>requestOfficialAction('install',latest.id),
        latest.supported?'核验官方签名并安装':'当前版本暂未开放此项',!latest.supported)
      installBtn.className=latest.supported?'btn-primary':'btn-sm'
      actions.append(installBtn)
    }else if(hasUpgrade){
      const upgBtn=button('升级至 v'+latest.version,()=>requestOfficialAction('install',latest.id),'升级到最新官方签名版本')
      upgBtn.className='btn-primary'
      actions.append(upgBtn)
    }

    if(installedVer){
      if(isSkinMode()&&enabled){
        const switchBtn=button(isUsingSkin?'恢复默认外观':'切换至此皮肤',
          ()=>void handleSwitchSkin(isUsingSkin?'default':(verifiedSkin?.ref??pkgId),latest.title),
          isUsingSkin?'切换回系统内置默认暖白外观':'立即切换并应用此主题皮肤')
        if(!isUsingSkin)switchBtn.className='btn-primary'
        actions.append(switchBtn)
      }else if(!isSkinMode()&&enabled&&!isMarketPkg){
        const openBtn=button('打开插件',()=>void handleOpenPlugin({scope:'official',packageId:pkgId,title:latest.title}),'打开此插件')
        openBtn.className='btn-primary'
        actions.append(openBtn)
      }
      const target=isMarketPkg?null:pkgId
      const toggleBtn=button((enabled?'停用':'启用')+itemNoun,()=>requestOfficialAction(enabled?'disable':'enable',target),
        isMarketPkg&&enabled?'停用市场插件并退回极简核心（可在设置→关于页重新启用）':((enabled?'停用':'启用')+itemNoun))
      actions.append(toggleBtn)
      if(rollbackVersion){
        const rbBtn=button('回退至 v'+rollbackVersion,()=>requestOfficialAction('rollback',target),'回退到上一已安装版本')
        actions.append(rbBtn)
      }
      if(skin||officialPlugin||isMarketPkg){
        const removeBtn=button('移除'+itemNoun,()=>requestOfficialAction('uninstall',target),
          isMarketPkg?'卸载独立插件市场并退回纯极简核心（后续可在设置→关于页重新安装）':('移除此'+itemNoun))
        removeBtn.className='btn-danger'
        actions.append(removeBtn)
      }
    }
    hero.append(heroTop,actions)
    root.append(hero)

    const grid=el('div',undefined,'market-detail-grid')
    const mainCol=el('div',undefined,'market-detail-main')

    const overviewCard=el('section',undefined,'market-section-card')
    overviewCard.append(
      el('h3','详细介绍','market-section-title'),
      buildOverviewProse(latest.overview,[
        '## 功能说明',
        latest.summary,
        '## 来源与权限边界',
        `- 本${itemNoun}由十七°OS 官方发布与维护。`,
        latest.requestedPermissions?.length
          ?'- 运行所需权限：`'+latest.requestedPermissions.join('`、`')+'`'
          :'- 零额外系统权限：不读写工作区文件，也不发起未授权网络访问。',
      ]),
    )
    mainCol.append(overviewCard)

    const historyCard=el('section',undefined,'market-section-card')
    const collapseBtn=el('button',undefined,'market-collapse-btn')
    collapseBtn.type='button'
    collapseBtn.title=historyOpen?'收起历史版本列表':'展开查看历史版本列表'
    collapseBtn.setAttribute('aria-expanded',String(historyOpen))
    const leftTitle=el('span',undefined,'market-collapse-title')
    leftTitle.append(el('span','历史版本'),el('span',versions.length+' 个版本','badge-pill badge-category'))
    const toggleHint=el('span',historyOpen?'收起版本列表 ▴':'展开查看历史版本 ▾','market-collapse-toggle-hint')
    collapseBtn.append(leftTitle,toggleHint)
    collapseBtn.addEventListener('click',()=>{
      historyOpen=!historyOpen
      render()
    })
    historyCard.append(collapseBtn)

    if(historyOpen){
      const list=el('div',undefined,'market-history-list')
      for(let idx=0;idx<versions.length;idx++){
        const v=versions[idx]
        const row=el('div',undefined,'version-row')
        const rowMeta=el('div',undefined,'version-row-meta')
        const rowTitle=el('div',undefined,'version-row-title')
        const isCurr=installedVer===v.version
        const isRollbackTarget=rollbackVersion===v.version&&!isCurr
        rowTitle.append(el('span','v'+v.version))
        if(idx===0)rowTitle.append(el('span','最新发行','badge-pill badge-category'))
        if(isCurr)rowTitle.append(el('span','当前已装','badge-pill badge-installed'))
        if(isRollbackTarget)rowTitle.append(el('span','可回退版本','badge-pill badge-open'))
        rowMeta.append(rowTitle)

        const canUpgradeTo=v.supported&&!isCurr&&(!installedVer||compareVersions(v.version,installedVer)>0)
        let rowActionBtn
        if(isCurr){
          rowActionBtn=button('当前版本',()=>{},'当前已安装此版本',true)
          rowActionBtn.className='btn-sm'
        }else if(isRollbackTarget){
          const target=isMarketPkg?null:pkgId
          rowActionBtn=button('回退至此版本',()=>requestOfficialAction('rollback',target),'回退到该历史版本快照')
          rowActionBtn.className='btn-sm'
        }else{
          rowActionBtn=button(canUpgradeTo?'安装此版本':'不可直接降级',()=>requestOfficialAction('install',v.id),
            canUpgradeTo?'核对官方签名并安装此版本':'为防止状态降级损坏，仅支持一键回退至上一已安装快照',!canUpgradeTo)
          rowActionBtn.className=canUpgradeTo?'btn-primary btn-sm':'btn-sm'
        }
        row.append(rowMeta,rowActionBtn)
        list.append(row)
      }
      historyCard.append(list)
    }
    mainCol.append(historyCard)

    const sideCol=el('aside',undefined,'market-detail-side')
    const metaCard=el('section',undefined,'market-section-card')
    metaCard.append(el('h3',`${itemNoun}信息`,'market-section-title'))
    const metaList=el('div',undefined,'market-meta-list')

    appendMetaRow(metaList,`${itemNoun}包 ID`,pkgId,true)
    appendMetaRow(metaList,'发布者','十七°OS 官方')
    if(latest.licenseType==='open-source'&&latest.repositoryUrl){
      appendCopyMetaRow(metaList,'开源仓库',latest.repositoryUrl)
    }else{
      appendMetaRow(metaList,'代码许可',`官方闭源${itemNoun}包`)
    }
    const permItem=el('div',undefined,'market-meta-item')
    permItem.append(el('div','所需系统权限','market-meta-label'),buildPermissionStrip(latest.requestedPermissions))
    metaList.append(permItem)
    metaCard.append(metaList)
    sideCol.append(metaCard)

    grid.append(mainCol,sideCol)
    root.append(grid)
    commitShow(latest.title===baseHeading?`${baseHeading} · ${itemNoun}详情`:`${baseHeading} · ${latest.title}`,root)
  }

  function renderCommunityDetail(item){
    attachDetailEscapeHandler()
    const skinMode=isSkinMode()
    const itemNoun=noun()
    const baseHeading=marketTitle()
    const verifiedSkin=skinMode?verifiedSkins.find(v=>v.packageId===item.packageId):null
    const isUsingSkin=skinMode&&item.installed&&item.enabled!==false&&isSkinCurrentlySelected(verifiedSkin?.ref,item.packageId)
    const root=el('div',undefined,'content market-content market-detail')

    const nav=el('div',undefined,'market-detail-nav')
    const backBtn=button(`← 返回${itemNoun}列表`,closeDetail,`返回${itemNoun}列表`)
    backBtn.className='market-back-btn'
    const navRight=el('div',undefined,'market-filter-group')
    navRight.append(el('span','第三方'+itemNoun,'badge-pill badge-community-channel'))
    nav.append(backBtn,navRight)
    root.append(nav)

    root.append(buildCommunityRiskBanner(skinMode))

    if(inlineError){
      const err=el('div',inlineError,'market-banner-error')
      err.setAttribute('role','alert')
      root.append(err)
    }

    const hero=el('section',undefined,'market-detail-hero')
    const heroTop=el('div',undefined,'market-detail-hero-top')
    const identity=el('div',undefined,'market-detail-identity')
    const titleWrap=el('div',undefined,'market-detail-title-wrap')
    const badges=el('div',undefined,'market-detail-badges')
    badges.append(
      buildLicenseBadge(item.licenseType,item.license),
      el('span',item.previewOnly?'需适配索引':item.installed?(item.enabled===false?'已停用':'已启用'):'第三方目录',
        'badge-pill '+(item.installed?'badge-installed':'badge-category')),
      el('code','v'+item.version,'market-ver'),
    )
    if(isUsingSkin)badges.append(el('span','当前使用中','badge-pill badge-active-use'))
    titleWrap.append(
      badges,
      el('h2',item.title||item.packageId,'market-detail-title'),
      el('p',item.summary||`由第三方创作者独立发布与维护的${itemNoun}。`,'market-detail-lead'),
    )
    identity.append(buildPluginEmblem(item.packageId,true,true),titleWrap)
    heroTop.append(identity)

    const actions=el('div',undefined,'market-detail-actions')
    const hasNewListing=item.listing&&(!item.installed||compareVersions(item.listing.version,item.version)>0)
    if(item.installed&&item.enabled!==false&&!skinMode){
      const openBtn=button('打开插件',()=>void handleOpenPlugin({
        scope:'community',
        packageId:item.packageId,
        publisher:item.publisher,
        signingKey:item.signingKey,
        title:item.title||item.packageId,
      }),'打开该插件的工作台面板或配置页')
      openBtn.className='btn-primary'
      actions.append(openBtn)
    }
    if(item.installed&&skinMode&&item.enabled!==false){
      const switchBtn=button(isUsingSkin?'恢复默认外观':'切换至此皮肤',
        ()=>void handleSwitchSkin(isUsingSkin?'default':(verifiedSkin?.ref??item.packageId),item.title||item.packageId),
        isUsingSkin?'切换回系统内置默认暖白外观':'立即切换并应用此主题皮肤')
      if(!isUsingSkin)switchBtn.className='btn-primary'
      actions.append(switchBtn)
    }
    if(!item.previewOnly){
      const checkBtn=button(item.installed?(hasNewListing?'升级至 v'+item.listing.version:'检查更新'):'核验并安装',async()=>{
        await triggerCommunityInspect(checkBtn,item,hasNewListing)
      },'核验签名包与版本更新')
      if(!item.installed||hasNewListing)checkBtn.className='btn-primary'
      actions.append(checkBtn)
    }
    if(item.installed){
      const toggleBtn=button((item.enabled?'停用':'启用')+itemNoun,
        ()=>requestCommunityAction(item.enabled?'disable':'enable',item.packageId),
        (item.enabled?'停用':'启用')+itemNoun)
      actions.append(toggleBtn)
      if(item.previousVersion){
        const rollbackBtn=button('回退至 v'+item.previousVersion,()=>requestCommunityAction('rollback',item.packageId),'回退到上一版本')
        actions.append(rollbackBtn)
      }
      const removeBtn=button('移除'+itemNoun,()=>requestCommunityAction('uninstall',item.packageId),'卸载并移除此'+itemNoun)
      removeBtn.className='btn-danger'
      actions.append(removeBtn)
    }
    if(item.sourceUrl){
      const copySrcBtn=button('复制源地址',()=>copyWithFeedback(copySrcBtn,item.sourceUrl),'复制该条目的源地址')
      actions.append(copySrcBtn)
    }
    hero.append(heroTop,actions)
    root.append(hero)

    const grid=el('div',undefined,'market-detail-grid')
    const mainCol=el('div',undefined,'market-detail-main')

    const overviewCard=el('section',undefined,'market-section-card')
    const overviewText=item.overview||item.listing?.overview||''
    overviewCard.append(
      el('h3','详细介绍','market-section-title'),
      buildOverviewProse(overviewText,[
        '## 功能说明',
        item.summary||`该${itemNoun}由第三方创作者独立托管并签名发布。`,
        '## 安装与更新机制',
        skinMode
          ?'- 第三方皮肤包严格限定为纯色彩配置（零系统权限、无可执行脚本），并自动校验文字对比度。'
          :item.previewOnly
            ?'- 当前条目来自外部生态索引，仅作浏览展示，需安装对应的十七°OS 适配插件后使用。'
            :'- 首次安装时自动校验创作者数字签名并在本机锁定同一作者身份，后续升级自动防止篡改。',
      ]),
    )
    mainCol.append(overviewCard)

    const versionEntries=[]
    if(item.listing&&(!item.installed||item.listing.version!==item.version)){
      versionEntries.push({
        version:item.listing.version,
        tag:'目录收录最新版',
        kind:'listing',
      })
    }
    if(item.installed){
      versionEntries.push({
        version:item.version,
        tag:item.enabled===false?'当前已装（已停用）':'当前已装',
        kind:'current',
      })
    }else if(!versionEntries.length){
      versionEntries.push({
        version:item.version,
        tag:'当前发布版本',
        kind:'remote',
      })
    }
    if(item.previousVersion){
      versionEntries.push({
        version:item.previousVersion,
        tag:'可回退版本',
        kind:'rollback',
      })
    }

    const historyCard=el('section',undefined,'market-section-card')
    const collapseBtn=el('button',undefined,'market-collapse-btn')
    collapseBtn.type='button'
    collapseBtn.title=historyOpen?'收起历史版本列表':'展开查看历史版本列表'
    collapseBtn.setAttribute('aria-expanded',String(historyOpen))
    const leftTitle=el('span',undefined,'market-collapse-title')
    leftTitle.append(el('span','历史版本'),el('span',versionEntries.length+' 个版本记录','badge-pill badge-category'))
    const toggleHint=el('span',historyOpen?'收起版本列表 ▴':'展开查看历史版本 ▾','market-collapse-toggle-hint')
    collapseBtn.append(leftTitle,toggleHint)
    collapseBtn.addEventListener('click',()=>{
      historyOpen=!historyOpen
      render()
    })
    historyCard.append(collapseBtn)

    if(historyOpen){
      const list=el('div',undefined,'market-history-list')
      for(const v of versionEntries){
        const row=el('div',undefined,'version-row')
        const rowMeta=el('div',undefined,'version-row-meta')
        const rowTitle=el('div',undefined,'version-row-title')
        rowTitle.append(
          el('span','v'+v.version),
          el('span',v.tag,'badge-pill '+(v.kind==='current'?'badge-installed':v.kind==='rollback'?'badge-open':'badge-category')),
        )
        rowMeta.append(rowTitle)

        let actionBtn
        if(v.kind==='current'){
          actionBtn=button('当前版本',()=>{},'当前已安装此版本',true)
          actionBtn.className='btn-sm'
        }else if(v.kind==='rollback'){
          actionBtn=button('回退至此版本',()=>requestCommunityAction('rollback',item.packageId),'回退到上一版本')
          actionBtn.className='btn-sm'
        }else if(!item.previewOnly){
          actionBtn=button('核验并安装',()=>triggerCommunityInspect(actionBtn,item,v.kind==='listing'),'核验签名并安装')
          actionBtn.className='btn-primary btn-sm'
        }else{
          actionBtn=button('仅索引',()=>{},'该条目仅提供生态索引预览',true)
          actionBtn.className='btn-sm'
        }
        row.append(rowMeta,actionBtn)
        list.append(row)
      }
      historyCard.append(list)
    }
    mainCol.append(historyCard)

    const sideCol=el('aside',undefined,'market-detail-side')
    const metaCard=el('section',undefined,'market-section-card')
    metaCard.append(el('h3',`${itemNoun}信息`,'market-section-title'))
    const metaList=el('div',undefined,'market-meta-list')

    appendMetaRow(metaList,`${itemNoun}包 ID`,item.packageId,true)
    appendMetaRow(metaList,'发布者',item.publisherName||item.publisher)
    if((item.licenseType==='open-source'||item.previewOnly)&&item.repositoryUrl){
      appendCopyMetaRow(metaList,'开源仓库',item.repositoryUrl)
    }else{
      appendMetaRow(metaList,'代码许可',item.previewOnly?'外部生态索引':`闭源${itemNoun}包（未公开源码仓库）`)
    }
    if(item.sourceUrl){
      appendCopyMetaRow(metaList,'更新源地址',item.sourceUrl)
    }
    const permItem=el('div',undefined,'market-meta-item')
    permItem.append(
      el('div','所需系统权限','market-meta-label'),
      skinMode||item.installed||Array.isArray(item.requestedPermissions)
        ?buildPermissionStrip(skinMode?[]:item.requestedPermissions)
        :el('div','点击安装下载清单后将在确认弹窗中展示所需权限。','market-meta-value'),
    )
    metaList.append(permItem)
    metaCard.append(metaList)
    sideCol.append(metaCard)

    grid.append(mainCol,sideCol)
    root.append(grid)
    commitShow(`${baseHeading} · ${item.title||item.packageId}`,root)
  }

  function appendMetaRow(container,label,value,mono=false){
    const row=el('div',undefined,'market-meta-item')
    row.append(el('div',label,'market-meta-label'))
    if(mono){
      row.append(el('code',value,'market-meta-code'))
    }else{
      row.append(el('div',value,'market-meta-value'))
    }
    container.append(row)
  }

  function appendCopyMetaRow(container,label,value){
    const row=el('div',undefined,'market-meta-item')
    const head=el('div',undefined,'market-meta-value')
    head.append(el('span',label,'market-meta-label'))
    const copyBtn=button('复制',()=>copyWithFeedback(copyBtn,value),'复制'+label)
    copyBtn.className='btn-sm'
    head.append(copyBtn)
    row.append(head,el('code',value,'market-meta-code'))
    container.append(row)
  }

  async function requestOfficialAction(action,releaseId){
    if(busy)return
    busy=true
    inlineError=''
    try{
      const plan=await bridge.prepare(action,releaseId)
      if(!isActiveView())return
      openConfirmModal(plan)
    }catch(e){
      if(!isActiveView())return
      inlineError=cleanErrorMessage(e)
      render()
    }finally{busy=false}
  }

  function showCommunityInspection(result){
    if(result.kind!=='deepseek-index'){
      openConfirmModal(result)
      return
    }
    externalIndex=result.entries
    sessionExternalIndex=result.entries
    urlDrawerOpen=false
    selectedDetail=null
    render()
  }

  async function requestCommunityAction(action,packageId){
    if(busy)return
    busy=true
    inlineError=''
    try{
      const plan=await bridge.prepareCommunity(action,packageId)
      if(!isActiveView())return
      openConfirmModal(plan)
    }catch(e){
      if(!isActiveView())return
      inlineError=cleanErrorMessage(e)
      render()
    }finally{busy=false}
  }

  function openConfirmModal(plan){
    area.querySelector('.market-modal-backdrop')?.remove()
    const isCommunity=plan.scope==='community'
    const isSkinPlan=plan.artifactKind==='skin'||isOfficialSkinId(plan.packageId)||isSkinMode()
    const itemNoun=isSkinPlan?'皮肤':'插件'
    const requiresRiskConsent=isCommunity&&(plan.action==='install'||plan.action==='upgrade')
    const actionLabel={
      install:'安装'+itemNoun,
      upgrade:'升级'+itemNoun,
      rollback:'回退版本',
      enable:'启用'+itemNoun,
      disable:'停用'+itemNoun,
      uninstall:'移除'+itemNoun,
    }[plan.action]||'确认操作'

    const backdrop=el('div',undefined,'market-modal-backdrop')
    backdrop.setAttribute('role','dialog')
    backdrop.setAttribute('aria-modal','true')

    const modal=el('div',undefined,'market-modal')
    const head=el('div',undefined,'market-modal-head')
    head.append(el('span',(isCommunity?`第三方${itemNoun} · `:`官方${itemNoun} · `)+actionLabel))

    const closeModal=()=>{
      void bridge.cancel().catch(()=>{})
      backdrop.remove()
    }
    const closeX=button('关闭',closeModal,'关闭确认弹窗')
    closeX.className='btn-sm'
    head.append(closeX)

    const body=el('div',undefined,'market-modal-body')
    if(requiresRiskConsent){
      const warn=el('div',undefined,'market-banner-risk market-modal-warn')
      warn.textContent=isSkinPlan
        ?'您正在安装第三方创作者发布的界面皮肤。该皮肤仅包含色彩配置且无任何系统权限，请确认您信任此来源地址：'
        :'您正在安装或升级未经官方人工审核的第三方插件。请确认您信任该创作者与托管来源，并核实下方权限声明：'
      body.append(warn)
    }

    const metaBox=el('div',undefined,'market-modal-meta')
    const pkgTitle=plan.plugin?.title?`${plan.plugin.title} (${plan.packageId})`:plan.packageId
    metaBox.append(el('div',`${itemNoun}：`+pkgTitle))
    const verTransition=[plan.before?'v'+plan.before:null,plan.after?'v'+plan.after:'移除'].filter(Boolean).join(' → ')
    metaBox.append(el('div','版本变更：'+verTransition))
    if(plan.plugin?.sourceUrl){
      const srcLine=el('div','来源地址：')
      srcLine.append(el('code',plan.plugin.sourceUrl))
      metaBox.append(srcLine)
    }
    body.append(metaBox)

    if(plan.plugin?.requestedPermissions){
      const permWrap=el('div',undefined,'perm-strip')
      permWrap.append(el('span','申请权限：'),buildPermissionStrip(plan.plugin.requestedPermissions))
      body.append(permWrap)
    }

    const isDownloadAction=plan.action==='install'||plan.action==='upgrade'
    const modalProgress=isDownloadAction?createDownloadProgressWidget(plan.packageId):null
    if(modalProgress)body.append(modalProgress.box)

    const confirmBtn=button('确认'+actionLabel,async()=>{
      confirmBtn.disabled=true
      applyingPlan=true
      emitStateChange()
      if(modalProgress&&!activeDownloads.has(plan.packageId)){
        modalProgress.update({
          packageId:plan.packageId,
          version:plan.after||null,
          phase:'starting',
          downloadedBytes:0,
          totalBytes:0,
          percent:0,
        })
      }
      try{
        const nextStatus=await bridge.apply(plan.id)
        await refreshVerifiedSkins()
        modalProgress?.dispose()
        backdrop.remove()
        platform.record(`${marketTitle()}：${plan.packageId} ${actionLabel}完成`+(plan.after?' · v'+plan.after:''))
        if(!isActiveView())return
        if(isCommunity&&(plan.action==='install'||plan.action==='upgrade')){
          pendingUrl=''
          urlDrawerOpen=false
        }
        saveSessionCache({
          ...catalogData,
          community:nextStatus.community??[],
          communitySkins:nextStatus.communitySkins??[],
          status:nextStatus,
        },false)
        render()
      }catch(e){
        modalProgress?.update(null)
        body.append(message('操作未完成：'+cleanErrorMessage(e),true))
      }finally{
        applyingPlan=false
        emitStateChange()
      }
    },'确认执行'+actionLabel)
    confirmBtn.className=plan.action==='uninstall'?'btn-danger':'btn-primary'

    if(requiresRiskConsent){
      confirmBtn.disabled=true
      const consentLabel=el('label',undefined,'market-consent-box')
      const checkbox=el('input')
      checkbox.type='checkbox'
      checkbox.addEventListener('change',()=>{confirmBtn.disabled=!checkbox.checked})
      consentLabel.append(checkbox,el('span',isSkinPlan
        ?'我已知晓该皮肤由第三方创作者独立提供，确认应用此外观包。'
        :'我已知晓该插件由第三方提供（闭源插件无法审查源码），核实了其权限声明，自愿承担运行风险。'))
      body.append(consentLabel)
    }

    const foot=el('div',undefined,'market-modal-foot')
    const cancelBtn=button('取消',closeModal,'取消操作')
    foot.append(cancelBtn,confirmBtn)

    modal.append(head,body,foot)
    backdrop.append(modal)
    backdrop.addEventListener('click',ev=>{if(ev.target===backdrop)closeModal()})
    area.append(backdrop)
    ;(requiresRiskConsent?modal.querySelector('input[type=checkbox]'):confirmBtn)?.focus()
  }

  function cleanErrorMessage(err){
    const raw=String(err?.message??err??'未知错误')
      .replace(/^Error invoking remote method '[^']+':\s*/i,'')
    const idx=raw.lastIndexOf('Error: ')
    const text=(idx>=0?raw.slice(idx+7):raw).trim()
    const mappings=[
      [/disconnected before secure TLS|ECONNRESET|socket hang up|ETIMEDOUT|UND_ERR|fetch failed|network socket/i,marketText('error.networkDisconnected')],
      [/confirmation expired/i,'本次确认已过期，请重新点击操作后再确认。'],
      [/package identity/i,'下载到的包内容与签名摘要不一致，已拦截安装。'],
      [/digest changed/i,'包文件校验不一致，可能已被修改，请稍后重试。'],
      [/replay/i,'目录版本低于本地已记录版本，已拦截过期目录。'],
      [/marketplace capabilities/i,'该版本申请了当前不允许的额外权限，无法安装。'],
      [/installed publisher/i,'该版本的签名身份与本机已安装版本不一致，已拒绝覆盖。'],
      [/unsupported skin package/i,'皮肤包声明了额外权限或格式不受支持。'],
      [/contrast/i,'皮肤配色对比度未达到可读性要求（正文与底色对比度需 ≥ 4.5:1）。'],
      [/community plugin not found/i,'未找到该第三方安装记录。'],
      [/grant changed|grant unavailable/i,'授权状态已变更，请刷新后重试。'],
      [/reserved/i,'第三方包不能冒用官方保留的包名、发布者或“官方”标题。'],
      [/duplicate/i,'清单中存在重复的声明项。'],
    ]
    for(const [pattern,human] of mappings){
      if(pattern.test(text))return human
    }
    return text
  }

  return {
    open:openMarket,
    navigateRoute(route={}){
      if(route.kind==='plugin'||route.kind==='skin'){
        marketKind=route.kind
        sessionMarketKind=route.kind
      }
      if(route.tab==='official'||route.tab==='community'||route.tab==='mine'){
        setSubTab(route.tab)
      }
      selectedDetail=null
      historyOpen=false
      urlDrawerOpen=Boolean(route.drawer)
      if(catalogData&&isActiveView()){
        render()
        if(route.drawer)area.querySelector('.market-url-input')?.focus()
      }
    },
    openCommunityDrawer(){
      marketKind='plugin'
      sessionMarketKind='plugin'
      setSubTab('community')
      selectedDetail=null
      urlDrawerOpen=true
      if(catalogData&&isActiveView()){
        render()
        area.querySelector('.market-url-input')?.focus()
      }
    },
    dispose(){
      if(scrollSyncTimer){clearTimeout(scrollSyncTimer);scrollSyncTimer=0}
      area?.removeEventListener?.('scroll',onAreaScroll)
      try{unsubDownloadProgress?.()}catch{}
      progressBindings.clear()
      activeDownloads.clear()
      cleanup()
      selectedDetail=null
      historyOpen=false
    },
  }
}
