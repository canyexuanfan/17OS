import assert from 'node:assert/strict'
import {generateKeyPairSync,sign} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {CommunityArchives} from '../host/community-archives.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {Marketplace} from '../host/marketplace.mjs'
import {inspectAuthorPackage} from '../host/plugin-interface.mjs'
import {PluginRuntime} from '../host/plugin-runtime.mjs'
import {buildConversationPluginPackage} from '../plugins/conversation/package.mjs'
import {FileConversationPersistence} from '../plugins/conversation/node-storage.mjs'
import {
  ConversationStore,
  applyTriggerReplacement,
  classifyTimeBucket,
  computeInlineDiffRows,
  detectInputTrigger,
  distinguishingPathSuffixes,
  emptyDraft,
  extractLatestTodoSnapshot,
  headTailCap,
  parseAnsiSegments,
  parseDiffFence,
  resolveTaskModelOptions,
  resolveTriggerKeyAction,
  tokenizeCodeLine,
} from '../plugins/conversation/index.mjs'
import {AUTHOR_CONTRIBUTION_FILE} from '../plugins/sdk/author-contribution.mjs'
import {AUTHOR_RUNTIME_FILE,AUTHOR_RUNTIME_SCHEMA} from '../plugins/sdk/author-runtime.mjs'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {packageManifest} from '../plugins/sdk/schema.mjs'
import {canonicalJson,generateAuthorKey,releaseStatement,sha256,signStatement} from '../plugins/sdk/sign.mjs'
import {encodeTar} from '../plugins/sdk/tar.mjs'
import {buildSessionsPluginPackage} from '../plugins/sessions/package.mjs'
import {SessionsCatalogStore,buildHighlightSnippet} from '../plugins/sessions/catalog.mjs'
import {ExternalSessionDiscovery,decodeClaudeProjectDirName} from '../plugins/sessions/external-discovery.mjs'

const tmpRoot=resolve('.workspace','tmp')
await mkdir(tmpRoot,{recursive:true})
const suiteDir=await mkdtemp(join(tmpRoot,'conv-ses-runtime-'))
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
const fixedNow=Date.parse('2026-12-11T04:00:00Z')

