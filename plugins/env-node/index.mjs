import {HOST_CONTRIBUTION,admitHostContribution} from '../sdk/host-contribution.mjs'
import {PAGE_CONTRACT_VERSION} from '../sdk/plugin-page-contracts.mjs'

export const ENV_NODE_PACKAGE='shiqi.env.node'
export const ENV_NODE_EXPORTED_METHODS=Object.freeze(['node.describe', 'node.ensure', 'node.runNpm', 'node.verify'])
export const DEFAULT_PORTABLE_NODE_VERSION='v22.24.0'

// Trusted distribution digests from the official Node.js release.
export const LOCKED_PORTABLE_NODE_SHA256=Object.freeze({
  'node-v22.24.0-darwin-arm64.tar.gz':'3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
  'node-v22.24.0-darwin-x64.tar.gz':'c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741',
  'node-v22.24.0-linux-arm64.tar.gz':'c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85',
  'node-v22.24.0-linux-x64.tar.gz':'041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463',
  'node-v22.24.0-win-arm64.zip':'05f458a6f16a9f035b1ee8e007416892b081fc3e3ce89f8f60feba99a8efae61',
  'node-v22.24.0-win-x64.zip':'4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366',
})

export const LOCKED_BUILTIN_NPM_SPEC=Object.freeze({
  version:'10.9.9',
  fileName:'npm-10.9.9.tgz',
  sha512Base64:'1g+6jLQvaIuB4zwvHL7yrXuXcWZwDsCtBX8bbWDqbvJSSr9nPiDDWTHNgwXR27iIcTTW7v3A57hDW9RYv2W4Yg==',
})

export const NPM_REGISTRY_PRESETS=Object.freeze([
  Object.freeze({id:'npmmirror',url:'https://registry.npmmirror.com'}),
  Object.freeze({id:'huawei',url:'https://repo.huaweicloud.com/repository/npm/'}),
  Object.freeze({id:'tencent',url:'https://mirrors.cloud.tencent.com/npm/'}),
  Object.freeze({id:'official',url:'https://registry.npmjs.org'}),
])

export const NODE_DOWNLOAD_MIRRORS=Object.freeze([
  Object.freeze({id:'npmmirror',baseUrl:'https://npmmirror.com/mirrors/node'}),
  Object.freeze({id:'huawei',baseUrl:'https://mirrors.huaweicloud.com/nodejs'}),
  Object.freeze({id:'tencent',baseUrl:'https://mirrors.cloud.tencent.com/nodejs-release'}),
  Object.freeze({id:'tuna',baseUrl:'https://mirrors.tuna.tsinghua.edu.cn/nodejs-release'}),
  Object.freeze({id:'official',baseUrl:'https://nodejs.org/dist'}),
])

