export const SKIN_ASSET_FILE:'appearance.s17skin'
export const SKIN_ASSET_MAGIC:'S17SKN01'
export const SKIN_ASSET_MAX_BYTES:32768
export const SKIN_WALLPAPER_MAX_BYTES:1572864
export const SKIN_WALLPAPER_MAX_COUNT:2
export const SKIN_ARCHIVE_MAX_BYTES:2097152
export const SKIN_COMMUNITY_ARCHIVE_MAX_BYTES:2097152
export const SKIN_MIN_CONTRAST:4.5
export const SKIN_PALETTE_KEYS:readonly ['paper','raised','soft','ink','muted','accent','accentText']
export const SKIN_TEXT_SURFACES:readonly ['paper','raised','soft']
export const SKIN_BACKGROUND_PRESETS:readonly ['solid','aurora-mesh','radial-halo','silk-diagonal','paper-grain','dot-matrix','cyber-grid','sunset-glow']
export const SKIN_WALLPAPER_TARGETS:readonly ['canvas','island','both']
export const SKIN_WALLPAPER_FITS:readonly ['cover','contain','repeat']
export const SKIN_WALLPAPER_POSITIONS:readonly ['center','top','bottom','left','right']
export const SKIN_BORDER_STYLES:readonly ['subtle','crisp','glow','double-ring','borderless']
export const SKIN_AMBIENT_EFFECTS:readonly ['none','aurora-drift','breathing-glow','starlight-shimmer','silk-wave','cyber-pulse']
export const SKIN_MOTION_SPEEDS:readonly ['calm','normal','vivid']
export const SKIN_INTERACTION_STYLES:readonly ['gentle','crisp','bouncy','magnetic','minimal']
export const SKIN_CONTROL_SHAPES:readonly ['rounded','pill','circle','squircle','sharp','cyber-cut']
export const SKIN_WINDOW_CONTROL_STYLES:readonly ['integrated','pill-cluster','orb-dots','sharp-minimal','cyber-frame']
export const SKIN_ISLAND_STYLES:readonly ['floating','flush','padded-card','neon-frame']
export const SKIN_RAIL_STYLES:readonly ['minimal','floating-dock','pill-column','orb-rail']
export const SKIN_CODE_HEX_KEYS:readonly [
  'codeBg','gutterFg','activeLine','selection','cursor','indentGuide',
  'diffAddBg','diffAddEdge','diffAddInk','diffDelBg','diffDelEdge','diffDelInk',
  'synKeyword','synString','synComment','synNumber','synFunction','synType',
]
export const SKIN_FRONTEND_TOKEN_KEYS:readonly string[]
export const SHELL_SKIN_CSS_PROPS:readonly string[]
export const SHELL_SKIN_DATA_ATTRS:readonly string[]

export type SkinPalette={
  readonly paper:string
  readonly raised:string
  readonly soft:string
  readonly ink:string
  readonly muted:string
  readonly accent:string
  readonly accentText:string
}

export type SkinBackgroundLayer={
  readonly preset?:'solid'|'aurora-mesh'|'radial-halo'|'silk-diagonal'|'paper-grain'|'dot-matrix'|'cyber-grid'|'sunset-glow'
  readonly primaryGlow?:string
  readonly secondaryGlow?:string
  readonly glowOpacity?:number
  readonly patternOpacity?:number
  readonly angle?:number
}

export type SkinWallpaperLayer={
  readonly asset:string
  readonly target?:'canvas'|'island'|'both'
  readonly fit?:'cover'|'contain'|'repeat'
  readonly position?:'center'|'top'|'bottom'|'left'|'right'
  readonly opacity?:number
  readonly blur?:number
  readonly scrim?:number
}

export type SkinCodeLayer={
  readonly codeBg?:string
  readonly gutterFg?:string
  readonly activeLine?:string
  readonly selection?:string
  readonly cursor?:string
  readonly indentGuide?:string
  readonly diffAddBg?:string
  readonly diffAddEdge?:string
  readonly diffAddInk?:string
  readonly diffDelBg?:string
  readonly diffDelEdge?:string
  readonly diffDelInk?:string
  readonly synKeyword?:string
  readonly synString?:string
  readonly synComment?:string
  readonly synNumber?:string
  readonly synFunction?:string
  readonly synType?:string
}

