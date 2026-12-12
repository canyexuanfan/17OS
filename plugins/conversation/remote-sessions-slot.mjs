import {classifyTimeBucket,distinguishingPathSuffixes,formatRelativeTime,validLocalName} from './contracts.mjs'
import {convText,subscribeConversationLocale} from './ui-text.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS={
  plus:['M12 5v14','M5 12h14'],
  search:['M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z','m15.5 15.5 3.5 3.5'],
  pin:['m15 4.5 4.5 4.5-2.2 2.2-.8-.8-3.3 3.3.8 2.8-1.5 1.5-3.3-3.3-4.2 4.2-1-1 4.2-4.2-3.3-3.3 1.5-1.5 2.8.8 3.3-3.3-.8-.8z'],
  more:['M5 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z','M10.6 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z','M16.2 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z'],
  folder:['M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z'],
  chevronRight:['m9 6 6 6-6 6'],
  chevronDown:['m6 9 6 6 6-6'],
  archive:['M4 5h16v3H4z','M5.5 8h13v10.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z','M9.5 12h5'],
  shield:['M12 3.5 5.5 6v5.3c0 4.4 2.8 7.8 6.5 9.2 3.7-1.4 6.5-4.8 6.5-9.2V6z'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function icon(doc,name,className='conv-icon'){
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

function rowTone(item,activeTimeline,isSelected){
  const state=isSelected&&activeTimeline?activeTimeline.state:(item.statusMeta?.state||'idle')
  const unread=isSelected?false:Boolean(item.statusMeta?.unread)
  const pendingKind=item.statusMeta?.pendingKind
  if(state==='running'||state==='queued'||state==='recovering')return 'running'
  if(state==='waiting_approval'||pendingKind==='approval')return 'waiting'
  if(state==='unknown_outcome'||pendingKind==='unknown_outcome'||pendingKind==='unknown')return 'waiting'
  if(state==='failed'||pendingKind==='error')return 'failed'
  if(unread)return 'unread'
  return 'idle'
}

function rowTrailing(item,activeTimeline,isSelected){
  const state=isSelected&&activeTimeline?activeTimeline.state:(item.statusMeta?.state||'idle')
  const pendingKind=item.statusMeta?.pendingKind
  if(state==='running')return convText('row.state.running')
  if(state==='waiting_approval'||pendingKind==='approval')return convText('row.state.waitingApproval')
  if(state==='unknown_outcome'||pendingKind==='unknown_outcome'||pendingKind==='unknown')return convText('row.state.unknown')
  if(state==='failed'||pendingKind==='error')return convText('row.state.failed')
  return formatRelativeTime(item.updatedAt)
}

function collectAttention(state){
  const list=[]
  const seen=new Set()
  for(const item of [...(state?.catalogs?.pinned?.items||[]),...(state?.catalogs?.navigation?.items||[])]){
    if(seen.has(item.id))continue
    seen.add(item.id)
    const st=state.selectedId===item.id&&state.activeTimeline?state.activeTimeline.state:item.statusMeta?.state
    const pk=item.statusMeta?.pendingKind
    if(st==='waiting_approval'||st==='unknown_outcome'||st==='failed'||pk)list.push(item)
  }
  return list
}

function attachRoving(doc,container,selector){
  container.addEventListener('keydown',ev=>{
    if(ev.isComposing||ev.keyCode===229||ev.altKey||ev.ctrlKey||ev.metaKey)return
    if(!['ArrowDown','ArrowUp','Home','End'].includes(ev.key))return
    const items=[...container.querySelectorAll(selector)]
    if(!items.length)return
    ev.preventDefault()
    ev.stopPropagation()
    const cur=items.indexOf(doc.activeElement)
    const next=ev.key==='Home'?0:ev.key==='End'?items.length-1:
      cur<0?(ev.key==='ArrowUp'?items.length-1:0):(cur+(ev.key==='ArrowDown'?1:items.length-1))%items.length
    items[next]?.focus()
  })
}

function buildMenu(doc,actions,{isDropup=false,onClose}={}){
  const menu=el(doc,'div',`conv-context-menu${isDropup?' is-dropup':''}`)
  menu.setAttribute('role','menu')
  attachRoving(doc,menu,'[role="menuitem"]:not(:disabled)')
  for(const act of actions){
    if(act.dividerBefore)menu.append(el(doc,'div','conv-menu-divider'))
    const btn=el(doc,'button',`conv-menu-item${act.danger?' is-danger':''}`)
    btn.type='button'
    btn.setAttribute('role','menuitem')
    btn.title=act.tip||act.title||act.label
    btn.append(el(doc,'span','conv-menu-label',act.label))
    if(act.shortcut)btn.append(el(doc,'kbd','conv-menu-kbd',act.shortcut))
    btn.addEventListener('click',ev=>{
      ev.stopPropagation()
      onClose?.()
      act.run()
    })
    menu.append(btn)
  }
  queueMicrotask(()=>{
    menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus()
  })
  return menu
}

function buildPager(doc,kind,page,api){
  if(!page||(!page.loading&&!page.error&&!page.cursor&&!page.history?.length&&!page.nextCursor))return null
  const wrap=el(doc,'div','catalog-pager-wrap')
  if(page.error){
    const errAlert=el(doc,'p','catalog-pager-error',page.error)
    errAlert.setAttribute('role','alert')
    wrap.append(errAlert)
  }
  const pager=el(doc,'div','catalog-pager')
  pager.setAttribute('role','group')
  pager.setAttribute('aria-label',convText('pager.aria'))
  const status=el(doc,'span','pager-status',page.loading?convText('pager.loading'):convText('pager.status',{count:page.items?.length||0}))
  status.setAttribute('role','status')
  pager.append(status)

  const btns=el(doc,'div','pager-actions')
  const atFirst=!page.cursor&&!(page.history?.length)
  const firstBtn=el(doc,'button','pager-btn',convText('pager.first'))
  firstBtn.type='button'
  firstBtn.disabled=atFirst||page.loading
  firstBtn.title=page.loading?convText('pager.loadingDisabledTip'):(atFirst?convText('pager.firstDisabledTip'):convText('pager.firstTip'))
  firstBtn.addEventListener('click',()=>void api.turnCatalog(kind,'first'))

  const noPrev=!(page.history?.length)
  const prevBtn=el(doc,'button','pager-btn',convText('pager.prev'))
  prevBtn.type='button'
  prevBtn.disabled=noPrev||page.loading
  prevBtn.title=page.loading?convText('pager.loadingDisabledTip'):(noPrev?convText('pager.prevDisabledTip'):convText('pager.prevTip'))
  prevBtn.addEventListener('click',()=>void api.turnCatalog(kind,'prev'))

  const noNext=!page.nextCursor
  const nextBtn=el(doc,'button','pager-btn',convText('pager.next'))
  nextBtn.type='button'
  nextBtn.disabled=noNext||page.loading
  nextBtn.title=page.loading?convText('pager.loadingDisabledTip'):(noNext?convText('pager.nextDisabledTip'):convText('pager.nextTip'))
  nextBtn.addEventListener('click',()=>void api.turnCatalog(kind,'next'))

  const refreshBtn=el(doc,'button','pager-btn',convText(page.error?'pager.retry':'pager.refresh'))
  refreshBtn.type='button'
  refreshBtn.disabled=page.loading
  refreshBtn.title=page.loading?convText('pager.loadingDisabledTip'):convText(page.error?'pager.retryTip':'pager.refreshTip')
  refreshBtn.addEventListener('click',()=>void api.turnCatalog(kind,'refresh'))

  btns.append(firstBtn,prevBtn,nextBtn,refreshBtn)
  pager.append(btns)
  wrap.append(pager)
  return wrap
}

function openAddProjectModal(api,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close,state}){
      dialog.append(
        mkTitle(convText('modal.addProjTitle')),
        el(doc,'p','modal-desc',convText('modal.addProjDesc')),
      )
      const nameInput=el(doc,'input','modal-input')
      nameInput.placeholder=convText('modal.addProjNamePlaceholder')
      nameInput.title=convText('modal.addProjNameTip')
      nameInput.setAttribute('aria-label',convText('modal.addProjNameTip'))
      const pathInput=el(doc,'input','modal-input')
      pathInput.placeholder=convText('modal.addProjPathPlaceholder')
      pathInput.title=convText('modal.addProjPathTip')
      pathInput.setAttribute('aria-label',convText('modal.addProjPathTip'))
      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(nameInput,pathInput,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',close)
      const saveBtn=el(doc,'button','modal-btn is-primary',convText('modal.addProjSubmit'))
      saveBtn.type='button'
      saveBtn.title=convText('modal.addProjSubmitTip')
      saveBtn.addEventListener('click',async()=>{
        try{
          const ws=await api.addProject({name:nameInput.value.trim(),path:pathInput.value.trim()})
          if(ws&&state?.activeDraft){
            api.moveToProject(state.activeDraft.id,ws.projectId)
          }
          api.showToast(convText('toast.projectOpened'))
          close()
        }catch(err){
          errEl.textContent=err?.message||convText('modal.addProjFailed')
          errEl.hidden=false
        }
      })
      acts.append(cancelBtn,saveBtn)
      dialog.append(acts)
      queueMicrotask(()=>nameInput.focus())
    },
  },trigger)
}

