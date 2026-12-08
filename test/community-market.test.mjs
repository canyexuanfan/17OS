import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync} from 'node:crypto'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {Marketplace} from '../host/marketplace.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {CommunityArchives} from '../host/community-archives.mjs'
import {admitCommunityCatalog,admitCommunitySkinCatalog,projectDeepSeekIndex} from '../plugins/marketplace/community-feed.mjs'
import {communityUrl,publicCommunityAddress} from '../plugins/marketplace/community-network.mjs'
import {packageManifest} from '../plugins/sdk/schema.mjs'
import {canonicalJson,generateAuthorKey,releaseStatement,sha256,signStatement} from '../plugins/sdk/sign.mjs'
import {AUTHOR_CONTRIBUTION_FILE,AUTHOR_SEARCH_FILE,AUTHOR_VIEW_FILE} from '../plugins/sdk/author-contribution.mjs'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {AUTHOR_FRONTEND,AUTHOR_FRONTEND_FILE} from '../plugins/sdk/author-frontend.mjs'
import {encodeTar} from '../plugins/sdk/tar.mjs'

const tmp=resolve('.workspace','tmp')
await mkdir(tmp,{recursive:true})
const run=await mkdtemp(resolve(tmp,'community-market-'))
test.after(()=>rm(run,{recursive:true,force:true}))

const catalogKey=generateKeyPairSync('ed25519')
const source={
  catalogUrl:'https://raw.githubusercontent.com/fixture/releases/test/catalog.json',
  trustedPublishers:['fixture/releases'],
  catalogKeys:{test:catalogKey.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')},
}
const makeArchives=name=>new CommunityArchives(resolve(run,name,'archives'))

function buildCommunityPkg({author,publisher='medopen',packageId='medopen/pubmed-agent',version='0.1.0',permissions=['files.read'],descriptor,
  views,services,frontend}){
  const code=Buffer.from('export default {}\n')
  const payload=[{path:'index.mjs',data:code}]
  if(descriptor)payload.unshift({path:AUTHOR_CONTRIBUTION_FILE,data:Buffer.from(canonicalJson(descriptor)+'\n')})
  if(frontend)payload.push({path:AUTHOR_FRONTEND_FILE,data:Buffer.from(canonicalJson(frontend)+'\n')})
  if(services)payload.splice(1,0,{path:AUTHOR_SEARCH_FILE,data:Buffer.from(
    canonicalJson({schema:'s17.desktop.search-services/1',services})+'\n')})
  if(views)payload.splice(1,0,{path:AUTHOR_VIEW_FILE,data:Buffer.from(
    canonicalJson({schema:'s17.desktop.text-views/1',views})+'\n')})
  payload.sort((a,b)=>a.path.localeCompare(b.path,'en'))
  const manifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:publisher,name:'MedOpen Lab',signingKey:author.keyId},
    package:packageManifest({
      packageId,
      version,
      components:[{
        componentId:'agent.main',
        kind:'tool',
        transport:'stdio',
        requestedPermissions:permissions,
      }],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{
      tools:[{
        componentId:'agent.main',
        name:'query_literature',
        description:'Search literature',
        readOnly:true,
        inputSchema:{type:'object'},
        entry:'index.mjs',
      }],
      views:[],
    },
    files:payload.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)})),
  }
  const manifestBytes=Buffer.from(JSON.stringify(manifest))
  const archive=encodeTar([
    {path:'manifest.json',data:manifestBytes},
    ...payload,
  ])
  const statement=releaseStatement({
    manifest,
    archiveSha256:sha256(archive),
    manifestSha256:sha256(manifestBytes),
  })
  const signature=Buffer.from(JSON.stringify(signStatement(statement,author.privateKeyPem)))
  return {archive,signature,archiveSha256:sha256(archive),signingKey:author.keyId}
}

test('community single-URL feed installs, upgrades with pinned key, blocks key hijack and spoofing',async()=>{
  const authorA=generateAuthorKey()
  const attacker=generateAuthorKey()
  let pkg=buildCommunityPkg({author:authorA,version:'0.1.0'})
  let feedObj={
    packageId:'medopen/pubmed-agent',
    version:'0.1.0',
    publisher:'medopen',
    signingKey:authorA.keyId,
    licenseType:'open-source',
    license:'MIT',
    repositoryUrl:'https://github.com/medopen/pubmed-agent',
    title:'临床文献检索 Agent',
    summary:'开源医学文献检索插件',
    archive:{url:'https://plugins.medopen.example.com/pkg.s17plugin',sha256:pkg.archiveSha256},
    signature:{url:'https://plugins.medopen.example.com/pkg.s17plugin.sig.json'},
  }

  const store=new ControlStore(resolve(run,'pinning'))
  const fetcher=async(url)=>{
    if(url==='https://plugins.medopen.example.com/latest.json')
      return new Response(JSON.stringify(feedObj))
    if(url==='https://plugins.medopen.example.com/pkg.s17plugin')
      return new Response(pkg.archive)
    if(url==='https://plugins.medopen.example.com/pkg.s17plugin.sig.json')
      return new Response(pkg.signature)
    return new Response('not found',{status:404})
  }

  const archives=makeArchives('pinning')
  const market=new Marketplace({store,source,fetcher,archives})

  // 1. Install v0.1.0 from single latest.json URL
  const plan1=await market.inspectCommunity('https://plugins.medopen.example.com/latest.json')
  assert.equal(plan1.scope,'community')
  assert.equal(plan1.action,'install')
  assert.equal(plan1.plugin.licenseType,'open-source')
  assert.equal(plan1.plugin.repositoryUrl,'https://github.com/medopen/pubmed-agent')
  assert.deepEqual(plan1.plugin.requestedPermissions,['files.read'])
  const st1=await market.commit(plan1.id)
  assert.equal(st1.community.length,1)
  assert.equal(st1.community[0].version,'0.1.0')

  // 2. Upgrade to v0.2.0 signed by the SAME author key succeeds
  pkg=buildCommunityPkg({author:authorA,version:'0.2.0',permissions:['files.read']})
  feedObj={...feedObj,version:'0.2.0',archive:{...feedObj.archive,sha256:pkg.archiveSha256}}
  const plan2=await market.inspectCommunity('https://plugins.medopen.example.com/latest.json')
  assert.equal(plan2.action,'upgrade')
  assert.equal(plan2.before,'0.1.0')
  assert.equal(plan2.after,'0.2.0')
  const st2=await market.commit(plan2.id)
  assert.equal(st2.community[0].version,'0.2.0')

  // 3. Reject v0.3.0 signed by a DIFFERENT key (Publisher Key Pinning)
  pkg=buildCommunityPkg({author:attacker,version:'0.3.0'})
  feedObj={...feedObj,version:'0.3.0',signingKey:attacker.keyId,archive:{...feedObj.archive,sha256:pkg.archiveSha256}}
  await assert.rejects(
    market.inspectCommunity('https://plugins.medopen.example.com/latest.json'),
    /公钥锁定拦截/,
  )

  pkg=buildCommunityPkg({author:authorA,publisher:'other-studio',version:'0.3.0'})
  feedObj={...feedObj,publisher:'other-studio',signingKey:authorA.keyId,archive:{...feedObj.archive,sha256:pkg.archiveSha256}}
  await assert.rejects(market.inspectCommunity('https://plugins.medopen.example.com/latest.json'),/发布者锁定拦截/)

  // 4. Cold-open preserves installed community plugin; disable & uninstall work cleanly
  const cold=new Marketplace({store,source,fetcher,archives})
  assert.equal((await cold.status()).community[0].version,'0.2.0')
  assert.deepEqual(await archives.read((await cold.status()).community[0].sha256),
    buildCommunityPkg({author:authorA,version:'0.2.0',permissions:['files.read']}).archive)
  const disPlan=await cold.prepareCommunity('disable','medopen/pubmed-agent')
  assert.equal((await cold.commit(disPlan.id)).community[0].enabled,false)
  const rmPlan=await cold.prepareCommunity('uninstall','medopen/pubmed-agent')
  assert.equal((await cold.commit(rmPlan.id)).community.length,0)
})

