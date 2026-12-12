import {effectivePermissions} from '../sdk/schema.mjs'
import {canonicalJson,sha256,verifySignedStatement} from '../sdk/sign.mjs'
import {verifyArchive} from '../sdk/pack.mjs'
import {admitAuthorContributions,AUTHOR_CONTRIBUTION_FILE,AUTHOR_SEARCH_FILE,AUTHOR_VIEW_FILE} from '../sdk/author-contribution.mjs'
import {AUTHOR_FRONTEND_FILE,admitAuthorFrontend} from '../sdk/author-frontend.mjs'
import {AUTHOR_RUNTIME_FILE} from '../sdk/author-runtime.mjs'
import {admitFrontendSkinTokens,isSkinWallpaperPath,resolveSkinWallpaperAssets,SKIN_COMMUNITY_ARCHIVE_MAX_BYTES} from '../sdk/skin-contract.mjs'
import {AUTHOR_SKIN_ENTRY,COMMUNITY_SKIN} from './author-market-release.mjs'
import {hasPureSkinManifest,verifyCommunitySkinAsset} from './skin-release.mjs'
import {compareVersions} from '../sdk/semver.mjs'
import {communityUrl,fetchCommunity,openPublicDownload} from './community-network.mjs'

export const COMMUNITY_FEED_LIMIT=32*1024
export const COMMUNITY_ARCHIVE_LIMIT=16*1024*1024
export const COMMUNITY_SIGNATURE_LIMIT=8*1024
export const COMMUNITY_CATALOG_SCHEMA='s17.market.community-catalog/1'
export const COMMUNITY_SKIN_CATALOG_SCHEMA='s17.market.community-skin-catalog/1'

