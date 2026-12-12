/**
 * Semantic Tool Call Cards, Head+Tail Output Cap, ANSI Terminal Formatter,
 * Bounded Inline Diff Preview, Todo Progress Extractor, and Interactive `AskUserQuestion` Card.
 *
 * Ported & synthesized from:
 * - `InkNexus 17°` (`墨枢十七°`) structured tool cards (`Bash`, `Edit/Write`, `Read`, `Grep/Search`, `Web`, `Subagent`, `TodoWrite`, `AskUserQuestion`)
 * - `claudecodeui` `TOOL_CONFIGS` & `AskUserQuestion` interactive survey card
 * - DeepSeek Harness `headTailCap`, `DiffBlock`, `QuestionComposer`, and `TodoPanel`
 *
 * 100% zero `innerHTML`, zero inline styles (`style-src 'self'` CSP safe),
 * zero hardcoded colors, and 100% centralized locale copy via `convText`.
 */
import {formatElapsed} from './contracts.mjs'
import {safeUrl} from './markdown.mjs'
import {convText} from './ui-text.mjs'

const SVG_NS='http://www.w3.org/2000/svg'
const TOOL_ICONS={
  terminal:['m5 8 4 4-4 4','M11 16h8'],
  file:['M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z','M14 3.5V8h4'],
  diff:['M12 5v8','M8 9h8','M8 17h8'],
  search:['M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z','m15.5 15.5 3.5 3.5'],
  globe:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z','M3.5 12h17','M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z'],
  agent:['M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6z','M5.5 19a6.5 6.5 0 0 1 13 0'],
  check:['m5.5 12.5 4.2 4.2L18.5 8'],
  question:['M9.3 9a2.8 2.8 0 1 1 4.4 2.3c-.9.6-1.7 1.2-1.7 2.4','M12 17.2h.01','M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'],
  chevronRight:['m9 6 6 6-6 6'],
  chevronDown:['m6 9 6 6 6-6'],
  copy:['M9 9h10v10H9z','M5 15V5h10'],
}

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

function toolIcon(doc,name,className='conv-icon'){
  const svg=doc.createElementNS(SVG_NS,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('class',className)
  for(const d of TOOL_ICONS[name]||TOOL_ICONS.terminal){
    const p=doc.createElementNS(SVG_NS,'path')
    p.setAttribute('d',d)
    svg.append(p)
  }
  return svg
}

/**
 * Head + Tail output cap ported from DeepSeek Harness `ui-primitives/src/client/head-tail-cap.ts`.
 * Preserves both the leading context AND trailing exit status/error lines!
 */
export function headTailCap(linesOrText,maxLines=12,expanded=false){
  const lines=Array.isArray(linesOrText)
    ?linesOrText
    :String(linesOrText??'').replace(/\r\n/g,'\n').split('\n')
  if(expanded||lines.length<=maxLines){
    return {
      capped:false,
      head:lines,
      tail:[],
      hiddenCount:0,
      totalLines:lines.length,
    }
  }
  const headCount=Math.max(1,Math.ceil(maxLines*0.58))
  const tailCount=Math.max(1,maxLines-headCount)
  return {
    capped:true,
    head:lines.slice(0,headCount),
    tail:lines.slice(lines.length-tailCount),
    hiddenCount:lines.length-headCount-tailCount,
    totalLines:lines.length,
  }
}

const ANSI_COLOR_MAP=Object.freeze({
  30:'ansi-muted',90:'ansi-muted',
  31:'ansi-red',91:'ansi-red',
  32:'ansi-green',92:'ansi-green',
  33:'ansi-amber',93:'ansi-amber',
  34:'ansi-blue',94:'ansi-blue',
  35:'ansi-magenta',95:'ansi-magenta',
  36:'ansi-cyan',96:'ansi-cyan',
})

/**
 * Lightweight zero-dependency ANSI SGR parser -> CSP-safe CSS classes.
 */
export function parseAnsiSegments(input){
  const cleaned=String(input??'')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g,'')
    .replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g,'')
  const re=/\x1b\[([0-9;]*)m/g
  const segments=[]
  let bold=false
  let dim=false
  let fg=''
  let last=0

  const pushChunk=chunk=>{
    if(!chunk)return
    const cls=[]
    if(bold)cls.push('ansi-bold')
    if(dim)cls.push('ansi-dim')
    if(fg)cls.push(fg)
    segments.push({text:chunk,className:cls.join(' ')})
  }

  for(const m of cleaned.matchAll(re)){
    const idx=m.index??0
    if(idx>last)pushChunk(cleaned.slice(last,idx))
    const codes=(m[1]||'0').split(';').map(x=>Number(x)||0)
    for(const code of codes){
      if(code===0){bold=false;dim=false;fg=''}
      else if(code===1)bold=true
      else if(code===2)dim=true
      else if(code===22){bold=false;dim=false}
      else if(code===39)fg=''
      else if(ANSI_COLOR_MAP[code])fg=ANSI_COLOR_MAP[code]
    }
    last=idx+m[0].length
  }
  if(last<cleaned.length)pushChunk(cleaned.slice(last))
  return segments.length?segments:[{text:cleaned,className:''}]
}

