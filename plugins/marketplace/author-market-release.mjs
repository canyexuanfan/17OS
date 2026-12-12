// A catalog entry delegates one publisher key to one exact original author archive.
import {SKIN_ARCHIVE_MAX_BYTES,SKIN_ASSET_FILE} from '../sdk/skin-contract.mjs'
export const AUTHOR_ARCHIVE_LIMIT=64*1024*1024
export const AUTHOR_SIGNATURE_LIMIT=4*1024
export const SKIN_ARCHIVE_LIMIT=SKIN_ARCHIVE_MAX_BYTES
export const AUTHOR_SKIN_ENTRY=SKIN_ASSET_FILE
export const OFFICIAL_SKIN='official-skin'
export const COMMUNITY_SKIN='community-skin'
export const OFFICIAL_PLUGIN='official-plugin'
export function isAuthorSkin(packageId){
  return matches(/^shiqi\.skin\.[a-z0-9][a-z0-9-]{0,47}$/,packageId)
}
const requiredKeys=new Set(['archiveBytes','authorPublisher','kind','packageId','packageSha256','publisher',
  'signatureBytes','signatureSha256','signingKey','source','version'])
const optionalKeys=new Set(['meta','mirrors'])
const metaAllowedKeys=new Set(['category','license','licenseType','overview','repositoryUrl','requestedPermissions','summary','title'])
const id=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/
const version=/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const sha=/^sha256:[0-9a-f]{64}$/
const githubSource=/^https:\/\/github\.com\/([A-Za-z0-9._-]{1,70}\/[A-Za-z0-9._-]{1,70})\/releases\/download\/([A-Za-z0-9_+.-]{1,128})\/$/
const authorKey=/^ed25519:[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/
const matches=(pattern,value)=>typeof value==='string'&&pattern.exec(value)?.[0]===value

function sanitizeReleaseMeta(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const keys=Object.keys(raw)
  if(!keys.length||keys.some(k=>!metaAllowedKeys.has(k)))return null
  if(raw.title!==undefined&&(typeof raw.title!=='string'||!raw.title.trim()||raw.title.length>80))return null
  if(raw.summary!==undefined&&(typeof raw.summary!=='string'||!raw.summary.trim()||raw.summary.length>280))return null
  if(raw.overview!==undefined&&(typeof raw.overview!=='string'||raw.overview.length>8192))return null
  if(raw.category!==undefined&&(typeof raw.category!=='string'||!raw.category.trim()||raw.category.length>40))return null
  if(raw.licenseType!==undefined&&!['open-source','proprietary'].includes(raw.licenseType))return null
  if(raw.license!==undefined&&raw.license!==null&&(typeof raw.license!=='string'||raw.license.length>64))return null
  if(raw.repositoryUrl!==undefined&&raw.repositoryUrl!==null){
    if(typeof raw.repositoryUrl!=='string'||raw.repositoryUrl.length>256)return null
    let u
    try{u=new URL(raw.repositoryUrl)}catch{return null}
    if(u.protocol!=='https:'||u.username||u.password||!isApprovedPublicHttpsHost(u.hostname))return null
  }
  if(raw.requestedPermissions!==undefined){
    if(!Array.isArray(raw.requestedPermissions)||raw.requestedPermissions.length>16||
      raw.requestedPermissions.some(p=>typeof p!=='string'||!p||p.length>64))return null
  }
  const out={}
  if(raw.title!==undefined)out.title=raw.title.trim()
  if(raw.summary!==undefined)out.summary=raw.summary.trim()
  if(raw.overview!==undefined)out.overview=raw.overview
  if(raw.category!==undefined)out.category=raw.category.trim()
  if(raw.licenseType!==undefined)out.licenseType=raw.licenseType
  if(raw.license!==undefined)out.license=raw.license
  if(raw.repositoryUrl!==undefined)out.repositoryUrl=raw.repositoryUrl
  if(raw.requestedPermissions!==undefined)out.requestedPermissions=[...raw.requestedPermissions]
  return out
}

export function isApprovedPublicHttpsHost(hostname){
  if(typeof hostname!=='string'||!hostname||hostname.length>253)return false
  const lower=hostname.toLowerCase()
  if(lower==='localhost'||lower.endsWith('.localhost')||lower.endsWith('.local')||lower.endsWith('.internal'))return false
  if(lower.includes(':')||/^\d+(?:\.\d+)*$/.test(lower))return false
  const labels=lower.split('.')
  if(labels.length<2)return false
  const tld=labels.at(-1)
  if(!/^[a-z]{2,63}$/.test(tld))return false
  return labels.every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
}

export function validApprovedBaseUrl(urlText,allowedHosts=null){
  if(typeof urlText!=='string'||!urlText.endsWith('/')||urlText.length>512)return false
  let parsed
  try{parsed=new URL(urlText)}catch{return false}
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port||parsed.search||parsed.hash)return false
  if(!isApprovedPublicHttpsHost(parsed.hostname))return false
  if(allowedHosts&&!allowedHosts.has(parsed.hostname.toLowerCase()))return false
  const segments=parsed.pathname.split('/').filter(Boolean)
  if(!segments.length||segments.some(seg=>seg==='.'||seg==='..'||!/^[A-Za-z0-9._+@-]{1,128}$/.test(seg)))return false
  return parsed.href===urlText
}

