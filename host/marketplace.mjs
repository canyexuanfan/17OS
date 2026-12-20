import {randomUUID} from 'node:crypto'
import {compareVersions} from '../plugins/sdk/semver.mjs'
import {MARKETPLACE,CATALOG_LIMIT,MARKETPLACE_ARCHIVE_LIMIT,OFFICIAL_PLUGIN_ARCHIVE_LIMIT,
  acquireMarketplace,acquireOfficialPlugin,admitCatalog,admitMarketplace,admitOfficialPluginArchive,
  fetchVerifiedCatalog,resolveCatalogUrls} from '../plugins/marketplace/catalog.mjs'
import {acquireAndVerifyCommunityPlugin,acquireCommunityRelease,verifyStoredCommunityArchive} from '../plugins/marketplace/community-feed.mjs'
import {assertAuthorCompatibility,inspectAuthorPackage,AUTHOR_DECLARATION,AUTHOR_RUNTIME_ARCHIVE_BYTES,
  AUTHOR_RUNTIME_DELIVERY,AUTHOR_RUNTIME_PACKAGES,AUTHOR_VIEW_PACKAGES} from './plugin-interface.mjs'
import {AUTHOR_VIEW_ARCHIVE_BYTES} from '../plugins/sdk/author-contribution.mjs'
import {OFFICIAL_PLUGIN,OFFICIAL_SKIN,COMMUNITY_SKIN,isAuthorSkin} from '../plugins/marketplace/author-market-release.mjs'
import {acquireSkinRelease,readInstalledSkin} from '../plugins/marketplace/skin-release.mjs'
import {installedDockContributions} from './dock-contributions.mjs'
import {AUTHOR_SETTINGS_BYTES,validateAuthorSettings} from '../plugins/sdk/author-frontend.mjs'
import {isDarkPalette,SKIN_ARCHIVE_MAX_BYTES,SKIN_COMMUNITY_ARCHIVE_MAX_BYTES} from '../plugins/sdk/skin-contract.mjs'
import {canonicalJson,sha256} from '../plugins/sdk/sign.mjs'
import {PagedDirectory} from '../plugins/marketplace/paged-directory.mjs'

const skinReference=(publisher,signingKey,packageId,id)=>'skin:'+sha256(canonicalJson([publisher,signingKey,packageId,id]))
const admitSkinCatalog=(bytes,source,now)=>{
  const catalog=admitCatalog(bytes,source,now)
  if([...catalog.entries.values()].some(row=>!isAuthorSkin(row.packageId)))throw Error('skin directory contains a plugin')
  return catalog
}
const catalogWitness=({sequence,hash})=>({sequence,hash})
const matchesWatermark=(catalog,watermark)=>Boolean(catalog&&watermark&&
  catalog.sequence===watermark.sequence&&catalog.hash===watermark.hash)
const acceptsWatermark=(catalog,watermark)=>!watermark||catalog.sequence>watermark.sequence||
  matchesWatermark(catalog,watermark)

const isDeliveredPluginRecord=record=>record?.delivery===AUTHOR_DECLARATION||
  record?.delivery===AUTHOR_RUNTIME_DELIVERY||record?.delivery===OFFICIAL_PLUGIN

function publicCommunityEntry({archiveSignature,catalog,catalogDigest,previous,uiActivation,uiSettings,...entry}){
  return previous?{...entry,previousVersion:previous.version}:entry
}

function publicProjection(row,entry){
  const lease=entry.uiActivation?{digest:entry.sha256,activation:entry.uiActivation}:undefined
  const rawMetaCat=entry.category||''
  const rawPkgTitle=entry.title||row.title||''
  const rawPkgSummary=typeof entry.summary==='string'?entry.summary.trim().slice(0,220):''
  const withCat=obj=>({
    ...obj,
    ...(rawMetaCat?{category:rawMetaCat}:{}),
    ...(rawPkgTitle?{packageTitle:rawPkgTitle}:{}),
    ...(rawPkgSummary?{packageSummary:rawPkgSummary}:{}),
  })
  if(row.kind==='action'){
    if(!lease)return
    const {effect,...action}=row
    return {...action,lease}
  }
  if(row.kind==='service'||row.kind==='skin'||row.kind==='runtime-capability'||
    row.kind==='artifact'||row.kind==='open-file'||
    row.kind==='layout-grant')return
  if(row.delivery===AUTHOR_RUNTIME_DELIVERY){
    return lease?withCat({...row,lease}):undefined
  }
  if(row.kind==='composer')return lease?{...row,lease}:undefined
  if(row.form||row.actions?.length){
    if(lease)return withCat({...row,lease})
    const {form,actions,...text}=row
    return withCat(text)
  }
  return row.kind==='settings'?withCat(row):row
}

function currentSettings(entry,form){
  const stored=entry.uiSettings&&Object.hasOwn(entry.uiSettings,form.id)?entry.uiSettings[form.id]:undefined
  const valid=stored?.version===form.version?validateAuthorSettings(form.fields,stored.values):undefined
  const values=valid?.status==='valid'?valid.values:Object.fromEntries(form.fields.map(field=>[field.id,field.default]))
  return {revision:stored?.revision??0,values}
}

const legacyMarketVersion=version=>version==='1.0.0'||version==='2.0.0'
const marketInterfaceVersion=version=>!legacyMarketVersion(version)&&compareVersions(version,'0.2.0')>=0
const migrationMarketVersion=version=>typeof version==='string'&&/^0\.2\.[0-9]+$/.test(version)
const marketRecordDigests=state=>[state.active,state.previous]
  .flatMap(record=>[record?.archiveDigest,record?.catalogDigest]).filter(Boolean)
const marketSummary=verified=>verified?{version:verified.version,sha256:verified.sha256,search:verified.search}:null

function projectOfficialRelease(id,row){
  const meta=row.meta??{}
  const isSkin=isAuthorSkin(row.packageId)
  return {
    id,
    packageId:row.packageId,
    version:row.version,
    publisher:row.authorPublisher,
    signingKey:row.signingKey,
    packageSha256:row.packageSha256,
    sourceUrl:row.source,
    supported:row.packageId===MARKETPLACE?marketInterfaceVersion(row.version):true,
    title:meta.title||row.packageId,
    summary:meta.summary??(isSkin?'十七°OS 官方设计的界面配色主题包，零系统权限即可安全切换。':'十七°OS 官方发布与维护的功能扩展插件。'),
    overview:meta.overview??'',
    licenseType:meta.licenseType??'proprietary',
    license:meta.license??null,
    repositoryUrl:meta.repositoryUrl??null,
    category:meta.category??(isSkin?'主题外观':'官方插件'),
    requestedPermissions:meta.requestedPermissions??[],
  }
}