function appendAnsiPre(doc,parent,text,className='tool-term-pre'){
  const pre=el(doc,'pre',className)
  for(const seg of parseAnsiSegments(text)){
    if(seg.className){
      pre.append(el(doc,'span',seg.className,seg.text))
    }else{
      pre.append(doc.createTextNode(seg.text))
    }
  }
  parent.append(pre)
  return pre
}

/**
 * Bounded unified diff / before-after line diff builder for inline Edit / ApplyPatch cards.
 */
export function computeInlineDiffRows({before,after,patchText='',maxRows=64}={}){
  const rawPatch=String(patchText||'').replace(/\r\n/g,'\n').trim()
  if(rawPatch&&(rawPatch.includes('@@')||rawPatch.includes('*** ')||/^[+-][^+-]/m.test(rawPatch))){
    const rows=[]
    let additions=0
    let deletions=0
    let oldNo=1
    let newNo=1
    const lines=rawPatch.split('\n')
    for(const line of lines){
      if(line.startsWith('*** ')||line.startsWith('--- ')||line.startsWith('+++ ')||line.startsWith('diff --git')){
        rows.push({type:'meta',text:line})
        continue
      }
      const hunk=/^@@\s*-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s*@@/.exec(line)
      if(hunk){
        oldNo=Number(hunk[1])||1
        newNo=Number(hunk[2])||1
        rows.push({type:'hunk',text:line})
        continue
      }
      if(line.startsWith('+')){
        additions+=1
        rows.push({type:'add',newNo:newNo++,text:line.slice(1)})
      }else if(line.startsWith('-')){
        deletions+=1
        rows.push({type:'del',oldNo:oldNo++,text:line.slice(1)})
      }else{
        rows.push({type:'ctx',oldNo:oldNo++,newNo:newNo++,text:line.startsWith(' ')?line.slice(1):line})
      }
    }
    return {
      rows:rows.slice(0,maxRows),
      truncated:rows.length>maxRows,
      totalRows:rows.length,
      additions,
      deletions,
    }
  }

  const aLines=before!==undefined&&before!==null?String(before).replace(/\r\n/g,'\n').split('\n'):[]
  const bLines=after!==undefined&&after!==null?String(after).replace(/\r\n/g,'\n').split('\n'):[]
  if(aLines.length*bLines.length>160_000){
    const rows=[
      ...aLines.map((t,idx)=>({type:'del',oldNo:idx+1,text:t})),
      ...bLines.map((t,idx)=>({type:'add',newNo:idx+1,text:t})),
    ]
    return {
      rows:rows.slice(0,maxRows),
      truncated:rows.length>maxRows,
      totalRows:rows.length,
      additions:bLines.length,
      deletions:aLines.length,
    }
  }

  // Bounded LCS diff
  const m=aLines.length
  const n=bLines.length
  const dp=Array.from({length:m+1},()=>new Uint16Array(n+1))
  for(let i=m-1;i>=0;i-=1){
    for(let j=n-1;j>=0;j-=1){
      dp[i][j]=aLines[i]===bLines[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1])
    }
  }
  const rows=[]
  let additions=0
  let deletions=0
  let i=0
  let j=0
  while(i<m&&j<n){
    if(aLines[i]===bLines[j]){
      rows.push({type:'ctx',oldNo:i+1,newNo:j+1,text:aLines[i]})
      i+=1;j+=1
    }else if(dp[i+1][j]>=dp[i][j+1]){
      deletions+=1
      rows.push({type:'del',oldNo:i+1,text:aLines[i]})
      i+=1
    }else{
      additions+=1
      rows.push({type:'add',newNo:j+1,text:bLines[j]})
      j+=1
    }
  }
  while(i<m){
    deletions+=1
    rows.push({type:'del',oldNo:i+1,text:aLines[i++]})
  }
  while(j<n){
    additions+=1
    rows.push({type:'add',newNo:j+1,text:bLines[j++]})
  }
  return {
    rows:rows.slice(0,maxRows),
    truncated:rows.length>maxRows,
    totalRows:rows.length,
    additions,
    deletions,
  }
}

