import {sessionsText,subscribeSessionsLocale} from './index.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS={
  plus:['M12 5v14','M5 12h14'],
  search:['M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z','m15.5 15.5 3.5 3.5'],
  folder:['M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z'],
  pin:['m15 4.5 4.5 4.5-2.2 2.2-.8-.8-3.3 3.3.8 2.8-1.5 1.5-3.3-3.3-4.2 4.2-1-1 4.2-4.2-3.3-3.3 1.5-1.5 2.8.8 3.3-3.3-.8-.8z'],
  archive:['M4 5h16v3H4z','M5.5 8h13v10.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z','M9.5 12h5'],
  refresh:['M20 11a8 8 0 1 0-2.3 5.7','M20 4v7h-7'],
  shield:['M12 3.5 5.5 6v5.3c0 4.4 2.8 7.8 6.5 9.2 3.7-1.4 6.5-4.8 6.5-9.2V6z'],
  upload:['M12 16V5','m7.5 9.5 4.5-4.5 4.5 4.5','M4 19h16'],
  download:['M12 4v11','m7.5 10.5 4.5 4.5 4.5-4.5','M4 19h16'],
}

const TIME_BUCKET_ORDER=['today','yesterday','week','month','older']

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='ses-mgr-icon'){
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

function formatRel(isoOrMs,nowMs=Date.now()){
  const ts=typeof isoOrMs==='number'?isoOrMs:Date.parse(String(isoOrMs||''))
  if(!Number.isFinite(ts))return ''
  const sec=Math.max(0,Math.floor((nowMs-ts)/1000))
  if(sec<60)return sessionsText('time.justNow')
  const min=Math.floor(sec/60)
  if(min<60)return sessionsText('time.minutes',{count:min})
  const hr=Math.floor(min/60)
  if(hr<24)return sessionsText('time.hours',{count:hr})
  const day=Math.floor(hr/24)
  if(day<7)return sessionsText('time.days',{count:day})
  const d=new Date(ts)
  return `${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

/**
 * Zero-innerHTML highlighted snippet renderer ported from `cc-switch/utils.ts:highlightText`.
 */
function renderHighlightedSnippet(doc,snippetObj,className='ses-mgr-snippet'){
  const p=el(doc,'p',className)
  const text=String(snippetObj?.text||'')
  const ranges=Array.isArray(snippetObj?.highlights)?snippetObj.highlights:[]
  if(!ranges.length){
    p.textContent=text
    return p
  }
  let cursor=0
  for(const r of ranges){
    const s=Math.max(cursor,Math.min(text.length,Number(r.start)||0))
    const e=Math.max(s,Math.min(text.length,Number(r.end)||0))
    if(s>cursor)p.append(doc.createTextNode(text.slice(cursor,s)))
    if(e>s)p.append(el(doc,'mark','ses-mgr-mark',text.slice(s,e)))
    cursor=e
  }
  if(cursor<text.length)p.append(doc.createTextNode(text.slice(cursor)))
  return p
}

export async function mountPluginView(root,host){
  const doc=root.ownerDocument
  let disposed=false
  let searchTimer=null

  const state={
    filter:'all', // 'all' | 'pinned' | 'attention' | 'archived' | 'external'
    groupBy:'time', // 'time' | 'project'
    externalSource:'all', // 'all' | 'claude-code' | 'codex'
    projectId:'',
    query:'',
    cursor:undefined,
    nextCursor:undefined,
    history:[],
    loading:false,
    error:'',
    counts:{active:0,pinned:0,archived:0,attention:0,projects:0},
    projects:[],
    workspace:null,
    items:[],
    externalCounts:{total:0,claudeCode:0,codex:0},
    externalItems:[],
    batchMode:false,
    selectedIds:new Set(),
    lastClickedIndex:-1,
    modal:null,
    toast:'',
  }

  let toastTimer=null
  function showToast(msg){
    state.toast=msg
    clearTimeout(toastTimer)
    renderToast()
    toastTimer=setTimeout(()=>{
      state.toast=''
      renderToast()
    },2600)
  }

  async function copyToClipboard(text){
    const s=String(text||'')
    try{
      if(typeof host.copyText==='function')await host.copyText(s.slice(0,2048))
      else if(doc.defaultView?.navigator?.clipboard?.writeText){
        await doc.defaultView.navigator.clipboard.writeText(s)
      }
    }catch{}
  }

  async function refreshData({resetPage=false}={}){
    if(disposed)return
    if(resetPage){
      state.cursor=undefined
      state.history=[]
      state.selectedIds.clear()
      state.lastClickedIndex=-1
    }
    state.loading=true
    state.error=''
    render()
    try{
      if(state.filter==='external'){
        const [desc,ext]=await Promise.all([
          host.callSelf('sessions.describe',{}),
          host.callSelf('sessions.discoverExternal',{
            source:state.externalSource,
            query:state.query.trim(),
            limit:80,
          }),
        ])
        if(disposed)return
        state.counts=desc?.counts||state.counts
        state.projects=desc?.projects||[]
        state.workspace=desc?.workspace||null
        state.externalCounts=ext?.counts||state.externalCounts
        state.externalItems=ext?.items||[]
        state.loading=false
        render()
        return
      }

      if(state.query.trim()&&state.filter==='all'&&!state.projectId&&!state.cursor){
        const [desc,searched]=await Promise.all([
          host.callSelf('sessions.describe',{}),
          host.callSelf('sessions.searchAll',{query:state.query.trim(),limit:50}),
        ])
        if(disposed)return
        state.counts=desc?.counts||state.counts
        state.projects=desc?.projects||[]
        state.workspace=desc?.workspace||null
        state.items=searched?.items||[]
        state.nextCursor=undefined
        state.loading=false
        render()
        return
      }

      const queryParams={
        limit:40,
        ...(state.cursor?{cursor:state.cursor}:{}),
        ...(state.query.trim()?{query:state.query.trim()}:{}),
        ...(state.projectId?{projectId:state.projectId}:{}),
      }
      if(state.filter==='archived')queryParams.archived=true
      else{
        queryParams.archived=false
        if(state.filter==='pinned')queryParams.pinned=true
        if(state.filter==='attention')queryParams.attentionOnly=true
      }
      const [desc,page]=await Promise.all([
        host.callSelf('sessions.describe',{}),
        host.callSelf('sessions.list',queryParams),
      ])
      if(disposed)return
      state.counts=desc?.counts||state.counts
      state.projects=desc?.projects||[]
      state.workspace=desc?.workspace||null
      state.items=page?.items||[]
      state.nextCursor=page?.nextCursor
      state.loading=false
      render()
    }catch(err){
      if(disposed)return
      state.loading=false
      state.error=String(err?.message||err)
      render()
    }
  }

  const shell=el(doc,'section','ses-mgr-shell')
  shell.setAttribute('aria-label',sessionsText('mgr.aria'))
  const inner=el(doc,'div','ses-mgr-inner')
  const modalBox=el(doc,'div','ses-mgr-modal-layer')
  modalBox.hidden=true
  const toastBox=el(doc,'div','ses-mgr-toast')
  toastBox.setAttribute('role','status')
  toastBox.hidden=true
  const tooltipBox=el(doc,'div','ses-tooltip-bubble')
  tooltipBox.setAttribute('role','tooltip')
  tooltipBox.hidden=true

  let activeTipTarget=null
  let tipTimer=null
  function hideTooltip(){
    clearTimeout(tipTimer)
    tipTimer=null
    tooltipBox.hidden=true
    if(activeTipTarget){
      const held=activeTipTarget.getAttribute('data-held-title')
      if(held&&!activeTipTarget.getAttribute('title'))activeTipTarget.setAttribute('title',held)
      activeTipTarget.removeAttribute('data-held-title')
      activeTipTarget.removeAttribute('data-ses-tip-anchor')
      activeTipTarget=null
    }
  }
  shell.addEventListener('pointerover',ev=>{
    const hit=ev.target?.closest?.('[title],[data-held-title]')
    if(!hit||!shell.contains(hit)){hideTooltip();return}
    if(hit===activeTipTarget)return
    hideTooltip()
    const txt=hit.getAttribute('title')||hit.getAttribute('data-held-title')||''
    if(!txt.trim())return
    activeTipTarget=hit
    hit.setAttribute('data-held-title',txt)
    hit.removeAttribute('title')
    tipTimer=setTimeout(()=>{
      if(disposed||!activeTipTarget||!activeTipTarget.isConnected)return
      activeTipTarget.setAttribute('data-ses-tip-anchor','1')
      tooltipBox.textContent=txt
      tooltipBox.hidden=false
    },180)
  })
  shell.addEventListener('pointerleave',hideTooltip)
  shell.addEventListener('pointerdown',hideTooltip)

  shell.append(inner,modalBox,toastBox,tooltipBox)
  root.replaceChildren(shell)

  function renderToast(){
    toastBox.hidden=!state.toast
    toastBox.textContent=state.toast
  }

  function renderModal(){
    modalBox.replaceChildren()
    if(!state.modal){
      modalBox.hidden=true
      return
    }
    modalBox.hidden=false
    const backdrop=el(doc,'div','ses-mgr-backdrop')
    backdrop.addEventListener('click',ev=>{
      if(ev.target===backdrop){state.modal=null;renderModal()}
    })
    const isWide=state.modal.kind==='import-bundle'||state.modal.kind==='export-preview'
    const card=el(doc,'div',`ses-mgr-dialog${isWide?' is-wide':''}`)
    card.setAttribute('role','dialog')
    card.setAttribute('aria-modal','true')

    if(state.modal.kind==='add-project'){
      card.append(
        el(doc,'h3','ses-mgr-dialog-title',sessionsText('modal.addProjTitle')),
        el(doc,'p','ses-mgr-dialog-desc',sessionsText('modal.addProjDesc')),
      )
      const nameIn=el(doc,'input','ses-mgr-input')
      nameIn.placeholder=sessionsText('modal.addProjNamePlaceholder')
      nameIn.title=sessionsText('modal.addProjNameTip')
      const pathIn=el(doc,'input','ses-mgr-input')
      pathIn.placeholder=sessionsText('modal.addProjPathPlaceholder')
      pathIn.title=sessionsText('modal.addProjPathTip')
      const errP=el(doc,'p','ses-mgr-err')
      errP.hidden=true
      card.append(nameIn,pathIn,errP)

      const acts=el(doc,'div','ses-mgr-dialog-actions')
      const cancelBtn=el(doc,'button','ses-mgr-btn',sessionsText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=sessionsText('modal.cancelTip')
      cancelBtn.addEventListener('click',()=>{state.modal=null;renderModal()})

      const okBtn=el(doc,'button','ses-mgr-btn is-primary',sessionsText('modal.addProjSubmit'))
      okBtn.type='button'
      okBtn.title=sessionsText('modal.addProjSubmitTip')
      okBtn.addEventListener('click',async()=>{
        const nm=nameIn.value.trim()
        if(!nm){
          errP.hidden=false
          errP.textContent=sessionsText('modal.addProjNameEmpty')
          return
        }
        try{
          await host.callSelf('sessions.addProject',{name:nm,path:pathIn.value.trim()||nm})
          state.modal=null
          renderModal()
          showToast(sessionsText('toast.projectOpened'))
          await refreshData({resetPage:false})
        }catch(err){
          errP.hidden=false
          errP.textContent=String(err?.message||sessionsText('modal.addProjFailed'))
        }
      })
      acts.append(cancelBtn,okBtn)
      card.append(acts)
    }else if(state.modal.kind==='delete'){
      const target=state.modal.item
      card.append(
        el(doc,'h3','ses-mgr-dialog-title',sessionsText('modal.deleteTitle')),
        el(doc,'p','ses-mgr-dialog-desc',sessionsText('modal.deleteDesc',{title:target.title})),
      )
      const acts=el(doc,'div','ses-mgr-dialog-actions')
      const cancelBtn=el(doc,'button','ses-mgr-btn',sessionsText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=sessionsText('modal.cancelTip')
      cancelBtn.addEventListener('click',()=>{state.modal=null;renderModal()})

      const delBtn=el(doc,'button','ses-mgr-btn is-danger',sessionsText('modal.deleteBtn'))
      delBtn.type='button'
      delBtn.title=sessionsText('modal.deleteConfirmTip')
      delBtn.addEventListener('click',async()=>{
        await host.callSelf('sessions.remove',{id:target.id})
        state.modal=null
        renderModal()
        showToast(sessionsText('toast.deletedTask'))
        await refreshData({resetPage:false})
      })
      acts.append(cancelBtn,delBtn)
      card.append(acts)
    }else if(state.modal.kind==='import-bundle'){
      card.append(
        el(doc,'h3','ses-mgr-dialog-title',sessionsText('mgr.importModalTitle')),
        el(doc,'p','ses-mgr-dialog-desc',sessionsText('mgr.importModalDesc')),
      )
      const ta=el(doc,'textarea','ses-mgr-textarea')
      ta.placeholder=sessionsText('mgr.importPlaceholder')
      ta.title=sessionsText('mgr.importTextareaTip')
      const errP=el(doc,'p','ses-mgr-err')
      errP.hidden=true
      card.append(ta,errP)

      const acts=el(doc,'div','ses-mgr-dialog-actions')
      const cancelBtn=el(doc,'button','ses-mgr-btn',sessionsText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=sessionsText('modal.cancelTip')
      cancelBtn.addEventListener('click',()=>{state.modal=null;renderModal()})

      const okBtn=el(doc,'button','ses-mgr-btn is-primary',sessionsText('mgr.importSubmit'))
      okBtn.type='button'
      okBtn.title=sessionsText('mgr.importSubmitTip')
      okBtn.addEventListener('click',async()=>{
        try{
          const res=await host.callSelf('sessions.importBundle',{bundle:ta.value.trim()})
          state.modal=null
          renderModal()
          showToast(sessionsText('mgr.importedToast',{count:res?.count||0}))
          await refreshData({resetPage:true})
        }catch(err){
          errP.hidden=false
          errP.textContent=String(err?.message||sessionsText('store.bundleInvalid'))
        }
      })
      acts.append(cancelBtn,okBtn)
      card.append(acts)
    }else if(state.modal.kind==='export-preview'){
      card.append(
        el(doc,'h3','ses-mgr-dialog-title',sessionsText('mgr.exportModalTitle')),
      )
      const ta=el(doc,'textarea','ses-mgr-textarea')
      ta.readOnly=true
      ta.value=state.modal.content||''
      ta.title=sessionsText('mgr.exportModalTitle')
      card.append(ta)

      const acts=el(doc,'div','ses-mgr-dialog-actions')
      const copyBtn=el(doc,'button','ses-mgr-btn',sessionsText('mgr.exportCopyAgain'))
      copyBtn.type='button'
      copyBtn.title=sessionsText('mgr.exportCopyAgainTip')
      copyBtn.addEventListener('click',()=>{
        void copyToClipboard(ta.value)
        showToast(sessionsText('mgr.copiedToast'))
      })
      const closeBtn=el(doc,'button','ses-mgr-btn is-primary',sessionsText('modal.cancel'))
      closeBtn.type='button'
      closeBtn.title=sessionsText('modal.cancelTip')
      closeBtn.addEventListener('click',()=>{state.modal=null;renderModal()})
      acts.append(copyBtn,closeBtn)
      card.append(acts)
    }

    backdrop.append(card)
    modalBox.append(backdrop)
  }

  async function runExport(ids,format='json'){
    const res=await host.callSelf('sessions.exportBundle',{ids,format})
    const content=format==='markdown'
      ?String(res?.content||'')
      :JSON.stringify(res?.bundle||{},null,2)
    await copyToClipboard(content)
    state.modal={kind:'export-preview',content}
    renderModal()
    showToast(sessionsText('mgr.copiedToast'))
  }

  async function movePinnedItem(index,delta){
    const ids=state.items.map(x=>x.id)
    const targetIdx=index+delta
    if(targetIdx<0||targetIdx>=ids.length)return
    const tmp=ids[index]
    ids[index]=ids[targetIdx]
    ids[targetIdx]=tmp
    await host.callSelf('sessions.reorderPinned',{orderedIds:ids})
    await refreshData({resetPage:false})
  }

  function renderSessionCard(item,idx){
    const isChecked=state.selectedIds.has(item.id)
    const card=el(doc,'article',`ses-mgr-card${isChecked?' is-selected':''}`)

    const leftWrap=el(doc,'div','ses-mgr-card-left')
    if(state.batchMode){
      const cb=el(doc,'input','ses-mgr-checkbox')
      cb.type='checkbox'
      cb.checked=isChecked
      cb.title=sessionsText('mgr.checkboxTip',{title:item.title})
      cb.addEventListener('click',ev=>{
        ev.stopPropagation()
        if(ev.shiftKey&&state.lastClickedIndex>=0){
          const a=Math.min(state.lastClickedIndex,idx)
          const b=Math.max(state.lastClickedIndex,idx)
          for(let k=a;k<=b;k++){
            if(state.items[k])state.selectedIds.add(state.items[k].id)
          }
        }else if(cb.checked){
          state.selectedIds.add(item.id)
        }else{
          state.selectedIds.delete(item.id)
        }
        state.lastClickedIndex=idx
        render()
      })
      leftWrap.append(cb)
    }

    const info=el(doc,'div','ses-mgr-card-info')
    const topRow=el(doc,'div','ses-mgr-card-top')
    topRow.append(el(doc,'strong','ses-mgr-card-title',item.title))
    if(item.pinned)topRow.append(icon(doc,'pin','ses-mgr-icon is-accent'))
    if(item.externalSource){
      const badgeKey=item.externalSource==='claude-code'
        ?'mgr.sourceBadgeCC'
        :item.externalSource==='codex'
          ?'mgr.sourceBadgeCodex'
          :'mgr.sourceBadgeImported'
      topRow.append(el(doc,'span','ses-mgr-source-badge',sessionsText(badgeKey)))
    }
    if(item.contentMatchCount){
      topRow.append(el(doc,'span','ses-mgr-source-badge',sessionsText('mgr.contentHitsBadge',{count:item.contentMatchCount})))
    }

    const proj=item.projectId?state.projects.find(p=>p.id===item.projectId):null
    const projLabel=proj
      ?(proj.pathSuffix?`${proj.name} (${proj.pathSuffix})`:proj.name)
      :sessionsText('mgr.unassignedProj')
    const metaRow=el(doc,'span','ses-mgr-card-meta',`${projLabel} · ${item.model||'Auto'} · ${formatRel(item.updatedAt)}`)
    info.append(topRow,metaRow)

    if(item.contentSnippet?.text){
      info.append(renderHighlightedSnippet(doc,item.contentSnippet))
    }else if(item.matchSnippet?.highlights?.length){
      info.append(renderHighlightedSnippet(doc,item.matchSnippet))
    }

    leftWrap.append(info)

    const acts=el(doc,'div','ses-mgr-card-actions')
    if(state.filter==='pinned'&&state.items.length>1){
      const upBtn=el(doc,'button','ses-mgr-order-btn','↑')
      upBtn.type='button'
      upBtn.disabled=idx===0
      upBtn.title=sessionsText('mgr.moveUpTip')
      upBtn.addEventListener('click',()=>void movePinnedItem(idx,-1))

      const downBtn=el(doc,'button','ses-mgr-order-btn','↓')
      downBtn.type='button'
      downBtn.disabled=idx===state.items.length-1
      downBtn.title=sessionsText('mgr.moveDownTip')
      downBtn.addEventListener('click',()=>void movePinnedItem(idx,1))
      acts.append(upBtn,downBtn)
    }

    if(!item.archived){
      const openBtn=el(doc,'button','ses-mgr-btn is-primary',sessionsText('mgr.openInConv'))
      openBtn.type='button'
      openBtn.title=sessionsText('mgr.openInConvTip',{title:item.title})
      openBtn.addEventListener('click',async()=>{
        const res=await host.callSelf('sessions.openInConversation',{id:item.id})
        if(res?.connected){
          showToast(sessionsText('mgr.openedToast',{title:item.title}))
          void host.notify?.(sessionsText('mgr.openedToast',{title:item.title}))?.catch(()=>{})
        }else{
          showToast(sessionsText('mgr.convUnavailableToast'))
        }
      })
      acts.append(openBtn)

      const pinBtn=el(doc,'button','ses-mgr-btn',sessionsText(item.pinned?'mgr.unpinShort':'mgr.pinShort'))
      pinBtn.type='button'
      pinBtn.title=sessionsText(item.pinned?'menu.unpin':'menu.pin')
      pinBtn.addEventListener('click',async()=>{
        await host.callSelf('sessions.setPinned',{id:item.id,pinned:!item.pinned})
        showToast(sessionsText(item.pinned?'toast.unpinned':'toast.pinned'))
        await refreshData({resetPage:false})
      })
      acts.append(pinBtn)
    }

    const archBtn=el(doc,'button','ses-mgr-btn',sessionsText(item.archived?'mgr.restoreShort':'mgr.archiveShort'))
    archBtn.type='button'
    archBtn.title=sessionsText(item.archived?'menu.restoreFromArchive':'menu.archive')
    archBtn.addEventListener('click',async()=>{
      await host.callSelf('sessions.setArchived',{id:item.id,archived:!item.archived})
      showToast(sessionsText(item.archived?'toast.restoredToList':'toast.archived'))
      await refreshData({resetPage:false})
    })
    acts.append(archBtn)

    const delBtn=el(doc,'button','ses-mgr-btn is-danger',sessionsText('mgr.deleteShort'))
    delBtn.type='button'
    delBtn.title=sessionsText('menu.delete')
    delBtn.addEventListener('click',()=>{
      state.modal={kind:'delete',item}
      renderModal()
    })
    acts.append(delBtn)

    card.append(leftWrap,acts)
    return card
  }

  function renderExternalDiscoverySection(){
    const subBar=el(doc,'div','ses-mgr-subtoolbar')
    const seg=el(doc,'div','ses-mgr-seg')
    for(const [srcId,lbl] of [
      ['all',sessionsText('mgr.extSourceAll',{count:state.externalCounts.total||0})],
      ['claude-code',sessionsText('mgr.extSourceCC',{count:state.externalCounts.claudeCode||0})],
      ['codex',sessionsText('mgr.extSourceCodex',{count:state.externalCounts.codex||0})],
    ]){
      const b=el(doc,'button',`ses-mgr-seg-btn${state.externalSource===srcId?' is-active':''}`,lbl)
      b.type='button'
      b.title=sessionsText('mgr.extSourceFilterTip')
      b.addEventListener('click',()=>{
        state.externalSource=srcId
        void refreshData({resetPage:true})
      })
      seg.append(b)
    }

    const scanBtn=el(doc,'button','ses-mgr-btn')
    scanBtn.type='button'
    scanBtn.title=sessionsText('mgr.extScanBtnTip')
    scanBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,sessionsText('mgr.extScanBtn')))
    scanBtn.addEventListener('click',()=>void refreshData({resetPage:true}))
    subBar.append(seg,scanBtn)
    inner.append(subBar)

    if(state.externalItems.length===0&&!state.loading){
      const empty=el(doc,'div','ses-mgr-empty')
      empty.append(
        el(doc,'strong',undefined,sessionsText('mgr.extEmpty')),
        el(doc,'p',undefined,sessionsText('mgr.extEmptyHint')),
      )
      inner.append(empty)
      return
    }

    const list=el(doc,'div','ses-mgr-list')
    for(const ext of state.externalItems){
      const card=el(doc,'article','ses-mgr-card')
      const info=el(doc,'div','ses-mgr-card-info')
      const topRow=el(doc,'div','ses-mgr-card-top')
      topRow.append(
        el(doc,'strong','ses-mgr-card-title',ext.title),
        el(doc,'span','ses-mgr-source-badge',ext.source==='claude-code'?'Claude Code':'Codex'),
      )
      const branchPart=ext.gitBranch?` (${ext.gitBranch})`:''
      const meta=el(
        doc,
        'span',
        'ses-mgr-card-meta',
        `${ext.projectName}${branchPart} · ${ext.model} · ${sessionsText('mgr.extMsgCount',{count:ext.messageCount})} · ${formatRel(ext.updatedAt)}`,
      )
      info.append(topRow,meta)
      if(ext.preview){
        info.append(el(doc,'p','ses-mgr-snippet',ext.preview))
      }

      const acts=el(doc,'div','ses-mgr-card-actions')
      const impBtn=el(doc,'button','ses-mgr-btn is-primary',sessionsText('mgr.extImportOpen'))
      impBtn.type='button'
      impBtn.title=sessionsText('mgr.extImportOpenTip',{title:ext.title})
      impBtn.addEventListener('click',async()=>{
        impBtn.disabled=true
        try{
          const res=await host.callSelf('sessions.importExternal',{
            externalId:ext.externalId,
            activate:true,
          })
          showToast(sessionsText('mgr.extImportedToast',{title:ext.title,count:res?.eventCount||0}))
          void host.notify?.(sessionsText('mgr.extImportedToast',{title:ext.title,count:res?.eventCount||0}))?.catch(()=>{})
        }catch(err){
          showToast(String(err?.message||err))
        }finally{
          impBtn.disabled=false
        }
      })
      acts.append(impBtn)
      card.append(info,acts)
      list.append(card)
    }
    inner.append(list)
  }

  function render(){
    if(disposed)return
    inner.replaceChildren()

    const header=el(doc,'header','ses-mgr-header')
    const hCopy=el(doc,'div','ses-mgr-title-group')
    hCopy.append(
      el(doc,'span','ses-mgr-eyebrow',sessionsText('mgr.eyebrow')),
      el(doc,'h1','ses-mgr-title',sessionsText('mgr.title')),
      el(doc,'p','ses-mgr-subtitle',sessionsText('mgr.subtitle')),
    )
    const hActs=el(doc,'div','ses-mgr-head-actions')

    const importBtn=el(doc,'button','ses-mgr-btn')
    importBtn.type='button'
    importBtn.title=sessionsText('mgr.importBtnTip')
    importBtn.append(icon(doc,'upload'),el(doc,'span',undefined,sessionsText('mgr.importBtn')))
    importBtn.addEventListener('click',()=>{
      state.modal={kind:'import-bundle'}
      renderModal()
    })

    const exportAllBtn=el(doc,'button','ses-mgr-btn')
    exportAllBtn.type='button'
    exportAllBtn.title=sessionsText('mgr.exportAllBtnTip')
    exportAllBtn.append(icon(doc,'download'),el(doc,'span',undefined,sessionsText('mgr.exportAllBtn')))
    exportAllBtn.addEventListener('click',()=>void runExport(null,'json'))

    const refreshBtn=el(doc,'button','ses-mgr-btn')
    refreshBtn.type='button'
    refreshBtn.title=sessionsText('mgr.refreshTip')
    refreshBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,sessionsText('mgr.refresh')))
    refreshBtn.addEventListener('click',()=>void refreshData({resetPage:false}))

    const addProjBtn=el(doc,'button','ses-mgr-btn is-primary')
    addProjBtn.type='button'
    addProjBtn.title=sessionsText('mgr.addProjTip')
    addProjBtn.append(icon(doc,'plus'),el(doc,'span',undefined,sessionsText('mgr.addProj')))
    addProjBtn.addEventListener('click',()=>{
      state.modal={kind:'add-project'}
      renderModal()
    })
    hActs.append(importBtn,exportAllBtn,refreshBtn,addProjBtn)
    header.append(hCopy,hActs)
    inner.append(header)

    // Stats strip
    const statsGrid=el(doc,'div','ses-mgr-stats')
    for(const [labelKey,val] of [
      ['mgr.statActive',state.counts.active],
      ['mgr.statPinned',state.counts.pinned],
      ['mgr.statAttention',state.counts.attention],
      ['mgr.statArchived',state.counts.archived],
      ['mgr.statProjects',state.counts.projects],
    ]){
      const card=el(doc,'div','ses-mgr-stat-card')
      card.append(el(doc,'span','ses-mgr-stat-label',sessionsText(labelKey)),el(doc,'strong','ses-mgr-stat-val',String(val||0)))
      statsGrid.append(card)
    }
    inner.append(statsGrid)

    // Project chips filter bar (with distinguishingPathSuffixes when duplicate names exist!)
    if(state.projects.length>0&&state.filter!=='external'){
      const projBar=el(doc,'div','ses-mgr-proj-bar')
      const allChip=el(doc,'button',`ses-mgr-chip${!state.projectId?' is-active':''}`,sessionsText('mgr.projAll'))
      allChip.type='button'
      allChip.title=sessionsText('mgr.projAllTip')
      allChip.addEventListener('click',()=>{
        state.projectId=''
        void refreshData({resetPage:true})
      })
      projBar.append(allChip)
      for(const proj of state.projects){
        const isCurrent=state.workspace?.projectId===proj.id
        const chip=el(doc,'button',`ses-mgr-chip${state.projectId===proj.id?' is-active':''}`)
        chip.type='button'
        chip.title=`${proj.name} (${proj.path})`
        chip.append(icon(doc,'folder'),el(doc,'span',undefined,proj.name))
        if(proj.pathSuffix){
          chip.append(el(doc,'span','ses-mgr-path-suffix',proj.pathSuffix))
        }
        if(isCurrent)chip.append(el(doc,'span','ses-mgr-chip-badge',sessionsText('mgr.projCurrentBadge')))
        chip.addEventListener('click',()=>{
          state.projectId=state.projectId===proj.id?'':proj.id
          void refreshData({resetPage:true})
        })
        projBar.append(chip)

        if(!isCurrent){
          const setCur=el(doc,'button','ses-mgr-link-btn',sessionsText('mgr.projSetCurrent'))
          setCur.type='button'
          setCur.title=sessionsText('mgr.projSetCurrentTip',{name:proj.name})
          setCur.addEventListener('click',async()=>{
            await host.callSelf('sessions.openWorkspace',{projectId:proj.id})
            showToast(sessionsText('toast.projectOpened'))
            await refreshData({resetPage:false})
          })
          projBar.append(setCur)
        }
      }
      inner.append(projBar)
    }

    // Filter tabs + search input
    const controls=el(doc,'div','ses-mgr-controls')
    const tabs=el(doc,'div','ses-mgr-tabs')
    for(const [id,labelKey,tipKey] of [
      ['all','mgr.filterAll','mgr.filterAllTip'],
      ['pinned','mgr.filterPinned','mgr.filterPinnedTip'],
      ['attention','mgr.filterAttention','mgr.filterAttentionTip'],
      ['archived','mgr.filterArchived','mgr.filterArchivedTip'],
      ['external','mgr.filterExternal','mgr.filterExternalTip'],
    ]){
      const b=el(doc,'button',`ses-mgr-tab${state.filter===id?' is-active':''}`,sessionsText(labelKey))
      b.type='button'
      b.title=sessionsText(tipKey)
      b.addEventListener('click',()=>{
        state.filter=id
        void refreshData({resetPage:true})
      })
      tabs.append(b)
    }

    const searchWrap=el(doc,'div','ses-mgr-search')
    searchWrap.append(icon(doc,'search'))
    const sIn=el(doc,'input','ses-mgr-search-input')
    sIn.type='search'
    sIn.value=state.query
    sIn.placeholder=sessionsText('sidebar.searchPlaceholder')
    sIn.title=sessionsText('sidebar.searchTip')
    sIn.setAttribute('aria-label',sessionsText('sidebar.searchAria'))
    sIn.addEventListener('input',()=>{
      state.query=sIn.value
      clearTimeout(searchTimer)
      searchTimer=setTimeout(()=>void refreshData({resetPage:true}),150)
    })
    searchWrap.append(sIn)
    controls.append(tabs,searchWrap)
    inner.append(controls)

    if(state.error){
      const errBanner=el(doc,'p','ses-mgr-err',state.error)
      errBanner.setAttribute('role','alert')
      inner.append(errBanner)
    }

    // Dedicated external CC/Codex discovery tab
    if(state.filter==='external'){
      renderExternalDiscoverySection()
      renderToast()
      return
    }

    // Subtoolbar: Group-by switcher (Time buckets vs Project folders) + Batch selection toggle
    const subBar=el(doc,'div','ses-mgr-subtoolbar')
    const groupSeg=el(doc,'div','ses-mgr-seg')
    for(const [gid,lKey,tKey] of [
      ['time','mgr.groupByTime','mgr.groupByTimeTip'],
      ['project','mgr.groupByProject','mgr.groupByProjectTip'],
    ]){
      const gb=el(doc,'button',`ses-mgr-seg-btn${state.groupBy===gid?' is-active':''}`,sessionsText(lKey))
      gb.type='button'
      gb.title=sessionsText(tKey)
      gb.addEventListener('click',()=>{
        state.groupBy=gid
        render()
      })
      groupSeg.append(gb)
    }

    const batchToggle=el(doc,'button','ses-mgr-btn',sessionsText(state.batchMode?'mgr.batchModeExit':'mgr.batchMode'))
    batchToggle.type='button'
    batchToggle.title=sessionsText('mgr.batchModeTip')
    batchToggle.addEventListener('click',()=>{
      state.batchMode=!state.batchMode
      if(!state.batchMode){
        state.selectedIds.clear()
        state.lastClickedIndex=-1
      }
      render()
    })
    subBar.append(groupSeg,batchToggle)
    inner.append(subBar)

    // Floating / inline Batch Action Bar when batchMode is active
    if(state.batchMode){
      const bar=el(doc,'div','ses-mgr-batch-bar')
      const bLeft=el(doc,'div','ses-mgr-batch-left')
      const selAllBtn=el(doc,'button','ses-mgr-btn',sessionsText('mgr.batchSelectAll'))
      selAllBtn.type='button'
      selAllBtn.title=sessionsText('mgr.batchSelectAllTip')
      selAllBtn.addEventListener('click',()=>{
        const allSelected=state.items.length>0&&state.items.every(x=>state.selectedIds.has(x.id))
        if(allSelected)state.selectedIds.clear()
        else for(const x of state.items)state.selectedIds.add(x.id)
        render()
      })
      bLeft.append(
        selAllBtn,
        el(doc,'span','ses-mgr-batch-count',sessionsText('mgr.batchCount',{count:state.selectedIds.size})),
      )

      const bActs=el(doc,'div','ses-mgr-batch-actions')
      const picked=[...state.selectedIds]
      const noPick=picked.length===0

      const runBatch=async action=>{
        if(!picked.length)return
        const res=await host.callSelf('sessions.batchMutate',{ids:picked,action})
        state.selectedIds.clear()
        showToast(sessionsText('mgr.batchDoneToast',{count:res?.count||picked.length}))
        await refreshData({resetPage:false})
      }

      if(state.filter!=='archived'){
        const pinB=el(doc,'button','ses-mgr-btn',sessionsText('mgr.batchPin'))
        pinB.type='button'
        pinB.disabled=noPick
        pinB.title=sessionsText('mgr.batchPinTip')
        pinB.addEventListener('click',()=>void runBatch('pin'))

        const archB=el(doc,'button','ses-mgr-btn',sessionsText('mgr.batchArchive'))
        archB.type='button'
        archB.disabled=noPick
        archB.title=sessionsText('mgr.batchArchiveTip')
        archB.addEventListener('click',()=>void runBatch('archive'))
        bActs.append(pinB,archB)
      }else{
        const restB=el(doc,'button','ses-mgr-btn',sessionsText('mgr.batchRestore'))
        restB.type='button'
        restB.disabled=noPick
        restB.title=sessionsText('mgr.batchRestoreTip')
        restB.addEventListener('click',()=>void runBatch('restore'))
        bActs.append(restB)
      }

      const expJsonB=el(doc,'button','ses-mgr-btn',sessionsText('mgr.batchExportJson'))
      expJsonB.type='button'
      expJsonB.disabled=noPick
      expJsonB.title=sessionsText('mgr.batchExportJsonTip')
      expJsonB.addEventListener('click',()=>void runExport(picked,'json'))

      const expMdB=el(doc,'button','ses-mgr-btn',sessionsText('mgr.batchExportMd'))
      expMdB.type='button'
      expMdB.disabled=noPick
      expMdB.title=sessionsText('mgr.batchExportMdTip')
      expMdB.addEventListener('click',()=>void runExport(picked,'markdown'))

      const delB=el(doc,'button','ses-mgr-btn is-danger',sessionsText('mgr.batchDelete'))
      delB.type='button'
      delB.disabled=noPick
      delB.title=sessionsText('mgr.batchDeleteTip')
      delB.addEventListener('click',()=>void runBatch('delete'))

      bActs.append(expJsonB,expMdB,delB)
      bar.append(bLeft,bActs)
      inner.append(bar)
    }

    // Session cards list (grouped by Time Buckets or Project Folders!)
    if(state.items.length===0&&!state.loading){
      const empty=el(doc,'div','ses-mgr-empty')
      empty.append(
        el(doc,'strong',undefined,sessionsText('mgr.emptyList')),
        el(doc,'p',undefined,sessionsText('mgr.emptyHint')),
      )
      inner.append(empty)
    }else{
      const list=el(doc,'div','ses-mgr-list')
      if(state.filter==='pinned'){
        state.items.forEach((item,idx)=>list.append(renderSessionCard(item,idx)))
      }else if(state.groupBy==='project'){
        const byProj=new Map()
        state.items.forEach((item,idx)=>{
          const key=item.projectId||'__unassigned__'
          if(!byProj.has(key))byProj.set(key,[])
          byProj.get(key).push({item,idx})
        })
        for(const [projKey,rows] of byProj.entries()){
          const proj=projKey!=='__unassigned__'?state.projects.find(p=>p.id===projKey):null
          const label=proj
            ?(proj.pathSuffix?`${proj.name} · ${proj.pathSuffix}`:proj.name)
            :sessionsText('mgr.unassignedProj')
          const gHead=el(doc,'div','ses-mgr-group-heading')
          gHead.append(el(doc,'span',undefined,label),el(doc,'span',undefined,String(rows.length)))
          list.append(gHead)
          for(const {item,idx} of rows)list.append(renderSessionCard(item,idx))
        }
      }else{
        const byBucket=new Map()
        state.items.forEach((item,idx)=>{
          const bucket=item.timeBucket||'today'
          if(!byBucket.has(bucket))byBucket.set(bucket,[])
          byBucket.get(bucket).push({item,idx})
        })
        for(const bucket of TIME_BUCKET_ORDER){
          const rows=byBucket.get(bucket)
          if(!rows?.length)continue
          const gHead=el(doc,'div','ses-mgr-group-heading')
          gHead.append(el(doc,'span',undefined,sessionsText(`mgr.bucket.${bucket}`)),el(doc,'span',undefined,String(rows.length)))
          list.append(gHead)
          for(const {item,idx} of rows)list.append(renderSessionCard(item,idx))
        }
      }
      inner.append(list)
    }

    if(state.cursor||state.history.length>0||state.nextCursor){
      const pager=el(doc,'div','ses-mgr-pager')
      const prevDisabled=state.history.length===0||state.loading
      const prevBtn=el(doc,'button','ses-mgr-btn',sessionsText('pager.prev'))
      prevBtn.type='button'
      prevBtn.disabled=prevDisabled
      prevBtn.title=sessionsText(prevDisabled?'pager.prevDisabledTip':'pager.prevTip')
      prevBtn.addEventListener('click',()=>{
        const prevCursor=state.history[state.history.length-1]
        state.history=state.history.slice(0,-1)
        state.cursor=prevCursor
        void refreshData({resetPage:false})
      })

      const nextDisabled=!state.nextCursor||state.loading
      const nextBtn=el(doc,'button','ses-mgr-btn',sessionsText('pager.next'))
      nextBtn.type='button'
      nextBtn.disabled=nextDisabled
      nextBtn.title=sessionsText(nextDisabled?'pager.nextDisabledTip':'pager.nextTip')
      nextBtn.addEventListener('click',()=>{
        state.history=[...state.history,state.cursor]
        state.cursor=state.nextCursor
        void refreshData({resetPage:false})
      })
      pager.append(prevBtn,nextBtn)
      inner.append(pager)
    }

    renderToast()
  }

  const unsubLocale=subscribeSessionsLocale(()=>render())
  await refreshData({resetPage:true})

  return ()=>{
    disposed=true
    hideTooltip()
    clearTimeout(searchTimer)
    clearTimeout(toastTimer)
    unsubLocale()
  }
}

export default mountPluginView