const GITHUB_REPO=/^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:\/(?:releases(?:\/latest)?)?)?\/?$/i
const RESERVED_ID=/^(?:shiqi|s17|17os|17-os|desktop|official)(?:[._:/-]|$)/i
const RESERVED_PUBLISHER=/^(?:shiqi|s17|17os|17-os|shiqi-os|desktop|official|canyexuanfan)(?:[._:/-]|$)/i
const RESERVED_TITLE=/(?:十七°\s*OS\s*官方|17°\s*OS\s*Official|^官方|Official\s+17|^十七°\s*OS$|^17°\s*OS$)/i
const OVERVIEW_CHAR_LIMIT=3200
const OVERVIEW_FILE_BYTES=16*1024
const SEMVER=/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const AUTHOR_KEY=/^ed25519:[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/
const SHA256_RE=/^sha256:[0-9a-f]{64}$/

function validHttpsUrl(raw){
  return !!communityUrl(String(raw??'').trim())
}

export async function downloadHttpsBounded(rawUrl,limit,signal,fetcher=fetchCommunity,onProgress=null){
  if(!Number.isSafeInteger(limit)||limit<1||limit>COMMUNITY_ARCHIVE_LIMIT)throw Error('invalid byte budget')
  const response=await openPublicDownload(rawUrl,signal,fetcher)
  const rawLen=Number(response.headers?.get?.('content-length')||0)
  const totalBytes=Number.isFinite(rawLen)&&rawLen>0&&rawLen<=limit?rawLen:0
  const chunks=[]
  let bytes=0
  onProgress?.({phase:'downloading',downloadedBytes:0,totalBytes,url:rawUrl})
  for await(const chunk of response.body){
    signal.throwIfAborted()
    bytes+=chunk.byteLength
    if(bytes>limit)throw Error('plugin download exceeded byte budget')
    chunks.push(Buffer.from(chunk))
    onProgress?.({phase:'downloading',downloadedBytes:bytes,totalBytes,url:rawUrl})
  }
  return Buffer.concat(chunks,bytes)
}

export function classifyCommunityUrl(rawUrl){
  const trimmed=String(rawUrl??'').trim()
  const gh=GITHUB_REPO.exec(trimmed)
  if(gh){
    const owner=gh[1],repo=gh[2].replace(/\.git$/i,'')
    return {
      kind:'github-release',
      normalizedUrl:`https://github.com/${owner}/${repo}`,
      apiLatestUrl:`https://api.github.com/repos/${owner}/${repo}/releases/latest`,
      repositoryUrl:`https://github.com/${owner}/${repo}`,
      owner,
      repo,
    }
  }
  if(validHttpsUrl(trimmed)&&/\.json$/i.test(new URL(trimmed).pathname)){
    return {
      kind:'self-hosted-feed',
      normalizedUrl:trimmed,
    }
  }
  throw Error('仅支持 https://github.com/<owner>/<repo> 或 https://<域名>/.../latest.json 地址')
}

export function admitCommunityFeedMetadata(raw,fallbackSourceUrl){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid plugin feed JSON')
  const packageId=String(raw.packageId??'').trim()
  const version=String(raw.version??'').trim()
  const publisher=String(raw.publisher??'').trim()
  const signingKey=String(raw.signingKey??'').trim()
  const licenseType=raw.licenseType==='open-source'?'open-source':raw.licenseType==='proprietary'?'proprietary':null

  if(!packageId||packageId.length>120||RESERVED_ID.test(packageId))
    throw Error('reserved or invalid community packageId')
  if(!SEMVER.test(version))throw Error('invalid plugin version')
  if(!publisher||publisher.length>80||RESERVED_PUBLISHER.test(publisher)||RESERVED_TITLE.test(publisher))
    throw Error('reserved or invalid community publisher')
  if(!AUTHOR_KEY.test(signingKey))throw Error('invalid Ed25519 signingKey')
  if(!licenseType)throw Error('licenseType must be open-source or proprietary')

  const repositoryUrl=licenseType==='open-source'?String(raw.repositoryUrl??'').trim():null
  if(licenseType==='open-source'&&!validHttpsUrl(repositoryUrl))
    throw Error('开源插件必须提供合法的 https:// 源码仓库地址')

  const title=typeof raw.title==='object'&&raw.title
    ?String(raw.title.zh||raw.title.en||packageId).trim()
    :String(raw.title||packageId).trim()
  const summary=typeof raw.summary==='object'&&raw.summary
    ?String(raw.summary.zh||raw.summary.en||'').trim()
    :String(raw.summary||'').trim()
  const overviewRaw=typeof raw.overview==='object'&&raw.overview
    ?String(raw.overview.zh||raw.overview.en||'').trim()
    :String(raw.overview??raw.detail??'').trim()

  if(RESERVED_TITLE.test(title))throw Error('第三方插件名称不可冒用官方标识')

  const archiveUrl=String(raw.archive?.url??raw.archiveUrl??'').trim()
  const archiveSha256=String(raw.archive?.sha256??raw.packageSha256??'').trim()
  const signatureUrl=String(raw.signature?.url??raw.signatureUrl??(archiveUrl?archiveUrl+'.sig.json':'')).trim()

  if(!validHttpsUrl(archiveUrl)||!validHttpsUrl(signatureUrl))
    throw Error('invalid archive or signature https URL')
  if(archiveSha256&&!SHA256_RE.test(archiveSha256))
    throw Error('invalid archive sha256')

  return {
    packageId,
    version,
    publisher,
    signingKey,
    licenseType,
    license:licenseType==='open-source'?String(raw.license||'MIT').slice(0,32):null,
    repositoryUrl,
    category:String(raw.category||'plugin').slice(0,24),
    title:title.slice(0,80),
    summary:summary.slice(0,240),
    overview:overviewRaw.slice(0,OVERVIEW_CHAR_LIMIT),
    sourceUrl:fallbackSourceUrl,
    archiveUrl,
    expectedSha256:archiveSha256||null,
    signatureUrl,
  }
}

export function admitCommunityCatalog(bytes,expectedSchema=COMMUNITY_CATALOG_SCHEMA){
  if(!Buffer.isBuffer(bytes)||bytes.length>64*1024)throw Error('invalid community catalog length')
  const catalog=JSON.parse(bytes.toString('utf8'))
  if(catalog?.schema!==expectedSchema||!Array.isArray(catalog.entries)||catalog.entries.length>64)
    throw Error('invalid community catalog')
  const entries=new Map()
  for(const raw of catalog.entries){
    const source=classifyCommunityUrl(raw?.sourceUrl).normalizedUrl
    const item=admitCommunityFeedMetadata(raw,source)
    if(!item.expectedSha256||entries.has(item.packageId))throw Error('missing digest or duplicate community package')
    entries.set(item.packageId,Object.freeze({
      ...item,
      artifactKind:expectedSchema===COMMUNITY_SKIN_CATALOG_SCHEMA?'skin':'plugin',
    }))
  }
  if(expectedSchema===COMMUNITY_CATALOG_SCHEMA&&catalog.deepseekHarness!==undefined){
    for(const item of projectDeepSeekIndex(catalog.deepseekHarness)){
      if(entries.has(item.packageId))throw Error('duplicate DeepSeek Harness listing')
      entries.set(item.packageId,item)
    }
  }
  return entries
}

export function admitCommunitySkinCatalog(bytes){
  return admitCommunityCatalog(bytes,COMMUNITY_SKIN_CATALOG_SCHEMA)
}

// The adapter projects published index v1 data. An index is never an installation grant.
export function projectDeepSeekIndex(index){
  if(index?.format!==1||!Array.isArray(index.plugins)||index.plugins.length>128)
    throw Error('不支持此 DeepSeek Harness 插件索引')
  const names=new Set()
  const label=(value,max)=>{
    const text=typeof value==='string'?value:value?.zh??value?.en
    return typeof text==='string'?text.trim().slice(0,max):''
  }
  return index.plugins.map(row=>{
    const name=row?.name
    if(typeof name!=='string'||name.length>100||!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)||
      names.has(name)||!Array.isArray(row.versions)||!row.versions.length||row.versions.length>64)
      throw Error('DeepSeek Harness 索引包含无效或重复的包名')
    names.add(name)
    const seen=new Set()
    const versions=row.versions.map(item=>{
      const source=item?.source
      if(typeof item?.version!=='string'||item.version.length>80||!SEMVER.test(item.version)||seen.has(item.version)||
        (source?.type!=='npm'&&(source?.type!=='git'||!validHttpsUrl(source.url)||!/^[a-f0-9]{40}$/i.test(source.commit??''))))
        throw Error('DeepSeek Harness 索引包含无效的发行来源')
      seen.add(item.version)
      return item
    }).sort((a,b)=>compareVersions(b.version,a.version))
    const repo=validHttpsUrl(row.repository?.url)?row.repository.url:null
    return Object.freeze({packageId:'dsh:'+name,version:versions[0].version,title:label(row.title,80)||name,
      publisher:label(row.author,80)||name,summary:label(row.description,240),repositoryUrl:repo,
      sourceUrl:repo??(versions[0].source.type==='git'?versions[0].source.url:'https://www.npmjs.com/package/'+name),
      previewOnly:true,ecosystem:'deepseek-harness'})
  })
}

