import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync,sign} from 'node:crypto'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {Marketplace} from '../host/marketplace.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {CommunityArchives} from '../host/community-archives.mjs'
import {installedDockContributions} from '../host/dock-contributions.mjs'
import {admitHostContribution,HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {packageManifest} from '../plugins/sdk/schema.mjs'
import {canonicalJson,generateAuthorKey,releaseStatement,sha256,signStatement} from '../plugins/sdk/sign.mjs'
import {encodeTar} from '../plugins/sdk/tar.mjs'
import {existsSync} from 'node:fs'

const tmp=resolve('.workspace','tmp')
await mkdir(tmp,{recursive:true})
const run=await mkdtemp(resolve(tmp,'market-contract-'))
test.after(()=>rm(run,{recursive:true,force:true}))
const publisher='fixture/releases'
const catalogUrl='https://raw.githubusercontent.com/fixture/releases/test/catalog.json'
const ordinary='https://github.com/fixture/releases/releases/download/market-test/'
const key=generateKeyPairSync('ed25519')
const source={catalogUrl,trustedPublishers:[publisher],catalogKeys:{test:key.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')}}
const author=generateAuthorKey()
const now=Date.parse('2026-12-07T00:00:00Z')
function fixture(version,search,permission=false,entries=[]){
  const manifest={schema:'s17.plugin/0-candidate',publisher:{id:'shiqi',name:'十七°',signingKey:author.keyId},
    package:packageManifest({packageId:'shiqi.marketplace',version,components:[{componentId:'marketplace.view',kind:'app',
      ...(permission?{requestedPermissions:['files.read']}:{}),transport:'none'}]}),
    compatibility:{hostContract:{min:1,max:1},platforms:['win32-x64']},contributions:{tools:[],views:[]},
    extensions:{provides:['cards',...(search?['search']:[])].map(id=>({id:'desktop.marketplace.'+id,
      title:id,version:'1.0.0',contributionKinds:['views']}))},
    files:entries.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)}))}
  return signFixture(manifest,entries)
}

function signFixture(manifest,entries,signer=author){
  const manifestBytes=Buffer.from(JSON.stringify(manifest))
  const archive=encodeTar([{path:'manifest.json',data:manifestBytes},...entries])
  const statement=releaseStatement({manifest,archiveSha256:sha256(archive),manifestSha256:sha256(manifestBytes)})
  const signature=Buffer.from(JSON.stringify(signStatement(statement,signer.privateKeyPem)))
  return {archive,signature,row:{kind:'author',packageId:manifest.package.packageId,version:manifest.package.version,
    publisher,authorPublisher:manifest.publisher.id,signingKey:signer.keyId,source:ordinary,
    archiveBytes:archive.length,signatureBytes:signature.length,packageSha256:sha256(archive),signatureSha256:sha256(signature)}}
}

function skinFixture(id,version,{permission=false,invalidPalette=false,signer=author,paper='#ffffff'}={}){
  const packageId='shiqi.skin.'+id
  const palette={paper,raised:'#fafafa',soft:'#eeeeee',ink:'#121212',muted:'#444444',
    accent:'#174b42',accentText:invalidPalette?'#174b42':'#ffffff'}
  const asset={path:'appearance.s17skin',data:Buffer.from('S17SKN01'+JSON.stringify({
    schemaVersion:1,kind:'skin',packageId:'desktop.skin',version,
    entries:[{id,name:id==='night'?'夜间':'暖白',light:palette,dark:palette}],
  }))}
  const manifest={schema:'s17.plugin/0-candidate',publisher:{id:'shiqi',name:'十七°',signingKey:signer.keyId},
    package:packageManifest({packageId,version,components:[{componentId:'skin.palette',kind:'app',
      requestedPermissions:permission?['files.read']:[],transport:'none'}]}),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},contributions:{tools:[],views:[]},
    files:[{path:asset.path,bytes:asset.data.length,sha256:sha256(asset.data)}]}
  return signFixture(manifest,[asset],signer)
}

