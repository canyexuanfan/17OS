import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync,sign} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {Marketplace} from '../host/marketplace.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {CommunityArchives} from '../host/community-archives.mjs'
import {PluginRuntime} from '../host/plugin-runtime.mjs'
import {inspectAuthorPackage} from '../host/plugin-interface.mjs'
import {AUTHOR_CONTRIBUTION_FILE} from '../plugins/sdk/author-contribution.mjs'
import {
  admitAuthorRuntime,
  AUTHOR_RUNTIME_DELIVERY,
  AUTHOR_RUNTIME_FILE,
  AUTHOR_RUNTIME_SCHEMA,
} from '../plugins/sdk/author-runtime.mjs'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {packageManifest} from '../plugins/sdk/schema.mjs'
import {canonicalJson,generateAuthorKey,releaseStatement,sha256,signStatement} from '../plugins/sdk/sign.mjs'
import {SETTINGS_PLACEMENT_FILE,SETTINGS_PLACEMENT_SCHEMA} from '../plugins/sdk/settings-placement.mjs'
import {encodeTar} from '../plugins/sdk/tar.mjs'

const tmpRoot=resolve('.workspace','tmp')
await mkdir(tmpRoot,{recursive:true})
const suiteDir=await mkdtemp(resolve(tmpRoot,'plugin-runtime-base-'))
test.after(()=>rm(suiteDir,{recursive:true,force:true}))

const catalogRootKey=generateKeyPairSync('ed25519')
const catalogPublisher='fixture/official-releases'
const catalogUrl='https://raw.githubusercontent.com/fixture/official-releases/main/catalog.json'
const downloadBase='https://github.com/fixture/official-releases/releases/download/runtime-v1/'
const officialSource={
  catalogUrl,
  trustedPublishers:[catalogPublisher],
  catalogKeys:{
    root1:catalogRootKey.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64'),
  },
}
const fixedNow=Date.parse('2026-12-10T12:00:00Z')

function signCatalogEnvelope(sequence,releases){
  const payload=Buffer.from(JSON.stringify({
    schema:2,
    sequence,
    issuedAt:'2026-12-09T00:00:00Z',
    expiresAt:'2026-12-12T00:00:00Z',
    releases,
  }))
  return Buffer.from(JSON.stringify({
    schema:2,
    keyId:'root1',
    payload:payload.toString('base64url'),
    signature:sign(null,payload,catalogRootKey.privateKey).toString('base64url'),
  }))
}

function isProcessAlive(pid){
  if(!pid)return false
  try{
    process.kill(pid,0)
    return true
  }catch{
    return false
  }
}

function buildSignedRuntimePlugin({
  signer,
  publisher='shiqi',
  publisherName='十七°OS 官方',
  packageId,
  version='0.1.0',
  transport='stdio',
  permissions=[],
  contributions=[],
  runtimeViews=[],
  runtimeWorker=null,
  runtimeExports=[],
  runtimeImports=[],
  extraFiles=[],
}){
  const contributionDoc={
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions:contributions.map(row=>({
      contract:HOST_CONTRIBUTION,
      id:row.id,
      family:row.family,
      point:row.point,
      scope:row.scope,
      required:row.required??true,
      permissions:row.permissions??[],
    })),
  }
  const runtimeDoc={
    exports:runtimeExports,
    imports:runtimeImports,
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:runtimeViews,
    worker:runtimeWorker,
  }
  const payload=[
    {path:AUTHOR_CONTRIBUTION_FILE,data:Buffer.from(canonicalJson(contributionDoc)+'\n')},
    {path:AUTHOR_RUNTIME_FILE,data:Buffer.from(canonicalJson(runtimeDoc)+'\n')},
    ...extraFiles.map(f=>({path:f.path,data:Buffer.isBuffer(f.data)?f.data:Buffer.from(f.data,'utf8')})),
  ].sort((a,b)=>a.path.localeCompare(b.path,'en'))

  const manifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:publisher,name:publisherName,signingKey:signer.keyId},
    package:packageManifest({
      packageId,
      version,
      components:[{
        componentId:'runtime.main',
        kind:'app',
        transport,
        requestedPermissions:permissions,
      }],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[],views:[]},
    files:payload.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)})),
  }
  const manifestBytes=Buffer.from(JSON.stringify(manifest))
  const archive=encodeTar([{path:'manifest.json',data:manifestBytes},...payload])
  const archiveSha256=sha256(archive)
  const statement=releaseStatement({
    manifest,
    archiveSha256,
    manifestSha256:sha256(manifestBytes),
  })
  const signature=Buffer.from(JSON.stringify(signStatement(statement,signer.privateKeyPem)))
  return {
    manifest,
    entries:payload,
    archive,
    signature,
    archiveSha256,
    catalogRow:{
      kind:'author',
      packageId,
      version,
      publisher:catalogPublisher,
      authorPublisher:publisher,
      signingKey:signer.keyId,
      source:downloadBase,
      archiveBytes:archive.length,
      signatureBytes:signature.length,
      packageSha256:archiveSha256,
      signatureSha256:sha256(signature),
    },
  }
}

