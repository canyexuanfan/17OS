import {admitHostContribution,HOST_CONTRIBUTION} from './host-contribution.mjs'
import {canonicalJson} from './sign.mjs'

export const AUTHOR_CONTRIBUTION_FILE='host-contributions.v1.json'
export const AUTHOR_CONTRIBUTION_BYTES=16*1024
export const AUTHOR_CONTRIBUTION_LIMIT=48
export const AUTHOR_VIEW_FILE='host-views.v1.json'
export const AUTHOR_VIEW_ARCHIVE_BYTES=64*1024
export const AUTHOR_SEARCH_FILE='host-search-services.v1.json'

// Call with the identity and requested permissions from the verified archive.
export function admitAuthorContributions(bytes,{packageId,requestedPermissions},supports,onDeclaration){
  const invalid={status:'invalid'}
  if(!(bytes instanceof Uint8Array)||bytes.byteLength>AUTHOR_CONTRIBUTION_BYTES)return invalid
  let manifest, text
  try{
    text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    manifest=JSON.parse(text)
  }catch{return invalid}
  if(!manifest||Object.keys(manifest).length!==3||manifest.contract!==HOST_CONTRIBUTION||
    manifest.packageId!==packageId||!Array.isArray(manifest.contributions)||
    manifest.contributions.length>AUTHOR_CONTRIBUTION_LIMIT)return invalid

  const ids=new Set(), permissions=new Set(requestedPermissions)
  const contributions=[], optionalUnavailable=[], declarations=[]
  let missingRequired
  for(const row of manifest.contributions){
    const result=admitHostContribution(row,(address,scope)=>supports(address,scope,row))
    if(result.status==='invalid'||ids.has(row.id)||row.permissions.some(permission=>!permissions.has(permission)))
      return invalid
    ids.add(row.id)
    if(onDeclaration)declarations.push(Object.freeze({id:row.id,family:row.family,point:row.point,scope:row.scope}))
    if(result.status==='required-unavailable')missingRequired??=row.id
    else if(result.status==='optional-unavailable')optionalUnavailable.push(row.id)
    else contributions.push(result.declaration)
  }
  if(text!==canonicalJson(manifest)+'\n')return invalid
  if(missingRequired)return {status:'required-unavailable',id:missingRequired}
  for(const declaration of declarations)onDeclaration(declaration)
  return Object.freeze({status:'supported',contributions:Object.freeze(contributions),
    optionalUnavailable:Object.freeze(optionalUnavailable)})
}
