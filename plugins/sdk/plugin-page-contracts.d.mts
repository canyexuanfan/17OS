export const PAGE_CONTRACT_VERSION:1
export const PAGE_PERMISSIONS:readonly ['workspace.read','files.read','agent.invoke','artifacts.read','bridge.read']
export const PAGE_ICONS:readonly ['plug','file','history','panel','inbox','archive','settings']
export type PagePermission=(typeof PAGE_PERMISSIONS)[number]
export interface PageSettingContribution { readonly key:string; readonly title:string }
export interface PageContribution {
  readonly contract:typeof PAGE_CONTRACT_VERSION
  readonly pageId:string
  readonly packageId:string
  readonly title:string
  readonly icon:(typeof PAGE_ICONS)[number]
  readonly entry:string
  readonly permissions:readonly PagePermission[]
  readonly workspaces:'all'|readonly string[]
  readonly settings?:readonly PageSettingContribution[]
}
export interface BackgroundContribution {
  readonly contract:typeof PAGE_CONTRACT_VERSION
  readonly serviceId:string
  readonly packageId:string
  readonly entry:string
  readonly permissions:readonly PagePermission[]
}
export function admitPageContribution(value:unknown):PageContribution|undefined
export function admitBackgroundContribution(value:unknown):BackgroundContribution|undefined