test('community GitHub repo URL resolves /releases/latest and rejects official namespace spoofing',async()=>{
  const author=generateAuthorKey()
  const pkg=buildCommunityPkg({author,packageId:'lexlab/contract-review',version:'1.0.0',permissions:[]})
  const spoofPkg=buildCommunityPkg({author,packageId:'shiqi.fake-official',version:'1.0.0',permissions:[]})

  const store=new ControlStore(resolve(run,'github'))
  const fetcher=async(url)=>{
    if(url==='https://api.github.com/repos/lexlab/contract-review/releases/latest'){
      return new Response(JSON.stringify({
        draft:false,
        name:'商事合同审查插件',
        body:'本地合同风险核查',
        license:{spdx_id:'Apache-2.0'},
        assets:[
          {name:'lexlab_contract-review-1.0.0.s17plugin',browser_download_url:'https://github.com/lexlab/contract-review/releases/download/v1.0.0/pkg.s17plugin'},
          {name:'lexlab_contract-review-1.0.0.s17plugin.sig.json',browser_download_url:'https://github.com/lexlab/contract-review/releases/download/v1.0.0/pkg.s17plugin.sig.json'},
        ],
      }))
    }
    if(url==='https://github.com/lexlab/contract-review/releases/download/v1.0.0/pkg.s17plugin')
      return new Response(pkg.archive)
    if(url==='https://github.com/lexlab/contract-review/releases/download/v1.0.0/pkg.s17plugin.sig.json')
      return new Response(pkg.signature)
    if(url==='https://evil.example.com/spoof.json'){
      return new Response(JSON.stringify({
        packageId:'shiqi.fake-official',
        version:'1.0.0',
        publisher:'evil',
        signingKey:author.keyId,
        licenseType:'proprietary',
        title:'伪造插件',
        summary:'试图使用保留命名空间',
        archive:{url:'https://evil.example.com/a.s17plugin',sha256:spoofPkg.archiveSha256},
        signature:{url:'https://evil.example.com/a.s17plugin.sig.json'},
      }))
    }
    return new Response('not found',{status:404})
  }

  const market=new Marketplace({store,source,fetcher,archives:makeArchives('github')})
  const ghPlan=await market.inspectCommunity('https://github.com/lexlab/contract-review')
  assert.equal(ghPlan.plugin.packageId,'lexlab/contract-review')
  assert.equal(ghPlan.plugin.licenseType,'open-source')
  assert.equal(ghPlan.plugin.repositoryUrl,'https://github.com/lexlab/contract-review')
  await market.commit(ghPlan.id)
  assert.equal((await market.status()).community.length,1)

  await assert.rejects(
    market.inspectCommunity('https://evil.example.com/spoof.json'),
    /reserved/,
  )
})

