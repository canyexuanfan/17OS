/**
 * Pure input trigger detector & keyboard state reducer for `/` slash commands/skills
 * and `@` file/workspace/agent mentions.
 *
 * Ported & adapted from:
 * - DeepSeek Harness `@deepseek-ai/dsh-client-ui-input-trigger/src/core/detect.ts`
 *   (URL-safe boundary detection, quoted `@"path with spaces"` mentions, caret slicing)
 * - CodePilot `src/lib/message-input-logic.ts`
 *   (removable command badge + Backspace at caret 0, IME composition guard, cyclic menu nav)
 */

const BOUNDARY_CHARS=new Set([' ','\t','\n','\r','(','[','{'])

export function isTriggerBoundary(ch){
  return ch===undefined||ch===''||BOUNDARY_CHARS.has(ch)
}

/**
 * Detects an active `/` command or `@` mention token immediately preceding `caret`.
 * Never false-triggers on URLs (`https://...`), protocol-relative paths (`//...`),
 * or email addresses (`name@domain.com`).
 */
export function detectInputTrigger(text,caret,{
  hasBadge=false,
  allowCommands=true,
  allowMentions=true,
}={}){
  const source=String(text??'')
  const pos=Math.max(0,Math.min(source.length,Number.isInteger(caret)?caret:source.length))
  const before=source.slice(0,pos)
  if(!before)return null

  // 1. Quoted `@"path with spaces..."` mention (DSH detect.ts pattern)
  if(allowMentions){
    const lastAtQuote=before.lastIndexOf('@"')
    if(lastAtQuote>=0){
      const prevChar=lastAtQuote>0?before[lastAtQuote-1]:''
      const afterQuote=before.slice(lastAtQuote+2)
      if(isTriggerBoundary(prevChar)&&!afterQuote.includes('"')&&!afterQuote.includes('\n')){
        return {
          kind:'mention',
          trigger:'@',
          query:afterQuote,
          quoted:true,
          start:lastAtQuote,
          end:pos,
        }
      }
    }
  }

  // Scan back to nearest whitespace or opening bracket to isolate current token
  let tokenStart=before.length
  while(tokenStart>0&&!BOUNDARY_CHARS.has(before[tokenStart-1])){
    tokenStart-=1
  }
  const token=before.slice(tokenStart)
  if(!token)return null
  const prevChar=tokenStart>0?before[tokenStart-1]:''
  if(!isTriggerBoundary(prevChar))return null

  // 2. `/` Slash Command / Skill trigger (at start of message or start of line, when no badge locked)
  if(allowCommands&&!hasBadge&&token.startsWith('/')&&!token.startsWith('//')){
    const linePrefix=before.slice(0,tokenStart)
    const atLineLead=/(?:^|\n)[ \t]*$/.test(linePrefix)
    if(atLineLead&&/^\/[A-Za-z0-9._:-]*$/.test(token)){
      return {
        kind:'slash',
        trigger:'/',
        query:token.slice(1),
        quoted:false,
        start:tokenStart,
        end:pos,
      }
    }
  }

  // 3. Unquoted `@mention` trigger (`@file`, `@src/index.mjs`, `@agent`)
  if(allowMentions&&token.startsWith('@')&&!token.startsWith('@@')){
    const query=token.slice(1)
    if(!query.includes('@')){
      return {
        kind:'mention',
        trigger:'@',
        query,
        quoted:false,
        start:tokenStart,
        end:pos,
      }
    }
  }

  return null
}

/**
 * Ranks & filters trigger items (`{ id, label, description, keywords, badge, ... }`)
 * by prefix match first, then substring match.
 */
export function filterTriggerItems(items,query='',limit=12){
  const list=Array.isArray(items)?items:[]
  const needle=String(query||'').trim().toLowerCase()
  if(!needle)return list.slice(0,limit)
  const scored=[]
  for(const item of list){
    if(!item)continue
    const id=String(item.id||item.cmd||'').replace(/^[/@]/,'').toLowerCase()
    const label=String(item.label||item.title||'').toLowerCase()
    const desc=String(item.description||item.desc||'').toLowerCase()
    const kw=Array.isArray(item.keywords)?item.keywords.join(' ').toLowerCase():''
    let score=-1
    if(id===needle||label===needle)score=100
    else if(id.startsWith(needle))score=85
    else if(label.startsWith(needle))score=75
    else if(id.includes(needle))score=60
    else if(label.includes(needle))score=50
    else if(kw.includes(needle))score=35
    else if(desc.includes(needle))score=25
    if(score>0)scored.push({item,score})
  }
  scored.sort((a,b)=>b.score-a.score)
  return scored.slice(0,limit).map(x=>x.item)
}

export function cycleTriggerIndex(current,count,delta){
  const total=Number(count)||0
  if(total<=0)return 0
  const base=Number.isInteger(current)&&current>=0&&current<total?current:0
  return (base+delta+total*8)%total
}

/**
 * Replaces the active trigger span `[hit.start, hit.end)` with `replacement`
 * (or removes it cleanly when converting a `/command` into a removable Command Badge).
 */
export function applyTriggerReplacement(text,hit,replacement,{trailingSpace=true}={}){
  const source=String(text??'')
  if(!hit||typeof hit.start!=='number'||typeof hit.end!=='number'){
    return {text:source,caret:source.length}
  }
  const before=source.slice(0,hit.start)
  const after=source.slice(hit.end)
  const rep=String(replacement??'')
  if(!rep){
    const trimmedAfter=after.startsWith(' ')?after.slice(1):after
    return {text:before+trimmedAfter,caret:before.length}
  }
  const formatted=hit.kind==='mention'&&/\s/.test(rep)&&!rep.startsWith('@"')
    ?`@"${rep.replace(/^@/,'')}"`
    :rep
  const needSpace=trailingSpace&&!after.startsWith(' ')&&!after.startsWith('\n')
  const inserted=formatted+(needSpace?' ':'')
  return {
    text:before+inserted+after,
    caret:before.length+inserted.length,
  }
}

/**
 * Pure keyboard action resolver ported from CodePilot `message-input-logic.ts`.
 */
export function resolveTriggerKeyAction(ev,{
  menuOpen=false,
  itemCount=0,
  hasBadge=false,
  caretStart=0,
  caretEnd=0,
}={}){
  if(!ev||ev.isComposing||ev.keyCode===229)return {action:'noop'}
  if(menuOpen&&itemCount>0){
    if(ev.key==='ArrowDown'&&!ev.altKey&&!ev.ctrlKey&&!ev.metaKey){
      return {action:'move',delta:1}
    }
    if(ev.key==='ArrowUp'&&!ev.altKey&&!ev.ctrlKey&&!ev.metaKey){
      return {action:'move',delta:-1}
    }
    if((ev.key==='Tab'||(ev.key==='Enter'&&!ev.shiftKey))&&!ev.altKey&&!ev.ctrlKey&&!ev.metaKey){
      return {action:'accept'}
    }
    if(ev.key==='Escape'){
      return {action:'dismiss'}
    }
  }
  if(hasBadge&&ev.key==='Backspace'&&!ev.ctrlKey&&!ev.metaKey&&!ev.altKey&&caretStart===0&&caretEnd===0){
    return {action:'remove-badge'}
  }
  return {action:'noop'}
}