const first=fixture('1.0.0',false),second=fixture('2.0.0',true),excess=fixture('3.0.0',true,true)
function envelope(sequence,rows){
  const payload=Buffer.from(JSON.stringify({schema:2,sequence,issuedAt:'2026-12-06T00:00:00Z',expiresAt:'2026-12-08T00:00:00Z',releases:rows}))
  return Buffer.from(JSON.stringify({schema:2,keyId:'test',payload:payload.toString('base64url'),signature:sign(null,payload,key.privateKey).toString('base64url')}))
}
function scope(name,additions=[]){
  const releases=[first,second,excess,...additions]
  let body=envelope(2,releases.map(item=>item.row))
  let damaged=false
  const roots=resolve(run,name)
  const store=new ControlStore(roots)
  const fetcher=async(url)=>{
    if(url===catalogUrl)return new Response(body)
    for(const version of releases){
      const file=ordinary+version.row.packageId+'-'+version.row.version+'.s17plugin'
      if(url===file)return new Response(damaged?Buffer.alloc(version.archive.length):version.archive)
      if(url===file+'.sig.json')return new Response(version.signature)
    }
    return new Response('not found',{status:404})
  }
  const marketArchives=new CommunityArchives(resolve(run,name+'-market-archives'))
  const broker=()=>new Marketplace({store,source,fetcher,marketArchives,now:()=>now})
  return {broker,store,marketArchives,replace:value=>{body=value},tamper:()=>{damaged=true}}
}
const act=async(market,action,release=null)=>market.commit((await market.prepare(action,release)).id)

test('dedicated official skin catalog has an independent cold replay watermark',async()=>{
  const warm=skinFixture('warm','1.0.0')
  const night=skinFixture('night','1.0.0')
  const store=()=>new ControlStore(resolve(run,'skin-watermark'))
  const skinSource={...source,catalogUrl:catalogUrl.replace('/catalog.json','/skins.json')}
  let remoteMain=envelope(10,[night.row,first.row])
  let remoteSkins=envelope(4,[warm.row])
  let cachedSkins
  const broker=()=>new Marketplace({
    store:store(),source,skinSource,now:()=>now,
    skinCatalogCache:{read:async()=>cachedSkins,write:async bytes=>{cachedSkins=bytes}},
    fetcher:async url=>{
      if(url===catalogUrl&&remoteMain)return new Response(remoteMain)
      if(url===skinSource.catalogUrl&&remoteSkins)return new Response(remoteSkins)
      const file=ordinary+warm.row.packageId+'-1.0.0.s17plugin'
      if(url===file)return new Response(warm.archive)
      if(url===file+'.sig.json')return new Response(warm.signature)
      return new Response('not found',{status:404})
    },
  })
  const officialIds=rows=>rows.map(row=>row.packageId)
  assert.deepEqual(officialIds((await broker().catalog()).skinReleases),['shiqi.skin.warm'])
  const cold=broker()
  assert.deepEqual(officialIds((await cold.status(true)).cachedSkinReleases),['shiqi.skin.warm'])
  await act(cold,'install','shiqi.skin.warm@1.0.0')
  for(const rejected of [envelope(3,[night.row]),envelope(4,[night.row]),envelope(5,[first.row])]){
    remoteSkins=cachedSkins=rejected
    const reopen=broker()
    assert.deepEqual((await reopen.catalog()).skinReleases,[])
    await assert.rejects(reopen.prepare('install','shiqi.skin.night@1.0.0'),/skin release unavailable/)
    assert.equal((await reopen.verifiedSkins()).skins[0]?.packageId,'shiqi.skin.warm')
  }
  assert.equal((await store().read()).watermark.skin.sequence,4)
  remoteMain=null
  remoteSkins=envelope(5,[warm.row])
  const accepted=await broker().catalog()
  assert.deepEqual(officialIds(accepted.skinReleases),['shiqi.skin.warm'])
  assert.equal((await store().read()).watermark.skin.sequence,5)
})

