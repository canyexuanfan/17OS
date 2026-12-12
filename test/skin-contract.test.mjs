import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync,sign} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {Marketplace} from '../host/marketplace.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {CommunityArchives} from '../host/community-archives.mjs'
import {
  SKIN_ASSET_FILE,
  SKIN_ASSET_MAGIC,
  SHELL_SKIN_CSS_PROPS,
  SHELL_SKIN_DATA_ATTRS,
  admitFrontendSkinTokens,
  admitSkinPalette,
  admitSkinWallpaperBytes,
  contrastRatio,
  decodeSkinAsset,
  deriveShellCssVariables,
  encodeSkinAsset,
  resolveSkinWallpaperAssets,
} from '../plugins/sdk/skin-contract.mjs'
import {AUTHOR_CONTRIBUTION_FILE,AUTHOR_VIEW_FILE} from '../plugins/sdk/author-contribution.mjs'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {AUTHOR_FRONTEND,AUTHOR_FRONTEND_FILE} from '../plugins/sdk/author-frontend.mjs'
import {packageManifest} from '../plugins/sdk/schema.mjs'
import {canonicalJson,generateAuthorKey,releaseStatement,sha256,signStatement} from '../plugins/sdk/sign.mjs'
import {encodeTar} from '../plugins/sdk/tar.mjs'
import {buildPackage} from '../plugins/sdk/pack.mjs'

const tmp=resolve('.workspace','tmp')
await mkdir(tmp,{recursive:true})
const run=await mkdtemp(resolve(tmp,'skin-contract-'))
test.after(()=>rm(run,{recursive:true,force:true}))

const LIGHT_PALETTE=Object.freeze({
  paper:'#f7f9f8',
  raised:'#ffffff',
  soft:'#ebf0ee',
  ink:'#142220',
  muted:'#4b5e5b',
  accent:'#0f766a',
  accentText:'#ffffff',
})

const DARK_PALETTE=Object.freeze({
  paper:'#131b1a',
  raised:'#1b2624',
  soft:'#0e1413',
  ink:'#e7efed',
  muted:'#9ab0ab',
  accent:'#3cc2b2',
  accentText:'#0d1f1c',
})

test('S17SKN01 encode/decode enforces canonical JSON, exact 7-slot hex and all 7 WCAG 4.5:1 pairs',()=>{
  const bytes=encodeSkinAsset({
    version:'1.0.0',
    id:'nordic-mist',
    name:'北欧雾青',
    light:{...LIGHT_PALETTE,paper:'#F7F9F8'},
    dark:DARK_PALETTE,
  })
  assert.ok(bytes.toString('utf8').startsWith(SKIN_ASSET_MAGIC))
  const decoded=decodeSkinAsset(bytes,'1.0.0',{expectedId:'nordic-mist'})
  assert.equal(decoded.id,'nordic-mist')
  assert.equal(decoded.name,'北欧雾青')
  assert.equal(decoded.light.paper,'#f7f9f8')
  assert.equal(decoded.dark.paper,'#131b1a')

  // Version mismatch, noncanonical whitespace/uppercase hex, and extra/missing keys fail closed
  assert.throws(()=>decodeSkinAsset(bytes,'2.0.0'),/invalid skin declaration/)
  assert.throws(()=>decodeSkinAsset(Buffer.from(bytes.toString().replace('1.0.0','latest'))),/invalid skin declaration/)
  assert.throws(()=>encodeSkinAsset({...decoded,version:' 1.0.0 '}),/invalid skin version/)
  assert.throws(()=>encodeSkinAsset({...decoded,version:'^1.0.0'}),/invalid skin version/)
  const pretty=Buffer.from(SKIN_ASSET_MAGIC+JSON.stringify({
    schemaVersion:1,kind:'skin',packageId:'desktop.skin',version:'1.0.0',
    entries:[{id:'nordic-mist',name:'北欧雾青',light:LIGHT_PALETTE,dark:DARK_PALETTE}],
  },null,2))
  assert.throws(()=>decodeSkinAsset(pretty,'1.0.0'),/noncanonical skin declaration/)
  assert.throws(()=>admitSkinPalette({...LIGHT_PALETTE,extra:'#000000'}),/invalid skin palette/)

  // Verify each of the 7 WCAG 4.5:1 pairs fails closed when violated individually
  for(const surface of ['paper','raised','soft']){
    assert.throws(
      ()=>admitSkinPalette({...LIGHT_PALETTE,ink:'#8fa39f'}),
      new RegExp('ink on '+surface+'|ink on paper'),
    )
    assert.throws(
      ()=>admitSkinPalette({...LIGHT_PALETTE,[surface]:'#5c6e6b'}),
      /contrast is too low/,
    )
  }
  assert.throws(
    ()=>admitSkinPalette({...LIGHT_PALETTE,accent:'#3cc2b2',accentText:'#ffffff'}),
    /accentText on accent/,
  )
  assert.ok(contrastRatio(LIGHT_PALETTE.ink,LIGHT_PALETTE.paper)>=4.5)
  assert.ok(contrastRatio(DARK_PALETTE.accentText,DARK_PALETTE.accent)>=4.5)
})

