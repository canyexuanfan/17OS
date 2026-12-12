import {HOST_CONTRIBUTION,admitHostContribution} from '../sdk/host-contribution.mjs'
import {PAGE_CONTRACT_VERSION} from '../sdk/plugin-page-contracts.mjs'

export const ENV_PYTHON_PACKAGE='shiqi.env.python'
export const ENV_PYTHON_EXPORTED_METHODS=Object.freeze([
  'python.describe',
  'python.ensure',
  'python.runUvTool',
  'python.verify',
  'tasks.v1.cancel',
  'tasks.v1.list',
])
export const DEFAULT_PORTABLE_UV_VERSION='0.13.15'
export const DEFAULT_MANAGED_PYTHON_VERSION='3.12'

// Trusted official astral-sh/uv v0.13.15 standalone release SHA-256 digests across all 6 desktop targets.
export const LOCKED_PORTABLE_UV_SHA256=Object.freeze({
  'uv-x86_64-pc-windows-msvc.zip':'acd56d3aa1f34368c52f7f5d3230abdf3e17f43247c396c0096821f5219b5c6c',
  'uv-aarch64-pc-windows-msvc.zip':'3992b7145b046670430ef0b7797c6df30072f934c944cc3cd0ef67630eef2055',
  'uv-aarch64-apple-darwin.tar.gz':'fd5de59c5e2bb987ee79ecfc4176973a0ad0befa8a8833e2dbf09a17678a6c21',
  'uv-x86_64-apple-darwin.tar.gz':'75e3ab5a3697d6dcc63c1a164d22e1737b7f3d14f81ee0a139eae6727f95def5',
  'uv-x86_64-unknown-linux-gnu.tar.gz':'0bfe1e1319fcf977189b2cae1e39de6525f9412714a580b5c6d209d03e7dceab',
  'uv-aarch64-unknown-linux-gnu.tar.gz':'9c7ffc5ef480251577f6388ef1c09b5d717a61df5b23bdbd03ebf63ee9102767',
})

export const UV_DOWNLOAD_MIRRORS=Object.freeze([
  Object.freeze({
    id:'nju',
    buildUrl:(ver,fileName)=>`https://mirror.nju.edu.cn/github-release/astral-sh/uv/${ver}/${fileName}`,
  }),
  Object.freeze({
    id:'ghfast',
    buildUrl:(ver,fileName)=>`https://ghfast.top/https://github.com/astral-sh/uv/releases/download/${ver}/${fileName}`,
  }),
  Object.freeze({
    id:'official',
    buildUrl:(ver,fileName)=>`https://github.com/astral-sh/uv/releases/download/${ver}/${fileName}`,
  }),
])

export const PYTHON_STANDALONE_MIRRORS=Object.freeze([
  'https://mirror.nju.edu.cn/github-release/indygreg/python-build-standalone',
  'https://ghfast.top/https://github.com/astral-sh/python-build-standalone/releases/download',
  '',
])

export const PYPI_INDEX_PRESETS=Object.freeze([
  Object.freeze({id:'tuna',url:'https://pypi.tuna.tsinghua.edu.cn/simple'}),
  Object.freeze({id:'aliyun',url:'https://mirrors.aliyun.com/pypi/simple/'}),
  Object.freeze({id:'tencent',url:'https://mirrors.cloud.tencent.com/pypi/simple/'}),
  Object.freeze({id:'huawei',url:'https://repo.huaweicloud.com/repository/pypi/simple'}),
  Object.freeze({id:'official',url:'https://pypi.org/simple'}),
])

