import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {assertAuthorCompatibility} from '../host/plugin-interface.mjs'
import {CentralPageRegistry} from '../host/renderer/central-pages.mjs'
import {
  ConversationStore,
  createComposerSlotRegistry,
  createConversationController,
  createDraftExtensionApi,
  createInspectorPanelRegistry,
  createSessionMenuRegistry,
} from '../plugins/conversation/index.mjs'
import {SESSIONS_PACKAGE,mountSessionsPlugin,registerSessionsPlugin,resetSessionsLocale,sessionsText,setSessionsLocale} from '../plugins/sessions/index.mjs'
import {buildSessionsPluginPackage} from '../plugins/sessions/package.mjs'
import {CONTEXT_PACKAGE,contextText,mountContextPlugin,resetContextLocale,setContextLocale} from '../plugins/context/index.mjs'
import {buildContextPluginPackage} from '../plugins/context/package.mjs'
import {USAGE_PACKAGE,estimateContextUsage,mountUsagePlugin,resetUsageLocale,sessionStats,setUsageLocale,usageText} from '../plugins/usage/index.mjs'
import {buildUsagePluginPackage} from '../plugins/usage/package.mjs'
import {TRACE_PACKAGE,buildRedactedTraceBundle,mountTracePlugin,resetTraceLocale,setTraceLocale,traceText} from '../plugins/trace/index.mjs'
import {buildTracePluginPackage} from '../plugins/trace/package.mjs'
import {AUTHOR_VIEW_ARCHIVE_BYTES,admitAuthorContributions} from '../plugins/sdk/author-contribution.mjs'
import {verifyArchive} from '../plugins/sdk/pack.mjs'
import {verifySignedStatement} from '../plugins/sdk/sign.mjs'

const root=resolve(fileURLToPath(new URL('../',import.meta.url)))
const managedTmp=join(root,'.workspace','tmp')

function makeTestKeyPair(){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const spkiDer=publicKey.export({type:'spki',format:'der'})
  return {
    privateKeyPem:privateKey.export({type:'pkcs8',format:'pem'}),
    signingKey:'ed25519:'+spkiDer.subarray(spkiDer.length-32).toString('base64'),
  }
}

async function makeCtrl(){
  const store=new ConversationStore()
  store.registerAgentAdapter('agent.shiqi',{
    title:'17 Agent',
    async execute({command}){
      return {state:'succeeded',events:[{kind:'assistant',title:'17 Agent',text:command.text,durationMs:800}]}
    },
  })
  const ctrl=createConversationController({transport:req=>store.handleRequest(req),autoSaveMs:10})
  await ctrl.initialize()
  return ctrl
}

function makeWorkbench(){
  let activeSessionManager=null
  return {
    root:null,
    get sessionManager(){return activeSessionManager},
    registerSessionManager(provider){
      activeSessionManager=provider
      provider.bind?.({})
      return ()=>{
        if(activeSessionManager===provider){
          provider.dispose?.()
          activeSessionManager=null
        }
      }
    },
    inspectorRegistry:createInspectorPanelRegistry([{id:'run',label:'运行',order:100,render:()=>null}]),
    composerRegistry:createComposerSlotRegistry(),
    menuRegistry:createSessionMenuRegistry(),
    copyText(){},
    openPreviewModal(){},
  }
}