export const ENV_NODE_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'pkg.settingsTitle':'Node.js 环境',
  'pkg.settingsBody':'跨平台（Windows / macOS / Linux）自动检测本机 Node.js / npm / npx，缺失时免管理员自动下载校验并安装受管便携版，供 Codex、Claude Code、Gemini CLI 与 MCP 服务共用。',
  'pkg.runnerTitle':'Node.js 受管工具链服务',
  'page.settingsTitle':'Node.js 环境',

  'ui.aria':'Node.js 基础运行环境设置',
  'ui.eyebrow':'通用基础运行环境插件 · shiqi.env.node（Windows / macOS / Linux）',
  'ui.title':'Node.js 运行环境',
  'ui.subtitle':'供 Codex、Claude Code、Gemini CLI、Qwen Code 与各类 npx MCP 服务共用：自动检测并零下载复用本机 Node.js；若机器未安装，自动在后台免管理员下载校验并安装至数据目录（不写 C 盘、不改系统环境变量）。',
  'ui.rescan':'重新检测',
  'ui.rescanTip':'重新扫描当前操作系统路径、版本管理器（nvm / fnm / Volta / Homebrew 等）与受管便携目录中的 Node.js',
  'ui.verifyBtn':'运行自检',
  'ui.verifyBtnTip':'实际执行 node -v 与 npm -v 校验工具链可用性',

  'status.ready':'环境已就绪',
  'status.provisioning':'未检测到合格环境 · 正在安装程序内置环境…',
  'status.missing':'未检测到可用 Node.js',
  'status.outdated':'版本偏低（建议 >= v18）',
  'status.source.system':'复用健康本机环境（隔离垫片）',
  'status.source.portable':'程序内置隔离环境',
  'status.source.builtin':'宿主内置内核（零下载兜底）',
  'status.source.custom':'自定义目录（隔离垫片）',
  'status.source.none':'待安装程序内置环境',
  'status.platformTag':'系统架构：{target}',
  'status.nodeVer':'Node 版本',
  'status.npmVer':'npm 版本',
  'status.activePath':'当前生效路径',
  'status.shimsPath':'程序内置隔离垫片目录 (shims · 独立 .npmrc 与全局包目录)',
  'status.globalBin':'受管全局包目录',
  'status.copyPath':'复制路径',
  'status.copyPathTip':'复制当前生效的 node 可执行文件完整路径',
  'status.copyShimsTip':'复制程序内置隔离垫片目录路径（自动绑定隔离 .npmrc 与全局包目录，彻底避免系统盘权限报错）',
  'status.noneValue':'未就绪',

  'auto.bannerDownloading':'未检测到合格本机 Node.js 环境，正在自动下载并部署程序内置便携版 {version}（源：{mirror} {progress}）…',
  'auto.bannerSeed':'检测到离线内置种子包，SHA-256 校验通过，正在零网络秒级解压至程序内置环境 {version}…',
  'auto.bannerBuiltinNpm':'正在为十七°OS 宿主内置 Node 内核装载轻量纯 JS npm 工具链…',
  'auto.bannerVerifying':'正在校验 {version} SHASUMS256 签名摘要…',
  'auto.bannerExtracting':'SHA-256 校验通过，正在解压并激活程序内置 {version} 环境…',
  'auto.failedPrefix':'自动安装暂未完成：{reason}',
  'auto.toggleOn':'缺失自动走内置安装：已开启',
  'auto.toggleOff':'缺失自动走内置安装：已关闭',
  'auto.toggleTip':'开启后一旦未检测到本机合格 Node.js + npm（或版本低于 v18），自动走程序内置隔离环境安装（支持离线内置种子、国内五源便携包及宿主内置内核兜底）',

  'source.heading':'环境来源与程序内置隔离策略',
  'source.desc':'默认先以真实执行探针检验本机 Node.js (>= v18) 与 npm；无论复用本机还是使用内置环境，所有 Agent CLI 的全局安装、缓存、.npmrc 与垫片一律强制隔离在十七°OS 数据目录内；本机缺失或残缺时自动走程序内置环境安装，并支持直接借力宿主自带内核兜底。',
  'source.auto':'自动检测（缺失走内置）',
  'source.autoTip':'本机 Node >= v18 且 npm 探针正常时复用并加装隔离垫片；缺失或残缺时自动走程序内置环境安装（含宿主内核兜底）',
  'source.portable':'强制程序内置环境',
  'source.portableTip':'忽略宿主机 Node.js，强制使用十七°OS 数据目录内独立隔离的程序内置 Node.js + npm（未部署时自动安装）',
  'source.system':'仅用本机系统',
  'source.systemTip':'仅使用当前操作系统已安装的 Node.js 环境，不自动下载便携包',
  'source.custom':'自定义路径',
  'source.customTip':'手动指定本机任意解压目录中的 Node.js 工具链路径',
  'source.customPlaceholder':'输入包含 node 可执行文件的目录路径（如 D:\\Tools\\node-v22 或 /opt/node/bin）',
  'source.customInputTip':'输入自定义 Node.js 目录绝对路径',
  'source.customSave':'应用路径',
  'source.customSaveTip':'保存并检验该自定义 Node.js 目录',

  'portable.heading':'跨平台受管便携版 Node.js LTS（免管理员 / 免 sudo）',
  'portable.desc':'自动适配当前系统架构（win32 / darwin / linux · x64 & arm64），下载官方归档，匹配内置的官方摘要后解压至插件数据目录。',
  'portable.installedTag':'已部署 {version}',
  'portable.notInstalledTag':'按需自动部署',
  'portable.mirrorLabel':'首选下载源（失败自动多源回退）：',
  'portable.mirror.npmmirror':'淘宝镜像 (npmmirror)',
  'portable.mirror.npmmirrorTip':'优先通过国内 npmmirror 高速下载官方便携包（失败自动沿华为云/腾讯云/清华源/官方源顺序回退）并核验 SHA-256',
  'portable.mirror.huawei':'华为云镜像',
  'portable.mirror.huaweiTip':'优先通过华为云开源镜像站下载官方便携包（失败自动多源回退）并核验 SHA-256',
  'portable.mirror.tencent':'腾讯云镜像',
  'portable.mirror.tencentTip':'优先通过腾讯云开源镜像站下载官方便携包（失败自动多源回退）并核验 SHA-256',
  'portable.mirror.tuna':'清华 TUNA 镜像',
  'portable.mirror.tunaTip':'优先通过清华大学 TUNA 镜像站下载官方便携包（失败自动多源回退）并核验 SHA-256',
  'portable.mirror.official':'Node.js 官方源',
  'portable.mirror.officialTip':'优先从 nodejs.org 官方源下载便携包（失败自动切换国内镜像重试）并核验 SHA-256',
  'portable.installBtn':'立即自动安装 ({version})',
  'portable.installBtnTip':'立即下载并校验当前系统对应的官方 {version} 便携版至十七°OS 数据目录',
  'portable.reinstallBtn':'重新部署 ({version})',
  'portable.reinstallBtnTip':'重新下载校验并原子覆盖更新受管便携版 Node.js',
  'portable.cancelBtn':'取消部署',
  'portable.cancelTip':'取消后台下载或部署，保留上次可用环境',
  'portable.canceled':'已取消部署',
  'portable.installing':'正在自动下载并部署便携版…',
  'portable.installingDisabledTip':'正在后台下载并核验便携版归档，请稍候',
  'portable.removeBtn':'移除便携版',
  'portable.removeBtnTip':'删除数据目录中的受管便携版 Node.js 以释放磁盘空间',
  'portable.removeDisabledTip':'当前尚未安装受管便携版',

  'registry.heading':'npm 包镜像源（供 Codex / Claude Code / Gemini CLI / MCP 安装加速）',
  'registry.desc':'通过此插件调用 npm / npx 安装各类 Agent CLI 或启动 MCP 服务时自动注入该镜像源，不篡改本机全局 .npmrc。',
  'registry.npmmirror':'国内镜像 (npmmirror)',
  'registry.npmmirrorTip':'使用 https://registry.npmmirror.com 国内高速镜像源',
  'registry.huawei':'华为云 npm 镜像',
  'registry.huaweiTip':'使用 https://repo.huaweicloud.com/repository/npm/ 镜像源',
  'registry.tencent':'腾讯云镜像',
  'registry.tencentTip':'使用 https://mirrors.cloud.tencent.com/npm/ 镜像源',
  'registry.official':'npm 官方源',
  'registry.officialTip':'使用 https://registry.npmjs.org 官方源',
  'registry.custom':'自定义源',
  'registry.customTip':'填写企业私服或自定义 npm Registry 地址',
  'registry.customPlaceholder':'https://registry.example.com/',
  'registry.customInputTip':'输入以 https:// 或 http:// 开头的 npm Registry 地址',
  'registry.saveCustom':'保存镜像地址',
  'registry.saveCustomTip':'保存并启用自定义 npm 镜像源地址',

  'candidates.heading':'本机检测到的 Node.js 候选列表',
  'candidates.empty':'暂未在本机路径检测到已安装的 Node.js，系统将自动部署受管便携版。',
  'candidates.useThis':'选用此路径',
  'candidates.useThisTip':'将该目录设为当前自定义 Node.js 路径：{path}',

  'toast.rescanned':'已完成 Node.js 环境扫描',
  'toast.copied':'路径已复制到剪贴板',
  'toast.saved':'Node.js 环境配置已更新',
  'toast.portableInstalled':'受管便携版 Node.js {version} 已自动部署就绪',
  'toast.portableRemoved':'已移除受管便携版 Node.js',
  'toast.verifyOk':'自检通过：Node {node} · npm {npm}',
  'toast.verifyFail':'自检未通过：{reason}',
  'err.loadFailed':'读取 Node.js 环境状态失败：{reason}',
  'err.invalidRegistry':'镜像源地址必须为合法的 HTTP/HTTPS URL。',
  'err.sha256Mismatch':'便携包 SHA-256 校验失败，已安全中止并清理临时文件。',
  'err.unsupportedPlatform':'当前平台架构暂不支持自动便携包：{target}',
  'err.toolchainMissing':'当前未检测到可用的 Node.js / npm 工具链。',
})

