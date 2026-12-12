import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {assertAuthorCompatibility} from '../host/plugin-interface.mjs'
import {CentralPageRegistry,PageLifecycleController} from '../host/renderer/central-pages.mjs'
import {
  CONVERSATION_PACKAGE,
  ConversationStore,
  MAX_MARKDOWN_BYTES,
  PERMISSION_PRESETS,
  contextAttachment,
  createComposerSlotRegistry,
  createConversationController,
  createInspectorPanelRegistry,
  createSessionMenuRegistry,
  decodeEntities,
  emptyDraft,
  fileAttachment,
  formatAgentShortName,
  formatElapsed,
  groupTimelineTurns,
  registerConversationPlugin,
  renderMarkdown,
  resolveTaskModelOptions,
  restoreTimelineLocation,
  resetConversationLocale,
  safeUrl,
  sameTimelineLocation,
  setConversationLocale,
  convText,
  STATE_LABELS,
  timelinePresentationEvents,
} from '../plugins/conversation/index.mjs'
import {FileConversationPersistence} from '../plugins/conversation/node-storage.mjs'
import {buildConversationPluginPackage} from '../plugins/conversation/package.mjs'
import {
  AUTHOR_VIEW_ARCHIVE_BYTES,
  admitAuthorContributions,
} from '../plugins/sdk/author-contribution.mjs'
import {verifyArchive} from '../plugins/sdk/pack.mjs'
import {verifySignedStatement} from '../plugins/sdk/sign.mjs'

const root=resolve(fileURLToPath(new URL('../',import.meta.url)))
const managedTmp=join(root,'.workspace','tmp')

function makeTestKeyPair(){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const spkiDer=publicKey.export({type:'spki',format:'der'})
  const raw32=spkiDer.subarray(spkiDer.length-32)
  return {
    privateKeyPem:privateKey.export({type:'pkcs8',format:'pem'}),
    signingKey:'ed25519:'+raw32.toString('base64'),
  }
}

test('conversation store enforces CAS revisions, creationToken idempotency, pin/archive, and atomic cold persistence',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'conv-store-test-'))
  try{
    const persistence=new FileConversationPersistence(dir)
    const store=await ConversationStore.open({persistence})

    const token=crypto.randomUUID()
    const absent=await store.resolve({creationToken:token})
    assert.deepEqual(absent,{status:'absent'})

    const created=await store.save({
      draft:{...emptyDraft({title:'合同审查会话'}),id:'',text:'初稿内容'},
      expectedRevision:0,
      creationToken:token,
    })
    assert.equal(created.revision,1)
    assert.equal(created.title,'合同审查会话')

    // Duplicate creationToken must fail-closed with creation_conflict and recover via drafts.resolve
    await assert.rejects(
      ()=>store.save({
        draft:{...emptyDraft({title:'重复提交'}),id:''},
        expectedRevision:0,
        creationToken:token,
      }),
      err=>err.code==='creation_conflict',
    )
    const resolved=await store.resolve({creationToken:token})
    assert.equal(resolved.status,'committed')
    assert.equal(resolved.draft.id,created.id)

    // Pin, archive, and stale CAS rejection
    const pinned=await store.save({
      draft:{...created,pinned:true,attachments:[contextAttachment('条款 4.2 违约金上限核查')]},
      expectedRevision:1,
    })
    assert.equal(pinned.revision,2)
    assert.equal(pinned.pinned,true)
    assert.equal(pinned.attachments.length,1)

    await assert.rejects(
      ()=>store.save({draft:{...pinned,title:'过期覆盖'},expectedRevision:1}),
      err=>err.code==='revision_conflict',
    )

    // Cold reload from anchored atomic file persistence
    const reopened=await ConversationStore.open({persistence})
    const pinnedPage=await reopened.list({pinned:true,archived:false})
    assert.equal(pinnedPage.items.length,1)
    assert.equal(pinnedPage.items[0].id,created.id)
    assert.equal(pinnedPage.items[0].summary,true)
    assert.equal(pinnedPage.items[0].text,'')

    const full=await reopened.get({id:created.id})
    assert.equal(full.text,'初稿内容')
    assert.equal(full.attachments[0].kind,'context')

    // Archive & restore, then CAS delete -> drafts.resolve reports draft_removed
    const archived=await reopened.save({draft:{...full,archived:true},expectedRevision:2})
    assert.equal((await reopened.list({archived:true})).items.length,1)
    assert.equal((await reopened.list({archived:false,pinned:true})).items.length,0)

    await assert.rejects(
      ()=>reopened.remove({id:created.id,expectedRevision:1}),
      err=>err.code==='revision_conflict',
    )
    await reopened.remove({id:created.id,expectedRevision:archived.revision})
    await assert.rejects(
      ()=>reopened.resolve({creationToken:token}),
      err=>err.code==='draft_removed',
    )
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})