test('community admission blocks official publisher spoofing and preserves signed OVERVIEW.md across cold-open',async()=>{
  const author=generateAuthorKey()
  // 1. Attempting to spoof publisher.id = "shiqi" inside a non-reserved packageId is rejected
  const spoofPublisherManifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'shiqi',name:'十七°OS',signingKey:author.keyId},
    package:packageManifest({packageId:'acme/innocent-name',version:'1.0.0',
      components:[{componentId:'agent.main',kind:'tool',transport:'stdio',requestedPermissions:[]}]}),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[{componentId:'agent.main',name:'ping',description:'ping',readOnly:true,inputSchema:{type:'object'},entry:'index.mjs'}],views:[]},
    files:[{path:'index.mjs',bytes:18,sha256:sha256(Buffer.from('export default {}\n'))}],
  }
  const spoofManifestBytes=Buffer.from(JSON.stringify(spoofPublisherManifest))
  const spoofArchive=encodeTar([{path:'manifest.json',data:spoofManifestBytes},{path:'index.mjs',data:Buffer.from('export default {}\n')}])
  const spoofSig=Buffer.from(JSON.stringify(signStatement(releaseStatement({
    manifest:spoofPublisherManifest,archiveSha256:sha256(spoofArchive),manifestSha256:sha256(spoofManifestBytes),
  }),author.privateKeyPem)))

  // 2. Legitimate third-party package bundling PLUGIN.md (standard primary filename, with README.md also present to prove priority)
  const code=Buffer.from('export default {}\n')
  const pluginMd=Buffer.from('## 功能亮点\n- 标准 PLUGIN.md 优先作为详情页介绍展示\n')
  const readmeMd=Buffer.from('# Developer Build Guide\nnpm test\n')
  const payload=[
    {path:'PLUGIN.md',data:pluginMd},
    {path:'README.md',data:readmeMd},
    {path:'index.mjs',data:code},
  ]
  const validManifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'medopen',name:'MedOpen Lab',signingKey:author.keyId},
    package:packageManifest({packageId:'medopen/overview-demo',version:'1.0.0',
      components:[{componentId:'agent.main',kind:'tool',transport:'stdio',requestedPermissions:[]}]}),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[{componentId:'agent.main',name:'ping',description:'ping',readOnly:true,inputSchema:{type:'object'},entry:'index.mjs'}],views:[]},
    files:payload.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)})),
  }
  const validManifestBytes=Buffer.from(JSON.stringify(validManifest))
  const validArchive=encodeTar([{path:'manifest.json',data:validManifestBytes},...payload])
  const validSig=Buffer.from(JSON.stringify(signStatement(releaseStatement({
    manifest:validManifest,archiveSha256:sha256(validArchive),manifestSha256:sha256(validManifestBytes),
  }),author.privateKeyPem)))

  const store=new ControlStore(resolve(run,'publisher-fence'))
  const archives=makeArchives('publisher-fence')
  const fetcher=async(url)=>{
    if(url==='https://evil.example.com/spoof-pub.json'){
      return new Response(JSON.stringify({
        packageId:'acme/innocent-name',version:'1.0.0',publisher:'shiqi',signingKey:author.keyId,
        licenseType:'proprietary',title:'普通名称',summary:'试图冒充官方发布者',
        archive:{url:'https://evil.example.com/p.s17plugin',sha256:sha256(spoofArchive)},
        signature:{url:'https://evil.example.com/p.s17plugin.sig.json'},
      }))
    }
    if(url==='https://api.github.com/repos/evil-actor/innocent-name/releases/latest'){
      return new Response(JSON.stringify({
        draft:false,name:'普通插件',body:'简介',
        assets:[
          {name:'p.s17plugin',browser_download_url:'https://github.com/evil-actor/innocent-name/releases/download/v1.0.0/p.s17plugin'},
          {name:'p.s17plugin.sig.json',browser_download_url:'https://github.com/evil-actor/innocent-name/releases/download/v1.0.0/p.s17plugin.sig.json'},
        ],
      }))
    }
    if(url.endsWith('/p.s17plugin'))return new Response(spoofArchive)
    if(url.endsWith('/p.s17plugin.sig.json'))return new Response(spoofSig)
    if(url==='https://plugins.medopen.example.com/overview.json'){
      return new Response(JSON.stringify({
        packageId:'medopen/overview-demo',version:'1.0.0',publisher:'medopen',signingKey:author.keyId,
        licenseType:'proprietary',title:'详情页演示插件',summary:'卡片两行短简介',
        archive:{url:'https://plugins.medopen.example.com/o.s17plugin',sha256:sha256(validArchive)},
        signature:{url:'https://plugins.medopen.example.com/o.s17plugin.sig.json'},
      }))
    }
    if(url.endsWith('/o.s17plugin'))return new Response(validArchive)
    if(url.endsWith('/o.s17plugin.sig.json'))return new Response(validSig)
    return new Response('not found',{status:404})
  }

  const market=new Marketplace({store,source,fetcher,archives})
  await assert.rejects(market.inspectCommunity('https://evil.example.com/spoof-pub.json'),/reserved/)
  await assert.rejects(market.inspectCommunity('https://github.com/evil-actor/innocent-name'),/reserved/)

  const plan=await market.inspectCommunity('https://plugins.medopen.example.com/overview.json')
  assert.match(plan.plugin.overview,/功能亮点/)
  await market.commit(plan.id)
  const cold=new Marketplace({store,source,fetcher,archives})
  assert.match((await cold.status()).community[0].overview,/功能亮点/)
})

test('curated cards are visible without network and install only the release pinned by the host',async()=>{
  const author=generateAuthorKey()
  const pkg=buildCommunityPkg({author,packageId:'example/catalog-plugin',version:'1.0.0',permissions:[]})
  const listing={packageId:'example/catalog-plugin',version:'1.0.0',publisher:'medopen',signingKey:author.keyId,
    sourceUrl:'https://example.com/latest.json',title:'目录测试插件',licenseType:'proprietary',
    archive:{url:'https://example.com/example.s17plugin',sha256:pkg.archiveSha256},
    signature:{url:'https://example.com/example.s17plugin.sig.json'}}
  const serialized=JSON.stringify({schema:'s17.market.community-catalog/1',entries:[listing]})
  const communityCatalog=admitCommunityCatalog(Buffer.from(serialized))
  const store=new ControlStore(resolve(run,'catalog'))
  const archives=makeArchives('catalog')
  const fetched=[]
  let directoryReads=0
  const market=new Marketplace({store,source,communityCatalog:()=>{directoryReads++;return communityCatalog},archives,fetcher:async url=>{
    fetched.push(url)
    return new Response(url.endsWith('.sig.json')?pkg.signature:pkg.archive)
  }})
  assert.equal((await market.status()).communityCatalog,undefined)
  assert.equal(directoryReads,0)
  assert.equal((await market.status(true)).communityCatalog[0].title,'目录测试插件')
  assert.equal(directoryReads,1)
  assert.deepEqual(fetched,[])
  await assert.rejects(market.inspectCommunityListing('unlisted'),/没有十七°OS/)
  const plan=await market.inspectCommunityListing(listing.packageId)
  assert.equal(plan.plugin.envelope,undefined)
  assert.deepEqual(fetched,[listing.archive.url,listing.signature.url])
  assert.equal((await market.status()).community.length,0)
  await market.commit(plan.id)
  const stored=(await market.status()).community[0]
  assert.equal(stored.delivery,'stored')
  assert.equal(stored.archiveSignature,undefined)
  const dis=await market.prepareCommunity('disable',listing.packageId)
  await market.commit(dis.id)
  await writeFile(resolve(archives.root,pkg.archiveSha256.slice(7)+'.s17plugin'),Buffer.from('changed'))
  const en=await market.prepareCommunity('enable',listing.packageId)
  await assert.rejects(market.commit(en.id),/digest changed/)
  assert.equal((await market.status()).community[0].enabled,false)
  assert.throws(()=>admitCommunityCatalog(Buffer.from(JSON.stringify({schema:'s17.market.community-catalog/1',entries:[listing,listing]}))),/duplicate/)
})