let activeLocale={...ENV_NODE_LOCALE_ZH_CN}
const localeListeners=new Set()

export function envNodeText(key,vars){
  const template=Object.hasOwn(activeLocale,key)?activeLocale[key]:(ENV_NODE_LOCALE_ZH_CN[key]??key)
  if(!vars)return template
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g,(m,k)=>Object.hasOwn(vars,k)?String(vars[k]):m)
}

export function setEnvNodeLocale(overrides={}){
  activeLocale={...ENV_NODE_LOCALE_ZH_CN,...(overrides||{})}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function resetEnvNodeLocale(){
  activeLocale={...ENV_NODE_LOCALE_ZH_CN}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function subscribeEnvNodeLocale(listener){
  if(typeof listener!=='function')return ()=>{}
  localeListeners.add(listener)
  return ()=>localeListeners.delete(listener)
}

export function envNodeHostContributions(packageId=ENV_NODE_PACKAGE){
  const raw=[
    {
      contract:HOST_CONTRIBUTION,
      id:'env.node.settings',
      family:'view',
      point:'settings',
      scope:'user',
      required:true,
      permissions:['network.https','process.spawn'],
    },
    {
      contract:HOST_CONTRIBUTION,
      id:'env.node.runner',
      family:'service',
      point:'runner',
      scope:'user',
      required:true,
      permissions:['process.spawn'],
    },
  ]
  const contributions=raw.map(item=>{
    const res=admitHostContribution(item,()=>true)
    if(res.status!=='supported')throw Error(`invalid env-node contribution: ${item.id}`)
    return res.declaration
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions,
  }
}

export function envNodePageContributions(packageId=ENV_NODE_PACKAGE){
  return Object.freeze([
    Object.freeze({
      contractVersion:PAGE_CONTRACT_VERSION,
      id:'env.node.settings',
      kind:'settings-section',
      slot:'settings',
      scope:'user',
      title:envNodeText('page.settingsTitle'),
      order:210,
      packageId,
      requiresCapabilities:Object.freeze(['process.spawn']),
      settingsKeys:Object.freeze([]),
    }),
  ])
}

export function registerEnvNodePlugin(registry,packageId=ENV_NODE_PACKAGE){
  registry.register(packageId,envNodePageContributions(packageId))
  return ()=>registry.unregister(packageId)
}
