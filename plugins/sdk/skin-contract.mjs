// Unified 17°OS Skin Contract v1 (shared across S17SKN01 assets, host-frontend.v1.json skin declarations, Host verification, and Renderer token derivation).

import {parseVersion} from './semver.mjs'

export const SKIN_ASSET_FILE='appearance.s17skin'
export const SKIN_ASSET_MAGIC='S17SKN01'
export const SKIN_ASSET_MAX_BYTES=16*1024
export const SKIN_ARCHIVE_MAX_BYTES=24*1024
export const SKIN_COMMUNITY_ARCHIVE_MAX_BYTES=48*1024
export const SKIN_MIN_CONTRAST=4.5

export const SKIN_PALETTE_KEYS=Object.freeze([
  'paper',
  'raised',
  'soft',
  'ink',
  'muted',
  'accent',
  'accentText',
])

export const SKIN_TEXT_SURFACES=Object.freeze(['paper','raised','soft'])

const FRONTEND_LIGHT_MAP=Object.freeze({
  paper:'paper',
  raised:'raised',
  soft:'soft',
  ink:'ink',
  muted:'muted',
  accent:'accent',
  'accent-text':'accentText',
})

const FRONTEND_DARK_MAP=Object.freeze({
  'dark.paper':'paper',
  'dark.raised':'raised',
  'dark.soft':'soft',
  'dark.ink':'ink',
  'dark.muted':'muted',
  'dark.accent':'accent',
  'dark.accent-text':'accentText',
})

export const SKIN_FRONTEND_TOKEN_KEYS=Object.freeze([
  ...Object.keys(FRONTEND_LIGHT_MAP),
  ...Object.keys(FRONTEND_DARK_MAP),
])

const HEX_COLOR=/^#[0-9a-fA-F]{6}$/
const SKIN_ID=/^[a-z0-9][a-z0-9._-]{0,47}$/

const isPlainObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value))

const hasExactKeys=(value,keys)=>isPlainObject(value)&&
  Reflect.ownKeys(value).length===keys.length&&
  keys.every(key=>Object.hasOwn(value,key))

export function relativeLuminance(hex){
  if(typeof hex!=='string'||!HEX_COLOR.test(hex))throw Error('invalid hex color')
  const channels=[1,3,5].map(offset=>{
    const value=Number.parseInt(hex.slice(offset,offset+2),16)/255
    return value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4
  })
  return 0.2126*channels[0]+0.7152*channels[1]+0.0722*channels[2]
}

export function contrastRatio(foreground,background){
  const a=relativeLuminance(foreground)
  const b=relativeLuminance(background)
  return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)
}

export function isDarkPalette(palette){
  return relativeLuminance(palette.paper)<0.25
}

export function inspectPaletteContrast(palette){
  const failures=[]
  for(const surface of SKIN_TEXT_SURFACES){
    const inkRatio=contrastRatio(palette.ink,palette[surface])
    if(inkRatio<SKIN_MIN_CONTRAST){
      failures.push({fg:'ink',bg:surface,ratio:Number(inkRatio.toFixed(2))})
    }
    const mutedRatio=contrastRatio(palette.muted,palette[surface])
    if(mutedRatio<SKIN_MIN_CONTRAST){
      failures.push({fg:'muted',bg:surface,ratio:Number(mutedRatio.toFixed(2))})
    }
  }
  const accentRatio=contrastRatio(palette.accentText,palette.accent)
  if(accentRatio<SKIN_MIN_CONTRAST){
    failures.push({fg:'accentText',bg:'accent',ratio:Number(accentRatio.toFixed(2))})
  }
  return failures
}

export function admitSkinPalette(value){
  if(!hasExactKeys(value,SKIN_PALETTE_KEYS)||
    !SKIN_PALETTE_KEYS.every(key=>typeof value[key]==='string'&&value[key].length===7&&HEX_COLOR.test(value[key]))){
    throw Error('invalid skin palette')
  }
  const palette=Object.fromEntries(SKIN_PALETTE_KEYS.map(key=>[key,value[key].toLowerCase()]))
  const failures=inspectPaletteContrast(palette)
  if(failures.length>0){
    const first=failures[0]
    throw Error(`skin palette contrast is too low (${first.fg} on ${first.bg}: ${first.ratio} < ${SKIN_MIN_CONTRAST})`)
  }
  return Object.freeze(palette)
}

export function validSkinDisplayName(name){
  return typeof name==='string'&&name===name.trim()&&name.length>=1&&name.length<=80&&!/[\u0000-\u001f\u007f]/.test(name)
}

function validSkinVersion(value){
  if(typeof value!=='string'||value!==value.trim()||value.length>64)return false
  try{parseVersion(value);return true}catch{return false}
}