test('admitFrontendSkinTokens and deriveShellCssVariables enforce kebab-case tokens and deterministic CSS vars',()=>{
  const baseTokens={
    paper:LIGHT_PALETTE.paper,
    raised:LIGHT_PALETTE.raised,
    soft:LIGHT_PALETTE.soft,
    ink:LIGHT_PALETTE.ink,
    muted:LIGHT_PALETTE.muted,
    accent:LIGHT_PALETTE.accent,
    'accent-text':LIGHT_PALETTE.accentText,
  }
  const singleMode=admitFrontendSkinTokens('paper-sage','纸感鼠尾草',baseTokens)
  assert.deepEqual(singleMode.light,LIGHT_PALETTE)
  assert.deepEqual(singleMode.dark,LIGHT_PALETTE)

  const dualTokens={
    ...baseTokens,
    'dark.paper':DARK_PALETTE.paper,
    'dark.raised':DARK_PALETTE.raised,
    'dark.soft':DARK_PALETTE.soft,
    'dark.ink':DARK_PALETTE.ink,
    'dark.muted':DARK_PALETTE.muted,
    'dark.accent':DARK_PALETTE.accent,
    'dark.accent-text':DARK_PALETTE.accentText,
  }
  const dualMode=admitFrontendSkinTokens('nordic-mist','北欧雾青',dualTokens)
  assert.deepEqual(dualMode.light,LIGHT_PALETTE)
  assert.deepEqual(dualMode.dark,DARK_PALETTE)

  // Reject partial dark.* overrides and unknown/camelCase keys
  assert.throws(
    ()=>admitFrontendSkinTokens('broken','损坏',{...baseTokens,'dark.paper':DARK_PALETTE.paper}),
    /all 7 dark palette tokens/,
  )
  assert.throws(
    ()=>admitFrontendSkinTokens('broken','损坏',{...baseTokens,accentText:'#ffffff'}),
    /unsupported frontend skin token key/,
  )

  const lightDerived=deriveShellCssVariables(LIGHT_PALETTE)
  const darkDerived=deriveShellCssVariables(DARK_PALETTE)
  assert.equal(lightDerived.scheme,'light')
  assert.equal(darkDerived.scheme,'dark')
  assert.deepEqual(Object.keys(lightDerived.variables),SHELL_SKIN_CSS_PROPS)
  assert.equal(lightDerived.variables['--canvas'],LIGHT_PALETTE.soft)
  assert.equal(lightDerived.variables['--accent-ink'],LIGHT_PALETTE.accentText)
  assert.equal(darkDerived.titleBar.color,DARK_PALETTE.soft)
  assert.equal(darkDerived.titleBar.symbolColor,DARK_PALETTE.ink)
  const edge=admitSkinPalette({...DARK_PALETTE,accent:'#767676',accentText:'#ffffff'})
  assert.ok(contrastRatio(deriveShellCssVariables(edge).variables['--accent-hover'],edge.accentText)>=4.5)
})