export async function acquireCommunityRelease(meta,signal,fetcher,onProgress=null){
  const archive=await downloadHttpsBounded(meta.archiveUrl,COMMUNITY_ARCHIVE_LIMIT,signal,fetcher,onProgress)
  const sigBytes=await downloadHttpsBounded(meta.signatureUrl,COMMUNITY_SIGNATURE_LIMIT,signal,fetcher)
  onProgress?.({phase:'verifying',downloadedBytes:archive.length,totalBytes:archive.length})
  return verifyArchiveAndBuildRecord({sourceUrl:meta.sourceUrl,archiveUrl:meta.archiveUrl,archive,sigBytes,expectedMeta:meta})
}

export async function acquireAndVerifyCommunityPlugin(rawSourceUrl,signal,fetcher=fetchCommunity,onProgress=null){
  const classified=classifyCommunityUrl(rawSourceUrl)
  let meta

  if(classified.kind==='self-hosted-feed'){
    const feedBytes=await downloadHttpsBounded(classified.normalizedUrl,COMMUNITY_FEED_LIMIT,signal,fetcher)
    const feedJson=JSON.parse(feedBytes.toString('utf8'))
    if(feedJson?.format===1)return {kind:'deepseek-index',entries:projectDeepSeekIndex(feedJson)}
    meta=admitCommunityFeedMetadata(feedJson,classified.normalizedUrl)
  }else{
    const releaseBytes=await downloadHttpsBounded(classified.apiLatestUrl,COMMUNITY_FEED_LIMIT*2,signal,fetcher)
    const release=JSON.parse(releaseBytes.toString('utf8'))
    if(!release||release.draft||!Array.isArray(release.assets))throw Error('未找到有效的 GitHub Release')
    const feedAsset=release.assets.find(a=>a?.name==='latest.json'||a?.name==='s17-feed.json')
    if(feedAsset&&validHttpsUrl(feedAsset.browser_download_url)){
      const feedBytes=await downloadHttpsBounded(feedAsset.browser_download_url,COMMUNITY_FEED_LIMIT,signal,fetcher)
      const feedJson=JSON.parse(feedBytes.toString('utf8'))
      meta=admitCommunityFeedMetadata({
        ...feedJson,
        licenseType:feedJson.licenseType??'open-source',
        repositoryUrl:feedJson.repositoryUrl??classified.repositoryUrl,
      },classified.normalizedUrl)
    }else{
      const pkgAsset=release.assets.find(a=>typeof a?.name==='string'&&a.name.endsWith('.s17plugin'))
      const sigAsset=pkgAsset&&release.assets.find(a=>a?.name===pkgAsset.name+'.sig.json')
      if(!pkgAsset||!sigAsset)throw Error('GitHub Release 缺少 .s17plugin 或 .sig.json 资产')
      const archive=await downloadHttpsBounded(pkgAsset.browser_download_url,COMMUNITY_ARCHIVE_LIMIT,signal,fetcher,onProgress)
      const sigBytes=await downloadHttpsBounded(sigAsset.browser_download_url,COMMUNITY_SIGNATURE_LIMIT,signal,fetcher)
      onProgress?.({phase:'verifying',downloadedBytes:archive.length,totalBytes:archive.length})
      return verifyArchiveAndBuildRecord({
        sourceUrl:classified.normalizedUrl,
        archiveUrl:pkgAsset.browser_download_url,
        archive,
        sigBytes,
        fallbackLicenseType:'open-source',
        fallbackLicense:release.license?.spdx_id||'Open Source',
        fallbackRepoUrl:classified.repositoryUrl,
        fallbackTitle:release.name||classified.repo,
        fallbackSummary:String(release.body||'').split('\n').find(line=>line.trim())||'GitHub Release 插件',
        fallbackOverview:String(release.body||'').trim(),
      })
    }
  }

  return acquireCommunityRelease(meta,signal,fetcher,onProgress)
}

