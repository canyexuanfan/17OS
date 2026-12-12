// Unified 17°OS Skin Contract v1.1 (shared across S17SKN01 v1/v2 assets, bundled wallpapers, host-frontend.v1.json skin declarations, Host verification, and Renderer token/motion/geometry derivation).

import {parseVersion} from './semver.mjs'

export const SKIN_ASSET_FILE='appearance.s17skin'
export const SKIN_ASSET_MAGIC='S17SKN01'
export const SKIN_ASSET_MAX_BYTES=32*1024
export const SKIN_WALLPAPER_MAX_BYTES=1536*1024
export const SKIN_WALLPAPER_MAX_COUNT=2
export const SKIN_ARCHIVE_MAX_BYTES=2*1024*1024
export const SKIN_COMMUNITY_ARCHIVE_MAX_BYTES=2*1024*1024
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

export const SKIN_BACKGROUND_PRESETS=Object.freeze([
  'solid',
  'aurora-mesh',
  'radial-halo',
  'silk-diagonal',
  'paper-grain',
  'dot-matrix',
  'cyber-grid',
  'sunset-glow',
])

export const SKIN_WALLPAPER_TARGETS=Object.freeze(['canvas','island','both'])
export const SKIN_WALLPAPER_FITS=Object.freeze(['cover','contain','repeat'])
export const SKIN_WALLPAPER_POSITIONS=Object.freeze(['center','top','bottom','left','right'])
export const SKIN_BORDER_STYLES=Object.freeze(['subtle','crisp','glow','double-ring','borderless'])
export const SKIN_AMBIENT_EFFECTS=Object.freeze([
  'none',
  'aurora-drift',
  'breathing-glow',
  'starlight-shimmer',
  'silk-wave',
  'cyber-pulse',
])
export const SKIN_MOTION_SPEEDS=Object.freeze(['calm','normal','vivid'])
export const SKIN_INTERACTION_STYLES=Object.freeze(['gentle','crisp','bouncy','magnetic','minimal'])
export const SKIN_CONTROL_SHAPES=Object.freeze(['rounded','pill','circle','squircle','sharp','cyber-cut'])
export const SKIN_WINDOW_CONTROL_STYLES=Object.freeze(['integrated','pill-cluster','orb-dots','sharp-minimal','cyber-frame'])
export const SKIN_ISLAND_STYLES=Object.freeze(['floating','flush','padded-card','neon-frame'])
export const SKIN_RAIL_STYLES=Object.freeze(['minimal','floating-dock','pill-column','orb-rail'])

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
const WALLPAPER_PATH=/^wallpapers\/[a-z0-9][a-z0-9._-]{0,47}\.(png|jpg|jpeg|webp|svg)$/
const DATA_IMAGE_URL=/^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/

const isPlainObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value))

const hasExactKeys=(value,keys)=>isPlainObject(value)&&
  Reflect.ownKeys(value).length===keys.length&&
  keys.every(key=>Object.hasOwn(value,key))

const hasOnlyKeys=(value,allowed)=>isPlainObject(value)&&
  Reflect.ownKeys(value).every(key=>typeof key==='string'&&allowed.includes(key))

const finiteInRange=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max
const intInRange=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max
const roundNum=value=>Number(value.toFixed(4))

export function isSkinWallpaperPath(path){
  return typeof path==='string'&&WALLPAPER_PATH.test(path)
}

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

function admitBackgroundLayer(raw){
  const allowed=['preset','primaryGlow','secondaryGlow','glowOpacity','patternOpacity','angle']
  if(!hasOnlyKeys(raw,allowed))throw Error('invalid skin background layer')
  const out={}
  if(raw.preset!==undefined){
    if(!SKIN_BACKGROUND_PRESETS.includes(raw.preset))throw Error('invalid skin background preset')
    out.preset=raw.preset
  }
  if(raw.primaryGlow!==undefined){
    if(typeof raw.primaryGlow!=='string'||!HEX_COLOR.test(raw.primaryGlow))throw Error('invalid skin primaryGlow')
    out.primaryGlow=raw.primaryGlow.toLowerCase()
  }
  if(raw.secondaryGlow!==undefined){
    if(typeof raw.secondaryGlow!=='string'||!HEX_COLOR.test(raw.secondaryGlow))throw Error('invalid skin secondaryGlow')
    out.secondaryGlow=raw.secondaryGlow.toLowerCase()
  }
  if(raw.glowOpacity!==undefined){
    if(!finiteInRange(raw.glowOpacity,0,0.65))throw Error('invalid skin glowOpacity')
    out.glowOpacity=roundNum(raw.glowOpacity)
  }
  if(raw.patternOpacity!==undefined){
    if(!finiteInRange(raw.patternOpacity,0,0.35))throw Error('invalid skin patternOpacity')
    out.patternOpacity=roundNum(raw.patternOpacity)
  }
  if(raw.angle!==undefined){
    if(!intInRange(raw.angle,0,360))throw Error('invalid skin background angle')
    out.angle=raw.angle
  }
  if(!Object.keys(out).length)throw Error('empty skin background layer')
  return Object.freeze(out)
}