test('the running shell hot-updates and hot-rolls back an applied skin, and discards revoked snapshots',async t=>{
  const v1=skinFixture('warm','1.0.0')
  const v2=skinFixture('warm','1.1.0',{paper:'#f2f3e9'})
  const f=scope('hot-skin',[v1,v2])
  const host=f.broker()
  await host.catalog()
  await act(host,'install','shiqi.skin.warm@1.0.0')
  const properties=new Map(),prefs=new Map()
  const root={dataset:{},style:{
    setProperty:(key,value)=>properties.set(key,value),removeProperty:key=>properties.delete(key),
  }}
  const globals={
    localStorage:{getItem:key=>prefs.get(key),setItem:(key,value)=>prefs.set(key,value)},
    document:{documentElement:root,querySelector:()=>null},
    window:{matchMedia:()=>({matches:false})},
  }
  for(const [key,value] of Object.entries(globals)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key])
  }
  const titleBar=[]
  const bridge={verifiedSkins:()=>host.verifiedSkins(),
    syncTitleBar:async(color,symbols)=>titleBar.push([color,symbols])}
  const shell=await import('../host/renderer/shell-settings.mjs?hot-skin-contract')
  let initialChecks=0
  shell.refreshSavedAppearance({...bridge,verifiedSkins:()=>{initialChecks++;return host.verifiedSkins()}})
  assert.equal(initialChecks,0)
  const [installed]=await shell.syncVerifiedAppearance(bridge)
  assert.equal(shell.activeSkinPackageId(),'default')
  assert.equal(await shell.selectActiveSkin(installed.ref,bridge),installed.ref)
  assert.equal(properties.get('--paper'),'#ffffff')
  const selectedPreference=prefs.get('s17.shell.preferences.v1')

  await act(host,'install','shiqi.skin.warm@1.1.0')
  const [upgraded]=await shell.syncVerifiedAppearance(bridge)
  assert.equal(upgraded.ref,installed.ref)
  assert.equal(upgraded.version,'1.1.0')
  assert.equal(properties.get('--paper'),'#f2f3e9')
  assert.equal(prefs.get('s17.shell.preferences.v1'),selectedPreference)

  await act(host,'rollback','shiqi.skin.warm')
  const [rolledBack]=await shell.syncVerifiedAppearance(bridge)
  assert.equal(rolledBack.ref,installed.ref)
  assert.equal(rolledBack.version,'1.0.0')
  assert.equal(properties.get('--paper'),'#ffffff')
  assert.deepEqual(titleBar.at(-1),['#eeeeee','#121212'])
  assert.equal(prefs.get('s17.shell.preferences.v1'),selectedPreference)

  const snapshot=await host.verifiedSkins()
  await shell.selectActiveSkin('default',bridge)
  let finishSelection,finishNewest
  const pendingSelection=shell.selectActiveSkin(installed.ref,{...bridge,verifiedSkins:()=>new Promise(resolve=>{finishSelection=resolve})})
  const newest=shell.syncVerifiedAppearance({...bridge,verifiedSkins:()=>new Promise(resolve=>{finishNewest=resolve})})
  finishSelection(snapshot)
  assert.equal(await pendingSelection,'default')
  finishNewest(snapshot)
  await newest
  assert.equal(await shell.selectActiveSkin(installed.ref,bridge),installed.ref)

  let completeOldRead
  const oldRead=shell.syncVerifiedAppearance({...bridge,verifiedSkins:()=>new Promise(resolve=>{completeOldRead=resolve})})
  await act(host,'disable','shiqi.skin.warm')
  await shell.syncVerifiedAppearance(bridge)
  completeOldRead(snapshot)
  await oldRead
  assert.equal(shell.activeSkinPackageId(),'default')
  assert.equal(properties.has('--paper'),false)
  assert.deepEqual(titleBar.at(-1),['#f3f2ed','#172624'])
  assert.equal(JSON.parse(prefs.get('s17.shell.preferences.v1'))['ui.skin'],'default')
})


test('signed marketplace installs, upgrades, cold-opens, disables and rolls back independently',async()=>{
  const f=scope('cycle')
  const host=f.broker()
  assert.deepEqual(installedDockContributions(await host.status()),[])
  assert.equal((await host.catalog()).releases.length,3)
  assert.equal((await act(host,'install','shiqi.marketplace@1.0.0')).search,false)
  assert.equal((await act(host,'install','shiqi.marketplace@2.0.0')).search,true)
  const restarted=f.broker()
  const panels=installedDockContributions(await restarted.status())
  assert.deepEqual(panels,[{packageId:'shiqi.marketplace',panelId:'professional.shiqi.marketplace',
    title:'插件市场',version:'2.0.0',search:true}])
  const disabled=await act(restarted,'disable')
  assert.equal(disabled.search,false)
  assert.deepEqual(installedDockContributions(disabled),[])
  const rollback=await act(restarted,'rollback')
  assert.equal(rollback.installed.version,'1.0.0')
  assert.equal(rollback.enabled,false)
  const enabled=await act(restarted,'enable')
  assert.equal(enabled.enabled,true)
  assert.deepEqual(installedDockContributions(enabled),[{...panels[0],version:'1.0.0',search:false}])
})

