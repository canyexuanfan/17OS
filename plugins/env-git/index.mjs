import {HOST_CONTRIBUTION,admitHostContribution} from '../sdk/host-contribution.mjs'
import {PAGE_CONTRACT_VERSION} from '../sdk/plugin-page-contracts.mjs'

export const ENV_GIT_PACKAGE='shiqi.env.git'
export const ENV_GIT_EXPORTED_METHODS=Object.freeze(['gitenv.describe', 'gitenv.ensure', 'gitenv.exec', 'gitenv.verify'])

// Cross-platform relocatable Portable Git releases across all 6 desktop targets:
// - Windows (x64 & arm64): Official Git for Windows PortableGit (includes cmd/git.exe + MSYS2 bin/bash.exe)
// - macOS & Linux (x64 & arm64): Official GitHub Desktop `desktop/dugite-native` relocatable tarballs
export const PORTABLE_GIT_RELEASES=Object.freeze({
  'win32-x64':Object.freeze({
    distro:'git-for-windows',
    version:'2.56.1.windows.2',
    tag:'v2.56.1.windows.2',
    fileName:'PortableGit-2.56.1.2-64-bit.7z.exe',
    sha256:'61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391',
    kind:'7z-sfx',
  }),
  'win32-arm64':Object.freeze({
    distro:'git-for-windows',
    version:'2.56.1.windows.2',
    tag:'v2.56.1.windows.2',
    fileName:'PortableGit-2.56.1.2-arm64.7z.exe',
    sha256:'6f417e0941afd7fb2db81ffea2984bb77b8df23e595cb183bc38fb3b6d43e30e',
    kind:'7z-sfx',
  }),
  'darwin-arm64':Object.freeze({
    distro:'dugite-native',
    version:'2.56.1',
    tag:'v2.56.1',
    fileName:'dugite-native-v2.56.1-238326e-macOS-arm64.tar.gz',
    sha256:'a882ec6882416b57d212a22bac845ae27944f96cf73453a864f6a12c17863a79',
    kind:'tar.gz',
  }),
  'darwin-x64':Object.freeze({
    distro:'dugite-native',
    version:'2.56.1',
    tag:'v2.56.1',
    fileName:'dugite-native-v2.56.1-238326e-macOS-x64.tar.gz',
    sha256:'3fdb0c2f102fe0273d64b5d5fb77315c19f2b4648a154593723cb9ed98f2bc7d',
    kind:'tar.gz',
  }),
  'linux-x64':Object.freeze({
    distro:'dugite-native',
    version:'2.56.1',
    tag:'v2.56.1',
    fileName:'dugite-native-v2.56.1-238326e-ubuntu-x64.tar.gz',
    sha256:'e5bc3e8e80b57a5bcd8da18d59b23f5b39533d19019ac1d50b0bd34f051d111d',
    kind:'tar.gz',
  }),
  'linux-arm64':Object.freeze({
    distro:'dugite-native',
    version:'2.56.1',
    tag:'v2.56.1',
    fileName:'dugite-native-v2.56.1-238326e-ubuntu-arm64.tar.gz',
    sha256:'8626f036e1235f5b209d8331c368d85a9790988fb21a443e5f61662a178abcb6',
    kind:'tar.gz',
  }),
})

export const GIT_DOWNLOAD_MIRRORS=Object.freeze([
  Object.freeze({
    id:'npmmirror',
    supports:spec=>spec?.distro==='git-for-windows',
    buildUrl:spec=>`https://registry.npmmirror.com/-/binary/git-for-windows/${spec.tag}/${spec.fileName}`,
  }),
  Object.freeze({
    id:'huawei',
    supports:spec=>spec?.distro==='git-for-windows',
    buildUrl:spec=>`https://mirrors.huaweicloud.com/git-for-windows/${spec.tag}/${spec.fileName}`,
  }),
  Object.freeze({
    id:'nju',
    supports:()=>true,
    buildUrl:spec=>spec?.distro==='dugite-native'
      ?`https://mirror.nju.edu.cn/github-release/desktop/dugite-native/${spec.tag}/${spec.fileName}`
      :`https://mirror.nju.edu.cn/github-release/git-for-windows/git/${spec.tag}/${spec.fileName}`,
  }),
  Object.freeze({
    id:'s17pool',
    supports:()=>true,
    buildUrl:spec=>`https://github.com/canyexuanfan/17OS/releases/download/market-packages/${spec.fileName}`,
  }),
  Object.freeze({
    id:'github',
    supports:()=>true,
    buildUrl:spec=>spec?.distro==='dugite-native'
      ?`https://github.com/desktop/dugite-native/releases/download/${spec.tag}/${spec.fileName}`
      :`https://github.com/git-for-windows/git/releases/download/${spec.tag}/${spec.fileName}`,
  }),
])