export const ENV_PYTHON_LOCALE_ZH_CN=Object.freeze({
  'pkg.publisherName':'十七°OS',
  'pkg.settingsTitle':'Python 环境',
  'pkg.settingsBody':'跨平台（Windows / macOS / Linux）自动检测本机 Python (>= 3.10) 与 uv / uvx，自动过滤微软商店与 Xcode 空壳桩，缺失时免管理员多源下载校验并部署隔离环境，供 Kimi CLI、Aider 与 Python MCP 服务共用。',
  'pkg.runnerTitle':'Python 与 uv 受管工具链服务',
  'page.settingsTitle':'Python 环境',

  'ui.aria':'Python 与 uv 基础运行环境设置',
  'ui.eyebrow':'通用基础运行环境插件 · shiqi.env.python（Windows / macOS / Linux）',
  'ui.title':'Python 与 uv 运行环境',
  'ui.subtitle':'供 Kimi Code CLI、Aider、各类 uvx MCP 服务与本地脚本共用：自动深度扫描并复用本机健康 Python (>= 3.10，自动剔除 Windows 商店空壳与 macOS Xcode 弹窗桩)；缺失 uv 或 Python 时免管理员自动校验并部署至数据目录（不写 C 盘、不改全局环境变量）。',
  'ui.rescan':'重新检测',
  'ui.rescanTip':'重新深度扫描本机 PATH、注册表 PythonCore、Anaconda / Miniforge、pyenv、Homebrew 与程序内置目录中的 Python 及 uv',
  'ui.verifyBtn':'运行自检',
  'ui.verifyBtnTip':'实际执行 python --version 与 uv --version 探针核验工具链可用性',

  'status.ready':'Python + uv 已就绪',
  'status.readyTip':'当前 Python 解释器与 uv 包管理工具均已通过真实子进程探针校验，可供各类 Agent CLI 与 MCP 服务直接调用',
  'status.pythonOnly':'Python 已就绪（待补齐 uv）',
  'status.pythonOnlyTip':'已检测到可用的 Python >= 3.10，可点击下方按钮自动补齐轻量高速 uv 工具链以支持一键安装 Kimi CLI 与 Aider',
  'status.provisioning':'未就绪 · 正在自动部署内置环境…',
  'status.provisioningTip':'正在后台从多源镜像下载并校验 SHA-256 摘要，部署隔离 uv / CPython 环境',
  'status.missing':'未检测到可用 Python / uv',
  'status.missingTip':'当前尚未检测到可用的 Python (>= 3.10) 与 uv 工具链，可点击下方按钮立即自动安装内置隔离环境',
  'status.outdated':'Python 版本偏低（需 >= 3.10）',
  'status.outdatedTip':'检测到的本机 Python 版本低于 3.10，建议切换为程序内置 CPython 3.12 隔离环境',
  'status.source.system':'复用健康本机 Python（隔离垫片）',
  'status.source.systemTip':'直接零重复下载复用本机健康 Python，同时将 uv 工具安装、虚拟环境与缓存 100% 隔离在十七°OS 数据目录',
  'status.source.portable':'程序内置隔离 Python + uv',
  'status.source.portableTip':'使用部署在十七°OS 数据目录内的便携版 CPython 3.12 与 uv 工具链，与宿主机环境完全解耦',
  'status.source.custom':'自定义目录（隔离垫片）',
  'status.source.customTip':'使用您手动指定的 Python 目录，并自动加装十七°OS 数据目录隔离垫片',
  'status.source.none':'待部署程序内置环境',
  'status.source.noneTip':'尚未选定可用 Python 环境，点击下方自动安装即可免管理员一键部署',
  'status.platformTag':'系统架构：{target}',
  'status.platformTagTip':'当前操作系统与处理器架构目标：{target}',
  'status.pythonVer':'Python 版本',
  'status.pythonVerTip':'当前生效 Python 解释器的实测版本号（要求 >= 3.10）',
  'status.uvVer':'uv 包管理器版本',
  'status.uvVerTip':'当前生效 Astral uv / uvx 高速 Python 工具管理器版本号（用于秒级隔离安装 Kimi CLI、Aider 与 uvx MCP）',
  'status.activePath':'当前 Python 路径',
  'status.activePathTip':'当前生效的 python 可执行文件完整路径：{path}',
  'status.uvPath':'当前 uv 路径',
  'status.uvPathTip':'当前生效的 uv 可执行文件完整路径：{path}',
  'status.shimsPath':'隔离垫片与 CLI 工具目录 (shims / uv-bin)',
  'status.shimsPathTip':'隔离垫片与 uv tool 可执行命令导出目录（自动绑定隔离 PyPI 镜像与缓存，不污染 C 盘）：{path}',
  'status.copyPath':'复制路径',
  'status.copyPathTip':'复制当前生效的 Python 可执行文件完整路径',
  'status.copyUvTip':'复制当前生效的 uv 可执行文件完整路径',
  'status.copyShimsTip':'复制隔离垫片与 uv 工具可执行目录路径',
  'status.noneValue':'未就绪',

  'auto.bannerDownloading':'正在下载并校验便携版 uv v{version}（源：{mirror} {progress}）…',
  'auto.bannerSeed':'检测到离线种子包，SHA-256 校验通过，正在解压 uv v{version}…',
  'auto.bannerExtracting':'uv SHA-256 校验通过，正在解压并激活隔离工具链…',
  'auto.bannerPython':'uv 已就绪，正在通过多源镜像部署程序内置便携版 CPython {pyVersion}…',
  'auto.bannerTip':'后台部署任务受单实例锁、SHA-256 完整性校验与 60 秒一次性取消授权保护',
  'auto.failedPrefix':'自动部署暂未完成：{reason}',
  'auto.toggleOn':'缺失自动走内置安装：已开启',
  'auto.toggleOff':'缺失自动走内置安装：已关闭',
  'auto.toggleTip':'开启后一旦未检测到本机合格 Python (>= 3.10) 或缺失 uv，自动免管理员补齐内置隔离环境',

  'source.heading':'环境来源与数据目录隔离策略',
  'source.desc':'默认深度扫描本机健康 Python (>= 3.10) 与 uv（自动排除微软商店 WindowsApps 空壳与未装 CLT 时的 macOS 弹窗桩）；无论复用本机还是使用内置 CPython，所有 uv tool 安装的 Agent CLI、缓存与垫片一律隔离在十七°OS 数据目录内。',
  'source.auto':'自动检测（缺失走内置）',
  'source.autoTip':'优先复用本机健康 Python >= 3.10 并自动补齐隔离 uv；若本机无合格 Python 则自动部署内置 CPython 3.12',
  'source.portable':'强制程序内置 Python 3.12',
  'source.portableTip':'忽略宿主机已有 Python，强制使用十七°OS 数据目录内独立部署的便携版 CPython 3.12 + uv',
  'source.system':'仅用本机系统',
  'source.systemTip':'仅使用操作系统已安装的 Python 与 uv，不自动下载便携包',
  'source.custom':'自定义路径',
  'source.customTip':'手动指定本机任意目录（如 Conda 环境或便携解压目录）中的 Python 路径',
  'source.customPlaceholder':'输入包含 python 可执行文件的目录路径（如 E:\\Program\\anaconda3 或 /opt/conda/bin）',
  'source.customInputTip':'输入自定义 Python 解释器所在目录绝对路径',
  'source.customSave':'应用路径',
  'source.customSaveTip':'保存并立即用真实子进程探针校验该自定义 Python 目录',

  'portable.heading':'跨平台受管便携版 uv + CPython 3.12（免管理员 / 免 sudo）',
  'portable.desc':'自动适配当前系统架构（win32 / darwin / linux · x64 & arm64），严格匹配官方 SHA-256 摘要部署高速 uv / uvx，并按需安装可重定位 CPython 3.12 至插件数据目录。',
  'portable.installedTag':'已部署 uv {version}{pySuffix}',
  'portable.installedTagTip':'已在插件数据目录部署受管便携工具链，随时可离线运行或供一键安装 Python 系 Agent 使用',
  'portable.notInstalledTag':'按需自动部署',
  'portable.notInstalledTagTip':'尚未部署内置便携副本，点击下方按钮或安装 Python 系 Agent 时自动部署',
  'portable.mirrorLabel':'首选下载源（失败自动多源回退）：',
  'portable.mirror.nju':'南大开源镜像 (NJU)',
  'portable.mirror.njuTip':'优先从南京大学 GitHub Release 镜像高速下载官方归档（失败自动回退加速源与 GitHub 官方源）并强校验 SHA-256',
  'portable.mirror.ghfast':'国内加速镜像 (GHFast)',
  'portable.mirror.ghfastTip':'优先通过国内 GitHub Release 加速通道下载官方归档并强校验 SHA-256',
  'portable.mirror.official':'GitHub 官方源',
  'portable.mirror.officialTip':'直接从 github.com/astral-sh/uv 官方源下载归档（失败自动切换国内镜像回退）并强校验 SHA-256',
  'portable.installBtn':'立即部署内置 uv + Python ({version})',
  'portable.installBtnTip':'立即下载校验官方 uv v{version} 并确保便携版 CPython 3.12 在十七°OS 数据目录内就绪',
  'portable.reinstallBtn':'重新部署内置环境 ({version})',
  'portable.reinstallBtnTip':'重新校验并原子更新插件数据目录中的受管 uv 与便携版 CPython 3.12',
  'portable.cancelBtn':'取消部署',
  'portable.cancelTip':'取消当前后台下载或部署任务，保留上一次可用环境',
  'portable.grantCancelBtn':'签发资源页取消码',
  'portable.grantCancelTip':'生成 60 秒一次性取消授权码并复制到剪贴板，供「运行状态 → 资源与任务」跨插件安全取消本次部署（不落盘、不写日志）',
  'portable.grantCopied':'已复制 60 秒一次性取消授权码，可在「运行状态 → 资源与任务」粘贴取消',
  'portable.grantNone':'当前没有运行中的部署任务可签发取消码',
  'portable.canceled':'已取消内置环境部署',
  'portable.removeBtn':'移除内置副本',
  'portable.removeBtnTip':'删除插件数据目录中的受管便携版 uv 与内置 CPython 目录以释放磁盘空间',
  'portable.removeDisabledTip':'当前尚未部署受管内置副本',

  'pypi.heading':'PyPI 包镜像源（供 Kimi CLI / Aider / uvx MCP 安装加速）',
  'pypi.desc':'通过此插件调用 uv / pip 安装 Python 系 Agent CLI 或运行 uvx 工具时自动通过环境变量注入该镜像源，绝不篡改本机全局 pip.ini / uv.toml。',
  'pypi.tuna':'清华 TUNA 镜像',
  'pypi.tunaTip':'使用清华大学 https://pypi.tuna.tsinghua.edu.cn/simple 高速镜像源',
  'pypi.aliyun':'阿里云 PyPI 镜像',
  'pypi.aliyunTip':'使用阿里云 https://mirrors.aliyun.com/pypi/simple/ 高速镜像源',
  'pypi.tencent':'腾讯云 PyPI 镜像',
  'pypi.tencentTip':'使用腾讯云 https://mirrors.cloud.tencent.com/pypi/simple/ 镜像源',
  'pypi.huawei':'华为云 PyPI 镜像',
  'pypi.huaweiTip':'使用华为云 https://repo.huaweicloud.com/repository/pypi/simple 镜像源',
  'pypi.official':'PyPI 官方源',
  'pypi.officialTip':'使用 https://pypi.org/simple 官方源',
  'pypi.custom':'自定义源',
  'pypi.customTip':'填写企业私服或自定义 PyPI Simple Index 地址',
  'pypi.customPlaceholder':'https://pypi.example.com/simple',
  'pypi.customInputTip':'输入以 https:// 或 http:// 开头的 PyPI Simple Index 地址',
  'pypi.saveCustom':'保存镜像地址',
  'pypi.saveCustomTip':'保存并启用自定义 PyPI 镜像源地址',

  'candidates.heading':'本机检测到的健康 Python 候选列表（已自动过滤空壳假桩）',
  'candidates.empty':'暂未在本机路径或注册表中检测到已安装的 Python (>= 3.10)，系统可一键部署受管便携版 CPython 3.12。',
  'candidates.rowTip':'实测健康的本机 Python 解释器：{ver}（位于 {path}）',
  'candidates.useThis':'选用此路径',
  'candidates.useThisTip':'将该目录设为当前自定义 Python 路径：{path}',

  'toast.rescanned':'已完成 Python 与 uv 环境深度扫描',
  'toast.copied':'路径已复制到剪贴板',
  'toast.saved':'Python 运行环境配置已更新',
  'toast.portableInstalled':'受管内置 Python / uv 环境（{version}）已部署就绪',
  'toast.portableRemoved':'已移除受管内置 Python / uv 副本',
  'toast.verifyOk':'自检通过：Python {python} · uv {uv}',
  'toast.verifyFail':'自检未通过：{reason}',
  'err.loadFailed':'读取 Python 环境状态失败：{reason}',
  'err.invalidIndex':'PyPI 镜像源地址必须为合法的 HTTP/HTTPS URL。',
  'err.sha256Mismatch':'便携包 SHA-256 校验失败，已安全中止并清理临时文件。',
  'err.unsupportedPlatform':'当前平台架构暂不支持自动便携包：{target}',
  'err.toolchainMissing':'当前未检测到可用的 Python / uv 工具链。',
})