test('controller freezes conflicting drafts for 3-way reconciliation and releases cleanly on PageLifecycleController revocation',async()=>{
  const store=new ConversationStore()
  const registry=new CentralPageRegistry()
  const unregister=registerConversationPlugin(registry)
  assert.equal(registry.settingOwner('conversation.send-key')?.packageId,CONVERSATION_PACKAGE)

  const abort=new AbortController()
  const ctrl=createConversationController({
    transport:req=>store.handleRequest(req),
    signal:abort.signal,
    autoSaveMs:20,
  })
  await ctrl.initialize()

  // Create and auto-save first conversation
  const localDraft=ctrl.getState().activeDraft
  ctrl.patchDraft(localDraft.id,{title:'架构评审',text:'本地初始段落'})
  await ctrl.flush()
  const savedId=ctrl.getState().selectedId
  assert.ok(!savedId.startsWith('unsaved-'))
  assert.equal(ctrl.getState().activeDraft.revision,1)

  // Simulate concurrent external writer advancing revision to 2
  const currentStored=await store.get({id:savedId})
  await store.save({
    draft:{...currentStored,text:'另一窗口写入的新版本'},
    expectedRevision:1,
  })

  // Local edit triggers revision_conflict -> draft is frozen, local text preserved!
  ctrl.patchDraft(savedId,{text:'本地未提交的新想法'})
  await ctrl.flush()
  const conflictState=ctrl.getState()
  assert.equal(conflictState.saveStatus,'conflict')
  assert.equal(conflictState.conflict.local.text,'本地未提交的新想法')
  assert.equal(conflictState.conflict.remote.text,'另一窗口写入的新版本')
  assert.equal(conflictState.conflict.remote.revision,2)

  // User chooses "保留本地并保存" -> rebases onto revision 2 -> commits revision 3
  const kept=await ctrl.keepLocalAndSave(savedId)
  assert.equal(kept,true)
  assert.equal(ctrl.getState().saveStatus,'saved')
  assert.equal(ctrl.getState().activeDraft.revision,3)
  assert.equal((await store.get({id:savedId})).text,'本地未提交的新想法')

  // Verify PageLifecycleController + revocation stops controller immediately
  const lifecycle=new PageLifecycleController(
    registry,
    async()=>({default:'conversation-surface'}),
    {async grant(){return {}},release(){}},
  )
  lifecycle.select('conversation.workspace','user')
  unregister()
  assert.equal(lifecycle.snapshot()?.status,'released')

  abort.abort()
  assert.equal(ctrl.patchDraft(savedId,{text:'撤权后不应生效'}),false)
})

test('multi-Agent handoff, approval resolution, and fail-closed unknown_outcome protection',async()=>{
  const store=new ConversationStore()
  const unregisterA=store.registerAgentAdapter('agent.shiqi',{
    title:'十七°Agent',
    async execute({command}){
      return {
        state:'waiting_approval',
        events:[
          {
            id:'assistant_1',
            kind:'assistant',
            title:'十七°Agent',
            text:`已接收：${command.text}`,
          },
          {
            id:'approval_1',
            kind:'approval',
            title:'请求读取工作区配置',
            request:{
              id:'req_01',
              target:'workspace/config.json',
              scope:'workspace',
              reason:'核对构建入口',
              revision:1,
              stale:false,
              choices:['批准一次','拒绝'],
            },
          },
        ],
      }
    },
  })
  store.registerAgentAdapter('agent.deepseek-harness',{
    title:'DeepSeek Harness',
    async execute({command}){
      return {
        state:'succeeded',
        events:[{id:'dsh_1',kind:'assistant',title:'DeepSeek Harness',text:`接手执行：${command.text}`}],
      }
    },
  })

  const draft=await store.save({
    draft:{...emptyDraft({agentId:'agent.shiqi'}),id:''},
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })

  // First turn auto-titles the conversation & enters waiting_approval
  const turn1=await store.submitCommand({
    taskId:draft.id,
    action:'send',
    text:'检查构建脚本并准备交接',
    expectedCursor:0,
  })
  assert.equal(turn1.accepted,true)
  assert.equal(turn1.snapshot.state,'waiting_approval')
  assert.equal((await store.get({id:draft.id})).title,'检查构建脚本并准备交接')

  // Resolve approval with CAS revision check
  await assert.rejects(
    ()=>store.submitCommand({
      taskId:draft.id,
      action:'resolve',
      expectedCursor:turn1.snapshot.cursor,
      requestId:'req_01',
      expectedRevision:99,
      decision:'批准一次',
    }),
    err=>err.code==='revision_conflict',
  )
  const resolved=await store.submitCommand({
    taskId:draft.id,
    action:'resolve',
    expectedCursor:turn1.snapshot.cursor,
    requestId:'req_01',
    expectedRevision:1,
    decision:'批准一次',
  })
  assert.equal(resolved.snapshot.state,'idle')

  // Handoff logical conversation from 十七°Agent -> DeepSeek Harness
  const handed=await store.handoffAgent({
    taskId:draft.id,
    toAgentId:'agent.deepseek-harness',
    expectedCursor:resolved.snapshot.cursor,
  })
  assert.equal(handed.draft.agentId,'agent.deepseek-harness')
  assert.equal(handed.snapshot.activeAgentId,'agent.deepseek-harness')
  assert.equal(handed.snapshot.events.at(-1).kind,'handoff')

  // Mark timeline unknown_outcome -> BOTH submitCommand and handoffAgent MUST fail-closed!
  await store.appendEvents(draft.id,[{
    id:'unknown_ev',
    kind:'error',
    status:'unknown_outcome',
    title:'网络中断，外部执行终态未知',
  }],{nextState:'unknown_outcome'})
  const snapAfterUnknown=await store.getSnapshot({taskId:draft.id})

  await assert.rejects(
    ()=>store.submitCommand({
      taskId:draft.id,
      action:'send',
      text:'禁止在 Unknown 状态重放',
      expectedCursor:snapAfterUnknown.cursor,
    }),
    err=>err.code==='unknown_outcome_blocked',
  )
  await assert.rejects(
    ()=>store.handoffAgent({
      taskId:draft.id,
      toAgentId:'agent.shiqi',
      expectedCursor:snapAfterUnknown.cursor,
    }),
    err=>err.code==='unknown_outcome_blocked',
  )
  unregisterA()
})