function admitBackgroundConfig(raw){
  if(!isPlainObject(raw))throw Error('invalid skin background')
  const keys=Reflect.ownKeys(raw)
  if(!keys.length)throw Error('empty skin background')
  if(keys.every(k=>k==='light'||k==='dark')){
    const out={}
    if(raw.light!==undefined)out.light=admitBackgroundLayer(raw.light)
    if(raw.dark!==undefined)out.dark=admitBackgroundLayer(raw.dark)
    return Object.freeze(out)
  }
  return admitBackgroundLayer(raw)
}

function admitWallpaperLayer(raw){
  const allowed=['asset','target','fit','position','opacity','blur','scrim']
  if(!hasOnlyKeys(raw,allowed)||!isSkinWallpaperPath(raw.asset))throw Error('invalid skin wallpaper')
  const out={asset:raw.asset}
  if(raw.target!==undefined){
    if(!SKIN_WALLPAPER_TARGETS.includes(raw.target))throw Error('invalid skin wallpaper target')
    out.target=raw.target
  }
  if(raw.fit!==undefined){
    if(!SKIN_WALLPAPER_FITS.includes(raw.fit))throw Error('invalid skin wallpaper fit')
    out.fit=raw.fit
  }
  if(raw.position!==undefined){
    if(!SKIN_WALLPAPER_POSITIONS.includes(raw.position))throw Error('invalid skin wallpaper position')
    out.position=raw.position
  }
  if(raw.opacity!==undefined){
    if(!finiteInRange(raw.opacity,0.03,0.88))throw Error('invalid skin wallpaper opacity')
    out.opacity=roundNum(raw.opacity)
  }
  if(raw.blur!==undefined){
    if(!intInRange(raw.blur,0,28))throw Error('invalid skin wallpaper blur')
    out.blur=raw.blur
  }
  if(raw.scrim!==undefined){
    if(!finiteInRange(raw.scrim,0.2,0.96))throw Error('invalid skin wallpaper scrim')
    out.scrim=roundNum(raw.scrim)
  }
  return Object.freeze(out)
}

function admitWallpapersConfig(raw){
  if(!hasOnlyKeys(raw,['light','dark'])||(!raw.light&&!raw.dark))throw Error('invalid skin wallpapers')
  const out={}
  if(raw.light!==undefined)out.light=admitWallpaperLayer(raw.light)
  if(raw.dark!==undefined)out.dark=admitWallpaperLayer(raw.dark)
  return Object.freeze(out)
}

function admitSurfacesConfig(raw){
  const allowed=['islandOpacity','cardOpacity','backdropBlur','borderStyle']
  if(!hasOnlyKeys(raw,allowed))throw Error('invalid skin surfaces')
  const out={}
  if(raw.islandOpacity!==undefined){
    if(!finiteInRange(raw.islandOpacity,0.58,1))throw Error('invalid skin islandOpacity')
    out.islandOpacity=roundNum(raw.islandOpacity)
  }
  if(raw.cardOpacity!==undefined){
    if(!finiteInRange(raw.cardOpacity,0.62,1))throw Error('invalid skin cardOpacity')
    out.cardOpacity=roundNum(raw.cardOpacity)
  }
  if(raw.backdropBlur!==undefined){
    if(!intInRange(raw.backdropBlur,0,32))throw Error('invalid skin backdropBlur')
    out.backdropBlur=raw.backdropBlur
  }
  if(raw.borderStyle!==undefined){
    if(!SKIN_BORDER_STYLES.includes(raw.borderStyle))throw Error('invalid skin borderStyle')
    out.borderStyle=raw.borderStyle
  }
  if(!Object.keys(out).length)throw Error('empty skin surfaces')
  return Object.freeze(out)
}

function admitMotionConfig(raw){
  const allowed=['ambient','speed','intensity','interaction']
  if(!hasOnlyKeys(raw,allowed))throw Error('invalid skin motion')
  const out={}
  if(raw.ambient!==undefined){
    if(!SKIN_AMBIENT_EFFECTS.includes(raw.ambient))throw Error('invalid skin ambient motion')
    out.ambient=raw.ambient
  }
  if(raw.speed!==undefined){
    if(!SKIN_MOTION_SPEEDS.includes(raw.speed))throw Error('invalid skin motion speed')
    out.speed=raw.speed
  }
  if(raw.intensity!==undefined){
    if(!finiteInRange(raw.intensity,0.08,1))throw Error('invalid skin motion intensity')
    out.intensity=roundNum(raw.intensity)
  }
  if(raw.interaction!==undefined){
    if(!SKIN_INTERACTION_STYLES.includes(raw.interaction))throw Error('invalid skin interaction style')
    out.interaction=raw.interaction
  }
  if(!Object.keys(out).length)throw Error('empty skin motion')
  return Object.freeze(out)
}

