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
})

let activeLocaleTable=SHELL_LOCALE_ZH_CN

export function shellText(key,vars=null){
  const raw=activeLocaleTable[key]??SHELL_LOCALE_ZH_CN[key]??key
  if(!vars)return raw
  return raw.replace(/\{([A-Za-z0-9_]+)\}/g,(_,k)=>String(vars[k]??''))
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