test('10,000-record conversation catalog pagination and search meet the <=100ms P95 performance budget',async()=>{
  const baseTime=Date.parse('2026-12-07T00:00:00.000Z')
  const drafts=Array.from({length:10_000},(_,i)=>({
    id:`conv_bench_${String(i).padStart(5,'0')}`,
    revision:1,
    title:i%250===0?`关键架构专题评审 #${i}`:`日常专业任务会话 #${i}`,
    text:'草稿摘要之外的正文缓冲区',
    agentId:i%3===0?'agent.shiqi':'agent.deepseek-harness',
    model:'Auto',
    reasoning:'Balanced',
    pinned:i<12,
    archived:i>=9800,
    surface:'agent',
    updatedAt:new Date(baseTime+i*1000).toISOString(),
    attachments:[],
    viewState:{},
  }))

  const store=new ConversationStore({initialState:{idCounter:10_000,drafts}})
  const samples=[]
  let cursor
  for(let page=0;page<10;page++){
    const t0=performance.now()
    const res=await store.list({archived:false,pinned:false,limit:50,...(cursor?{cursor}:{})})
    samples.push(performance.now()-t0)
    assert.equal(res.items.length,50)
    assert.ok(res.nextCursor&&res.nextCursor!==cursor)
    cursor=res.nextCursor
  }

  const tSearch0=performance.now()
  const searchRes=await store.list({query:'关键架构专题评审',limit:50})
  samples.push(performance.now()-tSearch0)
  assert.equal(searchRes.items.length,40)

  samples.sort((a,b)=>a-b)
  const p95=samples[Math.min(samples.length-1,Math.floor(samples.length*0.95))]
  assert.ok(p95<100,`expected 10k catalog P95 < 100ms, got ${p95.toFixed(2)}ms`)
})

test('shiqi.conversation builds both verified runtime and K4 declarative Ed25519 .s17plugin archives',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const outRuntime=await mkdtemp(join(managedTmp,'conv-pkg-runtime-'))
  const outDecl=await mkdtemp(join(managedTmp,'conv-pkg-decl-'))
  try{
    const {privateKeyPem,signingKey}=makeTestKeyPair()

    // 1. Full Runtime Package (all decoupled ESM + CSS modules + v1 contribution manifest)
    const runtimePkg=await buildConversationPluginPackage({
      outDir:outRuntime,
      workRoot:managedTmp,
      privateKeyPem,
      signingKey,
      delivery:'runtime',
    })
    assert.equal(verifyArchive(runtimePkg.envelope.archive).ok,true)
    assert.equal(verifySignedStatement(runtimePkg.signed,signingKey).ok,true)
    const admitted=admitAuthorContributions(
      runtimePkg.envelope.contributionBytes,
      {packageId:CONVERSATION_PACKAGE,requestedPermissions:[]},
      ()=>true,
    )
    assert.equal(admitted.status,'supported')
    assert.equal(admitted.contributions.length,5)
    assert.ok(admitted.contributions.some(c=>c.family==='view'&&c.point==='composer'&&c.scope==='session'&&c.required===true))
    assert.ok(admitted.contributions.some(c=>c.family==='provider'&&c.point==='conversation'&&c.scope==='session'))
    assert.equal(admitted.contributions.some(c=>c.point==='sessions'||c.point==='rail'||c.point==='global-tab'),false)

    // 2. K4 Declarative Package (<= 64 KiB budget, directly passes host assertAuthorCompatibility)
    const declPkg=await buildConversationPluginPackage({
      outDir:outDecl,
      workRoot:managedTmp,
      privateKeyPem,
      signingKey,
      delivery:'declarative',
    })
    assert.ok(declPkg.archiveBytes<=AUTHOR_VIEW_ARCHIVE_BYTES,
      `archive size ${declPkg.archiveBytes} must be <= ${AUTHOR_VIEW_ARCHIVE_BYTES}`)
    assert.equal(verifySignedStatement(declPkg.signed,signingKey).ok,true)

    const projections=assertAuthorCompatibility({
      packageId:CONVERSATION_PACKAGE,
      version:'1.0.0',
      requestedPermissions:[],
      envelope:declPkg.envelope,
    })

    const composer=projections.find(item=>item.kind==='composer')
    const panel=projections.find(item=>!item.kind)
    const settings=projections.find(item=>item.kind==='settings')
    const service=projections.find(item=>item.kind==='service')
    assert.ok(composer,'expected Home landing composer projection')
    assert.equal(composer.title,'首页任务输入')
    assert.equal(composer.body,convText('pkg.composerBody'))
    assert.ok(panel,'expected dockable conversation panel projection')
    assert.equal(panel.title,'对话')
    assert.equal(panel.railTitle,undefined)
    assert.equal(panel.tabTitle,undefined)
    assert.ok(settings&&settings.title==='对话与草稿')
    assert.equal(service,undefined,'session catalog search service belongs to shiqi.sessions, not shiqi.conversation')
  }finally{
    await rm(outRuntime,{recursive:true,force:true})
    await rm(outDecl,{recursive:true,force:true})
  }
})

