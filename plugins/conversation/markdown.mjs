/**
 * Safe DOM-based Markdown renderer ported from F-drive `apps/desktop/src/renderer/markdown/`,
 * DeepSeek Harness `ui-primitives/src/client/markdown/diff-fence.ts`, and `InkNexus 17°` / `CodePilot`.
 *
 * Zero `innerHTML`, zero inline styles (`style-src 'self'` CSP safe).
 * Supports:
 * - Headings h1-h6, GFM tables with column alignment, task lists, custom-start ordered lists, strikethrough
 * - GitHub Callouts (`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`)
 * - Unified Diff fenced blocks (```diff / ```patch) with `+A / -D` hunk budget coloring
 * - Zero-dependency syntax token classes (`.md-tok-*`) + CSS-counter line numbers (never pollutes copy selection!)
 * - Code block `自动换行` (Wrap) toggle + `>28` line collapsible bar
 * - Safe URL validation & click-to-copy links, file-anchor chips, and non-auto-loading image chips.
 */

export const MAX_MARKDOWN_BYTES=262_144
const CODE_COLLAPSE_THRESHOLD=28

import {convText} from './ui-text.mjs'

const encoder=new TextEncoder()

function el(doc,tag,className,text){
  const node=doc.createElement(tag)
  if(className)node.className=className
  if(text!==undefined)node.textContent=text
  return node
}

export function decodeEntities(value){
  const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'}
  return String(value||'').replace(/&(#(?:x[0-9a-f]+|\d+)|amp|lt|gt|quot|apos|nbsp);/gi,(match,entity)=>{
    if(entity[0]!=='#')return named[entity.toLowerCase()]??match
    const point=entity[1]?.toLowerCase()==='x'?parseInt(entity.slice(2),16):parseInt(entity.slice(1),10)
    return point>0&&point<=0x10ffff&&!(point>=0xd800&&point<=0xdfff)?String.fromCodePoint(point):'\ufffd'
  })
}

export function safeUrl(value){
  const decoded=decodeEntities(String(value||'').trim())
  if(
    decoded.length>4096||
    !/^https?:\/\//i.test(decoded)||
    /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\]/u.test(decoded)
  ){
    return null
  }
  try{
    const url=new URL(decoded)
    if(!['https:','http:'].includes(url.protocol)||!url.hostname||url.username||url.password)return null
    return url.href
  }catch{
    return null
  }
}

/**
 * Unified diff fence parser ported from DeepSeek Harness `ui-primitives/src/client/markdown/diff-fence.ts`.
 */
export function parseDiffFence(codeText){
  const lines=String(codeText??'').replace(/\r\n/g,'\n').split('\n')
  const rows=[]
  let additions=0
  let deletions=0
  let oldBudget=0
  let newBudget=0
  let inHunk=false

  for(const line of lines){
    const hunk=/^@@\s*-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s*@@/.exec(line)
    if(hunk){
      inHunk=true
      oldBudget=hunk[2]!==undefined?Number(hunk[2]):1
      newBudget=hunk[4]!==undefined?Number(hunk[4]):1
      rows.push({kind:'hunk',text:line})
      continue
    }
    if(!inHunk&&(line.startsWith('diff --git ')||line.startsWith('index ')||line.startsWith('--- ')||line.startsWith('+++ ')||line.startsWith('*** '))){
      rows.push({kind:'meta',text:line})
      continue
    }
    if(line.startsWith('+')&&(!line.startsWith('+++ ')||inHunk&&newBudget>0)){
      if(inHunk&&newBudget>0)newBudget-=1
      additions+=1
      rows.push({kind:'add',text:line})
    }else if(line.startsWith('-')&&(!line.startsWith('--- ')||inHunk&&oldBudget>0)){
      if(inHunk&&oldBudget>0)oldBudget-=1
      deletions+=1
      rows.push({kind:'del',text:line})
    }else{
      if(inHunk&&oldBudget>0&&newBudget>0){
        oldBudget-=1
        newBudget-=1
      }
      rows.push({kind:'ctx',text:line})
    }
  }
  return {rows,additions,deletions}
}