export function classifyToolSemantic(ev){
  if(!ev||typeof ev!=='object')return 'generic'
  if(Array.isArray(ev.questions)&&ev.questions.length>0)return 'question'
  if(ev.subkind==='question')return 'question'
  const rawName=String(ev.toolName||'').trim().toLowerCase()
  const title=String(ev.title||'').trim()
  const lowerTitle=title.toLowerCase()
  const input=String(ev.input||'').trim()

  if(rawName==='askuserquestion'||rawName==='ask_question'||lowerTitle.startsWith('askuserquestion'))return 'question'
  if(rawName==='todowrite'||rawName==='todoread'||rawName==='update_steps'||Array.isArray(ev.todos))return 'todo'
  if(
    ev.kind==='test'||
    ['bash','terminal','shell','shell_command','run_command','exec','powershell'].includes(rawName)||
    /^(?:bash|shell|terminal|run_command)\b/i.test(title)||
    /^(?:\$\s+|rg\s+|git\s+|node\s+|npm\s+|pnpm\s+|cargo\s+|pytest\s+|python\s+)/i.test(input)
  ){
    return 'bash'
  }
  if(
    ['edit','write','multiedit','applypatch','apply_patch','notebookedit','edit_file','write_file'].includes(rawName)||
    (Array.isArray(ev.files)&&ev.files.length>0)
  ){
    return 'edit'
  }
  if(['read','read_file','view','cat'].includes(rawName)||/^read\s*[·:]/i.test(title)){
    return 'read'
  }
  if(['grep','glob','search','grep_search','find_by_name'].includes(rawName)||/^(?:grep|glob)\s*[·:]/i.test(title)){
    return 'search'
  }
  if(['websearch','webfetch','search_web','read_url_content'].includes(rawName)||/^(?:websearch|webfetch)\b/i.test(title)){
    return 'web'
  }
  if(['task','subagent','agent','invoke_subagent'].includes(rawName)||/^(?:subagent|task)\s*[·:]/i.test(title)){
    return 'subagent'
  }
  return 'generic'
}

function normalizeTodoStep(item,idx){
  const rawStatus=String(item?.status||'pending').toLowerCase()
  const status=(rawStatus==='done'||rawStatus==='completed'||rawStatus==='succeeded')
    ?'done'
    :(rawStatus==='running'||rawStatus==='in_progress'?'running':'pending')
  return {
    id:item?.id||`todo_${idx+1}`,
    title:String(item?.title||item?.content||item?.label||`Step ${idx+1}`),
    detail:item?.detail?String(item.detail):'',
    status,
  }
}

/**
 * Extracts the latest structured Todo progress snapshot from timeline events (`TodoWrite` / `plan`).
 */
export function extractLatestTodoSnapshot(events){
  const list=Array.isArray(events)?events:[]
  for(let i=list.length-1;i>=0;i-=1){
    const ev=list[i]
    const rawItems=Array.isArray(ev?.todos)&&ev.todos.length>0
      ?ev.todos
      :(Array.isArray(ev?.steps)&&ev.steps.length>0?ev.steps:null)
    if(!rawItems)continue
    const items=rawItems.slice(0,24).map(normalizeTodoStep)
    const doneCount=items.filter(s=>s.status==='done').length
    const runningCount=items.filter(s=>s.status==='running').length
    const pendingCount=items.length-doneCount-runningCount
    return {
      eventId:ev.id,
      title:ev.title||convText('todo.dockTitle'),
      items,
      doneCount,
      runningCount,
      pendingCount,
      total:items.length,
    }
  }
  return null
}

/**
 * Finds the latest unresolved `AskUserQuestion` interactive survey event in the timeline.
 */