export function decodeSkinAsset(bytes,expectedVersion,{expectedId=null,requireCanonical=true}={}){
  const buf=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes)
  if(buf.length<=SKIN_ASSET_MAGIC.length||buf.length>SKIN_ASSET_MAX_BYTES)
    throw Error('invalid skin asset length')
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf)
  if(!text.startsWith(SKIN_ASSET_MAGIC))throw Error('invalid skin asset')
  const body=text.slice(SKIN_ASSET_MAGIC.length)
  const value=JSON.parse(body)
  if(!hasExactKeys(value,['schemaVersion','kind','packageId','version','entries'])||
    value.schemaVersion!==1||value.kind!=='skin'||value.packageId!=='desktop.skin'||!validSkinVersion(value.version)||
    (expectedVersion!==null&&expectedVersion!==undefined&&value.version!==expectedVersion)||
    !Array.isArray(value.entries)||value.entries.length!==1){
    throw Error('invalid skin declaration')
  }
  const [entry]=value.entries
  if(!hasExactKeys(entry,['id','name','light','dark'])||
    typeof entry.id!=='string'||!SKIN_ID.test(entry.id)||
    (expectedId!==null&&entry.id!==expectedId)||
    !validSkinDisplayName(entry.name)){
    throw Error('invalid skin identity')
  }
  const skin=Object.freeze({
    id:entry.id,
    name:entry.name,
    light:admitSkinPalette(entry.light),
    dark:admitSkinPalette(entry.dark),
  })
  if(requireCanonical&&body!==JSON.stringify({
    schemaVersion:1,
    kind:'skin',
    packageId:'desktop.skin',
    version:value.version,
    entries:[skin],
  })){
    throw Error('noncanonical skin declaration')
  }
  return skin
}

export function encodeSkinAsset({version,id,name,light,dark}){
  if(!validSkinVersion(version))throw Error('invalid skin version')
  if(typeof id!=='string'||!SKIN_ID.test(id)||!validSkinDisplayName(name))throw Error('invalid skin identity')
  const normalized={
    schemaVersion:1,
    kind:'skin',
    packageId:'desktop.skin',
    version,
    entries:[{
      id,
      name,
      light:admitSkinPalette(light),
      dark:admitSkinPalette(dark),
    }],
  }
  const bytes=Buffer.from(SKIN_ASSET_MAGIC+JSON.stringify(normalized),'utf8')
  if(bytes.length>SKIN_ASSET_MAX_BYTES)throw Error('skin asset exceeds 16 KiB limit')
  return bytes
}

export function admitFrontendSkinTokens(id,name,tokens){
  if(typeof id!=='string'||!SKIN_ID.test(id))throw Error('invalid skin declaration id')
  const displayName=validSkinDisplayName(name)?name:id
  if(!isPlainObject(tokens))throw Error('invalid frontend skin tokens')
  const keys=Object.keys(tokens)
  const lightKeys=Object.keys(FRONTEND_LIGHT_MAP)
  const darkKeys=Object.keys(FRONTEND_DARK_MAP)
  if(!keys.every(k=>Object.hasOwn(FRONTEND_LIGHT_MAP,k)||Object.hasOwn(FRONTEND_DARK_MAP,k))){
    throw Error('unsupported frontend skin token key')
  }
  if(!lightKeys.every(k=>Object.hasOwn(tokens,k))){
    throw Error('frontend skin requires all 7 base palette tokens (paper, raised, soft, ink, muted, accent, accent-text)')
  }
  const hasAnyDark=darkKeys.some(k=>Object.hasOwn(tokens,k))
  if(hasAnyDark&&!darkKeys.every(k=>Object.hasOwn(tokens,k))){
    throw Error('frontend skin dark.* overrides must specify all 7 dark palette tokens')
  }
  const rawLight=Object.fromEntries(lightKeys.map(k=>[FRONTEND_LIGHT_MAP[k],tokens[k]]))
  const light=admitSkinPalette(rawLight)
  const dark=hasAnyDark
    ?admitSkinPalette(Object.fromEntries(darkKeys.map(k=>[FRONTEND_DARK_MAP[k],tokens[k]])))
    :light
  return Object.freeze({id,name:displayName,light,dark})
}

function hexToRgb(hex){
  return [
    Number.parseInt(hex.slice(1,3),16),
    Number.parseInt(hex.slice(3,5),16),
    Number.parseInt(hex.slice(5,7),16),
  ]
}

function mixHex(hexA,hexB,weightB){
  const a=hexToRgb(hexA),b=hexToRgb(hexB)
  const clamp=v=>Math.max(0,Math.min(255,Math.round(v)))
  const out=[0,1,2].map(i=>clamp(a[i]*(1-weightB)+b[i]*weightB).toString(16).padStart(2,'0'))
  return `#${out.join('')}`
}