function signCatalogEnvelope(sequence,releases){
  const payload=Buffer.from(JSON.stringify({
    schema:2,
    sequence,
    issuedAt:'2026-12-10T00:00:00Z',
    expiresAt:'2026-12-15T00:00:00Z',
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

function buildMockAgentCorePlugin(signer){
  const packageId='shiqi.harness.claude-code'
  const version='0.1.0'
  const contributionDoc={
    contract:HOST_CONTRIBUTION,
    packageId,
    contributions:[{
      contract:HOST_CONTRIBUTION,
      id:'cc.agent',
      family:'provider',
      point:'agent',
      scope:'session',
      required:true,
      permissions:[],
    }],
  }
  const runtimeDoc={
    exports:[{
      id:'cc.agent',
      methods:['agent.cancelTurn','agent.describe','agent.resolveApproval','agent.runTurn'],
    }],
    imports:[],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[],
    worker:{entry:'worker.mjs',maxConcurrency:4,timeoutMs:15000},
  }
  const workerCode=[
    "import {createInterface} from 'node:readline'",
    "const rl=createInterface({input:process.stdin,crlfDelay:Infinity})",
    "rl.on('line',line=>{",
    "  const msg=JSON.parse(line)",
    "  if(msg.type!=='call')return",
    "  if(msg.method==='agent.describe'){",
    "    process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:{",
    "      agentId:'shiqi.harness.claude-code',",
    "      title:'Claude Code',",
    "      shortName:'Claude Code',",
    "      description:'Local isolated CC CLI core',",
    "      defaultModel:'claude-sonnet-4-5',",
    "      models:[",
    "        {id:'claude-sonnet-4-5',label:'Claude Sonnet 4.5',description:'Native CC model'},",
    "        {id:'claude-opus-4-6',label:'Claude Opus 4.6',description:'Deep architecture reasoning'}",
    "      ]",
    "    }})+'\\n')",
    "    return",
    "  }",
    "  if(msg.method==='agent.runTurn'){",
    "    const txt=msg.params?.command?.text||''",
    "    if(txt.includes('APPROVAL')){",
    "      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:{",
    "        state:'waiting_approval',",
    "        events:[",
    "          {kind:'reasoning',title:'CC Plan',text:'Checking write target',durationMs:120},",
    "          {kind:'approval',title:'Write README.md',request:{id:'cc_req_1',target:'README.md',scope:'workspace',reason:'Update docs',revision:1,stale:false}}",
    "        ]",
    "      }})+'\\n')",
    "    }else{",
    "      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:{",
    "        state:'succeeded',",
    "        events:[{kind:'assistant',title:'Claude Code',text:'CC Reply: '+txt+' ['+(msg.params?.draft?.model||'Auto')+']',durationMs:240}]",
    "      }})+'\\n')",
    "    }",
    "    return",
    "  }",
    "  if(msg.method==='agent.resolveApproval'){",
    "    process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:{",
    "      state:'succeeded',",
    "      events:[{kind:'assistant',title:'Claude Code',text:'Approved ('+msg.params?.command?.decision+') and completed write.',durationMs:180}]",
    "    }})+'\\n')",
    "    return",
    "  }",
    "  process.stdout.write(JSON.stringify({id:msg.id,type:'result',result:{cancelled:true}})+'\\n')",
    "})",
  ].join('\n')

  const payload=[
    {path:AUTHOR_CONTRIBUTION_FILE,data:Buffer.from(canonicalJson(contributionDoc)+'\n')},
    {path:AUTHOR_RUNTIME_FILE,data:Buffer.from(canonicalJson(runtimeDoc)+'\n')},
    {path:'worker.mjs',data:Buffer.from(workerCode,'utf8')},
  ].sort((a,b)=>a.path.localeCompare(b.path,'en'))

  const manifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'shiqi',name:'十七°OS',signingKey:signer.keyId},
    package:packageManifest({
      packageId,
      version,
      components:[{componentId:'cc.worker',kind:'app',transport:'stdio',requestedPermissions:[]}],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['any']},
    contributions:{tools:[],views:[]},
    files:payload.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)})),
  }
  const manifestBytes=Buffer.from(JSON.stringify(manifest))
  const archive=encodeTar([{path:'manifest.json',data:manifestBytes},...payload])
  const archiveSha256=sha256(archive)
  const signature=Buffer.from(JSON.stringify(signStatement(releaseStatement({
    manifest,
    archiveSha256,
    manifestSha256:sha256(manifestBytes),
  }),signer.privateKeyPem)))
  return {
    packageId,
    version,
    archive,
    signature,
    catalogRow:{
      kind:'author',
      packageId,
      version,
      publisher:catalogPublisher,
      authorPublisher:'shiqi',
      signingKey:signer.keyId,
      source:downloadBase,
      archiveBytes:archive.length,
      signatureBytes:signature.length,
      packageSha256:archiveSha256,
      signatureSha256:sha256(signature),
    },
  }
}

test('SessionsCatalogStore meets <=100ms P95 on 10,000 sessions and cold-restart ConversationStore fails closed on interrupted runs',async()=>{
  // 1. 10,000-record standalone SessionsCatalogStore pagination & search benchmark
  const baseTs=Date.parse('2026-12-10T00:00:00Z')
  const sessions=Array.from({length:10_000},(_,i)=>({
    id:`conv_ses_${String(i).padStart(5,'0')}`,
    revision:1,
    title:i%200===0?`核心解耦专项验收 #${i}`:`日常任务记录 #${i}`,
    agentId:'shiqi.harness.claude-code',
    model:'claude-sonnet-4-5',
    reasoning:'Balanced',
    pinned:i<10,
    archived:i>=9900,
    surface:'agent',
    updatedAt:new Date(baseTs+i*1000).toISOString(),
    statusMeta:{state:'idle',pendingKind:null,unread:false,eventCount:2},
  }))
  const sesStore=new SessionsCatalogStore({initialState:{projectCounter:0,sessions}})
  const samples=[]
  let cursor
  for(let page=0;page<8;page++){
    const t0=performance.now()
    const res=await sesStore.list({archived:false,pinned:false,limit:50,...(cursor?{cursor}:{})})
    samples.push(performance.now()-t0)
    assert.equal(res.items.length,50)
    cursor=res.nextCursor
  }
  const tSearch=performance.now()
  const found=await sesStore.list({query:'核心解耦专项验收',limit:50})
  samples.push(performance.now()-tSearch)
  assert.equal(found.items.length,50)
  samples.sort((a,b)=>a-b)
  const p95=samples[Math.min(samples.length-1,Math.floor(samples.length*0.95))]
  assert.ok(p95<100,`expected standalone SessionsCatalogStore 10k P95 < 100ms, got ${p95.toFixed(2)}ms`)

  // 2. Production model options without providers never inject fake placeholder models or a fake 'Auto' option
  const prodModels=resolveTaskModelOptions([],'')
  assert.deepEqual(prodModels.map(m=>m.id),[])

  // 3. Cold-restart interrupted run fails closed to `unknown_outcome`
  const crashDir=await mkdtemp(join(suiteDir,'cold-crash-'))
  const persistence=new FileConversationPersistence(crashDir)
  const store1=await ConversationStore.open({persistence,recoverInterruptedOnBoot:true})
  const draft=await store1.save({
    draft:{...emptyDraft({title:'中断前运行中任务'}),id:''},
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })
  await store1.appendEvents(draft.id,[{id:'u1',kind:'user',text:'写入生产配置'}],{nextState:'running'})
  assert.equal((await store1.getSnapshot({taskId:draft.id})).state,'running')

  // Simulate process restart reopening persisted store
  const reopened=await ConversationStore.open({persistence,recoverInterruptedOnBoot:true})
  const recoveredSnap=await reopened.getSnapshot({taskId:draft.id})
  assert.equal(recoveredSnap.state,'unknown_outcome')
  assert.equal(recoveredSnap.events.at(-1).status,'unknown_outcome')
  await assert.rejects(
    ()=>reopened.submitCommand({taskId:draft.id,action:'send',text:'尝试继续发送',expectedCursor:recoveredSnap.cursor}),
    err=>err.code==='unknown_outcome_blocked',
  )
})