test('expired approval, changed bytes, new rights and catalog replay preserve the committed state',async()=>{
  const f=scope('refusal'),market=f.broker()
  await market.catalog()
  const {id}=await market.prepare('install','shiqi.marketplace@1.0.0')
  market.cancel()
  await assert.rejects(market.commit(id),/confirmation expired/)
  await act(market,'install','shiqi.marketplace@1.0.0')
  await assert.rejects(act(market,'install','shiqi.marketplace@3.0.0'),/marketplace capabilities/)
  f.tamper()
  await assert.rejects(act(market,'install','shiqi.marketplace@2.0.0'),/package identity/)
  f.replace(envelope(1,[first.row]))
  await assert.rejects(market.catalog(),/replay/)
  assert.equal((await market.status()).installed.version,'1.0.0')
})

test('official skin packages remain independent of the market across upgrade, rollback and withdrawal',async()=>{
  const warm=skinFixture('warm','1.0.0'),night=skinFixture('night','1.0.0'),next=skinFixture('warm','1.1.0')
  const f=scope('skins',[warm,night,next]),market=f.broker()
  assert.equal((await market.catalog()).releases.filter(row=>row.packageId.startsWith('shiqi.skin.')&&row.supported).length,3)
  const engine=await act(market,'install','shiqi.marketplace@2.0.0')
  await act(market,'install','shiqi.skin.warm@1.0.0')
  await act(market,'install','shiqi.skin.night@1.0.0')
  await act(market,'disable','shiqi.skin.warm')
  const upgraded=await act(market,'install','shiqi.skin.warm@1.1.0')
  const find=(state,id)=>state.skins.find(skin=>skin.packageId==='shiqi.skin.'+id)
  assert.equal(find(upgraded,'warm').packageSha256,next.row.packageSha256)
  assert.equal(find(upgraded,'warm').enabled,false)
  const cold=f.broker()
  const restart=await cold.status()
  assert.equal(find(restart,'warm').previousVersion,'1.0.0')
  assert.deepEqual(restart.community,[])
  await assert.rejects(cold.prepareCommunity('uninstall','shiqi.skin.warm'),/community plugin not found/)
  assert.equal(find(restart,'night').packageSha256,night.row.packageSha256)
  const back=await act(cold,'rollback','shiqi.skin.warm')
  assert.equal(find(back,'warm').packageSha256,warm.row.packageSha256)
  assert.equal(find(back,'warm').enabled,false)
  assert.equal(find(await act(cold,'enable','shiqi.skin.warm'),'warm').enabled,true)
  const removed=await act(cold,'uninstall','shiqi.skin.warm')
  assert.equal(find(removed,'warm'),undefined)
  assert.equal(find(removed,'night').enabled,true)
  assert.deepEqual(removed.installed,engine.installed)
})

test('official skin install rejects changed bytes, invalid palettes, permissions and replacement signing keys',async()=>{
  const warm=skinFixture('warm','1.0.0')
  const f=scope('skin-refusal',[warm,skinFixture('warm','1.2.0',{signer:generateAuthorKey()}),
    skinFixture('warm','1.3.0',{permission:true}),skinFixture('warm','1.4.0',{invalidPalette:true}),
    skinFixture('night','1.0.0')])
  const market=f.broker()
  await market.catalog()
  await act(market,'install','shiqi.skin.warm@1.0.0')
  await assert.rejects(act(market,'install','shiqi.skin.warm@1.2.0'),/installed publisher/)
  await assert.rejects(act(market,'install','shiqi.skin.warm@1.3.0'),/unsupported skin package/)
  await assert.rejects(act(market,'install','shiqi.skin.warm@1.4.0'),/contrast/)
  f.tamper()
  await assert.rejects(act(market,'install','shiqi.skin.night@1.0.0'),/package identity/)
  assert.deepEqual((await f.broker().status()).skins.map(row=>row.packageSha256),[warm.row.packageSha256])
})