function rgbaFromHex(hex,alpha){
  const [r,g,b]=hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export const SHELL_SKIN_CSS_PROPS=Object.freeze([
  '--canvas',
  '--paper',
  '--raised',
  '--ink',
  '--ink-soft',
  '--soft',
  '--muted',
  '--line',
  '--line-strong',
  '--accent',
  '--accent-ink',
  '--accent-hover',
  '--accent-glow',
  '--tint',
  '--tint-strong',
  '--knob',
  '--tip-bg',
  '--tip-ink',
  '--tip-edge',
  '--backdrop',
  '--amber-bg',
  '--amber-edge',
  '--amber-ink',
  '--danger-bg',
  '--danger-edge',
  '--danger-ink',
  '--shadow-sm',
  '--shadow-card',
  '--shadow-card-hover',
  '--shadow-island',
  '--shadow-float',
])

export function deriveShellCssVariables(rawPalette){
  const p=admitSkinPalette(rawPalette)
  const dark=isDarkPalette(p)
  const mixedInk=mixHex(p.ink,p.muted,0.38)
  const inkSoft=SKIN_TEXT_SURFACES.every(surface=>contrastRatio(mixedInk,p[surface])>=SKIN_MIN_CONTRAST)
    ?mixedInk:p.ink
  const mixedAccent=mixHex(p.accent,dark?'#ffffff':'#000000',0.14)
  const contrastingEdge=contrastRatio(p.accentText,'#ffffff')>contrastRatio(p.accentText,'#000000')
    ?'#ffffff':'#000000'
  const alternateAccent=mixHex(p.accent,contrastingEdge,0.14)
  const accentHover=contrastRatio(mixedAccent,p.accentText)>=SKIN_MIN_CONTRAST?mixedAccent:
    contrastRatio(alternateAccent,p.accentText)>=SKIN_MIN_CONTRAST?alternateAccent:p.accent
  const vars=Object.freeze({
    '--canvas':p.soft,
    '--paper':p.paper,
    '--raised':p.raised,
    '--ink':p.ink,
    '--ink-soft':inkSoft,
    '--soft':p.muted,
    '--muted':p.muted,
    '--line':rgbaFromHex(p.ink,dark?0.15:0.085),
    '--line-strong':rgbaFromHex(p.ink,dark?0.25:0.15),
    '--accent':p.accent,
    '--accent-ink':p.accentText,
    '--accent-hover':accentHover,
    '--accent-glow':rgbaFromHex(p.accent,dark?0.26:0.16),
    '--tint':mixHex(p.paper,p.accent,dark?0.20:0.11),
    '--tint-strong':mixHex(p.paper,p.accent,dark?0.32:0.22),
    '--knob':dark?p.ink:p.raised,
    '--tip-bg':dark?p.raised:p.ink,
    '--tip-ink':dark?p.ink:p.raised,
    '--tip-edge':dark?rgbaFromHex(p.ink,0.24):rgbaFromHex(p.raised,0.16),
    '--backdrop':dark?'rgba(0, 0, 0, 0.62)':rgbaFromHex(p.ink,0.32),
    '--amber-bg':mixHex(p.raised,'#f59e0b',dark?0.16:0.11),
    '--amber-edge':mixHex(p.raised,'#d97706',dark?0.45:0.36),
    '--amber-ink':dark?mixHex(p.ink,'#fcd34d',0.68):mixHex(p.ink,'#78350f',0.72),
    '--danger-bg':mixHex(p.raised,'#ef4444',dark?0.16:0.10),
    '--danger-edge':mixHex(p.raised,'#dc2626',dark?0.45:0.34),
    '--danger-ink':dark?mixHex(p.ink,'#fca5a5',0.72):mixHex(p.ink,'#7f1d1d',0.74),
    '--shadow-sm':dark?'0 2px 8px rgba(0, 0, 0, 0.34)':`0 2px 8px ${rgbaFromHex(p.ink,0.06)}`,
    '--shadow-card':dark
      ?'0 6px 18px -6px rgba(0, 0, 0, 0.42), 0 1px 2px rgba(0, 0, 0, 0.26)'
      :`0 4px 16px -6px ${rgbaFromHex(p.ink,0.06)}, 0 1px 2px ${rgbaFromHex(p.ink,0.03)}`,
    '--shadow-card-hover':dark
      ?'0 18px 36px -12px rgba(0, 0, 0, 0.54), 0 2px 8px rgba(0, 0, 0, 0.32)'
      :`0 16px 32px -14px ${rgbaFromHex(p.ink,0.14)}, 0 2px 6px ${rgbaFromHex(p.ink,0.04)}`,
    '--shadow-island':dark
      ?`0 12px 32px -12px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.32), inset 0 1px 0 ${rgbaFromHex(p.ink,0.07)}`
      :`0 10px 30px -14px ${rgbaFromHex(p.ink,0.1)}, 0 1px 3px ${rgbaFromHex(p.ink,0.04)}, inset 0 1px 0 ${rgbaFromHex(p.raised,0.9)}`,
    '--shadow-float':dark
      ?'0 26px 64px -16px rgba(0, 0, 0, 0.64), 0 6px 20px -4px rgba(0, 0, 0, 0.4)'
      :`0 24px 60px -16px ${rgbaFromHex(p.ink,0.2)}, 0 4px 16px -4px ${rgbaFromHex(p.ink,0.08)}`,
  })
  return Object.freeze({
    scheme:dark?'dark':'light',
    variables:vars,
    titleBar:Object.freeze({
      color:p.soft,
      symbolColor:p.ink,
    }),
  })
}