export class Marketplace {
  #paged
  #catalog
  #skinCatalog
  #plan
  #busy=false
  #serviceBusy=false
  #view=0
  #directory
  #skinDirectory
  #inspectedCache=new Map()
  #catalogProofCache=new Map()
  #catalogProofTimer=null
  #downloadCtrl=null
  #beginDownloadSignal(){
    this.#downloadCtrl?.abort()
    this.#downloadCtrl=new AbortController()
    return this.#downloadCtrl.signal
  }
  constructor({store,source,skinSource=null,fetcher,archives,marketArchives,communityCatalog=new Map(),communitySkinCatalog=new Map(),
    catalogCache=null,skinCatalogCache=null,onDownloadProgress=null,now=Date.now}){
    this.store=store
    this.source=source
    this.#paged=new PagedDirectory({source,fetcher,now})
    this.skinSource=skinSource
    this.fetcher=fetcher
    this.communityCatalog=communityCatalog
    this.communitySkinCatalog=communitySkinCatalog
    this.catalogCache=catalogCache
    this.skinCatalogCache=skinCatalogCache
    this.archives=archives
    this.marketArchives=marketArchives
    this.onDownloadProgress=typeof onDownloadProgress==='function'?onDownloadProgress:null
    this.now=now
  }
  #progressReporter(scope,packageId,version=null){
    if(!this.onDownloadProgress)return null
    const startedAt=Date.now()
    let lastEmitAt=0
    return (ev={})=>{
      try{
        const nowMs=Date.now()
        const phase=ev.phase||'downloading'
        const done=Math.max(0,Number(ev.downloadedBytes)||0)
        const total=Math.max(0,Number(ev.totalBytes)||0)
        const isEdge=phase!=='downloading'||done===0||(total>0&&done>=total)
        if(!isEdge&&nowMs-lastEmitAt<90)return
        lastEmitAt=nowMs
        const elapsedMs=Math.max(1,nowMs-startedAt)
        const speedBps=elapsedMs>=80&&done>0?Math.round((done*1000)/elapsedMs):0
        const percent=total>0?Math.min(100,Math.round((done/total)*100)):null
        this.onDownloadProgress({
          scope,
          packageId,
          version,
          phase,
          downloadedBytes:done,
          totalBytes:total,
          percent,
          speedBps,
        })
      }catch{}
    }
  }
  async #installedWitness(record){
    if(!record)return null
    const {catalog,archive,catalogDigest,archiveDigest,signature,installedAt,releaseId}=record
    if(!Number.isSafeInteger(installedAt)||installedAt>this.now())throw Error('invalid installation witness')
    const catalogBytes=catalogDigest?await this.marketArchives.read(catalogDigest,CATALOG_LIMIT):Buffer.from(catalog,'base64')
    const proof=admitCatalog(catalogBytes,this.source,installedAt)
    const release=proof.entries.get(releaseId)
    if(!release||archiveDigest&&archiveDigest!==release.packageSha256)throw Error('installed release is not signed')
    const archiveBytes=archiveDigest?await this.marketArchives.read(archiveDigest,MARKETPLACE_ARCHIVE_LIMIT):Buffer.from(archive,'base64')
    return {...admitMarketplace(release,archiveBytes,Buffer.from(signature,'base64')),release}
  }
  async resolveMarketUi(live=()=>true){
    const state=await this.store.read()
    if(!state.enabled||!state.active)return null
    const verified=await this.#installedWitness(state.active)
    if(!verified?.uiFiles||!live()||(await this.store.read()).revision!==state.revision||!live())return null
    return verified
  }
  #communityDirectory(){
    return this.#directory??=Promise.resolve().then(()=>typeof this.communityCatalog==='function'
      ?this.communityCatalog():this.communityCatalog).catch(()=>null)
  }
  #communitySkinDirectory(){
    return this.#skinDirectory??=Promise.resolve().then(()=>typeof this.communitySkinCatalog==='function'
      ?this.communitySkinCatalog():this.communitySkinCatalog).catch(()=>null)
  }
  async #verifiedCachedReleases(state){
    if(this.#catalog&&this.now()<this.#catalog.expires&&
      (!state.watermark||(this.#catalog.sequence===state.watermark.sequence&&this.#catalog.hash===state.watermark.hash))){
      return [...this.#catalog.entries].map(([id,row])=>projectOfficialRelease(id,row))
    }
    if(!this.catalogCache)return undefined
    try{
      const bytes=await this.catalogCache.read()
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>CATALOG_LIMIT)return undefined
      const signed=admitCatalog(bytes,this.source,this.now())
      const wm=state.watermark
      if(wm&&(signed.sequence<wm.sequence||(signed.sequence===wm.sequence&&signed.hash!==wm.hash)))return undefined
      this.#catalog=signed
      return [...signed.entries].map(([id,row])=>projectOfficialRelease(id,row))
    }catch{
      return undefined
    }
  }
  async #verifiedCachedSkinReleases(watermark){
    if(!watermark)return undefined
    if(matchesWatermark(this.#skinCatalog,watermark)&&this.now()<this.#skinCatalog.expires){
      return [...this.#skinCatalog.entries].filter(([,row])=>isAuthorSkin(row.packageId))
        .map(([id,row])=>projectOfficialRelease(id,row))
    }
    if(!this.skinSource||!this.skinCatalogCache)return undefined
    try{
      const bytes=await this.skinCatalogCache.read()
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>CATALOG_LIMIT)return undefined
      const signed=admitSkinCatalog(bytes,this.skinSource,this.now())
      if(!matchesWatermark(signed,watermark))return undefined
      this.#skinCatalog=signed
      return [...signed.entries].filter(([,row])=>isAuthorSkin(row.packageId))
        .map(([id,row])=>projectOfficialRelease(id,row))
    }catch{
      return undefined
    }
  }
  async status(includeDirectory=false){
    const state=await this.store.read()
    const [verified,previousWitness]=await Promise.all([
      this.#installedWitness(state.active),this.#installedWitness(state.previous),
    ])
    const installed=marketSummary(verified),previous=marketSummary(previousWitness)
    const directory=includeDirectory?await this.#communityDirectory():undefined
    const skinDirectory=includeDirectory?await this.#communitySkinDirectory():undefined
    const cachedReleases=includeDirectory?await this.#verifiedCachedReleases(state):undefined
    const cachedSkinReleases=includeDirectory?await this.#verifiedCachedSkinReleases(state.watermark?.skin):undefined
    const plugins=state.community??[]
    const skins=await this.#publicSkins(plugins.filter(row=>row.delivery===OFFICIAL_SKIN))
    return {revision:state.revision,enabled:state.enabled,installed,previous,marketUiAvailable:Boolean(verified?.uiFiles),
      search:state.enabled&&installed?.search===true,
      skins,
      officialPlugins:plugins.filter(row=>row.delivery===OFFICIAL_PLUGIN).map(publicCommunityEntry),
      community:plugins.filter(row=>row.delivery!==OFFICIAL_SKIN&&row.delivery!==COMMUNITY_SKIN).map(publicCommunityEntry),
      communitySkins:plugins.filter(row=>row.delivery===COMMUNITY_SKIN).map(publicCommunityEntry),
      ...(includeDirectory?{
        communityCatalog:[...(directory?.values()??[])],
        communityCatalogUnavailable:directory===null,
        communitySkinCatalog:[...(skinDirectory?.values()??[])],
        communitySkinCatalogUnavailable:skinDirectory===null,
        ...(cachedReleases?{cachedReleases}:{}),
        ...(state.watermark?.skin?{cachedSkinReleases:cachedSkinReleases??[]}:{})
      }:{})}
  }
  async #readOfficialSkinWitness(record){
    let archiveBytes=null,catalogBytes=null
    if(record?.sha256||record?.catalogDigest){
      if(!this.archives)throw Error('皮肤签名档案库不可用')
      if(record.sha256)archiveBytes=await this.archives.read(record.sha256,SKIN_ARCHIVE_MAX_BYTES)
      if(record.catalogDigest)catalogBytes=await this.archives.read(record.catalogDigest,CATALOG_LIMIT)
    }
    try{return readInstalledSkin(record,this.source,this.now(),archiveBytes,catalogBytes)}
    catch(err){
      if(this.skinSource)return readInstalledSkin(record,this.skinSource,this.now(),archiveBytes,catalogBytes)
      throw err
    }
  }
  async #publicSkins(records){
    const skins=[]
    for(const record of records){
      try{
        const {release,skin}=await this.#readOfficialSkinWitness(record)
        const meta=projectOfficialRelease(record.releaseId,release)
        let previousVersion
        if(record.previous){
          try{previousVersion=(await this.#readOfficialSkinWitness(record.previous)).release.version}
          catch{/* Keep the verified current skin available. */}
        }
        skins.push({...meta,title:skin.name,enabled:record.enabled,previousVersion})
      }catch{/* A stale or corrupt witness cannot publish a skin. */}
    }
    return skins
  }
  async verifiedSkins(live=()=>true){
    const state=await this.store.read()
    const records=state.community??[]
    const out=[]
    for(const record of records){
      if(!live())return {revision:state.revision,settled:false,skins:[]}
      if(!record.enabled)continue
      if(record.delivery===OFFICIAL_SKIN){
        try{
          const {release,skin}=await this.#readOfficialSkinWitness(record)
          const defaultScheme=record.packageId.endsWith('.night')||
            (isDarkPalette(skin.light)&&isDarkPalette(skin.dark))?'dark':'light'
          out.push({
            packageId:record.packageId,
            version:release.version,
            publisher:'shiqi',
            scope:'official',
            ref:skinReference(release.authorPublisher,release.signingKey,release.packageId,skin.id),
            id:skin.id,
            title:skin.name,
            defaultScheme,
            light:skin.light,
            dark:skin.dark,
            ...(skin.style?{style:skin.style}:{}),
            ...(skin.wallpapers?{wallpapers:skin.wallpapers}:{}),
          })
        }catch{/* Corrupt or expired witness cannot supply an active skin. */}
      }else if(record.delivery===COMMUNITY_SKIN&&this.archives){
        try{
          const archive=await this.archives.read(record.sha256,SKIN_COMMUNITY_ARCHIVE_MAX_BYTES)
          const verified=verifyStoredCommunityArchive(record,archive)
          const skin=verified.skinDefinition
          if(skin){
            const defaultScheme=isDarkPalette(skin.light)&&isDarkPalette(skin.dark)?'dark':'light'
            out.push({
              packageId:record.packageId,
              version:record.version,
              publisher:record.publisherName||record.publisher,
              scope:'community',
              ref:skinReference(verified.publisher,verified.signingKey,verified.packageId,skin.id),
              id:skin.id,
              title:record.title||skin.name,
              defaultScheme,
              light:skin.light,
              dark:skin.dark,
              ...(skin.style?{style:skin.style}:{}),
              ...(skin.wallpapers?{wallpapers:skin.wallpapers}:{}),
            })
          }
        }catch{/* Tampered or unreadable community skin is automatically withdrawn. */}
      }else if(isDeliveredPluginRecord(record)&&this.archives){
        try{
          const rows=await this.#authorProjection(record)
          for(const row of rows){
            if(row.kind!=='skin')continue
            const defaultScheme=isDarkPalette(row.light)&&isDarkPalette(row.dark)?'dark':'light'
            out.push({
              packageId:record.packageId,
              version:record.version,
              publisher:record.publisherName||record.publisher,
              scope:record.delivery===OFFICIAL_PLUGIN?'official':'community',
              ref:skinReference(record.publisher,record.signingKey,record.packageId,row.id),
              id:row.id,
              title:record.title||row.title,
              defaultScheme,
              light:row.light,
              dark:row.dark,
              ...(row.style?{style:row.style}:{}),
              ...(row.wallpapers?{wallpapers:row.wallpapers}:{}),
            })
          }
        }catch{/* Invalid author declaration is automatically withdrawn. */}
      }
    }
    const current=await this.store.read()
    if(!live()||current.revision!==state.revision)return {revision:current.revision,settled:false,skins:[]}
    return {revision:state.revision,settled:true,skins:out}
  }
  async dockContributions(live=()=>true,initial=null){
    for(let attempt=0;attempt<4;attempt++){
      const state=attempt===0&&initial?initial:await this.store.read()
      const verified=await this.#installedWitness(state.active).catch(()=>null)
      const entries=installedDockContributions({installed:verified?.uiFiles?marketSummary(verified):null,enabled:state.enabled})
        .map(panel=>({...panel,dockable:false,surface:'market'}))
      const authors=[...(state.community??[])].reverse()
        .filter(row=>row.enabled&&isDeliveredPluginRecord(row))
        .slice(0,AUTHOR_VIEW_PACKAGES+AUTHOR_RUNTIME_PACKAGES+64)
      for(const entry of authors){
        if(!live())return []
        try{
          const declared=await this.#authorProjection(entry)
          const priority=declared.some(row=>row.kind==='composer')?0:
            declared.some(row=>row.kind==='runtime-capability'&&row.capability==='service:runner')?1:2
          for(const row of declared){
            const panel=publicProjection(row,entry)
            if(!panel)continue
            if(!panel.kind||panel.kind==='panel')entries.push({...panel,dockable:true,dockPriority:priority})
            else entries.push(panel)
          }
        }catch{/* An unavailable author projection does not withdraw other packages. */}
      }
      // Even an empty prefetched state can predate an install or revocation.
      if(!initial&&!authors.length&&!verified)return entries
      if(!live())return []
      const after=await this.store.read()
      if(!live())return []
      if(after.revision===state.revision)return entries
    }
    return []
  }
  #scheduleCatalogProofClear(){
    clearTimeout(this.#catalogProofTimer)
    this.#catalogProofTimer=setTimeout(()=>{
      this.#catalogProofTimer=null
      this.#catalogProofCache.clear()
      try{globalThis.gc?.()}catch{}
    },8000)
    this.#catalogProofTimer?.unref?.()
  }
  async #admitStoredOfficialCatalog(entry){
    const hasDigest=typeof entry.catalogDigest==='string'
    if(hasDigest){
      const hit=this.#catalogProofCache.get(entry.catalogDigest)
      if(hit&&entry.installedAt<hit.expires){
        this.#scheduleCatalogProofClear()
        return hit
      }
    }
    const catalogBytes=hasDigest
      ?await this.archives.read(entry.catalogDigest,CATALOG_LIMIT)
      :Buffer.from(entry.catalog,'base64')
    const proof=admitCatalog(catalogBytes,this.source,entry.installedAt)
    if(hasDigest){
      if(this.#catalogProofCache.size>=4){
        const oldest=this.#catalogProofCache.keys().next().value
        if(oldest!==undefined)this.#catalogProofCache.delete(oldest)
      }
      this.#catalogProofCache.set(entry.catalogDigest,proof)
      this.#scheduleCatalogProofClear()
    }
    return proof
  }
  async #inspectStoredPlugin(entry,{includeEntries=false}={}){
    if(!this.archives)throw Error('插件签名档案库不可用')
    const byteBudget=entry.delivery===AUTHOR_DECLARATION?AUTHOR_VIEW_ARCHIVE_BYTES:
      entry.delivery===OFFICIAL_PLUGIN?OFFICIAL_PLUGIN_ARCHIVE_LIMIT:AUTHOR_RUNTIME_ARCHIVE_BYTES
    const canMemo=typeof this.archives.statKey==='function'&&typeof entry.sha256==='string'&&
      (entry.delivery!==OFFICIAL_PLUGIN||typeof entry.catalogDigest==='string')
    let memoKey=null
    if(canMemo){
      const archStat=await this.archives.statKey(entry.sha256,byteBudget).catch(()=>null)
      const catStat=entry.delivery===OFFICIAL_PLUGIN
        ?await this.archives.statKey(entry.catalogDigest,CATALOG_LIMIT).catch(()=>null)
        :'inline'
      if(archStat&&catStat){
        memoKey=[
          entry.delivery,
          entry.packageId,
          entry.version,
          entry.releaseId||'',
          entry.signingKey||'',
          entry.installedAt||0,
          entry.sha256,
          entry.catalogDigest||'',
          entry.archiveSignature||'',
          archStat,
          catStat,
        ].join('|')
        const cached=this.#inspectedCache.get(memoKey)
        if(cached&&!includeEntries)return cached
      }
    }
    const archive=await this.archives.read(entry.sha256,byteBudget)
    let verified
    if(entry.delivery===OFFICIAL_PLUGIN){
      if((typeof entry.catalogDigest!=='string'&&typeof entry.catalog!=='string')||typeof entry.archiveSignature!=='string'||
        !Number.isSafeInteger(entry.installedAt)||entry.installedAt>this.now())
        throw Error('invalid official plugin witness')
      const proof=await this.#admitStoredOfficialCatalog(entry)
      const release=proof.entries.get(entry.releaseId)
      if(!release||release.packageSha256!==entry.sha256)throw Error('installed official plugin is not signed')
      verified=admitOfficialPluginArchive(release,archive,Buffer.from(entry.archiveSignature,'base64'))
    }else{
      verified=verifyStoredCommunityArchive(entry,archive)
    }
    const inspected=inspectAuthorPackage(verified)
    const workerPath=inspected.runtime?.worker?.entry
    const workerEntry=workerPath?verified.envelope?.entries?.find(e=>e.path===workerPath):null
    const lightVerified={
      packageId:verified.packageId,
      version:verified.version,
      publisher:verified.publisher,
      publisherName:verified.publisherName,
      signingKey:verified.signingKey,
      requestedPermissions:verified.requestedPermissions,
      sha256:verified.sha256,
      workerEntrySha256:workerEntry?sha256(workerEntry.data):null,
    }
    const cachedOut={verified:lightVerified,contributions:inspected.contributions,runtime:inspected.runtime}
    if(memoKey){
      if(!this.#inspectedCache.has(memoKey)&&this.#inspectedCache.size>=128){
        const oldest=this.#inspectedCache.keys().next().value
        if(oldest!==undefined)this.#inspectedCache.delete(oldest)
      }
      this.#inspectedCache.set(memoKey,cachedOut)
    }
    return includeEntries
      ?{verified:{...lightVerified,entries:verified.envelope.entries},contributions:inspected.contributions,runtime:inspected.runtime}
      :cachedOut
  }
  async #authorProjection(entry){
    return (await this.#inspectStoredPlugin(entry)).contributions
  }
  async activeRuntimeSnapshots(){
    const state=await this.store.read()
    const map=new Map()
    for(const row of state.community??[]){
      if(row.enabled&&(row.delivery===AUTHOR_RUNTIME_DELIVERY||row.delivery===OFFICIAL_PLUGIN)&&row.sha256&&row.uiActivation){
        map.set(row.packageId,{
          packageId:row.packageId,
          version:row.version,
          sha256:row.sha256,
          activation:row.uiActivation,
          publisher:row.publisher,
          signingKey:row.signingKey,
          revision:state.revision,
        })
      }
    }
    return {revision:state.revision,packages:map}
  }
  async resolveRuntimePackage(packageId,live=()=>true,{includeEntries=true}={}){
    for(let attempt=0;attempt<4;attempt++){
      const state=await this.store.read()
      const entry=state.community?.find(row=>row.packageId===packageId&&row.enabled&&
        (row.delivery===AUTHOR_RUNTIME_DELIVERY||row.delivery===OFFICIAL_PLUGIN))
      if(!entry||!entry.uiActivation)return null
      const {verified,contributions,runtime}=await this.#inspectStoredPlugin(entry,{includeEntries})
      if(!runtime||!live())return null
      const after=await this.store.read()
      if(!live())return null
      if(after.revision===state.revision){
        return {
          revision:state.revision,
          packageId:entry.packageId,
          version:entry.version,
          title:entry.title||entry.packageId,
          publisher:verified.publisher,
          signingKey:verified.signingKey,
          sha256:entry.sha256,
          activation:entry.uiActivation,
          requestedPermissions:verified.requestedPermissions,
          workerEntrySha256:verified.workerEntrySha256??null,
          entries:includeEntries?(verified.entries??[]):[],
          contributions,
          runtime,
        }
      }
    }
    return null
  }
  async listRuntimeProviders(capability,live=()=>true){
    for(let attempt=0;attempt<4;attempt++){
      const state=await this.store.read()
      const candidates=(state.community??[]).filter(row=>row.enabled&&
        (row.delivery===AUTHOR_RUNTIME_DELIVERY||row.delivery===OFFICIAL_PLUGIN))
      const providers=[]
      for(const entry of candidates){
        if(!live())return []
        try{
          const {verified,contributions,runtime}=await this.#inspectStoredPlugin(entry)
          if(!runtime?.worker)continue
          for(const item of contributions){
            if(item.kind==='runtime-capability'&&item.capability===capability){
              providers.push({
                packageId:entry.packageId,
                version:entry.version,
                publisher:verified.publisher,
                title:entry.title||entry.packageId,
                contributionId:item.id,
                capability:item.capability,
                scope:item.scope,
                methods:[...item.methods],
              })
            }
          }
        }catch{/* Withdrawn or unreadable package never advertises runtime capabilities. */}
      }
      if(!candidates.length)return providers
      const after=await this.store.read()
      if(after.revision===state.revision)return providers
      if(!live())return []
    }
    return []
  }
  async #frontendGrant(binding,kind,live){
    const view=this.#view
    const state=await this.store.read()
    const entry=state.community?.find(row=>row.enabled&&isDeliveredPluginRecord(row)&&
      row.sha256===binding.digest&&row.uiActivation===binding.activation)
    if(!entry)throw Error('plugin frontend grant unavailable')
    const projection=await this.#authorProjection(entry)
    const record=projection.find(row=>row.kind===kind&&
      (kind==='action'?row.id===binding.id:row.form&&row.panelId===binding.id))
    const current=()=>live()&&view===this.#view
    if(!record||!current()||(await this.store.read()).revision!==state.revision||!current())
      throw Error('plugin frontend grant unavailable')
    return {entry,state,record,current}
  }
  async runAuthorAction(binding,live=()=>true){
    const {record}=await this.#frontendGrant(binding,'action',live)
    return record.effect
  }
  async readAuthorSettings(binding,live=()=>true){
    const {entry,record}=await this.#frontendGrant(binding,'settings',live)
    return currentSettings(entry,record.form)
  }
  async saveAuthorSettings(binding,revision,values,live=()=>true){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    try{
      const {entry,state,record,current}=await this.#frontendGrant(binding,'settings',live)
      const form=record.form, saved=currentSettings(entry,form)
      if(revision!==saved.revision)return {status:'conflict'}
      const checked=validateAuthorSettings(form.fields,values)
      if(checked.status==='invalid')return checked
      if(Buffer.byteLength(JSON.stringify(checked.values))>AUTHOR_SETTINGS_BYTES)
        return {status:'too-large'}
      const nextRevision=revision+1
      if(!Number.isSafeInteger(nextRevision)||!current())throw Error('plugin frontend grant unavailable')
      const uiSettings={...entry.uiSettings,[form.id]:{version:form.version,revision:nextRevision,values:checked.values}}
      if(Object.keys(uiSettings).length>16)return {status:'too-large'}
      const next={...state,revision:state.revision+1,
        community:state.community.map(item=>item===entry?{...entry,uiSettings}:item)}
      await this.store.write(next,state)
      return {status:'saved',revision:nextRevision,values:checked.values}
    }finally{this.#busy=false}
  }
  async searchAuthorService(packageId,id,query,search,live=()=>true){
    if(this.#serviceBusy)throw Error('plugin service is busy')
    this.#serviceBusy=true
    const view=this.#view
    try{
      const state=await this.store.read()
      const entry=state.community?.find(row=>row.packageId===packageId&&row.enabled&&isDeliveredPluginRecord(row))
      if(!entry)throw Error('plugin service grant unavailable')
      const service=(await this.#authorProjection(entry)).find(row=>row.kind==='service'&&row.id===id)
      const fresh=async()=>live()&&view===this.#view&&(await this.store.read()).revision===state.revision&&live()&&view===this.#view
      if(!service||!await fresh())throw Error('plugin service grant unavailable')
      const result=await search(service.records,query)
      if(!await fresh())throw Error('plugin service grant changed')
      if(!Array.isArray(result)||result.length>service.records.length||
        new Set(result).size!==result.length||result.some(item=>!service.records.includes(item)))
        throw Error('invalid plugin search response')
      return result
    }finally{this.#serviceBusy=false}
  }
  async catalog(live=()=>true){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    this.#plan=undefined
    const view=this.#view
    try{
      const fetchCatalog=(source,timeout,admit=admitCatalog)=>fetchVerifiedCatalog(source,timeout,admit,this.fetcher,this.now())
      const mainUrls=resolveCatalogUrls(this.source),skinUrls=resolveCatalogUrls(this.skinSource)
      const separate=skinUrls.length>0&&skinUrls.join('\n')!==mainUrls.join('\n')
      const [main,skin]=await Promise.allSettled([
        fetchCatalog(this.source,15000),separate?fetchCatalog(this.skinSource,8000,admitSkinCatalog):undefined,
      ])
      const state=await this.store.read()
      const old=state.watermark
      const signed=main.status==='fulfilled'&&acceptsWatermark(main.value,old)?main.value:undefined
      const signedSkins=skin.status==='fulfilled'&&skin.value&&acceptsWatermark(skin.value,old?.skin)
        ?skin.value:undefined
      if(!signed&&!signedSkins)throw main.status==='rejected'?main.reason:Error('catalog replay rejected')
      if(!live()||view!==this.#view)throw Error('market view closed')
      const nextMain=signed?catalogWitness(signed):catalogWitness(old??{sequence:0,hash:''})
      const nextSkin=signedSkins?catalogWitness(signedSkins):old?.skin
      if(signed&&!matchesWatermark(signed,old)||signedSkins&&!matchesWatermark(signedSkins,old?.skin)){
        await this.store.write({...state,watermark:{...old,...nextMain,...(nextSkin?{skin:nextSkin}:{})}},state)
      }
      if(!live()||view!==this.#view)throw Error('market view closed')
      if(signed)this.#catalog=signed
      if(signedSkins)this.#skinCatalog=signedSkins
      await Promise.all([
        signed&&this.catalogCache?.write(signed.bytes),
        signedSkins&&this.skinCatalogCache?.write(signedSkins.bytes),
      ])
      const status=await this.status(true)
      if(!live()||view!==this.#view)throw Error('market view closed')
      const allProjected=status.cachedReleases??[]
      return {
        releases:allProjected,
        pluginReleases:allProjected.filter(item=>!isAuthorSkin(item.packageId)),
        skinReleases:nextSkin?status.cachedSkinReleases??[]:allProjected.filter(item=>isAuthorSkin(item.packageId)),
        community:status.community,
        communitySkins:status.communitySkins,
        status,
      }
    }catch(error){this.#catalog=undefined;throw error}
    finally{this.#busy=false}
  }
  async directoryPage(input,live=()=>true,deadline){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    try{
      const state=await this.store.read()
      const view=this.#view
      const fresh=()=>live()&&view===this.#view
      const watermark=state.watermark?.directory
      const result=await this.#paged.read(input,watermark,async directory=>{
        if(matchesWatermark(directory,watermark))return
        await this.store.write({...state,watermark:{sequence:0,hash:'',...state.watermark,directory}},state)
      },fresh,deadline)
      if(!fresh())throw Error('market view closed')
      if(!result.available)return result
      return {...result,rows:result.rows.map(row=>projectOfficialRelease(row.packageId+'@'+row.version,row))}
    }finally{this.#busy=false}
  }

  async findDirectoryRelease(packageId,version,live=()=>true){
    if(isAuthorSkin(packageId))return
    const deadline=this.#beginDownloadSignal()
    let cursor=null
    do{
      const page=await this.directoryPage({cursor,packageId:null,query:packageId},live,deadline)
      if(!page.available)return
      const latest=page.rows.find(row=>row.packageId===packageId)
      if(latest){
        if(!version||latest.version===version)return latest.supported!==false?latest:undefined
        let historyCursor=null
        do{
          const history=await this.directoryPage({cursor:historyCursor,packageId,query:''},live,deadline)
          const release=history.rows.find(row=>row.version===version&&row.supported!==false)
          if(release)return release
          historyCursor=history.next
        }while(historyCursor)
        return
      }
      cursor=page.next
    }while(cursor)
  }

  #currentPage(witness,state){
    return witness&&this.#paged.current(witness.root)&&matchesWatermark(witness.root,state.watermark?.directory)
  }

  async prepare(action,releaseId){
    if(this.#busy)throw Error('market transaction is busy')
    this.#plan=undefined
    const view=this.#view
    const state=await this.store.read()
    if(view!==this.#view)throw Error('market view closed')
    const isAcquire=action==='install'||action==='downgrade'
    const skinEntry=isAcquire&&matchesWatermark(this.#skinCatalog,state.watermark?.skin)
      ?this.#skinCatalog.entries.get(releaseId):undefined
    const candidate=isAcquire?this.#paged.witness(releaseId):undefined
    const paged=this.#currentPage(candidate,state)?candidate:undefined
    const mainEntry=isAcquire
      ?(paged?.proof??this.#catalog)?.entries.get(releaseId):undefined
    const release=skinEntry??(state.watermark?.skin&&isAuthorSkin(mainEntry?.packageId)?undefined:mainEntry)
    if(isAuthorSkin(release?.packageId)||isAuthorSkin(typeof releaseId==='string'&&releaseId.split('@',1)[0])){
      return this.#prepareSkin(action,releaseId,release,skinEntry?this.#skinCatalog:this.#catalog,Boolean(skinEntry),state,view)
    }
    const officialPkgTarget=isAcquire
      ?(release?.packageId&&release.packageId!==MARKETPLACE?release.packageId:null)
      :(typeof releaseId==='string'&&releaseId!==MARKETPLACE&&
        (state.community??[]).some(r=>r.packageId===releaseId&&r.delivery===OFFICIAL_PLUGIN)?releaseId:null)
    if(officialPkgTarget){
      return this.#prepareOfficialPlugin(action,releaseId,release,officialPkgTarget,state,view,paged)
    }
    const [current,previous]=await Promise.all([
      this.#installedWitness(state.active),this.#installedWitness(state.previous),
    ])
    if(view!==this.#view)throw Error('market view closed')
    let next,releaseMeta=null,migration=false
    if(action==='install'){
      const catalog=paged?.proof??this.#catalog
      next=catalog?.entries.get(releaseId)
      if(next?.packageId!==MARKETPLACE||this.now()>=catalog.expires||current?.uiFiles&&legacyMarketVersion(next.version))
        throw Error('release unavailable')
      migration=Boolean(current&&!current.uiFiles&&legacyMarketVersion(current.version)&&
        migrationMarketVersion(next.version)&&next.signingKey===current.release.signingKey&&
        next.authorPublisher===current.release.authorPublisher&&
        (!previous?.uiFiles||compareVersions(next.version,previous.version)>0||next.packageSha256===previous.sha256))
      if(current&&compareVersions(next.version,current.version)<=0&&!migration)throw Error('release unavailable or not an upgrade')
      releaseMeta=projectOfficialRelease(releaseId,next)
    }else if(action==='downgrade'){
      const catalog=paged?.proof??this.#catalog
      next=catalog?.entries.get(releaseId)
      if(!current||next?.packageId!==MARKETPLACE||this.now()>=catalog.expires||
        !marketInterfaceVersion(next.version)||
        next.signingKey!==current.release.signingKey||next.authorPublisher!==current.release.authorPublisher||
        compareVersions(next.version,current.version)>=0)
        throw Error('release unavailable or not a valid downgrade')
      releaseMeta=projectOfficialRelease(releaseId,next)
    }else if(action==='rollback'){
      if(!current||!previous)throw Error('no verified rollback')
      next=previous
    }else if(action==='uninstall'){
      if(!current)throw Error('marketplace is not installed')
      next=undefined
    }else if(!current||action!==(state.enabled?'disable':'enable'))throw Error('invalid lifecycle action')
    const id=randomUUID()
    this.#plan={id,scope:'official',action,releaseId,view,revision:state.revision,catalog:paged?.proof??this.#catalog,
      paged,migration,expires:this.now()+60000}
    return {
      id,
      scope:'official',
      action,
      migration,
      packageId:MARKETPLACE,
      before:current?.version??null,
      after:action==='uninstall'?null:(next?.version??current?.version??null),
      plugin:releaseMeta,
    }
  }
  async #prepareSkin(action,releaseId,release,activeCatalog,fromDedicatedSkinCatalog,state,view){
    const packageId=release?.packageId??releaseId
    const current=state.community?.find(record=>record.packageId===packageId&&record.delivery===OFFICIAL_SKIN)
    const installed=current?(await this.#readOfficialSkinWitness(current)).release:undefined
    let next=installed
    if(action==='install'){
      if(!release||!activeCatalog||this.now()>=activeCatalog.expires)throw Error('skin release unavailable')
      if(installed&&(compareVersions(release.version,installed.version)<=0||
        release.signingKey!==installed.signingKey||release.authorPublisher!==installed.authorPublisher))
        throw Error('skin release is not an upgrade by the installed publisher')
      next=release
    }else if(!current){
      throw Error('skin is not installed')
    }else if(action==='downgrade'){
      if(!release||!activeCatalog||this.now()>=activeCatalog.expires||!installed||
        release.signingKey!==installed.signingKey||release.authorPublisher!==installed.authorPublisher||
        compareVersions(release.version,installed.version)>=0)
        throw Error('skin release is not a valid downgrade by the installed publisher')
      next=release
    }else if(action==='rollback'){
      if(!current.previous)throw Error('no verified skin rollback')
      next=(await this.#readOfficialSkinWitness(current.previous)).release
      if(next.signingKey!==installed.signingKey||next.authorPublisher!==installed.authorPublisher||
        compareVersions(next.version,installed.version)===0)throw Error('skin rollback identity changed')
    }else if(action==='uninstall'){
      next=undefined
    }else if(action!==(current.enabled?'disable':'enable')){
      throw Error('invalid skin lifecycle action')
    }
    if(view!==this.#view)throw Error('market view closed')
    const id=randomUUID()
    this.#plan={id,scope:'skin',action,releaseId,packageId,catalog:activeCatalog,fromDedicatedSkinCatalog,view,
      revision:state.revision,expires:this.now()+60000}
    return {id,scope:'official',action:action==='install'&&installed?'upgrade':action,packageId,
      before:installed?.version??null,after:next?.version??null,
      plugin:next?projectOfficialRelease(next.packageId+'@'+next.version,next):null}
  }

  async #commitSkin(plan,state,obsolete=[],onStaged=()=>{}){
    const records=[...(state.community??[])]
    const index=records.findIndex(record=>record.packageId===plan.packageId&&record.delivery===OFFICIAL_SKIN)
    const current=records[index]
    if(plan.action==='install'||plan.action==='downgrade'){
      const catalog=plan.catalog
      const validCatalog=plan.fromDedicatedSkinCatalog
        ?catalog===this.#skinCatalog&&matchesWatermark(catalog,state.watermark?.skin)
        :!state.watermark?.skin&&catalog===this.#catalog&&matchesWatermark(catalog,state.watermark)
      if(!catalog||!validCatalog||this.now()>=catalog.expires)
        throw Error('catalog changed before skin install')
      const release=catalog.entries.get(plan.releaseId)
      const activeSource=plan.fromDedicatedSkinCatalog?this.skinSource:this.source
      const report=this.#progressReporter('market-install',plan.packageId,release.version)
      report?.({phase:'starting',downloadedBytes:0,totalBytes:release.archiveBytes})
      const {archive,signature}=await acquireSkinRelease(release,this.#beginDownloadSignal(),this.fetcher,activeSource,report)
      report?.({phase:'completed',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
      const installedAt=this.now()
      if(installedAt>=catalog.expires)throw Error('catalog expired during skin install')
      let storageFields
      if(this.archives){
        if(await this.archives.put(release.packageSha256,archive))onStaged(release.packageSha256)
        if(await this.archives.put(catalog.hash,catalog.bytes))onStaged(catalog.hash)
        storageFields={sha256:release.packageSha256,catalogDigest:catalog.hash}
      }else{
        storageFields={catalog:catalog.bytes.toString('base64'),archive:archive.toString('base64')}
      }
      const record={packageId:plan.packageId,version:release.version,signingKey:release.signingKey,
        sourceUrl:release.source,licenseType:'proprietary',requestedPermissions:[],delivery:OFFICIAL_SKIN,
        releaseId:plan.releaseId,...storageFields,
        signature:signature.toString('base64'),installedAt,enabled:current?.enabled??true}
      if(current){
        if(current.previous?.sha256)obsolete.push(current.previous.sha256)
        if(current.previous?.catalogDigest)obsolete.push(current.previous.catalogDigest)
        const {previous,...witness}=current
        records[index]={...record,previous:witness}
      }else records.push(record)
    }else if(plan.action==='rollback'){
      await this.#readOfficialSkinWitness(current.previous)
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      records[index]={...current.previous,enabled:current.enabled}
    }else if(plan.action==='uninstall'){
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      if(current.previous?.sha256)obsolete.push(current.previous.sha256)
      if(current.previous?.catalogDigest)obsolete.push(current.previous.catalogDigest)
      records.splice(index,1)
    }else{
      if(plan.action==='enable')await this.#readOfficialSkinWitness(current)
      records[index]={...current,enabled:plan.action==='enable'}
    }
    return records
  }

  #prepareOfficialPlugin(action,releaseId,release,packageId,state,view,paged){
    if(!this.archives)throw Error('官方插件签名档案库不可用')
    const current=state.community?.find(record=>record.packageId===packageId&&record.delivery===OFFICIAL_PLUGIN)
    let nextVersion=current?.version??null
    let pluginMeta=current?publicCommunityEntry(current):null
    const catalog=paged?.proof??this.#catalog
    if(action==='install'){
      if(!release||!catalog||this.now()>=catalog.expires||release.authorPublisher!=='shiqi')
        throw Error('official plugin release unavailable')
      if(current&&(compareVersions(release.version,current.version)<=0||
        release.signingKey!==current.signingKey||release.authorPublisher!==current.publisher))
        throw Error('official plugin release is not an upgrade by the installed publisher')
      nextVersion=release.version
      pluginMeta=projectOfficialRelease(releaseId,release)
    }else if(!current){
      throw Error('official plugin is not installed')
    }else if(action==='downgrade'){
      if(!release||!catalog||this.now()>=catalog.expires||release.authorPublisher!=='shiqi'||
        release.signingKey!==current.signingKey||release.authorPublisher!==current.publisher||
        compareVersions(release.version,current.version)>=0)
        throw Error('official plugin release is not a valid downgrade by the installed publisher')
      nextVersion=release.version
      pluginMeta=projectOfficialRelease(releaseId,release)
    }else if(action==='rollback'){
      if(!current.previous)throw Error('no verified official plugin rollback')
      if(current.previous.signingKey!==current.signingKey||current.previous.publisher!==current.publisher||
        compareVersions(current.previous.version,current.version)===0)
        throw Error('official plugin rollback identity changed')
      nextVersion=current.previous.version
    }else if(action==='uninstall'){
      nextVersion=null
    }else if(action!==(current.enabled?'disable':'enable')){
      throw Error('invalid official plugin lifecycle action')
    }
    const id=randomUUID()
    this.#plan={id,scope:'official-plugin',action,releaseId,packageId,catalog,paged,view,
      revision:state.revision,expires:this.now()+60000}
    return {
      id,
      scope:'official',
      action:action==='install'&&current?'upgrade':action,
      packageId,
      before:current?.version??null,
      after:nextVersion,
      plugin:pluginMeta,
    }
  }

  async #commitOfficialPlugin(plan,state,obsolete,onStaged){
    const records=[...(state.community??[])]
    const index=records.findIndex(record=>record.packageId===plan.packageId&&record.delivery===OFFICIAL_PLUGIN)
    const current=records[index]
    if(plan.action==='install'||plan.action==='downgrade'){
      const catalog=plan.catalog
      if(!catalog||this.now()>=catalog.expires||(plan.paged?!this.#currentPage(plan.paged,state):
        catalog!==this.#catalog||!matchesWatermark(catalog,state.watermark)))
        throw Error('catalog changed before official plugin install')
      const release=catalog.entries.get(plan.releaseId)
      const report=this.#progressReporter('market-install',plan.packageId,release.version)
      report?.({phase:'starting',downloadedBytes:0,totalBytes:release.archiveBytes})
      if(plan.action==='downgrade'){
        const {verified:prior}=await this.#inspectStoredPlugin(current)
        if(prior.packageId!==plan.packageId||prior.version!==current.version||prior.signingKey!==release.signingKey||
          prior.publisher!==release.authorPublisher)throw Error('invalid rollback witness')
      }
      const {archive,signature,verified}=await acquireOfficialPlugin(release,this.#beginDownloadSignal(),this.fetcher,this.source,report)
      inspectAuthorPackage(verified)
      report?.({phase:'completed',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
      const installedAt=this.now()
      if(installedAt>=catalog.expires)throw Error('catalog expired during official plugin install')
      if(await this.archives.put(verified.sha256,archive))onStaged(verified.sha256)
      if(await this.archives.put(catalog.hash,catalog.bytes))onStaged(catalog.hash)
      const meta=projectOfficialRelease(plan.releaseId,release)
      const {previous,uiSettings,...installedWitness}=current??{}
      if(previous?.sha256)obsolete.push(previous.sha256)
      if(previous?.catalogDigest)obsolete.push(previous.catalogDigest)
      const record={
        packageId:plan.packageId,
        version:release.version,
        publisher:verified.publisher,
        publisherName:verified.publisherName,
        signingKey:release.signingKey,
        sourceUrl:release.source,
        licenseType:meta.licenseType,
        license:meta.license,
        repositoryUrl:meta.repositoryUrl,
        category:meta.category,
        title:meta.title,
        summary:meta.summary,
        ...(meta.overview?{overview:meta.overview}:{}),
        requestedPermissions:verified.requestedPermissions,
        delivery:OFFICIAL_PLUGIN,
        releaseId:plan.releaseId,
        sha256:verified.sha256,
        catalogDigest:catalog.hash,
        archiveSignature:signature.toString('base64'),
        uiActivation:randomUUID(),
        installedAt,
        enabled:current?.enabled??true,
        ...(installedWitness.archiveSignature?{previous:installedWitness}:{}),
        ...(uiSettings&&installedWitness.publisher===verified.publisher?{uiSettings}:{}),
      }
      if(index>=0)records[index]=record
      else records.unshift(record)
    }else if(plan.action==='rollback'){
      await this.#inspectStoredPlugin(current.previous)
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      records[index]={
        ...current.previous,
        enabled:current.enabled,
        uiActivation:randomUUID(),
        ...(current.uiSettings&&current.publisher===current.previous.publisher?{uiSettings:current.uiSettings}:{}),
      }
    }else if(plan.action==='uninstall'){
      if(current.sha256)obsolete.push(current.sha256)
      if(current.catalogDigest)obsolete.push(current.catalogDigest)
      if(current.previous?.sha256)obsolete.push(current.previous.sha256)
      if(current.previous?.catalogDigest)obsolete.push(current.previous.catalogDigest)
      records.splice(index,1)
    }else{
      if(plan.action==='enable')await this.#inspectStoredPlugin(current)
      records[index]={...current,enabled:plan.action==='enable',uiActivation:randomUUID()}
    }
    return records
  }

  async inspectCommunity(sourceUrl,live=()=>true,expectedKind='plugin'){
    const report=this.#progressReporter('market-install','community',null)
    return this.#inspectCommunity(signal=>acquireAndVerifyCommunityPlugin(sourceUrl,signal,this.fetcher,report),live,expectedKind)
  }
  async inspectCommunityListing(packageId,live=()=>true,expectedKind='plugin'){
    const dir=expectedKind==='skin'?await this.#communitySkinDirectory():await this.#communityDirectory()
    const listing=dir?.get(packageId)
    if(!listing||listing.previewOnly)throw Error(expectedKind==='skin'?'未在第三方皮肤目录中找到该皮肤包':'该条目没有十七°OS 签名适配包')
    const report=this.#progressReporter('market-install',listing.packageId,listing.version)
    return this.#inspectCommunity(signal=>acquireCommunityRelease(listing,signal,this.fetcher,report),live,expectedKind)
  }
  async #inspectCommunity(acquire,live,expectedKind='plugin'){
    if(this.#busy)throw Error('market transaction is busy')
    this.#busy=true
    this.#plan=undefined
    const view=this.#view
    try{
      const state=await this.store.read()
      const {envelope,...candidate}=await acquire(this.#beginDownloadSignal())
      if(!live()||view!==this.#view)throw Error('market view closed')
      if(candidate.kind==='deepseek-index'){
        if(expectedKind==='skin')throw Error('皮肤市场不支持导入插件生态索引，请切换到「插件市场」。')
        return candidate
      }
      const isSkinCandidate=candidate.artifactKind==='skin'
      if(expectedKind==='skin'&&!isSkinCandidate){
        throw Error('该地址不是纯外观皮肤包（皮肤包不可申请任何系统权限或携带执行脚本），请在「插件市场」中安装。')
      }
      if(expectedKind==='plugin'&&isSkinCandidate){
        throw Error('这是一个外观皮肤包，请切换到上方的「皮肤市场」进行安装。')
      }
      const contributions=isSkinCandidate&&!envelope.contributionBytes?[]:assertAuthorCompatibility({...candidate,envelope})
      const isRuntimeCandidate=!isSkinCandidate&&Boolean(envelope.runtimeBytes)
      const list=state.community??[]
      if(!isSkinCandidate&&!isRuntimeCandidate&&contributions.length&&
        list.filter(item=>item.packageId!==candidate.packageId&&item.delivery===AUTHOR_DECLARATION)
          .length>=AUTHOR_VIEW_PACKAGES)throw Error('已达到文本视图插件上限')
      if(isRuntimeCandidate&&
        list.filter(item=>item.packageId!==candidate.packageId&&item.delivery===AUTHOR_RUNTIME_DELIVERY)
          .length>=AUTHOR_RUNTIME_PACKAGES)throw Error('已达到运行时插件安装上限')
      const existing=list.find(item=>item.packageId===candidate.packageId)
      if(existing){
        if(existing.delivery===OFFICIAL_SKIN||existing.delivery===OFFICIAL_PLUGIN)
          throw Error('第三方包不可覆盖官方签名包')
        if((existing.delivery===COMMUNITY_SKIN)!==isSkinCandidate)
          throw Error('该包名已在另一分类中注册，插件与皮肤不可混用同一包 ID')
        if(existing.signingKey!==candidate.signingKey)
          throw Error('公钥锁定拦截：该包名已绑定其他作者 Ed25519 公钥')
        if(existing.publisher!==undefined&&existing.publisher!==candidate.publisher)
          throw Error('发布者锁定拦截：该包名已绑定其他签名发布者')
        const order=compareVersions(candidate.version,existing.version)
        if(order<0||order===0&&existing.archiveSignature)
          throw Error('当前已安装 v'+existing.version+'（远端版本 v'+candidate.version+' 无更新）')
        if(order===0&&existing.sha256!==candidate.sha256)throw Error('同版签名包的摘要与原登记不同')
      }
      const action=existing?'upgrade':'install'
      const prevPerms=new Set(existing?.requestedPermissions??[])
      const addedPermissions=(candidate.requestedPermissions??[]).filter(p=>!prevPerms.has(p))
      const id=randomUUID()
      const delivery=isSkinCandidate?COMMUNITY_SKIN:(isRuntimeCandidate?AUTHOR_RUNTIME_DELIVERY:(contributions.length?AUTHOR_DECLARATION:'stored'))
      this.#plan={id,scope:'community',artifactKind:isSkinCandidate?'skin':'plugin',action,candidate,envelope,view,
        revision:state.revision,expires:this.now()+60000,delivery}
      return {
        id,
        scope:'community',
        artifactKind:isSkinCandidate?'skin':'plugin',
        action,
        packageId:candidate.packageId,
        before:existing?.version??null,
        after:candidate.version,
        ...(addedPermissions.length?{addedPermissions}:{}),
        plugin:candidate,
      }
    }finally{this.#busy=false}
  }
  async prepareCommunity(action,packageId){
    if(this.#busy)throw Error('market transaction is busy')
    if(!['enable','disable','uninstall','rollback'].includes(action))throw Error('invalid community action')
    this.#plan=undefined
    const view=this.#view
    const state=await this.store.read()
    if(view!==this.#view)throw Error('market view closed')
    const existing=(state.community??[]).find(item=>item.packageId===packageId)
    if(!existing||existing.delivery===OFFICIAL_SKIN)throw Error('community plugin not found')
    if(existing.delivery===OFFICIAL_PLUGIN){
      return this.#prepareOfficialPlugin(action,packageId,undefined,packageId,state,view)
    }
    if((action==='enable'&&existing.enabled)||(action==='disable'&&!existing.enabled))
      throw Error('invalid community lifecycle state')
    if(action==='rollback'&&!existing.previous)throw Error('没有可回滚的已签名插件版本')
    const id=randomUUID()
    const artifactKind=existing.delivery===COMMUNITY_SKIN?'skin':'plugin'
    this.#plan={id,scope:'community',artifactKind,action,packageId,view,revision:state.revision,expires:this.now()+60000}
    return {
      id,
      scope:'community',
      artifactKind,
      action,
      packageId,
      before:existing.version,
      after:action==='uninstall'?null:action==='rollback'?existing.previous.version:existing.version,
      plugin:publicCommunityEntry(existing),
    }
  }
  async commit(id,live=()=>true){
    if(this.#busy)throw Error('market transaction is busy')
    const plan=this.#plan
    if(!plan||plan.id!==id||this.now()>=plan.expires||!live())throw Error('confirmation expired')
    this.#plan=undefined
    this.#busy=true
    const stagedDigests=[]
    const obsolete=[]
    const stagedMarket=[]
    const isCommunityDigestRetained=(list,digest)=>Boolean(list?.some(item=>
      item.sha256===digest||item.catalogDigest===digest||
      item.previous?.sha256===digest||item.previous?.catalogDigest===digest))
    try{
      const state=await this.store.read()
      if(state.revision!==plan.revision)throw Error('plugin state changed')
      let next={...state,revision:state.revision+1}
      if(plan.scope==='skin'){
        next={...next,community:await this.#commitSkin(plan,state,obsolete,digest=>{stagedDigests.push(digest)})}
      }else if(plan.scope==='official-plugin'){
        next={...next,community:await this.#commitOfficialPlugin(plan,state,obsolete,digest=>{stagedDigests.push(digest)})}
      }else if(plan.scope==='community'){
        const list=[...(state.community??[])]
        if(plan.action==='install'||plan.action==='upgrade'){
          const c=plan.candidate
          const idx=list.findIndex(item=>item.packageId===c.packageId)
          if(!this.archives||!plan.envelope)throw Error('第三方签名包存储不可用')
          if(await this.archives.put(c.sha256,plan.envelope.archive))stagedDigests.push(c.sha256)
          const {previous,uiSettings,...installed}=idx>=0?list[idx]:{}
          if(previous)obsolete.push(previous.sha256)
          const record={
            packageId:c.packageId,
            version:c.version,
            publisher:c.publisher,
            publisherName:c.publisherName,
            signingKey:c.signingKey,
            licenseType:c.licenseType,
            license:c.license,
            repositoryUrl:c.repositoryUrl,
            category:c.category,
            title:c.title,
            summary:c.summary,
            ...(c.overview?{overview:c.overview}:{}),
            requestedPermissions:c.requestedPermissions,
            sourceUrl:c.sourceUrl,
            sha256:c.sha256,
            archiveSignature:plan.envelope.signature.toString('base64'),
            delivery:plan.delivery,
            uiActivation:randomUUID(),
            enabled:idx>=0?list[idx].enabled:true,
            installedAt:this.now(),
            ...(installed.archiveSignature?{previous:installed}:{}),
            ...(uiSettings&&installed.publisher===c.publisher?{uiSettings}:{}),
          }
          if(idx>=0)list[idx]=record
          else list.unshift(record)
        }else if(plan.action==='uninstall'){
          const idx=list.findIndex(item=>item.packageId===plan.packageId)
          if(idx<0)throw Error('community plugin missing')
          if(list[idx].archiveSignature)obsolete.push(list[idx].sha256)
          if(list[idx].previous)obsolete.push(list[idx].previous.sha256)
          list.splice(idx,1)
        }else if(plan.action==='rollback'){
          const idx=list.findIndex(item=>item.packageId===plan.packageId)
          const current=list[idx], predecessor=current?.previous
          if(!this.archives||!predecessor||predecessor.previous||predecessor.packageId!==current.packageId||
            predecessor.signingKey!==current.signingKey||predecessor.publisher!==current.publisher||
            predecessor.delivery!==current.delivery&&[predecessor.delivery,current.delivery].includes(COMMUNITY_SKIN)||
            compareVersions(predecessor.version,current.version)>=0)
            throw Error('已安装版本与回滚记录不匹配')
          const verified=verifyStoredCommunityArchive(predecessor,await this.archives.read(predecessor.sha256))
          if(current.delivery!==COMMUNITY_SKIN)assertAuthorCompatibility(verified)
          if(current.archiveSignature)obsolete.push(current.sha256)
          list[idx]={...predecessor,enabled:current.enabled,uiActivation:randomUUID(),
            ...(current.uiSettings&&current.publisher===predecessor.publisher?{uiSettings:current.uiSettings}:{})}
        }else{
          const idx=list.findIndex(item=>item.packageId===plan.packageId)
          if(idx<0)throw Error('community plugin missing')
          if(plan.action==='enable'){
            const entry=list[idx]
            if(!entry.archiveSignature||!this.archives)throw Error('请从原发行源重新核验并安装签名包')
            const verified=verifyStoredCommunityArchive(entry,await this.archives.read(entry.sha256))
            if(entry.delivery!==COMMUNITY_SKIN)assertAuthorCompatibility(verified)
          }
          list[idx]={...list[idx],enabled:plan.action==='enable',uiActivation:randomUUID()}
        }
        next={...next,community:list}
      }else if(plan.action==='install'||plan.action==='downgrade'){
        const signed=plan.catalog,release=signed.entries.get(plan.releaseId)
        if(this.now()>=signed.expires||(plan.paged?!this.#currentPage(plan.paged,state):
          signed!==this.#catalog||!matchesWatermark(signed,state.watermark)))
          throw Error('catalog changed before install')
        const report=this.#progressReporter('market-bootstrap',MARKETPLACE,release.version)
        report?.({phase:'starting',downloadedBytes:0,totalBytes:release.archiveBytes})
        const {archive,signature,projection}=await acquireMarketplace(release,this.#beginDownloadSignal(),this.fetcher,this.source,report)
        report?.({phase:'completed',downloadedBytes:release.archiveBytes,totalBytes:release.archiveBytes})
        if((plan.migration||marketInterfaceVersion(release.version))&&!projection.uiFiles)
          throw Error('this market release has no signed interface')
        if(state.active){
          const current=await this.#installedWitness(state.active)
          if(current.release.signingKey!==release.signingKey||current.release.authorPublisher!==release.authorPublisher)
            throw Error('market signer changed')
        }
        const active={signature:signature.toString('base64'),releaseId:plan.releaseId}
        if(this.marketArchives){
          active.catalogDigest=signed.hash
          active.archiveDigest=release.packageSha256
          for(const [digest,bytes] of [[active.catalogDigest,signed.bytes],[active.archiveDigest,archive]]){
            if(await this.marketArchives.put(digest,bytes))stagedMarket.push(digest)
          }
        }else{
          active.catalog=signed.bytes.toString('base64')
          active.archive=archive.toString('base64')
        }
        if(this.now()>=signed.expires)throw Error('catalog expired during install')
        active.installedAt=this.now()
        next={...next,previous:state.active,active}
      }else if(plan.action==='rollback'){
        if(!await this.#installedWitness(state.previous))throw Error('no verified rollback')
        next={...next,active:state.previous,previous:state.active}
      }else if(plan.action==='uninstall'){
        next={...next,active:null,previous:null,enabled:true}
      }else next={...next,enabled:plan.action==='enable'}
      if(!live()||plan.view!==this.#view)throw Error('owner view has left')
      await this.store.write(next,state)
      if(this.marketArchives&&plan.scope==='official'){
        const retained=marketRecordDigests(next)
        for(const digest of new Set(marketRecordDigests(state))){
          if(!retained.includes(digest))await this.marketArchives.remove(digest).catch(()=>{})
        }
      }
      for(const digest of new Set(obsolete)){
        if(this.archives&&!isCommunityDigestRetained(next.community,digest))
          await this.archives.remove(digest).catch(()=>{})
      }
      return this.status(true)
    }catch(error){
      if(stagedMarket.length){
        const observed=await this.store.read().catch(()=>null)
        if(observed){
          const retained=marketRecordDigests(observed)
          for(const digest of stagedMarket){
            if(!retained.includes(digest))await this.marketArchives.remove(digest).catch(()=>{})
          }
        }
      }
      if(stagedDigests.length&&this.archives){
        const observed=await this.store.read().catch(()=>null)
        if(observed){
          for(const digest of new Set(stagedDigests)){
            if(!isCommunityDigestRetained(observed.community,digest))
              await this.archives.remove(digest).catch(()=>{})
          }
        }
      }
      throw error
    }finally{this.#busy=false}
  }
  async search(query,worker,live){
    const view=this.#view, catalog=this.#catalog
    const status=await this.status()
    if(!status.search||!catalog||view!==this.#view||!live())throw Error('market search grant unavailable')
    const ids=[...new Set([...catalog.entries.values()].map(entry=>entry.packageId))]
    const result=await worker.search(ids,query)
    const current=await this.status()
    if(!current.search||current.revision!==status.revision||view!==this.#view||catalog!==this.#catalog||!live())
      throw Error('market search grant changed')
    if(!Array.isArray(result)||result.length>ids.length||result.some(id=>!ids.includes(id)))
      throw Error('invalid market search response')
    return result
  }
  cancel(){
    this.#view++
    this.#plan=undefined
    this.#catalog=undefined
    this.#skinCatalog=undefined
    this.#catalogProofCache.clear()
    this.#downloadCtrl?.abort()
    this.#downloadCtrl=undefined
    this.#paged.cancel()
    setTimeout(()=>{try{globalThis.gc?.()}catch{}},300).unref()
  }
}
