import {envGitText,subscribeEnvGitLocale} from './index.mjs'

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

function icon(doc,name,className='envgit-icon'){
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
    customRootDraft:'',
  }

  const shell=el(doc,'section','envgit-shell')
  shell.setAttribute('aria-label',envGitText('ui.aria'))
  const bodyWrap=el(doc,'div','envgit-body')
  const toastEl=el(doc,'div','envgit-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  const tooltipEl=el(doc,'div','envgit-tooltip-bubble')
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
    toastEl.textContent=msg
    toastEl.hidden=!msg
    if(msg&&host.surface==='settings')void host.notify?.(msg)?.catch?.(()=>{})
    clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>{toastEl.hidden=true},2600)
  }

  function syncProvisioningWatch(){
    clearTimeout(provPollTimer)
    provPollTimer=null
    if(disposed||!state.snap?.provisioning?.active)return
    provPollTimer=setTimeout(async()=>{
      if(disposed)return
      try{
        const next=await host.callSelf('gitenv.describe',{})
        if(disposed)return
        const wasActive=Boolean(state.snap?.provisioning?.active)
        state.snap=next
        render()
        if(wasActive&&!next?.provisioning?.active&&next?.ready&&!next.provisioning?.lastError&&!state.canceling){
          showToast(envGitText('toast.portableInstalled',{version:next.gitVersion||next.portable?.version||''}))
        }
        syncProvisioningWatch()
      }catch{}
    },1200)
  }

  async function load(method='gitenv.describe',params={}){
    state.loading=true
    state.error=''
    render()
    try{
      const snap=await host.callSelf(method,params)
      if(disposed)return
      state.snap=snap
      state.customRootDraft=snap?.config?.customGitRoot||''
    }catch(err){
      if(!disposed)state.error=envGitText('err.loadFailed',{reason:String(err?.message||err)})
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

    const head=el(doc,'header','envgit-head')
    const headLeft=el(doc,'div','envgit-head-copy')
    headLeft.append(
      el(doc,'span','envgit-eyebrow',envGitText('ui.eyebrow')),
      el(doc,'h2','envgit-title',envGitText('ui.title')),
      el(doc,'p','envgit-sub',envGitText('ui.subtitle')),
    )
    const headActs=el(doc,'div','envgit-head-actions')
    const verifyBtn=el(doc,'button','envgit-btn')
    verifyBtn.type='button'
    verifyBtn.disabled=state.loading||state.installing||!state.snap?.ready
    verifyBtn.title=!state.snap?.ready?envGitText('err.gitMissing'):envGitText('ui.verifyBtnTip')
    verifyBtn.append(icon(doc,'check'),el(doc,'span',undefined,envGitText('ui.verifyBtn')))
    verifyBtn.addEventListener('click',async()=>{
      try{
        const res=await host.callSelf('gitenv.verify',{})
        showToast(envGitText('toast.verifyOk',{
          git:res.gitVersion,
          bash:res.bashReady?envGitText('status.bashReady'):envGitText('status.bashMissing'),
        }))
      }catch(err){
        showToast(envGitText('toast.verifyFail',{reason:String(err?.message||err)}))
      }
    })

    const rescanBtn=el(doc,'button','envgit-btn')
    rescanBtn.type='button'
    rescanBtn.disabled=state.loading||state.installing
    rescanBtn.title=envGitText('ui.rescanTip')
    rescanBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,envGitText('ui.rescan')))
    rescanBtn.addEventListener('click',async()=>{
      await load('gitenv.detect',{})
      showToast(envGitText('toast.rescanned'))
    })
    headActs.append(verifyBtn,rescanBtn)
    head.append(headLeft,headActs)
    bodyWrap.append(head)

    if(state.error){
      const errBox=el(doc,'div','envgit-alert',state.error)
      errBox.setAttribute('role','alert')
      bodyWrap.append(errBox)
    }

    const snap=state.snap
    if(!snap)return

    // 1. Hero Status Card
    const prov=snap.provisioning||{}
    const isProv=Boolean(prov.active||state.installing)
    const tone=isProv&&!snap.ready
      ?'provisioning'
      :(!snap.ready
          ?'missing'
          :(snap.meetsMinimum===false?'outdated':(snap.bashReady?'ready':'gitOnly')))
    const hero=el(doc,'section',`envgit-card envgit-hero is-${tone==='ready'||tone==='provisioning'?'ready':'warn'}`)
    const heroTop=el(doc,'div','envgit-hero-top')
    heroTop.append(
      el(doc,'span',`envgit-status-pill is-${tone==='ready'||tone==='provisioning'?'ready':'warn'}`,envGitText(`status.${tone}`)),
      el(doc,'span','envgit-src-pill',envGitText(`status.source.${snap.activeSource||'none'}`)),
      el(doc,'span','envgit-src-pill',envGitText('status.platformTag',{target:`${snap.platform}-${snap.arch}`})),
    )
    hero.append(heroTop)

    if(prov.active){
      const progressStr=prov.percent>0?`· ${prov.percent}%`:''
      const bannerKey=prov.phase==='seed'
        ?'auto.bannerSeed'
        :(prov.phase==='extracting'?'auto.bannerExtracting':'auto.bannerDownloading')
      hero.append(el(doc,'div','envgit-auto-banner',envGitText(bannerKey,{
        version:prov.targetVersion||snap.portable?.targetVersion||'',
        mirror:prov.mirrorId||'github',
        progress:progressStr,
      })))
    }else if(prov.lastError&&!snap.ready){
      hero.append(el(doc,'div','envgit-alert',envGitText('auto.failedPrefix',{reason:prov.lastError})))
    }

    const grid=el(doc,'div','envgit-kv-grid')
    const mkKv=(lbl,val)=>{
      const box=el(doc,'div','envgit-kv-item')
      box.append(el(doc,'span','envgit-kv-label',lbl),el(doc,'strong','envgit-kv-val',val||envGitText('status.noneValue')))
      return box
    }
    grid.append(
      mkKv(envGitText('status.gitVer'),snap.gitVersion),
      mkKv(envGitText('status.bashState'),snap.bashReady?envGitText('status.bashReady'):envGitText('status.bashMissing')),
    )
    hero.append(grid)

    for(const [lblKey,val,tipKey] of [
      ['status.gitPath',snap.gitPath,'status.copyGitTip'],
      ['status.bashPath',snap.bashPath,'status.copyBashTip'],
      ['status.shimsPath',snap.shimsDir,'status.copyShimsTip'],
    ]){
      const pRow=el(doc,'div','envgit-path-bar')
      pRow.append(
        el(doc,'span','envgit-path-label',envGitText(lblKey)),
        el(doc,'code','envgit-path-code',val||envGitText('status.noneValue')),
      )
      if(val){
        const cBtn=el(doc,'button','envgit-mini-btn')
        cBtn.type='button'
        cBtn.title=envGitText(tipKey)
        cBtn.append(icon(doc,'copy'),el(doc,'span',undefined,envGitText('status.copyPath')))
        cBtn.addEventListener('click',async()=>{
          await host.copyText?.(val)
          showToast(envGitText('toast.copied'))
        })
        pRow.append(cBtn)
      }
      hero.append(pRow)
    }
    bodyWrap.append(hero)

    // 2. Source Strategy Card
    const srcCard=el(doc,'section','envgit-card')
    const srcHead=el(doc,'div','envgit-card-head-inline')
    srcHead.append(el(doc,'h3','envgit-card-title',envGitText('source.heading')))
    const autoOn=snap.config?.autoInstallMissing!==false
    const autoToggle=el(
      doc,
      'button',
      `envgit-seg-btn${autoOn?' is-active':''}`,
      envGitText(autoOn?'auto.toggleOn':'auto.toggleOff'),
    )
    autoToggle.type='button'
    autoToggle.title=envGitText('auto.toggleTip')
    autoToggle.addEventListener('click',async()=>{
      await load('gitenv.configure',{autoInstallMissing:!autoOn})
      showToast(envGitText('toast.saved'))
    })
    srcHead.append(autoToggle)
    srcCard.append(
      srcHead,
      el(doc,'p','envgit-card-desc',envGitText('source.desc')),
    )
    const segRow=el(doc,'div','envgit-seg-row')
    for(const [id,lblKey,tipKey] of [
      ['auto','source.auto','source.autoTip'],
      ['portable','source.portable','source.portableTip'],
      ['system','source.system','source.systemTip'],
      ['custom','source.custom','source.customTip'],
    ]){
      const b=el(doc,'button',`envgit-seg-btn${snap.config?.preferredSource===id?' is-active':''}`,envGitText(lblKey))
      b.type='button'
      b.title=envGitText(tipKey)
      b.addEventListener('click',async()=>{
        await load('gitenv.configure',{preferredSource:id})
        showToast(envGitText('toast.saved'))
      })
      segRow.append(b)
    }
    srcCard.append(segRow)

    if(snap.config?.preferredSource==='custom'){
      const cRow=el(doc,'div','envgit-input-row')
      const inp=el(doc,'input','envgit-input')
      inp.type='text'
      inp.value=state.customRootDraft
      inp.placeholder=envGitText('source.customPlaceholder')
      inp.title=envGitText('source.customInputTip')
      inp.addEventListener('input',()=>{state.customRootDraft=inp.value})
      const saveBtn=el(doc,'button','envgit-btn is-primary',envGitText('source.customSave'))
      saveBtn.type='button'
      saveBtn.title=envGitText('source.customSaveTip')
      saveBtn.addEventListener('click',async()=>{
        await load('gitenv.configure',{preferredSource:'custom',customGitRoot:state.customRootDraft})
        showToast(envGitText('toast.saved'))
      })
      cRow.append(inp,saveBtn)
      srcCard.append(cRow)
    }
    bodyWrap.append(srcCard)

    // 3. PortableGit Card
    const portCard=el(doc,'section','envgit-card')
    const portHead=el(doc,'div','envgit-card-head-inline')
    portHead.append(
      el(doc,'h3','envgit-card-title',envGitText('portable.heading')),
      el(
        doc,
        'span',
        `envgit-tag${snap.portable?.installed?' is-installed':''}`,
        snap.portable?.installed
          ?envGitText('portable.installedTag',{version:snap.portable.version})
          :envGitText('portable.notInstalledTag'),
      ),
    )
    portCard.append(portHead,el(doc,'p','envgit-card-desc',envGitText('portable.desc')))

    const mirrorRow=el(doc,'div','envgit-mirror-row')
    mirrorRow.append(el(doc,'span','envgit-mirror-label',envGitText('portable.mirrorLabel')))
    for(const [mId,mLbl,mTip] of [
      ['npmmirror','portable.mirror.npmmirror','portable.mirror.npmmirrorTip'],
      ['huawei','portable.mirror.huawei','portable.mirror.huaweiTip'],
      ['nju','portable.mirror.nju','portable.mirror.njuTip'],
      ['github','portable.mirror.github','portable.mirror.githubTip'],
    ]){
      const mb=el(doc,'button',`envgit-seg-btn${snap.config?.downloadMirror===mId?' is-active':''}`,envGitText(mLbl))
      mb.type='button'
      mb.title=envGitText(mTip)
      mb.addEventListener('click',async()=>{
        await load('gitenv.configure',{downloadMirror:mId})
        showToast(envGitText('toast.saved'))
      })
      mirrorRow.append(mb)
    }
    portCard.append(mirrorRow)

    const portActs=el(doc,'div','envgit-action-row')
    const targetVer=snap.portable?.targetVersion||'2.56.1'
    const installBtn=el(doc,'button','envgit-btn is-primary')
    installBtn.type='button'
    const provisioning=state.installing||snap.provisioning?.active===true
    installBtn.disabled=state.canceling||!snap.portable?.supported
    installBtn.title=provisioning
      ?envGitText('portable.cancelTip')
      :envGitText(snap.portable?.installed?'portable.reinstallBtnTip':'portable.installBtnTip',{version:targetVer})
    installBtn.append(
      icon(doc,'download'),
      el(
        doc,
        'span',
        undefined,
        provisioning
          ?envGitText('portable.cancelBtn')
          :envGitText(snap.portable?.installed?'portable.reinstallBtn':'portable.installBtn',{version:targetVer}),
      ),
    )
    installBtn.addEventListener('click',async()=>{
      if(provisioning){
        state.canceling=true
        render()
        try{
          const nextSnap=await host.callSelf('gitenv.cancelInstall',{})
          if(!disposed){
            state.snap=nextSnap
            showToast(envGitText('portable.canceled'))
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
        const nextSnap=await host.callSelf('gitenv.installPortable',{})
        if(!disposed){
          state.snap=nextSnap
          showToast(envGitText('toast.portableInstalled',{version:nextSnap.portable?.version||targetVer}))
        }
      }catch(err){
        if(!disposed&&!state.canceling)state.error=String(err?.message||err)
      }finally{
        state.installing=false
        host.setBusy?.(false)
        if(!disposed)render()
      }
    })

    const removeBtn=el(doc,'button','envgit-btn is-danger')
    removeBtn.type='button'
    removeBtn.disabled=provisioning||!(snap.portable?.installed||snap.builtin?.npmInstalled)
    removeBtn.title=!snap.portable?.installed?envGitText('portable.removeDisabledTip'):envGitText('portable.removeBtnTip')
    removeBtn.append(icon(doc,'trash'),el(doc,'span',undefined,envGitText('portable.removeBtn')))
    removeBtn.addEventListener('click',async()=>{
      await load('gitenv.removePortable',{})
      showToast(envGitText('toast.portableRemoved'))
    })
    portActs.append(installBtn,removeBtn)
    portCard.append(portActs)
    bodyWrap.append(portCard)

    // 4. System Candidates Card
    const candCard=el(doc,'section','envgit-card')
    candCard.append(el(doc,'h3','envgit-card-title',envGitText('candidates.heading')))
    const cands=snap.systemCandidates||[]
    if(cands.length===0){
      candCard.append(el(doc,'p','envgit-card-desc',envGitText('candidates.empty')))
    }else{
      const list=el(doc,'div','envgit-cand-list')
      for(const c of cands){
        const row=el(doc,'div','envgit-cand-row')
        const info=el(doc,'div','envgit-cand-info')
        info.append(
          el(doc,'strong',undefined,`Git ${c.gitVersion} · ${c.bashReady?envGitText('status.bashReady'):envGitText('status.bashMissing')}`),
          el(doc,'code','envgit-cand-path',c.gitPath),
        )
        const pickBtn=el(doc,'button','envgit-mini-btn',envGitText('candidates.useThis'))
        pickBtn.type='button'
        pickBtn.title=envGitText('candidates.useThisTip',{path:c.rootDir})
        pickBtn.addEventListener('click',async()=>{
          await load('gitenv.configure',{preferredSource:'custom',customGitRoot:c.rootDir})
          showToast(envGitText('toast.saved'))
        })
        row.append(info,pickBtn)
        list.append(row)
      }
      candCard.append(list)
    }
    bodyWrap.append(candCard)
  }

  const unsubLocale=subscribeEnvGitLocale(()=>render())
  await load('gitenv.describe',{})

  return ()=>{
    disposed=true
    hideTip()
    clearTimeout(toastTimer)
    clearTimeout(provPollTimer)
    unsubLocale()
  }
}