export function extractActiveQuestionEvent(timeline){
  if(!timeline||timeline.state==='unknown_outcome')return null
  const list=Array.isArray(timeline.events)?timeline.events:[]
  for(let i=list.length-1;i>=0;i-=1){
    const ev=list[i]
    if(Array.isArray(ev?.questions)&&ev.questions.length>0&&!ev.answered&&!ev.answers){
      return ev
    }
  }
  return null
}

function parseJsonInputSafe(raw){
  if(!raw)return null
  if(typeof raw==='object')return raw
  const s=String(raw).trim()
  if(!s.startsWith('{')&&!s.startsWith('['))return null
  try{return JSON.parse(s)}catch{return null}
}

function extractExitCode(ev,output){
  if(Number.isInteger(ev.exitCode))return ev.exitCode
  const m=/(?:exit\s*code|\u9000\u51fa\u7801)\s*[:=]?\s*(-?\d+)/i.exec(String(output||''))
  return m?Number(m[1]):(ev.status==='failed'?1:(ev.status==='succeeded'?0:null))
}

/**
 * Renders an interactive or settled `AskUserQuestion` survey card (ported from `claudecodeui` + DSH `QuestionComposer`).
 */
export function renderQuestionCard(doc,ev,{
  draftState={},
  onDraftChange,
  onSubmitAnswers,
  disabled=false,
  disabledReason='',
}={}){
  const questions=Array.isArray(ev.questions)?ev.questions:[]
  const settledAnswers=ev.answers&&typeof ev.answers==='object'?ev.answers:null
  const isSettled=Boolean(ev.answered||settledAnswers)

  const card=el(doc,'article',`question-card${isSettled?' is-settled':''}`)
  const head=el(doc,'div','question-card-head')
  const badge=el(doc,'span','question-badge')
  badge.append(
    toolIcon(doc,'question','conv-icon'),
    el(doc,'span',undefined,convText(isSettled?'question.badgeAnswered':'question.badgePending')),
  )
  head.append(badge)
  if(ev.title)head.append(el(doc,'strong','question-card-title',ev.title))
  card.append(head)

  if(isSettled){
    const summaryList=el(doc,'div','question-settled-list')
    questions.forEach((q,qIdx)=>{
      const qKey=q.id||q.header||`q_${qIdx}`
      const ans=settledAnswers?.[qKey]??settledAnswers?.[q.question]??''
      const ansText=Array.isArray(ans)?ans.join(' / '):String(ans||convText('question.noAnswer'))
      const row=el(doc,'div','question-settled-row')
      row.append(
        el(doc,'span','question-settled-q',q.question||qKey),
        el(doc,'strong','question-settled-a',ansText),
      )
      summaryList.append(row)
    })
    card.append(summaryList)
    return card
  }

  const formList=el(doc,'div','question-list')
  const currentAnswers={...draftState}
  const recPattern=/\((?:\u63a8\u8350|Recommended)\)|^\uff08\u63a8\u8350\uff09/i

  // Preselect `(推荐)` / `(Recommended)` option on initial render if user hasn't chosen yet
  questions.forEach((q,qIdx)=>{
    const qKey=q.id||q.header||`q_${qIdx}`
    const opts=Array.isArray(q.options)?q.options:[]
    if(currentAnswers[qKey]===undefined){
      const rec=opts.find(o=>{
        const lbl=typeof o==='string'?o:String(o?.label||'')
        return recPattern.test(lbl)
      })
      if(rec){
        const val=typeof rec==='string'?rec:String(rec.label||'')
        currentAnswers[qKey]=q.multiSelect||q.is_multi_select?[val]:val
      }
    }

    const qBlock=el(doc,'div','question-block')
    if(q.header){
      qBlock.append(el(doc,'span','question-eyebrow',q.header))
    }
    qBlock.append(el(doc,'p','question-prompt',q.question||''))

    const multi=Boolean(q.multiSelect||q.is_multi_select)
    const optList=el(doc,'div','question-options')
    opts.forEach((opt,oIdx)=>{
      const label=typeof opt==='string'?opt:String(opt?.label||'')
      const desc=typeof opt==='object'&&opt?.description?String(opt.description):''
      const isRec=recPattern.test(label)
      const selected=multi
        ?(Array.isArray(currentAnswers[qKey])&&currentAnswers[qKey].includes(label))
        :currentAnswers[qKey]===label

      const btn=el(doc,'button',`question-opt-btn${selected?' is-selected':''}`)
      btn.type='button'
      btn.disabled=disabled
      btn.title=disabled?(disabledReason||label):(desc?`${label} — ${desc}`:label)

      const top=el(doc,'span','question-opt-top')
      const keyHint=el(doc,'kbd','conv-kbd',String(oIdx+1))
      const lblSpan=el(doc,'strong','question-opt-label',label)
      top.append(keyHint,lblSpan)
      if(isRec)top.append(el(doc,'span','question-rec-badge',convText('question.recommendedBadge')))
      if(selected)top.append(toolIcon(doc,'check','conv-icon question-opt-check'))
      btn.append(top)
      if(desc)btn.append(el(doc,'span','question-opt-desc',desc))

      btn.addEventListener('click',()=>{
        let nextVal
        if(multi){
          const prev=Array.isArray(currentAnswers[qKey])?currentAnswers[qKey]:[]
          nextVal=prev.includes(label)?prev.filter(x=>x!==label):[...prev,label]
        }else{
          nextVal=label
        }
        onDraftChange?.({...currentAnswers,[qKey]:nextVal})
      })
      optList.append(btn)
    })
    qBlock.append(optList)

    // Optional free-text supplement / "Other" input
    const customKey=`${qKey}__custom`
    const customInput=el(doc,'input','question-custom-input')
    customInput.type='text'
    customInput.disabled=disabled
    customInput.placeholder=convText('question.customPlaceholder')
    customInput.title=disabled?(disabledReason||convText('question.customTip')):convText('question.customTip')
    customInput.setAttribute('aria-label',convText('question.customTip'))
    customInput.value=String(currentAnswers[customKey]||'')
    customInput.addEventListener('input',()=>{
      currentAnswers[customKey]=customInput.value
    })
    qBlock.append(customInput)
    formList.append(qBlock)
  })

  card.append(formList)

  const actions=el(doc,'div','question-actions')
  const submitBtn=el(doc,'button','approval-btn is-primary',convText('question.submitBtn'))
  submitBtn.type='button'
  submitBtn.disabled=disabled
  submitBtn.title=disabled?(disabledReason||convText('question.submitTip')):convText('question.submitTip')
  submitBtn.addEventListener('click',()=>{
    const compiled={}
    const lines=[]
    questions.forEach((q,qIdx)=>{
      const qKey=q.id||q.header||`q_${qIdx}`
      const customVal=String(currentAnswers[`${qKey}__custom`]||'').trim()
      const chosen=currentAnswers[qKey]
      const chosenList=Array.isArray(chosen)?[...chosen]:(chosen?[String(chosen)]:[])
      if(customVal)chosenList.push(customVal)
      const finalAns=chosenList.join('; ')||convText('question.defaultConfirm')
      compiled[qKey]=finalAns
      lines.push(`- ${q.question||qKey}: ${finalAns}`)
    })
    onSubmitAnswers?.({
      eventId:ev.id,
      answers:compiled,
      formattedText:`${convText('question.replyHeader')}\n${lines.join('\n')}`,
    })
  })
  actions.append(submitBtn)
  card.append(actions)
  return card
}