test('signed author contributions gate both market entries and are checked again on cold re-enable',async()=>{
  const author=generateAuthorKey(), packageId='example/notes'
  const sourceUrl='https://example.com/latest.json'
  const row={contract:HOST_CONTRIBUTION,id:'notes.panel',family:'view',point:'panel',scope:'user',
    required:false,permissions:['files.read']}
  const descriptor={contract:HOST_CONTRIBUTION,packageId,contributions:[row]}
  let pkg, feed
  function publish(version,declaration){
    pkg=buildCommunityPkg({author,packageId,version,descriptor:declaration})
    feed={packageId,version,publisher:'medopen',signingKey:author.keyId,licenseType:'proprietary',sourceUrl,
      archive:{url:'https://example.com/notes.s17plugin',sha256:pkg.archiveSha256},
      signature:{url:'https://example.com/notes.s17plugin.sig.json'}}
  }
  const store=new ControlStore(resolve(run,'signed-contributions'))
  const archives=makeArchives('signed-contributions')
  const openMarket=()=>new Marketplace({store,source,archives,
    communityCatalog:admitCommunityCatalog(Buffer.from(JSON.stringify({schema:'s17.market.community-catalog/1',entries:[feed]}))),
    fetcher:async url=>new Response(url===sourceUrl?JSON.stringify(feed):url.endsWith('.sig.json')?pkg.signature:pkg.archive),
  })
  publish('1.0.0',descriptor)
  const market=openMarket()
  const installed=await market.commit((await market.inspectCommunityListing(packageId)).id)
  assert.equal(installed.community[0].delivery,'stored')
  const cold=openMarket()
  const disabled=await cold.commit((await cold.prepareCommunity('disable',packageId)).id)
  assert.equal(disabled.community[0].enabled,false)
  const enabled=await cold.commit((await cold.prepareCommunity('enable',packageId)).id)
  assert.equal(enabled.community[0].enabled,true)
  const enabledState=await store.read()
  publish('2.0.0',{...descriptor,contributions:[{...row,required:true}]})
  const upgraded=openMarket()
  await assert.rejects(upgraded.inspectCommunity(sourceUrl),/不支持插件的必需贡献：notes.panel/)
  await assert.rejects(upgraded.inspectCommunityListing(packageId),/不支持插件的必需贡献：notes.panel/)
  assert.deepEqual(await store.read(),enabledState)

  // Model an older saved archive whose author declaration the older host did not inspect.
  await archives.put(pkg.archiveSha256,pkg.archive)
  const previouslyStored={...enabledState,revision:enabledState.revision+1,community:[{...enabledState.community[0],
    enabled:false,version:feed.version,sha256:pkg.archiveSha256,archiveSignature:pkg.signature.toString('base64')}]}
  await store.write(previouslyStored)
  const reopened=openMarket()
  const plan=await reopened.prepareCommunity('enable',packageId)
  await assert.rejects(reopened.commit(plan.id),/不支持插件的必需贡献：notes.panel/)
  assert.deepEqual(await store.read(),previouslyStored)
  publish('3.0.0',{...descriptor,packageId:'example/other'})
  await assert.rejects(reopened.inspectCommunity(sourceUrl),/插件接入声明无效/)
  publish('3.0.0',{...descriptor,contributions:[{...row,permissions:['files.write']}]})
  await assert.rejects(reopened.inspectCommunity(sourceUrl),/插件接入声明无效/)
})