function openRenameProjectModal(api,project,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close}){
      dialog.append(
        mkTitle(convText('modal.renameProjTitle')),
        el(doc,'p','modal-desc',convText('modal.renameDesc')),
      )
      const input=el(doc,'input','modal-input')
      input.type='text'
      input.maxLength=120
      input.value=project.name||''
      input.title=convText('modal.renameInputTip')
      input.setAttribute('aria-label',convText('modal.renameInputTip'))
      const errEl=el(doc,'p','modal-error')
      errEl.hidden=true
      dialog.append(input,errEl)

      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',close)
      const saveBtn=el(doc,'button','modal-btn is-primary',convText('modal.save'))
      saveBtn.type='button'
      saveBtn.title=convText('modal.saveTip')
      const commit=async()=>{
        const val=input.value.trim()
        if(!validLocalName(val)){
          errEl.textContent=convText('modal.renameErr')
          errEl.hidden=false
          return
        }
        await api.renameProject(project.id,val)
        close()
      }
      saveBtn.addEventListener('click',()=>void commit())
      input.addEventListener('keydown',ev=>{
        if(ev.key==='Enter'){ev.preventDefault();void commit()}
      })
      acts.append(cancelBtn,saveBtn)
      dialog.append(acts)
      queueMicrotask(()=>{input.focus();input.select()})
    },
  },trigger)
}

function openMoveProjectModal(api,draft,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close,state}){
      dialog.append(
        mkTitle(convText('modal.moveProjTitle')),
        el(doc,'p','modal-desc',convText('modal.moveProjDesc',{title:draft.title})),
      )
      const list=el(doc,'div','modal-option-list')
      const noneBtn=el(doc,'button',`modal-option-btn${!draft.projectId?' is-selected':''}`,convText('modal.moveProjNone'))
      noneBtn.type='button'
      noneBtn.title=convText('modal.moveProjNoneTip')
      noneBtn.addEventListener('click',()=>{
        api.moveToProject(draft.id,undefined)
        close()
      })
      list.append(noneBtn)
      for(const proj of (state?.projects||[]).filter(p=>!p.archived)){
        const b=el(doc,'button',`modal-option-btn${draft.projectId===proj.id?' is-selected':''}`,`${proj.name}  (${proj.path})`)
        b.type='button'
        b.title=convText('modal.moveProjItemTip',{name:proj.name,path:proj.path})
        b.addEventListener('click',()=>{
          api.moveToProject(draft.id,proj.id)
          api.showToast(convText('toast.movedToProject',{name:proj.name}))
          close()
        })
        list.append(b)
      }
      dialog.append(list)
      const acts=el(doc,'div','modal-actions')
      const closeBtn=el(doc,'button','modal-btn',convText('modal.close'))
      closeBtn.type='button'
      closeBtn.title=convText('modal.closeTip')
      closeBtn.addEventListener('click',close)
      acts.append(closeBtn)
      dialog.append(acts)
      queueMicrotask(()=>noneBtn.focus())
    },
  },trigger)
}

function openDeleteModal(api,draft,trigger){
  api?.openCustomDialog?.({
    render({doc,dialog,mkTitle,close}){
      dialog.append(
        mkTitle(convText('modal.deleteTitle')),
        el(doc,'p','modal-desc',convText('modal.deleteDesc',{title:draft.title})),
      )
      const acts=el(doc,'div','modal-actions')
      const cancelBtn=el(doc,'button','modal-btn',convText('modal.cancel'))
      cancelBtn.type='button'
      cancelBtn.title=convText('modal.cancelTip')
      cancelBtn.addEventListener('click',close)
      const delBtn=el(doc,'button','modal-btn is-danger',convText('modal.deleteBtn'))
      delBtn.type='button'
      delBtn.title=convText('modal.deleteConfirmTip')
      delBtn.addEventListener('click',async()=>{
        await api.deleteSession(draft.id)
        api.showToast(convText('toast.deletedTask'))
        close()
      })
      acts.append(cancelBtn,delBtn)
      dialog.append(acts)
      queueMicrotask(()=>cancelBtn.focus())
    },
  },trigger)
}