test('author-runtime-v1 schema rejects path traversal, missing files, non-stdio worker, and undeclared permissions',()=>{
  const entries=[
    {path:'ui/index.mjs',data:Buffer.from('export function mountPluginView(){}\n')},
    {path:'ui/style.css',data:Buffer.from('.box{color:var(--ink)}\n')},
    {path:'worker/main.mjs',data:Buffer.from('// worker\n')},
  ]
  const validManifest={package:{components:[{componentId:'main',kind:'app',transport:'stdio',requestedPermissions:['network.https']}]}}
  const encode=doc=>Buffer.from(canonicalJson(doc)+'\n')

  const baseDoc={
    exports:[{id:'models.provider',methods:['models.complete','models.list']}],
    imports:['provider:credentials'],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[{entry:'ui/index.mjs',id:'models.settings',styles:['ui/style.css'],title:'模型设置'}],
    worker:{entry:'worker/main.mjs',maxConcurrency:4,timeoutMs:10000},
  }

  assert.equal(admitAuthorRuntime(encode(baseDoc),{entries,manifest:validManifest}).status,'valid')

  // Path traversal rejected
  assert.equal(admitAuthorRuntime(encode({
    ...baseDoc,
    views:[{...baseDoc.views[0],entry:'../escape.mjs'}],
  }),{entries,manifest:validManifest}).status,'invalid')

  // Missing file in archive rejected
  assert.equal(admitAuthorRuntime(encode({
    ...baseDoc,
    views:[{...baseDoc.views[0],styles:['ui/missing.css']}],
  }),{entries,manifest:validManifest}).status,'invalid')

  // Worker without transport: 'stdio' component rejected
  assert.equal(admitAuthorRuntime(encode(baseDoc),{
    entries,
    manifest:{package:{components:[{componentId:'main',kind:'app',transport:'none'}]}},
  }).reason,'worker-transport')

  // Importing provider:market, provider:settings, provider:workspace is admitted in 0.1.30+ open capability bus
  assert.equal(admitAuthorRuntime(encode({
    ...baseDoc,
    imports:['provider:market','provider:settings','provider:workspace'],
  }),{entries,manifest:validManifest}).status,'valid')

  // Undeclared permission on contribution row rejected by inspectAuthorPackage
  const signer=generateAuthorKey()
  const badPermPkg=buildSignedRuntimePlugin({
    signer,
    packageId:'shiqi.models',
    permissions:[],
    contributions:[
      {id:'models.provider',family:'provider',point:'model-routing',scope:'user',permissions:['network.https']},
    ],
    runtimeWorker:{entry:'worker/main.mjs',maxConcurrency:4,timeoutMs:5000},
    runtimeExports:[{id:'models.provider',methods:['models.list']}],
    extraFiles:[{path:'worker/main.mjs',data:'// worker\n'}],
  })
  assert.throws(()=>inspectAuthorPackage({
    packageId:'shiqi.models',
    version:'0.1.0',
    publisher:'shiqi',
    signingKey:signer.keyId,
    requestedPermissions:[],
    envelope:{
      archive:badPermPkg.archive,
      manifest:badPermPkg.manifest,
      entries:badPermPkg.entries,
      contributionBytes:badPermPkg.entries.find(e=>e.path===AUTHOR_CONTRIBUTION_FILE).data,
      runtimeBytes:badPermPkg.entries.find(e=>e.path===AUTHOR_RUNTIME_FILE).data,
    },
  }),/插件接入声明无效/)
})