test('signed author views and a background search follow upgrade, withdrawal and rollback',async()=>{
  const author=generateAuthorKey(), packageId='example/text-views'
  const sourceUrl='https://example.com/views.json'
  const descriptor={contract:HOST_CONTRIBUTION,packageId,contributions:[
    ...['panel','rail','global-tab','settings'].map(point=>({
      contract:HOST_CONTRIBUTION,id:point,family:'view',point,scope:'user',required:true,permissions:[],
    })),
    {contract:HOST_CONTRIBUTION,id:'search',family:'service',point:'service',scope:'user',required:true,permissions:[]},
  ]}
  let pkg,feed
  function publish(version,railTarget='panel',signer=author){
    pkg=buildCommunityPkg({author:signer,packageId,version,descriptor,permissions:[],
      services:[{id:'search',records:['text '+version,'other']}],views:[
      {id:'panel',title:'Signed Panel',body:'Panel '+version},
      {id:'rail',title:'Signed Rail',target:railTarget},
      {id:'global-tab',title:'Signed Tab',target:'panel'},
      {id:'settings',title:'Signed Settings',body:'Settings '+version},
    ]})
    feed={packageId,version,publisher:'medopen',signingKey:signer.keyId,licenseType:'proprietary',sourceUrl,
      archive:{url:'https://example.com/views.s17plugin',sha256:pkg.archiveSha256},
      signature:{url:'https://example.com/views.s17plugin.sig.json'}}
  }
  const store=new ControlStore(resolve(run,'view-lifecycle'))
  const archives=makeArchives('view-lifecycle')
  const openMarket=()=>new Marketplace({store,source,archives,fetcher:async url=>
    new Response(url===sourceUrl?JSON.stringify(feed):url.endsWith('.sig.json')?pkg.signature:pkg.archive)})
  const market=openMarket()
  publish('1.0.0')
  assert.deepEqual(await market.dockContributions(),[])
  await market.commit((await market.inspectCommunity(sourceUrl)).id)
  const [panel,settings]=await market.dockContributions()
  assert.deepEqual([panel.body,panel.railTitle,panel.tabTitle,settings.kind,settings.body],
    ['Panel 1.0.0','Signed Rail','Signed Tab','settings','Settings 1.0.0'])
  const filter=(records,query)=>records.filter(item=>item.includes(query))
  assert.deepEqual(await market.searchAuthorService(packageId,'search','text',filter),['text 1.0.0'])
  await assert.rejects(market.searchAuthorService('outside','search','text',filter),/grant unavailable/)

  publish('2.0.0','other-package.panel')
  await assert.rejects(market.inspectCommunity(sourceUrl),/同包面板/)
  assert.deepEqual(await market.dockContributions(),[panel,settings])
  publish('2.0.0')
  await market.commit((await market.inspectCommunity(sourceUrl)).id)
  const cold=openMarket()
  const [current]=await cold.dockContributions()
  assert.deepEqual([current.panelId,current.body],[panel.panelId,'Panel 2.0.0'])
  assert.equal((await cold.status()).community[0].previousVersion,'1.0.0')
  const ready=Promise.withResolvers(), reply=Promise.withResolvers()
  const active=cold.searchAuthorService(packageId,'search','text',records=>{
    ready.resolve(records)
    return reply.promise
  })
  assert.deepEqual(await ready.promise,['text 2.0.0','other'])
  await cold.commit((await cold.prepareCommunity('disable',packageId)).id)
  reply.resolve(['text 2.0.0'])
  await assert.rejects(active,/grant changed/)
  await assert.rejects(cold.searchAuthorService(packageId,'search','text',filter),/grant unavailable/)
  assert.deepEqual(await cold.dockContributions(),[])
  await cold.commit((await cold.prepareCommunity('rollback',packageId)).id)
  assert.deepEqual(await cold.dockContributions(),[])
  await cold.commit((await cold.prepareCommunity('enable',packageId)).id)
  assert.deepEqual(await cold.dockContributions(),[panel,settings])
  assert.deepEqual(await cold.searchAuthorService(packageId,'search','text',filter),['text 1.0.0'])
  await cold.commit((await cold.prepareCommunity('uninstall',packageId)).id)
  publish('1.0.0','panel',generateAuthorKey())
  await cold.commit((await cold.inspectCommunity(sourceUrl)).id)
  const [otherSigner]=await cold.dockContributions()
  assert.notEqual(otherSigner.packageId,panel.packageId)
  assert.notEqual(otherSigner.panelId,panel.panelId)
})

test('signed frontend actions and form values are scoped, validated and generation-bound',async()=>{
  const packageId='example/frontend', sourceUrl='https://example.com/frontend.json'
  const author=generateAuthorKey()
  const contributions=[
    ['panel','view','panel'],['settings','view','settings'],['navigate','action','command'],
    ['notice','action','notification'],['preferences','declaration','form'],
  ].map(([id,family,point])=>({contract:HOST_CONTRIBUTION,id,family,point,scope:'user',required:true,permissions:[]}))
  const views=[{id:'panel',title:'Author panel',body:'Author body'},
    {id:'settings',title:'Author settings',body:'Signed form'}]
  const fields=[
    {id:'name',label:'Name',type:'text',default:'Sample',required:true,maxLength:30},
    {id:'pages',label:'Pages',type:'integer',default:8,min:1,max:20},
    {id:'alerts',label:'Alerts',type:'boolean',default:false},
    {id:'density',label:'Density',type:'select',default:'normal',options:[
      {value:'normal',label:'Normal'},{value:'compact',label:'Compact'}]},
  ]
  let pkg, feed
  function publish(version,signer=author,{target='settings',formVersion=1}={}){
    const frontend={schema:AUTHOR_FRONTEND,views:[{id:'panel',actions:['navigate','notice']}],
      actions:[{id:'navigate',title:'Open preferences',kind:'open-view',target},
        {id:'notice',title:'Record',kind:'notice',target:'Plugin event'}],
      forms:[{id:'preferences',view:'settings',version:formVersion,fields}],declarations:[]}
    pkg=buildCommunityPkg({author:signer,packageId,version,views,frontend,permissions:[],
      descriptor:{contract:HOST_CONTRIBUTION,packageId,contributions}})
    feed={packageId,publisher:'medopen',version,signingKey:signer.keyId,licenseType:'proprietary',sourceUrl,
      archive:{url:'https://example.com/frontend.s17plugin',sha256:pkg.archiveSha256},
      signature:{url:'https://example.com/frontend.s17plugin.sig.json'}}
  }
  const store=new ControlStore(resolve(run,'frontend'))
  const archives=makeArchives('frontend')
  const openMarket=()=>new Marketplace({store,source,archives,fetcher:async url=>
    new Response(url===sourceUrl?JSON.stringify(feed):url.endsWith('.sig.json')?pkg.signature:pkg.archive)})
  const market=openMarket()
  async function bindings(owner){
    const list=await owner.dockContributions()
    const settings=list.find(row=>row.form)
    const action=list.find(row=>row.id==='navigate')
    return {form:{...settings.lease,id:settings.panelId},action:{...action.lease,id:action.id},settings}
  }
  const defaults={name:'Sample',pages:8,alerts:false,density:'normal'}
  const modified={name:'示例',pages:12,alerts:true,density:'compact'}
  publish('1.0.0',author,{target:'outside'})
  await assert.rejects(market.inspectCommunity(sourceUrl),/同包的有效贡献/)
  publish('1.0.0')
  await market.commit((await market.inspectCommunity(sourceUrl)).id)
  const secured=await bindings(market)
  assert.deepEqual(await market.runAuthorAction(secured.action),
    {kind:'settings',packageId:secured.settings.packageId,panelId:secured.settings.panelId})
  assert.deepEqual(await market.runAuthorAction({...secured.action,id:'notice'}),{kind:'notice',text:'Plugin event'})
  await assert.rejects(market.runAuthorAction({...secured.action,id:'undeclared'}),/grant unavailable/)
  assert.deepEqual(await market.readAuthorSettings(secured.form),{revision:0,values:defaults})
  const invalid={...defaults,name:' ',pages:21,alerts:'true',density:'unknown'}
  assert.deepEqual(await market.saveAuthorSettings(secured.form,0,invalid),
    {status:'invalid',fields:['name','pages','alerts','density']})
  assert.equal((await market.saveAuthorSettings(secured.form,0,{...modified,foreign:true})).status,'invalid')
  assert.deepEqual(await market.readAuthorSettings(secured.form),{revision:0,values:defaults})
  assert.deepEqual(await market.saveAuthorSettings(secured.form,0,modified),{status:'saved',revision:1,values:modified})
  assert.deepEqual(await market.saveAuthorSettings(secured.form,0,defaults),{status:'conflict'})
  const cold=openMarket()
  assert.deepEqual(await cold.readAuthorSettings(secured.form),{revision:1,values:modified})
  assert.equal((await cold.status()).community[0].uiSettings,undefined)
  await cold.commit((await cold.prepareCommunity('disable',packageId)).id)
  assert.deepEqual(await cold.dockContributions(),[])
  await assert.rejects(cold.runAuthorAction(secured.action),/grant unavailable/)
  await assert.rejects(cold.saveAuthorSettings(secured.form,1,defaults),/grant unavailable/)
  await cold.commit((await cold.prepareCommunity('enable',packageId)).id)
  const revived=await bindings(cold)
  await assert.rejects(cold.readAuthorSettings(secured.form),/grant unavailable/)
  assert.deepEqual(await cold.readAuthorSettings(revived.form),{revision:1,values:modified})
  publish('2.0.0',author,{formVersion:2})
  await cold.commit((await cold.inspectCommunity(sourceUrl)).id)
  const upgraded=await bindings(cold)
  assert.equal(upgraded.form.id,revived.form.id)
  await assert.rejects(cold.runAuthorAction(revived.action),/grant unavailable/)
  assert.deepEqual(await cold.readAuthorSettings(upgraded.form),{revision:1,values:defaults})
  await cold.commit((await cold.prepareCommunity('rollback',packageId)).id)
  assert.deepEqual(await cold.readAuthorSettings((await bindings(cold)).form),{revision:1,values:modified})
})