const KW_COMMON=new Set([
  'async','await','break','case','catch','class','const','continue','def','default','delete','do',
  'elif','else','enum','export','extends','false','finally','fn','for','from','func','function',
  'if','impl','import','in','interface','let','loop','match','mod','mut','new','nil','None',
  'null','package','pub','raise','return','self','static','struct','super','switch','this',
  'throw','trait','true','True','False','try','type','typeof','undefined','use','var','void',
  'where','while','with','yield',
])

const TOKEN_RE=/(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g

/**
 * Lightweight zero-dependency single-line syntax tokenizer -> CSP-safe CSS token classes.
 */
export function tokenizeCodeLine(line,lang=''){
  const l=String(lang||'').toLowerCase()
  if(!line||l==='text'||l==='plain'||l==='txt')return [{text:line,cls:''}]
  const isHashComment=['py','python','sh','bash','zsh','shell','yaml','yml','toml','ps1','powershell','rb'].includes(l)
  const isSlashComment=!['py','python','yaml','yml','html','xml'].includes(l)
  const out=[]
  let last=0
  for(const m of line.matchAll(TOKEN_RE)){
    const idx=m.index??0
    const tok=m[0]
    if(tok.startsWith('//')&&!isSlashComment)continue
    if(tok.startsWith('#')&&!isHashComment)continue
    if(idx>last)out.push({text:line.slice(last,idx),cls:''})
    let cls=''
    if((tok.startsWith('//')&&isSlashComment)||(tok.startsWith('#')&&isHashComment)){
      cls='md-tok-cmt'
    }else if(tok.startsWith('"')||tok.startsWith("'")||tok.startsWith('`')){
      const after=line.slice(idx+tok.length).trimStart()
      cls=(l==='json'&&after.startsWith(':'))?'md-tok-key':'md-tok-str'
    }else if(/^\d/.test(tok)){
      cls='md-tok-num'
    }else if(KW_COMMON.has(tok)){
      cls='md-tok-kw'
    }else if(line[idx+tok.length]==='('){
      cls='md-tok-fn'
    }
    out.push({text:tok,cls})
    last=idx+tok.length
  }
  if(last<line.length)out.push({text:line.slice(last),cls:''})
  return out.length?out:[{text:line,cls:''}]
}

const INLINE_TOKEN=/(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|!\[[^\]\n]*\]\([^)\n]+\)|\[[^\]\n]+\]\([^)\n]+\))/g