function admitChromeConfig(raw){
  const allowed=['controlShape','windowControls','islandStyle','railStyle','radiusScale']
  if(!hasOnlyKeys(raw,allowed))throw Error('invalid skin chrome')
  const out={}
  if(raw.controlShape!==undefined){
    if(!SKIN_CONTROL_SHAPES.includes(raw.controlShape))throw Error('invalid skin controlShape')
    out.controlShape=raw.controlShape
  }
  if(raw.windowControls!==undefined){
    if(!SKIN_WINDOW_CONTROL_STYLES.includes(raw.windowControls))throw Error('invalid skin windowControls')
    out.windowControls=raw.windowControls
  }
  if(raw.islandStyle!==undefined){
    if(!SKIN_ISLAND_STYLES.includes(raw.islandStyle))throw Error('invalid skin islandStyle')
    out.islandStyle=raw.islandStyle
  }
  if(raw.railStyle!==undefined){
    if(!SKIN_RAIL_STYLES.includes(raw.railStyle))throw Error('invalid skin railStyle')
    out.railStyle=raw.railStyle
  }
  if(raw.radiusScale!==undefined){
    if(!finiteInRange(raw.radiusScale,0,2))throw Error('invalid skin radiusScale')
    out.radiusScale=roundNum(raw.radiusScale)
  }
  if(!Object.keys(out).length)throw Error('empty skin chrome')
  return Object.freeze(out)
}

export function admitSkinStyle(raw){
  if(raw===undefined||raw===null)return undefined
  const allowed=['background','wallpapers','surfaces','motion','chrome']
  if(!hasOnlyKeys(raw,allowed))throw Error('invalid skin style')
  const out={}
  if(raw.background!==undefined)out.background=admitBackgroundConfig(raw.background)
  if(raw.wallpapers!==undefined)out.wallpapers=admitWallpapersConfig(raw.wallpapers)
  if(raw.surfaces!==undefined)out.surfaces=admitSurfacesConfig(raw.surfaces)
  if(raw.motion!==undefined)out.motion=admitMotionConfig(raw.motion)
  if(raw.chrome!==undefined)out.chrome=admitChromeConfig(raw.chrome)
  if(!Object.keys(out).length)throw Error('empty skin style')
  return Object.freeze(out)
}

export function validSkinStyleObject(raw){
  try{
    return Boolean(admitSkinStyle(raw))
  }catch{
    return false
  }
}

export function referencedSkinWallpaperPaths(style){
  const set=new Set()
  if(style?.wallpapers?.light?.asset)set.add(style.wallpapers.light.asset)
  if(style?.wallpapers?.dark?.asset)set.add(style.wallpapers.dark.asset)
  return [...set]
}

export function admitSkinWallpaperBytes(path,bytes){
  const match=WALLPAPER_PATH.exec(path)
  if(!match)throw Error('invalid skin wallpaper path')
  const buf=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes)
  if(buf.length<16||buf.length>SKIN_WALLPAPER_MAX_BYTES)throw Error('invalid skin wallpaper byte length')
  const ext=match[1]
  let mime
  if(ext==='png'){
    if(buf[0]!==0x89||buf[1]!==0x50||buf[2]!==0x4e||buf[3]!==0x47||
      buf[4]!==0x0d||buf[5]!==0x0a||buf[6]!==0x1a||buf[7]!==0x0a){
      throw Error('invalid PNG wallpaper signature')
    }
    mime='image/png'
  }else if(ext==='jpg'||ext==='jpeg'){
    if(buf[0]!==0xff||buf[1]!==0xd8||buf[2]!==0xff)throw Error('invalid JPEG wallpaper signature')
    mime='image/jpeg'
  }else if(ext==='webp'){
    if(buf.subarray(0,4).toString('ascii')!=='RIFF'||buf.subarray(8,12).toString('ascii')!=='WEBP'){
      throw Error('invalid WebP wallpaper signature')
    }
    mime='image/webp'
  }else if(ext==='svg'){
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf)
    if(!/<svg[\s>]/i.test(text)||!/<\/svg>\s*$/i.test(text))throw Error('invalid SVG wallpaper document')
    const withoutXmlns=text.replace(/\bxmlns(?::xlink)?\s*=\s*(?:"http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)"|'http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)')/g,'')
    if(/<\s*(?:script|foreignObject|iframe|object|embed|audio|video|link|meta)\b/i.test(withoutXmlns)||
      /\bon[a-z]+\s*=/i.test(withoutXmlns)||
      /javascript\s*:/i.test(withoutXmlns)||
      /(?:https?:|\/\/)/i.test(withoutXmlns)||
      /@import\b/i.test(withoutXmlns)){
      throw Error('unsafe SVG wallpaper content')
    }
    mime='image/svg+xml'
  }else{
    throw Error('unsupported skin wallpaper extension')
  }
  return `data:${mime};base64,${buf.toString('base64')}`
}