function openExternalDiscoveryModal(api,trigger){
  api?.openCustomDialog?.({
    wide:true,
    render({doc,dialog,mkTitle,close}){
      dialog.append(
        mkTitle(convText('modal.extTitle')),
        el(doc,'p','modal-desc',convText('modal.extDesc')),
      )
      let sourceFilter='all'
      let queryText=''
      let counts={total:0,claudeCode:0,codex:0}
      let items=[]
      let loading=true

      const bar=el(doc,'div','ext-disc-toolbar')
      const tabs=el(doc,'div','ext-disc-tabs')
      const searchIn=el(doc,'input','modal-input ext-disc-search')
      searchIn.type='search'
      searchIn.placeholder=convText('modal.extSearchPlaceholder')
      searchIn.title=convText('modal.extSearchTip')
      searchIn.setAttribute('aria-label',convText('modal.extSearchTip'))
      bar.append(tabs,searchIn)

      const listBox=el(doc,'div','ext-disc-list')
      dialog.append(bar,listBox)

      const renderList=()=>{
        tabs.replaceChildren()
        for(const [id,lbl] of [
          ['all',convText('modal.extAll',{count:counts.total||0})],
          ['claude-code',convText('modal.extCC',{count:counts.claudeCode||0})],
          ['codex',convText('modal.extCodex',{count:counts.codex||0})],
        ]){
          const b=el(doc,'button',`density-btn${sourceFilter===id?' is-active':''}`,lbl)
          b.type='button'
          b.title=lbl
          b.addEventListener('click',()=>{
            sourceFilter=id
            void refresh()
          })
          tabs.append(b)
        }
        listBox.replaceChildren()
        if(loading){
          listBox.append(el(doc,'p','cat-rail-hint',convText('modal.extLoading')))
          return
        }
        if(items.length===0){
          listBox.append(el(doc,'p','cat-rail-hint',convText('modal.extEmpty')))
          return
        }
        for(const it of items){
          const card=el(doc,'div','ext-disc-card')
          const info=el(doc,'div','ext-disc-info')
          const top=el(doc,'div','ext-disc-top')
          top.append(
            el(doc,'span',`ext-src-badge is-${it.source}`,it.source==='claude-code'?'Claude Code':'Codex'),
            el(doc,'strong','ext-disc-title',it.title),
          )
          const sub=el(doc,'div','ext-disc-meta',`${it.projectName||''} · ${it.model||''} · ${convText('modal.extTurns',{count:it.messageCount||0})} · ${formatRelativeTime(it.updatedAt)}`)
          info.append(top,sub)
          if(it.preview)info.append(el(doc,'p','ext-disc-preview',it.preview))

          const impBtn=el(doc,'button','modal-btn is-primary',convText('modal.extImportOpen'))
          impBtn.type='button'
          impBtn.title=convText('modal.extImportOpenTip',{title:it.title})
          impBtn.addEventListener('click',async()=>{
            impBtn.disabled=true
            try{
              const res=await api.importExternalSession?.({externalId:it.externalId,activate:true})
              api.showToast(convText('toast.extImported',{title:it.title,count:res?.eventCount||0}))
              close()
            }catch(err){
              impBtn.disabled=false
              api.showToast(err?.message||convText('modal.actionFailed'))
            }
          })
          card.append(info,impBtn)
          listBox.append(card)
        }
      }

      const refresh=async()=>{
        loading=true
        renderList()
        const res=await api.discoverExternalSessions?.({source:sourceFilter,query:queryText,limit:60})
        counts=res?.counts||{total:0,claudeCode:0,codex:0}
        items=Array.isArray(res?.items)?res.items:[]
        loading=false
        renderList()
      }

      let timer=null
      searchIn.addEventListener('input',()=>{
        queryText=searchIn.value
        clearTimeout(timer)
        timer=setTimeout(()=>void refresh(),150)
      })

      const acts=el(doc,'div','modal-actions')
      const closeBtn=el(doc,'button','modal-btn',convText('modal.close'))
      closeBtn.type='button'
      closeBtn.title=convText('modal.closeTip')
      closeBtn.addEventListener('click',close)
      acts.append(closeBtn)
      dialog.append(acts)
      void refresh()
      queueMicrotask(()=>searchIn.focus())
    },
  },trigger)
}

/**
 * Thin remote view adapter mounted ONLY when `provider:sessions` (`shiqi.sessions`) is discovered
 * over the `0.1.25` capability RPC bus. All session & project storage lives in `shiqi.sessions`'s
 * separate `stdio` worker and `S17_PLUGIN_DATA_DIR`.
 */
