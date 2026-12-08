export const SKIN_ASSET_FILE:'appearance.s17skin'
export const SKIN_ASSET_MAGIC:'S17SKN01'
export const SKIN_ASSET_MAX_BYTES:16384
export const SKIN_ARCHIVE_MAX_BYTES:24576
export const SKIN_COMMUNITY_ARCHIVE_MAX_BYTES:49152
export const SKIN_MIN_CONTRAST:4.5
export const SKIN_PALETTE_KEYS:readonly ['paper','raised','soft','ink','muted','accent','accentText']
export const SKIN_TEXT_SURFACES:readonly ['paper','raised','soft']
export const SKIN_FRONTEND_TOKEN_KEYS:readonly string[]
export const SHELL_SKIN_CSS_PROPS:readonly string[]

export type SkinPalette={
  readonly paper:string
  readonly raised:string
  readonly soft:string
  readonly ink:string
  readonly muted:string
  readonly accent:string
  readonly accentText:string
}

export type SkinDefinition={
  readonly id:string
  readonly name:string
  readonly light:SkinPalette
  readonly dark:SkinPalette
}

export type DerivedShellAppearance={
  readonly scheme:'light'|'dark'
  readonly variables:Readonly<Record<string,string>>
  readonly titleBar:{readonly color:string;readonly symbolColor:string}
}

export function relativeLuminance(hex:string):number
export function contrastRatio(foreground:string,background:string):number
export function isDarkPalette(palette:SkinPalette):boolean
export function inspectPaletteContrast(palette:SkinPalette):{fg:string;bg:string;ratio:number}[]
export function admitSkinPalette(value:unknown):SkinPalette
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
}):Buffer
export function admitFrontendSkinTokens(
  id:string,
  name:string,
  tokens:Record<string,string>,
):SkinDefinition
export function deriveShellCssVariables(palette:SkinPalette):DerivedShellAppearance