export const ENV_GIT_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'pkg.settingsTitle':'Git 基础环境',
  'pkg.settingsBody':'跨平台（Windows / macOS / Linux）自动检测本机 Git 与 POSIX Bash 环境，缺失时免管理员自动下载校验并安装受管便携版，供 Codex、Claude Code、其他 Agent CLI 及 Git 版本管理面板共用。',
  'pkg.runnerTitle':'Git 与 POSIX Bash 受管环境服务',
  'page.settingsTitle':'Git 基础环境',

  'ui.aria':'Git 与 POSIX Bash 基础运行环境设置',
  'ui.eyebrow':'通用基础运行环境插件 · shiqi.env.git（Windows / macOS / Linux）',
  'ui.title':'Git 与 POSIX Shell 基础环境',
  'ui.subtitle':'供 Codex、Claude Code、Goose、OpenCode 等各类 Agent CLI 与 Git 版本管理面板共用：自动检测并复用本机完整 Git + Bash（自动排除 macOS Xcode 空壳与 Windows WSL 桩文件）；若机器未安装，无需手动操作即自动下载校验并部署至数据目录。',
  'ui.rescan':'重新检测',
  'ui.rescanTip':'重新扫描当前操作系统路径（含 Homebrew / Nix / MacPorts / Git for Windows）与受管目录中的 Git 和 Bash',
  'ui.verifyBtn':'运行自检',
  'ui.verifyBtnTip':'实际执行 git --version 与 bash --version 核验完整性',

  'status.ready':'Git + Bash 均已就绪',
  'status.provisioning':'未检测到合格环境 · 正在安装程序内置环境…',
  'status.gitOnly':'仅 Git 就绪（缺 Git Bash）',
  'status.outdated':'版本偏低（建议 >= 2.20）',
  'status.missing':'未检测到可用 Git',
  'status.source.system':'复用健康本机环境（隔离垫片）',
  'status.source.portable':'程序内置隔离环境',
  'status.source.custom':'自定义路径（隔离垫片）',
  'status.source.none':'待安装程序内置环境',
  'status.platformTag':'系统架构：{target}',
  'status.gitVer':'Git 版本',
  'status.bashState':'Git Bash / POSIX Shell 环境',
  'status.bashReady':'已就绪',
  'status.bashMissing':'未就绪',
  'status.gitPath':'Git 路径',
  'status.bashPath':'Bash 路径 (POSIX Shell / CLAUDE_CODE_GIT_BASH_PATH)',
  'status.shimsPath':'程序内置隔离垫片目录 (shims · 已净化宿主机脏环境变量)',
  'status.copyPath':'复制',
  'status.copyGitTip':'复制当前生效的 git 可执行文件完整路径',
  'status.copyBashTip':'复制当前生效的 bash 可执行文件路径',
  'status.copyShimsTip':'复制程序内置隔离垫片目录路径（供 Agent CLI 优先注入 PATH）',
  'status.noneValue':'未检测到',

  'auto.bannerDownloading':'未检测到合格本机 Git 环境，正在自动下载并部署程序内置便携版 {version}（源：{mirror} {progress}）…',
  'auto.bannerSeed':'检测到离线内置种子包，SHA-256 校验通过，正在零网络秒级解压至程序内置环境 {version}…',
  'auto.bannerExtracting':'SHA-256 校验通过，正在静默解压并激活程序内置 Git {version}…',
  'auto.failedPrefix':'自动安装暂未完成：{reason}',
  'auto.toggleOn':'缺失自动走内置安装：已开启',
  'auto.toggleOff':'缺失自动走内置安装：已关闭',
  'auto.toggleTip':'开启后一旦未检测到本机合格 Git（或版本过低、Windows 缺少可用 Git Bash），自动走程序内置隔离环境安装（优先离线内置种子，其次国内多镜像源）',

  'source.heading':'环境来源与程序内置隔离策略',
  'source.desc':'默认先以真实执行探针检验本机 Git (>= 2.20) 与 GNU Bash（自动拦截 macOS Xcode 空壳、Windows 应用商店 WSL 别名与残缺环境）；凡本机缺失或探针不过关，一律自动走程序内置隔离环境安装，并生成隔离垫片剥离宿主机脏环境变量。',
  'source.auto':'自动检测（缺失走内置）',
  'source.autoTip':'本机 Git + Bash 真实探针全部过关时复用并加装隔离垫片；缺失或残缺时自动走程序内置环境安装',
  'source.portable':'强制程序内置环境',
  'source.portableTip':'忽略宿主机环境，强制使用十七°OS 数据目录内独立隔离的程序内置 Git + Bash（未部署时自动安装）',
  'source.system':'仅用本机系统',
  'source.systemTip':'仅使用当前操作系统已安装的 Git 与 Bash，不自动下载便携包',
  'source.custom':'自定义目录',
  'source.customTip':'手动指定 Git 安装根目录（如 D:\\Program Files\\Git 或 /opt/homebrew）',
  'source.customPlaceholder':'输入 Git 根目录（如 D:\\Program Files\\Git 或 /opt/homebrew）',
  'source.customInputTip':'输入包含 git 可执行文件的根目录或 bin 目录绝对路径',
  'source.customSave':'应用目录',
  'source.customSaveTip':'保存并校验该自定义 Git 目录',

  'portable.heading':'跨平台受管便携版 Git（免管理员 / 免 sudo / 免 Xcode 弹窗）',
  'portable.desc':'Windows 自动部署含完整 Git Bash 的官方 PortableGit；macOS 与 Linux 自动部署官方预编译可重定位 Git（自动绑定 GIT_EXEC_PATH 与 SSL 证书），全端严格核验 SHA-256，不写注册表、不改系统环境变量。',
  'portable.installedTag':'已部署 {version}',
  'portable.notInstalledTag':'按需自动部署',
  'portable.mirrorLabel':'首选下载源（失败自动多源回退）：',
  'portable.mirror.npmmirror':'淘宝镜像 (npmmirror)',
  'portable.mirror.npmmirrorTip':'优先通过国内 npmmirror 高速下载便携版 Git（失败自动沿华为云/南京大学镜像/GitHub 官方源回退）并核验 SHA-256',
  'portable.mirror.huawei':'华为云镜像',
  'portable.mirror.huaweiTip':'优先通过华为云开源镜像站下载便携版 Git（失败自动多源回退）并核验 SHA-256',
  'portable.mirror.nju':'南大开源镜像 (全平台)',
  'portable.mirror.njuTip':'优先通过南京大学 GitHub Release 镜像站下载跨平台便携版 Git（支持 Windows / macOS / Linux，失败自动回退）并核验 SHA-256',
  'portable.mirror.github':'GitHub 官方发行源',
  'portable.mirror.githubTip':'优先从上游 GitHub 官方发行版下载并严格核验 SHA-256 摘要（失败自动切换国内镜像重试）',
  'portable.installBtn':'立即自动安装 ({version})',
  'portable.installBtnTip':'立即下载并校验当前系统对应的官方便携版 Git ({version}) 至十七°OS 数据目录',
  'portable.reinstallBtn':'重新部署 ({version})',
  'portable.reinstallBtnTip':'重新下载校验并覆盖更新受管便携版 Git',
  'portable.cancelBtn':'取消部署',
  'portable.cancelTip':'取消后台下载或部署，保留上次可用环境',
  'portable.canceled':'已取消部署',
  'portable.installing':'正在自动下载并解压便携版…',
  'portable.installingDisabledTip':'正在后台下载并静默解压便携版 Git，请稍候',
  'portable.unsupportedDisabledTip':'当前平台架构暂未内置预编译便携包，请使用系统包管理器安装或指定自定义目录',
  'portable.removeBtn':'移除便携版',
  'portable.removeBtnTip':'删除数据目录中的受管便携版 Git 以释放磁盘空间',
  'portable.removeDisabledTip':'当前尚未安装受管便携版 Git',

  'candidates.heading':'本机检测到的 Git 候选列表',
  'candidates.empty':'暂未在本机路径检测到已安装的 Git，系统将自动部署受管便携版。',
  'candidates.useThis':'选用此目录',
  'candidates.useThisTip':'将该目录设为自定义 Git 根目录：{path}',

  'toast.rescanned':'已完成 Git 与 Bash 环境扫描',
  'toast.copied':'路径已复制到剪贴板',
  'toast.saved':'Git 基础环境配置已更新',
  'toast.portableInstalled':'受管便携版 Git {version} 已自动部署就绪',
  'toast.portableRemoved':'已移除受管便携版 Git',
  'toast.verifyOk':'自检通过：Git {git} · Bash：{bash}',
  'toast.verifyFail':'自检未通过：{reason}',
  'err.loadFailed':'读取 Git 环境状态失败：{reason}',
  'err.sha256Mismatch':'便携版 Git SHA-256 校验不匹配，已安全中止并清理临时文件。',
  'err.unsupportedPortable':'当前平台暂不支持自动便携包：{target}',
  'err.gitMissing':'当前未检测到可用的 Git 工具链。',
  'err.unsafeGitArg':'出于安全保护，已拦截包含外部命令执行的危险 Git 参数。',
})