/**
 * Main dispatcher for semantic tool/test timeline events.
 */
export function renderSemanticToolCard(doc,ev,{
  open=false,
  outputFullyExpanded=false,
  onToggleOpen,
  onToggleFullOutput,
  onOpenInspector,
  onCopyText,
  questionDraftState,
  onQuestionDraftChange,
  onQuestionSubmit,
  disabled=false,
  disabledReason='',
}={}){
  const semantic=classifyToolSemantic(ev)
  if(semantic==='question'){
    return renderQuestionCard(doc,ev,{
      draftState:questionDraftState,
      onDraftChange:onQuestionDraftChange,
      onSubmitAnswers:onQuestionSubmit,
      disabled,
      disabledReason,
    })
  }

  const status=ev.status||'succeeded'
  const parsedInput=parseJsonInputSafe(ev.input)
  const rawOutput=String(ev.output??ev.text??'')

  // 1. Bash / Terminal Execution Card (`$ command`, exit badge, ANSI SGR colors, head+tail cap)
  if(semantic==='bash'){
    const cmdText=parsedInput?.command
      ?(Array.isArray(parsedInput.command)?parsedInput.command.join(' '):String(parsedInput.command))
      :String(ev.input||ev.detail||ev.title||'').trim()
    const exitCode=extractExitCode(ev,rawOutput)
    const card=el(doc,'article',`tool-card tool-card--bash is-${status}${open?' is-open':''}`)

    const head=el(doc,'div','tool-card-bar')
    const toggle=el(doc,'button','tool-card-toggle')
    toggle.type='button'
    toggle.setAttribute('aria-expanded',String(open))
    toggle.title=convText('tool.bashToggleTip',{cmd:cmdText.slice(0,80)||convText('tl.kindTool')})
    toggle.append(
      el(doc,'span',`tool-status-dot is-${status}`),
      toolIcon(doc,'terminal','conv-icon tool-sem-icon'),
      el(doc,'span','tool-kind-pill',convText(ev.kind==='test'?'tl.kindTest':'tool.kindBash')),
      el(doc,'code','tool-cmd-preview',cmdText?`$ ${cmdText}`:(ev.title||'shell')),
    )
    toggle.addEventListener('click',()=>onToggleOpen?.())
    head.append(toggle)

    const metaRight=el(doc,'div','tool-card-meta')
    if(exitCode!==null){
      metaRight.append(
        el(
          doc,
          'span',
          `tool-exit-badge${exitCode===0?' is-ok':' is-err'}`,
          convText('tool.exitCode',{code:exitCode}),
        ),
      )
    }
    if(ev.durationMs)metaRight.append(el(doc,'span','tool-dur',formatElapsed(ev.durationMs)))
    if(rawOutput||cmdText){
      const copyBtn=el(doc,'button','tool-mini-icon-btn')
      copyBtn.type='button'
      copyBtn.title=convText('tool.copyOutputTip')
      copyBtn.setAttribute('aria-label',convText('tool.copyOutputTip'))
      copyBtn.append(toolIcon(doc,'copy','conv-icon'))
      copyBtn.addEventListener('click',e=>{
        e.stopPropagation()
        onCopyText?.(rawOutput||cmdText)
      })
      metaRight.append(copyBtn)
    }
    const chevBtn=el(doc,'button','tool-mini-icon-btn')
    chevBtn.type='button'
    chevBtn.title=toggle.title
    chevBtn.setAttribute('aria-label',toggle.title)
    chevBtn.append(toolIcon(doc,open?'chevronDown':'chevronRight','conv-icon'))
    chevBtn.addEventListener('click',()=>onToggleOpen?.())
    metaRight.append(chevBtn)
    head.append(metaRight)
    card.append(head)

    if(open){
      const body=el(doc,'div','tool-term-body')
      if(cmdText){
        body.append(el(doc,'div','tool-term-cmd-line',`$ ${cmdText}`))
      }
      if(rawOutput){
        const capped=headTailCap(rawOutput,12,outputFullyExpanded)
        appendAnsiPre(doc,body,capped.head.join('\n'))
        if(capped.capped){
          const expandMid=el(doc,'button','tool-cap-divider',convText('tool.expandHiddenLines',{count:capped.hiddenCount}))
          expandMid.type='button'
          expandMid.title=convText('tool.expandHiddenLinesTip',{count:capped.hiddenCount})
          expandMid.addEventListener('click',()=>onToggleFullOutput?.())
          body.append(expandMid)
          appendAnsiPre(doc,body,capped.tail.join('\n'))
        }
      }else if(!cmdText){
        body.append(el(doc,'p','tool-empty-note',convText('tl.toolEmpty')))
      }
      card.append(body)
    }
    return card
  }

  // 2. Edit / Write / ApplyPatch Inline Diff Card
  if(semantic==='edit'){
    const firstFile=(Array.isArray(ev.files)&&ev.files[0])||null
    const filePath=firstFile?.path||parsedInput?.file_path||parsedInput?.path||ev.detail||ev.title||'workspace/file'
    const beforeTxt=firstFile?.before??parsedInput?.old_string??parsedInput?.target
    const afterTxt=firstFile?.after??parsedInput?.new_string??parsedInput?.replacement??parsedInput?.content
    const patchSource=(typeof ev.input==='string'&&(ev.input.includes('*** ')||ev.input.includes('@@')))?ev.input:''
    const diffInfo=computeInlineDiffRows({before:beforeTxt,after:afterTxt,patchText:patchSource,maxRows:28})
    const addCount=typeof firstFile?.additions==='number'?firstFile.additions:diffInfo.additions
    const delCount=typeof firstFile?.deletions==='number'?firstFile.deletions:diffInfo.deletions

    const card=el(doc,'article',`tool-card tool-card--edit is-${status}${open?' is-open':''}`)
    const head=el(doc,'div','tool-card-bar')
    const toggle=el(doc,'button','tool-card-toggle')
    toggle.type='button'
    toggle.setAttribute('aria-expanded',String(open))
    toggle.title=convText('tool.editToggleTip',{path:filePath})
    toggle.append(
      el(doc,'span',`tool-status-dot is-${status}`),
      toolIcon(doc,'diff','conv-icon tool-sem-icon'),
      el(doc,'span','tool-kind-pill',convText('tool.kindEdit')),
      el(doc,'code','tool-file-pill',filePath),
    )
    toggle.addEventListener('click',()=>onToggleOpen?.())
    head.append(toggle)

    const metaRight=el(doc,'div','tool-card-meta')
    if(addCount>0||delCount>0){
      metaRight.append(
        el(doc,'span','diff-add',`+${addCount}`),
        el(doc,'span','diff-del',`−${delCount}`),
      )
    }
    const inspBtn=el(doc,'button','ghost-mini-btn',convText('tl.viewDiff'))
    inspBtn.type='button'
    inspBtn.title=convText('tl.viewDiffTip',{path:filePath})
    inspBtn.addEventListener('click',e=>{
      e.stopPropagation()
      onOpenInspector?.(filePath)
    })
    metaRight.append(inspBtn)
    head.append(metaRight)
    card.append(head)

    if(open){
      const body=el(doc,'div','tool-diff-body')
      if(diffInfo.rows.length>0){
        const table=el(doc,'div','inline-diff-list')
        for(const r of diffInfo.rows){
          const rowEl=el(doc,'div',`inline-diff-row is-${r.type}`)
          const sign=r.type==='add'?'+':r.type==='del'?'-':r.type==='hunk'?'@@':' '
          const lineNo=r.newNo??r.oldNo??''
          rowEl.append(
            el(doc,'span','inline-diff-no',String(lineNo)),
            el(doc,'span','inline-diff-sign',sign),
            el(doc,'code','inline-diff-code',r.text),
          )
          table.append(rowEl)
        }
        body.append(table)
        if(diffInfo.truncated){
          const moreBtn=el(doc,'button','tool-more',convText('tl.toolMore',{count:diffInfo.totalRows-diffInfo.rows.length}))
          moreBtn.type='button'
          moreBtn.title=convText('tl.toolMoreTip')
          moreBtn.addEventListener('click',()=>onOpenInspector?.(filePath))
          body.append(moreBtn)
        }
      }else if(rawOutput){
        appendAnsiPre(doc,body,rawOutput,'tool-io')
      }
      card.append(body)
    }
    return card
  }

  // 3. TodoWrite Checklist Card
  if(semantic==='todo'){
    const rawTodos=Array.isArray(ev.todos)?ev.todos:(Array.isArray(ev.steps)?ev.steps:(Array.isArray(parsedInput?.todos)?parsedInput.todos:[]))
    const items=rawTodos.map(normalizeTodoStep)
    const doneCount=items.filter(s=>s.status==='done').length
    const card=el(doc,'article',`tool-card tool-card--todo is-${status} is-open`)
    const head=el(doc,'div','tool-card-bar')
    const left=el(doc,'div','tool-card-static-head')
    left.append(
      toolIcon(doc,'check','conv-icon tool-sem-icon'),
      el(doc,'span','tool-kind-pill',convText('tool.kindTodo')),
      el(doc,'strong','tool-title',convText('todo.progressSummary',{done:doneCount,total:items.length})),
    )
    head.append(left)
    card.append(head)
    if(items.length>0){
      const ul=el(doc,'ul','todo-inline-list')
      for(const it of items){
        const li=el(doc,'li',`todo-inline-item is-${it.status}`)
        li.append(
          el(doc,'span','todo-inline-mark',it.status==='done'?'✓':it.status==='running'?'●':'○'),
          el(doc,'span','todo-inline-text',it.title),
        )
        ul.append(li)
      }
      card.append(ul)
    }
    return card
  }

  // 4. Read / Search / Web / Subagent / Generic Compact Card with Head+Tail Output Cap
  const kindMeta={
    read:{icon:'file',pill:convText('tool.kindRead')},
    search:{icon:'search',pill:convText('tool.kindSearch')},
    web:{icon:'globe',pill:convText('tool.kindWeb')},
    subagent:{icon:'agent',pill:convText('tool.kindSubagent')},
    generic:{icon:'terminal',pill:convText('tl.kindTool')},
  }[semantic]||{icon:'terminal',pill:convText('tl.kindTool')}

  const summaryTarget=parsedInput?.file_path||parsedInput?.path||parsedInput?.pattern||parsedInput?.query||parsedInput?.url||ev.detail||ev.title||ev.input||ev.kind
  const rangeBadge=(parsedInput?.offset||parsedInput?.StartLine)
    ?`L${parsedInput.offset||parsedInput.StartLine}${parsedInput.limit?`+${parsedInput.limit}`:(parsedInput.EndLine?`-${parsedInput.EndLine}`:'')}`
    :''

  const card=el(doc,'article',`tool-card tool-card--${semantic} is-${status}${open?' is-open':''}`)
  const head=el(doc,'button','tool-row-head')
  head.type='button'
  head.title=convText('tl.toolToggleTip',{kind:kindMeta.pill})
  head.setAttribute('aria-expanded',String(open))
  head.append(
    el(doc,'span',`tool-status-dot is-${status}`),
    toolIcon(doc,kindMeta.icon,'conv-icon tool-sem-icon'),
    el(doc,'span','tool-kind-pill',kindMeta.pill),
    el(doc,semantic==='read'?'code':'span',semantic==='read'?'tool-file-pill':'tool-title',String(summaryTarget)),
  )
  if(rangeBadge)head.append(el(doc,'span','tool-range-badge',rangeBadge))
  if(ev.durationMs)head.append(el(doc,'span','tool-dur',formatElapsed(ev.durationMs)))
  head.append(toolIcon(doc,open?'chevronDown':'chevronRight','conv-icon tool-chevron'))
  head.addEventListener('click',()=>onToggleOpen?.())
  card.append(head)

  if(open){
    const body=el(doc,'div','tool-row-body')
    if(semantic==='web'&&parsedInput?.url){
      const validHref=safeUrl(parsedInput.url)
      if(validHref){
        const linkChip=el(doc,'button','md-link-chip',validHref)
        linkChip.type='button'
        linkChip.title=convText('md.linkCopyTitle',{href:validHref})
        linkChip.addEventListener('click',()=>onCopyText?.(validHref))
        body.append(linkChip)
      }
    }
    if(ev.input&&semantic!=='read'){
      body.append(el(doc,'div','tool-io-label',convText('tl.toolInput')),el(doc,'pre','tool-io',String(ev.input)))
    }
    if(rawOutput){
      const capped=headTailCap(rawOutput,10,outputFullyExpanded)
      body.append(el(doc,'div','tool-io-label',convText('tl.toolOutput')))
      body.append(el(doc,'pre','tool-io',capped.head.join('\n')))
      if(capped.capped){
        const expandMid=el(doc,'button','tool-cap-divider',convText('tool.expandHiddenLines',{count:capped.hiddenCount}))
        expandMid.type='button'
        expandMid.title=convText('tool.expandHiddenLinesTip',{count:capped.hiddenCount})
        expandMid.addEventListener('click',()=>onToggleFullOutput?.())
        body.append(expandMid)
        body.append(el(doc,'pre','tool-io',capped.tail.join('\n')))
      }
      if(capped.totalLines>14){
        const inspMore=el(doc,'button','tool-more',convText('tool.openFullInInspector',{count:capped.totalLines}))
        inspMore.type='button'
        inspMore.title=convText('tl.toolMoreTip')
        inspMore.addEventListener('click',()=>onOpenInspector?.(''))
        body.append(inspMore)
      }
    }
    if(!ev.input&&!rawOutput){
      body.append(el(doc,'p','inspector-muted',convText('tl.toolEmpty')))
    }
    card.append(body)
  }
  return card
}
