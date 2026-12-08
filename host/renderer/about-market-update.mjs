import {compareVersions} from '../../plugins/sdk/semver.mjs'

const marketPackage='shiqi.marketplace'

export function mountMarketUpdate({row,line,versionCell},{bridge,el,button,message,record,snapshot,openMarket}){
  let pending=false
  let confirmPanel
  let installedVer=snapshot?.marketVersion??null
  let isEnabled=Boolean(snapshot?.enabled)
  let hasInterface=Boolean(snapshot?.marketUiAvailable)

  const status=message('')
  const actionWrap=el('div',undefined,'about-version-actions')
  const openBtn=button('打开插件市场',()=>openMarket?.(),'打开已安装的独立插件市场')
  const enableBtn=button('启用插件市场',enableInstalledMarket,'启用本机已安装的插件市场')
  const check=button('检查市场更新',checkForUpdate,'从官方签名源安装或更新插件市场')
  actionWrap.append(openBtn,enableBtn,check)
  line.append(actionWrap)
  row.append(status)

  function syncStateDisplay(){
    versionCell.textContent=!installedVer?'未安装':!hasInterface?`${installedVer}（旧版，需更新）`:
      isEnabled?installedVer:`${installedVer}（已停用）`
    openBtn.hidden=!installedVer||!hasInterface||!isEnabled
    enableBtn.hidden=!installedVer||!hasInterface||isEnabled
    check.textContent=installedVer?'检查市场更新':'安装插件市场'
    check.title=installedVer?'检查插件市场的官方签名新版本':'从官方签名源下载并安装独立插件市场'
  }
  syncStateDisplay()

  function finish(text){
    pending=false
    status.textContent=text
    confirmPanel?.remove()
    confirmPanel=undefined
    check.disabled=false
    enableBtn.disabled=false
  }

  async function enableInstalledMarket(){
    if(pending)return
    pending=true
    check.disabled=true
    enableBtn.disabled=true
    status.textContent='正在启用插件市场…'
    try{
      const plan=await bridge.prepare('enable',null)
      const result=await bridge.apply(plan.id)
      installedVer=result.installed?.version??installedVer
      isEnabled=Boolean(result.enabled)
      hasInterface=Boolean(result.marketUiAvailable)
      syncStateDisplay()
      finish('插件市场已启用。')
      record('插件市场已启用 · '+(installedVer??''))
    }catch{
      finish('启用插件市场失败，请稍后重试。')
    }
  }

  function confirm(plan){
    const action=plan.migration?'迁移':plan.before?'更新':'安装'
    confirmPanel?.remove()
    confirmPanel=el('div',undefined,'confirm')
    const agree=button('确认'+action,async()=>{
      agree.disabled=true
      cancel.disabled=true
      status.textContent='正在'+action+'插件市场…'
      try{
        const result=await bridge.apply(plan.id)
        installedVer=result.installed?.version??plan.after
        isEnabled=Boolean(result.enabled)
        hasInterface=Boolean(result.marketUiAvailable)
        syncStateDisplay()
        finish('插件市场已'+action+'至 '+installedVer+'。')
        if(row.isConnected)(isEnabled?openBtn:check).focus()
        record('插件市场'+action+'完成 · '+installedVer)
      }catch{
        finish('未能确认市场'+action+'结果，请重新检查。')
        if(row.isConnected)check.focus()
      }
    },'核验官方签名并'+action+'插件市场')
    const cancel=button('取消',()=>{
      void bridge.cancel().catch(()=>{})
      finish('')
      check.focus()
    },'取消本次'+action)
    confirmPanel.append(
      el('h2',action+'插件市场'),
      el('p',(plan.before?'v'+plan.before:'未安装')+' → v'+plan.after),
      agree,
      cancel,
    )
    row.append(confirmPanel)
    status.textContent=''
    agree.focus()
  }

  async function checkForUpdate(){
    pending=true
    check.disabled=true
    enableBtn.disabled=true
    status.textContent=installedVer?'正在检查插件市场更新…':'正在获取官方插件市场发行包…'
    try{
      const {releases,status:installed}=await bridge.catalog()
      if(!row.isConnected)return
      installedVer=installed.installed?.version??null
      isEnabled=Boolean(installed.enabled)
      hasInterface=Boolean(installed.marketUiAvailable)
      syncStateDisplay()
      const latest=releases.filter(release=>release.packageId===marketPackage&&release.supported)
        .sort((a,b)=>compareVersions(b.version,a.version))[0]
      if(!latest){finish('暂无可安装的插件市场版本。');return}
      if(installedVer&&hasInterface&&compareVersions(latest.version,installedVer)<=0){
        finish(isEnabled?'插件市场已是最新版本。':'插件市场已是最新版本（当前已停用，可点击上方按钮启用）。')
        return
      }
      const plan=await bridge.prepare('install',latest.id)
      if(row.isConnected)confirm(plan)
    }catch{
      finish('获取官方插件市场目录失败，请检查网络后重试。')
    }
  }

  const cleanup=()=>{if(pending)void bridge.cancel().catch(()=>{})}
  cleanup.isBusy=()=>Boolean(pending)
  return cleanup
}