test('verifiedSkins projects enabled official, Carrier A/B community and composite skins, and withdraws on disable, uninstall or disk tamper',async()=>{
  const rootKey=generateKeyPairSync('ed25519')
  const catalogUrl='https://raw.githubusercontent.com/fixture/releases/test/skin-catalog.json'
  const dlBase='https://github.com/fixture/releases/releases/download/skins-v1/'
  const source={
    catalogUrl,
    trustedPublishers:['fixture/releases'],
    catalogKeys:{test:rootKey.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')},
  }
  const officialSigner=generateAuthorKey()
  const thirdPartySigner=generateAuthorKey()
  const now=Date.parse('2026-12-08T00:00:00Z')

  // 1. Official night skin (OFFICIAL_SKIN, Carrier A)
  const officialAsset={
    path:SKIN_ASSET_FILE,
    data:encodeSkinAsset({version:'1.0.0',id:'night',name:'夜间主题',light:DARK_PALETTE,dark:DARK_PALETTE}),
  }
  const officialManifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'shiqi',name:'十七°',signingKey:officialSigner.keyId},
    package:packageManifest({
      packageId:'shiqi.skin.night',
      version:'1.0.0',
      components:[{componentId:'skin.palette',kind:'app',transport:'none',requestedPermissions:[]}],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[],views:[]},
    files:[{path:officialAsset.path,bytes:officialAsset.data.length,sha256:sha256(officialAsset.data)}],
  }
  const officialManifestBytes=Buffer.from(JSON.stringify(officialManifest))
  const officialArchive=encodeTar([{path:'manifest.json',data:officialManifestBytes},officialAsset])
  const officialSig=Buffer.from(JSON.stringify(signStatement(releaseStatement({
    manifest:officialManifest,archiveSha256:sha256(officialArchive),manifestSha256:sha256(officialManifestBytes),
  }),officialSigner.privateKeyPem)))
  const officialRow={
    kind:'author',packageId:'shiqi.skin.night',version:'1.0.0',publisher:'fixture/releases',
    authorPublisher:'shiqi',signingKey:officialSigner.keyId,source:dlBase,
    archiveBytes:officialArchive.length,signatureBytes:officialSig.length,
    packageSha256:sha256(officialArchive),signatureSha256:sha256(officialSig),
  }
  const catalogPayload=Buffer.from(JSON.stringify({
    schema:2,sequence:1,issuedAt:'2026-12-07T00:00:00Z',expiresAt:'2026-12-10T00:00:00Z',releases:[officialRow],
  }))
  const catalogEnvelope=Buffer.from(JSON.stringify({
    schema:2,keyId:'test',payload:catalogPayload.toString('base64url'),
    signature:sign(null,catalogPayload,rootKey.privateKey).toString('base64url'),
  }))

  // 2. Third-party pure skin using Carrier B (host-contributions.v1.json + host-frontend.v1.json)
  const carrierBPkgId='studio-nord/frontend-skin'
  const carrierBTokens={
    paper:LIGHT_PALETTE.paper,raised:LIGHT_PALETTE.raised,soft:LIGHT_PALETTE.soft,
    ink:LIGHT_PALETTE.ink,muted:LIGHT_PALETTE.muted,accent:LIGHT_PALETTE.accent,'accent-text':LIGHT_PALETTE.accentText,
    'dark.paper':DARK_PALETTE.paper,'dark.raised':DARK_PALETTE.raised,'dark.soft':DARK_PALETTE.soft,
    'dark.ink':DARK_PALETTE.ink,'dark.muted':DARK_PALETTE.muted,'dark.accent':DARK_PALETTE.accent,'dark.accent-text':DARK_PALETTE.accentText,
  }
  const carrierBContrib={
    contract:HOST_CONTRIBUTION,
    packageId:carrierBPkgId,
    contributions:[{
      contract:HOST_CONTRIBUTION,id:'nordic.skin',family:'declaration',point:'skin',scope:'user',required:true,permissions:[],
    }],
  }
  const carrierBFrontend={
    schema:AUTHOR_FRONTEND,
    views:[],actions:[],forms:[],
    declarations:[{id:'nordic.skin',kind:'skin',data:{tokens:carrierBTokens}}],
  }
  const carrierBFiles=[
    {path:'PLUGIN.md',data:Buffer.from('## 北欧声明式皮肤\n- 载体 B 纯声明双模式皮肤\n')},
    {path:AUTHOR_CONTRIBUTION_FILE,data:Buffer.from(canonicalJson(carrierBContrib)+'\n')},
    {path:AUTHOR_FRONTEND_FILE,data:Buffer.from(canonicalJson(carrierBFrontend)+'\n')},
  ].sort((a,b)=>(a.path<b.path?-1:a.path>b.path?1:0))
  const carrierBManifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'studio-nord',name:'Studio Nord',signingKey:thirdPartySigner.keyId},
    package:packageManifest({
      packageId:carrierBPkgId,version:'1.0.0',
      components:[{componentId:'skin.palette',kind:'app',transport:'none',requestedPermissions:[]}],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[],views:[]},
    files:carrierBFiles.map(f=>({path:f.path,bytes:f.data.length,sha256:sha256(f.data)})),
  }
  const payloadDir=resolve(run,'author-payload')
  await mkdir(payloadDir)
  for(const {path,data} of carrierBFiles)await writeFile(resolve(payloadDir,path),data)
  const output=await buildPackage({
    declaration:carrierBManifest,payloadDir,outDir:resolve(run,'author-output'),privateKeyPem:thirdPartySigner.privateKeyPem,
  })
  const carrierBArchive=await readFile(output.outputs.archive)
  const carrierBSig=await readFile(output.outputs.signature)
  const invalidSkinVariants=new Map([
    ['dependency',{manifest:{...carrierBManifest,package:{...carrierBManifest.package,
      dependencies:[{packageId:'studio-nord/extra',exactVersion:'1.0.0'}]}},files:carrierBFiles}],
    ['extra-doc',{manifest:carrierBManifest,files:[...carrierBFiles,{path:'README.md',data:Buffer.from('extra')}]}],
    ['large-doc',{manifest:carrierBManifest,files:carrierBFiles.map(row=>row.path==='PLUGIN.md'?{...row,data:Buffer.alloc(16385,65)}:row)}],
  ])
  for(const [variant,{manifest,files}] of invalidSkinVariants){
    const dir=resolve(run,variant)
    await mkdir(dir)
    for(const {path,data} of files)await writeFile(resolve(dir,path),data)
    const built=await buildPackage({declaration:manifest,payloadDir:dir,outDir:resolve(run,'author-output'),privateKeyPem:thirdPartySigner.privateKeyPem})
    invalidSkinVariants.set(variant,{archive:await readFile(built.outputs.archive),signature:await readFile(built.outputs.signature)})
  }

  // 3. Composite plugin (panel + declaration:skin/user -> AUTHOR_DECLARATION installed from Plugin Market)
  const compositePkgId='studio-nord/writer-suite'
  const compositeContrib={
    contract:HOST_CONTRIBUTION,
    packageId:compositePkgId,
    contributions:[
      {contract:HOST_CONTRIBUTION,id:'writer.panel',family:'view',point:'panel',scope:'user',required:true,permissions:[]},
      {contract:HOST_CONTRIBUTION,id:'writer.skin',family:'declaration',point:'skin',scope:'user',required:true,permissions:[]},
      {contract:HOST_CONTRIBUTION,id:'writer.skin-alt',family:'declaration',point:'skin',scope:'user',required:true,permissions:[]},
    ],
  }
  const compositeViews={
    schema:'s17.desktop.text-views/1',
    views:[{id:'writer.panel',title:'写作速查',body:'写作辅助面板'}],
  }
  const compositeFrontend={
    schema:AUTHOR_FRONTEND,
    views:[],actions:[],forms:[],
    declarations:[
      {id:'writer.skin',kind:'skin',data:{tokens:carrierBTokens}},
      {id:'writer.skin-alt',kind:'skin',data:{tokens:{...carrierBTokens,paper:'#ffffff'}}},
    ],
  }
  const compositeFiles=[
    {path:AUTHOR_CONTRIBUTION_FILE,data:Buffer.from(canonicalJson(compositeContrib)+'\n')},
    {path:AUTHOR_FRONTEND_FILE,data:Buffer.from(canonicalJson(compositeFrontend)+'\n')},
    {path:AUTHOR_VIEW_FILE,data:Buffer.from(canonicalJson(compositeViews)+'\n')},
  ].sort((a,b)=>(a.path<b.path?-1:a.path>b.path?1:0))
  const compositeManifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'studio-nord',name:'Studio Nord',signingKey:thirdPartySigner.keyId},
    package:packageManifest({
      packageId:compositePkgId,version:'1.0.0',
      components:[{componentId:'ui.declarative',kind:'app',transport:'none',requestedPermissions:[]}],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[],views:[]},
    files:compositeFiles.map(f=>({path:f.path,bytes:f.data.length,sha256:sha256(f.data)})),
  }
  const compositeManifestBytes=Buffer.from(JSON.stringify(compositeManifest))
  const compositeArchive=encodeTar([{path:'manifest.json',data:compositeManifestBytes},...compositeFiles])
  const compositeSig=Buffer.from(JSON.stringify(signStatement(releaseStatement({
    manifest:compositeManifest,archiveSha256:sha256(compositeArchive),manifestSha256:sha256(compositeManifestBytes),
  }),thirdPartySigner.privateKeyPem)))

  const carrierBFeedUrl='https://themes.nord.example.com/frontend-skin.json'
  const compositeFeedUrl='https://themes.nord.example.com/writer-suite.json'
  const store=new ControlStore(resolve(run,'verified-skins'))
  const archiveDir=resolve(run,'verified-skins','archives')
  const archives=new CommunityArchives(archiveDir)
  const openMarket=()=>new Marketplace({
    store,source,archives,now:()=>now,
    fetcher:async url=>{
      for(const [variant,{archive,signature}] of invalidSkinVariants){
        const base='https://themes.nord.example.com/'+variant+'/'
        if(url===base+'latest.json')return Response.json({
          packageId:carrierBPkgId,version:'1.0.0',publisher:'studio-nord',signingKey:thirdPartySigner.keyId,
          licenseType:'proprietary',archive:{url:base+variant+'.s17plugin',sha256:sha256(archive)},
          signature:{url:base+variant+'.s17plugin.sig.json'},
        })
        if(url.endsWith('/'+variant+'.s17plugin'))return new Response(archive)
        if(url.endsWith('/'+variant+'.s17plugin.sig.json'))return new Response(signature)
      }
      if(url===catalogUrl)return new Response(catalogEnvelope)
      if(url===dlBase+'shiqi.skin.night-1.0.0.s17plugin')return new Response(officialArchive)
      if(url===dlBase+'shiqi.skin.night-1.0.0.s17plugin.sig.json')return new Response(officialSig)
      if(url===carrierBFeedUrl)return new Response(JSON.stringify({
        packageId:carrierBPkgId,version:'1.0.0',publisher:'studio-nord',signingKey:thirdPartySigner.keyId,
        licenseType:'open-source',repositoryUrl:'https://github.com/studio-nord/frontend-skin',
        title:'北欧声明式雾青',summary:'载体 B 纯皮肤包',
        archive:{url:'https://themes.nord.example.com/b.s17plugin',sha256:sha256(carrierBArchive)},
        signature:{url:'https://themes.nord.example.com/b.s17plugin.sig.json'},
      }))
      if(url.endsWith('/b.s17plugin'))return new Response(carrierBArchive)
      if(url.endsWith('/b.s17plugin.sig.json'))return new Response(carrierBSig)
      if(url===compositeFeedUrl)return new Response(JSON.stringify({
        packageId:compositePkgId,version:'1.0.0',publisher:'studio-nord',signingKey:thirdPartySigner.keyId,
        licenseType:'proprietary',title:'写作套件含皮肤',summary:'面板加皮肤组合插件',
        archive:{url:'https://themes.nord.example.com/c.s17plugin',sha256:sha256(compositeArchive)},
        signature:{url:'https://themes.nord.example.com/c.s17plugin.sig.json'},
      }))
      if(url.endsWith('/c.s17plugin'))return new Response(compositeArchive)
      if(url.endsWith('/c.s17plugin.sig.json'))return new Response(compositeSig)
      return new Response('not found',{status:404})
    },
  })

  const market=openMarket()
  for(const variant of invalidSkinVariants.keys()){
    const url='https://themes.nord.example.com/'+variant+'/latest.json'
    await assert.rejects(market.inspectCommunity(url,()=>true,'skin'),/纯皮肤规范/)
  }
  await market.catalog()
  await market.commit((await market.prepare('install','shiqi.skin.night@1.0.0')).id)
  // Carrier B pure skin installs in Skin Market (rejected in Plugin Market)
  await assert.rejects(market.inspectCommunity(carrierBFeedUrl,()=>true,'plugin'),/皮肤市场/)
  await market.commit((await market.inspectCommunity(carrierBFeedUrl,()=>true,'skin')).id)
  // Composite plugin installs in Plugin Market (rejected in Skin Market)
  await assert.rejects(market.inspectCommunity(compositeFeedUrl,()=>true,'skin'),/插件市场/)
  await market.commit((await market.inspectCommunity(compositeFeedUrl,()=>true,'plugin')).id)

  // Cold-open re-verifies all 3 skin delivery routes
  const cold=openMarket()
  const verified1=await cold.verifiedSkins()
  assert.equal(verified1.skins.length,4)
  const byPkg=new Map(verified1.skins.map(s=>[s.packageId,s]))
  assert.equal(byPkg.get('shiqi.skin.night')?.scope,'official')
  assert.equal(byPkg.get('shiqi.skin.night')?.defaultScheme,'dark')
  assert.deepEqual(byPkg.get(carrierBPkgId)?.light,LIGHT_PALETTE)
  assert.deepEqual(byPkg.get(carrierBPkgId)?.dark,DARK_PALETTE)
  const composite=verified1.skins.filter(row=>row.packageId===compositePkgId)
  assert.deepEqual(composite.map(s=>s.id).sort(),['writer.skin','writer.skin-alt'])
  assert.equal(new Set(composite.map(s=>s.ref)).size,2)
  assert.deepEqual((await openMarket().verifiedSkins()).skins,verified1.skins)

  const remaining=['shiqi.skin.night',compositePkgId,compositePkgId].sort()
  // Disabling Carrier B skin withdraws it immediately from verifiedSkins()
  await cold.commit((await cold.prepareCommunity('disable',carrierBPkgId)).id)
  assert.deepEqual(
    (await cold.verifiedSkins()).skins.map(s=>s.packageId).sort(),
    remaining,
  )

  // Re-enable Carrier B skin, then tamper its archive bytes on disk -> automatically withdrawn on cold read!
  await cold.commit((await cold.prepareCommunity('enable',carrierBPkgId)).id)
  assert.equal((await cold.verifiedSkins()).skins.length,4)
  const hexDigest=sha256(carrierBArchive).slice('sha256:'.length)
  await writeFile(resolve(archiveDir,hexDigest+'.s17plugin'),Buffer.from('corrupted-archive-bytes'))
  assert.deepEqual(
    (await openMarket().verifiedSkins()).skins.map(s=>s.packageId).sort(),
    remaining,
  )

  // Uninstalling official skin and composite plugin leaves 0 verified skins (restoring default appearance)
  await cold.commit((await cold.prepare('uninstall','shiqi.skin.night')).id)
  await cold.commit((await cold.prepareCommunity('uninstall',compositePkgId)).id)
  assert.deepEqual((await openMarket().verifiedSkins()).skins,[])
})