test('author-runtime-v1 shiqi.conversation and shiqi.sessions decouple completely across stdio workers and hot-plug with provider:agent',async()=>{
  const signer=generateAuthorKey()
  const pkgOut=await mkdtemp(join(suiteDir,'built-pkgs-'))

  const convBuilt=await buildConversationPluginPackage({
    outDir:join(pkgOut,'conv'),
    workRoot:suiteDir,
    privateKeyPem:signer.privateKeyPem,
    signingKey:signer.keyId,
    version:'0.1.0',
    delivery:'author-runtime-v1',
  })
  const sesBuilt=await buildSessionsPluginPackage({
    outDir:join(pkgOut,'ses'),
    workRoot:suiteDir,
    privateKeyPem:signer.privateKeyPem,
    signingKey:signer.keyId,
    version:'0.1.0',
    delivery:'author-runtime-v1',
  })
  const ccMock=buildMockAgentCorePlugin(signer)

  // Both formal packages pass strict v0.1.25 inspectAuthorPackage checks with zero dependencies
  const convInspected=inspectAuthorPackage({
    packageId:'shiqi.conversation',
    version:'0.1.0',
    publisher:'shiqi',
    signingKey:signer.keyId,
    requestedPermissions:[],
    envelope:convBuilt.envelope,
  })
  assert.ok(convInspected.contributions.some(c=>c.kind==='composer'&&c.delivery==='author-runtime-v1'))
  assert.ok(convInspected.contributions.some(c=>c.kind==='settings'&&c.delivery==='author-runtime-v1'))
  assert.ok(convInspected.contributions.some(c=>c.kind==='runtime-capability'&&c.capability==='provider:conversation'))
  assert.equal(convInspected.contributions.some(c=>!c.kind),false,'conversation runtime must not shadow Unified Home with a separate dock panel')

  const sesInspected=inspectAuthorPackage({
    packageId:'shiqi.sessions',
    version:'0.1.0',
    publisher:'shiqi',
    signingKey:signer.keyId,
    requestedPermissions:[],
    envelope:sesBuilt.envelope,
  })
  assert.deepEqual(sesBuilt.envelope.manifest.package.dependencies,[])
  assert.ok(sesInspected.contributions.some(c=>!c.kind&&c.delivery==='author-runtime-v1'&&c.title==='对话管理'))
  assert.ok(sesInspected.contributions.some(c=>c.kind==='runtime-capability'&&c.capability==='provider:sessions'))

  // Wire real Marketplace + PluginRuntime (`0.1.25` kernel)
  const convSigBytes=await readFile(convBuilt.outputs.signature)
  const sesSigBytes=await readFile(sesBuilt.outputs.signature)
  const catalogRows=[
    {
      kind:'author',
      packageId:'shiqi.conversation',
      version:'0.1.0',
      publisher:catalogPublisher,
      authorPublisher:'shiqi',
      signingKey:signer.keyId,
      source:downloadBase,
      archiveBytes:convBuilt.archiveBytes,
      signatureBytes:convSigBytes.length,
      packageSha256:sha256(convBuilt.envelope.archive),
      signatureSha256:sha256(convSigBytes),
    },
    {
      kind:'author',
      packageId:'shiqi.sessions',
      version:'0.1.0',
      publisher:catalogPublisher,
      authorPublisher:'shiqi',
      signingKey:signer.keyId,
      source:downloadBase,
      archiveBytes:sesBuilt.archiveBytes,
      signatureBytes:sesSigBytes.length,
      packageSha256:sha256(sesBuilt.envelope.archive),
      signatureSha256:sha256(sesSigBytes),
    },
    ccMock.catalogRow,
  ]
  const signedCatalog=signCatalogEnvelope(1,catalogRows)
  const assetsByUrl=new Map([
    [catalogUrl,signedCatalog],
    [`${downloadBase}shiqi.conversation-0.1.0.s17plugin`,convBuilt.envelope.archive],
    [`${downloadBase}shiqi.conversation-0.1.0.s17plugin.sig.json`,convSigBytes],
    [`${downloadBase}shiqi.sessions-0.1.0.s17plugin`,sesBuilt.envelope.archive],
    [`${downloadBase}shiqi.sessions-0.1.0.s17plugin.sig.json`,sesSigBytes],
    [`${downloadBase}shiqi.harness.claude-code-0.1.0.s17plugin`,ccMock.archive],
    [`${downloadBase}shiqi.harness.claude-code-0.1.0.s17plugin.sig.json`,ccMock.signature],
  ])

  const envDir=await mkdtemp(join(suiteDir,'host-env-'))
  const market=new Marketplace({
    store:new ControlStore(join(envDir,'control')),
    source:officialSource,
    archives:new CommunityArchives(join(envDir,'archives')),
    now:()=>fixedNow,
    fetcher:async url=>{
      const bytes=assetsByUrl.get(String(url))
      if(!bytes)return new Response(null,{status:404})
      return new Response(bytes,{status:200})
    },
  })
  const runtime=new PluginRuntime({
    openMarketplace:async()=>market,
    cacheRoot:join(envDir,'runtime-cache'),
    dataRoot:join(envDir,'plugin-data'),
    loadShellAssets:async()=>({
      guestBytes:Buffer.from('// guest\n'),
      cssBytes:Buffer.from(':root{--paper:#faf9f5;--ink:#1b1a18}\n'),
    }),
  })

  try{
    await market.catalog(()=>true)

    // -------------------------------------------------------------------------
    // Phase A: Install ONLY `shiqi.conversation` -> pure 1v1 mode + cold persistence
    // -------------------------------------------------------------------------
    const planConv=await market.prepare('install','shiqi.conversation@0.1.0')
    await market.commit(planConv.id,()=>true)

    const lease=await runtime.openViewLease('shiqi.conversation','conversation.composer')
    assert.ok(lease?.url.startsWith('s17-plugin://'))
    const logoResp=await runtime.serveAsset(new Request(`s17-plugin://${lease.token}/assets/desktop-mark-256.png`))
    assert.equal(logoResp.status,200)
    assert.equal(logoResp.headers.get('content-type'),'image/png')

    const discSolo=await runtime.handleFrameCall(lease.token,'callSelf',{method:'runtime.discoverProviders',params:{}})
    assert.equal(discSolo.sessionsConnected,false)
    assert.deepEqual(discSolo.providers,[])

    // Pure 1v1 mode exposes zero multi-session catalog or project groups
    const listSolo=await runtime.handleFrameCall(lease.token,'callSelf',{
      method:'conversation.rpc',
      params:{id:'r1',method:'drafts.list',params:{}},
    })
    assert.deepEqual(listSolo.result.items,[])

    const createToken=crypto.randomUUID()
    const savedSolo=await runtime.handleFrameCall(lease.token,'callSelf',{
      method:'conversation.rpc',
      params:{
        id:'r2',
        method:'drafts.save',
        params:{
          draft:{...emptyDraft({title:'单装纯对话草稿'}),id:'',text:'跨冷重启保留的本地草稿'},
          expectedRevision:0,
          creationToken:createToken,
        },
      },
    })
    assert.equal(savedSolo.ok,true)
    const firstTaskId=savedSolo.result.id

    // Simulate worker cold restart: kill worker PID via revokePackage, reopen lease, verify disk persistence
    const convPid1=runtime.activeWorkerPid('shiqi.conversation')
    assert.ok(isProcessAlive(convPid1))
    await runtime.revokePackage('shiqi.conversation','test cold restart')
    assert.equal(isProcessAlive(convPid1),false)

    const lease2=await runtime.openViewLease('shiqi.conversation','conversation.composer')
    const reloadedDraft=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'conversation.rpc',
      params:{id:'r3',method:'drafts.get',params:{id:firstTaskId}},
    })
    assert.equal(reloadedDraft.result.text,'跨冷重启保留的本地草稿')

    // -------------------------------------------------------------------------
    // Phase B: Hot-install `shiqi.sessions` -> multi-session backfill, projects & cross-worker RPC
    // -------------------------------------------------------------------------
    const planSes=await market.prepare('install','shiqi.sessions@0.1.0')
    await market.commit(planSes.id,()=>true)

    const discWithSessions=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'runtime.discoverProviders',
      params:{},
    })
    assert.equal(discWithSessions.sessionsConnected,true)
    assert.equal(discWithSessions.sessionsPackageId,'shiqi.sessions')

    // Backfilled draft now appears in `shiqi.sessions`'s independent catalog!
    const listJoined=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'conversation.rpc',
      params:{id:'r4',method:'drafts.list',params:{archived:false}},
    })
    assert.equal(listJoined.result.items.length,1)
    assert.equal(listJoined.result.items[0].id,firstTaskId)

    // Create project workspace (executes in `shiqi.sessions` worker!) & open `shiqi.sessions` standalone panel
    const projAdded=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'conversation.rpc',
      params:{id:'r5',method:'projects.add',params:{name:'17OS 插件研发组',path:'G:\\Trae AI\\17OS'}},
    })
    assert.equal(projAdded.result.projects.length,1)

    const sesLease=await runtime.openViewLease('shiqi.sessions','sessions.panel')
    assert.ok(sesLease)
    const openInConvRes=await runtime.handleFrameCall(sesLease.token,'callSelf',{
      method:'sessions.openInConversation',
      params:{id:firstTaskId},
    })
    assert.equal(openInConvRes.connected,true)
    assert.equal(openInConvRes.result.selectedId,firstTaskId)

    // -------------------------------------------------------------------------
    // Phase C: Hot-install `shiqi.harness.claude-code` (WITHOUT `shiqi.models`) -> cc-switch decoupling
    // -------------------------------------------------------------------------
    const planCc=await market.prepare('install','shiqi.harness.claude-code@0.1.0')
    await market.commit(planCc.id,()=>true)

    const discWithCc=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'runtime.discoverProviders',
      params:{},
    })
    assert.equal(discWithCc.providers.length,1)
    assert.equal(discWithCc.providers[0].agentId,'shiqi.harness.claude-code')
    assert.deepEqual(
      discWithCc.providers[0].models.map(m=>m.id),
      ['claude-sonnet-4-5','claude-opus-4-6'],
    )
    assert.equal(discWithCc.modelRoutingConnected,false,'works natively with CC models without requiring shiqi.models')

    // Switch draft to CC core + claude-opus-4-6 & run turn with approval gate -> resolve approval
    await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'conversation.rpc',
      params:{
        id:'r6',
        method:'conversation.handoff',
        params:{taskId:firstTaskId,toAgentId:'shiqi.harness.claude-code',expectedCursor:0},
      },
    })
    const turnApproval=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'conversation.rpc',
      params:{
        id:'r7',
        method:'conversation.command',
        params:{taskId:firstTaskId,action:'send',text:'Please trigger APPROVAL gate',expectedCursor:1},
      },
    })
    assert.equal(turnApproval.result.snapshot.state,'waiting_approval')

    // `shiqi.sessions` immediately reflects `pendingKind: 'approval'` in its independent catalog
    const sesDesc=await runtime.handleFrameCall(sesLease.token,'callSelf',{method:'sessions.describe',params:{}})
    assert.equal(sesDesc.counts.attention,1)

    const turnResolved=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'conversation.rpc',
      params:{
        id:'r8',
        method:'conversation.command',
        params:{
          taskId:firstTaskId,
          action:'resolve',
          expectedCursor:turnApproval.result.snapshot.cursor,
          requestId:'cc_req_1',
          expectedRevision:1,
          decision:'allow_once',
        },
      },
    })
    assert.equal(turnResolved.result.snapshot.state,'succeeded')
    assert.match(turnResolved.result.snapshot.events.at(-1).text,/Approved \(allow_once\)/)

    // -------------------------------------------------------------------------
    // Phase D: Disable `shiqi.sessions` -> worker killed, instant fallback to pure 1v1!
    // -------------------------------------------------------------------------
    const sesPid=runtime.activeWorkerPid('shiqi.sessions')
    assert.ok(isProcessAlive(sesPid))
    const disableSes=await market.prepare('disable','shiqi.sessions')
    await market.commit(disableSes.id,()=>true)
    await runtime.syncWithMarketplace()
    assert.equal(isProcessAlive(sesPid),false)

    const discAfterDisableSes=await runtime.handleFrameCall(lease2.token,'callSelf',{
      method:'runtime.discoverProviders',
      params:{},
    })
    assert.equal(discAfterDisableSes.sessionsConnected,false)
    assert.equal(discAfterDisableSes.providers.length,1,'conversation & CC core keep running unharmed')
  }finally{
    await runtime.closeAll()
  }
})