export function mountRemoteSessionsSlot(workbench){
  let boundApi=null
  const local={
    searchValue:'',
    searchTimer:null,
    collapsedProjects:new Set(),
    expandedWatermarks:new Set(),
    inlineRenameId:'',
    openRowMenuId:'',
    openRowMenuDropup:false,
    openProjectMenuId:'',
    lastTrigger:null,
    shell:null,
  }

  function closeLocalMenus({restoreFocus=false}={}){
    if(!local.openRowMenuId&&!local.openProjectMenuId)return
    const prev=local.lastTrigger
    local.lastTrigger=null
    local.openRowMenuId=''
    local.openProjectMenuId=''
    boundApi?.rerender?.()
    if(restoreFocus&&prev?.isConnected){
      queueMicrotask(()=>{try{prev.focus()}catch{}})
    }
  }

  function ensureRailDom(d){
    if(local.shell&&local.shell.doc===d)return local.shell
    const aside=el(d,'aside','cat-rail')
    aside.setAttribute('aria-label',convText('wb.sidebarAria'))

    const head=el(d,'div','cat-rail-head')
    const newBtn=el(d,'button','cat-rail-new-btn')
    newBtn.type='button'
    newBtn.title=convText('sidebar.newTaskTip')
    const newLeft=el(d,'span','cat-rail-new-label')
    const newText=el(d,'span',undefined,convText('sidebar.newTask'))
    newLeft.append(icon(d,'plus'),newText)
    newBtn.append(newLeft,el(d,'kbd','conv-kbd','Ctrl N'))
    newBtn.addEventListener('click',()=>{
      closeLocalMenus()
      boundApi?.openHomeNewTask?.()
    })

    const searchBox=el(d,'div','cat-rail-search-box')
    const searchInput=el(d,'input','cat-rail-search-input')
    searchInput.type='search'
    searchInput.placeholder=convText('sidebar.searchPlaceholder')
    searchInput.title=convText('sidebar.searchTip')
    searchInput.setAttribute('aria-label',convText('sidebar.searchAria'))
    const clearBtn=el(d,'button','cat-rail-search-clear','×')
    clearBtn.type='button'
    clearBtn.title=convText('sidebar.searchClearTip')
    clearBtn.setAttribute('aria-label',convText('sidebar.searchClearTip'))
    clearBtn.hidden=true
    searchInput.addEventListener('input',()=>{
      local.searchValue=searchInput.value
      clearBtn.hidden=!local.searchValue.trim()
      clearTimeout(local.searchTimer)
      local.searchTimer=setTimeout(()=>{
        void boundApi?.searchCatalog?.(local.searchValue)
      },120)
    })
    clearBtn.addEventListener('click',()=>{
      local.searchValue=''
      searchInput.value=''
      clearBtn.hidden=true
      void boundApi?.searchCatalog?.('')
      searchInput.focus()
    })
    searchBox.append(icon(d,'search','conv-icon cat-rail-search-lead'),searchInput,clearBtn)

    const attentionSlot=el(d,'div','cat-rail-attention-slot')
    head.append(newBtn,searchBox,attentionSlot)

    const scroll=el(d,'div','cat-rail-scroll')
    const foot=el(d,'div','cat-rail-foot')
    aside.append(head,scroll,foot)
    local.shell={doc:d,aside,newBtn,newText,searchInput,clearBtn,attentionSlot,scroll,foot}
    return local.shell
  }

  function buildCatalogRow(d,item,state,api,scrollEl){
    const subview=api.getSubview()
    const isSelected=state.selectedId===item.id&&subview==='conversation'
    const isMenuOpen=local.openRowMenuId===item.id
    const tone=rowTone(item,state.activeTimeline,isSelected)

    const row=el(d,'div',`cat-rail-row${isSelected?' is-selected':''}${isMenuOpen?' is-menu-open':''}`)
    row.dataset.sessionId=item.id

    const lead=el(d,'span','cat-rail-row-lead')
    if(tone!=='idle')lead.append(el(d,'span',`cat-rail-dot cat-rail-dot--${tone}`))
    row.append(lead)

    if(local.inlineRenameId===item.id){
      const input=el(d,'input','cat-rail-inline-rename')
      input.type='text'
      input.value=item.title
      input.title=convText('row.inlineRenameTip')
      input.setAttribute('aria-label',convText('row.inlineRenameTip'))
      let committed=false
      const finish=save=>{
        if(committed)return
        committed=true
        const nextTitle=input.value.trim()
        local.inlineRenameId=''
        if(save&&validLocalName(nextTitle)&&nextTitle!==item.title){
          api.renameSession(item.id,nextTitle)
        }else{
          api.rerender()
        }
      }
      input.addEventListener('keydown',ev=>{
        ev.stopPropagation()
        if(ev.key==='Enter'){ev.preventDefault();finish(true)}
        if(ev.key==='Escape'){ev.preventDefault();finish(false)}
      })
      input.addEventListener('blur',()=>finish(true))
      input.addEventListener('click',ev=>ev.stopPropagation())
      row.append(input)
      queueMicrotask(()=>{input.focus();input.select()})
    }else{
      const titleBtn=el(d,'button','cat-rail-title-btn')
      titleBtn.type='button'
      titleBtn.title=convText('row.titleTip',{title:item.title})
      titleBtn.append(el(d,'span','cat-rail-title-text',item.title))
      const snippetObj=item.contentSnippet?.text?item.contentSnippet:(item.matchSnippet?.highlights?.length?item.matchSnippet:null)
      if(snippetObj?.text){
        const snip=el(d,'span','cat-rail-snippet')
        const rawText=String(snippetObj.text)
        const ranges=Array.isArray(snippetObj.highlights)?snippetObj.highlights:[]
        let cursor=0
        for(const r of ranges){
          if(r.start>cursor)snip.append(d.createTextNode(rawText.slice(cursor,r.start)))
          snip.append(el(d,'mark','cat-rail-mark',rawText.slice(r.start,r.end)))
          cursor=r.end
        }
        if(cursor<rawText.length)snip.append(d.createTextNode(rawText.slice(cursor)))
        titleBtn.append(snip)
        row.classList.add('has-snippet')
      }
      titleBtn.addEventListener('click',()=>{
        closeLocalMenus()
        void api.selectSession(item.id)
      })
      titleBtn.addEventListener('dblclick',ev=>{
        ev.stopPropagation()
        local.inlineRenameId=item.id
        api.rerender()
      })
      row.append(titleBtn)
    }

    const tail=el(d,'div','cat-rail-tail')
    const resting=el(d,'span','cat-rail-resting')
    const timeText=rowTrailing(item,state.activeTimeline,isSelected)
    if(timeText){
      resting.append(el(d,'span',`cat-rail-time${tone==='waiting'||tone==='failed'?' is-alert':''}`,timeText))
    }
    if(item.pinned)resting.append(icon(d,'pin','conv-icon cat-rail-pin-icon'))

    const actions=el(d,'span','cat-rail-actions')
    const moreBtn=el(d,'button','cat-rail-more-btn')
    moreBtn.type='button'
    moreBtn.title=convText('row.moreTip')
    moreBtn.setAttribute('aria-label',convText('row.moreAria',{title:item.title}))
    moreBtn.setAttribute('aria-expanded',String(isMenuOpen))
    moreBtn.append(icon(d,'more'))

    const toggleRowMenu=()=>{
      if(local.openRowMenuId===item.id){
        closeLocalMenus({restoreFocus:true})
        return
      }
      api.closeWorkbenchMenus?.({restoreFocus:false})
      local.lastTrigger=moreBtn
      const sr=scrollEl.getBoundingClientRect()
      const rr=row.getBoundingClientRect()
      local.openRowMenuDropup=(sr.bottom-rr.bottom)<240&&(rr.top-sr.top)>180
      local.openRowMenuId=item.id
      local.openProjectMenuId=''
      api.rerender()
    }
    moreBtn.addEventListener('click',ev=>{ev.stopPropagation();toggleRowMenu()})
    row.addEventListener('contextmenu',ev=>{ev.preventDefault();ev.stopPropagation();toggleRowMenu()})
    actions.append(moreBtn)
    tail.append(resting,actions)
    row.append(tail)

    if(isMenuOpen){
      const resolved=api.resolveMenuActions({draft:item,state})
      row.append(buildMenu(d,resolved,{
        isDropup:local.openRowMenuDropup,
        onClose:()=>{local.openRowMenuId='';local.openProjectMenuId=''},
      }))
    }
    return row
  }

  const disposeMenus=[
    workbench.menuRegistry.register({
      id:'remote-sessions.rename',
      order:100,
      resolve:({draft})=>!draft?[]:[{
        id:'rename',
        label:convText('menu.rename'),
        tip:convText('menu.renameTip'),
        shortcut:'F2',
        run:()=>boundApi?.openRenameModal?.(draft),
      }],
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.pin',
      order:150,
      resolve:({draft})=>!draft||draft.archived?[]:[{
        id:'pin',
        label:draft.pinned?convText('menu.unpin'):convText('menu.pin'),
        tip:draft.pinned?convText('menu.unpin'):convText('menu.pin'),
        run:()=>{
          boundApi?.setPinned?.(draft.id,!draft.pinned)
          boundApi?.showToast?.(convText(draft.pinned?'toast.unpinned':'toast.pinned'))
        },
      }],
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.fork',
      order:200,
      resolve:({draft})=>!draft?[]:[{
        id:'fork',
        label:convText('menu.fork'),
        tip:convText('menu.fork'),
        run:()=>void boundApi?.forkSession?.(draft.id).then(forked=>{
          if(forked){
            boundApi?.setSubview?.('conversation')
            boundApi?.showToast?.(convText('toast.forked',{title:forked.title}))
          }
        }).catch(err=>boundApi?.showToast?.(err?.message||convText('toast.forkFailed'))),
      }],
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.project',
      order:250,
      resolve:({draft})=>!draft?[]:[{
        id:'move-project',
        label:convText('menu.moveProject'),
        tip:convText('menu.moveProject'),
        run:()=>openMoveProjectModal(boundApi,draft),
      }],
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.read',
      order:300,
      resolve:({draft})=>{
        if(!draft||String(draft.id).startsWith('unsaved-'))return []
        const isUnread=Boolean(draft.statusMeta?.unread)
        const lbl=isUnread?convText('menu.markRead'):convText('menu.markUnread')
        return [{
          id:'toggle-unread',
          label:lbl,
          tip:lbl,
          run:()=>void boundApi?.markUnread?.(draft.id,!isUnread).then(()=>{
            boundApi?.showToast?.(convText(!isUnread?'toast.markedUnread':'toast.markedRead'))
          }),
        }]
      },
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.export',
      order:400,
      resolve:({draft})=>!draft?[]:[
        {
          id:'copy-id',
          label:convText('menu.copyId'),
          tip:convText('menu.copyId'),
          dividerBefore:true,
          run:()=>{
            boundApi?.copyText?.(draft.id)
            boundApi?.showToast?.(convText('toast.copiedSessionId',{id:draft.id}))
          },
        },
        {
          id:'export-md',
          label:convText('menu.exportMd'),
          tip:convText('menu.exportMd'),
          run:()=>void boundApi?.exportMarkdown?.(draft.id).then(md=>{
            if(!md)return
            boundApi?.copyText?.(md)
            boundApi?.openPreviewModal?.(`${draft.title}.md`,md)
          }),
        },
      ],
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.archive',
      order:800,
      resolve:({draft})=>{
        if(!draft)return []
        const lbl=draft.archived?convText('menu.restoreFromArchive'):convText('menu.archive')
        return [{
          id:'archive',
          label:lbl,
          tip:lbl,
          dividerBefore:true,
          run:()=>{
            const nextArchived=!draft.archived
            boundApi?.setArchived?.(draft.id,nextArchived)
            boundApi?.showToast?.(convText(nextArchived?'toast.archived':'toast.restoredToList'))
          },
        }]
      },
    }),
    workbench.menuRegistry.register({
      id:'remote-sessions.delete',
      order:900,
      resolve:({draft})=>!draft?[]:[{
        id:'delete',
        label:convText('menu.delete'),
        tip:convText('menu.delete'),
        danger:true,
        run:()=>openDeleteModal(boundApi,draft),
      }],
    }),
  ]

  const disposeComposer=workbench.composerRegistry.register({
    id:'remote-sessions.ws-bind',
    slot:'meta-left',
    order:100,
    render({doc:d,state,popoverOpen,togglePopover,closePopover}){
      const draft=state.activeDraft
      if(!draft)return null
      const boundProj=draft.projectId
        ?(state.projects||[]).find(p=>p.id===draft.projectId)
        :state.workspace
      const wsAnchor=el(d,'div','popover-anchor')
      const wsTrigger=el(d,'button',`ws-bind-btn${popoverOpen?' is-active':''}`)
      wsTrigger.type='button'
      wsTrigger.title=boundProj
        ?convText('composer.wsBtnTipBound',{name:boundProj.name,path:boundProj.path})
        :convText('composer.wsBtnTipUnbound')
      wsTrigger.setAttribute('aria-expanded',String(Boolean(popoverOpen)))
      wsTrigger.append(
        icon(d,'folder','conv-icon pill-lead-icon'),
        el(d,'span',undefined,boundProj?boundProj.name:convText('composer.wsPickLabel')),
        icon(d,'chevronDown','conv-icon pill-chevron'),
      )
      wsTrigger.addEventListener('click',ev=>{
        ev.stopPropagation()
        closeLocalMenus()
        togglePopover(wsTrigger)
      })
      wsAnchor.append(wsTrigger)

      if(popoverOpen){
        const pop=el(d,'div','conv-popover')
        pop.setAttribute('role','menu')
        pop.setAttribute('aria-label',convText('composer.wsHeading'))
        attachRoving(d,pop,'button:not(:disabled)')
        pop.append(el(d,'div','popover-heading',convText('composer.wsHeading')))

        const noneOpt=el(d,'button',`popover-option${!draft.projectId?' is-selected':''}`)
        noneOpt.type='button'
        noneOpt.title=convText('composer.wsNoneTip')
        noneOpt.append(el(d,'strong',undefined,convText('composer.wsNone')))
        noneOpt.addEventListener('click',()=>{
          closePopover({restoreFocus:false})
          boundApi?.moveToProject?.(draft.id,undefined)
        })
        pop.append(noneOpt)

        for(const proj of (state.projects||[]).filter(p=>!p.archived)){
          const active=draft.projectId===proj.id
          const b=el(d,'button',`popover-option${active?' is-selected':''}`)
          b.type='button'
          b.title=`${proj.name} (${proj.path})`
          const rowTop=el(d,'span','popover-opt-top')
          rowTop.append(el(d,'strong',undefined,proj.name))
          if(active)rowTop.append(icon(d,'check','conv-icon opt-check'))
          b.append(rowTop,el(d,'span',undefined,proj.path))
          b.addEventListener('click',()=>{
            closePopover({restoreFocus:false})
            boundApi?.moveToProject?.(draft.id,proj.id)
            void boundApi?.openProject?.(proj.id)
          })
          pop.append(b)
        }

        pop.append(el(d,'div','popover-divider'))
        const addWsOpt=el(d,'button','popover-option')
        addWsOpt.type='button'
        addWsOpt.title=convText('composer.wsAddTip')
        addWsOpt.append(el(d,'strong',undefined,convText('composer.wsAdd')))
        addWsOpt.addEventListener('click',()=>{
          closePopover({restoreFocus:false})
          openAddProjectModal(boundApi,wsTrigger)
        })
        pop.append(addWsOpt)
        wsAnchor.append(pop)
      }
      return wsAnchor
    },
  })

  const managerProvider={
    id:'shiqi.sessions',
    bind(api){boundApi=api},
    getRenderKey:()=>`${local.searchValue.trim()}:${local.inlineRenameId}:${local.openRowMenuId}:${local.openRowMenuDropup?1:0}:${local.openProjectMenuId}:${[...local.collapsedProjects].sort().join(',')}:${[...local.expandedWatermarks].sort().join(',')}`,
    isInlineEditing:()=>Boolean(local.inlineRenameId),
    onOutsideClick(target){
      if(
        target.closest?.('.conv-context-menu')||
        target.closest?.('.cat-rail-more-btn')||
        target.closest?.('.cat-rail-proj-more-btn')
      )return
      closeLocalMenus()
    },
    handleEscape(){
      if(local.inlineRenameId){
        local.inlineRenameId=''
        boundApi?.rerender?.()
        return true
      }
      if(local.openRowMenuId||local.openProjectMenuId){
        closeLocalMenus({restoreFocus:true})
        return true
      }
      return false
    },
    closeMenus:opts=>closeLocalMenus(opts),
    subviewTitle(subview){
      return convText(subview==='archive'?'toolbar.crumbArchive':'toolbar.crumbPending')
    },
    renderSidebar({doc:d,container,state,api}){
      boundApi=api
      const sh=ensureRailDom(d)
      if(container.firstChild!==sh.aside)container.replaceChildren(sh.aside)
      sh.aside.setAttribute('aria-label',convText('wb.sidebarAria'))
      sh.newBtn.title=convText('sidebar.newTaskTip')
      sh.newText.textContent=convText('sidebar.newTask')
      sh.searchInput.placeholder=convText('sidebar.searchPlaceholder')
      sh.searchInput.title=convText('sidebar.searchTip')
      sh.searchInput.setAttribute('aria-label',convText('sidebar.searchAria'))
      sh.clearBtn.title=convText('sidebar.searchClearTip')
      sh.clearBtn.setAttribute('aria-label',convText('sidebar.searchClearTip'))

      const subview=api.getSubview()
      const attentionItems=collectAttention(state)
      sh.attentionSlot.replaceChildren()
      if(attentionItems.length>0){
        const attBtn=el(d,'button',`cat-rail-attention-btn${subview==='pending'?' is-active':''}`)
        attBtn.type='button'
        attBtn.title=convText('sidebar.attentionTip',{count:attentionItems.length})
        const left=el(d,'span','cat-rail-attention-left')
        left.append(icon(d,'shield','conv-icon cat-rail-attention-icon'),el(d,'span',undefined,convText('sidebar.attention')))
        attBtn.append(left,el(d,'span','cat-rail-attention-badge',String(attentionItems.length)))
        attBtn.addEventListener('click',()=>api.setSubview(subview==='pending'?'conversation':'pending'))
        sh.attentionSlot.append(attBtn)
      }

      const prevScrollTop=sh.scroll.scrollTop
      sh.scroll.replaceChildren()
      if(local.searchValue.trim()){
        const sec=el(d,'section','cat-rail-section')
        const head=el(d,'div','cat-rail-sec-head')
        head.append(el(d,'span','cat-rail-sec-title',convText('sidebar.searchSection')))
        sec.append(head)
        const sPage=state.catalogs.search
        if(sPage.items.length===0&&!sPage.error&&!sPage.loading){
          sec.append(el(d,'p','cat-rail-hint',convText('sidebar.searchEmpty')))
        }else if(sPage.items.length>0){
          const list=el(d,'div','cat-rail-list')
          for(const item of sPage.items)list.append(buildCatalogRow(d,item,state,api,sh.scroll))
          sec.append(list)
        }
        const pager=buildPager(d,'search',sPage,api)
        if(pager)sec.append(pager)
        sh.scroll.append(sec)
      }else{
        const pinnedItems=state.catalogs.pinned.items
        const visibleNavItems=state.catalogs.navigation.items
        const unsavedActive=state.activeDraft&&String(state.activeDraft.id).startsWith('unsaved-')?state.activeDraft:null

        const pinnedSec=el(d,'section','cat-rail-section')
        const pinHead=el(d,'div','cat-rail-sec-head')
        pinHead.append(el(d,'span','cat-rail-sec-title',convText('sidebar.pinnedSection')))
        pinnedSec.append(pinHead)
        if(pinnedItems.length===0&&!state.catalogs.pinned.error){
          pinnedSec.append(el(d,'p','cat-rail-hint',convText('sidebar.pinnedEmpty')))
        }else if(pinnedItems.length>0){
          const list=el(d,'div','cat-rail-list')
          for(const item of pinnedItems)list.append(buildCatalogRow(d,item,state,api,sh.scroll))
          pinnedSec.append(list)
        }
        const pinnedPager=buildPager(d,'pinned',state.catalogs.pinned,api)
        if(pinnedPager)pinnedSec.append(pinnedPager)
        sh.scroll.append(pinnedSec)

        const navItems=[...(unsavedActive?[unsavedActive]:[]),...visibleNavItems]
        const activeProjects=(state.projects||[]).filter(p=>!p.archived)
        const suffixMap=distinguishingPathSuffixes(activeProjects)
        const groupMode=api.getSidebarGroupBy?.()||'project'

        // Grouping Mode Switch (`按项目 | 按时间`)
        const modeRow=el(d,'div','cat-rail-group-switch')
        for(const [mKey,lblKey,tipKey] of [
          ['project','sidebar.groupProject','sidebar.groupProjectTip'],
          ['time','sidebar.groupTime','sidebar.groupTimeTip'],
        ]){
          const mBtn=el(d,'button',`cat-rail-group-btn${groupMode===mKey?' is-active':''}`,convText(lblKey))
          mBtn.type='button'
          mBtn.title=convText(tipKey)
          mBtn.addEventListener('click',()=>api.setSidebarGroupBy?.(mKey))
          modeRow.append(mBtn)
        }
        sh.scroll.append(modeRow)

        if(groupMode==='time'){
          const buckets={today:[],yesterday:[],week:[],month:[],older:[]}
          for(const item of navItems){
            const bKey=classifyTimeBucket(item.updatedAt)
            ;(buckets[bKey]||buckets.older).push(item)
          }
          for(const bKey of ['today','yesterday','week','month','older']){
            const bItems=buckets[bKey]
            if(!bItems.length)continue
            const bSec=el(d,'section','cat-rail-section')
            const bHead=el(d,'div','cat-rail-sec-head')
            bHead.append(el(d,'span','cat-rail-sec-title',convText(`sidebar.bucket.${bKey}`)))
            bSec.append(bHead)
            const list=el(d,'div','cat-rail-list')
            for(const item of bItems)list.append(buildCatalogRow(d,item,state,api,sh.scroll))
            bSec.append(list)
            sh.scroll.append(bSec)
          }
          const navPager=buildPager(d,'navigation',state.catalogs.navigation,api)
          if(navPager)sh.scroll.append(navPager)
        }else{
        const projSec=el(d,'section','cat-rail-section')
        const projHead=el(d,'div','cat-rail-sec-head')
        projHead.append(el(d,'span','cat-rail-sec-title',convText('sidebar.projectsSection')))
        const addProjBtn=el(d,'button','cat-rail-sec-icon-btn')
        addProjBtn.type='button'
        addProjBtn.title=convText('sidebar.addProjectTip')
        addProjBtn.setAttribute('aria-label',convText('sidebar.addProjectTip'))
        addProjBtn.append(icon(d,'plus'))
        addProjBtn.addEventListener('click',()=>openAddProjectModal(api,addProjBtn))
        projHead.append(addProjBtn)
        projSec.append(projHead)

        if(activeProjects.length===0){
          projSec.append(el(d,'p','cat-rail-hint',convText('sidebar.projectsEmpty')))
        }else{
          const projList=el(d,'div','cat-rail-proj-groups')
          for(const proj of activeProjects){
            const collapsed=local.collapsedProjects.has(proj.id)
            const isCurrentWs=state.workspace?.projectId===proj.id
            const projTasks=navItems.filter(it=>it.projectId===proj.id)
            const isProjMenuOpen=local.openProjectMenuId===proj.id
            const pathSuffix=proj.pathSuffix||suffixMap.get(proj.id)||''

            const group=el(d,'div',`cat-rail-proj-box${collapsed?' is-collapsed':''}`)
            const pRow=el(d,'div',`cat-rail-proj-row${isCurrentWs?' is-active-ws':''}${isProjMenuOpen?' is-menu-open':''}`)

            const toggleBtn=el(d,'button','cat-rail-proj-toggle')
            toggleBtn.type='button'
            toggleBtn.title=convText('sidebar.projectToggleTip',{name:proj.name,path:proj.path})
            toggleBtn.setAttribute('aria-expanded',String(!collapsed))
            const iconSlot=el(d,'span','cat-rail-proj-icon-slot')
            iconSlot.append(
              icon(d,'folder','conv-icon cat-rail-proj-folder'),
              icon(d,collapsed?'chevronRight':'chevronDown','conv-icon cat-rail-proj-chevron'),
            )
            toggleBtn.append(iconSlot,el(d,'span','cat-rail-proj-name',proj.name))
            if(pathSuffix)toggleBtn.append(el(d,'span','cat-rail-proj-suffix',pathSuffix))
            if(isCurrentWs)toggleBtn.append(el(d,'span','cat-rail-proj-badge',convText('sidebar.projectActiveBadge')))
            toggleBtn.addEventListener('click',()=>{
              if(collapsed)local.collapsedProjects.delete(proj.id)
              else local.collapsedProjects.add(proj.id)
              api.rerender()
            })

            const pActions=el(d,'span','cat-rail-proj-actions')
            const newInProjBtn=el(d,'button','cat-rail-proj-icon-btn')
            newInProjBtn.type='button'
            newInProjBtn.title=convText('sidebar.newInProjectTip',{name:proj.name})
            newInProjBtn.setAttribute('aria-label',newInProjBtn.title)
            newInProjBtn.append(icon(d,'plus'))
            newInProjBtn.addEventListener('click',ev=>{
              ev.stopPropagation()
              local.collapsedProjects.delete(proj.id)
              api.openHomeNewTask({projectId:proj.id})
            })

            const pMoreBtn=el(d,'button','cat-rail-proj-icon-btn cat-rail-proj-more-btn')
            pMoreBtn.type='button'
            pMoreBtn.title=convText('sidebar.projectMoreTip',{name:proj.name})
            pMoreBtn.setAttribute('aria-label',pMoreBtn.title)
            pMoreBtn.setAttribute('aria-expanded',String(isProjMenuOpen))
            pMoreBtn.append(icon(d,'more'))
            pMoreBtn.addEventListener('click',ev=>{
              ev.stopPropagation()
              if(isProjMenuOpen){closeLocalMenus({restoreFocus:true});return}
              api.closeWorkbenchMenus?.({restoreFocus:false})
              local.lastTrigger=pMoreBtn
              local.openProjectMenuId=proj.id
              local.openRowMenuId=''
              api.rerender()
            })
            pActions.append(newInProjBtn,pMoreBtn)
            pRow.append(toggleBtn,pActions)

            if(isProjMenuOpen){
              pRow.append(buildMenu(d,[
                {
                  label:convText(isCurrentWs?'sidebar.projMenu.alreadyActive':'sidebar.projMenu.setActive'),
                  run:()=>void api.openProject(proj.id),
                },
                {
                  label:convText('sidebar.projMenu.newTask'),
                  run:()=>{local.collapsedProjects.delete(proj.id);api.openHomeNewTask({projectId:proj.id})},
                },
                {
                  label:convText('sidebar.projMenu.rename'),
                  run:()=>openRenameProjectModal(api,proj,pMoreBtn),
                },
                {
                  label:convText('sidebar.projMenu.copyPath'),
                  dividerBefore:true,
                  run:()=>{api.copyText(proj.path);api.showToast(convText('toast.copiedPath',{path:proj.path}))},
                },
              ],{onClose:()=>{local.openProjectMenuId=''}}))
            }
            group.append(pRow)

            if(!collapsed){
              const nested=el(d,'div','cat-rail-proj-tasks')
              if(projTasks.length===0){
                nested.append(el(d,'p','cat-rail-proj-empty',convText('sidebar.projectTasksEmpty')))
              }else{
                const wmOpen=local.expandedWatermarks.has(proj.id)
                const visibleTasks=wmOpen||projTasks.length<=5
                  ?projTasks
                  :projTasks.filter((t,idx)=>idx<5||t.id===state.selectedId||rowTone(t,state.activeTimeline,t.id===state.selectedId)!=='idle')
                const hiddenCount=projTasks.length-visibleTasks.length
                for(const task of visibleTasks)nested.append(buildCatalogRow(d,task,state,api,sh.scroll))
                if(hiddenCount>0||wmOpen&&projTasks.length>5){
                  const wmBtn=el(d,'button','cat-rail-more-proj-btn',wmOpen?convText('sidebar.showLessProj'):convText('sidebar.showMoreProj',{count:hiddenCount}))
                  wmBtn.type='button'
                  wmBtn.title=wmOpen?convText('sidebar.showLessProjTip'):convText('sidebar.showMoreProjTip',{count:hiddenCount})
                  wmBtn.addEventListener('click',()=>{
                    if(wmOpen)local.expandedWatermarks.delete(proj.id)
                    else local.expandedWatermarks.add(proj.id)
                    api.rerender()
                  })
                  nested.append(wmBtn)
                }
              }
              group.append(nested)
            }
            projList.append(group)
          }
          projSec.append(projList)
        }
        sh.scroll.append(projSec)

        const projectIds=new Set(activeProjects.map(p=>p.id))
        const recentTasks=navItems.filter(it=>!it.projectId||!projectIds.has(it.projectId))
        const recentSec=el(d,'section','cat-rail-section')
        const recHead=el(d,'div','cat-rail-sec-head')
        recHead.append(el(d,'span','cat-rail-sec-title',convText('sidebar.recentSection')))
        recentSec.append(recHead)
        if(recentTasks.length===0&&!state.catalogs.navigation.error){
          recentSec.append(el(d,'p','cat-rail-hint',convText('sidebar.recentEmpty')))
        }else if(recentTasks.length>0){
          const list=el(d,'div','cat-rail-list')
          for(const item of recentTasks)list.append(buildCatalogRow(d,item,state,api,sh.scroll))
          recentSec.append(list)
        }
        const navPager=buildPager(d,'navigation',state.catalogs.navigation,api)
        if(navPager)recentSec.append(navPager)
        sh.scroll.append(recentSec)
        }
      }

      sh.foot.replaceChildren()
      const extBtn=el(d,'button','cat-rail-foot-btn')
      extBtn.type='button'
      extBtn.title=convText('sidebar.extBtnTip')
      const extLeft=el(d,'span','cat-rail-foot-left')
      extLeft.append(icon(d,'folder'),el(d,'span',undefined,convText('sidebar.extBtn')))
      extBtn.append(extLeft)
      extBtn.addEventListener('click',()=>openExternalDiscoveryModal(api,extBtn))
      sh.foot.append(extBtn)
      const archCount=state.catalogs.archive.items.length
      const archBtn=el(d,'button',`cat-rail-foot-btn${subview==='archive'?' is-active':''}`)
      archBtn.type='button'
      archBtn.title=convText('sidebar.archivedEntryTip')
      const archLeft=el(d,'span','cat-rail-foot-left')
      archLeft.append(icon(d,'archive'),el(d,'span',undefined,convText('sidebar.archivedEntry')))
      archBtn.append(archLeft)
      if(archCount>0)archBtn.append(el(d,'span','cat-rail-foot-count',archCount+(state.catalogs.archive.nextCursor?'+':'')))
      archBtn.addEventListener('click',()=>api.setSubview(subview==='archive'?'conversation':'archive'))
      sh.foot.append(archBtn)
      sh.scroll.scrollTop=prevScrollTop
    },
    renderSubview({doc:d,subview,state,api}){
      boundApi=api
      const isPending=subview==='pending'
      const wrap=el(d,'div','conv-subview')
      const inner=el(d,'div','conv-subview-inner')
      const head=el(d,'div','subview-header')
      const titleBlock=el(d,'div')
      titleBlock.append(
        el(d,'div','subview-eyebrow',convText(isPending?'subview.pendingEyebrow':'subview.archiveEyebrow')),
        el(d,'h2','subview-title',convText(isPending?'subview.pendingTitle':'subview.archiveTitle')),
        el(d,'p','subview-desc',convText(isPending?'subview.pendingDesc':'subview.archiveDesc')),
      )
      const backBtn=el(d,'button','subview-back-btn',convText('subview.back'))
      backBtn.type='button'
      backBtn.title=convText('subview.backTip')
      backBtn.addEventListener('click',()=>api.setSubview('conversation'))
      head.append(titleBlock,backBtn)
      inner.append(head)

      if(isPending){
        const items=collectAttention(state)
        if(items.length===0){
          inner.append(el(d,'div','subview-empty',convText('subview.pendingEmpty')))
        }else{
          const list=el(d,'div','archive-card-list')
          for(const item of items){
            const row=el(d,'div','archive-card')
            const info=el(d,'div','archive-info')
            const label=rowTrailing(item,state.activeTimeline,state.selectedId===item.id)
            info.append(
              el(d,'strong','archive-title',item.title),
              el(d,'span','archive-meta',convText('subview.statusMeta',{label})),
            )
            const openBtn=el(d,'button','subview-action-btn is-primary',convText('subview.goHandle'))
            openBtn.type='button'
            openBtn.title=convText('subview.goHandleTip',{title:item.title})
            openBtn.addEventListener('click',()=>void api.selectSession(item.id))
            row.append(info,openBtn)
            list.append(row)
          }
          inner.append(list)
        }
      }else{
        const items=state.catalogs.archive.items
        if(items.length===0&&!state.catalogs.archive.error){
          inner.append(el(d,'div','subview-empty',convText('subview.archiveEmpty')))
        }else if(items.length>0){
          const list=el(d,'div','archive-card-list')
          for(const item of items){
            const row=el(d,'div','archive-card')
            const info=el(d,'div','archive-info')
            info.append(
              el(d,'strong','archive-title',item.title),
              el(d,'span','archive-meta',convText('subview.updatedAt',{time:formatRelativeTime(item.updatedAt)})),
            )
            const acts=el(d,'div','archive-actions')
            const restoreBtn=el(d,'button','subview-action-btn',convText('subview.restore'))
            restoreBtn.type='button'
            restoreBtn.title=convText('subview.restoreTip',{title:item.title})
            restoreBtn.addEventListener('click',()=>{
              api.setArchived(item.id,false)
              api.showToast(convText('toast.restoredTitle',{title:item.title}))
            })
            const delBtn=el(d,'button','subview-action-btn is-danger',convText('subview.delete'))
            delBtn.type='button'
            delBtn.title=convText('subview.deleteTip',{title:item.title})
            delBtn.addEventListener('click',()=>openDeleteModal(api,item,delBtn))
            acts.append(restoreBtn,delBtn)
            row.append(info,acts)
            list.append(row)
          }
          inner.append(list)
        }
        const pager=buildPager(d,'archive',state.catalogs.archive,api)
        if(pager)inner.append(pager)
      }
      wrap.append(inner)
      return wrap
    },
  }

  const disposeManager=workbench.registerSessionManager(managerProvider)
  const unsubLocale=subscribeConversationLocale(()=>boundApi?.rerender?.())

  return ()=>{
    clearTimeout(local.searchTimer)
    unsubLocale()
    disposeManager()
    disposeComposer()
    for(const fn of disposeMenus)fn()
    boundApi=null
  }
}