let activeLocale={...ENV_PYTHON_LOCALE_ZH_CN}
const localeListeners=new Set()

export function envPythonText(key,vars){
  const template=Object.hasOwn(activeLocale,key)?activeLocale[key]:(ENV_PYTHON_LOCALE_ZH_CN[key]??key)
  if(!vars)return template
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g,(m,k)=>Object.hasOwn(vars,k)?String(vars[k]):m)
}

export function setEnvPythonLocale(overrides={}){
  activeLocale={...ENV_PYTHON_LOCALE_ZH_CN,...(overrides||{})}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function resetEnvPythonLocale(){
  activeLocale={...ENV_PYTHON_LOCALE_ZH_CN}
  for(const fn of [...localeListeners]){try{fn()}catch{}}
}

export function subscribeEnvPythonLocale(listener){
  if(typeof listener!=='function')return ()=>{}
  localeListeners.add(listener)
  return ()=>localeListeners.delete(listener)
}

export function envPythonHostContributions(packageId=ENV_PYTHON_PACKAGE){
  const raw=[
    {
      contract:HOST_CONTRIBUTION,
      id:'env.python.settings',
      family:'view',
      point:'settings',
      scope:'user',
      required:true,
      permissions:['network.https','process.spawn'],
    },
    {
      contract:HOST_CONTRIBUTION,
      id:'env.python.runner',
      family:'service',
      point:'runner',
      scope:'user',
      required:true,
      permissions:['process.spawn'],
    },
  ]
  const contributions=raw.map(item=>{
    const res=admitHostContribution(item,()=>true)
    if(res.status!=='supported')throw Error(`invalid env-python contribution: ${item.id}`)
    return res.declaration
  })
  return {
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions,
  }
}

export function envPythonPageContributions(packageId=ENV_PYTHON_PACKAGE){
  return Object.freeze([
    Object.freeze({
      contractVersion:PAGE_CONTRACT_VERSION,
      id:'env.python.settings',
      kind:'settings-section',
      slot:'settings',
      scope:'user',
      title:envPythonText('page.settingsTitle'),
      order:215,
      packageId,
      requiresCapabilities:Object.freeze(['process.spawn']),
      settingsKeys:Object.freeze([]),
    }),
  ])
}

export function registerEnvPythonPlugin(registry,packageId=ENV_PYTHON_PACKAGE){
  registry.register(packageId,envPythonPageContributions(packageId))
  return ()=>registry.unregister(packageId)
}