test('reused DSH / CodePilot / InkNexus / claudecodeui primitives: input triggers, headTailCap, ANSI, diff fences, path suffixes, turn-level fork & local CC/Codex JSONL import',async()=>{
  // 1. URL-safe `/` & `@` trigger detection + removable Command Badge Backspace reducer
  assert.equal(detectInputTrigger('https://github.com/plan',23),null,'URL slash must never trigger command menu')
  assert.equal(detectInputTrigger('contact user@domain.com',23),null,'email @ must never trigger mention menu')
  assert.deepEqual(detectInputTrigger('/pl',3),{
    kind:'slash',
    trigger:'/',
    query:'pl',
    quoted:false,
    start:0,
    end:3,
  })
  assert.equal(detectInputTrigger('/pl',3,{hasBadge:true}),null,'active command badge suppresses duplicate leading slash')
  const quotedHit=detectInputTrigger('Check @"G:\\Trae AI\\17OS\\plugins',31)
  assert.equal(quotedHit?.kind,'mention')
  assert.equal(quotedHit?.quoted,true)
  assert.equal(quotedHit?.query,'G:\\Trae AI\\17OS\\plugins')
  const replaced=applyTriggerReplacement('Check @"G:\\Trae AI',detectInputTrigger('Check @"G:\\Trae AI',18),'@G:\\Trae AI\\17OS')
  assert.equal(replaced.text,'Check @"G:\\Trae AI\\17OS" ')
  assert.deepEqual(
    resolveTriggerKeyAction({key:'Backspace'},{menuOpen:false,hasBadge:true,caretStart:0,caretEnd:0}),
    {action:'remove-badge'},
  )

  // 2. Head+Tail output cap, ANSI SGR parser, Inline LCS Diff, Todo snapshot & Diff Fence
  const twentyLines=Array.from({length:20},(_,i)=>`line-${i+1}`)
  const capped=headTailCap(twentyLines,8,false)
  assert.equal(capped.capped,true)
  assert.equal(capped.head[0],'line-1')
  assert.equal(capped.tail.at(-1),'line-20')
  assert.equal(capped.head.length+capped.tail.length+capped.hiddenCount,20)

  const ansiSegs=parseAnsiSegments('\x1b[1;32mPASS\x1b[0m \x1b[31mFAIL\x1b[0m')
  assert.ok(ansiSegs.some(s=>s.text==='PASS'&&s.className.includes('ansi-green')&&s.className.includes('ansi-bold')))
  assert.ok(ansiSegs.some(s=>s.text==='FAIL'&&s.className.includes('ansi-red')))

  const lcsDiff=computeInlineDiffRows({before:'const a = 1\nconst b = 2',after:'const a = 1\nconst b = 3\nconst c = 4'})
  assert.equal(lcsDiff.additions,2)
  assert.equal(lcsDiff.deletions,1)

  const fence=parseDiffFence('@@ -1,2 +1,2 @@\n-old\n+new\n context')
  assert.equal(fence.additions,1)
  assert.equal(fence.deletions,1)
  assert.ok(tokenizeCodeLine('export async function run() { return 42 }','js').some(t=>t.cls==='md-tok-kw'))

  const todoSnap=extractLatestTodoSnapshot([
    {id:'e1',kind:'tool',toolName:'TodoWrite',todos:[{content:'Step A',status:'completed'},{content:'Step B',status:'in_progress'}]},
  ])
  assert.equal(todoSnap.doneCount,1)
  assert.equal(todoSnap.runningCount,1)
  assert.equal(todoSnap.total,2)

  // 3. Distinguishing path suffixes, time buckets, batchMutate, bundle export/import & turn-level fork/rewind
  const suffixes=distinguishingPathSuffixes([
    {id:'p1',name:'app',path:'G:\\ClientA\\app'},
    {id:'p2',name:'app',path:'G:\\ClientB\\app'},
    {id:'p3',name:'unique',path:'G:\\ClientC\\unique'},
  ])
  assert.equal(suffixes.get('p1'),'ClientA')
  assert.equal(suffixes.get('p2'),'ClientB')
  assert.equal(suffixes.has('p3'),false)
  assert.equal(classifyTimeBucket(fixedNow-1000,fixedNow),'today')

  const convStore=new ConversationStore()
  const created=await convStore.save({
    draft:{...emptyDraft({title:'多轮分支与全文检索测试'}),id:''},
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })
  await convStore.appendEvents(created.id,[
    {id:'ev1',sequence:1,kind:'user',text:'第一轮问题：如何设计微内核插件？'},
    {id:'ev2',sequence:2,kind:'assistant',text:'第一轮回答：采用 Ed25519 签名与能力总线。'},
    {id:'ev3',sequence:3,kind:'user',text:'第二轮问题：如何做冷启动恢复？'},
    {id:'ev4',sequence:4,kind:'assistant',text:'第二轮回答：中断运行标记为 unknown_outcome。'},
  ],{nextState:'succeeded'})

  // Turn-level fork (`upToSequence: 2`) keeps only Turn 1 + fork checkpoint
  const branched=await convStore.fork({id:created.id,upToSequence:2})
  assert.equal(branched.snapshot.events.filter(e=>e.kind!=='checkpoint').length,2)
  assert.equal(branched.snapshot.events[1].id,'ev2')

  // Full-text content search finds body keywords not present in title
  const contentHits=await convStore.searchContent({query:'Ed25519 能力总线'})
  assert.ok(contentHits.hits.some(h=>h.sessionId===created.id))
  const snipParts=buildHighlightSnippet(contentHits.hits[0].snippet,'Ed25519',120)
  assert.ok(snipParts.highlights.length>0)
  assert.equal(
    snipParts.text.slice(snipParts.highlights[0].start,snipParts.highlights[0].end).toLowerCase(),
    'ed25519',
  )

  // Rewind truncates events >= sequence 3 cleanly
  const rewound=await convStore.rewindToSequence({taskId:created.id,beforeSequence:3})
  assert.equal(rewound.snapshot.events.length,2)

  // Standalone SessionsCatalogStore batchMutate & JSON bundle round-trip
  const sesCatalog=new SessionsCatalogStore()
  await sesCatalog.upsert({session:{id:'s_a',title:'Session A',updatedAt:'2026-12-10T01:00:00Z'}})
  await sesCatalog.upsert({session:{id:'s_b',title:'Session B',updatedAt:'2026-12-10T02:00:00Z'}})
  await sesCatalog.batchMutate({ids:['s_a','s_b'],action:'pin'})
  assert.equal((await sesCatalog.list({pinned:true})).items.length,2)
  const exported=sesCatalog.exportBundle()
  assert.equal(exported.schema,'s17.sessions.bundle/1')
  const sesCatalog2=new SessionsCatalogStore()
  const importedBundle=await sesCatalog2.importBundle({bundle:exported})
  assert.equal(importedBundle.count,2)

  // 4. Read-only Claude Code & Codex JSONL external discovery + full timeline normalization
  assert.match(decodeClaudeProjectDirName('C--Users-wzm33--orca-bots-new-bot'),/^C:\\Users\\wzm33/)
  const extFixtureDir=await mkdtemp(join(suiteDir,'ext-cli-'))
  const ccProjDir=join(extFixtureDir,'claude-projects','C--Users-wzm33-demo-app')
  const codexDayDir=join(extFixtureDir,'codex-sessions','2026','12','11')
  await mkdir(ccProjDir,{recursive:true})
  await mkdir(codexDayDir,{recursive:true})

  // Write realistic Claude Code JSONL (including `<command-name>` noise, thinking, tool_use + tool_result, TodoWrite)
  const ccLines=[
    JSON.stringify({type:'user',cwd:'G:\\DemoApp',timestamp:'2026-12-11T01:00:00Z',message:{content:'<command-name>/clear</command-name>'}}),
    JSON.stringify({type:'user',cwd:'G:\\DemoApp',gitBranch:'main',timestamp:'2026-12-11T01:01:00Z',message:{content:'帮我重构会话导入解析器并补齐单测'}}),
    JSON.stringify({
      type:'assistant',
      timestamp:'2026-12-11T01:01:05Z',
      message:{
        model:'claude-sonnet-4-5',
        content:[
          {type:'thinking',thinking:'先扫描 JSONL 目录结构与 Windows 盘符编码'},
          {type:'tool_use',id:'tu_1',name:'TodoWrite',input:{todos:[{content:'解析 CC JSONL',status:'completed'}]}},
          {type:'tool_use',id:'tu_2',name:'Bash',input:{command:'node --test'}},
          {type:'text',text:'已完成解析器重构并通过测试。'},
        ],
      },
    }),
    JSON.stringify({
      type:'user',
      timestamp:'2026-12-11T01:01:08Z',
      message:{content:[{type:'tool_result',tool_use_id:'tu_2',content:'pass 12\nfail 0',is_error:false}]},
    }),
  ]
  await writeFile(join(ccProjDir,'cc-session-001.jsonl'),ccLines.join('\n')+'\n','utf8')

  // Write 0-byte Codex file (must be safely skipped) + realistic Codex rollout JSONL (`shell_command` + `apply_patch`)
  await writeFile(join(codexDayDir,'rollout-empty.jsonl'),'','utf8')
  const codexLines=[
    JSON.stringify({timestamp:'2026-12-11T02:00:00Z',type:'session_meta',payload:{id:'cx-999',cwd:'G:\\Trae AI\\17OS',model:'gpt-5.2-codex'}}),
    JSON.stringify({timestamp:'2026-12-11T02:00:02Z',type:'event_msg',payload:{type:'user_message',kind:'plain',message:'检查宿主与插件零耦合边界'}}),
    JSON.stringify({timestamp:'2026-12-11T02:00:04Z',type:'response_item',payload:{type:'function_call',call_id:'fc_1',name:'shell_command',arguments:JSON.stringify({command:['git','diff','--stat','host/']})}}),
    JSON.stringify({timestamp:'2026-12-11T02:00:05Z',type:'response_item',payload:{type:'function_call_output',call_id:'fc_1',output:'0 files changed'}}),
    JSON.stringify({timestamp:'2026-12-11T02:00:06Z',type:'response_item',payload:{type:'custom_tool_call',call_id:' patch_1',name:'apply_patch',input:'*** Begin Patch\n*** Update File: plugins/conversation/view.mjs\n@@ -1 +1 @@\n-old\n+new'}}),
    JSON.stringify({timestamp:'2026-12-11T02:00:08Z',type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:'宿主目录 0 字节改动，边界完好。'}]}}),
  ]
  await writeFile(join(codexDayDir,'rollout-2026-12-11-cx-999.jsonl'),codexLines.join('\n')+'\n','utf8')

  const discovery=new ExternalSessionDiscovery({
    claudeProjectsDir:join(extFixtureDir,'claude-projects'),
    codexSessionsDir:join(extFixtureDir,'codex-sessions'),
  })
  const discRes=await discovery.discover({source:'all'})
  assert.equal(discRes.counts.claudeCode,1)
  assert.equal(discRes.counts.codex,1)
  assert.equal(discRes.counts.total,2)

  const parsedCC=await discovery.parseForImport('cc:cc-session-001')
  assert.equal(parsedCC.info.projectPath,'G:\\DemoApp')
  assert.equal(parsedCC.events[0].kind,'user')
  assert.equal(parsedCC.events[0].text,'帮我重构会话导入解析器并补齐单测','noise <command-name> was filtered out')
  const bashEv=parsedCC.events.find(e=>e.toolName==='Bash')
  assert.match(bashEv.output,/pass 12/)
  const planEv=parsedCC.events.find(e=>e.kind==='plan')
  assert.equal(planEv.steps[0].status,'done')

  const parsedCx=await discovery.parseForImport('codex:cx-999')
  assert.equal(parsedCx.info.projectPath,'G:\\Trae AI\\17OS')
  assert.ok(parsedCx.events.some(e=>e.toolName==='Bash'))
  assert.ok(parsedCx.events.some(e=>e.kind==='diff'&&e.toolName==='ApplyPatch'))

  // Verify importing into ConversationStore preserves full normalized timeline
  const impIntoConv=await convStore.importSession({
    session:{
      id:'ext_cc_001',
      title:parsedCC.info.title,
      agentId:parsedCC.info.agentId,
      model:parsedCC.info.model,
      updatedAt:parsedCC.info.updatedAt,
    },
    events:parsedCC.events,
  })
  assert.equal(impIntoConv.draft.id,'ext_cc_001')
  assert.equal(impIntoConv.snapshot.events.length,parsedCC.events.length)
})