export function resolveSkinWallpaperAssets(skin,wallpaperEntries=[]){
  const expected=new Set(referencedSkinWallpaperPaths(skin?.style))
  if(wallpaperEntries.length>SKIN_WALLPAPER_MAX_COUNT)throw Error('too many skin wallpaper files')
  const seen=new Set()
  const byPath=new Map()
  for(const entry of wallpaperEntries){
    if(!entry||!isSkinWallpaperPath(entry.path)||seen.has(entry.path)||!expected.has(entry.path)){
      throw Error('unreferenced or invalid skin wallpaper file')
    }
    seen.add(entry.path)
    byPath.set(entry.path,admitSkinWallpaperBytes(entry.path,entry.data))
  }
  for(const req of expected){
    if(!byPath.has(req))throw Error(`missing skin wallpaper file: ${req}`)
  }
  if(!byPath.size)return undefined
  const out={}
  const lightAsset=skin.style?.wallpapers?.light?.asset
  const darkAsset=skin.style?.wallpapers?.dark?.asset
  if(lightAsset&&byPath.has(lightAsset))out.light=byPath.get(lightAsset)
  if(darkAsset&&byPath.has(darkAsset))out.dark=byPath.get(darkAsset)
  return Object.freeze(out)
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
    (value.schemaVersion!==1&&value.schemaVersion!==2)||
    value.kind!=='skin'||value.packageId!=='desktop.skin'||!validSkinVersion(value.version)||
    (expectedVersion!==null&&expectedVersion!==undefined&&value.version!==expectedVersion)||
    !Array.isArray(value.entries)||value.entries.length!==1){
    throw Error('invalid skin declaration')
  }
  const [entry]=value.entries
  const expectedEntryKeys=value.schemaVersion===2?['id','name','light','dark','style']:['id','name','light','dark']
  if(!hasExactKeys(entry,expectedEntryKeys)||
    typeof entry.id!=='string'||!SKIN_ID.test(entry.id)||
    (expectedId!==null&&entry.id!==expectedId)||
    !validSkinDisplayName(entry.name)){
    throw Error('invalid skin identity')
  }
  const normalizedStyle=value.schemaVersion===2?admitSkinStyle(entry.style):undefined
  if(value.schemaVersion===2&&!normalizedStyle)throw Error('invalid skin style')
  const skin=Object.freeze({
    id:entry.id,
    name:entry.name,
    light:admitSkinPalette(entry.light),
    dark:admitSkinPalette(entry.dark),
    ...(normalizedStyle?{style:normalizedStyle}:{}),
  })
  if(requireCanonical&&body!==JSON.stringify({
    schemaVersion:value.schemaVersion,
    kind:'skin',
    packageId:'desktop.skin',
    version:value.version,
    entries:[skin],
  })){
    throw Error('noncanonical skin declaration')
  }
  return skin
}

export function encodeSkinAsset({version,id,name,light,dark,style}){
  if(!validSkinVersion(version))throw Error('invalid skin version')
  if(typeof id!=='string'||!SKIN_ID.test(id)||!validSkinDisplayName(name))throw Error('invalid skin identity')
  const normalizedStyle=admitSkinStyle(style)
  const schemaVersion=normalizedStyle?2:1
  const normalized={
    schemaVersion,
    kind:'skin',
    packageId:'desktop.skin',
    version,
    entries:[{
      id,
      name,
      light:admitSkinPalette(light),
      dark:admitSkinPalette(dark),
      ...(normalizedStyle?{style:normalizedStyle}:{}),
    }],
  }
  const bytes=Buffer.from(SKIN_ASSET_MAGIC+JSON.stringify(normalized),'utf8')
  if(bytes.length>SKIN_ASSET_MAX_BYTES)throw Error('skin asset exceeds 32 KiB limit')
  return bytes
}

export function admitFrontendSkinTokens(id,name,tokens,style){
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
  const normalizedStyle=admitSkinStyle(style)
  return Object.freeze({
    id,
    name:displayName,
    light,
    dark,
    ...(normalizedStyle?{style:normalizedStyle}:{}),
  })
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
  return `rgba(${r}, ${g}, ${b}, ${roundNum(alpha)})`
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
  '--radius-xs',
  '--radius-sm',
  '--radius-md',
  '--radius-lg',
  '--skin-control-radius',
  '--skin-chrome-radius',
  '--skin-rail-btn-radius',
  '--skin-island-radius',
  '--skin-pill-radius',
  '--skin-avatar-radius',
  '--skin-control-clip',
  '--skin-island-margin',
  '--skin-island-border',
  '--skin-surface-blur',
  '--skin-paper-surface',
  '--skin-raised-surface',
  '--skin-canvas-bg',
  '--skin-island-bg',
  '--skin-canvas-wallpaper',
  '--skin-island-wallpaper',
  '--skin-wallpaper-fit',
  '--skin-wallpaper-pos',
  '--skin-wallpaper-opacity',
  '--skin-wallpaper-blur',
  '--skin-wallpaper-scrim',
  '--skin-ambient-bg',
  '--skin-ambient-opacity',
  '--skin-ambient-duration',
  '--ease-out',
  '--skin-transition-ms',
  '--skin-btn-hover-transform',
  '--skin-btn-active-transform',
  '--skin-card-hover-transform',
])

export const SHELL_SKIN_DATA_ATTRS=Object.freeze([
  'shellControlShape',
  'shellWindowControls',
  'shellIslandStyle',
  'shellRailStyle',
  'shellAmbient',
  'shellBorderStyle',
])