test('official non-market runtime plugins install, upgrade, cold-open, rollback, disable, and uninstall cleanly',async()=>{
  const officialSigner=generateAuthorKey()
  const makeConv=version=>buildSignedRuntimePlugin({
    signer:officialSigner,
    packageId:'shiqi.conversation',
    version,
    permissions:[],
    contributions:[
      {id:'conv.composer',family:'view',point:'composer',scope:'session',required:true},
      {id:'conv.panel',family:'view',point:'panel',scope:'user',required:false},
      {id:'conv.rail',family:'view',point:'rail',scope:'user',required:false},
      {id:'conv.settings',family:'view',point:'settings',scope:'user',required:false},
    ],
    runtimeViews:[
      {id:'conv.composer',title:'对话输入',entry:'ui/composer.mjs',styles:['ui/conv.css']},
      {id:'conv.panel',title:'对话工作台',entry:'ui/panel.mjs',styles:['ui/conv.css']},
      {id:'conv.rail',title:'对话',target:'conv.panel'},
      {id:'conv.settings',title:'对话设置',entry:'ui/settings.mjs',styles:[]},
    ],
    extraFiles:[
      {path:'ui/composer.mjs',data:'export function mountPluginView(root){root.textContent="composer"}\n'},
      {path:'ui/panel.mjs',data:'export function mountPluginView(root){root.textContent="panel"}\n'},
      {path:'ui/settings.mjs',data:'export function mountPluginView(root){root.textContent="settings"}\n'},
      {path:'ui/conv.css',data:'.conv{background:var(--paper);color:var(--ink)}\n'},
    ],
  })

  const v1=makeConv('0.1.0')
  const v2=makeConv('0.2.0')
  const catalogBytes=signCatalogEnvelope(1,[v1.catalogRow,v2.catalogRow])

  const dir=resolve(suiteDir,'official-lifecycle')
  const store=new ControlStore(resolve(dir,'control'))
  const archives=new CommunityArchives(resolve(dir,'archives'))
  const fetcher=async url=>{
    if(url===catalogUrl)return new Response(catalogBytes)
    for(const item of [v1,v2]){
      const base=`${downloadBase}${item.catalogRow.packageId}-${item.catalogRow.version}.s17plugin`
      if(url===base)return new Response(item.archive)
      if(url===base+'.sig.json')return new Response(item.signature)
    }
    return new Response('not found',{status:404})
  }

  const createMarket=()=>new Marketplace({store,source:officialSource,fetcher,archives,now:()=>fixedNow})
  const market=createMarket()
  const cat=await market.catalog()
  assert.equal(cat.pluginReleases.every(r=>r.supported===true),true)

  // Install v0.1.0
  const p1=await market.prepare('install','shiqi.conversation@0.1.0')
  assert.equal(p1.action,'install')
  const st1=await market.commit(p1.id)
  assert.equal(st1.officialPlugins.length,1)
  assert.equal(st1.officialPlugins[0].version,'0.1.0')

  const dock1=await market.dockContributions()
  assert.equal(dock1.length,3) // panel (with railTitle), settings, composer
  assert.equal(dock1.find(d=>d.kind==='composer')?.delivery,AUTHOR_RUNTIME_DELIVERY)
  assert.equal(dock1.find(d=>d.kind==='composer')?.rawPackageId,'shiqi.conversation')
  assert.equal(dock1.find(d=>!d.kind)?.railTitle,'对话')

  // Upgrade to v0.2.0
  const p2=await market.prepare('install','shiqi.conversation@0.2.0')
  assert.equal(p2.action,'upgrade')
  await market.commit(p2.id)

  // Cold-open re-verifies catalog root signature + author Ed25519 signature + archive SHA-256 without network
  const cold=new Marketplace({
    store,
    source:officialSource,
    archives,
    now:()=>fixedNow,
    fetcher:async()=>{throw Error('offline')},
  })
  const resolvedCold=await cold.resolveRuntimePackage('shiqi.conversation')
  assert.equal(resolvedCold?.version,'0.2.0')

  // Rollback via prepareCommunity (also used by Meine Plugins tab) works seamlessly
  const rbPlan=await cold.prepareCommunity('rollback','shiqi.conversation')
  const stRb=await cold.commit(rbPlan.id)
  assert.equal(stRb.officialPlugins[0].version,'0.1.0')

  // Disable withdraws dock contributions & runtime resolution immediately
  const disPlan=await cold.prepare('disable','shiqi.conversation')
  await cold.commit(disPlan.id)
  assert.deepEqual(await cold.dockContributions(),[])
  assert.equal(await cold.resolveRuntimePackage('shiqi.conversation'),null)

  // Uninstall cleans up CAS archive files
  const rmPlan=await cold.prepare('uninstall','shiqi.conversation')
  const stRm=await cold.commit(rmPlan.id)
  assert.equal(stRm.officialPlugins.length,0)
  await assert.rejects(archives.read(v1.archiveSha256),{code:'ENOENT'})
  await assert.rejects(archives.read(v2.archiveSha256),{code:'ENOENT'})
})