function readSignedOverviewEntry(entries){
  const file=entries.find(e=>e.path==='PLUGIN.md')??entries.find(e=>e.path==='OVERVIEW.md')??entries.find(e=>e.path==='README.md')
  if(!file||file.data.length>OVERVIEW_FILE_BYTES)return ''
  return file.data.toString('utf8').replace(/\0/g,'').trim()
}

const DOC_FILES=new Set(['PLUGIN.md','OVERVIEW.md','README.md'])

function inspectCommunitySkinPayload(manifest,entries,archiveByteLength,fallbackDisplayName){
  const pkg=manifest.package
  const docs=entries.filter(entry=>DOC_FILES.has(entry.path))
  const validPureSkin=()=>hasPureSkinManifest(manifest)&&
    archiveByteLength<=SKIN_COMMUNITY_ARCHIVE_MAX_BYTES&&
    docs.length<=1&&(!docs.length||docs[0].data.length<=OVERVIEW_FILE_BYTES)
  const nonDocEntries=entries.filter(e=>!DOC_FILES.has(e.path))
  const wallpaperEntries=nonDocEntries.filter(e=>isSkinWallpaperPath(e.path))
  const coreEntries=nonDocEntries.filter(e=>!isSkinWallpaperPath(e.path))
  const hasSkinAsset=coreEntries.some(e=>e.path===AUTHOR_SKIN_ENTRY)

  if(hasSkinAsset){
    if(!validPureSkin()||coreEntries.length!==1)
      throw Error('皮肤包不可携带可执行脚本、额外文件或申请任何系统权限')
    const skin=verifyCommunitySkinAsset(coreEntries[0].data,pkg.version,wallpaperEntries)
    return {isSkin:true,skinName:skin.name,skinDefinition:skin}
  }

  const frontendEntry=coreEntries.find(e=>e.path===AUTHOR_FRONTEND_FILE)
  const contributionEntry=coreEntries.find(e=>e.path===AUTHOR_CONTRIBUTION_FILE)
  if(frontendEntry&&contributionEntry&&coreEntries.length===2){
    if(frontendEntry.data.length<=16*1024){
      let frontendText='',parsedFrontend=null
      try{
        frontendText=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(frontendEntry.data)
        parsedFrontend=JSON.parse(frontendText)
      }catch{}
      if(parsedFrontend&&frontendText===canonicalJson(parsedFrontend)+'\n'&&
        admitAuthorFrontend(parsedFrontend)&&
        parsedFrontend.views.length===0&&
        parsedFrontend.actions.length===0&&
        parsedFrontend.forms.length===0&&
        parsedFrontend.declarations.length===1&&
        parsedFrontend.declarations[0].kind==='skin'){
        if(!validPureSkin())throw Error('皮肤包的权限、组件、依赖或说明文件超出纯皮肤规范')
        const decl=parsedFrontend.declarations[0]
        const admitted=admitAuthorContributions(
          contributionEntry.data,
          {packageId:pkg.packageId,requestedPermissions:[]},
          (address,scope,row)=>address.family==='declaration'&&address.point==='skin'&&
            scope==='user'&&row.id===decl.id&&row.required&&row.permissions.length===0,
        )
        if(admitted.status!=='supported'||admitted.contributions.length!==1||admitted.optionalUnavailable.length)
          throw Error('皮肤包的贡献声明（host-contributions.v1.json）无效或与皮肤标识不匹配')
        const baseSkin=admitFrontendSkinTokens(decl.id,fallbackDisplayName||pkg.packageId,decl.data.tokens,decl.data.style)
        const wallpapers=resolveSkinWallpaperAssets(baseSkin,wallpaperEntries)
        const skin=wallpapers?Object.freeze({...baseSkin,wallpapers}):baseSkin
        return {isSkin:true,skinName:skin.name,skinDefinition:skin}
      }
    }
  }

  return {isSkin:false,skinName:null,skinDefinition:null}
}