function buildBackgroundLayers(p,dark,bgLayer){
  const preset=bgLayer?.preset??'solid'
  const c1=bgLayer?.primaryGlow??p.accent
  const c2=bgLayer?.secondaryGlow??mixHex(p.accent,dark?'#ffffff':p.ink,0.34)
  const gAlpha=bgLayer?.glowOpacity??(preset==='solid'?0:0.22)
  const patAlpha=bgLayer?.patternOpacity??0.09
  const angle=bgLayer?.angle??135
  if(preset==='solid'){
    return {canvasBg:'none',islandBg:'none'}
  }
  if(preset==='aurora-mesh'){
    return {
      canvasBg:`radial-gradient(120% 90% at 8% 0%, ${rgbaFromHex(c1,Math.min(0.65,gAlpha*1.25))} 0%, transparent 58%), radial-gradient(105% 85% at 94% 100%, ${rgbaFromHex(c2,gAlpha)} 0%, transparent 62%), linear-gradient(${angle}deg, ${rgbaFromHex(c1,gAlpha*0.32)} 0%, transparent 52%, ${rgbaFromHex(c2,gAlpha*0.28)} 100%)`,
      islandBg:`radial-gradient(95% 70% at 12% 0%, ${rgbaFromHex(c1,gAlpha*0.48)} 0%, transparent 62%), radial-gradient(85% 65% at 92% 100%, ${rgbaFromHex(c2,gAlpha*0.38)} 0%, transparent 64%)`,
    }
  }
  if(preset==='radial-halo'){
    return {
      canvasBg:`radial-gradient(circle at 50% -10%, ${rgbaFromHex(c1,Math.min(0.65,gAlpha*1.3))} 0%, ${rgbaFromHex(c2,gAlpha*0.45)} 42%, transparent 76%)`,
      islandBg:`radial-gradient(80% 55% at 50% 0%, ${rgbaFromHex(c1,gAlpha*0.46)} 0%, transparent 70%)`,
    }
  }
  if(preset==='silk-diagonal'){
    return {
      canvasBg:`linear-gradient(${angle}deg, ${rgbaFromHex(c1,gAlpha*0.85)} 0%, transparent 44%, ${rgbaFromHex(c2,gAlpha*0.75)} 100%)`,
      islandBg:`linear-gradient(${angle}deg, ${rgbaFromHex(c1,gAlpha*0.34)} 0%, transparent 48%, ${rgbaFromHex(c2,gAlpha*0.28)} 100%)`,
    }
  }
  if(preset==='paper-grain'){
    const dotA=rgbaFromHex(p.ink,Math.min(0.22,patAlpha*0.7))
    const dotB=rgbaFromHex(c1,Math.min(0.2,patAlpha*0.65))
    return {
      canvasBg:`radial-gradient(${dotA} 0.75px, transparent 0.75px), radial-gradient(${dotB} 0.75px, transparent 0.75px), linear-gradient(${angle}deg, ${rgbaFromHex(c1,gAlpha*0.35)} 0%, transparent 70%)`,
      islandBg:`radial-gradient(${rgbaFromHex(p.ink,Math.min(0.14,patAlpha*0.42))} 0.7px, transparent 0.7px)`,
    }
  }
  if(preset==='dot-matrix'){
    const dot=rgbaFromHex(c1,Math.max(0.05,patAlpha))
    return {
      canvasBg:`radial-gradient(circle, ${dot} 1.1px, transparent 1.2px), radial-gradient(90% 70% at 85% 10%, ${rgbaFromHex(c1,gAlpha*0.7)} 0%, transparent 65%)`,
      islandBg:`radial-gradient(circle, ${rgbaFromHex(p.ink,Math.max(0.04,patAlpha*0.65))} 1px, transparent 1.1px)`,
    }
  }
  if(preset==='cyber-grid'){
    const lineC=rgbaFromHex(c1,Math.max(0.06,patAlpha))
    return {
      canvasBg:`linear-gradient(to right, ${lineC} 1px, transparent 1px), linear-gradient(to bottom, ${lineC} 1px, transparent 1px), radial-gradient(100% 75% at 50% 100%, ${rgbaFromHex(c1,gAlpha)} 0%, transparent 66%), radial-gradient(80% 60% at 90% 0%, ${rgbaFromHex(c2,gAlpha*0.85)} 0%, transparent 60%)`,
      islandBg:`linear-gradient(to right, ${rgbaFromHex(c1,patAlpha*0.55)} 1px, transparent 1px), linear-gradient(to bottom, ${rgbaFromHex(c1,patAlpha*0.55)} 1px, transparent 1px), radial-gradient(85% 55% at 50% 0%, ${rgbaFromHex(c1,gAlpha*0.42)} 0%, transparent 66%)`,
    }
  }
  // sunset-glow
  return {
    canvasBg:`radial-gradient(115% 85% at 15% 100%, ${rgbaFromHex(c1,Math.min(0.65,gAlpha*1.2))} 0%, transparent 60%), radial-gradient(100% 80% at 88% 5%, ${rgbaFromHex(c2,Math.min(0.65,gAlpha*1.1))} 0%, transparent 58%)`,
    islandBg:`radial-gradient(90% 60% at 18% 100%, ${rgbaFromHex(c1,gAlpha*0.4)} 0%, transparent 64%), radial-gradient(80% 55% at 86% 0%, ${rgbaFromHex(c2,gAlpha*0.36)} 0%, transparent 62%)`,
  }
}

