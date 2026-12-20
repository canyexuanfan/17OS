import {subscribePluginPlacements} from './plugin-placements.mjs'
import {SETTINGS_GROUP_ICONS} from './settings-groups.mjs'
import {shellSettingsValues,updateShellPreferences} from './shell-settings.mjs'
import {shellText} from './ui-text.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const IDLE_OPTIONS=Object.freeze(['立即释放','20 秒','60 秒','5 分钟'])

function makeSvg(doc,paths){
  const svg=doc.createElementNS(SVG_NS,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  const list=Array.isArray(paths)&&paths.length>0?paths:SETTINGS_GROUP_ICONS.extension
  for(const d of list){
    const p=doc.createElementNS(SVG_NS,'path')
    p.setAttribute('d',d)
    svg.append(p)
  }
  return svg
}

function isSessionCompanionItem(item){
  return Boolean(item?.hasConversationTab||item?.hasConversationSettings)
}

export function mountPlacementSettings(content,{
  el,
  button,
  message,
  getCatalog,
  updatePlacement,
  resetPlacements,
  getSearchQuery=()=>'',
}){
  const doc=content.ownerDocument
  const stage=el('div',undefined,'settings-stage')
  const headSlot=el('div',undefined,'place-head-slot')
  const attachedSlot=el('div',undefined,'place-attached-slot')
  attachedSlot.dataset.settingsSlot='placements'
  const bodyStage=el('div',undefined,'place-body-stage')
  stage.append(headSlot,attachedSlot,bodyStage)
  const toast=message('')
  toast.className='settings-toast'
  content.replaceChildren(stage)

  let zoneFilter='all'
  let toastTimer=0

  function announce(msg){
    toast.setAttribute('role','status')
    toast.textContent=msg
    clearTimeout(toastTimer)
    if(msg){
      toastTimer=setTimeout(()=>{
        if(toast.isConnected)toast.textContent=''
      },2400)
    }
  }

  function matchesFilter(item,query){
    if(query){
      const hay=`${item.title||''} ${item.packageTitle||''} ${item.panelTitle||''} ${item.summary||''} ${item.rawPackageId||''}`.toLowerCase()
      if(!hay.includes(query))return false
    }
    if(zoneFilter==='pinned')return item.convMode==='pinned'
    if(zoneFilter==='overflow')return item.convMode==='overflow'
    if(zoneFilter==='dock')return Boolean(item.hasPanel&&item.showInDock)
    return true
  }

  function render(){
    if(!stage.isConnected)return
    const catalog=Array.isArray(getCatalog?.())?getCatalog():[]
    const query=String(getSearchQuery?.()||'').trim().toLowerCase()
    let pinnedCount=0,overflowCount=0,dockCount=0
    for(const item of catalog){
      if(item.convMode==='pinned')pinnedCount+=1
      if(item.convMode==='overflow')overflowCount+=1
      if(item.hasPanel&&item.showInDock)dockCount+=1
    }

    headSlot.replaceChildren()
    bodyStage.replaceChildren()

    // 1. Page Header
    const head=el('header',undefined,'settings-head is-bordered')
    const headCopy=el('div',undefined,'settings-head-copy')
    headCopy.append(
      el('div',shellText('placements.eyebrow'),'settings-eyebrow'),
      el('h2',shellText('placements.title')),
      el('p',shellText('placements.subtitle'),'settings-sub'),
    )
    const headActs=el('div',undefined,'place-head-actions')
    if(zoneFilter!=='all'){
      const allBtn=button(
        shellText('placements.showAllBtn'),
        ()=>{zoneFilter='all';render()},
        shellText('placements.showAllTip'),
      )
      allBtn.className='place-ghost-btn'
      headActs.append(allBtn)
    }
    const hasCustom=catalog.some(it=>it.isCustomized)
    const resetAllBtn=button(
      shellText('placements.resetAllBtn'),
      ()=>{
        resetPlacements?.()
        zoneFilter='all'
        render()
        announce(shellText('placements.toastResetAll'))
      },
      shellText('placements.resetAllTip'),
      catalog.length===0&&!hasCustom,
    )
    resetAllBtn.className='place-ghost-btn'
    headActs.append(resetAllBtn)
    head.append(headCopy,headActs)
    headSlot.append(head)

    // 2. Spatial Window Blueprint + 3 Zone Filter Cards + Unified Idle Release Strip
    const overview=el('section',undefined,'place-overview-card')
    const schematicGrid=el('div',undefined,'place-schematic-grid')

    const miniWin=el('div',undefined,'place-mini-window')
    const miniTop=el('div',undefined,'place-mini-top')
    const dots=el('div',undefined,'place-mini-dots')
    dots.append(el('span'),el('span'),el('span'))
    miniTop.append(dots,el('span',shellText('placements.miniWindowCaption'),'place-mini-caption'))

    const miniBody=el('div',undefined,'place-mini-body')
    const miniRail=el('div',undefined,'place-mini-rail')
    miniRail.append(el('i'),el('i'),el('i'))

    const miniCenter=el('div',undefined,'place-mini-center')
    const miniZoneRow=el('div',undefined,'place-mini-zone-row')

    const z1Mini=button(
      '',
      ()=>{zoneFilter=zoneFilter==='pinned'?'all':'pinned';render()},
      shellText('placements.miniZone1Tip'),
    )
    z1Mini.className=`place-mini-zone is-subtabs${zoneFilter==='pinned'?' is-active':''}`
    z1Mini.setAttribute('aria-pressed',String(zoneFilter==='pinned'))
    z1Mini.append(el('span',shellText('placements.miniZone1')),el('strong',String(pinnedCount)))

    const z2Mini=button(
      shellText('placements.miniZone2'),
      ()=>{zoneFilter=zoneFilter==='overflow'?'all':'overflow';render()},
      shellText('placements.miniZone2Tip'),
    )
    z2Mini.className=`place-mini-zone is-overflow${zoneFilter==='overflow'?' is-active':''}`
    z2Mini.setAttribute('aria-pressed',String(zoneFilter==='overflow'))

    miniZoneRow.append(z1Mini,z2Mini)
    const chatPreview=el('div',undefined,'place-mini-chat')
    chatPreview.append(
      el('div',undefined,'place-mini-bubble'),
      el('div',undefined,'place-mini-bubble is-right'),
      el('div',undefined,'place-mini-bubble'),
    )
    miniCenter.append(miniZoneRow,chatPreview)

    const z3Mini=button(
      '',
      ()=>{zoneFilter=zoneFilter==='dock'?'all':'dock';render()},
      shellText('placements.miniZone3Tip'),
    )
    z3Mini.className=`place-mini-zone is-dock${zoneFilter==='dock'?' is-active':''}`
    z3Mini.setAttribute('aria-pressed',String(zoneFilter==='dock'))
    z3Mini.append(
      el('span',shellText('placements.miniZone3')),
      el('strong',shellText('placements.miniZone3Count',{count:dockCount})),
    )

    miniBody.append(miniRail,miniCenter,z3Mini)
    miniWin.append(miniTop,miniBody)

    const zoneCards=el('div',undefined,'place-zone-cards')
    for(const [zid,stepKey,titleKey,countKey,countVal,descKey,tipKey] of [
      ['pinned','placements.zone1Step','placements.zone1Title','placements.zone1Count',pinnedCount,'placements.zone1Desc','placements.zone1Tip'],
      ['overflow','placements.zone2Step','placements.zone2Title','placements.zone2Count',overflowCount,'placements.zone2Desc','placements.zone2Tip'],
      ['dock','placements.zone3Step','placements.zone3Title','placements.zone3Count',dockCount,'placements.zone3Desc','placements.zone3Tip'],
    ]){
      const active=zoneFilter===zid
      const cardBtn=button(
        '',
        ()=>{zoneFilter=active?'all':zid;render()},
        shellText(tipKey),
      )
      cardBtn.className=`place-zone-card${active?' is-active':''}`
      cardBtn.setAttribute('aria-pressed',String(active))
      const topLine=el('div',undefined,'place-zone-card-top')
      topLine.append(
        el('span',shellText(stepKey),'place-zone-step'),
        el('span',shellText(countKey,{count:countVal}),'place-zone-pill'),
      )
      const bodyCol=el('div',undefined,'place-zone-card-body')
      bodyCol.append(
        el('strong',shellText(titleKey),'place-zone-title'),
        el('span',shellText(descKey),'place-zone-desc'),
      )
      cardBtn.append(topLine,bodyCol)
      zoneCards.append(cardBtn)
    }

    schematicGrid.append(miniWin,zoneCards)

    // Unified Global Idle Release Duration Strip
    const curIdle=shellSettingsValues()['ui.pluginIdleRelease']||'20 秒'
    const lifecycleStrip=el('div',undefined,'place-lifecycle-strip')
    const lcInfo=el('div',undefined,'place-lifecycle-info')
    const lcCopy=el('div',undefined,'place-lifecycle-copy')
    lcCopy.append(
      el('strong',shellText('placements.idleTitle'),'place-lifecycle-title'),
      el('span',shellText('placements.idleSub'),'place-lifecycle-sub'),
    )
    lcInfo.append(el('span',undefined,'place-lifecycle-dot'),lcCopy)

    const lcSeg=el('div',undefined,'seg-control')
    lcSeg.setAttribute('role','radiogroup')
    lcSeg.setAttribute('aria-label',shellText('placements.idleTitle'))
    for(const opt of IDLE_OPTIONS){
      const isAct=curIdle===opt
      const b=button(
        opt,
        ()=>{
          if(curIdle===opt)return
          updateShellPreferences({'ui.pluginIdleRelease':opt})
          render()
          announce(shellText('placements.toastIdleSaved',{label:opt}))
        },
        shellText('placements.idleOptTip',{label:opt}),
      )
      b.className=`seg-btn${isAct?' is-active':''}`
      b.setAttribute('role','radio')
      b.setAttribute('aria-checked',String(isAct))
      lcSeg.append(b)
    }
    lifecycleStrip.append(lcInfo,lcSeg)
    overview.append(schematicGrid,lifecycleStrip)
    bodyStage.append(overview)

    // 3. Grouped 3-Column Aligned Matrices (Session Companions vs Engineering & Workbench Panels)
    const filtered=catalog.filter(item=>matchesFilter(item,query))
    if(filtered.length===0){
      const emptyCard=el('section',undefined,'place-empty-card')
      emptyCard.append(
        el('strong',shellText(catalog.length===0?'placements.emptyTitle':'placements.emptyFilterTitle'),'place-empty-title'),
        el('p',shellText('placements.emptyDesc'),'place-empty-desc'),
      )
      bodyStage.append(emptyCard)
    }else{
      const sessionItems=filtered.filter(isSessionCompanionItem)
      const workbenchItems=filtered.filter(it=>!isSessionCompanionItem(it))
      for(const [items,titleKey,subKey] of [
        [sessionItems,'placements.groupSessionTitle','placements.groupSessionSub'],
        [workbenchItems,'placements.groupWorkbenchTitle','placements.groupWorkbenchSub'],
      ]){
        if(!items.length)continue
        const grp=el('section',undefined,'setting-section-group')
        const gHead=el('div',undefined,'setting-section-head')
        gHead.append(
          el('h3',shellText(titleKey,{count:items.length}),'setting-section-title'),
          el('span',shellText(subKey),'setting-section-sub'),
        )

        const matrixCard=el('div',undefined,'place-matrix-card')
        const colHead=el('div',undefined,'place-matrix-header')
        colHead.append(
          el('span',shellText('placements.colPlugin')),
          el('span',shellText('placements.colConv')),
          el('span',shellText('placements.colDock')),
        )
        matrixCard.append(colHead)

        for(const item of items){
          const displayTitle=item.subTabTitle||item.panelTitle||item.packageTitle||item.title||item.rawPackageId
          const descText=item.summary||shellText(isSessionCompanionItem(item)?'placements.fallbackSessionDesc':'placements.fallbackPanelDesc')
          const row=el('div',undefined,'place-matrix-row')

          // Column 1: Vector Icon Badge + Name + Version + Custom Reset + Description
          const col1=el('div',undefined,'place-plugin-cell')
          const iconBox=el('span',undefined,'place-plugin-icon')
          iconBox.append(makeSvg(doc,item.iconPaths))
          const meta=el('div',undefined,'place-plugin-meta')
          const titleLine=el('div',undefined,'place-plugin-title-line')
          titleLine.append(
            el('strong',displayTitle,'place-plugin-name'),
            el('span',`v${item.version}`,'place-plugin-ver'),
          )
          if(item.isCustomized){
            const rstChip=button(
              shellText('placements.customResetBtn'),
              ()=>{
                updatePlacement?.(item.packageKey,{reset:true})
                render()
                announce(shellText('placements.toastResetOne',{title:displayTitle}))
              },
              shellText('placements.customResetTip',{title:displayTitle}),
            )
            rstChip.className='place-reset-chip'
            titleLine.append(rstChip)
          }
          const descSpan=el('span',descText,'place-plugin-desc')
          descSpan.title=descText
          meta.append(titleLine,descSpan)
          col1.append(iconBox,meta)

          // Column 2: Fixed 3-Way Conversation Header Segmented Control
          const axisSeg=el('div',undefined,'place-axis-seg')
          axisSeg.setAttribute('role','radiogroup')
          axisSeg.setAttribute('aria-label',`${displayTitle} · ${shellText('placements.colConv')}`)
          for(const [mode,lblKey,tipKey] of [
            ['pinned','placements.modePinned','placements.modePinnedTip'],
            ['overflow','placements.modeOverflow','placements.modeOverflowTip'],
            ['hidden','placements.modeHidden','placements.modeHiddenTip'],
          ]){
            const active=item.convMode===mode
            const label=shellText(lblKey)
            const mBtn=button(
              label,
              ()=>{
                if(active)return
                updatePlacement?.(item.packageKey,{convMode:mode})
                render()
                announce(shellText('placements.toastConvSaved',{title:displayTitle,mode:label}))
              },
              shellText(tipKey,{title:displayTitle}),
            )
            mBtn.className=`place-axis-btn${active?' is-active':''}`
            mBtn.setAttribute('role','radio')
            mBtn.setAttribute('aria-checked',String(active))
            axisSeg.append(mBtn)
          }

          // Column 3: Independent Side / Bottom Split Dock Switch
          const col3=el('div',undefined,'place-dock-cell')
          if(item.hasPanel){
            const dockOn=Boolean(item.showInDock)
            const stLabel=el('span',shellText(dockOn?'placements.dockOn':'placements.dockOff'),`place-dock-label${dockOn?' is-on':''}`)
            const sw=button(
              '',
              ()=>{
                const nextVal=!dockOn
                updatePlacement?.(item.packageKey,{showInDock:nextVal})
                render()
                announce(shellText(nextVal?'placements.toastDockOn':'placements.toastDockOff',{title:displayTitle}))
              },
              shellText(dockOn?'placements.dockOnTip':'placements.dockOffTip',{title:displayTitle}),
            )
            sw.className='toggle-switch'
            sw.setAttribute('role','switch')
            sw.setAttribute('aria-label',`${displayTitle} · ${shellText('placements.colDock')}`)
            sw.setAttribute('aria-checked',String(dockOn))
            col3.append(stLabel,sw)
          }else{
            const badge=el('span',shellText('placements.sessionOnlyBadge'),'place-session-only')
            badge.title=shellText('placements.sessionOnlyTip',{title:displayTitle})
            col3.append(badge)
          }

          row.append(col1,axisSeg,col3)
          matrixCard.append(row)
        }

        grp.append(gHead,matrixCard)
        bodyStage.append(grp)
      }
    }

    const foot=el('div',undefined,'settings-footer-bar')
    foot.append(toast)
    bodyStage.append(foot)
  }

  const unsub=subscribePluginPlacements(()=>render())
  render()

  return {
    attachedSlot,
    refresh:()=>render(),
    syncPlacements:()=>render(),
    dispose(){
      clearTimeout(toastTimer)
      unsub()
    },
    isBusy:()=>false,
  }
}