test('s17-plugin:// sandboxed UI lease, stdio worker on-demand spawn, inter-plugin provider RPC, and deterministic process termination',async()=>{
  const officialSigner=generateAuthorKey()
  const communitySigner=generateAuthorKey()

  // 1. Official provider plugin: shiqi.models (exports provider:model-routing, persists counter in S17_PLUGIN_DATA_DIR)
  const modelsWorkerCode=`
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {createInterface} from 'node:readline'

const dataDir=process.env.S17_PLUGIN_DATA_DIR
const counterFile=join(dataDir,'calls.json')

const rl=createInterface({input:process.stdin,crlfDelay:Infinity})
rl.on('line',line=>{
  if(!line.trim())return
  const msg=JSON.parse(line)
  if(msg.type!=='call')return
  const reply=(ok,payload)=>{
    const out=ok?{id:msg.id,type:'result',result:payload}:{id:msg.id,type:'error',error:{message:String(payload)}}
    process.stdout.write(JSON.stringify(out)+'\\n')
  }
  try{
    if(msg.method==='models.env'){
      reply(true,{
        pid:process.pid,
        pluginId:process.env.S17_PLUGIN_ID,
        dataDir,
        tmpDir:process.env.TMP,
        perms:JSON.parse(process.env.S17_GRANTED_PERMISSIONS||'[]'),
      })
      return
    }
    if(msg.method==='models.complete'){
      const prev=existsSync(counterFile)?JSON.parse(readFileSync(counterFile,'utf8')).count:0
      const next=prev+1
      writeFileSync(counterFile,JSON.stringify({count:next}),'utf8')
      reply(true,{
        replyText:'echo:'+String(msg.params?.prompt||''),
        callCount:next,
        caller:msg.caller,
        pid:process.pid,
      })
      return
    }
    if(msg.method==='models.hang'){
      setTimeout(()=>reply(true,'late'),60000)
      return
    }
    if(msg.method==='models.flood'){
      process.stdout.write('x'.repeat(600*1024)+'\\n')
      return
    }
    reply(false,'unknown method '+msg.method)
  }catch(e){
    reply(false,e.message)
  }
})
`
  const modelsPkg=buildSignedRuntimePlugin({
    signer:officialSigner,
    packageId:'shiqi.models',
    version:'0.1.0',
    permissions:['network.https'],
    contributions:[
      {id:'models.routing',family:'provider',point:'model-routing',scope:'user',required:true,permissions:['network.https']},
      {id:'models.settings',family:'view',point:'settings',scope:'user',required:false,permissions:[]},
    ],
    runtimeViews:[
      {id:'models.settings',title:'多模型直连',entry:'ui/settings.mjs',styles:['ui/models.css']},
    ],
    runtimeWorker:{entry:'worker/models.mjs',maxConcurrency:4,timeoutMs:1500},
    runtimeExports:[
      {id:'models.routing',methods:['models.complete','models.env']},
    ],
    extraFiles:[
      {path:'ui/settings.mjs',data:'import {LABEL} from "./helper.mjs";export function mountPluginView(r){r.textContent=LABEL}\n'},
      {path:'ui/helper.mjs',data:'export const LABEL="models-ready"\n'},
      {path:'ui/models.css',data:'.models-card{background:var(--raised);color:var(--ink)}\n'},
      {path:'worker/models.mjs',data:modelsWorkerCode},
    ],
  })

  // 2. Community consumer plugin: acme/assistant (imports provider:model-routing, calls it from BOTH UI and its own stdio worker!)
  const assistantWorkerCode=`
import {createInterface} from 'node:readline'

let hostSeq=0
const hostPending=new Map()

function callHost(action,payload){
  const id='h'+(++hostSeq)
  return new Promise((resolve,reject)=>{
    hostPending.set(id,{resolve,reject})
    process.stdout.write(JSON.stringify({id,type:'host_call',action,payload})+'\\n')
  })
}

const rl=createInterface({input:process.stdin,crlfDelay:Infinity})
rl.on('line',async line=>{
  if(!line.trim())return
  const msg=JSON.parse(line)
  if(msg.type==='host_result'){
    const p=hostPending.get(msg.id)
    if(p){hostPending.delete(msg.id);p.resolve(msg.result)}
    return
  }
  if(msg.type==='host_error'){
    const p=hostPending.get(msg.id)
    if(p){hostPending.delete(msg.id);p.reject(Error(msg.error?.message||'host_error'))}
    return
  }
  if(msg.type!=='call')return
  try{
    if(msg.method==='agent.runTurn'){
      const providers=await callHost('listProviders',{capability:'provider:model-routing'})
      const res=await callHost('callProvider',{
        packageId:providers[0].packageId,
        capability:'provider:model-routing',
        method:'models.complete',
        params:{prompt:msg.params?.input},
      })
      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:{providersCount:providers.length,upstream:res}})+'\\n')
      return
    }
    if(msg.method==='agent.tryForbidden'){
      const res=await callHost('callProvider',{
        packageId:'shiqi.models',
        capability:'provider:credentials',
        method:'models.env',
        params:null,
      })
      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:res})+'\\n')
      return
    }
  }catch(e){
    process.stdout.write(JSON.stringify({id:msg.id,type:'error',error:{message:e.message}})+'\\n')
  }
})
`
  const assistantPkg=buildSignedRuntimePlugin({
    signer:communitySigner,
    publisher:'acme-lab',
    publisherName:'Acme Lab',
    packageId:'acme/assistant',
    version:'0.1.0',
    permissions:[],
    contributions:[
      {id:'assistant.panel',family:'view',point:'panel',scope:'user',required:true,permissions:[]},
      {id:'assistant.agent',family:'provider',point:'agent',scope:'session',required:true,permissions:[]},
    ],
    runtimeViews:[
      {id:'assistant.panel',title:'Acme 助手',entry:'ui/panel.mjs',styles:[]},
    ],
    runtimeWorker:{entry:'worker/agent.mjs',maxConcurrency:4,timeoutMs:4000},
    runtimeExports:[
      {id:'assistant.agent',methods:['agent.runTurn']},
    ],
    runtimeImports:['provider:model-routing'],
    extraFiles:[
      {path:'ui/panel.mjs',data:'export function mountPluginView(r){r.textContent="acme"}\n'},
      {path:'worker/agent.mjs',data:assistantWorkerCode},
    ],
  })

  const dir=resolve(suiteDir,'rpc-bus')
  const store=new ControlStore(resolve(dir,'control'))
  const archives=new CommunityArchives(resolve(dir,'archives'))
  const catalogBytes=signCatalogEnvelope(1,[modelsPkg.catalogRow])
  const feedJson=JSON.stringify({
    packageId:'acme/assistant',
    version:'0.1.0',
    publisher:'acme-lab',
    signingKey:communitySigner.keyId,
    licenseType:'open-source',
    license:'MIT',
    repositoryUrl:'https://github.com/acme-lab/assistant',
    title:'Acme 助手',
    summary:'跨插件能力调用测试包',
    archive:{url:'https://plugins.acme.example.com/assistant.s17plugin',sha256:assistantPkg.archiveSha256},
    signature:{url:'https://plugins.acme.example.com/assistant.s17plugin.sig.json'},
  })

  const fetcher=async url=>{
    if(url===catalogUrl)return new Response(catalogBytes)
    if(url===`${downloadBase}shiqi.models-0.1.0.s17plugin`)return new Response(modelsPkg.archive)
    if(url===`${downloadBase}shiqi.models-0.1.0.s17plugin.sig.json`)return new Response(modelsPkg.signature)
    if(url==='https://plugins.acme.example.com/latest.json')return new Response(feedJson)
    if(url==='https://plugins.acme.example.com/assistant.s17plugin')return new Response(assistantPkg.archive)
    if(url==='https://plugins.acme.example.com/assistant.s17plugin.sig.json')return new Response(assistantPkg.signature)
    return new Response('not found',{status:404})
  }

  const market=new Marketplace({store,source:officialSource,fetcher,archives,now:()=>fixedNow})
  const revokedEvents=[]
  const guestBytes=await readFile(new URL('../host/renderer/plugin-guest.mjs',import.meta.url))
  const cssBytes=await readFile(new URL('../host/renderer/styles.css',import.meta.url))
  const runtime=new PluginRuntime({
    openMarketplace:async()=>market,
    cacheRoot:resolve(dir,'runtime-cache'),
    dataRoot:resolve(dir,'plugin-data'),
    loadShellAssets:async()=>({guestBytes,cssBytes}),
    onRevoked:ev=>revokedEvents.push(ev),
  })
  test.after(()=>runtime.closeAll())

  // Install both plugins
  await market.catalog()
  await market.commit((await market.prepare('install','shiqi.models@0.1.0')).id)
  await market.commit((await market.inspectCommunity('https://plugins.acme.example.com/latest.json')).id)

  // Zero idle worker processes before demand!
  assert.equal(runtime.activeWorkerCount(),0)

  // Open s17-plugin:// sandboxed UI leases
  const modelsLease=await runtime.openViewLease('shiqi.models','models.settings')
  const assistantLease=await runtime.openViewLease('acme/assistant','assistant.panel')
  assert.ok(modelsLease?.url.startsWith('s17-plugin://'))
  assert.ok(assistantLease?.url.startsWith('s17-plugin://'))

  // Verify s17-plugin:// asset responses & strict CSP
  const htmlRes=await runtime.serveAsset(new Request(modelsLease.url))
  assert.equal(htmlRes.status,200)
  assert.match(htmlRes.headers.get('content-security-policy')||'',/connect-src 'none'/)
  assert.match(htmlRes.headers.get('content-security-policy')||'',/sandbox allow-scripts/)
  const helperRes=await runtime.serveAsset(new Request(`s17-plugin://${modelsLease.token}/ui/helper.mjs`))
  assert.equal(helperRes.status,200)
  assert.match(await helperRes.text(),/models-ready/)
  const traversalRes=await runtime.serveAsset(new Request(`s17-plugin://${modelsLease.token}/manifest.json?x=1`))
  assert.equal(traversalRes.status,404)

  // 1. Self-RPC spawns shiqi.models worker on demand with isolated S17_PLUGIN_DATA_DIR & workspace TMP
  const envInfo=await runtime.handleFrameCall(modelsLease.token,'callSelf',{method:'models.env'})
  assert.equal(runtime.activeWorkerCount(),1)
  assert.equal(envInfo.pluginId,'shiqi.models')
  assert.ok(envInfo.dataDir.startsWith(resolve(dir,'plugin-data')),'plugin dataDir must stay inside configured dataRoot')
  assert.ok(envInfo.tmpDir.startsWith(envInfo.dataDir),'worker TMP must stay inside plugin dataDir, never C:\\Temp')
  assert.deepEqual(envInfo.perms,['network.https'])
  assert.equal(isProcessAlive(envInfo.pid),true)

  // 2. Inter-plugin UI -> Provider RPC (acme/assistant UI -> shiqi.models worker)
  const discovered=await runtime.handleFrameCall(assistantLease.token,'listProviders',{capability:'provider:model-routing'})
  assert.equal(discovered.length,1)
  assert.equal(discovered[0].packageId,'shiqi.models')

  const peerRes1=await runtime.handleFrameCall(assistantLease.token,'callProvider',{
    packageId:'shiqi.models',
    capability:'provider:model-routing',
    method:'models.complete',
    params:{prompt:'hello-17os'},
  })
  assert.equal(peerRes1.replyText,'echo:hello-17os')
  assert.equal(peerRes1.callCount,1)
  assert.deepEqual(peerRes1.caller,{packageId:'acme/assistant',kind:'peer',capability:'provider:model-routing'})

  // 3. Inter-plugin Worker -> Host Bus -> Provider Worker RPC (acme/assistant worker -> shiqi.models worker)
  const workerToWorker=await runtime.handleFrameCall(assistantLease.token,'callSelf',{
    method:'agent.runTurn',
    params:{input:'from-agent-worker'},
  })
  assert.equal(runtime.activeWorkerCount(),2)
  assert.equal(workerToWorker.providersCount,1)
  assert.equal(workerToWorker.upstream.replyText,'echo:from-agent-worker')
  assert.equal(workerToWorker.upstream.callCount,2)
  const assistantPid=runtime.activeWorkerPid('acme/assistant')
  assert.equal(isProcessAlive(assistantPid),true)

  // 4. Security gates: unexported method & unauthorized capability import are rejected fail-closed!
  await assert.rejects(
    runtime.handleFrameCall(assistantLease.token,'callProvider',{
      packageId:'shiqi.models',
      capability:'provider:model-routing',
      method:'models.hang', // exists in worker, NOT in runtimeExports!
      params:null,
    }),
    /provider method not exported/,
  )
  await assert.rejects(
    runtime.handleFrameCall(assistantLease.token,'callSelf',{method:'agent.tryForbidden'}),
    /plugin capability import not authorized/,
  )

  // 5. Per-call timeout & runaway output budget protection without affecting sibling workers
  await assert.rejects(
    runtime.handleFrameCall(modelsLease.token,'callSelf',{method:'models.hang'}),
    /timed out/,
  )
  await assert.rejects(
    runtime.handleFrameCall(modelsLease.token,'callSelf',{method:'models.flood'}),
    /exceeded byte budget|exited/,
  )
  // acme/assistant worker remains completely healthy despite shiqi.models worker crashing!
  assert.equal(isProcessAlive(assistantPid),true)

  // Respawn shiqi.models on next valid call and confirm persistent S17_PLUGIN_DATA_DIR survived crash!
  const recovered=await runtime.handleFrameCall(assistantLease.token,'callProvider',{
    packageId:'shiqi.models',
    capability:'provider:model-routing',
    method:'models.complete',
    params:{prompt:'after-restart'},
  })
  assert.equal(recovered.callCount,3,'isolated S17_PLUGIN_DATA_DIR must persist across worker restarts')
  const newModelsPid=recovered.pid
  assert.notEqual(newModelsPid,envInfo.pid)
  assert.equal(isProcessAlive(newModelsPid),true)

  // 6. Disabling shiqi.models immediately kills its OS worker process, revokes its UI lease, and blocks peer calls!
  await market.commit((await market.prepare('disable','shiqi.models')).id)
  await runtime.syncWithMarketplace()

  assert.equal(isProcessAlive(newModelsPid),false,'disabled plugin worker PID must be deterministically terminated')
  assert.equal((await runtime.serveAsset(new Request(modelsLease.url))).status,404,'revoked UI lease must return 404')
  assert.ok(revokedEvents.some(e=>e.packageId==='shiqi.models'&&e.tokens.includes(modelsLease.token)))
  await assert.rejects(
    runtime.handleFrameCall(assistantLease.token,'callProvider',{
      packageId:'shiqi.models',
      capability:'provider:model-routing',
      method:'models.complete',
      params:{prompt:'blocked'},
    }),
    /target provider plugin unavailable/,
  )

  // 7. Shutting down runtime terminates all remaining worker PIDs cleanly
  await runtime.closeAll()
  assert.equal(isProcessAlive(assistantPid),false,'closeAll must terminate all remaining plugin worker PIDs')
  assert.equal(runtime.activeWorkerCount(),0)
  assert.equal(runtime.activeLeaseCount(),0)
})