export function appendInlineMarkdown(doc,parent,text,handlers={}){
  const raw=String(text||'')
  let lastIndex=0
  for(const match of raw.matchAll(INLINE_TOKEN)){
    const idx=match.index??0
    if(idx>lastIndex){
      parent.append(doc.createTextNode(decodeEntities(raw.slice(lastIndex,idx))))
    }
    const token=match[0]
    if(token.startsWith('`')&&token.endsWith('`')){
      parent.append(el(doc,'code','md-inline-code',token.slice(1,-1)))
    }else if(token.startsWith('**')&&token.endsWith('**')){
      const strong=el(doc,'strong')
      appendInlineMarkdown(doc,strong,token.slice(2,-2),handlers)
      parent.append(strong)
    }else if(token.startsWith('~~')&&token.endsWith('~~')){
      const del=el(doc,'del','md-del')
      appendInlineMarkdown(doc,del,token.slice(2,-2),handlers)
      parent.append(del)
    }else if(token.startsWith('*')&&token.endsWith('*')){
      const em=el(doc,'em')
      appendInlineMarkdown(doc,em,token.slice(1,-1),handlers)
      parent.append(em)
    }else if(token.startsWith('![')){
      const closeBracket=token.indexOf('](')
      const alt=decodeEntities(token.slice(2,closeBracket)).trim()
      const href=safeUrl(token.slice(closeBracket+2,-1))
      const chip=el(doc,href?'button':'span','md-image-chip')
      if(href){
        chip.type='button'
        chip.title=convText('md.imgCopyTitle',{href})
        chip.addEventListener('click',()=>{
          handlers.onCopyLink?.(href)??handlers.onCopy?.(href)
        })
      }else{
        chip.title=convText('md.imgPrivacyTitle')
      }
      chip.append(
        el(doc,'span','md-image-label',alt?convText('md.imgLabelAlt',{alt}):convText('md.imgLabel')),
        el(doc,'small','md-image-note',convText('md.imgNote')),
      )
      parent.append(chip)
    }else if(token.startsWith('[')){
      const closeBracket=token.indexOf('](')
      const label=token.slice(1,closeBracket)
      const rawHref=token.slice(closeBracket+2,-1)
      const validHref=safeUrl(rawHref)
      const fileRef=/^(?:file:\/\/\/|[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+(?:#L\d+(?:-L?\d+)?)?$)/.test(rawHref.trim())?rawHref.trim():null
      if(validHref){
        const btn=el(doc,'button','md-link-chip')
        btn.type='button'
        btn.title=convText('md.linkCopyTitle',{href:validHref})
        btn.setAttribute('aria-label',convText('md.linkCopyAria',{href:validHref}))
        appendInlineMarkdown(doc,btn,label,handlers)
        btn.addEventListener('click',()=>{
          if(typeof handlers.onCopyLink==='function')handlers.onCopyLink(validHref)
          else if(typeof handlers.onCopy==='function')handlers.onCopy(validHref)
          else if(globalThis.navigator?.clipboard?.writeText){
            void globalThis.navigator.clipboard.writeText(validHref).catch(()=>{})
          }
        })
        parent.append(btn)
      }else if(fileRef){
        const cleanPath=fileRef.replace(/^file:\/\/\//,'')
        const chip=el(doc,'button','md-file-chip')
        chip.type='button'
        chip.title=convText('md.fileCopyTitle',{path:cleanPath})
        appendInlineMarkdown(doc,chip,label,handlers)
        chip.addEventListener('click',()=>{
          if(typeof handlers.onCopy==='function')handlers.onCopy(cleanPath)
          else if(globalThis.navigator?.clipboard?.writeText){
            void globalThis.navigator.clipboard.writeText(cleanPath).catch(()=>{})
          }
        })
        parent.append(chip)
      }else{
        const bad=el(doc,'span','md-invalid-link')
        bad.title=convText('md.linkInvalidTitle')
        appendInlineMarkdown(doc,bad,label,handlers)
        bad.append(el(doc,'small',undefined,convText('md.linkInvalidSuffix')))
        parent.append(bad)
      }
    }
    lastIndex=idx+token.length
  }
  if(lastIndex<raw.length){
    parent.append(doc.createTextNode(decodeEntities(raw.slice(lastIndex))))
  }
}

function isTableDivider(line){
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line.trim())
}

function splitTableCells(line){
  let s=line.trim()
  if(s.startsWith('|'))s=s.slice(1)
  if(s.endsWith('|'))s=s.slice(0,-1)
  return s.split('|').map(c=>c.trim())
}

function parseTableAlignments(dividerLine){
  return splitTableCells(dividerLine).map(cell=>{
    const left=cell.startsWith(':')
    const right=cell.endsWith(':')
    if(left&&right)return 'center'
    if(right)return 'right'
    return 'left'
  })
}

export function renderMarkdown(doc,source,{onCopy,onCopyLink}={}){
  const root=el(doc,'div','markdown-body')
  const textSource=String(source||'')
  const handlers={onCopy,onCopyLink}

  if(textSource.length>MAX_MARKDOWN_BYTES||encoder.encode(textSource).byteLength>MAX_MARKDOWN_BYTES){
    const fallback=el(doc,'pre','md-pre',textSource.slice(0,MAX_MARKDOWN_BYTES))
    root.append(
      el(doc,'p','md-limit-note',convText('md.oversizeNote')),
      fallback,
    )
    return root
  }

  const lines=textSource.replace(/\r\n/g,'\n').split('\n')
  let i=0

  while(i<lines.length){
    const line=lines[i]
    const trimmed=line.trim()

    if(!trimmed){
      i+=1
      continue
    }

    // Fenced code block (with diff fence support, CSS-counter line numbers, wrap toggle, and >28 line collapse)
    if(trimmed.startsWith('```')){
      const rawLang=trimmed.slice(3).trim().split(/\s/,1)[0]||''
      const cleanLang=/^[\w+.-]{1,32}$/.test(rawLang)?rawLang:''
      const displayLang=cleanLang||convText('md.defaultCodeLang')
      const lowerLang=cleanLang.toLowerCase()
      i+=1
      const buf=[]
      while(i<lines.length&&!lines[i].trim().startsWith('```')){
        buf.push(lines[i])
        i+=1
      }
      if(i<lines.length)i+=1
      const codeText=buf.join('\n')
      const isDiffLang=lowerLang==='diff'||lowerLang==='patch'
      const diffParsed=isDiffLang?parseDiffFence(codeText):null

      const block=el(doc,'div',`md-code-block${isDiffLang?' is-diff-block':''}`)
      const head=el(doc,'div','md-code-head')
      const headLeft=el(doc,'div','md-code-head-left')
      headLeft.append(el(doc,'span','md-code-lang',displayLang))
      if(diffParsed&&(diffParsed.additions>0||diffParsed.deletions>0)){
        headLeft.append(
          el(doc,'span','diff-add',`+${diffParsed.additions}`),
          el(doc,'span','diff-del',`−${diffParsed.deletions}`),
        )
      }else if(buf.length>1){
        headLeft.append(el(doc,'span','md-code-lines-count',convText('md.lineCount',{count:buf.length})))
      }
      head.append(headLeft)

      const headActs=el(doc,'div','md-code-actions')
      const pre=el(doc,'pre',`md-pre has-line-numbers${buf.length>CODE_COLLAPSE_THRESHOLD?' is-collapsed':''}`)
      pre.tabIndex=0
      pre.setAttribute('aria-label',convText('md.codeScrollAria'))

      const wrapBtn=el(doc,'button','md-code-copy',convText('md.wrapCode'))
      wrapBtn.type='button'
      wrapBtn.title=convText('md.wrapCodeTitle')
      wrapBtn.setAttribute('aria-pressed','false')
      wrapBtn.addEventListener('click',()=>{
        const wrapped=pre.classList.toggle('is-wrapped')
        wrapBtn.classList.toggle('is-active',wrapped)
        wrapBtn.setAttribute('aria-pressed',String(wrapped))
      })

      const copyBtn=el(doc,'button','md-code-copy',convText('md.copyCode'))
      copyBtn.type='button'
      copyBtn.title=convText('md.copyCodeTitle')
      copyBtn.setAttribute('aria-label',convText('md.copyCodeTitle'))
      copyBtn.addEventListener('click',()=>{
        if(typeof onCopy==='function')onCopy(codeText)
        else if(globalThis.navigator?.clipboard?.writeText){
          void globalThis.navigator.clipboard.writeText(codeText).catch(()=>{})
        }
        copyBtn.textContent=convText('md.copiedCode')
        setTimeout(()=>{if(copyBtn.isConnected)copyBtn.textContent=convText('md.copyCode')},1400)
      })
      headActs.append(wrapBtn,copyBtn)
      head.append(headActs)

      const code=el(doc,'code','md-code-lines')
      if(diffParsed){
        diffParsed.rows.forEach((row,idx)=>{
          const lineSpan=el(doc,'span',`md-code-line is-diff-${row.kind}`,row.text)
          code.append(lineSpan)
          if(idx<diffParsed.rows.length-1)code.append(doc.createTextNode('\n'))
        })
      }else{
        buf.forEach((cLine,idx)=>{
          const lineSpan=el(doc,'span','md-code-line')
          for(const tok of tokenizeCodeLine(cLine,lowerLang)){
            if(tok.cls)lineSpan.append(el(doc,'span',tok.cls,tok.text))
            else lineSpan.append(doc.createTextNode(tok.text))
          }
          code.append(lineSpan)
          if(idx<buf.length-1)code.append(doc.createTextNode('\n'))
        })
      }
      pre.append(code)
      block.append(head,pre)

      if(buf.length>CODE_COLLAPSE_THRESHOLD){
        const expandBtn=el(doc,'button','md-code-expand',convText('md.expandCode',{count:buf.length}))
        expandBtn.type='button'
        expandBtn.title=convText('md.expandCodeTitle',{count:buf.length})
        expandBtn.addEventListener('click',()=>{
          const collapsed=pre.classList.toggle('is-collapsed')
          expandBtn.textContent=collapsed
            ?convText('md.expandCode',{count:buf.length})
            :convText('md.collapseCode')
          expandBtn.title=collapsed
            ?convText('md.expandCodeTitle',{count:buf.length})
            :convText('md.collapseCodeTitle')
        })
        block.append(expandBtn)
      }

      root.append(block)
      continue
    }

    // Horizontal rule
    if(/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)){
      root.append(el(doc,'hr','md-hr'))
      i+=1
      continue
    }

    // Headings h1-h6
    const headingMatch=/^(#{1,6})\s+(.+)$/.exec(trimmed)
    if(headingMatch){
      const level=headingMatch[1].length
      const h=el(doc,`h${level}`,`md-h${level}`)
      appendInlineMarkdown(doc,h,headingMatch[2],handlers)
      root.append(h)
      i+=1
      continue
    }

    // GFM Table with column alignment classes (CSP safe: zero inline style)
    if(trimmed.includes('|')&&i+1<lines.length&&isTableDivider(lines[i+1])){
      const headers=splitTableCells(line)
      const aligns=parseTableAlignments(lines[i+1])
      i+=2
      const wrap=el(doc,'div','md-table-wrap')
      wrap.tabIndex=0
      wrap.setAttribute('role','region')
      wrap.setAttribute('aria-label',convText('md.tableScrollAria'))
      const table=el(doc,'table','md-table')
      const thead=el(doc,'thead')
      const trHead=el(doc,'tr')
      headers.forEach((hText,colIdx)=>{
        const align=aligns[colIdx]||'left'
        const th=el(doc,'th',align!=='left'?`is-align-${align}`:undefined)
        th.scope='col'
        appendInlineMarkdown(doc,th,hText,handlers)
        trHead.append(th)
      })
      thead.append(trHead)
      const tbody=el(doc,'tbody')
      while(i<lines.length&&lines[i].trim().includes('|')&&lines[i].trim()!==''){
        const cells=splitTableCells(lines[i])
        const tr=el(doc,'tr')
        for(let c=0;c<headers.length;c++){
          const align=aligns[c]||'left'
          const td=el(doc,'td',align!=='left'?`is-align-${align}`:undefined)
          appendInlineMarkdown(doc,td,cells[c]??'',handlers)
          tr.append(td)
        }
        tbody.append(tr)
        i+=1
      }
      table.append(thead,tbody)
      wrap.append(table)
      root.append(wrap)
      continue
    }

    // Blockquote OR GitHub Callout (`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`)
    if(trimmed.startsWith('>')){
      const quoteLines=[]
      while(i<lines.length&&lines[i].trim().startsWith('>')){
        quoteLines.push(lines[i].trim().replace(/^>\s?/,''))
        i+=1
      }
      const calloutMatch=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(quoteLines[0]||'')
      if(calloutMatch){
        const kind=calloutMatch[1].toLowerCase()
        const customTitle=calloutMatch[2]?.trim()
        const box=el(doc,'aside',`md-callout is-${kind}`)
        const titleRow=el(doc,'div','md-callout-head')
        titleRow.append(el(doc,'strong','md-callout-title',customTitle||convText(`md.callout.${kind}`)))
        box.append(titleRow)
        const bodyLines=quoteLines.slice(1).filter((l,idx,arr)=>!(idx===0&&!l.trim())&&!(idx===arr.length-1&&!l.trim()))
        if(bodyLines.length>0){
          const body=el(doc,'div','md-callout-body')
          bodyLines.forEach((ql,idx)=>{
            if(idx>0)body.append(el(doc,'br'))
            appendInlineMarkdown(doc,body,ql,handlers)
          })
          box.append(body)
        }
        root.append(box)
        continue
      }
      const bq=el(doc,'blockquote','md-quote')
      quoteLines.forEach((ql,idx)=>{
        if(idx>0)bq.append(el(doc,'br'))
        appendInlineMarkdown(doc,bq,ql,handlers)
      })
      root.append(bq)
      continue
    }

    // Unordered list / Task list
    if(/^[-*+]\s+/.test(trimmed)){
      const ul=el(doc,'ul','md-ul')
      while(i<lines.length&&/^[-*+]\s+/.test(lines[i].trim())){
        const itemText=lines[i].trim().replace(/^[-*+]\s+/,'')
        const taskMatch=/^\[([ xX])\]\s+(.+)$/.exec(itemText)
        const li=el(doc,'li',taskMatch?'md-task-li':undefined)
        if(taskMatch){
          const done=taskMatch[1].toLowerCase()==='x'
          const box=el(doc,'span',`md-task-box${done?' is-done':''}`,done?'✓':'')
          box.setAttribute('role','img')
          box.setAttribute('aria-label',convText(done?'md.taskDoneAria':'md.taskTodoAria'))
          const body=el(doc,'span','md-task-text')
          appendInlineMarkdown(doc,body,taskMatch[2],handlers)
          li.append(box,body)
        }else{
          appendInlineMarkdown(doc,li,itemText,handlers)
        }
        ul.append(li)
        i+=1
      }
      root.append(ul)
      continue
    }

    // Ordered list (preserves custom start index e.g. `3. item`)
    const orderedLead=/^(\d+)\.\s+/.exec(trimmed)
    if(orderedLead){
      const ol=el(doc,'ol','md-ol')
      const startNum=Number(orderedLead[1])
      if(Number.isSafeInteger(startNum)&&startNum>1)ol.start=startNum
      while(i<lines.length&&/^\d+\.\s+/.test(lines[i].trim())){
        const itemText=lines[i].trim().replace(/^\d+\.\s+/,'')
        const li=el(doc,'li')
        appendInlineMarkdown(doc,li,itemText,handlers)
        ol.append(li)
        i+=1
      }
      root.append(ol)
      continue
    }

    // Paragraph (gather contiguous normal lines)
    const para=[]
    while(
      i<lines.length&&
      lines[i].trim()!==''&&
      !lines[i].trim().startsWith('```')&&
      !lines[i].trim().startsWith('>')&&
      !/^(#{1,6})\s+/.test(lines[i].trim())&&
      !/^[-*+]\s+/.test(lines[i].trim())&&
      !/^\d+\.\s+/.test(lines[i].trim())&&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ){
      para.push(lines[i])
      i+=1
    }
    const p=el(doc,'p','md-p')
    para.forEach((pLine,idx)=>{
      if(idx>0)p.append(el(doc,'br'))
      appendInlineMarkdown(doc,p,pLine,handlers)
    })
    root.append(p)
  }

  return root
}
