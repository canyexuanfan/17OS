import {agentHubText,subscribeAgentHubLocale} from './index.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS={
  refresh:['M20 11a8 8 0 1 0-2.3 5.7','M20 4v7h-7'],
  plus:['M12 5v14','M5 12h14'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
  download:['M12 4v11','m7.5 10.5 4.5 4.5 4.5-4.5','M4 19h16'],
  copy:['M9 9h10v10H9z','M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  terminal:['m5 8 5 4-5 4','M12 16h7'],
  search:['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z','m20 20-4.2-4.2'],
  trash:['M4 7h16','M9 7V4h6v3','M6.5 7l1 12.5h9L17.5 7'],
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='ahub-icon'){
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
  let activeTipTarget=null

  const state={
    snap:null,
    loading:false,
    error:'',
    filter:'all', // 'all' | 'ready' | 'installable' | 'cn' | 'global'
    query:'',
    showCustomForm:false,
    customDraft:{
      name:'',
      command:'',
      argsTemplate:'-p {prompt}',
      models:'',
    },
    expandedKeys:new Set(),
    installingKeys:new Set(),
    installingEnvPkgs:new Set(),
    draftsByKey:{},
  }

  const shell=el(doc,'section','ahub-shell')
  shell.setAttribute('aria-label',agentHubText('ui.aria'))
  const bodyWrap=el(doc,'div','ahub-body')
  const toastEl=el(doc,'div','ahub-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  const tooltipEl=el(doc,'div','ahub-tooltip-bubble')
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
      const vw=doc.defaultView?.innerWidth||860
      const vh=doc.defaultView?.innerHeight||640
      const cx=r.left+r.width/2
      tooltipEl.classList.toggle('is-align-left',cx<190)
      tooltipEl.classList.toggle('is-align-right',vw-cx<190&&cx>=190)
      tooltipEl.classList.toggle('is-above',vh-r.bottom<76)
      activeTipTarget.setAttribute('data-tip-anchor','1')
      tooltipEl.textContent=txt
      tooltipEl.hidden=false
    },160)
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
    toastTimer=setTimeout(()=>{
      toastEl.hidden=true
    },2600)
  }

  async function callWorker(method,params={}){
    return host.callSelf(method,params)
  }

  function ensureDraftForAgent(item){
    if(!state.draftsByKey[item.key]){
      state.draftsByKey[item.key]={
        customCommand:item.override?.customCommand||'',
        extraArgs:item.override?.extraArgs||'',
        models:item.override?.models||'',
        baseUrl:item.override?.baseUrl||'',
        apiKey:'',
      }
    }
    return state.draftsByKey[item.key]
  }

  function syncDraftsFromSnap(snap){
    for(const a of snap?.agents||[]){
      state.draftsByKey[a.key]={
        customCommand:a.override?.customCommand||'',
        extraArgs:a.override?.extraArgs||'',
        models:a.override?.models||'',
        baseUrl:a.override?.baseUrl||'',
        apiKey:'',
      }
    }
  }

  async function load(method='hub.describe',params={}){
    state.loading=true
    state.error=''
    render()
    try{
      const snap=await callWorker(method,params)
      if(disposed)return null
      state.snap=snap
      syncDraftsFromSnap(snap)
      return snap
    }catch(err){
      if(!disposed){
        state.error=agentHubText('err.loadFailed',{reason:String(err?.message||err)})
      }
      return null
    }finally{
      if(!disposed){
        state.loading=false
        render()
      }
    }
  }

  function matchesFilter(item){
    if(state.filter==='ready'&&!item.installed)return false
    if(state.filter==='installable'&&!item.canInstallManaged)return false
    if(state.filter==='cn'&&!['cn','shiqi'].includes(item.ecosystem))return false
    if(state.filter==='global'&&item.ecosystem!=='global')return false
    const q=state.query.trim().toLowerCase()
    if(!q)return true
    const hay=`${item.name} ${item.key} ${item.vendor} ${item.description} ${item.npmPackage||''} ${item.uvPackage||''} ${item.installHintCmd||''}`.toLowerCase()
    return hay.includes(q)
  }

  function renderAgentCard(item){
    const isBusy=state.loading||state.installingKeys.has(item.key)||item.installing||state.installingEnvPkgs.size>0
    const isExpanded=state.expandedKeys.has(item.key)
    const isIde=item.source==='ide'||Boolean(item.ideDetected)
    const card=el(
      doc,
      'article',
      `ahub-agent-card${item.readyInChat?' is-ready':''}${isIde?' is-ide':''}${item.isDefault?' is-default':''}`,
    )
    card.dataset.agentKey=item.key

    const top=el(doc,'div','ahub-agent-top')
    const meta=el(doc,'div','ahub-agent-meta')
    const titleRow=el(doc,'div','ahub-agent-title-row')
    titleRow.append(
      el(doc,'h4','ahub-agent-name',item.name),
      el(doc,'span','ahub-agent-vendor',item.vendor),
    )

    if(item.isDefault){
      const defPill=el(doc,'span','ahub-pill is-accent',agentHubText('badge.defaultStar'))
      defPill.title=agentHubText('badge.defaultStarTip')
      titleRow.append(defPill)
    }

    const unverified=item.installed&&!isIde&&item.verified===false
    const srcKey=isIde
      ?'badge.sourceIde'
      :(unverified
          ?'badge.sourceUnverified'
          :(item.source==='managed'
              ?'badge.sourceManaged'
              :(item.source==='custom'
                  ?'badge.sourceCustom'
                  :(item.source==='system'?'badge.sourceSystem':'badge.sourceMissing'))))
    const srcTipKey=isIde
      ?'badge.sourceIdeTip'
      :(unverified
          ?'badge.sourceUnverifiedTip'
          :(item.source==='managed'
              ?'badge.sourceManagedTip'
              :(item.source==='custom'
                  ?'badge.sourceCustomTip'
                  :(item.source==='system'?'badge.sourceSystemTip':'badge.sourceMissingTip'))))
    const srcPill=el(
      doc,
      'span',
      `ahub-pill${item.installed&&!unverified?' is-accent':(unverified?' is-warn':'')}`,
      agentHubText(srcKey,{ver:item.version||'-'}),
    )
    srcPill.title=agentHubText(srcTipKey,{path:item.executablePath||'-'})
    titleRow.append(srcPill)

    if(item.installed&&!isIde&&!item.enabledInChat){
      const disPill=el(doc,'span','ahub-pill is-warn',agentHubText('badge.disabled'))
      disPill.title=agentHubText('badge.disabledTip')
      titleRow.append(disPill)
    }

    const protoPill=el(
      doc,
      'span',
      'ahub-pill',
      agentHubText(item.structuredChat?'badge.structured':'badge.genericCli'),
    )
    protoPill.title=agentHubText(item.structuredChat?'badge.structuredTip':'badge.genericCliTip')
    titleRow.append(protoPill)

    const ecoPill=el(
      doc,
      'span',
      'ahub-pill',
      agentHubText(`badge.eco.${item.ecosystem||'global'}`),
    )
    ecoPill.title=agentHubText('badge.ecoTip')
    titleRow.append(ecoPill)

    const authPill=el(
      doc,
      'span',
      `ahub-pill${item.authState==='ready'?' is-accent':''}`,
      agentHubText(item.authState==='ready'?'badge.authReady':'badge.authOptional'),
    )
    authPill.title=agentHubText(item.authState==='ready'?'badge.authReadyTip':'badge.authOptionalTip')
    titleRow.append(authPill)

    meta.append(titleRow,el(doc,'p','ahub-agent-desc',item.description))
    const modelsLine=item.models&&item.models.length>0
      ?agentHubText('card.modelsSummary',{models:item.models.join(', ')})
      :agentHubText('card.modelsNative')
    meta.append(el(doc,'p','ahub-agent-models',modelsLine))

    // Action buttons row
    const acts=el(doc,'div','ahub-agent-actions')

    const appendManagedInstallBtn=()=>{
      if(!item.canInstallManaged)return
      const isUv=Boolean(item.uvPackage)&&!item.npmPackage
      const envSt=state.snap?.envStatus||{}
      const envOk=isUv
        ?Boolean(envSt.pythonConnected&&envSt.pythonReady)
        :Boolean(envSt.nodeConnected&&envSt.nodeReady)
      const pkgLabel=item.managedPackage||item.npmPackage||item.uvPackage
      const installingNow=state.installingKeys.has(item.key)||item.installing
      const instBtn=el(doc,'button','ahub-mini-btn is-primary')
      instBtn.type='button'
      instBtn.disabled=isBusy
      instBtn.title=installingNow
        ?agentHubText('act.installingTip')
        :(isBusy
            ?agentHubText('act.busyTip')
            :(isUv
                ?agentHubText(envOk?'act.installManagedUvTip':'act.installManagedAutoPyTip',{pkg:pkgLabel})
                :agentHubText(envOk?'act.installManagedTip':'act.installManagedAutoNodeTip',{pkg:pkgLabel})))
      instBtn.append(
        icon(doc,'download'),
        el(doc,'span',undefined,agentHubText(installingNow?'act.installing':'act.installManaged')),
      )
      instBtn.addEventListener('click',async()=>{
        state.error=''
        state.installingKeys.add(item.key)
        host.setBusy?.(true)
        render()
        try{
          const next=await callWorker('hub.installAgent',{key:item.key})
          if(!disposed&&next){
            state.snap=next
            syncDraftsFromSnap(next)
            showToast(agentHubText('toast.installed',{name:item.name}))
          }
        }catch(err){
          if(!disposed)state.error=String(err?.message||err)
        }finally{
          state.installingKeys.delete(item.key)
          host.setBusy?.(false)
          if(!disposed)render()
        }
      })
      acts.append(instBtn)
    }

    const appendCopyInstallCmdBtn=()=>{
      if(!item.installHintCmd)return
      const copyCmdBtn=el(doc,'button','ahub-mini-btn')
      copyCmdBtn.type='button'
      copyCmdBtn.disabled=isBusy
      copyCmdBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('act.copyInstallTip',{cmd:item.installHintCmd})
      copyCmdBtn.append(icon(doc,'copy'),el(doc,'span',undefined,agentHubText('act.copyInstall')))
      copyCmdBtn.addEventListener('click',async()=>{
        await host.copyText?.(item.installHintCmd)
        showToast(agentHubText('toast.copied'))
      })
      acts.append(copyCmdBtn)
    }

    if(item.installed&&!isIde){
      if(item.readyInChat&&!item.isDefault){
        const defBtn=el(doc,'button','ahub-mini-btn',agentHubText('act.setDefault'))
        defBtn.type='button'
        defBtn.disabled=isBusy
        defBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('act.setDefaultTip')
        defBtn.addEventListener('click',async()=>{
          const next=await load('hub.configure',{defaultAgentKey:item.key})
          if(next)showToast(agentHubText('toast.defaultSet',{name:item.name}))
        })
        acts.append(defBtn)
      }

      const verifyBtn=el(doc,'button','ahub-mini-btn')
      verifyBtn.type='button'
      verifyBtn.disabled=isBusy
      verifyBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('act.verifyTip')
      verifyBtn.append(icon(doc,'check'),el(doc,'span',undefined,agentHubText('act.verify')))
      verifyBtn.addEventListener('click',async()=>{
        try{
          const res=await callWorker('hub.verifyAgent',{key:item.key})
          showToast(agentHubText('toast.verifyOk',{name:res.name,ver:res.version}))
        }catch(err){
          showToast(agentHubText('toast.verifyFail',{reason:String(err?.message||err)}))
        }
      })
      acts.append(verifyBtn)

      if(item.authCommand){
        const authBtn=el(doc,'button','ahub-mini-btn')
        authBtn.type='button'
        authBtn.disabled=isBusy||unverified
        authBtn.title=unverified?srcPill.title:isBusy?agentHubText('act.busyTip'):agentHubText('act.launchAuthTip',{cmd:item.authCommand})
        authBtn.append(icon(doc,'terminal'),el(doc,'span',undefined,agentHubText('act.launchAuth')))
        authBtn.addEventListener('click',async()=>{
          try{
            await callWorker('hub.launchAuth',{key:item.key})
            showToast(agentHubText('toast.authLaunched',{name:item.name}))
          }catch(err){
            showToast(agentHubText('toast.verifyFail',{reason:String(err?.message||err)}))
          }
        })
        acts.append(authBtn)
      }

      if(unverified&&item.canInstallManaged){
        appendManagedInstallBtn()
      }

      const toggleBtn=el(
        doc,
        'button',
        'ahub-mini-btn',
        agentHubText(item.enabledInChat?'act.disableInChat':'act.enableInChat'),
      )
      toggleBtn.type='button'
      toggleBtn.disabled=isBusy
      toggleBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('act.toggleChatTip')
      toggleBtn.addEventListener('click',async()=>{
        const next=await load('hub.configureAgent',{
          key:item.key,
          patch:{enabledInChat:!item.enabledInChat},
        })
        if(next)showToast(agentHubText('toast.saved',{name:item.name}))
      })
      acts.append(toggleBtn)
    }else{
      appendManagedInstallBtn()
      appendCopyInstallCmdBtn()
    }

    const expandBtn=el(
      doc,
      'button',
      'ahub-mini-btn',
      agentHubText(isExpanded?'act.collapse':'act.expand'),
    )
    expandBtn.type='button'
    expandBtn.title=agentHubText('act.expandTip')
    expandBtn.addEventListener('click',()=>{
      if(state.expandedKeys.has(item.key))state.expandedKeys.delete(item.key)
      else state.expandedKeys.add(item.key)
      render()
    })
    acts.append(expandBtn)

    top.append(meta,acts)
    card.append(top)

    if(isExpanded){
      const draft=ensureDraftForAgent(item)
      const drawer=el(doc,'div','ahub-drawer')

      if(item.executablePath){
        const pathBar=el(doc,'div','ahub-path-bar')
        pathBar.append(
          el(doc,'span','ahub-path-label',agentHubText('cfg.activePathLabel')),
          el(doc,'code','ahub-path-code',item.executablePath),
        )
        const cpPathBtn=el(doc,'button','ahub-mini-btn')
        cpPathBtn.type='button'
        cpPathBtn.title=agentHubText('cfg.copyPathTip')
        cpPathBtn.append(icon(doc,'copy'),el(doc,'span',undefined,agentHubText('cfg.copyPath')))
        cpPathBtn.addEventListener('click',async()=>{
          await host.copyText?.(item.executablePath)
          showToast(agentHubText('toast.copied'))
        })
        pathBar.append(cpPathBtn)
        drawer.append(pathBar)
      }

      const grid=el(doc,'div','ahub-form-grid')
      const mkField=(lblKey,phKey,tipKey,fieldKey,type='text')=>{
        const wrap=el(doc,'label','ahub-field')
        wrap.append(el(doc,'span','ahub-label',agentHubText(lblKey)))
        const inp=el(doc,'input','ahub-input')
        inp.type=type
        inp.value=draft[fieldKey]||''
        inp.placeholder=agentHubText(phKey)
        inp.title=agentHubText(tipKey)
        inp.addEventListener('input',()=>{draft[fieldKey]=inp.value})
        wrap.append(inp)
        return wrap
      }

      grid.append(
        mkField('cfg.commandLabel','cfg.commandPlaceholder','cfg.commandTip','customCommand'),
        mkField('cfg.argsLabel','cfg.argsPlaceholder','cfg.argsTip','extraArgs'),
        mkField('cfg.modelsLabel','cfg.modelsPlaceholder','cfg.modelsTip','models'),
        mkField('cfg.baseUrlLabel','cfg.baseUrlPlaceholder','cfg.baseUrlTip','baseUrl'),
        mkField('cfg.apiKeyLabel','cfg.apiKeyPlaceholder','cfg.apiKeyTip','apiKey','password'),
      )
      drawer.append(grid)

      const foot=el(doc,'div','ahub-drawer-foot')
      const footLeft=el(doc,'div','ahub-drawer-foot-left')
      const footRight=el(doc,'div','ahub-drawer-foot-right')

      if(item.override?.hasApiKey){
        const clrKeyBtn=el(doc,'button','ahub-mini-btn',agentHubText('cfg.clearKey'))
        clrKeyBtn.type='button'
        clrKeyBtn.disabled=isBusy
        clrKeyBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('cfg.clearKeyTip')
        clrKeyBtn.addEventListener('click',async()=>{
          const next=await load('hub.configureAgent',{
            key:item.key,
            patch:{clearApiKey:true},
          })
          if(next)showToast(agentHubText('toast.saved',{name:item.name}))
        })
        footLeft.append(clrKeyBtn)
      }

      if(item.source==='managed'&&(item.npmPackage||item.uvPackage)){
        const unBtn=el(doc,'button','ahub-mini-btn is-danger')
        unBtn.type='button'
        unBtn.disabled=isBusy
        unBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('act.uninstallManagedTip',{pkg:item.managedPackage||item.npmPackage||item.uvPackage})
        unBtn.append(icon(doc,'trash'),el(doc,'span',undefined,agentHubText('act.uninstallManaged')))
        unBtn.addEventListener('click',async()=>{
          const next=await load('hub.uninstallAgent',{key:item.key})
          if(next)showToast(agentHubText('toast.uninstalled',{name:item.name}))
        })
        footLeft.append(unBtn)
      }

      if(item.isCustom){
        const rmCustomBtn=el(doc,'button','ahub-mini-btn is-danger')
        rmCustomBtn.type='button'
        rmCustomBtn.disabled=isBusy
        rmCustomBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('act.removeCustomTip')
        rmCustomBtn.append(icon(doc,'trash'),el(doc,'span',undefined,agentHubText('act.removeCustom')))
        rmCustomBtn.addEventListener('click',async()=>{
          state.expandedKeys.delete(item.key)
          const next=await load('hub.removeCustomAgent',{key:item.key})
          if(next)showToast(agentHubText('toast.customRemoved'))
        })
        footLeft.append(rmCustomBtn)
      }

      const saveBtn=el(doc,'button','ahub-btn is-primary',agentHubText('cfg.save'))
      saveBtn.type='button'
      saveBtn.disabled=isBusy
      saveBtn.title=isBusy?agentHubText('act.busyTip'):agentHubText('cfg.saveTip')
      saveBtn.addEventListener('click',async()=>{
        const patch={
          customCommand:draft.customCommand,
          extraArgs:draft.extraArgs,
          models:draft.models,
          baseUrl:draft.baseUrl,
        }
        if(draft.apiKey.trim())patch.apiKey=draft.apiKey.trim()
        const next=await load('hub.configureAgent',{key:item.key,patch})
        if(next)showToast(agentHubText('toast.saved',{name:item.name}))
      })
      footRight.append(saveBtn)
      foot.append(footLeft,footRight)
      drawer.append(foot)
      card.append(drawer)
    }

    return card
  }

  function render(){
    if(disposed)return
    hideTip()
    bodyWrap.replaceChildren()

    // 1. Header
    const head=el(doc,'header','ahub-head')
    const headCopy=el(doc,'div','ahub-head-copy')
    headCopy.append(
      el(doc,'span','ahub-eyebrow',agentHubText('ui.eyebrow')),
      el(doc,'h2','ahub-title',agentHubText('ui.title')),
      el(doc,'p','ahub-sub',agentHubText('ui.subtitle')),
    )
    const headActs=el(doc,'div','ahub-head-actions')

    const addCustomBtn=el(doc,'button','ahub-btn')
    addCustomBtn.type='button'
    addCustomBtn.disabled=state.loading
    addCustomBtn.title=state.loading?agentHubText('act.busyTip'):agentHubText('ui.addCustomTip')
    addCustomBtn.append(icon(doc,'plus'),el(doc,'span',undefined,agentHubText('ui.addCustom')))
    addCustomBtn.addEventListener('click',()=>{
      state.showCustomForm=!state.showCustomForm
      render()
    })

    const rescanBtn=el(doc,'button','ahub-btn is-primary')
    rescanBtn.type='button'
    rescanBtn.disabled=state.loading
    rescanBtn.title=state.loading?agentHubText('act.busyTip'):agentHubText('ui.rescanTip')
    rescanBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,agentHubText('ui.rescan')))
    rescanBtn.addEventListener('click',async()=>{
      const next=await load('hub.detect',{})
      if(next)showToast(agentHubText('toast.rescanned',{count:next.readyCount}))
    })
    headActs.append(addCustomBtn,rescanBtn)
    head.append(headCopy,headActs)
    bodyWrap.append(head)

    if(state.error){
      const errEl=el(doc,'div','ahub-alert',state.error)
      errEl.setAttribute('role','alert')
      bodyWrap.append(errEl)
    }

    // Optional inline Custom CLI Agent form
    if(state.showCustomForm){
      const customCard=el(doc,'section','ahub-card')
      customCard.append(el(doc,'h3','ahub-block-title',agentHubText('custom.modalTitle')))
      const cGrid=el(doc,'div','ahub-form-grid')
      const mkCustomInput=(phKey,tipKey,field)=>{
        const inp=el(doc,'input','ahub-input')
        inp.type='text'
        inp.value=state.customDraft[field]||''
        inp.placeholder=agentHubText(phKey)
        inp.title=agentHubText(tipKey)
        inp.addEventListener('input',()=>{state.customDraft[field]=inp.value})
        return inp
      }
      cGrid.append(
        mkCustomInput('custom.namePlaceholder','custom.nameTip','name'),
        mkCustomInput('custom.cmdPlaceholder','custom.cmdTip','command'),
        mkCustomInput('custom.argsPlaceholder','custom.argsTip','argsTemplate'),
        mkCustomInput('custom.modelsPlaceholder','custom.modelsTip','models'),
      )
      const cFoot=el(doc,'div','ahub-head-actions')
      const cancelBtn=el(doc,'button','ahub-btn',agentHubText('custom.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=agentHubText('custom.cancelTip')
      cancelBtn.addEventListener('click',()=>{
        state.showCustomForm=false
        render()
      })
      const confirmBtn=el(doc,'button','ahub-btn is-primary',agentHubText('custom.confirm'))
      confirmBtn.type='button'
      confirmBtn.disabled=state.loading
      confirmBtn.title=state.loading?agentHubText('act.busyTip'):agentHubText('custom.confirmTip')
      confirmBtn.addEventListener('click',async()=>{
        const payload={...state.customDraft}
        const next=await load('hub.addCustomAgent',payload)
        if(next){
          state.showCustomForm=false
          state.customDraft={name:'',command:'',argsTemplate:'-p {prompt}',models:''}
          render()
          showToast(agentHubText('toast.customAdded',{name:payload.name}))
        }
      })
      cFoot.append(cancelBtn,confirmBtn)
      customCard.append(cGrid,cFoot)
      bodyWrap.append(customCard)
    }

    const snap=state.snap
    if(!snap)return

    // 2. Hero Overview & Global Orca Permission Policy Card
    const hero=el(doc,'section','ahub-card ahub-hero')
    const heroTop=el(doc,'div','ahub-hero-top')
    const detectedTotal=snap.installedCount??snap.readyCount
    const readyPill=el(
      doc,
      'span',
      `ahub-pill${detectedTotal>0?' is-accent':' is-warn'}`,
      agentHubText('hero.readyCount',{ready:snap.readyCount,detected:detectedTotal,total:snap.totalCount}),
    )
    readyPill.title=agentHubText(snap.readyCount>0?'hero.readyHint':'hero.emptyHint')

    const envSt=snap.envStatus||{}
    const mkEnvPill=({pkgId,connected,ready,ver,okKey,missingKey,tipKey})=>{
      const installingEnv=Boolean(envSt.installingPkgs?.includes(pkgId))||state.installingEnvPkgs.has(pkgId)
      if(connected&&ready){
        const okPill=el(doc,'span','ahub-pill is-accent',agentHubText(okKey,{ver:ver||'ready'}))
        okPill.title=agentHubText(tipKey)
        return okPill
      }
      const btnPill=el(
        doc,
        'button',
        'ahub-pill ahub-pill-btn is-warn',
        installingEnv?agentHubText('hero.envInstalling'):agentHubText(missingKey),
      )
      btnPill.type='button'
      btnPill.disabled=state.loading||installingEnv
      btnPill.title=installingEnv?agentHubText('hero.envInstalling'):agentHubText(tipKey)
      btnPill.addEventListener('click',async()=>{
        state.error=''
        state.installingEnvPkgs.add(pkgId)
        host.setBusy?.(true)
        render()
        try{
          const next=await callWorker('hub.ensureEnvPlugin',{packageId:pkgId})
          if(!disposed&&next){
            state.snap=next
            syncDraftsFromSnap(next)
            showToast(agentHubText('toast.envInstalled',{pkg:pkgId}))
          }
        }catch(err){
          if(!disposed)state.error=String(err?.message||err)
        }finally{
          state.installingEnvPkgs.delete(pkgId)
          host.setBusy?.(false)
          if(!disposed)render()
        }
      })
      return btnPill
    }

    const nodePill=mkEnvPill({
      pkgId:'shiqi.env.node',
      connected:envSt.nodeConnected,
      ready:envSt.nodeReady,
      ver:envSt.nodeVersion,
      okKey:'hero.envNodeOk',
      missingKey:'hero.envNodeMissing',
      tipKey:'hero.envNodeTip',
    })
    const pythonPill=mkEnvPill({
      pkgId:'shiqi.env.python',
      connected:envSt.pythonConnected,
      ready:envSt.pythonReady,
      ver:envSt.pythonVersion,
      okKey:'hero.envPythonOk',
      missingKey:'hero.envPythonMissing',
      tipKey:'hero.envPythonTip',
    })
    const gitPill=mkEnvPill({
      pkgId:'shiqi.env.git',
      connected:envSt.gitConnected,
      ready:envSt.gitReady,
      ver:envSt.gitVersion,
      okKey:'hero.envGitOk',
      missingKey:'hero.envGitMissing',
      tipKey:'hero.envGitTip',
    })

    heroTop.append(readyPill,nodePill,pythonPill,gitPill)
    hero.append(
      heroTop,
      el(doc,'p','ahub-hero-hint',agentHubText(snap.readyCount>0?'hero.readyHint':'hero.emptyHint')),
      el(doc,'div','ahub-divider'),
    )

    const permBlock=el(doc,'div','ahub-perm-block')
    permBlock.append(
      el(doc,'h3','ahub-block-title',agentHubText('perm.heading')),
      el(doc,'p','ahub-block-desc',agentHubText('perm.desc')),
    )
    const permRow=el(doc,'div','ahub-seg-row')
    for(const [polId,lblKey,tipKey] of [
      ['manual','perm.manual','perm.manualTip'],
      ['auto','perm.auto','perm.autoTip'],
      ['yolo','perm.yolo','perm.yoloTip'],
    ]){
      const pb=el(
        doc,
        'button',
        `ahub-seg-btn${snap.defaultPermissionPolicy===polId?' is-active':''}`,
        agentHubText(lblKey),
      )
      pb.type='button'
      pb.disabled=state.loading
      pb.title=state.loading?agentHubText('act.busyTip'):agentHubText(tipKey)
      pb.addEventListener('click',async()=>{
        const next=await load('hub.configure',{defaultPermissionPolicy:polId})
        if(next)showToast(agentHubText('toast.policySaved'))
      })
      permRow.append(pb)
    }
    permBlock.append(permRow)
    hero.append(permBlock)
    bodyWrap.append(hero)

    // 3. Filter Pills + Search Input Toolbar
    const allAgents=snap.agents||[]
    const counts={
      all:allAgents.length,
      ready:allAgents.filter(a=>a.installed).length,
      installable:allAgents.filter(a=>a.canInstallManaged).length,
      cn:allAgents.filter(a=>['cn','shiqi'].includes(a.ecosystem)).length,
      global:allAgents.filter(a=>a.ecosystem==='global').length,
    }
    const toolbar=el(doc,'div','ahub-toolbar')
    const filterRow=el(doc,'div','ahub-filter-pills')
    for(const [fId,lblKey,tipKey] of [
      ['all','filter.all','filter.allTip'],
      ['ready','filter.ready','filter.readyTip'],
      ['installable','filter.installable','filter.installableTip'],
      ['cn','filter.cn','filter.cnTip'],
      ['global','filter.global','filter.globalTip'],
    ]){
      const fb=el(
        doc,
        'button',
        `ahub-seg-btn${state.filter===fId?' is-active':''}`,
        agentHubText(lblKey,{count:counts[fId]}),
      )
      fb.type='button'
      fb.title=agentHubText(tipKey)
      fb.addEventListener('click',()=>{
        state.filter=fId
        render()
      })
      filterRow.append(fb)
    }

    const searchWrap=el(doc,'div','ahub-search-wrap')
    searchWrap.append(icon(doc,'search','ahub-icon ahub-search-icon'))
    const searchInput=el(doc,'input','ahub-search-input')
    searchInput.type='search'
    searchInput.value=state.query
    searchInput.placeholder=agentHubText('filter.searchPlaceholder')
    searchInput.title=agentHubText('filter.searchTip')
    searchInput.addEventListener('input',()=>{
      const caret=searchInput.selectionStart
      state.query=searchInput.value
      render()
      const nextInput=bodyWrap.querySelector('.ahub-search-input')
      if(nextInput){
        nextInput.focus()
        if(typeof caret==='number')nextInput.setSelectionRange(caret,caret)
      }
    })
    searchWrap.append(searchInput)
    toolbar.append(filterRow,searchWrap)
    bodyWrap.append(toolbar)

    // 4. Grouped Sections: Installed/Ready Pinned at Top + Available Catalog Below
    const filtered=allAgents.filter(matchesFilter)
    if(filtered.length===0){
      bodyWrap.append(el(doc,'div','ahub-empty',agentHubText('sec.emptyFiltered')))
      return
    }

    const installedGroup=filtered.filter(a=>a.installed)
    const availableGroup=filtered.filter(a=>!a.installed)

    if(installedGroup.length>0){
      const secA=el(doc,'section','ahub-section')
      secA.append(el(doc,'h3','ahub-section-title',agentHubText('sec.installedTitle')))
      const listA=el(doc,'div','ahub-agent-list')
      for(const item of installedGroup)listA.append(renderAgentCard(item))
      secA.append(listA)
      bodyWrap.append(secA)
    }

    if(availableGroup.length>0){
      const secB=el(doc,'section','ahub-section')
      secB.append(el(doc,'h3','ahub-section-title',agentHubText('sec.availableTitle')))
      const listB=el(doc,'div','ahub-agent-list')
      for(const item of availableGroup)listB.append(renderAgentCard(item))
      secB.append(listB)
      bodyWrap.append(secB)
    }
  }

  const unsubLocale=subscribeAgentHubLocale(()=>render())
  await load('hub.describe',{})

  return ()=>{
    disposed=true
    hideTip()
    clearTimeout(toastTimer)
    unsubLocale()
  }
}

export default mountPluginView