test('project workspaces, conversation fork, unread state, density filtering, and extensible SessionMenuRegistry',async()=>{
  const store=new ConversationStore()
  const ctrl=createConversationController({
    transport:req=>store.handleRequest(req),
    autoSaveMs:15,
  })
  await ctrl.initialize()

  // 1. Add project workspaces & switch active workspace
  const wsA=await ctrl.addProject({name:'17OS 核心工作区',path:'G:\\Trae AI\\17OS'})
  const wsB=await ctrl.addProject({name:'官网发行工作区',path:'G:\\Trae AI\\website'})
  assert.equal(ctrl.getState().projects.length,2)
  assert.equal(ctrl.getState().workspace.projectId,wsB.projectId)

  await ctrl.openProject(wsA.projectId)
  assert.equal(ctrl.getState().workspace.projectId,wsA.projectId)

  // 2. Save draft in project, append rich events, mark unread, fork, and export Markdown
  const initial=ctrl.getState().activeDraft
  ctrl.patchDraft(initial.id,{title:'可分支架构评审',projectId:wsA.projectId,text:'草稿备注'})
  await ctrl.flush()
  const baseId=ctrl.getState().selectedId

  await store.appendEvents(baseId,[
    {id:'e1',kind:'user',text:'检查文件变更'},
    {id:'e2',kind:'tool',status:'succeeded',title:'扫描目录'},
    {id:'e3',kind:'diff',title:'变更',files:[{path:'view.mjs',additions:12,deletions:2}]},
    {id:'e4',kind:'assistant',title:'十七°Agent',text:'审查通过'},
  ],{nextState:'succeeded'})
  await ctrl.selectConversation(baseId)

  // Reversible timeline density filter (`Focus` collapses routine succeeded tool & diff events)
  const fullEvents=ctrl.getState().activeTimeline.events
  assert.equal(timelinePresentationEvents(fullEvents,'Detailed').length,4)
  assert.equal(timelinePresentationEvents(fullEvents,'Focus').length,2)

  // Mark unread & fork conversation
  await ctrl.markUnread(baseId,true)
  const listed=await store.list({projectId:wsA.projectId})
  assert.equal(listed.items[0].statusMeta.unread,true)

  const forked=await ctrl.forkConversation(baseId)
  assert.ok(forked&&forked.id!==baseId)
  assert.match(forked.title,/\(分支\)/)
  assert.equal(ctrl.getState().activeTimeline.events.length,5)
  assert.equal(ctrl.getState().activeTimeline.events.at(-1).kind,'checkpoint')

  const md=await ctrl.exportMarkdown(forked.id)
  assert.ok(md.includes('# 可分支架构评审 (分支)'))
  assert.ok(md.includes('审查通过'))

  // 3. Extensible SessionMenuRegistry orders core & third-party menu items cleanly
  const reg=createSessionMenuRegistry([
    {id:'late',order:900,resolve:()=>[{label:'删除',run(){}}]},
    {id:'early',order:100,resolve:()=>[{label:'重命名',run(){}}]},
  ])
  const disposePluginMenu=reg.register({
    id:'thirdparty.share',
    order:450,
    resolve:({draft})=>[{label:`分享 ${draft.title}`,run(){}}],
  })
  assert.deepEqual(
    reg.resolve({draft:{title:'会话A'}}).map(a=>a.label),
    ['重命名','分享 会话A','删除'],
  )
  disposePluginMenu()
  assert.deepEqual(
    reg.resolve({draft:{title:'会话A'}}).map(a=>a.label),
    ['重命名','删除'],
  )
  ctrl.dispose()
})

test('UI preferences persist through the conversation store and restore the last opened task',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'conv-prefs-test-'))
  try{
    const persistence=new FileConversationPersistence(dir)
    const store=await ConversationStore.open({persistence})
    await assert.rejects(
      ()=>store.updatePreferences({values:{'ui.sidebarWidth':999}}),
      err=>err.code==='invalid_request',
    )
    const a=await store.save({draft:{...emptyDraft({title:'任务 A'}),id:''},expectedRevision:0,creationToken:crypto.randomUUID()})
    await store.save({draft:{...emptyDraft({title:'任务 B'}),id:''},expectedRevision:0,creationToken:crypto.randomUUID()})
    await store.updatePreferences({values:{'ui.sidebarWidth':288,'ui.timelineDensity':'Focus','ui.lastDraftId':a.id}})

    const reopened=await ConversationStore.open({persistence})
    const ctrl=createConversationController({transport:req=>reopened.handleRequest(req),autoSaveMs:10})
    await ctrl.initialize()
    const st=ctrl.getState()
    assert.equal(st.preferences.values['ui.sidebarWidth'],288)
    assert.equal(st.preferences.values['ui.timelineDensity'],'Focus')
    assert.equal(st.selectedId,a.id)
    ctrl.dispose()

    // App cold-entry (`startOnNewTask: true`) always opens on a unified Home / New-Task draft
    // even when historical tasks and `ui.lastDraftId` exist, and `openHomeNewTask()` reuses untouched empty drafts
    const landingCtrl=createConversationController({
      transport:req=>reopened.handleRequest(req),
      autoSaveMs:10,
      startOnNewTask:true,
    })
    await landingCtrl.initialize()
    const firstEmptyId=landingCtrl.getState().selectedId
    assert.ok(firstEmptyId.startsWith('unsaved-'),'cold app entry must land on Home / New-Task empty draft')
    assert.equal(landingCtrl.getState().activeTimeline.events.length,0)
    await landingCtrl.selectConversation(a.id)
    assert.equal(landingCtrl.getState().selectedId,a.id)
    const returnedHome=landingCtrl.openHomeNewTask()
    assert.equal(returnedHome.id,firstEmptyId,'openHomeNewTask reuses untouched empty draft instead of duplicating')
    landingCtrl.dispose()
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})