let activeLocale={...ENV_GIT_LOCALE_ZH_CN}
const localeListeners=new Set()

export function envGitText(key,vars){
  const template=Object.hasOwn(activeLocale,key)?activeLocale[key]:(ENV_GIT_LOCALE_ZH_CN[key]??key)
  if(!vars)return template
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g,(m,k)=>Object.hasOwn(vars,k)?String(vars[k]):m)
}

export function setEnvGitLocale(overrides={}){
  activeLocale={...ENV_GIT_LOCALE_ZH_CN,...(overrides||{})}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function resetEnvGitLocale(){
  activeLocale={...ENV_GIT_LOCALE_ZH_CN}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function subscribeEnvGitLocale(listener){
  if(typeof listener!=='function')return ()=>{}
  localeListeners.add(listener)
  return ()=>localeListeners.delete(listener)
}

export function envGitHostContributions(packageId=ENV_GIT_PACKAGE){
  const raw=[
    {
      contract:HOST_CONTRIBUTION,
      id:'env.git.settings',
      family:'view',
      point:'settings',
      scope:'user',
      required:true,
      permissions:['network.https','process.spawn'],
    },
    {
      contract:HOST_CONTRIBUTION,
      id:'env.git.runner',
      family:'service',
      point:'runner',
      scope:'user',
      required:true,
      permissions:['process.spawn'],
    },
  ]
  const contributions=raw.map(item=>{
    const res=admitHostContribution(item,()=>true)
    if(res.status!=='supported')throw Error(`invalid env-git contribution: ${item.id}`)
    return res.declaration
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions,
  }
}

export function envGitPageContributions(packageId=ENV_GIT_PACKAGE){
  return Object.freeze([
    Object.freeze({
      contractVersion:PAGE_CONTRACT_VERSION,
      id:'env.git.settings',
      kind:'settings-section',
      slot:'settings',
      scope:'user',
      title:envGitText('page.settingsTitle'),
      order:215,
      packageId,
      requiresCapabilities:Object.freeze(['process.spawn']),
      settingsKeys:Object.freeze([]),
    }),
  ])
}

export function registerEnvGitPlugin(registry,packageId=ENV_GIT_PACKAGE){
  registry.register(packageId,envGitPageContributions(packageId))
  return ()=>registry.unregister(packageId)
}