test('sessions, context, usage and trace plugins import nothing from the conversation plugin',async()=>{
  for(const dir of ['sessions','context','usage','trace']){
    const files=dir==='sessions'
      ?['catalog.mjs','external-discovery.mjs','index.mjs','package.mjs','runtime-ui.mjs','worker.mjs']
      :['index.mjs','package.mjs']
    for(const file of files){
      const src=await readFile(join(root,'plugins',dir,file),'utf8')
      assert.ok(!/from\s+['"]\.\.\/conversation\//.test(src),`${dir}/${file} must not import conversation internals`)
    }
    const css=await readFile(join(root,'plugins',dir,`${dir}.css`),'utf8')
    assert.ok(css.length>0,`${dir} ships its own stylesheet`)
    const cssClean=css.replace(/\/\*[\s\S]*?\*\//g,'')
    assert.equal(
      (cssClean.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/g)||[]).length,
      0,
      `${dir}.css must contain zero hardcoded color literals`,
    )
    for(const m of cssClean.matchAll(/([^{}]+)\{([^{}]+)\}/g)){
      for(const sel of m[1].split(',').map(s=>s.trim()).filter(Boolean)){
        if(!sel.includes(':hover'))continue
        const hasBg=/\bbackground(?:-color)?\s*:/.test(m[2])
        const hasFg=/(?:^|;|\s)color\s*:/.test(m[2])
        if(hasBg||hasFg){
          assert.ok(hasBg&&hasFg,`${dir}.css hover selector "${sel}" must pair background and color`)
        }
      }
    }
  }
  const convCss=await readFile(join(root,'plugins','conversation','conversation.css'),'utf8')
  for(const cls of ['sessions-','conv-sidebar ','session-row','project-group','workspace-picker-btn','usage-','context-meter','trace-filter','ctx-select']){
    assert.ok(!convCss.includes(cls),`conversation.css must not carry ${cls} styles`)
  }
})

test('the extension API exposes no controller and confines plugin writes to their own capsule',async()=>{
  const ctrl=await makeCtrl()
  const api=createDraftExtensionApi(ctrl)
  assert.equal('controller' in api,false)
  assert.equal(typeof api.patchDraft,'undefined')
  assert.ok(Object.isFrozen(api))

  // Validated attachments only
  assert.equal(api.addAttachment({kind:'context',content:'   '}).includes('不能为空'),true)
  assert.equal(api.addAttachment({kind:'context',content:'约束 A'}),undefined)
  assert.equal(ctrl.getState().activeDraft.attachments.length,1)

  // Namespaced capsule; cannot touch conversation-owned fields
  assert.equal(api.setTaskSetting('shiqi.context','contextMode','saver'),true)
  assert.equal(api.getTaskSetting('shiqi.context','contextMode'),'saver')
  assert.equal(ctrl.getState().activeDraft.viewState['plugin:shiqi.context'].contextMode,'saver')
  assert.equal(api.setTaskSetting('BAD NS','x',1),false)
  assert.equal(api.setTaskSetting('shiqi.context','x',{nested:true}),false)
  assert.equal(api.setTaskSetting('shiqi.context','permissionMode','full-access'),true)
  assert.equal(ctrl.getState().activeDraft.viewState.permissionMode,undefined,'plugin capsule write never leaks into root viewState')
  ctrl.dispose()
})

test('each companion plugin mounts and withdraws independently of the others',async()=>{
  const ctrl=await makeCtrl()
  await ctrl.submitTurn({text:'第一轮任务'})
  const wb=makeWorkbench()
  const tabs=()=>wb.inspectorRegistry.list({}).map(p=>p.id)

  const offSessions=mountSessionsPlugin(wb)
  assert.ok(wb.sessionManager,'shiqi.sessions registers session directory manager')
  assert.equal(wb.composerRegistry.list('meta-left',{}).length,1)
  const draftSample=ctrl.getState().activeDraft
  assert.equal(wb.menuRegistry.resolve({draft:draftSample,state:ctrl.getState()}).length,9)

  const offUsage=mountUsagePlugin(wb)
  assert.deepEqual(tabs(),['run','usage'])
  assert.equal(wb.composerRegistry.list('meta-right',{}).length,1)
  assert.equal(wb.composerRegistry.list('attachment-menu',{}).length,0)

  const offContext=mountContextPlugin(wb)
  const offTrace=mountTracePlugin(wb)
  assert.deepEqual(tabs(),['run','context','usage','trace'])
  assert.equal(wb.composerRegistry.list('attachment-menu',{}).length,1)
  assert.ok(wb.menuRegistry.resolve({draft:draftSample,state:ctrl.getState()}).some(m=>m.id==='export-trace'))
  assert.equal(wb.menuRegistry.resolve({draft:draftSample,state:ctrl.getState()}).length,10)

  // Removing shiqi.sessions withdraws sidebar manager, workspace picker & 9 session menu items while leaving conversation & other companions intact
  offSessions()
  assert.equal(wb.sessionManager,null)
  assert.equal(wb.composerRegistry.list('meta-left',{}).length,0)
  assert.deepEqual(wb.menuRegistry.resolve({draft:draftSample,state:ctrl.getState()}).map(m=>m.id),['export-trace'])

  // Removing context leaves usage and trace intact
  offContext()
  assert.deepEqual(tabs(),['run','usage','trace'])
  assert.equal(wb.composerRegistry.list('meta-right',{}).length,1)

  const usage=estimateContextUsage(ctrl.getState())
  assert.ok(usage.usedTokens>0&&usage.budgetTokens===64_000)
  const stats=sessionStats(ctrl.getState())
  assert.equal(stats.turns.length,1)
  assert.equal(stats.totals.reported,null)
  assert.equal(stats.totals.durationMs,800)
  const bundle=JSON.parse(buildRedactedTraceBundle(ctrl.getState()))
  assert.equal('agent' in bundle,false)

  offUsage()
  offTrace()
  assert.deepEqual(tabs(),['run'])
  assert.equal(wb.composerRegistry.list('meta-right',{}).length,0)
  assert.equal(wb.menuRegistry.resolve({draft:draftSample,state:ctrl.getState()}).length,0)
  ctrl.dispose()
})

test('sessions, context, usage and trace each build a standalone signed package that depends on shiqi.conversation',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const {privateKeyPem,signingKey}=makeTestKeyPair()
  const cases=[
    [SESSIONS_PACKAGE,buildSessionsPluginPackage,['dist/index.mjs','dist/sessions.css']],
    [CONTEXT_PACKAGE,buildContextPluginPackage,['dist/index.mjs','dist/context.css']],
    [USAGE_PACKAGE,buildUsagePluginPackage,['dist/index.mjs','dist/usage.css']],
    [TRACE_PACKAGE,buildTracePluginPackage,['dist/index.mjs','dist/trace.css']],
  ]
  for(const [packageId,build,files] of cases){
    const out=await mkdtemp(join(managedTmp,'companion-pkg-'))
    try{
      const pkg=await build({outDir:out,workRoot:managedTmp,privateKeyPem,signingKey})
      const verified=verifyArchive(pkg.envelope.archive)
      assert.equal(verified.ok,true)
      const names=verified.entries.map(e=>e.path)
      for(const f of files)assert.ok(names.some(n=>n.endsWith(f)),`${packageId} ships ${f}`)
      assert.ok(!names.some(n=>/conversation|controller|store\.mjs|view\.mjs/.test(n)),`${packageId} does not bundle conversation files`)
      assert.deepEqual(verified.manifest.package.dependencies.map(d=>d.packageId),['shiqi.conversation'])
      const admitted=admitAuthorContributions(pkg.envelope.contributionBytes,{packageId,requestedPermissions:[]},()=>true)
      assert.equal(admitted.status,'supported',`${packageId} contributions admitted`)
      if(packageId===SESSIONS_PACKAGE){
        assert.ok(admitted.contributions.some(c=>c.family==='provider'&&c.point==='sessions'&&c.scope==='user'))
        assert.equal(admitted.contributions.some(c=>c.point==='composer'||c.point==='conversation'),false)
      }
    }finally{
      await rm(out,{recursive:true,force:true})
    }
  }

  // Declarative <= 64 KiB package & CentralPageRegistry verification for standalone shiqi.sessions
  const outDecl=await mkdtemp(join(managedTmp,'sessions-decl-'))
  try{
    const declPkg=await buildSessionsPluginPackage({
      outDir:outDecl,
      workRoot:managedTmp,
      privateKeyPem,
      signingKey,
      delivery:'declarative',
    })
    assert.ok(declPkg.archiveBytes<=AUTHOR_VIEW_ARCHIVE_BYTES)
    assert.equal(verifySignedStatement(declPkg.signed,signingKey).ok,true)
    const projections=assertAuthorCompatibility({
      packageId:SESSIONS_PACKAGE,
      version:'1.0.0',
      requestedPermissions:[],
      envelope:declPkg.envelope,
    })
    const panel=projections.find(item=>!item.kind)
    const service=projections.find(item=>item.kind==='service')
    assert.ok(panel&&panel.title==='对话管理')
    assert.ok(service&&service.records.includes('新建任务草稿'))
  }finally{
    await rm(outDecl,{recursive:true,force:true})
  }

  const registry=new CentralPageRegistry()
  const unregSessions=registerSessionsPlugin(registry)
  assert.equal(registry.get('sessions.archive')?.packageId,SESSIONS_PACKAGE)
  assert.equal(registry.get('sessions.catalog')?.packageId,SESSIONS_PACKAGE)
  unregSessions()
  assert.equal(registry.get('sessions.archive'),undefined)
})

test('companion plugins centralize all UI copy in self-contained locale tables and switch labels dynamically',async()=>{
  for(const dir of ['sessions','context','usage','trace']){
    const files=dir==='sessions'
      ?['catalog.mjs','external-discovery.mjs','index.mjs','package.mjs','runtime-ui.mjs','worker.mjs']
      :['index.mjs','package.mjs']
    for(const file of files){
      const src=await readFile(join(root,'plugins',dir,file),'utf8')
      const withoutComments=src.replace(/\/\*[\s\S]*?\*\//g,'').split(/\r?\n/).map(l=>l.replace(/\/\/.*$/,'')).join('\n')
      const withoutLocaleBlock=withoutComments.replace(/export const [A-Z]+_LOCALE_ZH_CN=Object\.freeze\(\{[\s\S]*?\r?\n\}\)/,'')
      assert.equal(/[\u4e00-\u9fff]/.test(withoutLocaleBlock),false,`plugins/${dir}/${file} must have zero hardcoded CJK strings outside its locale dictionary`)
    }
  }

  const wb=makeWorkbench()
  const offS=mountSessionsPlugin(wb)
  const offC=mountContextPlugin(wb)
  const offU=mountUsagePlugin(wb)
  const offT=mountTracePlugin(wb)
  try{
    setSessionsLocale({'menu.rename':'Rename Task'})
    setContextLocale({'tab.label':'Context'})
    setUsageLocale({'tab.label':'Usage'})
    setTraceLocale({'tab.label':'Trace'})
    assert.deepEqual(wb.inspectorRegistry.list({}).map(p=>p.label),['运行','Context','Usage','Trace'])
    assert.equal(sessionsText('menu.rename'),'Rename Task')
    assert.equal(wb.menuRegistry.resolve({draft:{id:'conv_1',title:'A'}})[0].label,'Rename Task')
    assert.equal(contextText('tab.label'),'Context')
    assert.equal(usageText('tab.label'),'Usage')
    assert.equal(traceText('tab.label'),'Trace')
  }finally{
    resetSessionsLocale()
    resetContextLocale()
    resetUsageLocale()
    resetTraceLocale()
    offS()
    offC()
    offU()
    offT()
  }
  assert.equal(sessionsText('menu.rename'),'重命名')
  assert.equal(contextText('tab.label'),'上下文')
  assert.equal(usageText('tab.label'),'用量')
  assert.equal(traceText('tab.label'),'追踪')
})

test('switching model, routing strategy, or reasoning in composer never triggers session catalog reload flashes',async()=>{
  const store=new ConversationStore()
  const rpcLog=[]
  const ctrl=createConversationController({
    transport:async req=>{
      rpcLog.push(req.method)
      return store.handleRequest(req)
    },
    autoSaveMs:10,
    startOnNewTask:true,
  })
  await ctrl.initialize()
  rpcLog.length=0

  // 1. Blank Home composer (`unsaved-...`): switching model / routing / reasoning keeps configuration locally without creating a ghost session or refreshing catalogs
  const blankId=ctrl.getState().selectedId
  assert.ok(blankId.startsWith('unsaved-'))
  ctrl.patchDraft(blankId,{model:'DeepSeek-V3.2'})
  ctrl.patchDraft(blankId,{reasoning:'Smarter',viewState:{routingStrategy:'Preferred',collaborationMode:'plan'}})
  await ctrl.flush()
  assert.deepEqual(rpcLog,[],'blank home composer model/config switch must make 0 RPC calls')
  assert.equal(ctrl.getState().activeDraft.model,'DeepSeek-V3.2')
  assert.equal(ctrl.getState().activeDraft.reasoning,'Smarter')

  // 2. Once the user actually enters draft text, it persists with the chosen model/reasoning and updates catalog silently once
  ctrl.patchDraft(blankId,{title:'模型切换零闪烁回归',text:'真正输入任务正文后才落盘'})
  await ctrl.flush()
  const savedId=ctrl.getState().selectedId
  assert.ok(!savedId.startsWith('unsaved-'))
  assert.equal((await store.get({id:savedId})).model,'DeepSeek-V3.2')

  // 3. On an already-saved conversation, changing model / routing / reasoning saves draft config with 0 `drafts.list` catalog reloads
  rpcLog.length=0
  const prevUpdatedAt=ctrl.getState().activeDraft.updatedAt
  ctrl.patchDraft(savedId,{model:'Claude-4-Sonnet',viewState:{routingStrategy:'Locked'}})
  await ctrl.flush()
  assert.deepEqual(rpcLog,['drafts.save'],'changing model on saved session must not trigger drafts.list catalog reloads')
  assert.equal(ctrl.getState().activeDraft.updatedAt,prevUpdatedAt,'changing model config must not artificially bump session sort timestamp')
})
