import type {HostContribution} from './host-contribution.mjs'

export const AUTHOR_CONTRIBUTION_FILE:'host-contributions.v1.json'
export const AUTHOR_CONTRIBUTION_BYTES:16384
export const AUTHOR_CONTRIBUTION_LIMIT:48
export const AUTHOR_VIEW_FILE:'host-views.v1.json'
export const AUTHOR_VIEW_ARCHIVE_BYTES:65536
export const AUTHOR_SEARCH_FILE:'host-search-services.v1.json'
export function admitAuthorContributions(
  bytes:Uint8Array,
  owner:Readonly<{packageId:string;requestedPermissions:readonly string[]}>,
  supports:(address:Pick<HostContribution,'family'|'point'>,scope:HostContribution['scope'],
    declaration:HostContribution)=>boolean,
  onDeclaration?:(declaration:Readonly<{id:string;family:string;point:string;scope:HostContribution['scope']}>)=>void,
):Readonly<{status:'invalid'}|{status:'required-unavailable';id:string}|
  {status:'supported';contributions:readonly HostContribution[];optionalUnavailable:readonly string[]}>