test('the original contribution envelope negotiates without granting permission',()=>{
  const value={contract:HOST_CONTRIBUTION,id:'fixture.panel',family:'view',point:'panel',scope:'window',required:true,permissions:[]}
  assert.equal(admitHostContribution(value,()=>false).status,'required-unavailable')
  assert.equal(admitHostContribution({...value,required:false},()=>false).status,'optional-unavailable')
  assert.equal(admitHostContribution(value,point=>point.point==='panel').status,'supported')
})

test('verified local catalogCache serves instant cold-open releases without network and rejects tampered cache bytes',async()=>{
  const warm=skinFixture('warm','1.0.0')
  const releases=[first,second,warm]
  const signedBytes=envelope(3,releases.map(item=>item.row))
  const store=new ControlStore(resolve(run,'cached-catalog'))
  let cachedBuffer=null
  let networkHits=0
  const catalogCache={
    async read(){return cachedBuffer},
    async write(bytes){cachedBuffer=Buffer.from(bytes)},
  }
  const online=new Marketplace({
    store,source,catalogCache,now:()=>now,
    fetcher:async url=>{
      networkHits++
      if(url===catalogUrl)return new Response(signedBytes)
      return new Response('not found',{status:404})
    },
  })
  await online.catalog()
  assert.equal(networkHits,1)
  assert.ok(Buffer.isBuffer(cachedBuffer))

  // Cold-open with offline/unreachable network still serves verified cachedReleases immediately via status(true)
  const coldOffline=new Marketplace({
    store,source,catalogCache,now:()=>now,
    fetcher:async()=>{throw Error('network unreachable')},
  })
  const coldStatus=await coldOffline.status(true)
  assert.equal(coldStatus.cachedReleases?.length,3)
  // And prepare('install', ...) works immediately from the verified local snapshot
  const plan=await coldOffline.prepare('install','shiqi.marketplace@2.0.0')
  assert.equal(plan.after,'2.0.0')

  // Tampered cache bytes are silently rejected by admitCatalog root-key verification
  cachedBuffer[cachedBuffer.length-5]^=0xff
  const coldTampered=new Marketplace({
    store,source,catalogCache,now:()=>now,
    fetcher:async()=>{throw Error('network unreachable')},
  })
  assert.equal((await coldTampered.status(true)).cachedReleases,undefined)
})