test('6-mode permission presets, short Agent names, and independent model options',async()=>{
  // 1. Generic short Agent display names use provider title/id without hardcoding vendor names inside shiqi.conversation
  assert.equal(formatAgentShortName('shiqi.agent-claude-code','Claude Code (CLI)'),'Claude Code')
  assert.equal(formatAgentShortName('shiqi.agent-codex'),'codex')

  // 2. All 6 permission presets exist & draft-only blocks accidental execution while preserving draft edits
  assert.deepEqual(
    PERMISSION_PRESETS.map(p=>p.id),
    ['read-only','supervised','workspace-write','auto-review','full-access','draft-only'],
  )

  const store=new ConversationStore()
  const receivedCommands=[]
  store.registerAgentAdapter('agent.shiqi',{
    title:'17 Agent',
    models:['deepseek-chat','deepseek-reasoner'],
    defaultModel:'deepseek-chat',
    async execute({command}){
      receivedCommands.push(command)
      return {state:'succeeded',events:[{kind:'assistant',title:'17 Agent',text:command.text}]}
    },
  })
  const ctrl=createConversationController({
    transport:req=>store.handleRequest(req),
    autoSaveMs:10,
  })
  await ctrl.initialize()

  const d0=ctrl.getState().activeDraft
  const imgAtt=fileAttachment({name:'architecture.png',path:'G:\\Trae AI\\architecture.png',kind:'image'})
  ctrl.patchDraft(d0.id,{
    text:'仅保存不发送的草稿',
    model:'deepseek-reasoner',
    attachments:[imgAtt],
    viewState:{...d0.viewState,permissionMode:'draft-only'},
  })
  await ctrl.flush()

  await assert.rejects(
    ()=>ctrl.submitTurn({text:'尝试发送'}),
    err=>err.code==='draft_only_blocked',
  )

  // Switching back to supervised immediately re-enables normal execution and passes concrete model ID parameter
  const savedId=ctrl.getState().selectedId
  ctrl.patchDraft(savedId,{viewState:{permissionMode:'supervised'}})
  await ctrl.flush()
  const sent=await ctrl.submitTurn({text:'恢复发送验证'})
  assert.equal(sent.accepted,true)
  assert.equal(receivedCommands.at(-1).model,'deepseek-reasoner')
  assert.equal(receivedCommands.at(-1).permissionMode,'supervised')

  // 3. Concrete Task Model Catalog contains zero fake 'Auto' option and preserves unlisted custom saved models
  assert.deepEqual(resolveTaskModelOptions([], ''),[])
  assert.deepEqual(resolveTaskModelOptions([], 'Auto'),[])
  const modelOpts=resolveTaskModelOptions([{id:'deepseek-chat',label:'DeepSeek Chat'}], 'qwen3-coder-local')
  assert.equal(modelOpts.some(o=>o.id==='Auto'),false)
  assert.equal(modelOpts[0].id,'qwen3-coder-local')
  assert.equal(modelOpts[0].retained,true)
  assert.equal(modelOpts[1].id,'deepseek-chat')

  ctrl.dispose()
})

