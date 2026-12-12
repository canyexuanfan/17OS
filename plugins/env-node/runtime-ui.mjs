import {envNodeText,subscribeEnvNodeLocale} from './index.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS={
  refresh:['M20 11a8 8 0 1 0-2.3 5.7','M20 4v7h-7'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
  download:['M12 4v11','m7.5 10.5 4.5 4.5 4.5-4.5','M4 19h16'],
  copy:['M9 9h10v10H9z','M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  box:['M12 3 4 7.5v9L12 21l8-4.5v-9z','M4 7.5 12 12l8-4.5','M12 12v9'],
  trash:['M4 7h16','M9 7V4h6v3','M6.5 7l1 12.5h9L17.5 7'],
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='envnode-icon'){
  const svg=doc.createElementNS(SVG_NS,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('class',className)
  for(const d of ICONS[name]||[]){
    const p=doc.createElementNS(SVG_NS,'path')
    p.setAttribute('d',d)
    svg.append(p)
  }
  return svg
}

export async function mountPluginView(root,host){
  const doc=root.ownerDocument
  let disposed=false
  let toastTimer=null
  let tipTimer=null
  let provPollTimer=null
  let activeTipTarget=null

  const state={
    snap:null,
    loading:false,
    installing:false,
    error:'',
    toast:'',
    customNodeDraft:'',
    customRegistryDraft:'',
  }

  const shell=el(doc,'section','envnode-shell')
  shell.setAttribute('aria-label',envNodeText('ui.aria'))
  const bodyWrap=el(doc,'div','envnode-body')
  const toastEl=el(doc,'div','envnode-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  const tooltipEl=el(doc,'div','envnode-tooltip-bubble')
  tooltipEl.setAttribute('role','tooltip')
  tooltipEl.hidden=true
  shell.append(bodyWrap,toastEl,tooltipEl)
  root.replaceChildren(shell)

  function hideTip(){
    clearTimeout(tipTimer)
    tipTimer=null
    tooltipEl.hidden=true
    if(activeTipTarget){
      const held=activeTipTarget.getAttribute('data-held-title')
      if(held&&!activeTipTarget.getAttribute('title'))activeTipTarget.setAttribute('title',held)
      activeTipTarget.removeAttribute('data-held-title')
      activeTipTarget.removeAttribute('data-tip-anchor')
      activeTipTarget=null
    }
  }

  function scheduleTip(candidate){
    if(!candidate||candidate===activeTipTarget)return
    hideTip()
    const txt=candidate.getAttribute('title')||candidate.getAttribute('data-held-title')||''
    if(!txt.trim())return
    activeTipTarget=candidate
    candidate.setAttribute('data-held-title',txt)
    candidate.removeAttribute('title')
    tipTimer=setTimeout(()=>{
      if(disposed||!activeTipTarget||!activeTipTarget.isConnected)return
      const r=activeTipTarget.getBoundingClientRect()
      const vw=doc.defaultView?.innerWidth||800
      const vh=doc.defaultView?.innerHeight||600
      const cx=r.left+r.width/2
      tooltipEl.classList.toggle('is-align-left',cx<180)
      tooltipEl.classList.toggle('is-align-right',vw-cx<180&&cx>=180)
      tooltipEl.classList.toggle('is-above',vh-r.bottom<72)
      activeTipTarget.setAttribute('data-tip-anchor','1')
      tooltipEl.textContent=txt
      tooltipEl.hidden=false
    },180)
  }

  shell.addEventListener('pointerover',ev=>{
    const hit=ev.target?.closest?.('[title],[data-held-title]')
    if(hit&&shell.contains(hit))scheduleTip(hit)
    else hideTip()
  })
  shell.addEventListener('pointerleave',hideTip)
  shell.addEventListener('pointerdown',hideTip)

  function showToast(msg){
    state.toast=msg
    toastEl.textContent=msg
    toastEl.hidden=!msg
    if(msg&&host.surface==='settings')void host.notify?.(msg)?.catch?.(()=>{})
    clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>{
      state.toast=''
      toastEl.hidden=true
    },2600)
  }

  async function callWorker(method,params={}){
    return host.callSelf(method,params)
  }

  function syncProvisioningWatch(){
    clearTimeout(provPollTimer)
    provPollTimer=null
    if(disposed||!state.snap?.provisioning?.active)return
    provPollTimer=setTimeout(async()=>{
      if(disposed)return
      try{
        const next=await callWorker('node.describe',{})
        if(disposed)return
        const wasActive=Boolean(state.snap?.provisioning?.active)
        state.snap=next
        render()
        if(wasActive&&!next?.provisioning?.active&&next?.ready&&!next.provisioning?.lastError&&!state.canceling){
          showToast(envNodeText('toast.portableInstalled',{version:next.nodeVersion||next.portable?.version||''}))
        }
        syncProvisioningWatch()
      }catch{}
    },1200)
  }

  async function load(method='node.describe',params={}){
    state.loading=true
    state.error=''
    render()
    try{
      const snap=await callWorker(method,params)
      if(disposed)return
      state.snap=snap
      state.customNodeDraft=snap?.config?.customNodeDir||''
      state.customRegistryDraft=snap?.config?.customRegistryUrl||''
    }catch(err){
      if(!disposed)state.error=envNodeText('err.loadFailed',{reason:String(err?.message||err)})
    }finally{
      if(!disposed){
        state.loading=false
        render()
        syncProvisioningWatch()
      }
    }
  }

  function render(){
    if(disposed)return
    hideTip()
    bodyWrap.replaceChildren()

    const head=el(doc,'header','envnode-head')
    const headLeft=el(doc,'div','envnode-head-copy')
    headLeft.append(
      el(doc,'span','envnode-eyebrow',envNodeText('ui.eyebrow')),
      el(doc,'h2','envnode-title',envNodeText('ui.title')),
      el(doc,'p','envnode-sub',envNodeText('ui.subtitle')),
    )
    const headActions=el(doc,'div','envnode-head-actions')
    const verifyBtn=el(doc,'button','envnode-btn')
    verifyBtn.type='button'
    verifyBtn.disabled=state.loading||state.installing||!state.snap?.ready
    verifyBtn.title=!state.snap?.ready?envNodeText('err.toolchainMissing'):envNodeText('ui.verifyBtnTip')
    verifyBtn.append(icon(doc,'check'),el(doc,'span',undefined,envNodeText('ui.verifyBtn')))
    verifyBtn.addEventListener('click',async()=>{
      try{
        const res=await callWorker('node.verify',{})
        showToast(envNodeText('toast.verifyOk',{node:res.nodeVersion,npm:res.npmVersion||'-'}))
      }catch(err){
        showToast(envNodeText('toast.verifyFail',{reason:String(err?.message||err)}))
      }
    })

    const rescanBtn=el(doc,'button','envnode-btn')
    rescanBtn.type='button'
    rescanBtn.disabled=state.loading||state.installing
    rescanBtn.title=envNodeText('ui.rescanTip')
    rescanBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,envNodeText('ui.rescan')))
    rescanBtn.addEventListener('click',async()=>{
      await load('node.detect',{})
      showToast(envNodeText('toast.rescanned'))
    })
    headActions.append(verifyBtn,rescanBtn)
    head.append(headLeft,headActions)
    bodyWrap.append(head)

    if(state.error){
      const errCard=el(doc,'div','envnode-alert',state.error)
      errCard.setAttribute('role','alert')
      bodyWrap.append(errCard)
    }

    const snap=state.snap
    if(!snap)return

    // 1. Hero Status Card
    const prov=snap.provisioning||{}
    const isProv=Boolean(prov.active||state.installing)
    const statusTone=isProv&&!snap.ready?'provisioning':(!snap.ready?'missing':(snap.meetsMinimum?'ready':'outdated'))
    const hero=el(doc,'section',`envnode-card envnode-hero is-${statusTone}`)
    const heroTop=el(doc,'div','envnode-hero-top')
    const badge=el(doc,'span',`envnode-status-pill is-${statusTone}`,envNodeText(`status.${statusTone}`))
    const srcBadge=el(doc,'span','envnode-src-pill',envNodeText(`status.source.${snap.activeSource||'none'}`))
    const platBadge=el(doc,'span','envnode-src-pill',envNodeText('status.platformTag',{target:`${snap.platform}-${snap.arch}`}))
    heroTop.append(badge,srcBadge,platBadge)
    hero.append(heroTop)

    if(prov.active){
      const progressStr=prov.percent>0?`· ${prov.percent}%`:''
      const bannerKey=prov.phase==='seed'
        ?'auto.bannerSeed'
        :(prov.phase==='builtin-npm'
            ?'auto.bannerBuiltinNpm'
            :(prov.phase==='verifying'
                ?'auto.bannerVerifying'
                :(prov.phase==='extracting'?'auto.bannerExtracting':'auto.bannerDownloading')))
      const banner=el(doc,'div','envnode-auto-banner',envNodeText(bannerKey,{
        version:prov.targetVersion||snap.portable?.targetVersion||'',
        mirror:prov.mirrorId||'npmmirror',
        progress:progressStr,
      }))
      hero.append(banner)
    }else if(prov.lastError&&!snap.ready){
      hero.append(el(doc,'div','envnode-alert',envNodeText('auto.failedPrefix',{reason:prov.lastError})))
    }

    const grid=el(doc,'div','envnode-kv-grid')
    const mkKv=(label,val)=>{
      const box=el(doc,'div','envnode-kv-item')
      box.append(el(doc,'span','envnode-kv-label',label),el(doc,'strong','envnode-kv-val',val||envNodeText('status.noneValue')))
      return box
    }
    grid.append(
      mkKv(envNodeText('status.nodeVer'),snap.nodeVersion),
      mkKv(envNodeText('status.npmVer'),snap.npmVersion),
    )
    hero.append(grid)

    for(const [lblKey,val,tipKey] of [
      ['status.activePath',snap.nodePath,'status.copyPathTip'],
      ['status.shimsPath',snap.shimsDir,'status.copyShimsTip'],
    ]){
      const pathRow=el(doc,'div','envnode-path-bar')
      const pathText=el(doc,'code','envnode-path-code',val||envNodeText('status.noneValue'))
      pathRow.append(el(doc,'span','envnode-path-label',envNodeText(lblKey)),pathText)
      if(val){
        const copyBtn=el(doc,'button','envnode-mini-btn')
        copyBtn.type='button'
        copyBtn.title=envNodeText(tipKey)
        copyBtn.append(icon(doc,'copy'),el(doc,'span',undefined,envNodeText('status.copyPath')))
        copyBtn.addEventListener('click',async()=>{
          await host.copyText?.(val)
          showToast(envNodeText('toast.copied'))
        })
        pathRow.append(copyBtn)
      }
      hero.append(pathRow)
    }
    bodyWrap.append(hero)

    // 2. Source Strategy Card
    const srcCard=el(doc,'section','envnode-card')
    const srcHead=el(doc,'div','envnode-card-head-inline')
    srcHead.append(el(doc,'h3','envnode-card-title',envNodeText('source.heading')))
    const autoOn=snap.config?.autoInstallMissing!==false
    const autoToggle=el(
      doc,
      'button',
      `envnode-seg-btn${autoOn?' is-active':''}`,
      envNodeText(autoOn?'auto.toggleOn':'auto.toggleOff'),
    )
    autoToggle.type='button'
    autoToggle.title=envNodeText('auto.toggleTip')
    autoToggle.addEventListener('click',async()=>{
      await load('node.configure',{autoInstallMissing:!autoOn})
      showToast(envNodeText('toast.saved'))
    })
    srcHead.append(autoToggle)
    srcCard.append(
      srcHead,
      el(doc,'p','envnode-card-desc',envNodeText('source.desc')),
    )
    const segRow=el(doc,'div','envnode-seg-row')
    for(const [id,lblKey,tipKey] of [
      ['auto','source.auto','source.autoTip'],
      ['portable','source.portable','source.portableTip'],
      ['system','source.system','source.systemTip'],
      ['custom','source.custom','source.customTip'],
    ]){
      const b=el(doc,'button',`envnode-seg-btn${snap.config?.preferredSource===id?' is-active':''}`,envNodeText(lblKey))
      b.type='button'
      b.title=envNodeText(tipKey)
      b.addEventListener('click',async()=>{
        await load('node.configure',{preferredSource:id})
        showToast(envNodeText('toast.saved'))
      })
      segRow.append(b)
    }
    srcCard.append(segRow)

    if(snap.config?.preferredSource==='custom'){
      const customRow=el(doc,'div','envnode-input-row')
      const inp=el(doc,'input','envnode-input')
      inp.type='text'
      inp.value=state.customNodeDraft
      inp.placeholder=envNodeText('source.customPlaceholder')
      inp.title=envNodeText('source.customInputTip')
      inp.addEventListener('input',()=>{state.customNodeDraft=inp.value})
      const saveCustomBtn=el(doc,'button','envnode-btn is-primary',envNodeText('source.customSave'))
      saveCustomBtn.type='button'
      saveCustomBtn.title=envNodeText('source.customSaveTip')
      saveCustomBtn.addEventListener('click',async()=>{
        await load('node.configure',{preferredSource:'custom',customNodeDir:state.customNodeDraft})
        showToast(envNodeText('toast.saved'))
      })
      customRow.append(inp,saveCustomBtn)
      srcCard.append(customRow)
    }
    bodyWrap.append(srcCard)

    // 3. Managed Portable Node.js LTS Card
    const portCard=el(doc,'section','envnode-card')
    const portHead=el(doc,'div','envnode-card-head-inline')
    portHead.append(
      el(doc,'h3','envnode-card-title',envNodeText('portable.heading')),
      el(
        doc,
        'span',
        `envnode-tag${snap.portable?.installed?' is-installed':''}`,
        snap.portable?.installed
          ?envNodeText('portable.installedTag',{version:snap.portable.version})
          :envNodeText('portable.notInstalledTag'),
      ),
    )
    portCard.append(portHead,el(doc,'p','envnode-card-desc',envNodeText('portable.desc')))

    const mirrorRow=el(doc,'div','envnode-mirror-row')
    mirrorRow.append(el(doc,'span','envnode-mirror-label',envNodeText('portable.mirrorLabel')))
    for(const [mId,mLbl,mTip] of [
      ['npmmirror','portable.mirror.npmmirror','portable.mirror.npmmirrorTip'],
      ['huawei','portable.mirror.huawei','portable.mirror.huaweiTip'],
      ['tencent','portable.mirror.tencent','portable.mirror.tencentTip'],
      ['tuna','portable.mirror.tuna','portable.mirror.tunaTip'],
      ['official','portable.mirror.official','portable.mirror.officialTip'],
    ]){
      const mb=el(doc,'button',`envnode-seg-btn${snap.config?.downloadMirror===mId?' is-active':''}`,envNodeText(mLbl))
      mb.type='button'
      mb.title=envNodeText(mTip)
      mb.addEventListener('click',async()=>{
        await load('node.configure',{downloadMirror:mId})
        showToast(envNodeText('toast.saved'))
      })
      mirrorRow.append(mb)
    }
    portCard.append(mirrorRow)

    const portActs=el(doc,'div','envnode-action-row')
    const targetVer=snap.portable?.targetVersion||''
    const installBtn=el(doc,'button','envnode-btn is-primary')
    installBtn.type='button'
    const provisioning=state.installing||snap.provisioning?.active===true
    installBtn.disabled=state.canceling||!snap.portable?.supported
    installBtn.title=provisioning
      ?envNodeText('portable.cancelTip')
      :envNodeText(snap.portable?.installed?'portable.reinstallBtnTip':'portable.installBtnTip',{version:targetVer})
    installBtn.append(
      icon(doc,'download'),
      el(
        doc,
        'span',
        undefined,
        provisioning
          ?envNodeText('portable.cancelBtn')
          :envNodeText(snap.portable?.installed?'portable.reinstallBtn':'portable.installBtn',{version:targetVer}),
      ),
    )
    installBtn.addEventListener('click',async()=>{
      if(provisioning){
        state.canceling=true
        render()
        try{
          const nextSnap=await callWorker('node.cancelInstall',{})
          if(!disposed){
            state.snap=nextSnap
            showToast(envNodeText('portable.canceled'))
          }
        }catch(err){
          if(!disposed)state.error=String(err?.message||err)
        }finally{
          state.canceling=false
          if(!disposed)render()
        }
        return
      }
      state.installing=true
      host.setBusy?.(true)
      render()
      try{
        const nextSnap=await callWorker('node.installPortable',{})
        if(!disposed){
          state.snap=nextSnap
          showToast(envNodeText('toast.portableInstalled',{version:nextSnap.portable?.version||targetVer}))
        }
      }catch(err){
        if(!disposed&&!state.canceling)state.error=String(err?.message||err)
      }finally{
        state.installing=false
        host.setBusy?.(false)
        if(!disposed)render()
      }
    })

    const removeBtn=el(doc,'button','envnode-btn is-danger')
    removeBtn.type='button'
    removeBtn.disabled=provisioning||!(snap.portable?.installed||snap.builtin?.npmInstalled)
    removeBtn.title=!(snap.portable?.installed||snap.builtin?.npmInstalled)
      ?envNodeText('portable.removeDisabledTip')
      :envNodeText('portable.removeBtnTip')
    removeBtn.append(icon(doc,'trash'),el(doc,'span',undefined,envNodeText('portable.removeBtn')))
    removeBtn.addEventListener('click',async()=>{
      await load('node.removePortable',{})
      showToast(envNodeText('toast.portableRemoved'))
    })

    portActs.append(installBtn,removeBtn)
    portCard.append(portActs)
    bodyWrap.append(portCard)

    // 4. npm Registry Mirror Card
    const regCard=el(doc,'section','envnode-card')
    regCard.append(
      el(doc,'h3','envnode-card-title',envNodeText('registry.heading')),
      el(doc,'p','envnode-card-desc',envNodeText('registry.desc')),
    )
    const regSeg=el(doc,'div','envnode-seg-row')
    for(const [rId,rLbl,rTip] of [
      ['npmmirror','registry.npmmirror','registry.npmmirrorTip'],
      ['huawei','registry.huawei','registry.huaweiTip'],
      ['tencent','registry.tencent','registry.tencentTip'],
      ['official','registry.official','registry.officialTip'],
      ['custom','registry.custom','registry.customTip'],
    ]){
      const rb=el(doc,'button',`envnode-seg-btn${snap.config?.registryPreset===rId?' is-active':''}`,envNodeText(rLbl))
      rb.type='button'
      rb.title=envNodeText(rTip)
      rb.addEventListener('click',async()=>{
        await load('node.configure',{registryPreset:rId})
        showToast(envNodeText('toast.saved'))
      })
      regSeg.append(rb)
    }
    regCard.append(regSeg)
    if(snap.config?.registryPreset==='custom'){
      const cRow=el(doc,'div','envnode-input-row')
      const cIn=el(doc,'input','envnode-input')
      cIn.type='url'
      cIn.value=state.customRegistryDraft
      cIn.placeholder=envNodeText('registry.customPlaceholder')
      cIn.title=envNodeText('registry.customInputTip')
      cIn.addEventListener('input',()=>{state.customRegistryDraft=cIn.value})
      const cSave=el(doc,'button','envnode-btn is-primary',envNodeText('registry.saveCustom'))
      cSave.type='button'
      cSave.title=envNodeText('registry.saveCustomTip')
      cSave.addEventListener('click',async()=>{
        await load('node.configure',{registryPreset:'custom',customRegistryUrl:state.customRegistryDraft})
        showToast(envNodeText('toast.saved'))
      })
      cRow.append(cIn,cSave)
      regCard.append(cRow)
    }
    bodyWrap.append(regCard)

    // 5. Detected System Candidates Card
    const candCard=el(doc,'section','envnode-card')
    candCard.append(el(doc,'h3','envnode-card-title',envNodeText('candidates.heading')))
    const cands=snap.systemCandidates||[]
    if(cands.length===0){
      candCard.append(el(doc,'p','envnode-card-desc',envNodeText('candidates.empty')))
    }else{
      const list=el(doc,'div','envnode-cand-list')
      for(const c of cands){
        const row=el(doc,'div','envnode-cand-row')
        const info=el(doc,'div','envnode-cand-info')
        info.append(
          el(doc,'strong',undefined,`${c.nodeVersion}${c.npmVersion?` · npm ${c.npmVersion}`:''}`),
          el(doc,'code','envnode-cand-path',c.nodePath),
        )
        const pickBtn=el(doc,'button','envnode-mini-btn',envNodeText('candidates.useThis'))
        pickBtn.type='button'
        pickBtn.title=envNodeText('candidates.useThisTip',{path:c.binDir})
        pickBtn.addEventListener('click',async()=>{
          await load('node.configure',{preferredSource:'custom',customNodeDir:c.binDir})
          showToast(envNodeText('toast.saved'))
        })
        row.append(info,pickBtn)
        list.append(row)
      }
      candCard.append(list)
    }
    bodyWrap.append(candCard)
  }

  const unsubLocale=subscribeEnvNodeLocale(()=>render())
  await load('node.describe',{})

  return ()=>{
    disposed=true
    hideTip()
    clearTimeout(toastTimer)
    clearTimeout(provPollTimer)
    unsubLocale()
  }
}
