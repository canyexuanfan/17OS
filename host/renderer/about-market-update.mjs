import {compareVersions} from '../../plugins/sdk/semver.mjs'
import {formatByteSize,shellText} from './ui-text.mjs'

const marketPackage='shiqi.marketplace'

export function createDownloadProgressWidget(el){
  const box=el('div',undefined,'shell-download-progress')
  box.hidden=true
  box.setAttribute('role','region')
  box.setAttribute('aria-label',shellText('dl.aria'))
  const head=el('div',undefined,'shell-dl-head')
  const phaseEl=el('span',undefined,'shell-dl-phase')
  const statsEl=el('span',undefined,'shell-dl-stats')
  head.append(phaseEl,statsEl)
  const bar=el('progress',undefined,'storage-progress shell-dl-bar')
  bar.max=100
  bar.value=0
  box.append(head,bar)

  return {
    node:box,
    update(payload,label=''){
      if(!payload)return
      box.hidden=false
      const phase=payload.phase||'downloading'
      const phaseKey='dl.phase.'+phase
      const phaseText=shellText(phaseKey,{label})
      const total=Number(payload.totalBytes)||0
      const done=Math.max(0,Number(payload.downloadedBytes)||0)
      const pct=total>0?Math.min(100,Math.max(0,Number.isFinite(payload.percent)?payload.percent:Math.round((done/total)*100))):null
      let statsText=total>0
        ?shellText('dl.metaKnown',{done:formatByteSize(done),total:formatByteSize(total),percent:pct??0})
        :shellText('dl.metaUnknown',{done:formatByteSize(done)})
      if(phase==='downloading'&&Number(payload.speedBps)>0){
        statsText+=shellText('dl.speed',{speed:formatByteSize(payload.speedBps)})
      }
      phaseEl.textContent=phaseText
      statsEl.textContent=statsText
      bar.value=pct!==null?pct:(phase==='verifying'||phase==='completed'?100:28)
      box.title=phaseText+(statsText?' · '+statsText:'')
    },
    reset(){
      box.hidden=true
      bar.value=0
      phaseEl.textContent=''
      statsEl.textContent=''
      box.removeAttribute('title')
    },
  }
}