test('turn grouping, elapsed formatter, optimistic echo, follow-up steer/queue dock, and retry regeneration',async()=>{
  // 1. Compact elapsed formatting & turn grouping
  assert.equal(formatElapsed(0),'0s')
  assert.equal(formatElapsed(42_800),'42s')
  assert.equal(formatElapsed(65_000),'1m 05s')
  assert.equal(formatElapsed(3723_000),'1h 02m 03s')

  const sampleTurns=groupTimelineTurns([
    {id:'u1',kind:'user',text:'第一轮问题'},
    {id:'r1',kind:'reasoning',text:'先定位边界',durationMs:400},
    {id:'t1',kind:'tool',status:'succeeded',title:'rg contracts',input:'rg',output:'a\nb',durationMs:600},
    {id:'a1',kind:'assistant',title:'17 Agent',text:'第一轮回答',durationMs:1000},
    {id:'u2',kind:'user',text:'第二轮追问'},
    {id:'ap1',kind:'approval',title:'写入确认',request:{id:'req1',revision:1,target:'x.mjs'}},
  ])
  assert.equal(sampleTurns.length,2)
  assert.equal(sampleTurns[0].processCount,2)
  assert.equal(sampleTurns[0].replyCount,1)
  assert.equal(sampleTurns[0].durationMs,2000)
  assert.equal(sampleTurns[0].hasPendingGate,false)
  assert.equal(sampleTurns[1].hasPendingGate,true)

  // 2. Optimistic echo, follow-up queue ordering (steer ahead of queue), edit recall, auto-drain, and retry regeneration
  const store=new ConversationStore()
  const gates=[]
  let callIndex=0
  store.registerAgentAdapter('agent.shiqi',{
    title:'17 Agent',
    async execute({command}){
      const idx=++callIndex
      await new Promise(res=>gates.push(res))
      return {
        state:'succeeded',
        events:[
          {kind:'reasoning',title:'思考过程',text:`分析 #${idx}`,durationMs:300},
          {kind:'assistant',title:'17 Agent',text:`回复 #${idx}: ${command.text}`,durationMs:500},
        ],
      }
    },
  })

  const ctrl=createConversationController({
    transport:req=>store.handleRequest(req),
    autoSaveMs:10,
  })
  await ctrl.initialize()

  // Seed initial saved draft so submitTurn dispatches immediately into in-flight state
  ctrl.patchDraft(ctrl.getState().selectedId,{title:'队列与重生成验证'})
  await ctrl.flush()

  const firstRun=ctrl.submitTurn({action:'send',text:'首轮指令'})
  // Wait a microtask for dispatchCommand to enter in-flight state and emit optimistic user echo
  await new Promise(r=>setTimeout(r,15))
  assert.ok(ctrl.getState().activeRun)
  assert.equal(ctrl.getState().activeTimeline.state,'running')
  assert.equal(ctrl.getState().activeTimeline.events.at(-1).pending,true)
  assert.equal(ctrl.getState().activeTimeline.events.at(-1).text,'首轮指令')

  // Queue two follow-ups while run #1 is in flight: 'queue' then 'steer' -> 'steer' must sort ahead!
  await ctrl.submitTurn({action:'queue',text:'排队消息 B'})
  await ctrl.submitTurn({action:'steer',text:'插话消息 A'})
  await ctrl.submitTurn({action:'queue',text:'待取回编辑 C'})
  assert.deepEqual(
    ctrl.getState().activeQueue.map(q=>`${q.mode}:${q.text}`),
    ['steer:插话消息 A','queue:排队消息 B','queue:待取回编辑 C'],
  )

  // Recall '待取回编辑 C' for editing
  const thirdId=ctrl.getState().activeQueue[2].id
  const poppedText=ctrl.takeQueuedForEdit(thirdId)
  assert.equal(poppedText,'待取回编辑 C')
  assert.equal(ctrl.getState().activeQueue.length,2)

  // Release run #1 -> auto-drains '插话消息 A', then release run #2 -> auto-drains '排队消息 B'
  gates.shift()()
  await firstRun
  await new Promise(r=>setTimeout(r,25))
  assert.equal(gates.length,1)
  gates.shift()()
  await new Promise(r=>setTimeout(r,25))
  assert.equal(gates.length,1)
  gates.shift()()
  await new Promise(r=>setTimeout(r,30))

  assert.equal(ctrl.getState().activeQueue.length,0)
  assert.equal(ctrl.getState().activeRun,null)
  const assistantTexts=ctrl.getState().activeTimeline.events
    .filter(e=>e.kind==='assistant')
    .map(e=>e.text)
  assert.deepEqual(assistantTexts,[
    '回复 #1: 首轮指令',
    '回复 #2: 插话消息 A',
    '回复 #3: 排队消息 B',
  ])

  // True retry regeneration re-executes the latest user prompt ('排队消息 B') via the active adapter
  const retryPromise=ctrl.runLifecycleCommand('retry')
  await new Promise(r=>setTimeout(r,15))
  gates.shift()()
  await retryPromise
  const afterRetry=ctrl.getState().activeTimeline.events.filter(e=>e.kind==='assistant').map(e=>e.text)
  assert.equal(afterRetry.at(-1),'回复 #4: 排队消息 B')

  ctrl.dispose()
})