test('signed session composer appears only for an enabled declared contribution',async()=>{
  const author=generateAuthorKey(), packageId='example/conversation', sourceUrl='https://example.com/conversation.json'
  const composer={contract:HOST_CONTRIBUTION,id:'compose',family:'view',point:'composer',
    scope:'session',required:true,permissions:[]}
  let pkg, feed
  function publish(contributions,views,version='1.0.0'){
    const descriptor={contract:HOST_CONTRIBUTION,packageId,contributions}
    pkg=buildCommunityPkg({author,packageId,version,views,descriptor,permissions:[]})
    feed={packageId,version,publisher:'medopen',signingKey:author.keyId,licenseType:'proprietary',sourceUrl,
      archive:{url:'https://example.com/conversation.s17plugin',sha256:pkg.archiveSha256},
      signature:{url:'https://example.com/conversation.s17plugin.sig.json'}}
  }
  const view={id:'compose',title:'开始对话',body:'描述你要完成的工作'}
  const store=new ControlStore(resolve(run,'composer')), archives=makeArchives('composer')
  const makeMarket=()=>new Marketplace({store,source,archives,fetcher:async url=>
    new Response(url===sourceUrl?JSON.stringify(feed):url.endsWith('.sig.json')?pkg.signature:pkg.archive)})
  const market=makeMarket()
  publish([composer],[{...view,body:''}])
  await assert.rejects(market.inspectCommunity(sourceUrl),/首页输入声明无效/)
  publish([composer,{...composer,id:'other'}],[view,{...view,id:'other'}])
  await assert.rejects(market.inspectCommunity(sourceUrl),/首页输入声明无效/)
  publish([{...composer,scope:'workspace'}],[view])
  await assert.rejects(market.inspectCommunity(sourceUrl),/必需贡献/)
  assert.deepEqual(await market.dockContributions(),[])
  publish([composer],[view])
  await market.commit((await market.inspectCommunity(sourceUrl)).id)
  const [first]=await market.dockContributions()
  assert.equal(first.kind,'composer')
  assert.equal(first.title,view.title)
  assert.ok(first.lease.activation)
  const cold=makeMarket()
  await cold.commit((await cold.prepareCommunity('disable',packageId)).id)
  assert.deepEqual(await cold.dockContributions(),[])
  await cold.commit((await cold.prepareCommunity('enable',packageId)).id)
  const [restored]=await cold.dockContributions()
  assert.equal(restored.panelId,first.panelId)
  assert.notEqual(restored.lease.activation,first.lease.activation)
  await cold.commit((await cold.prepareCommunity('uninstall',packageId)).id)
  assert.deepEqual(await cold.dockContributions(),[])
})