export function mountMarketUpdate({row,line,versionCell},{bridge,el,button,message,record,snapshot,openMarket}){
  let pending=false
  let confirmPanel
  let installedVer=snapshot?.marketVersion??null
  let isEnabled=Boolean(snapshot?.enabled)
  let hasInterface=Boolean(snapshot?.marketUiAvailable)

  const status=message('')
  const progressWidget=createDownloadProgressWidget(el)
  const actionWrap=el('div',undefined,'about-version-actions')
  const openBtn=button(shellText('marketUpdate.openBtn'),()=>openMarket?.(),shellText('marketUpdate.openTip'))
  const enableBtn=button(shellText('marketUpdate.enableBtn'),enableInstalledMarket,shellText('marketUpdate.enableTip'))
  const check=button(shellText('marketUpdate.checkBtn'),checkForUpdate,shellText('marketUpdate.checkTip'))
  actionWrap.append(openBtn,enableBtn,check)
  line.append(actionWrap)
  row.append(progressWidget.node,status)

  const unsubProgress=bridge.onDownloadProgress?.(ev=>{
    if(!pending||!row.isConnected)return
    if(ev?.scope==='market-bootstrap'||ev?.packageId===marketPackage){
      progressWidget.update(ev,`v${ev.version||''}`.trim())
    }
  })??null

  function syncStateDisplay(){
    versionCell.textContent=!installedVer?shellText('about.uninstalled'):!hasInterface?`${installedVer}${shellText('marketUpdate.legacySuffix')}`:
      isEnabled?installedVer:`${installedVer}${shellText('marketUpdate.disabledSuffix')}`
    openBtn.hidden=!installedVer||!hasInterface||!isEnabled
    enableBtn.hidden=!installedVer||!hasInterface||isEnabled
    check.textContent=installedVer?shellText('marketUpdate.checkBtn'):shellText('marketUpdate.installBtn')
    check.title=installedVer?shellText('marketUpdate.checkTip'):shellText('marketUpdate.installTip')
  }
  syncStateDisplay()

  function finish(text){
    pending=false
    progressWidget.reset()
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
    status.textContent=shellText('marketUpdate.enabling')
    try{
      const plan=await bridge.prepare('enable',null)
      const result=await bridge.apply(plan.id)
      installedVer=result.installed?.version??installedVer
      isEnabled=Boolean(result.enabled)
      hasInterface=Boolean(result.marketUiAvailable)
      syncStateDisplay()
      finish(shellText('marketUpdate.enabledDone'))
      record('插件市场已启用 · '+(installedVer??''))
    }catch{
      finish(shellText('marketUpdate.enableFailed'))
    }
  }

  function confirm(plan){
    const action=plan.migration
      ?shellText('marketUpdate.actionMigrate')
      :plan.before
      ?shellText('marketUpdate.actionUpdate')
      :shellText('marketUpdate.actionInstall')
    confirmPanel?.remove()
    confirmPanel=el('div',undefined,'confirm')
    const agree=button(shellText('marketUpdate.confirmBtn',{action}),async()=>{
      agree.disabled=true
      cancel.disabled=true
      status.textContent=shellText('marketUpdate.applying',{action})
      progressWidget.update({phase:'starting',downloadedBytes:0,totalBytes:0,percent:0},`v${plan.after||''}`)
      try{
        const result=await bridge.apply(plan.id)
        installedVer=result.installed?.version??plan.after
        isEnabled=Boolean(result.enabled)
        hasInterface=Boolean(result.marketUiAvailable)
        syncStateDisplay()
        finish(shellText('marketUpdate.applyDone',{action,version:installedVer}))
        if(row.isConnected)(isEnabled?openBtn:check).focus()
        record('插件市场'+action+'完成 · '+installedVer)
      }catch{
        finish(shellText('marketUpdate.applyFailed',{action}))
        if(row.isConnected)check.focus()
      }
    },shellText('marketUpdate.confirmTip',{action}))
    const cancel=button(shellText('marketUpdate.cancelBtn'),()=>{
      void bridge.cancel().catch(()=>{})
      finish('')
      check.focus()
    },shellText('marketUpdate.cancelTip',{action}))
    confirmPanel.append(
      el('h2',action+'插件市场'),
      el('p',(plan.before?'v'+plan.before:shellText('about.uninstalled'))+' → v'+plan.after),
      agree,
      cancel,
    )
    row.append(confirmPanel)
    status.textContent=''
    agree.focus()
  }

  async function resolveLatestMarketRelease(){
    if(typeof bridge.directoryPage==='function'){
      try{
        let cursor=null
        const matches=[]
        for(let step=0;step<16;step++){
          const page=await bridge.directoryPage({cursor,packageId:null,query:marketPackage})
          if(!page?.available)break
          for(const row of (page.rows??[])){
            if(row?.packageId===marketPackage&&row.supported!==false)matches.push(row)
          }
          if(matches.length||!page.next)break
          cursor=page.next
        }
        if(matches.length){
          const installed=typeof bridge.marketStatus==='function'?await bridge.marketStatus():null
          const latest=matches.sort((a,b)=>compareVersions(b.version,a.version))[0]
          return {latest,installed}
        }
      }catch{
        // Fall back to legacy single-file catalog when paged directory is unavailable.
      }
    }
    const {releases,status:installed}=await bridge.catalog()
    const latest=(releases??[]).filter(release=>release.packageId===marketPackage&&release.supported)
      .sort((a,b)=>compareVersions(b.version,a.version))[0]
    return {latest,installed}
  }

  async function checkForUpdate(){
    pending=true
    check.disabled=true
    enableBtn.disabled=true
    status.textContent=installedVer?shellText('marketUpdate.checking'):shellText('marketUpdate.fetching')
    try{
      const {latest,installed}=await resolveLatestMarketRelease()
      if(!row.isConnected)return
      if(installed){
        installedVer=installed.installed?.version??null
        isEnabled=Boolean(installed.enabled)
        hasInterface=Boolean(installed.marketUiAvailable)
        syncStateDisplay()
      }
      if(!latest){finish(shellText('marketUpdate.noneAvailable'));return}
      if(installedVer&&hasInterface&&compareVersions(latest.version,installedVer)<=0){
        finish(isEnabled?shellText('marketUpdate.alreadyLatest'):shellText('marketUpdate.alreadyLatestDisabled'))
        return
      }
      const plan=await bridge.prepare('install',latest.id)
      if(row.isConnected)confirm(plan)
    }catch{
      finish(shellText('marketUpdate.catalogFailed'))
    }
  }

  const cleanup=()=>{
    unsubProgress?.()
    if(pending)void bridge.cancel().catch(()=>{})
  }
  cleanup.isBusy=()=>Boolean(pending)
  return cleanup
}