export type SkinStyle={
  readonly background?:SkinBackgroundLayer|{readonly light?:SkinBackgroundLayer;readonly dark?:SkinBackgroundLayer}
  readonly wallpapers?:{readonly light?:SkinWallpaperLayer;readonly dark?:SkinWallpaperLayer}
  readonly surfaces?:{
    readonly islandOpacity?:number
    readonly cardOpacity?:number
    readonly backdropBlur?:number
    readonly borderStyle?:'subtle'|'crisp'|'glow'|'double-ring'|'borderless'
  }
  readonly motion?:{
    readonly ambient?:'none'|'aurora-drift'|'breathing-glow'|'starlight-shimmer'|'silk-wave'|'cyber-pulse'
    readonly speed?:'calm'|'normal'|'vivid'
    readonly intensity?:number
    readonly interaction?:'gentle'|'crisp'|'bouncy'|'magnetic'|'minimal'
  }
  readonly chrome?:{
    readonly controlShape?:'rounded'|'pill'|'circle'|'squircle'|'sharp'|'cyber-cut'
    readonly windowControls?:'integrated'|'pill-cluster'|'orb-dots'|'sharp-minimal'|'cyber-frame'
    readonly islandStyle?:'floating'|'flush'|'padded-card'|'neon-frame'
    readonly railStyle?:'minimal'|'floating-dock'|'pill-column'|'orb-rail'
    readonly radiusScale?:number
  }
  readonly code?:SkinCodeLayer|{readonly light?:SkinCodeLayer;readonly dark?:SkinCodeLayer}
}

export type SkinDefinition={
  readonly id:string
  readonly name:string
  readonly light:SkinPalette
  readonly dark:SkinPalette
  readonly style?:SkinStyle
}

export type DerivedShellAppearance={
  readonly scheme:'light'|'dark'
  readonly variables:Readonly<Record<string,string>>
  readonly attributes:Readonly<Record<string,string>>
  readonly titleBar:{readonly color:string;readonly symbolColor:string}
}

export function isSkinWallpaperPath(path:unknown):path is string
export function relativeLuminance(hex:string):number
export function contrastRatio(foreground:string,background:string):number
export function isDarkPalette(palette:SkinPalette):boolean
export function inspectPaletteContrast(palette:SkinPalette):{fg:string;bg:string;ratio:number}[]
export function admitSkinPalette(value:unknown):SkinPalette
export function admitSkinStyle(value:unknown):SkinStyle|undefined
export function validSkinStyleObject(value:unknown):boolean
export function referencedSkinWallpaperPaths(style?:SkinStyle):string[]
export function admitSkinWallpaperBytes(path:string,bytes:Buffer|Uint8Array):string
export function resolveSkinWallpaperAssets(
  skin:SkinDefinition,
  wallpaperEntries?:readonly {path:string;data:Buffer|Uint8Array}[],
):{readonly light?:string;readonly dark?:string}|undefined
export function validSkinDisplayName(name:unknown):name is string
export function decodeSkinAsset(
  bytes:Buffer|Uint8Array,
  expectedVersion:string|null,
  options?:{expectedId?:string|null;requireCanonical?:boolean},
):SkinDefinition
export function encodeSkinAsset(input:{
  version:string
  id:string
  name:string
  light:SkinPalette
  dark:SkinPalette
  style?:SkinStyle
}):Buffer
export function admitFrontendSkinTokens(
  id:string,
  name:string,
  tokens:Record<string,string>,
  style?:SkinStyle,
):SkinDefinition
export function deriveShellCssVariables(
  palette:SkinPalette,
  style?:SkinStyle,
  options?:{
    schemeSlot?:'light'|'dark'
    wallpaperDataUrl?:string
    wallpapers?:{readonly light?:string;readonly dark?:string}
  },
):DerivedShellAppearance