test('DeepSeek Harness v1 is isolated as browse-only data and private network targets are rejected',async()=>{
  const index={format:1,title:'DSH',plugins:[{name:'@team/dsh-notes',title:{zh:'笔记',en:'Notes'},versions:[
    {version:'1.0.0',source:{type:'npm'}},{version:'2.0.0',source:{type:'git',url:'https://github.com/team/notes',commit:'a'.repeat(40)}},
  ]}]}
  const rows=projectDeepSeekIndex(index)
  assert.deepEqual(rows.map(row=>[row.title,row.version,row.previewOnly]),[['笔记','2.0.0',true]])
  const market=new Marketplace({store:new ControlStore(resolve(run,'dsh')),source,
    fetcher:async()=>new Response(JSON.stringify(index))})
  assert.equal((await market.inspectCommunity('https://example.com/index.json')).kind,'deepseek-index')
  assert.equal((await market.status()).community.length,0)
  await assert.rejects(market.commit('fake-ticket'),/confirmation expired/)
  assert.throws(()=>projectDeepSeekIndex({...index,format:2}),/不支持/)
  assert.equal(communityUrl('https://127.0.0.1/latest.json'),undefined)
  assert.equal(communityUrl('https://198.18.0.38/latest.json'),undefined)
  assert.equal(communityUrl('https://name.local/latest.json'),undefined)
  assert.equal(publicCommunityAddress('192.168.1.1'),false)
  assert.equal(publicCommunityAddress('::ffff:127.0.0.1'),false)
  assert.equal(publicCommunityAddress('198.18.0.38'),true)
  assert.equal(publicCommunityAddress('1.1.1.1'),true)
})

test('community skin catalog and third-party zero-permission skins stay physically isolated from plugins',async()=>{
  const author=generateAuthorKey()
  const palette={paper:'#ffffff',raised:'#fafafa',soft:'#eeeeee',ink:'#121212',muted:'#444444',accent:'#0f766a',accentText:'#ffffff'}
  function buildThirdPartySkin({version='1.0.0',permissions=[],lowContrast=false}={}){
    const badPalette={...palette,accentText:'#0f766a'}
    const skinAsset=Buffer.from('S17SKN01'+JSON.stringify({
      schemaVersion:1,kind:'skin',packageId:'desktop.skin',version,
      entries:[{id:'nordic',name:'北欧雾青',light:lowContrast?badPalette:palette,dark:palette}],
    }))
    const pluginMd=Buffer.from('## 皮肤介绍\n- 清爽北欧雾青配色，零系统权限\n')
    const payload=[{path:'PLUGIN.md',data:pluginMd},{path:'appearance.s17skin',data:skinAsset}]
    const manifest={
      schema:'s17.plugin/0-candidate',
      publisher:{id:'studio-nord',name:'Studio Nord',signingKey:author.keyId},
      package:packageManifest({
        packageId:'studio-nord/nordic-theme',
        version,
        components:[{componentId:'skin.palette',kind:'app',transport:'none',requestedPermissions:permissions}],
      }),
      compatibility:{hostContract:{min:1,max:1},platforms:['any']},
      contributions:{tools:[],views:[]},
      files:payload.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)})),
    }
    const manifestBytes=Buffer.from(JSON.stringify(manifest))
    const archive=encodeTar([{path:'manifest.json',data:manifestBytes},...payload])
    const statement=releaseStatement({manifest,archiveSha256:sha256(archive),manifestSha256:sha256(manifestBytes)})
    const signature=Buffer.from(JSON.stringify(signStatement(statement,author.privateKeyPem)))
    return {archive,signature,sha:sha256(archive)}
  }

  let skinPkg=buildThirdPartySkin({version:'1.0.0'})
  const toolPkg=buildCommunityPkg({author,packageId:'studio-nord/code-tool',version:'1.0.0'})
  const skinFeedUrl='https://themes.nord.example.com/latest.json'
  const toolFeedUrl='https://themes.nord.example.com/tool-latest.json'
  let skinListing={
    packageId:'studio-nord/nordic-theme',version:'1.0.0',publisher:'studio-nord',signingKey:author.keyId,
    sourceUrl:skinFeedUrl,title:'北欧雾青',summary:'清爽第三方暖灰雾青皮肤',licenseType:'open-source',
    repositoryUrl:'https://github.com/studio-nord/nordic-theme',
    archive:{url:'https://themes.nord.example.com/skin.s17plugin',sha256:skinPkg.sha},
    signature:{url:'https://themes.nord.example.com/skin.s17plugin.sig.json'},
  }

  // Schema isolation: plugin catalog schema cannot be admitted as skin catalog and vice versa
  assert.throws(()=>admitCommunitySkinCatalog(Buffer.from(JSON.stringify({schema:'s17.market.community-catalog/1',entries:[]}))),/invalid community catalog/)
  assert.throws(()=>admitCommunityCatalog(Buffer.from(JSON.stringify({schema:'s17.market.community-skin-catalog/1',entries:[]}))),/invalid community catalog/)

  const communitySkinCatalog=admitCommunitySkinCatalog(Buffer.from(JSON.stringify({
    schema:'s17.market.community-skin-catalog/1',
    entries:[skinListing],
  })))

  const store=new ControlStore(resolve(run,'community-skins'))
  const archives=makeArchives('community-skins')
  const openMarket=()=>new Marketplace({
    store,source,archives,communitySkinCatalog,
    fetcher:async url=>{
      if(url===skinFeedUrl)return new Response(JSON.stringify(skinListing))
      if(url.endsWith('/skin.s17plugin'))return new Response(skinPkg.archive)
      if(url.endsWith('/skin.s17plugin.sig.json'))return new Response(skinPkg.signature)
      if(url===toolFeedUrl)return new Response(JSON.stringify({
        packageId:'studio-nord/code-tool',version:'1.0.0',publisher:'medopen',signingKey:author.keyId,
        licenseType:'proprietary',title:'工具插件',summary:'可执行工具插件',
        archive:{url:'https://themes.nord.example.com/tool.s17plugin',sha256:toolPkg.archiveSha256},
        signature:{url:'https://themes.nord.example.com/tool.s17plugin.sig.json'},
      }))
      if(url.endsWith('/tool.s17plugin'))return new Response(toolPkg.archive)
      if(url.endsWith('/tool.s17plugin.sig.json'))return new Response(toolPkg.signature)
      return new Response('not found',{status:404})
    },
  })

  const market=openMarket()
  // Cross-market fence: skin rejected in Plugin Market, executable plugin rejected in Skin Market
  await assert.rejects(market.inspectCommunity(skinFeedUrl,()=>true,'plugin'),/皮肤市场/)
  await assert.rejects(market.inspectCommunity(toolFeedUrl,()=>true,'skin'),/插件市场/)

  // Valid third-party skin installs cleanly into communitySkins, leaving community (plugins) empty!
  const plan1=await market.inspectCommunityListing('studio-nord/nordic-theme',()=>true,'skin')
  assert.equal(plan1.artifactKind,'skin')
  assert.match(plan1.plugin.overview,/皮肤介绍/)
  const st1=await market.commit(plan1.id)
  assert.equal(st1.community.length,0)
  assert.equal(st1.communitySkins.length,1)
  assert.equal(st1.communitySkins[0].version,'1.0.0')

  // Upgrade to v1.1.0, disable, rollback to v1.0.0, re-enable
  skinPkg=buildThirdPartySkin({version:'1.1.0'})
  skinListing={...skinListing,version:'1.1.0',archive:{...skinListing.archive,sha256:skinPkg.sha}}
  await market.commit((await market.inspectCommunity(skinFeedUrl,()=>true,'skin')).id)
  const cold=openMarket()
  assert.equal((await cold.status()).communitySkins[0].version,'1.1.0')
  await cold.commit((await cold.prepareCommunity('disable','studio-nord/nordic-theme')).id)
  await cold.commit((await cold.prepareCommunity('rollback','studio-nord/nordic-theme')).id)
  await cold.commit((await cold.prepareCommunity('enable','studio-nord/nordic-theme')).id)
  assert.equal((await cold.status()).communitySkins[0].version,'1.0.0')

  // Skin requesting permissions or low contrast is strictly rejected
  skinPkg=buildThirdPartySkin({version:'1.2.0',permissions:['files.read']})
  skinListing={...skinListing,version:'1.2.0',archive:{...skinListing.archive,sha256:skinPkg.sha}}
  await assert.rejects(cold.inspectCommunity(skinFeedUrl,()=>true,'skin'),/系统权限/)

  skinPkg=buildThirdPartySkin({version:'1.3.0',lowContrast:true})
  skinListing={...skinListing,version:'1.3.0',archive:{...skinListing.archive,sha256:skinPkg.sha}}
  await assert.rejects(cold.inspectCommunity(skinFeedUrl,()=>true,'skin'),/contrast/)
})