test('F-drive parity: timeline location restore, safe Markdown parser, persisted user attachments, and catalog first/refresh paging',async()=>{
  // 1. Timeline reading location validation & comparison (`timeline-location.ts` parity)
  assert.equal(restoreTimelineLocation(null),undefined)
  assert.equal(restoreTimelineLocation({version:2,followTail:true}),undefined)
  assert.deepEqual(
    restoreTimelineLocation({version:1,eventId:'ev_12',offset:48,followTail:false}),
    {version:1,eventId:'ev_12',offset:48,followTail:false},
  )
  assert.equal(
    sameTimelineLocation(
      {version:1,eventId:'ev_12',offset:48,followTail:false},
      {version:1,eventId:'ev_12',offset:48,followTail:false},
    ),
    true,
  )
  assert.equal(
    sameTimelineLocation(
      {version:1,eventId:'ev_12',offset:48,followTail:false},
      {version:1,followTail:true},
    ),
    false,
  )

  // 2. Safe URL & Markdown renderer (`parser.ts` + `MarkdownRich.tsx` parity)
  assert.equal(safeUrl('javascript:alert(1)'),null)
  assert.equal(safeUrl('https://user:pass@example.com/a'),null)
  assert.equal(safeUrl('https://17os.dev/docs\u202E'),null)
  assert.equal(safeUrl('https://17os.dev/docs'),'https://17os.dev/docs')
  assert.equal(decodeEntities('A &amp; B &#x31;&#55;'),'A & B 17')

  function makeMockDoc(){
    const mkNode=(tag,text)=>({
      tag,
      className:'',
      textContent:text??'',
      attrs:{},
      children:[],
      append(...nodes){this.children.push(...nodes)},
      setAttribute(k,v){this.attrs[k]=v},
      addEventListener(){},
    })
    return {
      createElement:tag=>mkNode(tag),
      createTextNode:text=>mkNode('#text',text),
    }
  }
  const mockDoc=makeMockDoc()
  const tree=renderMarkdown(mockDoc,[
    '##### 五级标题',
    '',
    '3. 第三项起算',
    '4. 第四项',
    '',
    '| 名称 | 数量 | 金额 |',
    '| :--- | :---: | ---: |',
    '| ~~旧版~~ | 2 | ![架构图](https://17os.dev/arch.png) |',
  ].join('\n'))
  assert.equal(tree.children[0].tag,'h5')
  assert.equal(tree.children[1].tag,'ol')
  assert.equal(tree.children[1].start,3)
  assert.equal(tree.children[2].tag,'div')
  const tableNode=tree.children[2].children[0]
  assert.equal(tableNode.tag,'table')
  const ths=tableNode.children[0].children[0].children
  assert.equal(ths[1].className,'is-align-center')
  assert.equal(ths[2].className,'is-align-right')
  const tds=tableNode.children[1].children[0].children
  assert.equal(tds[0].children[0].tag,'del')
  assert.equal(tds[2].children[0].className,'md-image-chip')

  const oversizedTree=renderMarkdown(mockDoc,'a'.repeat(MAX_MARKDOWN_BYTES+32))
  assert.equal(oversizedTree.children[0].className,'md-limit-note')

  // 3. Sent user messages persist attachments & catalog pager supports next -> prev -> first -> refresh
  const drafts=Array.from({length:12},(_,i)=>({
    ...emptyDraft({title:`分页会话 #${i+1}`,agentId:'agent.shiqi'}),
    id:`conv_page_${String(i+1).padStart(2,'0')}`,
    revision:1,
    updatedAt:new Date(Date.parse('2026-12-08T00:00:00Z')+i*1000).toISOString(),
  }))
  const store=new ConversationStore({initialState:{idCounter:20,drafts}})
  store.registerAgentAdapter('agent.shiqi',{
    title:'17 Agent',
    async execute({command}){
      return {state:'succeeded',events:[{kind:'assistant',title:'17 Agent',text:`收到 ${command.attachments.length} 个附件`}]}
    },
  })
  const ctrl=createConversationController({
    transport:req=>store.handleRequest(req),
    pageSize:4,
    autoSaveMs:10,
  })
  await ctrl.initialize()

  assert.equal(ctrl.getState().catalogs.navigation.items.length,4)
  await ctrl.turnCatalog('navigation','next')
  await ctrl.turnCatalog('navigation','next')
  assert.equal(ctrl.getState().catalogs.navigation.history.length,2)
  await ctrl.turnCatalog('navigation','first')
  assert.equal(ctrl.getState().catalogs.navigation.history.length,0)
  assert.equal(ctrl.getState().catalogs.navigation.cursor,undefined)
  await ctrl.turnCatalog('navigation','refresh')
  assert.equal(ctrl.getState().catalogs.navigation.items.length,4)

  const targetId=ctrl.getState().selectedId
  const att=fileAttachment({name:'paste-shot.png',path:'paste-shot.png (24 KB)',kind:'image'})
  ctrl.patchDraft(targetId,{attachments:[att],text:''})
  await ctrl.flush()
  await ctrl.submitTurn({action:'send',text:''})
  const userEv=ctrl.getState().activeTimeline.events.find(e=>e.kind==='user')
  assert.equal(userEv.attachments.length,1)
  assert.equal(userEv.attachments[0].name,'paste-shot.png')

  ctrl.dispose()
})