test('standalone market migrates the same signer from legacy 2.0.0 and never opens the legacy UI',async()=>{
  const v010=fixture('2.0.0',false)
  const buildPath=new URL('../plugins/marketplace/build.mjs',import.meta.url)
  let v020,expectedSha
  if(existsSync(buildPath)){
    const {buildMarketplacePackage}=await import(buildPath.href)
    const built=await buildMarketplacePackage({version:'0.2.0',signer:author})
    expectedSha=built.archiveSha256
    v020={
      archive:built.archive,
      signature:built.signatureBytes,
      row:{
        kind:'author',
        packageId:built.packageId,
        version:built.version,
        publisher,
        authorPublisher:'shiqi',
        signingKey:built.signingKey,
        source:ordinary,
        archiveBytes:built.archive.length,
        signatureBytes:built.signatureBytes.length,
        packageSha256:built.archiveSha256,
        signatureSha256:built.signatureSha256,
      },
    }
  }else{
    v020=fixture('0.2.0',true,false,[
      {path:'PLUGIN.md',data:Buffer.from('## 独立插件市场\n')},
      {path:'ui/market-view.mjs',data:Buffer.from('export function createMarketController(){return{open:async()=>{},dispose(){}}}\n'.repeat(24))},
      {path:'ui/market.css',data:Buffer.from('.market-root{display:grid}\n'.repeat(48))},
    ])
    expectedSha=v020.row.packageSha256
  }
  const other=generateAuthorKey()
  const wrongKey={...v020.row,version:'0.2.1',signingKey:other.keyId}
  const releases=[v010,v020]
  const body=envelope(1,[...releases.map(item=>item.row),wrongKey])
  const store=new ControlStore(resolve(run,'standalone-market-020'))
  const fetcher=async url=>{
    if(url===catalogUrl)return new Response(body)
    for(const version of releases){
      const file=ordinary+version.row.packageId+'-'+version.row.version+'.s17plugin'
      if(url===file)return new Response(version.archive)
      if(url===file+'.sig.json')return new Response(version.signature)
    }
    return new Response('not found',{status:404})
  }
  const marketArchives=new CommunityArchives(resolve(run,'standalone-market-bytes'))
  const host=new Marketplace({store,source,fetcher,marketArchives,now:()=>now})

  // 1. Pure minimal core (uninstalled): zero dock contributions & resolveMarketUi returns null
  assert.equal(await host.resolveMarketUi(),null)
  assert.deepEqual(await host.dockContributions(),[])

  await host.catalog()
  assert.equal((await act(host,'install','shiqi.marketplace@2.0.0')).installed?.version,'2.0.0')
  assert.equal(await host.resolveMarketUi(),null)
  assert.deepEqual(await host.dockContributions(),[])
  await assert.rejects(host.prepare('install','shiqi.marketplace@0.2.1'),/not an upgrade/)
  const migration=await host.prepare('install','shiqi.marketplace@0.2.0')
  assert.equal(migration.migration,true)
  const stInstalled=await host.commit(migration.id)
  assert.deepEqual(stInstalled.installed,{version:'0.2.0',sha256:expectedSha,search:true})
  const uiGrant=await host.resolveMarketUi()
  assert.equal(uiGrant?.version,'0.2.0')
  assert.ok(uiGrant.uiFiles.entryBytes.length>1000)
  assert.ok(uiGrant.uiFiles.styleBytes.length>1000)
  assert.equal((await host.dockContributions()).length,1)

  // 3. Disabling shiqi.marketplace withdraws UI grant and dock contribution immediately
  await act(host,'disable')
  assert.equal(await host.resolveMarketUi(),null)
  assert.deepEqual(await host.dockContributions(),[])

  // 4. Re-enable & then uninstall shiqi.marketplace completely back to bare minimal core
  await act(host,'enable')
  assert.equal((await host.resolveMarketUi())?.version,'0.2.0')
  const stUninstalled=await act(host,'uninstall')
  assert.equal(stUninstalled.installed,null)
  assert.equal(await host.resolveMarketUi(),null)
  assert.deepEqual(await host.dockContributions(),[])

  // 5. Reinstalling v0.2.0 from bare minimal core works cleanly
  const stReinstalled=await act(host,'install','shiqi.marketplace@0.2.0')
  assert.equal(stReinstalled.installed?.version,'0.2.0')
  assert.equal(stReinstalled.enabled,true)
})

test('market archive references keep a large signed current and rollback package within the control store budget',async()=>{
  const build=version=>fixture(version,true,false,[
    {path:'README.md',data:Buffer.alloc(205*1024,97)},
    {path:'ui/market-view.mjs',data:Buffer.from('export const version='+JSON.stringify(version))},
    {path:'ui/market.css',data:Buffer.from('body{color:inherit}')},
  ])
  const v1=build('0.2.0'),v2=build('0.2.1')
  const f=scope('large-independent-market',[v1,v2])
  const host=f.broker()
  await host.catalog()
  await act(host,'install','shiqi.marketplace@0.2.0')
  await act(host,'install','shiqi.marketplace@0.2.1')
  const state=await f.store.read()
  assert.equal(state.previous.archiveDigest,v1.row.packageSha256)
  assert.equal(state.active.archiveDigest,v2.row.packageSha256)
  assert.equal(state.active.archive,undefined)
  assert.equal(state.previous.catalog,undefined)
  assert.ok(Buffer.byteLength(JSON.stringify(state))<4096)
  assert.deepEqual(await f.marketArchives.read(state.previous.archiveDigest),v1.archive)
  const cold=f.broker()
  assert.equal((await cold.resolveMarketUi()).version,'0.2.1')
  assert.equal((await act(cold,'rollback')).installed.version,'0.2.0')
  assert.equal((await cold.resolveMarketUi()).version,'0.2.0')
  await act(cold,'uninstall')
  await assert.rejects(f.marketArchives.read(state.active.archiveDigest),{code:'ENOENT'})
  await assert.rejects(f.marketArchives.read(state.previous.archiveDigest),{code:'ENOENT'})
})