test('two independently signed settings placements survive market projection and withdraw on disable',async()=>{
  const signerA=generateAuthorKey()
  const signerB=generateAuthorKey()
  const make=(signer,packageId,target,version='0.1.0',placementId='fixture.settings',point='settings')=>
    buildSignedRuntimePlugin({
      signer,packageId,version,
      contributions:[{id:'fixture.settings',family:'view',point,scope:'user'}],
      runtimeViews:[{id:'fixture.settings',title:packageId,entry:'ui/settings.mjs',styles:[]}],
      extraFiles:[
        {path:'ui/settings.mjs',data:'export function mountPluginView(root){root.textContent="settings"}\n'},
        ...(target?[{
          path:SETTINGS_PLACEMENT_FILE,
          data:canonicalJson({schema:SETTINGS_PLACEMENT_SCHEMA,placements:[{id:placementId,target}]})+'\n',
        }]:[]),
      ],
    })
  const a=make(signerA,'shiqi.fixture-resources','diagnostics')
  const aUpgrade=make(signerA,'shiqi.fixture-resources','storage','0.1.1')
  const b=make(signerB,'shiqi.fixture-observer','diagnostics')
  const legacy=make(signerB,'shiqi.fixture-legacy',null)
  const foreign=make(signerB,'shiqi.fixture-wrong-id','about','0.1.0','other.settings')
  const wrongView=make(signerB,'shiqi.fixture-wrong-view','about','0.1.0','fixture.settings','panel')
  const badTarget=make(signerB,'shiqi.fixture-wrong-target','os:update')
  const packages=[a,aUpgrade,b,legacy,foreign,wrongView,badTarget]
  const published=signCatalogEnvelope(1,packages.map(item=>item.catalogRow))
  const store=new ControlStore(resolve(suiteDir,'settings-placement','control'))
  const archives=new CommunityArchives(resolve(suiteDir,'settings-placement','archives'))
  const create=fetcher=>new Marketplace({store,source:officialSource,archives,now:()=>fixedNow,fetcher})
  const market=create(async url=>{
    if(url===catalogUrl)return new Response(published)
    for(const item of packages){
      const base=downloadBase+item.catalogRow.packageId+'-'+item.catalogRow.version+'.s17plugin'
      if(url===base)return new Response(item.archive)
      if(url===base+'.sig.json')return new Response(item.signature)
    }
    return new Response(null,{status:404})
  })
  await market.catalog()
  const install=async item=>market.commit((await market.prepare('install',
    item.catalogRow.packageId+'@'+item.catalogRow.version)).id)
  await install(a)
  await install(b)
  await install(legacy)
  for(const invalid of [foreign,wrongView,badTarget]){
    await assert.rejects(install(invalid),/设置放置|settings-placement/)
  }
  const cold=create(async()=>{throw Error('offline')})
  const placements=async market=>{
    const views=(await market.dockContributions()).filter(row=>row.kind==='settings')
    return Object.fromEntries(views.map(row=>[row.rawPackageId,row.settingsTarget??null]))
  }
  assert.deepEqual(await placements(cold),{
    'shiqi.fixture-resources':'diagnostics',
    'shiqi.fixture-observer':'diagnostics',
    'shiqi.fixture-legacy':null,
  })
  const firstA=(await cold.dockContributions()).find(row=>row.rawPackageId==='shiqi.fixture-resources')
  await install(aUpgrade)
  const secondA=(await cold.dockContributions()).find(row=>row.rawPackageId==='shiqi.fixture-resources')
  assert.equal(secondA.settingsTarget,'storage')
  assert.equal(secondA.panelId,firstA.panelId,'same signer and view retain deep link identity')
  const rollback=await cold.prepareCommunity('rollback','shiqi.fixture-resources')
  await cold.commit(rollback.id)
  assert.equal((await placements(cold))['shiqi.fixture-resources'],'diagnostics')
  const disable=await cold.prepare('disable','shiqi.fixture-observer')
  await cold.commit(disable.id)
  assert.deepEqual(await placements(cold),{
    'shiqi.fixture-resources':'diagnostics',
    'shiqi.fixture-legacy':null,
  })
})