test('Rule 35.3 & Frontend §8: zero hardcoded CSS colors, paired hover color+background, zero scattered CJK UI literals, and live locale switching',async()=>{
  // 1. Stylesheet color & hover pairing audit
  const cssRaw=await readFile(join(root,'plugins','conversation','conversation.css'),'utf8')
  const cssClean=cssRaw.replace(/\/\*[\s\S]*?\*\//g,'')
  assert.equal(
    (cssClean.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/g)||[]).length,
    0,
    'conversation.css must contain zero hardcoded color literals',
  )
  const ruleRe=/([^{}]+)\{([^{}]+)\}/g
  for(const m of cssClean.matchAll(ruleRe)){
    const selectors=m[1].split(',').map(s=>s.trim()).filter(Boolean)
    const body=m[2]
    for(const sel of selectors){
      if(!sel.includes(':hover'))continue
      // Child icon/reveal visibility helpers inside a parent row hover are structural, not standalone interactive color shifts
      if(/\.(row-resting|row-actions|project-row-actions|project-folder-icon|project-chevron-icon|msg-actions)\b/.test(sel))continue
      const hasBg=/\bbackground(?:-color)?\s*:/.test(body)
      const hasFg=/(?:^|;|\s)color\s*:/.test(body)
      if(hasBg||hasFg){
        assert.ok(hasBg&&hasFg,`hover selector "${sel}" must pair both background and color`)
      }
    }
  }

  // 2. Zero non-comment CJK literals outside ui-text.mjs across all conversation runtime modules
  const runtimeModules=[
    'contracts.mjs','controller.mjs','index.mjs','input-trigger.mjs','markdown.mjs','node-storage.mjs',
    'package.mjs','plugin-api.mjs','remote-sessions-slot.mjs','runtime-ui.mjs',
    'store.mjs','tool-cards.mjs','view.mjs','worker.mjs',
  ]
  for(const file of runtimeModules){
    const src=await readFile(join(root,'plugins','conversation',file),'utf8')
    const stripped=src.replace(/\/\*[\s\S]*?\*\//g,'').split(/\r?\n/).map(l=>l.replace(/\/\/.*$/,'')).join('\n')
    assert.equal(/[\u4e00-\u9fff]/.test(stripped),false,`plugins/conversation/${file} must reference convText() instead of hardcoded CJK strings`)
  }

  // 3. Dynamic locale override updates STATE_LABELS, PERMISSION_PRESETS, and convText() live, then resets cleanly
  try{
    setConversationLocale({
      'state.running':'Running',
      'perm.supervised.label':'Supervised Mode',
      'sidebar.newTask':'New Task',
    })
    assert.equal(STATE_LABELS.running,'Running')
    assert.equal(PERMISSION_PRESETS.find(p=>p.id==='supervised').label,'Supervised Mode')
    assert.equal(convText('sidebar.newTask'),'New Task')
  }finally{
    resetConversationLocale()
  }
  assert.equal(STATE_LABELS.running,'运行中')
  assert.equal(convText('sidebar.newTask'),'新建任务')
})

test('close lifecycle flushForClose/isCloseReady, per-kind catalog race protection, invalid page rejection, and approval decision recording',async()=>{
  const store=new ConversationStore()
  const ctrl=createConversationController({
    transport:req=>store.handleRequest(req),
    autoSaveMs:5000,
    pageSize:4,
  })
  await ctrl.initialize()

  // 1. Unsaved draft & pending preferences mark isCloseReady() false until flushForClose() commits both
  assert.equal(ctrl.isCloseReady(),true)
  const d0=ctrl.getState().activeDraft
  ctrl.patchDraft(d0.id,{text:'关闭前必须冲刷的未保存正文'})
  ctrl.savePreferences({'ui.timelineDensity':'Detailed'})
  assert.equal(ctrl.isCloseReady(),false)

  const flushed=await ctrl.flushForClose()
  assert.equal(flushed.ready,true)
  assert.equal(flushed.dirtyCount,0)
  assert.equal(ctrl.isCloseReady(),true)
  const savedId=ctrl.getState().selectedId
  assert.equal((await store.get({id:savedId})).text,'关闭前必须冲刷的未保存正文')
  assert.equal(store.getPreferences().values['ui.timelineDensity'],'Detailed')

  // 2. Approval resolve persists explicit decision on request so view distinguishes resolved vs stale-expired
  await store.appendEvents(savedId,[{
    id:'ap_test',
    kind:'approval',
    title:'请求写入测试配置',
    request:{id:'req_decide',target:'config.json',scope:'workspace',revision:1,stale:false},
  }],{nextState:'waiting_approval'})
  await ctrl.selectConversation(savedId)
  const resApp=await ctrl.resolveApproval({requestId:'req_decide',expectedRevision:1,decision:'allow_once'})
  const updatedEv=resApp.snapshot.events.find(e=>e.id==='ap_test')
  assert.equal(updatedEv.request.stale,true)
  assert.equal(updatedEv.request.decision,'allow_once')
  ctrl.dispose()

  // 3. Per-kind catalog epoch drops stale out-of-order search responses & fail-closes malformed list responses
  const resolvers=new Map()
  const raceCtrl=createConversationController({
    transport:async req=>{
      if(req.method==='drafts.list'&&req.params?.query==='slow'){
        return new Promise(r=>resolvers.set('slow',()=>r({id:req.id,ok:true,result:{items:[{...emptyDraft({title:'过期慢结果'}),id:'conv_slow',revision:1,summary:true}]}})))
      }
      if(req.method==='drafts.list'&&req.params?.query==='fast'){
        return {id:req.id,ok:true,result:{items:[{...emptyDraft({title:'最新快结果'}),id:'conv_fast',revision:1,summary:true}]}}
      }
      if(req.method==='drafts.list'&&req.params?.query==='malformed'){
        return {id:req.id,ok:true,result:{items:[{id:'conv_bad_no_summary'}]}}
      }
      return store.handleRequest(req)
    },
    pageSize:4,
  })
  await raceCtrl.initialize()
  const pSlow=raceCtrl.searchCatalog('slow')
  const pFast=raceCtrl.searchCatalog('fast')
  await pFast
  resolvers.get('slow')()
  await pSlow
  assert.deepEqual(raceCtrl.getState().catalogs.search.items.map(i=>i.id),['conv_fast'])

  // Malformed response fails closed to page.error while preserving existing items
  await raceCtrl.searchCatalog('malformed')
  assert.ok(raceCtrl.getState().catalogs.search.error.includes('无效'))
  assert.deepEqual(raceCtrl.getState().catalogs.search.items.map(i=>i.id),['conv_fast'])
  raceCtrl.dispose()
})
