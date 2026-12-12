import {envPythonText,subscribeEnvPythonLocale} from './index.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS={
  refresh:['M20 11a8 8 0 1 0-2.3 5.7','M20 4v7h-7'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
  download:['M12 4v11','m7.5 10.5 4.5 4.5 4.5-4.5','M4 19h16'],
  copy:['M9 9h10v10H9z','M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  trash:['M4 7h16','M9 7V4h6v3','M6.5 7l1 12.5h9L17.5 7'],
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='envpy-icon'){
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

function extractErrorMessage(err){
  return String(err?.message||err||'')
    .replace(/^(?:Error:\s*)?Error invoking remote method '[^']+':\s*/i,'')
    .replace(/^Error:\s*/i,'')
    .trim()
}

export async function mountPluginView(root,host){
  const doc=root.ownerDocument
  let disposed=false
  let toastTimer=null
  let tipTimer=null
  let provPollTimer=null
  let activeTipTarget=null
  let pointerInside=false
  let lastPointerX=-1
  let lastPointerY=-1

  const state={
    snap:null,
    loading:false,
    installing:false,
    canceling:false,
    error:'',
    toast:'',
    customPythonDraft:'',
    customIndexDraft:'',
  }

  const shell=el(doc,'section','envpy-shell')
  shell.setAttribute('aria-label',envPythonText('ui.aria'))
  const bodyWrap=el(doc,'div','envpy-body')
  const toastEl=el(doc,'div','envpy-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  const tooltipEl=el(doc,'div','envpy-tooltip-bubble')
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

  function openTipNow(candidate,txt){
    const r=candidate.getBoundingClientRect()
    const vw=doc.defaultView?.innerWidth||800
    const vh=doc.defaultView?.innerHeight||600
    const cx=r.left+r.width/2
    tooltipEl.classList.toggle('is-align-left',cx<180)
    tooltipEl.classList.toggle('is-align-right',vw-cx<180&&cx>=180)
    tooltipEl.classList.toggle('is-above',vh-r.bottom<72)
    candidate.setAttribute('data-tip-anchor','1')
    tooltipEl.textContent=txt
    tooltipEl.hidden=false
  }

  function scheduleTip(candidate,delayMs=170){
    if(!candidate||candidate===activeTipTarget)return
    hideTip()
    const txt=candidate.getAttribute('title')||candidate.getAttribute('data-held-title')||''
    if(!txt.trim())return
    activeTipTarget=candidate
    candidate.setAttribute('data-held-title',txt)
    candidate.removeAttribute('title')
    if(delayMs<=0){
      openTipNow(candidate,txt)
      return
    }
    tipTimer=setTimeout(()=>{
      if(disposed||!activeTipTarget||!activeTipTarget.isConnected)return
      openTipNow(activeTipTarget,txt)
    },delayMs)
  }

  function onPointerTrack(ev){
    pointerInside=true
    lastPointerX=ev.clientX
    lastPointerY=ev.clientY
    const hit=ev.target?.closest?.('[title],[data-held-title]')
    if(hit&&shell.contains(hit))scheduleTip(hit,170)
    else hideTip()
  }

  shell.addEventListener('pointerover',onPointerTrack)
  shell.addEventListener('pointermove',onPointerTrack)
  shell.addEventListener('pointerleave',()=>{
    pointerInside=false
    lastPointerX=-1
    lastPointerY=-1
    hideTip()
  })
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
        const next=await callWorker('python.describe',{})
        if(disposed)return
        const wasActive=Boolean(state.snap?.provisioning?.active)
        state.snap=next
        render()
        if(wasActive&&!next?.provisioning?.active&&next?.ready&&!next.provisioning?.lastError&&!state.canceling){
          showToast(envPythonText('toast.portableInstalled',{
            version:`Python ${next.pythonVersion} · uv ${next.uvVersion}`,
          }))
        }
        syncProvisioningWatch()
      }catch{}
    },1200)
  }

  async function load(method='python.describe',params={}){
    state.loading=true
    state.error=''
    render()
    try{
      const snap=await callWorker(method,params)
      if(disposed)return
      state.snap=snap
      state.customPythonDraft=snap?.config?.customPythonDir||''
      state.customIndexDraft=snap?.config?.customIndexUrl||''
    }catch(err){
      if(!disposed)state.error=envPythonText('err.loadFailed',{reason:extractErrorMessage(err)})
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
    const wasTipOpen=!tooltipEl.hidden&&Boolean(activeTipTarget)
    hideTip()
    bodyWrap.replaceChildren()

    const head=el(doc,'header','envpy-head')
    const headLeft=el(doc,'div','envpy-head-copy')
    headLeft.append(
      el(doc,'span','envpy-eyebrow',envPythonText('ui.eyebrow')),
      el(doc,'h2','envpy-title',envPythonText('ui.title')),
      el(doc,'p','envpy-sub',envPythonText('ui.subtitle')),
    )
    const headActions=el(doc,'div','envpy-head-actions')

    const verifyBtn=el(doc,'button','envpy-btn')
    verifyBtn.type='button'
    verifyBtn.disabled=state.loading||state.installing||!state.snap?.pythonReady
    verifyBtn.title=!state.snap?.pythonReady?envPythonText('err.toolchainMissing'):envPythonText('ui.verifyBtnTip')
    verifyBtn.append(icon(doc,'check'),el(doc,'span',undefined,envPythonText('ui.verifyBtn')))
    verifyBtn.addEventListener('click',async()=>{
      try{
        const res=await callWorker('python.verify',{})
        showToast(envPythonText('toast.verifyOk',{python:res.pythonVersion,uv:res.uvVersion||'-'}))
      }catch(err){
        showToast(envPythonText('toast.verifyFail',{reason:extractErrorMessage(err)}))
      }
    })

    const rescanBtn=el(doc,'button','envpy-btn')
    rescanBtn.type='button'
    rescanBtn.disabled=state.loading||state.installing
    rescanBtn.title=envPythonText('ui.rescanTip')
    rescanBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,envPythonText('ui.rescan')))
    rescanBtn.addEventListener('click',async()=>{
      await load('python.detect',{})
      showToast(envPythonText('toast.rescanned'))
    })
    headActions.append(verifyBtn,rescanBtn)
    head.append(headLeft,headActions)
    bodyWrap.append(head)

    if(state.error){
      const errCard=el(doc,'div','envpy-alert',state.error)
      errCard.setAttribute('role','alert')
      bodyWrap.append(errCard)
    }

    const snap=state.snap
    if(!snap)return

    // 1. Hero Status Card
    const prov=snap.provisioning||{}
    const isProv=Boolean(prov.active||state.installing)
    const statusTone=isProv&&!snap.ready
      ?'provisioning'
      :(snap.ready
          ?'ready'
          :(snap.pythonReady
              ?'pythonOnly'
              :(snap.pythonVersion&&!snap.meetsMinimum?'outdated':'missing')))
    const hero=el(doc,'section',`envpy-card envpy-hero is-${statusTone}`)
    const heroTop=el(doc,'div','envpy-hero-top')

    const badge=el(doc,'span',`envpy-status-pill is-${statusTone}`,envPythonText(`status.${statusTone}`))
    badge.title=envPythonText(`status.${statusTone}Tip`)

    const srcKey=snap.activeSource||'none'
    const srcBadge=el(doc,'span','envpy-src-pill',envPythonText(`status.source.${srcKey}`))
    srcBadge.title=envPythonText(`status.source.${srcKey}Tip`)

    const targetLabel=`${snap.platform}-${snap.arch}`
    const platBadge=el(doc,'span','envpy-src-pill',envPythonText('status.platformTag',{target:targetLabel}))
    platBadge.title=envPythonText('status.platformTagTip',{target:targetLabel})

    heroTop.append(badge,srcBadge,platBadge)
    hero.append(heroTop)

    if(prov.active){
      const progressStr=prov.percent>0?`· ${prov.percent}%`:''
      const bannerKey=prov.phase==='seed'
        ?'auto.bannerSeed'
        :(prov.phase==='extracting'?'auto.bannerExtracting':'auto.bannerDownloading')
      const banner=el(doc,'div','envpy-auto-banner',envPythonText(bannerKey,{
        version:prov.targetVersion||snap.portable?.targetVersion||'',
        pyVersion:snap.portable?.targetPythonVersion||'3.12',
        mirror:prov.mirrorId||'nju',
        progress:progressStr,
      }))
      banner.title=envPythonText('auto.bannerTip')
      hero.append(banner)
    }else if(prov.lastError&&!snap.ready){
      hero.append(el(doc,'div','envpy-alert',envPythonText('auto.failedPrefix',{reason:prov.lastError})))
    }

    const grid=el(doc,'div','envpy-kv-grid')
    const mkKv=(label,val,tip)=>{
      const box=el(doc,'div','envpy-kv-item')
      box.title=tip
      box.append(el(doc,'span','envpy-kv-label',label),el(doc,'strong','envpy-kv-val',val||envPythonText('status.noneValue')))
      return box
    }
    grid.append(
      mkKv(envPythonText('status.pythonVer'),snap.pythonVersion,envPythonText('status.pythonVerTip')),
      mkKv(envPythonText('status.uvVer'),snap.uvVersion,envPythonText('status.uvVerTip')),
    )
    hero.append(grid)

    for(const [lblKey,val,rowTipKey,btnTipKey] of [
      ['status.activePath',snap.pythonPath,'status.activePathTip','status.copyPathTip'],
      ['status.uvPath',snap.uvPath,'status.uvPathTip','status.copyUvTip'],
      ['status.shimsPath',snap.toolBinDir||snap.shimsDir,'status.shimsPathTip','status.copyShimsTip'],
    ]){
      const displayVal=val||envPythonText('status.noneValue')
      const pathRow=el(doc,'div','envpy-path-bar')
      pathRow.title=envPythonText(rowTipKey,{path:displayVal})
      const pathText=el(doc,'code','envpy-path-code',displayVal)
      pathRow.append(el(doc,'span','envpy-path-label',envPythonText(lblKey)),pathText)
      if(val){
        const copyBtn=el(doc,'button','envpy-mini-btn')
        copyBtn.type='button'
        copyBtn.title=envPythonText(btnTipKey)
        copyBtn.append(icon(doc,'copy'),el(doc,'span',undefined,envPythonText('status.copyPath')))
        copyBtn.addEventListener('click',async()=>{
          await host.copyText?.(val)
          showToast(envPythonText('toast.copied'))
        })
        pathRow.append(copyBtn)
      }
      hero.append(pathRow)
    }
    bodyWrap.append(hero)

    // 2. Source Strategy Card
    const srcCard=el(doc,'section','envpy-card')
    const srcHead=el(doc,'div','envpy-card-head-inline')
    srcHead.append(el(doc,'h3','envpy-card-title',envPythonText('source.heading')))
    const autoOn=snap.config?.autoInstallMissing!==false
    const autoToggle=el(
      doc,
      'button',
      `envpy-seg-btn${autoOn?' is-active':''}`,
      envPythonText(autoOn?'auto.toggleOn':'auto.toggleOff'),
    )
    autoToggle.type='button'
    autoToggle.title=envPythonText('auto.toggleTip')
    autoToggle.addEventListener('click',async()=>{
      await load('python.configure',{autoInstallMissing:!autoOn})
      showToast(envPythonText('toast.saved'))
    })
    srcHead.append(autoToggle)
    srcCard.append(srcHead,el(doc,'p','envpy-card-desc',envPythonText('source.desc')))

    const segRow=el(doc,'div','envpy-seg-row')
    for(const [id,lblKey,tipKey] of [
      ['auto','source.auto','source.autoTip'],
      ['portable','source.portable','source.portableTip'],
      ['system','source.system','source.systemTip'],
      ['custom','source.custom','source.customTip'],
    ]){
      const b=el(doc,'button',`envpy-seg-btn${snap.config?.preferredSource===id?' is-active':''}`,envPythonText(lblKey))
      b.type='button'
      b.title=envPythonText(tipKey)
      b.addEventListener('click',async()=>{
        await load('python.configure',{preferredSource:id})
        showToast(envPythonText('toast.saved'))
      })
      segRow.append(b)
    }
    srcCard.append(segRow)

    if(snap.config?.preferredSource==='custom'){
      const customRow=el(doc,'div','envpy-input-row')
      const inp=el(doc,'input','envpy-input')
      inp.type='text'
      inp.value=state.customPythonDraft
      inp.placeholder=envPythonText('source.customPlaceholder')
      inp.title=envPythonText('source.customInputTip')
      inp.addEventListener('input',()=>{state.customPythonDraft=inp.value})
      const saveCustomBtn=el(doc,'button','envpy-btn is-primary',envPythonText('source.customSave'))
      saveCustomBtn.type='button'
      saveCustomBtn.title=envPythonText('source.customSaveTip')
      saveCustomBtn.addEventListener('click',async()=>{
        await load('python.configure',{preferredSource:'custom',customPythonDir:state.customPythonDraft})
        showToast(envPythonText('toast.saved'))
      })
      customRow.append(inp,saveCustomBtn)
      srcCard.append(customRow)
    }
    bodyWrap.append(srcCard)

    // 3. Managed Portable uv + CPython 3.12 Card
    const portCard=el(doc,'section','envpy-card')
    const portHead=el(doc,'div','envpy-card-head-inline')
    const pySuffix=snap.portable?.pythonInstalled?` · Python ${snap.portable.pythonVersion}`:''
    const portTag=el(
      doc,
      'span',
      `envpy-tag${snap.portable?.installed?' is-installed':''}`,
      snap.portable?.installed
        ?envPythonText('portable.installedTag',{version:snap.portable.version,pySuffix})
        :envPythonText('portable.notInstalledTag'),
    )
    portTag.title=envPythonText(snap.portable?.installed?'portable.installedTagTip':'portable.notInstalledTagTip')
    portHead.append(el(doc,'h3','envpy-card-title',envPythonText('portable.heading')),portTag)
    portCard.append(portHead,el(doc,'p','envpy-card-desc',envPythonText('portable.desc')))

    const mirrorRow=el(doc,'div','envpy-mirror-row')
    mirrorRow.append(el(doc,'span','envpy-mirror-label',envPythonText('portable.mirrorLabel')))
    for(const [mId,mLbl,mTip] of [
      ['nju','portable.mirror.nju','portable.mirror.njuTip'],
      ['ghfast','portable.mirror.ghfast','portable.mirror.ghfastTip'],
      ['official','portable.mirror.official','portable.mirror.officialTip'],
    ]){
      const mb=el(doc,'button',`envpy-seg-btn${snap.config?.downloadMirror===mId?' is-active':''}`,envPythonText(mLbl))
      mb.type='button'
      mb.title=envPythonText(mTip)
      mb.addEventListener('click',async()=>{
        await load('python.configure',{downloadMirror:mId})
        showToast(envPythonText('toast.saved'))
      })
      mirrorRow.append(mb)
    }
    portCard.append(mirrorRow)

    const portActs=el(doc,'div','envpy-action-row')
    const targetVer=snap.portable?.targetVersion||''
    const installBtn=el(doc,'button','envpy-btn is-primary')
    installBtn.type='button'
    const provisioning=state.installing||snap.provisioning?.active===true
    installBtn.disabled=state.canceling||!snap.portable?.supported
    installBtn.title=provisioning
      ?envPythonText('portable.cancelTip')
      :envPythonText(snap.portable?.installed?'portable.reinstallBtnTip':'portable.installBtnTip',{version:targetVer})
    installBtn.append(
      icon(doc,'download'),
      el(
        doc,
        'span',
        undefined,
        provisioning
          ?envPythonText('portable.cancelBtn')
          :envPythonText(snap.portable?.installed?'portable.reinstallBtn':'portable.installBtn',{version:targetVer}),
      ),
    )
    installBtn.addEventListener('click',async()=>{
      if(provisioning){
        state.canceling=true
        render()
        try{
          const nextSnap=await callWorker('python.cancelInstall',{})
          if(!disposed){
            state.snap=nextSnap
            showToast(envPythonText('portable.canceled'))
          }
        }catch(err){
          if(!disposed)state.error=extractErrorMessage(err)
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
        const needPortablePy=!snap.pythonReady||snap.config?.preferredSource==='portable'
        const nextSnap=await callWorker('python.installPortable',{installPython:needPortablePy})
        if(!disposed){
          state.snap=nextSnap
          showToast(envPythonText('toast.portableInstalled',{
            version:`Python ${nextSnap.pythonVersion||nextSnap.portable?.pythonVersion||'3.12'} · uv ${nextSnap.uvVersion||targetVer}`,
          }))
        }
      }catch(err){
        if(!disposed&&!state.canceling)state.error=extractErrorMessage(err)
      }finally{
        state.installing=false
        host.setBusy?.(false)
        if(!disposed)render()
      }
    })

    const removeBtn=el(doc,'button','envpy-btn is-danger')
    removeBtn.type='button'
    removeBtn.disabled=provisioning||!(snap.portable?.uvInstalled||snap.portable?.pythonInstalled)
    removeBtn.title=!(snap.portable?.uvInstalled||snap.portable?.pythonInstalled)
      ?envPythonText('portable.removeDisabledTip')
      :envPythonText('portable.removeBtnTip')
    removeBtn.append(icon(doc,'trash'),el(doc,'span',undefined,envPythonText('portable.removeBtn')))
    removeBtn.addEventListener('click',async()=>{
      await load('python.removePortable',{})
      showToast(envPythonText('toast.portableRemoved'))
    })

    portActs.append(installBtn)
    if(provisioning){
      const grantBtn=el(doc,'button','envpy-btn')
      grantBtn.type='button'
      grantBtn.disabled=Boolean(state.canceling)
      grantBtn.title=envPythonText('portable.grantCancelTip')
      grantBtn.append(icon(doc,'copy'),el(doc,'span',undefined,envPythonText('portable.grantCancelBtn')))
      grantBtn.addEventListener('click',async()=>{
        try{
          const page=await callWorker('tasks.v1.list',{limit:4})
          const active=(page?.items||[]).find(it=>it.state==='running')
          if(!active){
            showToast(envPythonText('portable.grantNone'))
            return
          }
          const grant=await callWorker('tasks.v1.authorizeCancel',{
            id:active.id,
            revision:active.revision,
            audience:'shiqi.resources',
          })
          if(grant?.token){
            await host.copyText?.(grant.token)
            showToast(envPythonText('portable.grantCopied'))
          }
        }catch(err){
          if(!disposed)showToast(extractErrorMessage(err))
        }
      })
      portActs.append(grantBtn)
    }
    portActs.append(removeBtn)
    portCard.append(portActs)
    bodyWrap.append(portCard)

    // 4. PyPI Index Mirror Card
    const pypiCard=el(doc,'section','envpy-card')
    pypiCard.append(
      el(doc,'h3','envpy-card-title',envPythonText('pypi.heading')),
      el(doc,'p','envpy-card-desc',envPythonText('pypi.desc')),
    )
    const pypiSeg=el(doc,'div','envpy-seg-row')
    for(const [pId,pLbl,pTip] of [
      ['tuna','pypi.tuna','pypi.tunaTip'],
      ['aliyun','pypi.aliyun','pypi.aliyunTip'],
      ['tencent','pypi.tencent','pypi.tencentTip'],
      ['huawei','pypi.huawei','pypi.huaweiTip'],
      ['official','pypi.official','pypi.officialTip'],
      ['custom','pypi.custom','pypi.customTip'],
    ]){
      const pb=el(doc,'button',`envpy-seg-btn${snap.config?.indexPreset===pId?' is-active':''}`,envPythonText(pLbl))
      pb.type='button'
      pb.title=envPythonText(pTip)
      pb.addEventListener('click',async()=>{
        await load('python.configure',{indexPreset:pId})
        showToast(envPythonText('toast.saved'))
      })
      pypiSeg.append(pb)
    }
    pypiCard.append(pypiSeg)
    if(snap.config?.indexPreset==='custom'){
      const cRow=el(doc,'div','envpy-input-row')
      const cIn=el(doc,'input','envpy-input')
      cIn.type='url'
      cIn.value=state.customIndexDraft
      cIn.placeholder=envPythonText('pypi.customPlaceholder')
      cIn.title=envPythonText('pypi.customInputTip')
      cIn.addEventListener('input',()=>{state.customIndexDraft=cIn.value})
      const cSave=el(doc,'button','envpy-btn is-primary',envPythonText('pypi.saveCustom'))
      cSave.type='button'
      cSave.title=envPythonText('pypi.saveCustomTip')
      cSave.addEventListener('click',async()=>{
        await load('python.configure',{indexPreset:'custom',customIndexUrl:state.customIndexDraft})
        showToast(envPythonText('toast.saved'))
      })
      cRow.append(cIn,cSave)
      pypiCard.append(cRow)
    }
    bodyWrap.append(pypiCard)

    // 5. Detected System Python Candidates Card
    const candCard=el(doc,'section','envpy-card')
    candCard.append(el(doc,'h3','envpy-card-title',envPythonText('candidates.heading')))
    const cands=snap.systemCandidates||[]
    if(cands.length===0){
      candCard.append(el(doc,'p','envpy-card-desc',envPythonText('candidates.empty')))
    }else{
      const list=el(doc,'div','envpy-cand-list')
      for(const c of cands){
        const row=el(doc,'div','envpy-cand-row')
        row.title=envPythonText('candidates.rowTip',{ver:`Python ${c.pythonVersion}`,path:c.pythonPath})
        const info=el(doc,'div','envpy-cand-info')
        info.append(
          el(doc,'strong',undefined,`Python ${c.pythonVersion}`),
          el(doc,'code','envpy-cand-path',c.pythonPath),
        )
        const pickBtn=el(doc,'button','envpy-mini-btn',envPythonText('candidates.useThis'))
        pickBtn.type='button'
        pickBtn.title=envPythonText('candidates.useThisTip',{path:c.binDir})
        pickBtn.addEventListener('click',async()=>{
          await load('python.configure',{preferredSource:'custom',customPythonDir:c.binDir})
          showToast(envPythonText('toast.saved'))
        })
        row.append(info,pickBtn)
        list.append(row)
      }
      candCard.append(list)
    }
    bodyWrap.append(candCard)

    if(wasTipOpen&&pointerInside&&lastPointerX>=0&&lastPointerY>=0){
      const hit=doc.elementFromPoint(lastPointerX,lastPointerY)?.closest?.('[title],[data-held-title]')
      if(hit&&shell.contains(hit))scheduleTip(hit,0)
    }
  }

  const unsubLocale=subscribeEnvPythonLocale(()=>render())
  await load('python.describe',{})

  return ()=>{
    disposed=true
    hideTip()
    clearTimeout(toastTimer)
    clearTimeout(provPollTimer)
    unsubLocale()
  }
}

export default mountPluginView