export function authorArchiveAssetName(packageId,revision){
  if(!matches(id,packageId)||packageId.toLowerCase().startsWith('desktop.')||
    !matches(version,revision)||revision.length>64)return
  return `${packageId.replace(/[/:]/g,'_')}-${revision}.s17plugin`
}

export function admitAuthorMarketRelease(value,allowedHosts=null){
  if(!value||typeof value!=='object'||Array.isArray(value))return
  const keys=Object.keys(value)
  if(keys.some(k=>!requiredKeys.has(k)&&!optionalKeys.has(k)))return
  for(const req of requiredKeys){if(!Object.hasOwn(value,req))return}
  const hasMirrors=Object.hasOwn(value,'mirrors')
  const hasMeta=Object.hasOwn(value,'meta')
  if(
    value.kind!=='author'||!authorArchiveAssetName(value.packageId,value.version)||
    !matches(id,value.authorPublisher)||!matches(id,value.publisher)||!matches(authorKey,value.signingKey)||
    !matches(sha,value.packageSha256)||!matches(sha,value.signatureSha256)||
    !Number.isSafeInteger(value.archiveBytes)||value.archiveBytes<1536||value.archiveBytes>AUTHOR_ARCHIVE_LIMIT||value.archiveBytes%512!==0||
    (isAuthorSkin(value.packageId)&&value.archiveBytes>SKIN_ARCHIVE_LIMIT)||
    !Number.isSafeInteger(value.signatureBytes)||value.signatureBytes<1||value.signatureBytes>AUTHOR_SIGNATURE_LIMIT||
    typeof value.source!=='string')return
  const ghMatch=githubSource.exec(value.source)
  if(ghMatch){
    if(ghMatch[0]!==value.source||ghMatch[1]!==value.publisher||
      [...ghMatch[1].split('/'),ghMatch[2]].some(part=>part==='.'||part==='..'))return
  }else if(!allowedHosts||!validApprovedBaseUrl(value.source,allowedHosts)){
    return
  }
  let cleanMirrors
  if(hasMirrors){
    if(!Array.isArray(value.mirrors)||value.mirrors.length>8||
      value.mirrors.some(m=>!validApprovedBaseUrl(m,allowedHosts)))return
    cleanMirrors=[...new Set(value.mirrors)]
  }
  let cleanMeta
  if(hasMeta){
    cleanMeta=sanitizeReleaseMeta(value.meta)
    if(!cleanMeta)return
  }
  const {mirrors:_m,meta:_meta,...core}=value
  return {
    ...core,
    ...(cleanMirrors?{mirrors:cleanMirrors}:{}),
    ...(cleanMeta?{meta:cleanMeta}:{}),
  }
}
