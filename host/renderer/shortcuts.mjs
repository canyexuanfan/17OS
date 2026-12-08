
export const shortcutPlatform = ()                   => {
  const platform = typeof navigator !== 'undefined' ? navigator.platform : ''
  return /mac/i.test(platform) ? 'mac' : /win/i.test(platform) ? 'windows' : 'other'
}


const namedKeys                        = { escape:'Escape',enter:'Enter',tab:'Tab',space:'Space',backspace:'Backspace',delete:'Delete',insert:'Insert',home:'Home',end:'End',pageup:'PageUp',pagedown:'PageDown',arrowleft:'LeftArrow',arrowright:'RightArrow',arrowup:'UpArrow',arrowdown:'DownArrow','`':'Backquote','-':'Minus','=':'Equal','[':'BracketLeft',']':'BracketRight','\\':'Backslash',';':'Semicolon',"'":'Quote',',':'Comma','.':'Period','/':'Slash' }
const keyName = (key       ) => key === ' ' ? 'space' : key.toLowerCase()

export function parseShortcut(value         , platform = shortcutPlatform())                       {
  if (typeof value !== 'string' || value.length > 100) return
  const parts=value.toLowerCase().split('+').map(part=>part.trim()), key=parts.pop()
  if (!key || !(/^[a-z0-9]$|^f(?:[1-9]|1[0-2])$/.test(key) || Object.hasOwn(namedKeys,key))) return
  if (!parts.length && !/^f(?:[1-9]|1[0-2])$/.test(key)) return
  const result         ={key,ctrl:false,meta:false,alt:false,shift:false}
  for (const part of parts) {
    const modifier=part==='ctrl'||part==='mod' ? platform==='mac'?'meta':'ctrl' : part==='cmd'||part==='meta' ? 'meta' : part==='alt'?'alt':part==='shift'?'shift':undefined
    if (!modifier || result[modifier]) return
    result[modifier]=true
  }
  if (!result.ctrl&&!result.meta&&!result.alt&&!/^f(?:[1-9]|1[0-2])$/.test(key)) return
  return result
}

export function shortcutIdentity(value        , platform = shortcutPlatform()) {
  const key=parseShortcut(value,platform)
  return key ? `${+key.ctrl}${+key.meta}${+key.alt}${+key.shift}:${key.key}` : undefined
}

export function shortcutLabel(value        ,fallback       )        {
  const binding=String(value??fallback)
  if(!parseShortcut(binding))return ''
  return binding===fallback?binding.replaceAll('+',' '):binding
}

export function shortcutError(value        )                  {
  if (value==='') return
  const platform=shortcutPlatform(), key=parseShortcut(value,platform)
  if (!key) return '请使用修饰键组合或 F1–F12，避免与文字输入冲突'
  const windowsReserved=platform==='windows' && (
    key.meta ||
    (key.alt && (key.key==='tab' || (!key.ctrl&&key.key==='escape') || (!key.ctrl&&!key.shift&&key.key==='space'))) ||
    (key.ctrl&&!key.alt && (key.key==='escape' || (!key.shift&&key.key==='space')))
  )
  if (windowsReserved || (key.alt&&key.key==='f4') || (key.ctrl&&key.alt&&key.key==='delete') || (key.meta&&['l','q','h','space'].includes(key.key))) return '系统保留快捷键不可覆盖'
  return
}

export function matchesShortcut(event         , value        , fallback        )         {
  if (event.isComposing || event.keyCode===229 || event.getModifierState?.('AltGraph')) return false
  const key=parseShortcut(typeof value==='string'?value:fallback)
  return !!key && keyName(event.key)===key.key && event.ctrlKey===key.ctrl && event.metaKey===key.meta && event.altKey===key.alt && event.shiftKey===key.shift
}


export function shellShortcutAction(event                                         , values                         )                                  {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph')) return
  if (matchesShortcut(event, String(values['ui.shortcut.command'] ?? 'Ctrl+K')) || matchesShortcut(event, String(values['ui.shortcut.search'] ?? 'Ctrl+F'))) return 'search'
  if (matchesShortcut(event, String(values['ui.shortcut.newTask'] ?? 'Ctrl+N'))) return 'newTask'
  // Fixed Shell bindings accept one primary modifier, never an AltGraph chord.
  if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey) {
    if (event.key === ',') return 'settings'
    if (event.key.toLowerCase() === 'b') return 'sidebar'
  }
  return
}

// Actual listeners determine collisions, not the descriptive settings labels.
const contexts                                 ={
  'ui.shortcut.command':['all'],'ui.shortcut.search':['all'],'ui.shortcut.newTask':['all'],
  'ui.shortcut.save':['ide','create'],'ui.shortcut.undo':['ide','create'],'ui.shortcut.terminal':['ide'],
}
export function shortcutsOverlap(left       ,right       ) {
  const a=contexts[left]??['all'], b=contexts[right]??['all']
  return a.includes('all')||b.includes('all')||a.some(scope=>b.includes(scope))
}

export function monacoShortcut(value        , keyCodes                             , modifiers                                                        , platform=shortcutPlatform())                  {
  const key=parseShortcut(value,platform)
  if (!key) return
  const name=/^[a-z]$/.test(key.key)?`Key${key.key.toUpperCase()}`:/^[0-9]$/.test(key.key)?`Digit${key.key}`:/^f\d+$/.test(key.key)?key.key.toUpperCase():namedKeys[key.key]
  const code=name?keyCodes[name]:undefined
  if (typeof code!=='number') return
  return code|(key.ctrl?(platform==='mac'?modifiers.WinCtrl:modifiers.CtrlCmd):0)|(key.meta?(platform==='mac'?modifiers.CtrlCmd:modifiers.WinCtrl):0)|(key.alt?modifiers.Alt:0)|(key.shift?modifiers.Shift:0)
}

export function shouldSend(event         , preference        )         {
  if (event.defaultPrevented || event.isComposing || event.keyCode===229 || event.getModifierState?.('AltGraph') || event.key!=='Enter' || event.shiftKey || event.altKey) return false
  return preference==='Ctrl+Enter'||preference==='mod-enter' ? (event.ctrlKey||event.metaKey) : !event.ctrlKey&&!event.metaKey
}