function verifyArchiveAndBuildRecord({
  sourceUrl,
  archiveUrl,
  archive,
  sigBytes,
  expectedMeta=null,
  fallbackLicenseType='proprietary',
  fallbackLicense=null,
  fallbackRepoUrl=null,
  fallbackTitle='',
  fallbackSummary='',
  fallbackOverview='',
}){
  const parsed=verifyArchive(archive)
  if(!parsed.ok)throw Error('插件包校验失败：'+(parsed.code||'archive.invalid'))
  const signed=JSON.parse(sigBytes.toString('utf8'))
  const {manifest,archiveSha256,manifestSha256}=parsed
  const signingKey=manifest.publisher.signingKey

  if(RESERVED_ID.test(manifest.package.packageId))
    throw Error('第三方插件不可使用官方保留包名前缀 (reserved packageId)')
  if(RESERVED_PUBLISHER.test(manifest.publisher.id)||RESERVED_PUBLISHER.test(manifest.publisher.name||'')||
    RESERVED_TITLE.test(manifest.publisher.name||''))
    throw Error('第三方插件不可冒用官方保留发布者标识 (reserved publisher)')
  if(expectedMeta){
    if(expectedMeta.packageId!==manifest.package.packageId||expectedMeta.version!==manifest.package.version||
      expectedMeta.publisher!==manifest.publisher.id)
      throw Error('清单包身份与插件包不一致')
    if(expectedMeta.signingKey!==signingKey)
      throw Error('清单公钥与插件包签名公钥不一致')
    if(expectedMeta.expectedSha256&&expectedMeta.expectedSha256!==archiveSha256)
      throw Error('插件包 SHA-256 摘要不匹配')
  }

  if(!verifySignedStatement(signed,signingKey).ok)
    throw Error('作者 Ed25519 签名验证失败')
  const st=signed.statement??{}
  if(st.schema!=='s17.release-statement/0-candidate'||st.publisher!==manifest.publisher.id||st.packageId!==manifest.package.packageId||
    st.version!==manifest.package.version||
    st.archiveSha256!==archiveSha256||
    st.manifestSha256!==manifestSha256)
    throw Error('签名声明与插件包内容不一致')

  if(manifest.compatibility.hostContract.min>1||manifest.compatibility.hostContract.max<1)
    throw Error('插件与当前宿主接口版本不兼容')

  const licenseType=expectedMeta?.licenseType??fallbackLicenseType
  const repositoryUrl=licenseType==='open-source'?(expectedMeta?.repositoryUrl??fallbackRepoUrl):null
  if(licenseType==='open-source'&&!validHttpsUrl(repositoryUrl))
    throw Error('开源插件缺少合法源码仓库地址')

  const title=String(expectedMeta?.title||fallbackTitle||manifest.package.packageId).trim().slice(0,80)
  if(RESERVED_TITLE.test(title))throw Error('第三方插件名称不可含官方标识')
  const summary=String(expectedMeta?.summary||fallbackSummary||`${manifest.publisher.name||manifest.publisher.id} 提供的插件`).trim().slice(0,240)
  const signedOverview=readSignedOverviewEntry(parsed.entries)
  const overview=String(signedOverview||expectedMeta?.overview||fallbackOverview||'').trim().slice(0,OVERVIEW_CHAR_LIMIT)
  const permissions=effectivePermissions(manifest.package)
  const skinCheck=inspectCommunitySkinPayload(manifest,parsed.entries,archive.length,title)
  const artifactKind=skinCheck.isSkin?'skin':'plugin'
  const primaryKind=skinCheck.isSkin?'主题外观':(manifest.package.components[0]?.kind||'plugin')

  return {
    artifactKind,
    ...(skinCheck.skinDefinition?{skinDefinition:skinCheck.skinDefinition}:{}),
    packageId:manifest.package.packageId,
    version:manifest.package.version,
    publisher:manifest.publisher.id,
    publisherName:manifest.publisher.name||manifest.publisher.id,
    signingKey,
    licenseType,
    license:licenseType==='open-source'?(expectedMeta?.license||fallbackLicense||'Open Source'):null,
    repositoryUrl,
    category:skinCheck.isSkin?'主题外观':(expectedMeta?.category||primaryKind),
    title:skinCheck.skinName&&!expectedMeta?.title&&!fallbackTitle?skinCheck.skinName:title,
    summary,
    ...(overview?{overview}:{}),
    requestedPermissions:permissions,
    sourceUrl,
    archiveUrl,
    sha256:archiveSha256,
    envelope:{archive,signature:sigBytes,
      manifest,
      entries:parsed.entries,
      contributionBytes:parsed.entries.find(entry=>entry.path===AUTHOR_CONTRIBUTION_FILE)?.data,
      viewBytes:parsed.entries.find(entry=>entry.path===AUTHOR_VIEW_FILE)?.data,
      searchBytes:parsed.entries.find(entry=>entry.path===AUTHOR_SEARCH_FILE)?.data,
      frontendBytes:parsed.entries.find(entry=>entry.path===AUTHOR_FRONTEND_FILE)?.data,
      runtimeBytes:parsed.entries.find(entry=>entry.path===AUTHOR_RUNTIME_FILE)?.data},
  }
}

export function verifyStoredCommunityArchive(record,archive){
  const signature=typeof record.archiveSignature==='string'&&record.archiveSignature.length<=12*1024
    ?Buffer.from(record.archiveSignature,'base64'):null
  if(!signature?.length||signature.length>COMMUNITY_SIGNATURE_LIMIT)throw Error('缺少已保存的作者签名')
  const verified=verifyArchiveAndBuildRecord({archive,sigBytes:signature,sourceUrl:record.sourceUrl,expectedMeta:{
    ...record,expectedSha256:record.sha256,
  }})
  if((record.delivery===COMMUNITY_SKIN)!==(verified.artifactKind==='skin'))throw Error('已签名包与安装分类不一致')
  return verified
}