function buildGeometryTokens(chrome,borderStyle,p,dark){
  const controlShape=chrome?.controlShape??'rounded'
  const windowControls=chrome?.windowControls??'integrated'
  const islandStyle=chrome?.islandStyle??'floating'
  const railStyle=chrome?.railStyle??'minimal'
  const scale=chrome?.radiusScale??1
  const px=base=>`${Math.max(0,Math.round(base*scale))}px`

  let rXs=px(6),rSm=px(9),rMd=px(13),rLg=px(18)
  let ctrlR=rSm,chromeR=px(7),railBtnR=px(9),pillR='999px',avatarR='50%',clip='none'

  if(controlShape==='pill'){
    rXs=px(10);rSm='999px';rMd=px(18);rLg=px(24)
    ctrlR='999px';chromeR='999px';railBtnR='999px';pillR='999px';avatarR='999px'
  }else if(controlShape==='circle'){
    rXs=px(10);rSm=px(14);rMd=px(18);rLg=px(24)
    ctrlR='999px';chromeR='50%';railBtnR='50%';pillR='999px';avatarR='50%'
  }else if(controlShape==='squircle'){
    rXs=px(9);rSm=px(13);rMd=px(18);rLg=px(24)
    ctrlR=px(13);chromeR=px(11);railBtnR=px(13);pillR=px(15);avatarR=px(10)
  }else if(controlShape==='sharp'){
    rXs='2px';rSm='3px';rMd='4px';rLg='6px'
    ctrlR='2px';chromeR='2px';railBtnR='3px';pillR='3px';avatarR='3px'
  }else if(controlShape==='cyber-cut'){
    rXs='2px';rSm='3px';rMd='5px';rLg='8px'
    ctrlR='2px';chromeR='2px';railBtnR='3px';pillR='3px';avatarR='4px'
    clip='polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px)'
  }

  if(windowControls==='pill-cluster')chromeR='999px'
  else if(windowControls==='orb-dots')chromeR='50%'
  else if(windowControls==='sharp-minimal'||windowControls==='cyber-frame')chromeR='2px'

  if(railStyle==='orb-rail')railBtnR='50%'
  else if(railStyle==='pill-column')railBtnR='999px'

  let islandRadius=px(14),islandMargin='0 8px 8px 0'
  if(islandStyle==='flush'){
    islandRadius='0px'
    islandMargin='0'
  }else if(islandStyle==='padded-card'){
    islandRadius=px(20)
    islandMargin='4px 12px 12px 2px'
  }else if(islandStyle==='neon-frame'){
    islandRadius=controlShape==='sharp'||controlShape==='cyber-cut'?'6px':px(16)
    islandMargin='2px 10px 10px 0'
  }

  let islandBorder=`1px solid ${rgbaFromHex(p.ink,dark?0.15:0.085)}`
  if(borderStyle==='crisp')islandBorder=`1px solid ${rgbaFromHex(p.ink,dark?0.28:0.18)}`
  else if(borderStyle==='glow'||islandStyle==='neon-frame')islandBorder=`1px solid ${rgbaFromHex(p.accent,dark?0.52:0.38)}`
  else if(borderStyle==='double-ring')islandBorder=`2px solid ${rgbaFromHex(p.accent,dark?0.34:0.24)}`
  else if(borderStyle==='borderless')islandBorder='1px solid transparent'

  return {
    rXs,rSm,rMd,rLg,ctrlR,chromeR,railBtnR,islandRadius,pillR,avatarR,clip,islandMargin,islandBorder,
    controlShape,windowControls,islandStyle,railStyle,
  }
}

