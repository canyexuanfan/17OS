import {gitText,subscribeGitLocale} from './index.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const ICONS={
  branch:['M6 3v12','M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z','M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z','M18 9a9 9 0 0 1-9 9'],
  refresh:['M20 11a8 8 0 1 0-2.3 5.7','M20 4v7h-7'],
  folder:['M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
  copy:['M9 9h10v10H9z','M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  arrowDown:['M12 4v14','m7 13 5 5 5-5'],
  arrowUp:['M12 20V6','m7 11 5-5 5 5'],
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function svgEl(doc,tag,attrs={}){
  const node=doc.createElementNS(SVG_NS,tag)
  for(const [k,v] of Object.entries(attrs)){
    node.setAttribute(k,String(v))
  }
  return node
}

function icon(doc,name,className='git-icon'){
  const svg=svgEl(doc,'svg',{viewBox:'0 0 24 24','aria-hidden':'true',class:className})
  for(const d of ICONS[name]||[]){
    svg.append(svgEl(doc,'path',{d}))
  }
  return svg
}

function formatDateTime(iso){
  if(!iso)return ''
  const d=new Date(iso)
  if(Number.isNaN(d.getTime()))return iso
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
}

export async function mountPluginView(root,host){
  const doc=root.ownerDocument
  let disposed=false
  let toastTimer=null
  let tipTimer=null
  let activeTipTarget=null

  const state={
    tab:'changes', // 'changes' | 'graph' | 'branches'
    boot:null,
    repoInput:'',
    loading:false,
    busyAction:false,
    error:'',
    selectedFile:null, // { path, scope, untracked }
    diffData:null,
    commitMsg:'',
    commitAmend:false,
    confirmDiscardKey:'',
    graphData:null,
    graphZoom:1,
    selectedCommitHash:'',
    commitDetail:null,
    branchesData:null,
    newBranchName:'',
    newWorktreeBranch:'',
    stashNote:'',
  }

  const shell=el(doc,'section','git-wb')
  shell.setAttribute('aria-label',gitText('ui.aria'))
  const topBar=el(doc,'header','git-topbar')
  const alertBar=el(doc,'div','git-alert')
  alertBar.setAttribute('role','alert')
  alertBar.hidden=true
  const mainStage=el(doc,'div','git-stage')
  const toastEl=el(doc,'div','git-toast')
  toastEl.setAttribute('role','status')
  toastEl.hidden=true
  const tooltipEl=el(doc,'div','git-tooltip-bubble')
  tooltipEl.setAttribute('role','tooltip')
  tooltipEl.hidden=true

  shell.append(topBar,alertBar,mainStage,toastEl,tooltipEl)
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
    clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>{toastEl.hidden=true},2600)
  }

  function setError(msg){
    state.error=msg||''
    alertBar.textContent=state.error
    alertBar.hidden=!state.error
  }

  async function refreshAll(openPath=''){
    state.loading=true
    setError('')
    try{
      const boot=await host.callSelf(openPath?'git.openRepo':'git.bootstrap',openPath?{path:openPath}:{})
      if(disposed)return
      state.boot=boot
      state.repoInput=boot?.activePath||''
      const repo=boot?.repo
      if(repo?.isGitRepo){
        if(state.tab==='changes'){
          await ensureSelectedFileDiff(repo)
        }else if(state.tab==='graph'){
          await loadGraph(repo.repoRoot)
        }else if(state.tab==='branches'){
          state.branchesData=await host.callSelf('git.branches',{repoRoot:repo.repoRoot})
        }
      }else{
        state.diffData=null
        state.graphData=null
        state.branchesData=null
      }
    }catch(err){
      if(!disposed)setError(String(err?.message||err))
    }finally{
      if(!disposed){
        state.loading=false
        render()
      }
    }
  }

  async function ensureSelectedFileDiff(repo){
    const all=[...(repo.status?.staged||[]),...(repo.status?.worktree||[]),...(repo.status?.conflicts||[])]
    if(all.length===0){
      state.selectedFile=null
      state.diffData=null
      return
    }
    const stillExists=state.selectedFile&&all.find(f=>f.path===state.selectedFile.path&&f.scope===state.selectedFile.scope)
    const picked=stillExists||all[0]
    state.selectedFile={path:picked.path,scope:picked.scope==='staged'?'staged':'worktree',untracked:Boolean(picked.untracked)}
    state.diffData=await host.callSelf('git.diff',{
      repoRoot:repo.repoRoot,
      path:state.selectedFile.path,
      scope:state.selectedFile.scope,
      untracked:state.selectedFile.untracked,
    })
  }

  async function loadGraph(repoRoot){
    const g=await host.callSelf('git.graph',{repoRoot,limit:120})
    if(disposed)return
    state.graphData=g
    const firstHash=g?.commits?.[0]?.hash||''
    const targetHash=state.selectedCommitHash&&g?.commits?.some(c=>c.hash===state.selectedCommitHash)
      ?state.selectedCommitHash
      :firstHash
    state.selectedCommitHash=targetHash
    state.commitDetail=targetHash
      ?await host.callSelf('git.commitDetail',{repoRoot,hash:targetHash}).catch(()=>null)
      :null
  }

  async function runMutating(fn){
    if(state.busyAction)return
    state.busyAction=true
    host.setBusy?.(true)
    setError('')
    try{
      await fn()
    }catch(err){
      if(!disposed)setError(String(err?.message||err))
    }finally{
      state.busyAction=false
      host.setBusy?.(false)
      if(!disposed)render()
    }
  }

  function renderTopBar(){
    topBar.replaceChildren()
    const repo=state.boot?.repo
    const cands=state.boot?.candidates||[]
    const tc=state.boot?.toolchain

    const row1=el(doc,'div','git-topbar-row')
    const repoGroup=el(doc,'div','git-repo-bar')

    if(cands.length>0){
      const sel=el(doc,'select','git-repo-select')
      sel.title=gitText('ui.repoSelectTip')
      for(const c of cands){
        const opt=el(doc,'option',undefined,`${c.name} (${c.path})`)
        opt.value=c.path
        if(c.path===state.boot?.activePath)opt.selected=true
        sel.append(opt)
      }
      sel.addEventListener('change',()=>{
        void refreshAll(sel.value).then(()=>showToast(gitText('toast.repoOpened',{path:sel.value})))
      })
      repoGroup.append(sel)
    }

    const pathInput=el(doc,'input','git-repo-input')
    pathInput.type='text'
    pathInput.value=state.repoInput
    pathInput.placeholder=gitText('ui.repoPlaceholder')
    pathInput.title=gitText('ui.repoInputTip')
    pathInput.addEventListener('input',()=>{state.repoInput=pathInput.value})
    pathInput.addEventListener('keydown',ev=>{
      if(ev.key==='Enter'&&state.repoInput.trim()){
        void refreshAll(state.repoInput.trim()).then(()=>showToast(gitText('toast.repoOpened',{path:state.repoInput.trim()})))
      }
    })

    const openBtn=el(doc,'button','git-btn',gitText('ui.openRepo'))
    openBtn.type='button'
    openBtn.title=gitText('ui.openRepoTip')
    openBtn.addEventListener('click',()=>{
      if(state.repoInput.trim()){
        void refreshAll(state.repoInput.trim()).then(()=>showToast(gitText('toast.repoOpened',{path:state.repoInput.trim()})))
      }
    })
    repoGroup.append(pathInput,openBtn)

    const rightActs=el(doc,'div','git-top-actions')
    if(tc?.version){
      const envBadge=el(
        doc,
        'span',
        `git-env-badge${tc.managed?' is-managed':''}`,
        gitText(tc.managed?'ui.envBadgeManaged':'ui.envBadgeSystem',{version:tc.version}),
      )
      envBadge.title=gitText('ui.envBadgeTip',{source:tc.source})
      rightActs.append(envBadge)
    }

    if(repo?.isGitRepo){
      const brPill=el(doc,'button','git-branch-pill')
      brPill.type='button'
      brPill.title=gitText('tab.branchesTip')
      brPill.append(
        icon(doc,'branch'),
        el(doc,'span',undefined,repo.currentBranch||gitText('branch.detached',{hash:repo.detachedHead||'HEAD'})),
      )
      brPill.addEventListener('click',()=>{
        state.tab='branches'
        void refreshAll()
      })
      rightActs.append(brPill)

      for(const [act,lbl,tipKey] of [
        ['fetch',gitText('sync.fetch'),'sync.fetchTip'],
        ['pull',repo.behind>0?gitText('sync.pullCount',{count:repo.behind}):gitText('sync.pull'),'sync.pullTip'],
        ['push',repo.ahead>0?gitText('sync.pushCount',{count:repo.ahead}):gitText('sync.push'),'sync.pushTip'],
      ]){
        const b=el(doc,'button','git-btn')
        b.type='button'
        b.disabled=state.busyAction||!repo.hasRemote
        b.title=!repo.hasRemote?gitText('sync.noRemoteDisabledTip'):gitText(tipKey)
        if(act==='pull')b.append(icon(doc,'arrowDown'))
        if(act==='push')b.append(icon(doc,'arrowUp'))
        b.append(el(doc,'span',undefined,lbl))
        b.addEventListener('click',()=>void runMutating(async()=>{
          const nextRepo=await host.callSelf('git.sync',{repoRoot:repo.repoRoot,action:act})
          state.boot.repo=nextRepo
          showToast(gitText(act==='fetch'?'toast.fetched':act==='pull'?'toast.pulled':'toast.pushed'))
        }))
        rightActs.append(b)
      }
    }

    const refBtn=el(doc,'button','git-btn')
    refBtn.type='button'
    refBtn.title=gitText('ui.refreshTip')
    refBtn.append(icon(doc,'refresh'),el(doc,'span',undefined,gitText('ui.refresh')))
    refBtn.addEventListener('click',()=>void refreshAll())
    rightActs.append(refBtn)

    row1.append(repoGroup,rightActs)

    const row2=el(doc,'nav','git-tabs')
    for(const [tId,lblKey,tipKey] of [
      ['changes','tab.changes','tab.changesTip'],
      ['graph','tab.graph','tab.graphTip'],
      ['branches','tab.branches','tab.branchesTip'],
    ]){
      const tb=el(doc,'button',`git-tab-btn${state.tab===tId?' is-active':''}`,gitText(lblKey))
      tb.type='button'
      tb.title=gitText(tipKey)
      tb.addEventListener('click',()=>{
        state.tab=tId
        void refreshAll()
      })
      row2.append(tb)
    }

    topBar.append(row1,row2)
  }

  function renderChangesTab(repo){
    const split=el(doc,'div','git-changes-split')
    const leftPane=el(doc,'aside','git-status-col')
    const rightPane=el(doc,'section','git-diff-col')

    const {conflicts=[],staged=[],worktree=[],isClean}=repo.status||{}

    // Commit Composer Box
    const commitBox=el(doc,'div','git-commit-box')
    const msgArea=el(doc,'textarea','git-commit-textarea')
    msgArea.rows=3
    msgArea.placeholder=gitText('commit.placeholder')
    msgArea.title=gitText('commit.inputTip')
    msgArea.value=state.commitMsg
    msgArea.addEventListener('input',()=>{
      state.commitMsg=msgArea.value
      syncCommitBtnState()
    })

    const commitFoot=el(doc,'div','git-commit-foot')
    const amendBtn=el(doc,'button',`git-mini-btn${state.commitAmend?' is-active':''}`,gitText('commit.amend'))
    amendBtn.type='button'
    amendBtn.title=gitText('commit.amendTip')
    amendBtn.addEventListener('click',()=>{
      state.commitAmend=!state.commitAmend
      render()
    })

    const commitBtn=el(
      doc,
      'button',
      'git-btn is-primary git-commit-submit',
      state.commitAmend?gitText('commit.submitAmend'):gitText('commit.submit',{count:staged.length}),
    )
    commitBtn.type='button'
    function syncCommitBtnState(){
      const canStageCommit=staged.length>0||state.commitAmend
      const hasMsg=Boolean(state.commitMsg.trim())
      commitBtn.disabled=state.busyAction||!canStageCommit||!hasMsg
      commitBtn.title=!canStageCommit
        ?gitText('commit.disabledNoStagedTip')
        :(!hasMsg?gitText('commit.disabledNoMsgTip'):gitText('commit.submitTip'))
    }
    syncCommitBtnState()

    const doCommit=()=>runMutating(async()=>{
      const res=await host.callSelf('git.commit',{
        repoRoot:repo.repoRoot,
        message:state.commitMsg,
        amend:state.commitAmend,
      })
      state.commitMsg=''
      state.commitAmend=false
      state.boot.repo=res.repo
      await ensureSelectedFileDiff(res.repo)
      showToast(gitText('toast.committed',{summary:res.summary}))
    })
    commitBtn.addEventListener('click',()=>void doCommit())
    msgArea.addEventListener('keydown',ev=>{
      if((ev.ctrlKey||ev.metaKey)&&ev.key==='Enter'&&!commitBtn.disabled){
        ev.preventDefault()
        void doCommit()
      }
    })
    commitFoot.append(amendBtn,commitBtn)
    commitBox.append(msgArea,commitFoot)
    leftPane.append(commitBox)

    const listWrap=el(doc,'div','git-file-lists')

    const buildFileRow=item=>{
      const isSel=state.selectedFile?.path===item.path&&state.selectedFile?.scope===item.scope
      const row=el(doc,'div',`git-file-row${isSel?' is-selected':''}`)
      const mainBtn=el(doc,'button','git-file-pick')
      mainBtn.type='button'
      mainBtn.title=gitText('file.inspectTip',{path:item.path})
      const codeBadge=el(doc,'span',`git-code-badge is-${item.code}`,item.code)
      const pathSpan=el(doc,'span','git-file-path',item.path)
      mainBtn.append(codeBadge,pathSpan)
      if(item.originalPath){
        mainBtn.append(el(doc,'span','git-file-orig',gitText('file.renamedFrom',{from:item.originalPath})))
      }
      mainBtn.addEventListener('click',async()=>{
        state.selectedFile={path:item.path,scope:item.scope==='staged'?'staged':'worktree',untracked:Boolean(item.untracked)}
        state.diffData=await host.callSelf('git.diff',{
          repoRoot:repo.repoRoot,
          path:item.path,
          scope:state.selectedFile.scope,
          untracked:state.selectedFile.untracked,
        })
        render()
      })
      row.append(mainBtn)

      const acts=el(doc,'div','git-file-actions')
      if(item.scope==='staged'){
        const unBtn=el(doc,'button','git-row-act',gitText('file.unstage'))
        unBtn.type='button'
        unBtn.title=gitText('file.unstageTip',{path:item.path})
        unBtn.addEventListener('click',()=>void runMutating(async()=>{
          state.boot.repo=await host.callSelf('git.unstage',{repoRoot:repo.repoRoot,paths:[item.path]})
          await ensureSelectedFileDiff(state.boot.repo)
          showToast(gitText('toast.staged'))
        }))
        acts.append(unBtn)
      }else if(item.scope==='worktree'){
        const dKey=`${item.scope}:${item.path}`
        const isConfirming=state.confirmDiscardKey===dKey
        const discBtn=el(
          doc,
          'button',
          `git-row-act is-danger${isConfirming?' is-confirm':''}`,
          isConfirming?gitText('file.discardConfirm'):gitText('file.discard'),
        )
        discBtn.type='button'
        discBtn.title=gitText(isConfirming?'file.discardConfirmTip':'file.discardTip',{path:item.path})
        discBtn.addEventListener('click',()=>{
          if(!isConfirming){
            state.confirmDiscardKey=dKey
            render()
            return
          }
          state.confirmDiscardKey=''
          void runMutating(async()=>{
            state.boot.repo=await host.callSelf('git.discard',{
              repoRoot:repo.repoRoot,
              path:item.path,
              untracked:Boolean(item.untracked),
            })
            await ensureSelectedFileDiff(state.boot.repo)
            showToast(gitText('toast.discarded'))
          })
        })

        const stBtn=el(doc,'button','git-row-act',gitText('file.stage'))
        stBtn.type='button'
        stBtn.title=gitText('file.stageTip',{path:item.path})
        stBtn.addEventListener('click',()=>void runMutating(async()=>{
          state.boot.repo=await host.callSelf('git.stage',{repoRoot:repo.repoRoot,paths:[item.path]})
          await ensureSelectedFileDiff(state.boot.repo)
          showToast(gitText('toast.staged'))
        }))
        acts.append(discBtn,stBtn)
      }
      row.append(acts)
      return row
    }

    if(isClean){
      const cleanCard=el(doc,'div','git-empty-inline')
      cleanCard.append(
        el(doc,'strong',undefined,gitText('empty.cleanTitle')),
        el(doc,'p',undefined,gitText('empty.cleanDesc')),
      )
      listWrap.append(cleanCard)
    }else{
      if(conflicts.length>0){
        const sec=el(doc,'div','git-sec')
        const h=el(doc,'div','git-sec-head')
        h.append(el(doc,'strong',undefined,gitText('sec.conflicts',{count:conflicts.length})))
        sec.append(h)
        for(const item of conflicts)sec.append(buildFileRow(item))
        listWrap.append(sec)
      }

      const stSec=el(doc,'div','git-sec')
      const stHead=el(doc,'div','git-sec-head')
      stHead.append(el(doc,'strong',undefined,gitText('sec.staged',{count:staged.length})))
      if(staged.length>0){
        const unAll=el(doc,'button','git-mini-btn',gitText('sec.unstageAll'))
        unAll.type='button'
        unAll.title=gitText('sec.unstageAllTip')
        unAll.addEventListener('click',()=>void runMutating(async()=>{
          state.boot.repo=await host.callSelf('git.unstageAll',{repoRoot:repo.repoRoot})
          await ensureSelectedFileDiff(state.boot.repo)
        }))
        stHead.append(unAll)
      }
      stSec.append(stHead)
      for(const item of staged)stSec.append(buildFileRow(item))
      listWrap.append(stSec)

      const wtSec=el(doc,'div','git-sec')
      const wtHead=el(doc,'div','git-sec-head')
      wtHead.append(el(doc,'strong',undefined,gitText('sec.worktree',{count:worktree.length})))
      if(worktree.length>0){
        const stAll=el(doc,'button','git-mini-btn',gitText('sec.stageAll'))
        stAll.type='button'
        stAll.title=gitText('sec.stageAllTip')
        stAll.addEventListener('click',()=>void runMutating(async()=>{
          state.boot.repo=await host.callSelf('git.stageAll',{repoRoot:repo.repoRoot})
          await ensureSelectedFileDiff(state.boot.repo)
        }))
        wtHead.append(stAll)
      }
      wtSec.append(wtHead)
      for(const item of worktree)wtSec.append(buildFileRow(item))
      listWrap.append(wtSec)
    }
    leftPane.append(listWrap)

    // Right Diff Viewer Pane
    if(!state.selectedFile||!state.diffData){
      rightPane.append(el(doc,'div','git-diff-empty',gitText('diff.selectPrompt')))
    }else{
      const d=state.diffData
      const dHead=el(doc,'div','git-diff-head')
      dHead.append(
        el(doc,'code','git-diff-title',d.path),
        el(doc,'span','git-diff-scope',gitText(d.scope==='staged'?'diff.scopeStaged':'diff.scopeWorktree')),
      )
      rightPane.append(dHead)

      const dBody=el(doc,'div','git-diff-scroll')
      if(d.binary){
        dBody.append(el(doc,'div','git-diff-empty',gitText('diff.binary')))
      }else if(d.empty){
        dBody.append(el(doc,'div','git-diff-empty',gitText('diff.empty')))
      }else{
        for(const hunk of d.hunks||[]){
          const hBar=el(doc,'div','git-hunk-bar',hunk.header)
          dBody.append(hBar)
          for(const r of hunk.rows){
            const lineRow=el(doc,'div',`git-diff-line is-${r.type}`)
            lineRow.append(
              el(doc,'span','git-ln',r.oldNo!==null?String(r.oldNo):''),
              el(doc,'span','git-ln',r.newNo!==null?String(r.newNo):''),
              el(doc,'span','git-sign',r.type==='add'?'+':r.type==='del'?'−':' '),
              el(doc,'span','git-code',r.text),
            )
            dBody.append(lineRow)
          }
        }
        if(d.truncated){
          dBody.append(el(doc,'div','git-diff-trunc',gitText('diff.truncated',{lines:d.maxLines})))
        }
      }
      rightPane.append(dBody)
    }

    split.append(leftPane,rightPane)
    return split
  }

  /**
   * Interactive SVG Commit Graph + Commit Detail Inspector ported from `InkNexus 17°` `GitGraphDialog.tsx`
   * (100% skin-variable CSS classes — zero hardcoded color strings!).
   */
  function renderGraphTab(repo){
    const gd=state.graphData
    if(!gd||!gd.commits?.length){
      return el(doc,'div','git-center-empty',gitText('graph.empty'))
    }
    const split=el(doc,'div','git-graph-split')
    const graphCol=el(doc,'div','git-graph-col')

    const graphTools=el(doc,'div','git-graph-toolbar')
    for(const [lblKey,tipKey,fn] of [
      ['graph.zoomOut','graph.zoomOutTip',()=>{state.graphZoom=Math.max(0.75,Number((state.graphZoom-0.15).toFixed(2)));render()}],
      ['graph.zoomReset','graph.zoomResetTip',()=>{state.graphZoom=1;render()}],
      ['graph.zoomIn','graph.zoomInTip',()=>{state.graphZoom=Math.min(1.45,Number((state.graphZoom+0.15).toFixed(2)));render()}],
    ]){
      const b=el(doc,'button','git-mini-btn',gitText(lblKey))
      b.type='button'
      b.title=gitText(tipKey)
      b.addEventListener('click',fn)
      graphTools.append(b)
    }
    graphCol.append(graphTools)

    const scroll=el(doc,'div','git-graph-scroll')
    const layout=gd.layout
    const z=state.graphZoom
    const canvas=el(doc,'div','git-graph-canvas')

    const svg=svgEl(doc,'svg',{
      width:Math.round(layout.svgWidth*z),
      height:Math.round(layout.svgHeight*z),
      viewBox:`0 0 ${layout.svgWidth} ${layout.svgHeight}`,
      class:'git-dag-svg',
    })

    for(const edge of layout.edges){
      const isRelated=!state.selectedCommitHash||edge.from===state.selectedCommitHash||edge.to===state.selectedCommitHash
      const laneCls=`lane-${edge.fromLane%6}`
      const p=svgEl(doc,'path',{
        d:edge.d,
        class:`git-dag-edge ${edge.isMainline?'is-mainline':laneCls}${isRelated?'':' is-dim'}`,
      })
      svg.append(p)
    }

    for(const node of layout.nodes){
      const isSel=state.selectedCommitHash===node.hash
      const laneCls=`lane-${node.lane%6}`
      const g=svgEl(doc,'g',{
        class:`git-dag-node-group${isSel?' is-selected':''}`,
      })
      const circle=svgEl(doc,'circle',{
        cx:node.x,
        cy:node.y,
        r:node.isMerge?7.5:6,
        class:`git-dag-node ${node.isMainline?'is-mainline':laneCls}`,
      })
      g.append(circle)
      if(node.isMerge){
        g.append(svgEl(doc,'circle',{cx:node.x,cy:node.y,r:2.8,class:'git-dag-merge-core'}))
      }
      svg.append(g)
    }

    const rowsCol=el(doc,'div','git-graph-rows')
    for(const node of layout.nodes){
      const isSel=state.selectedCommitHash===node.hash
      const rowBtn=el(doc,'button',`git-commit-row${isSel?' is-selected':''}`)
      rowBtn.type='button'
      rowBtn.title=gitText('graph.nodeTip',{
        shortHash:node.shortHash,
        subject:node.subject,
        author:node.author,
      })

      const topLine=el(doc,'div','git-commit-row-top')
      topLine.append(el(doc,'code','git-sha-pill',node.shortHash))
      for(const ref of (node.refs||[]).slice(0,3)){
        topLine.append(el(doc,'span',`git-ref-pill is-${ref.kind}`,ref.name))
      }
      if(node.isMainline){
        topLine.append(el(doc,'span','git-meta-tag',gitText('graph.mainlineBadge')))
      }
      if(node.isMerge){
        topLine.append(el(doc,'span','git-meta-tag',gitText('graph.mergeBadge')))
      }
      topLine.append(el(doc,'span','git-commit-subj',node.subject))

      const metaLine=el(doc,'div','git-commit-row-meta',`${node.author} · ${formatDateTime(node.dateIso)}`)
      rowBtn.append(topLine,metaLine)
      rowBtn.addEventListener('click',async()=>{
        state.selectedCommitHash=node.hash
        state.commitDetail=await host.callSelf('git.commitDetail',{
          repoRoot:repo.repoRoot,
          hash:node.hash,
        }).catch(()=>null)
        render()
      })
      rowsCol.append(rowBtn)
    }

    canvas.append(svg,rowsCol)
    scroll.append(canvas)
    graphCol.append(scroll)

    // Commit Detail Inspector
    const detailCol=el(doc,'aside','git-detail-col')
    detailCol.append(el(doc,'h3','git-detail-heading',gitText('graph.detailHeading')))
    const det=state.commitDetail
    if(!det){
      detailCol.append(el(doc,'p','git-detail-empty',gitText('graph.detailSelect')))
    }else{
      const hashBar=el(doc,'div','git-detail-hash-bar')
      hashBar.append(el(doc,'code','git-detail-sha',det.hash))
      const cpBtn=el(doc,'button','git-mini-btn')
      cpBtn.type='button'
      cpBtn.title=gitText('graph.detailCopyHashTip')
      cpBtn.append(icon(doc,'copy'),el(doc,'span',undefined,gitText('graph.detailCopyHash')))
      cpBtn.addEventListener('click',async()=>{
        await host.copyText?.(det.hash)
        showToast(gitText('toast.copied'))
      })
      hashBar.append(cpBtn)
      detailCol.append(hashBar)

      detailCol.append(el(doc,'strong','git-detail-subj',det.subject))
      if(det.body){
        detailCol.append(el(doc,'pre','git-detail-body',det.body))
      }

      const meta=el(doc,'div','git-detail-kv')
      meta.append(
        el(doc,'div',undefined,`${gitText('graph.detailAuthor')}：${det.author} <${det.authorEmail}>`),
        el(doc,'div',undefined,`${gitText('graph.detailDate')}：${formatDateTime(det.dateIso)}`),
        el(doc,'div',undefined,gitText('graph.detailStats',{
          files:det.stats?.files||0,
          add:det.stats?.additions||0,
          del:det.stats?.deletions||0,
        })),
      )
      detailCol.append(meta)

      detailCol.append(el(doc,'h4','git-detail-subhead',gitText('graph.detailFiles',{count:det.files?.length||0})))
      const fList=el(doc,'div','git-detail-files')
      for(const f of det.files||[]){
        const r=el(doc,'div','git-detail-file-row')
        r.append(
          el(doc,'span',`git-code-badge is-${f.status}`,f.status),
          el(doc,'code','git-detail-file-path',f.originalPath?`${f.originalPath} → ${f.path}`:f.path),
        )
        fList.append(r)
      }
      detailCol.append(fList)
    }

    split.append(graphCol,detailCol)
    return split
  }

  function renderBranchesTab(repo){
    const wrap=el(doc,'div','git-branches-page')
    const bd=state.branchesData||{localBranches:[],remoteBranches:[],worktrees:[],stashes:[]}

    // 1. Branches Card
    const brCard=el(doc,'section','git-card')
    brCard.append(el(doc,'h3','git-card-title',gitText('branch.localHeading',{count:bd.localBranches.length})))

    const newBrRow=el(doc,'div','git-inline-form')
    const brIn=el(doc,'input','git-repo-input')
    brIn.type='text'
    brIn.value=state.newBranchName
    brIn.placeholder=gitText('branch.newPlaceholder')
    brIn.title=gitText('branch.newInputTip')
    brIn.addEventListener('input',()=>{state.newBranchName=brIn.value})
    const createBrBtn=el(doc,'button','git-btn is-primary',gitText('branch.createBtn'))
    createBrBtn.type='button'
    createBrBtn.title=gitText('branch.createBtnTip')
    createBrBtn.addEventListener('click',()=>void runMutating(async()=>{
      const name=state.newBranchName.trim()
      if(!name)return
      await host.callSelf('git.checkout',{repoRoot:repo.repoRoot,name,create:true})
      state.newBranchName=''
      await refreshAll()
      showToast(gitText('toast.branchSwitched',{name}))
    }))
    newBrRow.append(brIn,createBrBtn)
    brCard.append(newBrRow)

    const brList=el(doc,'div','git-card-list')
    for(const b of bd.localBranches){
      const row=el(doc,'div','git-card-row')
      const left=el(doc,'div','git-card-row-info')
      left.append(
        el(doc,'strong',undefined,b.name),
        ...(b.upstream?[el(doc,'span','git-muted-meta',`→ ${b.upstream}`)]:[]),
      )
      row.append(left)
      if(b.current){
        row.append(el(doc,'span','git-env-badge is-managed',gitText('branch.currentTag')))
      }else{
        const swBtn=el(doc,'button','git-mini-btn',gitText('branch.checkout'))
        swBtn.type='button'
        swBtn.title=gitText('branch.checkoutTip',{name:b.name})
        swBtn.addEventListener('click',()=>void runMutating(async()=>{
          await host.callSelf('git.checkout',{repoRoot:repo.repoRoot,name:b.name,create:false})
          await refreshAll()
          showToast(gitText('toast.branchSwitched',{name:b.name}))
        }))
        row.append(swBtn)
      }
      brList.append(row)
    }
    brCard.append(brList)
    wrap.append(brCard)

    // 2. Parallel Worktrees Card
    const wtCard=el(doc,'section','git-card')
    wtCard.append(el(doc,'h3','git-card-title',gitText('wt.heading')))
    const wtForm=el(doc,'div','git-inline-form')
    const wtIn=el(doc,'input','git-repo-input')
    wtIn.type='text'
    wtIn.value=state.newWorktreeBranch
    wtIn.placeholder=gitText('wt.newBranchPlaceholder')
    wtIn.title=gitText('wt.newInputTip')
    wtIn.addEventListener('input',()=>{state.newWorktreeBranch=wtIn.value})
    const wtBtn=el(doc,'button','git-btn is-primary',gitText('wt.createBtn'))
    wtBtn.type='button'
    wtBtn.title=gitText('wt.createBtnTip')
    wtBtn.addEventListener('click',()=>void runMutating(async()=>{
      const br=state.newWorktreeBranch.trim()
      if(!br)return
      const res=await host.callSelf('git.createWorktree',{repoRoot:repo.repoRoot,branch:br})
      state.newWorktreeBranch=''
      await refreshAll()
      showToast(gitText('toast.worktreeCreated',{path:res.worktreePath}))
    }))
    wtForm.append(wtIn,wtBtn)
    wtCard.append(wtForm)

    const wtList=el(doc,'div','git-card-list')
    for(const wt of bd.worktrees){
      const row=el(doc,'div','git-card-row')
      const left=el(doc,'div','git-card-row-info')
      left.append(
        el(doc,'strong',undefined,`${wt.branch||'HEAD'} (${wt.head})`),
        el(doc,'code','git-muted-meta',wt.path),
      )
      const acts=el(doc,'div','git-top-actions')
      const openWt=el(doc,'button','git-mini-btn',gitText('wt.openAsRepo'))
      openWt.type='button'
      openWt.title=gitText('wt.openAsRepoTip',{path:wt.path})
      openWt.addEventListener('click',()=>void refreshAll(wt.path))
      acts.append(openWt)
      if(wt.primary){
        acts.append(el(doc,'span','git-env-badge',gitText('wt.primaryTag')))
      }else{
        const rmWt=el(doc,'button','git-mini-btn is-danger',gitText('wt.remove'))
        rmWt.type='button'
        rmWt.title=gitText('wt.removeTip',{path:wt.path})
        rmWt.addEventListener('click',()=>void runMutating(async()=>{
          await host.callSelf('git.removeWorktree',{repoRoot:repo.repoRoot,worktreePath:wt.path})
          await refreshAll()
          showToast(gitText('toast.worktreeRemoved'))
        }))
        acts.append(rmWt)
      }
      row.append(left,acts)
      wtList.append(row)
    }
    wtCard.append(wtList)
    wrap.append(wtCard)

    // 3. Stash Card
    const stCard=el(doc,'section','git-card')
    stCard.append(el(doc,'h3','git-card-title',gitText('stash.heading')))
    const stForm=el(doc,'div','git-inline-form')
    const stIn=el(doc,'input','git-repo-input')
    stIn.type='text'
    stIn.value=state.stashNote
    stIn.placeholder=gitText('stash.notePlaceholder')
    stIn.title=gitText('stash.noteInputTip')
    stIn.addEventListener('input',()=>{state.stashNote=stIn.value})
    const stPush=el(doc,'button','git-btn',gitText('stash.pushBtn'))
    stPush.type='button'
    stPush.title=gitText('stash.pushBtnTip')
    stPush.addEventListener('click',()=>void runMutating(async()=>{
      await host.callSelf('git.stashPush',{repoRoot:repo.repoRoot,message:state.stashNote})
      state.stashNote=''
      await refreshAll()
      showToast(gitText('toast.stashSaved'))
    }))
    stForm.append(stIn,stPush)
    stCard.append(stForm)

    if(bd.stashes.length===0){
      stCard.append(el(doc,'p','git-muted-meta',gitText('stash.empty')))
    }else{
      const stList=el(doc,'div','git-card-list')
      for(const s of bd.stashes){
        const row=el(doc,'div','git-card-row')
        const left=el(doc,'div','git-card-row-info')
        left.append(el(doc,'strong',undefined,`${s.ref} · ${s.message}`),el(doc,'span','git-muted-meta',s.relTime))
        const popBtn=el(doc,'button','git-mini-btn',gitText('stash.popBtn'))
        popBtn.type='button'
        popBtn.title=gitText('stash.popBtnTip',{ref:s.ref})
        popBtn.addEventListener('click',()=>void runMutating(async()=>{
          await host.callSelf('git.stashPop',{repoRoot:repo.repoRoot,ref:s.ref})
          await refreshAll()
          showToast(gitText('toast.stashPopped'))
        }))
        row.append(left,popBtn)
        stList.append(row)
      }
      stCard.append(stList)
    }
    wrap.append(stCard)

    return wrap
  }

  function render(){
    if(disposed)return
    hideTip()
    renderTopBar()
    mainStage.replaceChildren()

    const repo=state.boot?.repo
    if(!state.boot?.activePath||!repo){
      const box=el(doc,'div','git-center-empty')
      box.append(
        el(doc,'h2',undefined,gitText('empty.noRepoTitle')),
        el(doc,'p',undefined,gitText('empty.noRepoDesc')),
      )
      mainStage.append(box)
      return
    }
    if(!repo.isGitRepo){
      const box=el(doc,'div','git-center-empty')
      box.append(
        el(doc,'h2',undefined,gitText('empty.notGitTitle')),
        el(doc,'p',undefined,gitText('empty.notGitDesc',{path:repo.path})),
      )
      const initBtn=el(doc,'button','git-btn is-primary',gitText('empty.initBtn'))
      initBtn.type='button'
      initBtn.title=gitText('empty.initBtnTip')
      initBtn.addEventListener('click',()=>void runMutating(async()=>{
        state.boot=await host.callSelf('git.init',{path:repo.path})
        showToast(gitText('toast.inited'))
      }))
      box.append(initBtn)
      mainStage.append(box)
      return
    }

    if(state.tab==='graph'){
      mainStage.append(renderGraphTab(repo))
    }else if(state.tab==='branches'){
      mainStage.append(renderBranchesTab(repo))
    }else{
      mainStage.append(renderChangesTab(repo))
    }
  }

  const unsubLocale=subscribeGitLocale(()=>render())
  await refreshAll()

  return ()=>{
    disposed=true
    hideTip()
    clearTimeout(toastTimer)
    unsubLocale()
  }
}