test('author rail contributions follow chronological install order, preserve slot across upgrades, and scale past 8 plugins',async()=>{
  const author=generateAuthorKey()
  const releases=new Map()
  function publishRailPlugin(slug,railLabel,version='1.0.0'){
    const packageId=`medopen/${slug}`
    const sourceUrl=`https://plugins.medopen.example.com/${slug}.json`
    const descriptor={
      contract:HOST_CONTRIBUTION,
      packageId,
      contributions:[
        {contract:HOST_CONTRIBUTION,id:'main',family:'view',point:'panel',scope:'user',required:true,permissions:[]},
        {contract:HOST_CONTRIBUTION,id:'rail',family:'view',point:'rail',scope:'user',required:false,permissions:[]},
      ],
    }
    const views=[
      {id:'main',title:`面板 ${railLabel}`,body:`正文 ${railLabel}`},
      {id:'rail',title:railLabel,target:'main'},
    ]
    const pkg=buildCommunityPkg({author,packageId,version,descriptor,views,permissions:[]})
    const feed={
      packageId,version,publisher:'medopen',signingKey:author.keyId,licenseType:'proprietary',
      title:railLabel,summary:railLabel,sourceUrl,
      archive:{url:`https://plugins.medopen.example.com/${slug}.s17plugin`,sha256:pkg.archiveSha256},
      signature:{url:`https://plugins.medopen.example.com/${slug}.s17plugin.sig.json`},
    }
    releases.set(slug,{pkg,feed,sourceUrl,packageId})
    return {sourceUrl,packageId}
  }

  let tick=1700000000000
  const store=new ControlStore(resolve(run,'rail-order'))
  const archives=makeArchives('rail-order')
  const market=new Marketplace({
    store,source,archives,now:()=>tick,
    fetcher:async url=>{
      for(const [slug,{pkg,feed,sourceUrl}] of releases){
        if(url===sourceUrl)return new Response(JSON.stringify(feed))
        if(url.endsWith(`/${slug}.s17plugin`))return new Response(pkg.archive)
        if(url.endsWith(`/${slug}.s17plugin.sig.json`))return new Response(pkg.signature)
      }
      return new Response('not found',{status:404})
    },
  })

  // Install 10 plugins in rapid succession (even sharing timestamps) to verify chronological top-to-bottom order and >8 scaling
  const labels=[]
  for(let i=1;i<=10;i++){
    const label=`插件-${String(i).padStart(2,'0')}`
    labels.push(label)
    const {sourceUrl}=publishRailPlugin(`p${i}`,label,'1.0.0')
    if(i%2===0)tick+=10
    await market.commit((await market.inspectCommunity(sourceUrl)).id)
  }

  const initialRows=(await market.dockContributions()).filter(r=>r.railTitle)
  assert.deepEqual(initialRows.map(r=>r.railTitle),labels)

  // Upgrading p1 to 2.0.0 and toggling p3 disable -> enable must keep p1 first and p3 third!
  tick+=500
  const {sourceUrl:p1Url}=publishRailPlugin('p1','插件-01','2.0.0')
  await market.commit((await market.inspectCommunity(p1Url)).id)
  await market.commit((await market.prepareCommunity('disable','medopen/p3')).id)
  assert.deepEqual(
    (await market.dockContributions()).filter(r=>r.railTitle).map(r=>`${r.railTitle}@${r.version}`),
    labels.filter((_,idx)=>idx!==2).map((l,idx)=>`${l}@${idx===0?'2.0.0':'1.0.0'}`),
  )
  await market.commit((await market.prepareCommunity('enable','medopen/p3')).id)
  assert.deepEqual(
    (await market.dockContributions()).filter(r=>r.railTitle).map(r=>`${r.railTitle}@${r.version}`),
    labels.map((l,idx)=>`${l}@${idx===0?'2.0.0':'1.0.0'}`),
  )
})