function buildMotionTokens(motion,p,dark){
  const ambient=motion?.ambient??'none'
  const speed=motion?.speed??'normal'
  const intensity=motion?.intensity??0.55
  const interaction=motion?.interaction??'gentle'

  const duration=speed==='calm'?'24s':speed==='vivid'?'9s':'15s'
  const transMs=speed==='calm'?'210ms':speed==='vivid'?'120ms':'155ms'

  let ease='cubic-bezier(0.16, 1, 0.3, 1)'
  let btnHover='none',btnActive='scale(0.985)',cardHover='none'
  if(interaction==='bouncy'){
    ease='cubic-bezier(0.34, 1.56, 0.64, 1)'
    btnHover='translateY(-1.5px)'
    btnActive='scale(0.96)'
    cardHover='translateY(-2.5px)'
  }else if(interaction==='magnetic'){
    ease='cubic-bezier(0.22, 1, 0.36, 1)'
    btnHover='translateY(-1px) scale(1.015)'
    btnActive='scale(0.975)'
    cardHover='translateY(-2px)'
  }else if(interaction==='crisp'){
    ease='cubic-bezier(0.2, 0, 0, 1)'
    btnHover='translateY(-0.5px)'
    btnActive='scale(0.99)'
    cardHover='translateY(-1px)'
  }else if(interaction==='minimal'){
    ease='ease-out'
    btnHover='none'
    btnActive='none'
    cardHover='none'
  }

  let ambientBg='none'
  const alpha=roundNum(Math.min(0.58,intensity*(dark?0.42:0.26)))
  const second=mixHex(p.accent,dark?'#ffffff':p.paper,0.38)
  if(ambient==='aurora-drift'){
    ambientBg=`radial-gradient(60% 55% at 22% 24%, ${rgbaFromHex(p.accent,alpha)} 0%, transparent 68%), radial-gradient(55% 50% at 78% 74%, ${rgbaFromHex(second,roundNum(alpha*0.85))} 0%, transparent 70%)`
  }else if(ambient==='breathing-glow'){
    ambientBg=`radial-gradient(75% 60% at 50% 0%, ${rgbaFromHex(p.accent,alpha)} 0%, transparent 72%)`
  }else if(ambient==='starlight-shimmer'){
    ambientBg=`radial-gradient(circle at 18% 28%, ${rgbaFromHex(second,alpha)} 0 1.5px, transparent 2.5px), radial-gradient(circle at 74% 18%, ${rgbaFromHex(p.accent,alpha)} 0 1.5px, transparent 2.5px), radial-gradient(circle at 62% 76%, ${rgbaFromHex(second,roundNum(alpha*0.85))} 0 1.2px, transparent 2.2px), radial-gradient(55% 45% at 50% 50%, ${rgbaFromHex(p.accent,roundNum(alpha*0.5))} 0%, transparent 72%)`
  }else if(ambient==='silk-wave'){
    ambientBg=`linear-gradient(125deg, transparent 15%, ${rgbaFromHex(p.accent,roundNum(alpha*0.75))} 48%, ${rgbaFromHex(second,roundNum(alpha*0.6))} 58%, transparent 85%)`
  }else if(ambient==='cyber-pulse'){
    ambientBg=`radial-gradient(85% 40% at 50% 100%, ${rgbaFromHex(p.accent,alpha)} 0%, transparent 68%), linear-gradient(90deg, transparent 0%, ${rgbaFromHex(p.accent,roundNum(alpha*0.55))} 50%, transparent 100%)`
  }

  return {
    ambient,
    ambientBg,
    ambientOpacity:ambient==='none'?'0':String(roundNum(Math.min(1,0.45+intensity*0.55))),
    duration,
    ease,
    transMs,
    btnHover,
    btnActive,
    cardHover,
  }
}