test('multi-mirror catalogUrls and packageBaseUrls failover across GitHub and official server while blocking tampered mirrors and private hosts',async()=>{
  const v020=fixture('0.2.0',true,false,[
    {path:'PLUGIN.md',data:Buffer.from('## 市场多源镜像测试\n')},
    {path:'ui/market-view.mjs',data:Buffer.from('export const ok=true\n'.repeat(60))},
    {path:'ui/market.css',data:Buffer.from('.market{display:block}\n'.repeat(60))},
  ])
  const warm=skinFixture('warm','0.1.0')
  const ghCatalogUrl='https://raw.githubusercontent.com/fixture/releases/market/catalog.json'
  const officialCatalogUrl='https://market.17os.example.com/v1/catalog.json'
  const privateBadUrl='https://127.0.0.1/catalog.json'
  const officialPkgBase='https://cdn.17os.example.com/packages/{tag}/'

  const multiSource={
    catalogUrl:ghCatalogUrl,
    catalogUrls:[privateBadUrl,ghCatalogUrl,officialCatalogUrl],
    packageBaseUrls:[officialPkgBase],
    trustedPublishers:[publisher],
    catalogKeys:source.catalogKeys,
  }
  const signedCatalog=envelope(5,[v020.row,warm.row])
  const tamperedCatalog=Buffer.from(signedCatalog)
  tamperedCatalog[tamperedCatalog.length-6]^=0xff

  let ghCatalogMode='tampered'
  let cdnArchiveBroken=true
  const hits=[]
  const fetcher=async url=>{
    hits.push(url)
    if(url===ghCatalogUrl){
      if(ghCatalogMode==='down')return new Response('unavailable',{status:503})
      if(ghCatalogMode==='tampered')return new Response(tamperedCatalog)
      return new Response(signedCatalog)
    }
    if(url===officialCatalogUrl)return new Response(signedCatalog)
    if(url==='https://cdn.17os.example.com/packages/market-test/shiqi.marketplace-0.2.0.s17plugin'){
      if(cdnArchiveBroken)return new Response('gateway timeout',{status:504})
      return new Response(v020.archive)
    }
    if(url==='https://cdn.17os.example.com/packages/market-test/shiqi.marketplace-0.2.0.s17plugin.sig.json'){
      return new Response(v020.signature)
    }
    if(url===ordinary+'shiqi.marketplace-0.2.0.s17plugin')return new Response(v020.archive)
    if(url===ordinary+'shiqi.marketplace-0.2.0.s17plugin.sig.json')return new Response(v020.signature)
    if(url==='https://cdn.17os.example.com/packages/market-test/shiqi.skin.warm-0.1.0.s17plugin')return new Response(warm.archive)
    if(url==='https://cdn.17os.example.com/packages/market-test/shiqi.skin.warm-0.1.0.s17plugin.sig.json')return new Response(warm.signature)
    return new Response('not found',{status:404})
  }

  const store=new ControlStore(resolve(run,'multi-mirror-store'))
  const marketArchives=new CommunityArchives(resolve(run,'multi-mirror-archives'))
  const host=new Marketplace({store,source:multiSource,fetcher,marketArchives,now:()=>now})

  // 1. 127.0.0.1 is rejected by approved-host policy, tampered ghCatalogUrl fails Ed25519 check, and host fails over to officialCatalogUrl!
  const cat=await host.catalog()
  assert.equal(hits.includes(privateBadUrl),false,'private IP mirror must be blocked before fetch')
  assert.ok(hits.includes(ghCatalogUrl)&&hits.includes(officialCatalogUrl),'must failover from tampered mirror to healthy official mirror')
  assert.equal(cat.releases.length,2)

  // 2. Package install tries officialPkgBase first; when CDN returns 504 on .s17plugin, automatically fails over to GitHub Releases URL!
  const stMarket=await act(host,'install','shiqi.marketplace@0.2.0')
  assert.equal(stMarket.installed?.version,'0.2.0')
  assert.ok(hits.includes('https://cdn.17os.example.com/packages/market-test/shiqi.marketplace-0.2.0.s17plugin'))
  assert.ok(hits.includes(ordinary+'shiqi.marketplace-0.2.0.s17plugin'))

  // 3. Official skin install succeeds directly from official CDN mirror without hitting GitHub when CDN is healthy!
  const hitsBeforeSkin=hits.length
  const stSkin=await act(host,'install','shiqi.skin.warm@0.1.0')
  assert.equal(stSkin.skins.length,1)
  assert.equal(hits.slice(hitsBeforeSkin).some(u=>u.includes('github.com')),false,'healthy primary package mirror serves skin directly')
})