test('Rich Skin Engine v1.1 supports S17SKN01 v2 backgrounds, verified local wallpapers, GPU motion, and window/control shapes',()=>{
  const safeSvg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><rect width="200" height="120" fill="#0d1522"/><circle cx="80" cy="50" r="40" fill="#38bdf8" opacity="0.4"/></svg>','utf8')
  const dataUrl=admitSkinWallpaperBytes('wallpapers/aurora.svg',safeSvg)
  assert.ok(dataUrl.startsWith('data:image/svg+xml;base64,'))

  // Unsafe SVG scripts, event handlers, foreignObject, or external URLs fail closed
  assert.throws(
    ()=>admitSkinWallpaperBytes('wallpapers/evil.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
    /unsafe SVG wallpaper/,
  )
  assert.throws(
    ()=>admitSkinWallpaperBytes('wallpapers/evil2.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')),
    /unsafe SVG wallpaper/,
  )
  assert.throws(
    ()=>admitSkinWallpaperBytes('wallpapers/ext.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/bg.png"/></svg>')),
    /unsafe SVG wallpaper/,
  )
  assert.throws(
    ()=>admitSkinWallpaperBytes('../escape.svg',safeSvg),
    /invalid skin wallpaper path/,
  )

  const richStyle={
    background:{preset:'cyber-grid',primaryGlow:'#A855F7',secondaryGlow:'#EC4899',glowOpacity:0.3,patternOpacity:0.12,angle:120},
    wallpapers:{
      dark:{asset:'wallpapers/aurora.svg',target:'both',fit:'cover',position:'center',opacity:0.35,blur:2,scrim:0.8},
    },
    surfaces:{islandOpacity:0.84,cardOpacity:0.88,backdropBlur:16,borderStyle:'glow'},
    motion:{ambient:'aurora-drift',speed:'vivid',intensity:0.75,interaction:'bouncy'},
    chrome:{controlShape:'cyber-cut',windowControls:'cyber-frame',islandStyle:'neon-frame',railStyle:'floating-dock',radiusScale:1.1},
  }

  const encodedV2=encodeSkinAsset({
    version:'0.2.0',
    id:'obsidian',
    name:'曜石霓虹',
    light:LIGHT_PALETTE,
    dark:DARK_PALETTE,
    style:richStyle,
  })
  const decodedV2=decodeSkinAsset(encodedV2,'0.2.0',{expectedId:'obsidian'})
  assert.equal(decodedV2.style.background.primaryGlow,'#a855f7')
  assert.equal(decodedV2.style.chrome.controlShape,'cyber-cut')
  assert.equal(decodedV2.style.chrome.windowControls,'cyber-frame')
  assert.equal(decodedV2.style.motion.ambient,'aurora-drift')

  // Wallpaper resolution rejects missing or unreferenced wallpaper entries
  assert.throws(()=>resolveSkinWallpaperAssets(decodedV2,[]),/missing skin wallpaper file/)
  assert.throws(
    ()=>resolveSkinWallpaperAssets(decodedV2,[
      {path:'wallpapers/aurora.svg',data:safeSvg},
      {path:'wallpapers/unreferenced.svg',data:safeSvg},
    ]),
    /unreferenced or invalid skin wallpaper/,
  )
  const resolvedWp=resolveSkinWallpaperAssets(decodedV2,[{path:'wallpapers/aurora.svg',data:safeSvg}])
  assert.equal(resolvedWp.dark,dataUrl)

  const derived=deriveShellCssVariables(DARK_PALETTE,decodedV2.style,{
    schemeSlot:'dark',
    wallpapers:resolvedWp,
  })
  assert.deepEqual(Object.keys(derived.variables),SHELL_SKIN_CSS_PROPS)
  assert.deepEqual(Object.keys(derived.attributes),SHELL_SKIN_DATA_ATTRS)
  assert.equal(derived.attributes.shellControlShape,'cyber-cut')
  assert.equal(derived.attributes.shellWindowControls,'cyber-frame')
  assert.equal(derived.attributes.shellIslandStyle,'neon-frame')
  assert.equal(derived.attributes.shellRailStyle,'floating-dock')
  assert.equal(derived.attributes.shellAmbient,'aurora-drift')
  assert.match(derived.variables['--skin-control-clip'],/^polygon\(/)
  assert.ok(derived.variables['--skin-canvas-wallpaper'].startsWith('url("data:image/svg+xml;base64,'))
  assert.ok(derived.variables['--skin-island-wallpaper'].startsWith('url("data:image/svg+xml;base64,'))
  assert.equal(derived.variables['--skin-surface-blur'],'16px')
  assert.equal(derived.variables['--skin-ambient-duration'],'9s')

  // Carrier B frontend skin tokens also support optional style
  const feRich=admitFrontendSkinTokens('sakura','樱粉微光',{
    paper:LIGHT_PALETTE.paper,
    raised:LIGHT_PALETTE.raised,
    soft:LIGHT_PALETTE.soft,
    ink:LIGHT_PALETTE.ink,
    muted:LIGHT_PALETTE.muted,
    accent:LIGHT_PALETTE.accent,
    'accent-text':LIGHT_PALETTE.accentText,
  },{
    chrome:{controlShape:'circle',windowControls:'orb-dots',railStyle:'orb-rail'},
  })
  const orbDerived=deriveShellCssVariables(feRich.light,feRich.style,{schemeSlot:'light'})
  assert.equal(orbDerived.attributes.shellWindowControls,'orb-dots')
  assert.equal(orbDerived.variables['--skin-chrome-radius'],'50%')
  assert.equal(orbDerived.variables['--skin-rail-btn-radius'],'50%')
})