export function deriveShellCssVariables(rawPalette,rawStyle=undefined,options={}){
  const p=admitSkinPalette(rawPalette)
  const style=admitSkinStyle(rawStyle)
  const dark=isDarkPalette(p)
  const schemeKey=options?.schemeSlot==='dark'?'dark':options?.schemeSlot==='light'?'light':(dark?'dark':'light')

  const mixedInk=mixHex(p.ink,p.muted,0.38)
  const inkSoft=SKIN_TEXT_SURFACES.every(surface=>contrastRatio(mixedInk,p[surface])>=SKIN_MIN_CONTRAST)
    ?mixedInk:p.ink
  const mixedAccent=mixHex(p.accent,dark?'#ffffff':'#000000',0.14)
  const contrastingEdge=contrastRatio(p.accentText,'#ffffff')>contrastRatio(p.accentText,'#000000')
    ?'#ffffff':'#000000'
  const alternateAccent=mixHex(p.accent,contrastingEdge,0.14)
  const accentHover=contrastRatio(mixedAccent,p.accentText)>=SKIN_MIN_CONTRAST?mixedAccent:
    contrastRatio(alternateAccent,p.accentText)>=SKIN_MIN_CONTRAST?alternateAccent:p.accent

  const bgConfig=style?.background&&(Object.hasOwn(style.background,'light')||Object.hasOwn(style.background,'dark'))
    ?(style.background[schemeKey]??style.background.light??style.background.dark)
    :style?.background
  const {canvasBg,islandBg}=buildBackgroundLayers(p,dark,bgConfig)

  const wpSpec=style?.wallpapers?.[schemeKey]??style?.wallpapers?.light??style?.wallpapers?.dark
  const rawWpUrl=options?.wallpaperDataUrl??options?.wallpapers?.[schemeKey]??options?.wallpapers?.light??options?.wallpapers?.dark
  const safeWpUrl=typeof rawWpUrl==='string'&&DATA_IMAGE_URL.test(rawWpUrl)?`url("${rawWpUrl}")`:'none'
  const wpTarget=wpSpec?.target??'both'
  const canvasWallpaper=safeWpUrl!=='none'&&(wpTarget==='canvas'||wpTarget==='both')?safeWpUrl:'none'
  const islandWallpaper=safeWpUrl!=='none'&&(wpTarget==='island'||wpTarget==='both')?safeWpUrl:'none'
  const wpFit=wpSpec?.fit??'cover'
  const wpPos=wpSpec?.position??'center'
  const wpOpacity=String(safeWpUrl!=='none'?(wpSpec?.opacity??0.28):0)
  const wpBlur=`${wpSpec?.blur??0}px`
  const wpScrim=islandWallpaper!=='none'?rgbaFromHex(p.paper,wpSpec?.scrim??0.78):'transparent'

  const surfaces=style?.surfaces
  const borderStyle=surfaces?.borderStyle??'subtle'
  const islandAlpha=surfaces?.islandOpacity??1
  const cardAlpha=surfaces?.cardOpacity??1
  const surfaceBlur=`${surfaces?.backdropBlur??0}px`
  const paperSurface=islandAlpha<1?rgbaFromHex(p.paper,islandAlpha):p.paper
  const raisedSurface=cardAlpha<1?rgbaFromHex(p.raised,cardAlpha):p.raised

  const geo=buildGeometryTokens(style?.chrome,borderStyle,p,dark)
  const mot=buildMotionTokens(style?.motion,p,dark)

  const islandGlow=(borderStyle==='glow'||geo.islandStyle==='neon-frame')
    ?`, 0 0 0 1px ${rgbaFromHex(p.accent,dark?0.28:0.18)}, 0 0 28px -6px ${rgbaFromHex(p.accent,dark?0.36:0.22)}`
    :''

  const vars=Object.freeze({
    '--canvas':p.soft,
    '--paper':p.paper,
    '--raised':p.raised,
    '--ink':p.ink,
    '--ink-soft':inkSoft,
    '--soft':p.muted,
    '--muted':p.muted,
    '--line':rgbaFromHex(p.ink,borderStyle==='crisp'?(dark?0.24:0.15):(dark?0.15:0.085)),
    '--line-strong':rgbaFromHex(p.ink,borderStyle==='crisp'?(dark?0.36:0.24):(dark?0.25:0.15)),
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
    '--shadow-island':(dark
      ?`0 12px 32px -12px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.32), inset 0 1px 0 ${rgbaFromHex(p.ink,0.07)}`
      :`0 10px 30px -14px ${rgbaFromHex(p.ink,0.1)}, 0 1px 3px ${rgbaFromHex(p.ink,0.04)}, inset 0 1px 0 ${rgbaFromHex(p.raised,0.9)}`)
      +islandGlow,
    '--shadow-float':dark
      ?'0 26px 64px -16px rgba(0, 0, 0, 0.64), 0 6px 20px -4px rgba(0, 0, 0, 0.4)'
      :`0 24px 60px -16px ${rgbaFromHex(p.ink,0.2)}, 0 4px 16px -4px ${rgbaFromHex(p.ink,0.08)}`,
    '--radius-xs':geo.rXs,
    '--radius-sm':geo.rSm,
    '--radius-md':geo.rMd,
    '--radius-lg':geo.rLg,
    '--skin-control-radius':geo.ctrlR,
    '--skin-chrome-radius':geo.chromeR,
    '--skin-rail-btn-radius':geo.railBtnR,
    '--skin-island-radius':geo.islandRadius,
    '--skin-pill-radius':geo.pillR,
    '--skin-avatar-radius':geo.avatarR,
    '--skin-control-clip':geo.clip,
    '--skin-island-margin':geo.islandMargin,
    '--skin-island-border':geo.islandBorder,
    '--skin-surface-blur':surfaceBlur,
    '--skin-paper-surface':paperSurface,
    '--skin-raised-surface':raisedSurface,
    '--skin-canvas-bg':canvasBg,
    '--skin-island-bg':islandBg,
    '--skin-canvas-wallpaper':canvasWallpaper,
    '--skin-island-wallpaper':islandWallpaper,
    '--skin-wallpaper-fit':wpFit,
    '--skin-wallpaper-pos':wpPos,
    '--skin-wallpaper-opacity':wpOpacity,
    '--skin-wallpaper-blur':wpBlur,
    '--skin-wallpaper-scrim':wpScrim,
    '--skin-ambient-bg':mot.ambientBg,
    '--skin-ambient-opacity':mot.ambientOpacity,
    '--skin-ambient-duration':mot.duration,
    '--ease-out':mot.ease,
    '--skin-transition-ms':mot.transMs,
    '--skin-btn-hover-transform':mot.btnHover,
    '--skin-btn-active-transform':mot.btnActive,
    '--skin-card-hover-transform':mot.cardHover,
  })

  const attributes=Object.freeze({
    shellControlShape:geo.controlShape,
    shellWindowControls:geo.windowControls,
    shellIslandStyle:geo.islandStyle,
    shellRailStyle:geo.railStyle,
    shellAmbient:mot.ambient,
    shellBorderStyle:borderStyle,
  })

  return Object.freeze({
    scheme:dark?'dark':'light',
    variables:vars,
    attributes,
    titleBar:Object.freeze({
      color:geo.islandStyle==='flush'?p.paper:p.soft,
      symbolColor:p.ink,
    }),
  })
}