test('official catalog scales past 16 releases, projects signed release meta for future plugins, and stores CAS catalogDigest',async()=>{
  const pluginPkg=(packageId,version)=>{
    const contrib=Buffer.from(canonicalJson({
      contract:HOST_CONTRIBUTION,
      packageId,
      contributions:[{contract:HOST_CONTRIBUTION,id:'p.panel',family:'view',point:'panel',scope:'user',required:false,permissions:[]}],
    })+'\n')
    const views=Buffer.from(canonicalJson({schema:'s17.desktop.text-views/1',views:[{id:'p.panel',title:'预设中心',body:'预设工作台'}]})+'\n')
    const manifest={schema:'s17.plugin/0-candidate',publisher:{id:'shiqi',name:'十七°',signingKey:author.keyId},
      package:packageManifest({packageId,version,components:[{componentId:'app',kind:'app',transport:'none'}]}),
      compatibility:{hostContract:{min:1,max:1},platforms:['any']},contributions:{tools:[],views:[]},
      files:[
        {path:'host-contributions.v1.json',bytes:contrib.length,sha256:sha256(contrib)},
        {path:'host-views.v1.json',bytes:views.length,sha256:sha256(views)},
      ]}
    return signFixture(manifest,[{path:'host-contributions.v1.json',data:contrib},{path:'host-views.v1.json',data:views}])
  }
  const bulk=Array.from({length:24},(_,i)=>pluginPkg(`shiqi.future.p${i+1}`,'0.1.0'))
  const presetPkg=pluginPkg('shiqi.presets','0.1.0')
  const presetRowWithMeta={
    ...presetPkg.row,
    meta:{
      title:'工作台预设中心',
      summary:'一键切换极简对话、AI 研发与自定义首页布局组合预设。',
      category:'预设与效率',
      licenseType:'open-source',
      license:'MIT',
    },
  }
  const allPkgs=[first,...bulk,presetPkg]
  const body=envelope(8,[first.row,...bulk.map(x=>x.row),presetRowWithMeta])
  const store=new ControlStore(resolve(run,'scalable-official-catalog'))
  const archives=new CommunityArchives(resolve(run,'scalable-official-archives'))
  const marketArchives=new CommunityArchives(resolve(run,'scalable-official-mkt'))
  const host=new Marketplace({
    store,source,archives,marketArchives,now:()=>now,
    fetcher:async url=>{
      if(url===catalogUrl)return new Response(body)
      for(const p of allPkgs){
        const file=ordinary+p.row.packageId+'-'+p.row.version+'.s17plugin'
        if(url===file)return new Response(p.archive)
        if(url===file+'.sig.json')return new Response(p.signature)
      }
      return new Response('not found',{status:404})
    },
  })
  const cat=await host.catalog()
  assert.equal(cat.releases.length,26)
  const projectedPreset=cat.pluginReleases.find(r=>r.packageId==='shiqi.presets')
  assert.equal(projectedPreset?.title,'工作台预设中心')
  assert.equal(projectedPreset?.category,'预设与效率')
  assert.equal(projectedPreset?.licenseType,'open-source')

  await act(host,'install','shiqi.presets@0.1.0')
  const rawState=await store.read()
  const rec=rawState.community.find(r=>r.packageId==='shiqi.presets')
  assert.equal(rec.catalog,undefined,'official plugin witness must use CAS catalogDigest rather than inline base64 catalog')
  assert.match(rec.catalogDigest,/^sha256:[0-9a-f]{64}$/)
  assert.ok(Buffer.byteLength(JSON.stringify(rawState))<4096)
  const cold=new Marketplace({store,source,archives,marketArchives,now:()=>now,fetcher:async()=>{throw Error('offline')}})
  assert.equal((await cold.dockContributions()).some(c=>c.title==='预设中心'),true)
})
