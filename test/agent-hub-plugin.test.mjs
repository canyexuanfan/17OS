import assert from 'node:assert/strict'
import {generateKeyPairSync,sign} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {chmod,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {PassThrough} from 'node:stream'
import {delimiter,join,resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {CommunityArchives} from '../host/community-archives.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {Marketplace} from '../host/marketplace.mjs'
import {assertAuthorCompatibility} from '../host/plugin-interface.mjs'
import {PluginRuntime} from '../host/plugin-runtime.mjs'
import {
  AGENT_HUB_PACKAGE,
  PRECONFIGURED_AGENT_SPECS,
  agentHubText,
  resetAgentHubLocale,
  setAgentHubLocale,
} from '../plugins/agent-hub/index.mjs'
import {
  AgentHubManager,
  parseClaudeStreamJson,
  parseCodexJsonStream,
  parseFlexibleJsonOrTextStream,
  splitArgsString,
  stripAnsi,
} from '../plugins/agent-hub/manager.mjs'
import {buildAgentHubPluginPackage} from '../plugins/agent-hub/package.mjs'
import {CONVERSATION_PACKAGE} from '../plugins/conversation/contracts.mjs'
import {buildConversationPluginPackage} from '../plugins/conversation/package.mjs'
import {buildEnvGitPluginPackage} from '../plugins/env-git/package.mjs'
import {buildEnvNodePluginPackage} from '../plugins/env-node/package.mjs'
import {buildEnvPythonPluginPackage} from '../plugins/env-python/package.mjs'
import {sha256,verifySignedStatement} from '../plugins/sdk/sign.mjs'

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

test('shiqi.agent-hub enforces 25 Orca+s17 catalog specs, zero cross-plugin imports, zero hardcoded colors, paired :hover, and zero scattered CJK',async()=>{
  assert.equal(PRECONFIGURED_AGENT_SPECS.length,25)
  const keys=PRECONFIGURED_AGENT_SPECS.map(s=>s.key)
  for(const mustHave of [
    's17','claude-code','codex','gemini','qwen-code','deepseek-harness',
    'opencode','pi','kimi','antigravity','cursor-cli','copilot','goose',
    'grok','codebuddy','trae','zcode','qoder','hermes','kilocode','aider','cline','openclaw','iflow','windsurf',
  ]){
    assert.ok(keys.includes(mustHave),`expected preconfigured agent key: ${mustHave}`)
  }

  const cssRaw=await readFile(join(root,'plugins','agent-hub','agent-hub.css'),'utf8')
  const cssClean=cssRaw.replace(/\/\*[\s\S]*?\*\//g,'')
  assert.equal(
    (cssClean.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/g)||[]).length,
    0,
    'plugins/agent-hub/agent-hub.css must contain zero hardcoded color literals',
  )

  const ruleRe=/([^{}]+)\{([^{}]+)\}/g
  for(const m of cssClean.matchAll(ruleRe)){
    const selectors=m[1].split(',').map(s=>s.trim()).filter(Boolean)
    const body=m[2]
    for(const sel of selectors){
      if(!sel.includes(':hover'))continue
      const hasBg=/\bbackground(?:-color)?\s*:/.test(body)
      const hasFg=/(?:^|;|\s)color\s*:/.test(body)
      if(hasBg||hasFg){
        assert.ok(hasBg&&hasFg,`hover selector "${sel}" in agent-hub.css must pair both background and color`)
      }
    }
  }

  for(const file of ['index.mjs','manager.mjs','worker.mjs','runtime-ui.mjs','package.mjs']){
    const src=await readFile(join(root,'plugins','agent-hub',file),'utf8')
    assert.equal(
      /\.\.\/(?:conversation|sessions|context|usage|trace|env-node|env-git|env-python|git|marketplace|resources)\//.test(src),
      false,
      `plugins/agent-hub/${file} must have zero cross-plugin internal imports`,
    )
    const withoutComments=src.replace(/\/\*[\s\S]*?\*\//g,'').split(/\r?\n/).map(l=>l.replace(/\/\/.*$/,'')).join('\n')
    const withoutLocale=withoutComments.replace(/export const [A-Z_]+_LOCALE_ZH_CN=Object\.freeze\(\{[\s\S]*?\r?\n\}\)/,'')
    assert.equal(
      /[\u4e00-\u9fff]/.test(withoutLocale),
      false,
      `plugins/agent-hub/${file} must have zero hardcoded CJK strings outside AGENT_HUB_LOCALE_ZH_CN`,
    )
  }

  try{
    setAgentHubLocale({'ui.title':'Agent Integration Hub'})
    assert.equal(agentHubText('ui.title'),'Agent Integration Hub')
  }finally{
    resetAgentHubLocale()
  }
})

test('stream parsers, Orca permission flag translation, dynamic config model discovery, 1-click isolated install, and native session resume',async()=>{
  // 1. Stream parsers
  assert.equal(stripAnsi('\x1b[32mclaude 1.0.24\x1b[0m'),'claude 1.0.24')
  assert.deepEqual(splitArgsString('--permission-mode "acceptEdits" --verbose'),['--permission-mode','acceptEdits','--verbose'])

  const claudeParsed=parseClaudeStreamJson([
    JSON.stringify({type:'system',session_id:'ses-cc-001'}),
    JSON.stringify({
      type:'assistant',
      message:{
        content:[
          {type:'thinking',thinking:'Inspecting files...'},
          {type:'tool_use',name:'Bash',input:{command:'git status'}},
          {type:'text',text:'Repository is clean.'},
        ],
        usage:{input_tokens:120,output_tokens:45},
      },
    }),
    JSON.stringify({type:'result',session_id:'ses-cc-001',result:'Repository is clean.'}),
  ].join('\n'))
  assert.equal(claudeParsed.nativeSessionId,'ses-cc-001')
  assert.equal(claudeParsed.replyText,'Repository is clean.')
  assert.equal(claudeParsed.processEvents.length,2)
  assert.equal(claudeParsed.processEvents[0].kind,'reasoning')
  assert.equal(claudeParsed.processEvents[1].kind,'tool')
  assert.equal(claudeParsed.inputTokens,120)
  assert.equal(claudeParsed.outputTokens,45)

  const codexParsed=parseCodexJsonStream([
    JSON.stringify({type:'thread.started',thread_id:'thr-cx-99'}),
    JSON.stringify({type:'item.completed',item:{type:'reasoning',text:'Checking build...'}}),
    JSON.stringify({type:'item.completed',item:{type:'command_execution',command:'npm test',aggregated_output:'PASS',exit_code:0}}),
    JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'All tests passed!'}}),
    JSON.stringify({type:'turn.completed',usage:{input_tokens:300,output_tokens:80}}),
  ].join('\n'))
  assert.equal(codexParsed.nativeSessionId,'thr-cx-99')
  assert.equal(codexParsed.replyText,'All tests passed!')
  assert.equal(codexParsed.processEvents.length,2)
  assert.equal(codexParsed.inputTokens,300)

  const geminiParsed=parseFlexibleJsonOrTextStream([
    JSON.stringify({session_id:'gem-77',type:'tool_use',tool_name:'read_file',parameters:{path:'README.md'}}),
    JSON.stringify({type:'message',role:'assistant',content:'Read complete.'}),
    JSON.stringify({stats:{input_tokens:50,output_tokens:12}}),
  ].join('\n'))
  assert.equal(geminiParsed.nativeSessionId,'gem-77')
  assert.equal(geminiParsed.replyText,'Read complete.')
  assert.equal(geminiParsed.processEvents.length,1)

  // 2. AgentHubManager empty-machine safety + 1-click isolated install + Orca permission & resume
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'agent-hub-unit-'))
  try{
    const fakeHome=join(dir,'home')
    const managedPrefix=join(dir,'managed-prefix')
    const managedBin=join(managedPrefix,'bin')
    const sysBin=join(dir,'sys-bin')
    await mkdir(join(fakeHome,'.claude'),{recursive:true})
    await mkdir(join(fakeHome,'.codex'),{recursive:true})
    await mkdir(managedBin,{recursive:true})
    await mkdir(sysBin,{recursive:true})

    await writeFile(
      join(fakeHome,'.claude','settings.json'),
      JSON.stringify({model:'deepseek-reasoner',env:{ANTHROPIC_DEFAULT_SONNET_MODEL:'deepseek-chat'}}),
      'utf8',
    )
    await writeFile(
      join(fakeHome,'.codex','config.toml'),
      'model = "gpt-5.2-codex"\n',
      'utf8',
    )

    const npmCalls=[]
    const spawnRecords=[]

    const fakeEnvBridge={
      async describeNode(){
        return {
          ready:true,
          nodeVersion:'v22.14.0',
          activeSource:'portable',
          nodePath:process.execPath,
          useElectronRunAsNode:true,
          globalPrefixDir:managedPrefix,
          globalBinDir:managedBin,
          shimsDir:managedBin,
          binDir:managedBin,
        }
      },
      async ensureNode(){
        return this.describeNode()
      },
      async describeGit(){
        return {
          ready:true,
          bashReady:true,
          gitVersion:'2.47.1',
          shimsDir:sysBin,
          claudeCodeEnv:{CLAUDE_CODE_GIT_BASH_PATH:'G:\\PortableGit\\bin\\bash.exe'},
        }
      },
      async ensureGit(){
        return this.describeGit()
      },
      async runNpm({args}){
        npmCalls.push(args)
        if(args[0]==='install'&&String(args[2]).startsWith('@anthropic-ai/claude-code')){
          const cliJs=join(managedPrefix,'node_modules','@anthropic-ai','claude-code','cli.js')
          await mkdir(join(managedPrefix,'node_modules','@anthropic-ai','claude-code'),{recursive:true})
          await writeFile(cliJs,'// mock claude cli.js\n','utf8')
          await writeFile(join(managedBin,process.platform==='win32'?'claude.cmd':'claude'),'stub','utf8')
        }
        return {ok:true}
      },
    }

    const mgr=await AgentHubManager.open({
      dataDir:join(dir,'hub-data'),
      platform:'win32',
      arch:'x64',
      env:{
        PATH:sysBin,
        HOME:fakeHome,
        USERPROFILE:fakeHome,
        CLAUDECODE:'1',
        ELECTRON_RUN_AS_NODE:'1',
      },
      envBridge:fakeEnvBridge,
      probeExec:async targetPath=>{
        if(String(targetPath).includes('claude'))return '1.0.30 (Claude Code)'
        if(String(targetPath).includes('s17'))return 's17 0.1.0'
        return '1.0.0'
      },
      spawnFn:(bin,args,opts)=>{
        spawnRecords.push({bin,args,env:opts.env,shell:opts.shell})
        const child=new EventEmitter()
        child.stdout=new PassThrough()
        child.stderr=new PassThrough()
        child.pid=42424
        setImmediate(()=>{
          child.stdout.write(JSON.stringify({type:'system',session_id:'ses-native-777'})+'\n')
          child.stdout.write(JSON.stringify({
            type:'assistant',
            message:{content:[{type:'text',text:'Hello from isolated Claude Code!'}]},
          })+'\n')
          child.stdout.end()
          child.stderr.end()
          child.emit('close',0,null)
        })
        return child
      },
    })

    // Initially 0 agents installed -> describeForConversation returns ready:false & empty agents array
    const emptyConvDesc=await mgr.describeForConversation()
    assert.equal(emptyConvDesc.ready,false)
    assert.equal(emptyConvDesc.agents.length,0)

    // 1-click isolated installation of Claude Code via shiqi.env.node
    const afterInstall=await mgr.installManagedAgent({key:'claude-code'})
    assert.equal(npmCalls.length,1)
    assert.equal(afterInstall.readyCount,1)
    const ccItem=afterInstall.agents.find(a=>a.key==='claude-code')
    assert.equal(ccItem.installed,true)
    assert.equal(ccItem.source,'managed')
    assert.equal(ccItem.models[0],'deepseek-reasoner','local ~/.claude/settings.json model must be prioritized')
    assert.ok(ccItem.models.includes('deepseek-chat'))

    // Also place first-party `s17.exe` in sysBin + add a custom CLI Agent
    await writeFile(join(sysBin,'s17.exe'),'stub','utf8')
    await mgr.addCustomAgent({
      name:'Internal Reviewing Bot',
      command:join(sysBin,'s17.exe'),
      argsTemplate:'review --model {model} {prompt}',
      models:'internal-v2',
    })
    const convDesc=await mgr.describeForConversation()
    assert.equal(convDesc.ready,true)
    assert.equal(convDesc.agents.length,3,'Claude Code + s17 + Custom CLI must all project into conversation')

    // Turn 1 with global policy 'yolo' + explicit model -> bypasses cmd.exe via direct jsEntry + nodePath!
    await mgr.configureGlobal({defaultPermissionPolicy:'yolo'})
    const turn1=await mgr.runTurn({
      taskId:'task-alpha',
      agentId:'agent.claude-code',
      command:{text:'Fix a && b <tag>',model:'deepseek-chat'},
    })
    assert.equal(turn1.state,'succeeded')
    assert.equal(spawnRecords.length,1)
    assert.equal(spawnRecords[0].shell,false,'jsEntry invocation on Windows must bypass cmd.exe shell')
    assert.ok(spawnRecords[0].args[0].endsWith('cli.js'))
    assert.ok(spawnRecords[0].args.includes('--dangerously-skip-permissions'),'yolo policy must inject Claude yolo flag')
    assert.ok(spawnRecords[0].args.includes('deepseek-chat'),'explicit model selection must be passed via --model')
    assert.equal(spawnRecords[0].args.includes('--resume'),false)
    assert.equal(spawnRecords[0].env.CLAUDECODE,undefined,'dirty CLAUDECODE env var must be stripped')
    assert.equal(spawnRecords[0].env.CLAUDE_CODE_GIT_BASH_PATH,'G:\\PortableGit\\bin\\bash.exe')

    // Turn 2 on same taskId + custom extraArgs -> automatically resumes `ses-native-777` AND respects custom extraArgs over global yolo!
    await mgr.configureAgent({
      key:'claude-code',
      patch:{extraArgs:'--custom-flag 1'},
    })
    const turn2=await mgr.runTurn({
      taskId:'task-alpha',
      agentId:'agent.claude-code',
      command:{text:'Continue turn 2',model:'deepseek-chat'},
    })
    assert.equal(turn2.state,'succeeded')
    assert.equal(spawnRecords.length,2)
    assert.ok(spawnRecords[1].args.includes('--resume')&&spawnRecords[1].args.includes('ses-native-777'))
    assert.ok(spawnRecords[1].args.includes('--custom-flag'))
    assert.equal(
      spawnRecords[1].args.includes('--dangerously-skip-permissions'),
      false,
      'custom extraArgs must opt out of automatic global permission flag injection',
    )
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})

test('4-plugin PluginRuntime stdio RPC integration: shiqi.env.node + shiqi.env.git + shiqi.agent-hub + shiqi.conversation@0.1.1',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const suiteDir=await mkdtemp(join(managedTmp,'agent-hub-runtime-e2e-'))
  let runtime=null
  try{
    // Create two real runnable cross-platform mock CLI Agent scripts (`claude` & `s17`)
    const mockAgentsDir=join(suiteDir,'mock-clis')
    await mkdir(mockAgentsDir,{recursive:true})
    const mockClaudeJs=join(mockAgentsDir,'mock-claude.js')
    const mockS17Js=join(mockAgentsDir,'mock-s17.js')

    await writeFile(mockClaudeJs,[
      'const args = process.argv.slice(2);',
      'if (args.includes("--version")) { console.log("1.0.29 (Claude Code)"); process.exit(0); }',
      'const mIdx = args.indexOf("--model");',
      'const model = mIdx >= 0 ? args[mIdx + 1] : "default";',
      'const pIdx = args.indexOf("-p");',
      'const prompt = pIdx >= 0 ? args[pIdx + 1] : "";',
      'console.log(JSON.stringify({ type: "system", session_id: "e2e-cc-ses-1" }));',
      'console.log(JSON.stringify({ type: "assistant", message: { content: [',
      '  { type: "thinking", thinking: "Analyzing in mock Claude..." },',
      '  { type: "text", text: `Claude(${model}) handled: ${prompt}` }',
      '], usage: { input_tokens: 42, output_tokens: 18 } } }));',
    ].join('\n'),'utf8')

    await writeFile(mockS17Js,[
      'const args = process.argv.slice(2);',
      'if (args.includes("--version")) { console.log("s17 0.1.0"); process.exit(0); }',
      'const pIdx = args.indexOf("-p");',
      'const prompt = pIdx >= 0 ? args[pIdx + 1] : args[args.length - 1];',
      'console.log(`17-Agent native reply: ${prompt}`);',
    ].join('\n'),'utf8')

    const isWin=process.platform==='win32'
    const claudeWrap=join(mockAgentsDir,isWin?'claude.cmd':'claude')
    const s17Wrap=join(mockAgentsDir,isWin?'s17.cmd':'s17')
    if(isWin){
      await writeFile(
        claudeWrap,
        `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" "${mockClaudeJs}" %*\r\n`,
        'utf8',
      )
      await writeFile(
        s17Wrap,
        `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" "${mockS17Js}" %*\r\n`,
        'utf8',
      )
    }else{
      await writeFile(claudeWrap,`#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${mockClaudeJs}" "$@"\n`,'utf8')
      await writeFile(s17Wrap,`#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${mockS17Js}" "$@"\n`,'utf8')
      await chmod(claudeWrap,0o755)
      await chmod(s17Wrap,0o755)
    }

    const {privateKeyPem,signingKey}=makeTestKeyPair()
    const pkgOut=join(suiteDir,'packages')
    const [nodePkg,gitEnvPkg,hubPkg,convPkg]=await Promise.all([
      buildEnvNodePluginPackage({outDir:join(pkgOut,'node'),workRoot:suiteDir,privateKeyPem,signingKey,version:'0.1.1'}),
      buildEnvGitPluginPackage({outDir:join(pkgOut,'git'),workRoot:suiteDir,privateKeyPem,signingKey,version:'0.1.1'}),
      buildAgentHubPluginPackage({outDir:join(pkgOut,'hub'),workRoot:suiteDir,privateKeyPem,signingKey,version:'0.1.1'}),
      buildConversationPluginPackage({
        outDir:join(pkgOut,'conv'),
        workRoot:suiteDir,
        privateKeyPem,
        signingKey,
        version:'0.1.1',
        delivery:'author-runtime-v1',
      }),
    ])

    for(const pkg of [nodePkg,gitEnvPkg,hubPkg,convPkg]){
      assert.equal(verifySignedStatement(pkg.signed,signingKey).ok,true)
      const admitted=assertAuthorCompatibility({
        envelope:pkg.envelope,
        packageId:pkg.envelope.manifest.package.packageId,
        requestedPermissions:pkg.envelope.manifest.package.requestedPermissions,
      })
      assert.ok(Array.isArray(admitted)&&admitted.length>=1)
    }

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
    const fixedNow=Date.parse('2026-12-12T00:00:00Z')
    const catalogRows=[]
    const assetsByUrl=new Map()

    for(const pkg of [nodePkg,gitEnvPkg,hubPkg,convPkg]){
      const packageId=pkg.envelope.manifest.package.packageId
      const version=pkg.envelope.manifest.package.version
      const sigBytes=await readFile(pkg.outputs.signature)
      catalogRows.push({
        kind:'author',
        packageId,
        version,
        publisher:catalogPublisher,
        authorPublisher:'shiqi',
        signingKey,
        source:downloadBase,
        archiveBytes:pkg.archiveBytes,
        signatureBytes:sigBytes.length,
        packageSha256:sha256(pkg.envelope.archive),
        signatureSha256:sha256(sigBytes),
      })
      assetsByUrl.set(`${downloadBase}${packageId}-${version}.s17plugin`,pkg.envelope.archive)
      assetsByUrl.set(`${downloadBase}${packageId}-${version}.s17plugin.sig.json`,sigBytes)
    }

    const catalogPayload=Buffer.from(JSON.stringify({
      schema:2,
      sequence:1,
      issuedAt:'2026-12-10T00:00:00Z',
      expiresAt:'2026-12-15T00:00:00Z',
      releases:catalogRows,
    }))
    assetsByUrl.set(catalogUrl,Buffer.from(JSON.stringify({
      schema:2,
      keyId:'root1',
      payload:catalogPayload.toString('base64url'),
      signature:sign(null,catalogPayload,catalogRootKey.privateKey).toString('base64url'),
    })))

    const market=new Marketplace({
      store:new ControlStore(join(suiteDir,'control')),
      source:officialSource,
      archives:new CommunityArchives(join(suiteDir,'archives')),
      now:()=>fixedNow,
      fetcher:async url=>{
        const bytes=assetsByUrl.get(String(url))
        if(!bytes)return new Response(null,{status:404})
        return new Response(bytes,{status:200})
      },
    })
    await market.catalog(()=>true)

    for(const pkg of [nodePkg,gitEnvPkg,hubPkg,convPkg]){
      const spec=`${pkg.envelope.manifest.package.packageId}@${pkg.envelope.manifest.package.version}`
      const plan=await market.prepare('install',spec)
      await market.commit(plan.id,()=>true)
    }

    runtime=new PluginRuntime({
      openMarketplace:async()=>market,
      cacheRoot:join(suiteDir,'cache'),
      dataRoot:join(suiteDir,'plugin-data'),
      loadShellAssets:async()=>({
        guestBytes:Buffer.from('// guest\n'),
        cssBytes:Buffer.from(':root{--paper:#faf9f5;--ink:#1b1a18}\n'),
      }),
    })

    // 1. Open Agent Hub settings view lease & verify linkage with shiqi.env.node + shiqi.env.git
    const hubLease=await runtime.openViewLease(AGENT_HUB_PACKAGE,'agent-hub.settings')
    assert.ok(hubLease)
    const initialHub=await runtime.handleFrameCall(hubLease.token,'callSelf',{method:'hub.describe',params:{}})
    assert.equal(initialHub.envStatus.nodeConnected,true,'shiqi.agent-hub must link with shiqi.env.node over service:runner')
    assert.equal(initialHub.envStatus.gitConnected,true,'shiqi.agent-hub must link with shiqi.env.git over service:runner')

    // Point `claude-code` and `s17` to our mock executables
    await runtime.handleFrameCall(hubLease.token,'callSelf',{
      method:'hub.configureAgent',
      params:{
        key:'claude-code',
        patch:{customCommand:claudeWrap,models:'claude-sonnet-4-5, deepseek-chat',enabledInChat:true},
      },
    })
    const updatedHub=await runtime.handleFrameCall(hubLease.token,'callSelf',{
      method:'hub.configureAgent',
      params:{
        key:'s17',
        patch:{customCommand:s17Wrap,models:'s17-pro',enabledInChat:true},
      },
    })
    assert.ok(updatedHub.readyCount>=2)

    // 2. Open shiqi.conversation@0.1.1 -> `runtime.discoverProviders` MUST discover BOTH ready Agents automatically!
    const convLease=await runtime.openViewLease(CONVERSATION_PACKAGE,'conversation.composer')
    assert.ok(convLease)
    const discovered=await runtime.handleFrameCall(convLease.token,'callSelf',{
      method:'runtime.discoverProviders',
      params:{},
    })
    const discoveredIds=discovered.providers.map(p=>p.agentId)
    assert.ok(discoveredIds.includes('agent.claude-code'),'conversation must auto-discover ready Claude Code from agent-hub')
    assert.ok(discoveredIds.includes('agent.s17'),'conversation must auto-discover ready 17° Agent (s17) from agent-hub')

    // 3. Create a conversation draft & execute a real turn through `shiqi.conversation` -> `shiqi.agent-hub` -> mock Claude CLI!
    const savedDraft=await runtime.handleFrameCall(convLease.token,'callSelf',{
      method:'conversation.rpc',
      params:{
        id:'save-1',
        method:'conversation.importSession',
        params:{
          session:{id:'draft-e2e-1',title:'E2E Multi-Agent Test',agentId:'agent.claude-code',model:'deepseek-chat'},
          events:[],
        },
      },
    })
    assert.equal(savedDraft.ok,true)

    const turnRes=await runtime.handleFrameCall(convLease.token,'callSelf',{
      method:'conversation.rpc',
      params:{
        id:'cmd-1',
        method:'conversation.command',
        params:{
          taskId:'draft-e2e-1',
          action:'send',
          expectedCursor:0,
          text:'Verify Route A bridge',
          agentId:'agent.claude-code',
          model:'deepseek-chat',
        },
      },
    })
    assert.equal(turnRes.ok,true)

    const snapRes=await runtime.handleFrameCall(convLease.token,'callSelf',{
      method:'conversation.rpc',
      params:{id:'snap-1',method:'conversation.snapshot',params:{taskId:'draft-e2e-1'}},
    })
    assert.equal(snapRes.ok,true)
    assert.equal(snapRes.result.state,'succeeded')
    const assistantEntry=snapRes.result.events.find(e=>e.kind==='assistant')
    assert.ok(assistantEntry,'expected assistant reply entry in conversation timeline')
    assert.match(assistantEntry.text,/Claude\(deepseek-chat\) handled: Verify Route A bridge/)
    const reasoningEntry=snapRes.result.events.find(e=>e.kind==='reasoning')
    assert.ok(reasoningEntry,'expected structured thinking event in conversation timeline')
  }finally{
    await runtime?.closeAll?.()
    await rm(suiteDir,{recursive:true,force:true})
  }
})

// Fixtures use temporary CLI files and injected process outcomes. No real Agent account is read.
async function withHubFixture(run){
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'agent-hub-011-'))
  try{
    const bin=join(dir,'bin')
    await mkdir(bin)
    const claude=join(bin,'claude.cmd')
    const codex=join(bin,'codex.exe')
    await writeFile(claude,'fixture')
    await writeFile(codex,'fixture')
    const open=overrides=>AgentHubManager.open({
      dataDir:join(dir,'hub'),platform:'win32',
      env:{PATH:bin,HOME:dir,USERPROFILE:dir},
      probeExec:async()=> '1.2.3',
      ...overrides,
    })
    await run({open,claude,codex,dir})
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
}

test('agent-hub separates found from verified and preserves explicit agent and directory selection',async()=>{
  await withHubFixture(async({open,claude,dir})=>{
    let spawned=0
    const hub=await open({
      probeExec:async path=>{
        if(path===claude)throw Error('failed version probe')
        return 'codex 1.2.3'
      },
      spawnFn:()=>{spawned++;throw Error('unexpected spawn')},
    })
    const state=await hub.detect()
    assert.deepEqual(state.agents.filter(a=>a.installed).map(a=>a.key).sort(),['claude-code','codex'])
    assert.deepEqual((await hub.describeForConversation()).agents.map(a=>a.key),['codex'])
    assert.equal((await hub.runTurn({agentId:'agent.claude-code',command:{text:'test'}})).state,'failed')
    assert.equal((await hub.runTurn({
      agentId:'agent.codex',command:{text:'test',cwd:join(dir,'missing')},
    })).state,'failed')
    assert.equal(spawned,0)
  })
})

test('agent-hub explicit permission beats saved defaults and failure never commits a native session',async()=>{
  await withHubFixture(async({open})=>{
    const spawned=[]
    const hub=await open({
      spawnFn:(bin,args)=>{
        spawned.push({bin,args})
        if(spawned.length===2)throw Error('native spawn failed')
        const child=new EventEmitter()
        child.stdout=new PassThrough()
        child.stderr=new PassThrough()
        setImmediate(()=>{
          child.stdout.write(JSON.stringify({type:'thread.started',thread_id:'discard-this'})+'\n')
          child.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Partial output'}})+'\n')
          child.stderr.write('intentional failure')
          child.emit('close',1,null)
        })
        return child
      },
    })
    await hub.configureGlobal({defaultPermissionPolicy:'yolo'})
    await hub.configureAgent({key:'codex',patch:{extraArgs:'--dangerously-bypass-approvals-and-sandbox'}})
    const input={taskId:'status',agentId:'agent.codex',command:{text:'test'},draft:{viewState:{permissionMode:'supervised'}}}
    assert.equal((await hub.runTurn({...input,draft:{viewState:{permissionMode:'draft-only'}}})).state,'failed')
    assert.equal(spawned.length,0)
    assert.equal((await hub.runTurn(input)).state,'failed')
    assert.equal(spawned[0].args.includes('--dangerously-bypass-approvals-and-sandbox'),false)
    const retry=await hub.runTurn(input)
    assert.equal(retry.state,'failed')
    assert.equal(spawned[1].args.includes('discard-this'),false)
  })
})

test('agent-hub reserves a turn before spawn and reports cancellation across child exit styles',async()=>{
  await withHubFixture(async({open})=>{
    let record
    let spawnCount=0
    let notify
    const spawned=new Promise(resolve=>{notify=resolve})
    const hub=await open({
      platform:'linux',
      env:{PATH:''},
      spawnFn:()=>{
        spawnCount++
        record=new EventEmitter()
        record.stdout=new PassThrough()
        record.stderr=new PassThrough()
        record.kill=()=>{setImmediate(()=>record.emit('close',1,null));return true}
        notify()
        return record
      },
    })
    await hub.addCustomAgent({name:'Fixture CLI',command:process.execPath})
    const id=(await hub.describeForConversation()).agents.find(a=>a.key?.startsWith('fixture-cli-')).agentId
    const input={taskId:'exclusive',agentId:id,command:{text:'test'}}
    const first=hub.runTurn(input)
    await spawned
    try{
      const duplicate=hub.runTurn(input)
      assert.equal(await Promise.race([duplicate.then(r=>r.state),new Promise(resolve=>setTimeout(()=>resolve('pending'),100))]),'failed')
    }finally{
      await hub.cancelTurn({taskId:'exclusive',agentId:id})
      record.emit('close',1,null)
    }
    assert.equal((await first).state,'cancelled')
    assert.equal(spawnCount,1)
  })
})

test('agent-hub terminal login invokes the detected executable and keeps its login subcommand',async()=>{
  await withHubFixture(async({open,codex})=>{
    const calls=[]
    const hub=await open({terminalLauncher:call=>{calls.push(call)}})
    assert.deepEqual(await hub.launchAuthInTerminal({key:'codex'}),{ok:true})
    assert.equal(calls[0].executable,codex)
    assert.deepEqual(calls[0].args,['login'])
  })
})

test('0.1.3 rejects non-version output and selects the next verified CLI without overriding an explicit path',async()=>{
  await withHubFixture(async({open,codex,dir})=>{
    const backup=join(dir,'fallback')
    await mkdir(backup)
    const valid=join(backup,'codex.exe')
    await writeFile(valid,'fixture')
    const probes=[]
    const hub=await open({
      env:{PATH:[join(dir,'bin'),backup].join(delimiter),HOME:dir,USERPROFILE:dir},
      probeExec:async path=>{
        probes.push(path)
        return path===valid?'codex-cli 0.81.0':'Authentication required'
      },
    })
    const detected=await hub.detect()
    assert.equal(detected.agents.find(a=>a.key==='codex').executablePath,valid)
    assert.equal(detected.agents.find(a=>a.key==='claude-code').readyInChat,false)
    probes.length=0
    assert.equal((await hub.verifyAgent({key:'codex'})).version,'0.81.0')
    assert.equal(probes.filter(path=>path===valid).length,1)
    const configured=await hub.configureAgent({key:'codex',patch:{customCommand:codex}})
    const pinned=configured.agents.find(a=>a.key==='codex')
    assert.equal(pinned.executablePath,codex)
    assert.equal(pinned.verified,false)
  })
})

test('0.1.3 verifies managed install and removal even with a different active CLI path',async()=>{
  await withHubFixture(async({open,codex,dir})=>{
    const managed=join(dir,'managed')
    await mkdir(managed)
    const installed=join(managed,'codex.cmd')
    let allowRemoval=false
    const hub=await open({envBridge:{
      describeNode:async()=>({globalBinDir:managed,ready:true}),
      runNpm:async({args})=>{
        if(args[0]==='install')await writeFile(installed,'fixture')
        else if(allowRemoval)await rm(installed)
        return {ok:true}
      },
    }})
    await hub.configureAgent({key:'codex',patch:{customCommand:codex}})
    const after=await hub.installManagedAgent({key:'codex'})
    assert.equal(after.agents.find(a=>a.key==='codex').executablePath,codex)
    await assert.rejects(hub.uninstallManagedAgent({key:'codex'}))
    allowRemoval=true
    assert.equal((await hub.uninstallManagedAgent({key:'codex'})).agents.find(a=>a.key==='codex').executablePath,codex)
  })
})

test('0.1.3 binds native resume to the effective directory and restores parallel task writes',async()=>{
  await withHubFixture(async({open,dir})=>{
    const workA=join(dir,'work-a')
    const workB=join(dir,'work-b')
    await Promise.all([mkdir(workA),mkdir(workB),mkdir(join(dir,'hub'))])
    const legacy=join(dir,'hub','native-sessions-v1.json')
    const legacyBytes=JSON.stringify({'same::codex':'unscoped-old-session'})
    await writeFile(legacy,legacyBytes)
    const commands=[]
    let next=0
    const spawnFn=(_bin,args,options)=>{
      const id='native-'+(++next)
      commands.push({args,dir:options.cwd,id})
      const child=new EventEmitter()
      child.stdout=new PassThrough()
      child.stderr=new PassThrough()
      setImmediate(()=>{
        child.stdout.write(JSON.stringify({type:'thread.started',thread_id:id})+'\n')
        child.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'ok'}})+'\n')
        child.emit('close',0,null)
      })
      return child
    }
    const input=(taskId,cwd)=>({taskId,agentId:'agent.codex',command:{text:'fixture',cwd}})
    const hub=await open({spawnFn})
    assert.equal((await hub.runTurn(input('same',workA))).state,'succeeded')
    assert.equal(commands[0].args.includes('unscoped-old-session'),false)
    assert.equal((await hub.runTurn(input('same',workB))).state,'succeeded')
    assert.equal(commands[1].args.includes('resume'),false)
    assert.equal((await hub.runTurn(input('same',workA))).state,'succeeded')
    assert.ok(commands[2].args.includes(commands[0].id))

    const parallel=await Promise.all([hub.runTurn(input('parallel-a',workA)),hub.runTurn(input('parallel-b',workB))])
    assert.deepEqual(parallel.map(r=>r.state),['succeeded','succeeded'])
    const firstIds=new Map(commands.slice(-2).map(command=>[command.dir,command.id]))
    const reopened=await open({spawnFn})
    for(const [task,cwd] of [['parallel-a',workA],['parallel-b',workB]]){
      assert.equal((await reopened.runTurn(input(task,cwd))).state,'succeeded')
      assert.ok(commands.at(-1).args.includes(firstIds.get(cwd)))
    }
    assert.equal(await readFile(legacy,'utf8'),legacyBytes)
  })
})

test('0.1.4 detects non-system-drive IDEs & ~/.gemini/bin/agy, supports 1-click uv install (Kimi/Aider), and auto-installs missing env plugins via provider:market',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'agent-hub-014-'))
  let runtime=null
  try{
    // 1. IDE companion + ~/.gemini/bin/agy.exe + uv tool (kimi / aider) 1-click install & uninstall
    const fakeHome=join(dir,'home')
    const geminiBin=join(fakeHome,'.gemini','bin')
    const fakeIdes=join(dir,'ides')
    const uvBin=join(dir,'uv-bin')
    await Promise.all([
      mkdir(geminiBin,{recursive:true}),
      mkdir(join(fakeIdes,'Trae','bin'),{recursive:true}),
      mkdir(join(fakeIdes,'ZCode'),{recursive:true}),
      mkdir(join(fakeIdes,'Qoder','bin'),{recursive:true}),
      mkdir(join(fakeIdes,'Cursor','resources','app','bin'),{recursive:true}),
      mkdir(join(fakeIdes,'CodeBuddy','bin'),{recursive:true}),
      mkdir(join(fakeIdes,'Windsurf','bin'),{recursive:true}),
      mkdir(uvBin,{recursive:true}),
    ])
    await Promise.all([
      writeFile(join(geminiBin,'agy.exe'),'agy-stub'),
      writeFile(join(fakeIdes,'Trae','bin','trae.cmd'),'trae-launcher'),
      writeFile(join(fakeIdes,'ZCode','ZCode.exe'),'zcode-exe'),
      writeFile(join(fakeIdes,'Qoder','bin','qoder.cmd'),'qoder-launcher'),
      writeFile(join(fakeIdes,'Cursor','resources','app','bin','cursor.cmd'),'cursor-launcher'),
      writeFile(join(fakeIdes,'CodeBuddy','bin','buddy.cmd'),'buddy-launcher'),
      writeFile(join(fakeIdes,'Windsurf','bin','windsurf.cmd'),'windsurf-launcher'),
    ])

    const uvCalls=[]
    let marketInstalls=[]
    const mgr=await AgentHubManager.open({
      dataDir:join(dir,'hub-data'),
      platform:'win32',
      arch:'x64',
      env:{
        PATH:'',
        HOME:fakeHome,
        USERPROFILE:fakeHome,
        S17_IDE_DISCOVERY_JSON:JSON.stringify({
          installedApps:[
            {name:'Trae',installDir:join(fakeIdes,'Trae'),version:'3.5.91'},
            {name:'ZCode',installDir:join(fakeIdes,'ZCode'),version:'3.19.0'},
            {name:'Qoder',installDir:join(fakeIdes,'Qoder'),version:'1.106.3'},
            {name:'Cursor',installDir:join(fakeIdes,'Cursor'),version:'3.19.7'},
            {name:'CodeBuddy',installDir:join(fakeIdes,'CodeBuddy'),version:'1.106.1'},
            {name:'Windsurf',installDir:join(fakeIdes,'Windsurf'),version:'1.12.2'},
          ],
          extraBinDirs:[],
        }),
      },
      probeExec:async targetPath=>{
        if(String(targetPath).toLowerCase().endsWith('agy.exe'))return '1.5.13'
        if(String(targetPath).toLowerCase().includes('kimi'))return 'kimi 0.68.0'
        if(String(targetPath).toLowerCase().includes('aider'))return 'aider 0.86.1'
        return '1.0.0'
      },
      envBridge:{
        pythonReadyNow:false,
        async ensureEnvPlugin(pkgId){
          marketInstalls.push(pkgId)
          if(pkgId==='shiqi.env.python')this.pythonReadyNow=true
          return {ok:true,packageId:pkgId}
        },
        async describePython(){
          if(!this.pythonReadyNow)return null
          return {
            ready:true,
            pythonVersion:'3.12.9',
            uvVersion:'0.13.15',
            activeSource:'portable',
            toolBinDir:uvBin,
            shimsDir:uvBin,
            binDir:uvBin,
          }
        },
        async runUvTool({action,pkg}){
          uvCalls.push({action,pkg})
          const binName=pkg==='kimi-cli'?'kimi.exe':'aider.exe'
          if(action==='install')await writeFile(join(uvBin,binName),'uv-tool-bin')
          else await rm(join(uvBin,binName),{force:true})
          return {ok:true,toolBinDir:uvBin}
        },
      },
    })

    const snap1=await mgr.detect()
    const agy=snap1.agents.find(a=>a.key==='antigravity')
    assert.equal(agy.installed,true)
    assert.equal(agy.readyInChat,true,'~/.gemini/bin/agy.exe must be detected as a ready chat CLI')
    assert.equal(agy.version,'1.5.13')

    for(const [ideKey,expectedVer] of [
      ['trae','3.5.91'],
      ['zcode','3.19.0'],
      ['qoder','1.106.3'],
      ['cursor-cli','3.19.7'],
      ['codebuddy','1.106.1'],
      ['windsurf','1.12.2'],
    ]){
      const item=snap1.agents.find(a=>a.key===ideKey)
      assert.equal(item.installed,true,`${ideKey} desktop IDE must be detected as installed`)
      assert.equal(item.ideDetected,true,`${ideKey} must mark ideDetected=true`)
      assert.equal(item.source,'ide',`${ideKey} must use source="ide"`)
      assert.equal(item.readyInChat,false,`${ideKey} GUI launcher must not falsely project into headless chat`)
      assert.equal(item.version,expectedVer)
    }

    // Clicking 1-click install on Kimi when shiqi.env.python is missing MUST auto-install shiqi.env.python first!
    assert.equal(snap1.envStatus.pythonConnected,false)
    const afterKimi=await mgr.installManagedAgent({key:'kimi'})
    assert.deepEqual(marketInstalls,['shiqi.env.python'],'must auto-install shiqi.env.python from market before uv tool install')
    assert.equal(uvCalls.length,1)
    assert.deepEqual(uvCalls[0],{action:'install',pkg:'kimi-cli'})
    const kimiItem=afterKimi.agents.find(a=>a.key==='kimi')
    assert.equal(kimiItem.readyInChat,true)
    assert.equal(kimiItem.source,'managed')

    const afterKimiUninstall=await mgr.uninstallManagedAgent({key:'kimi'})
    assert.equal(afterKimiUninstall.agents.find(a=>a.key==='kimi').installed,false)

    // 2. Full PluginRuntime + hostSystemProviders (`provider:market`) auto-installs missing env plugin over live stdio RPC
    const {privateKeyPem,signingKey}=makeTestKeyPair()
    const pkgOut=join(dir,'pkgs')
    const [pyPkg,hubPkg]=await Promise.all([
      buildEnvPythonPluginPackage({outDir:join(pkgOut,'py'),workRoot:dir,privateKeyPem,signingKey,version:'0.1.0'}),
      buildAgentHubPluginPackage({outDir:join(pkgOut,'hub'),workRoot:dir,privateKeyPem,signingKey,version:'0.1.4'}),
    ])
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
    const catalogRows=[]
    const assetsByUrl=new Map()
    for(const pkg of [pyPkg,hubPkg]){
      const packageId=pkg.envelope.manifest.package.packageId
      const version=pkg.envelope.manifest.package.version
      const sigBytes=await readFile(pkg.outputs.signature)
      catalogRows.push({
        kind:'author',
        packageId,
        version,
        publisher:catalogPublisher,
        authorPublisher:'shiqi',
        signingKey,
        source:downloadBase,
        archiveBytes:pkg.archiveBytes,
        signatureBytes:sigBytes.length,
        packageSha256:sha256(pkg.envelope.archive),
        signatureSha256:sha256(sigBytes),
      })
      assetsByUrl.set(`${downloadBase}${packageId}-${version}.s17plugin`,pkg.envelope.archive)
      assetsByUrl.set(`${downloadBase}${packageId}-${version}.s17plugin.sig.json`,sigBytes)
    }
    const catalogPayload=Buffer.from(JSON.stringify({
      schema:2,
      sequence:1,
      issuedAt:'2026-12-10T00:00:00Z',
      expiresAt:'2026-12-15T00:00:00Z',
      releases:catalogRows,
    }))
    assetsByUrl.set(catalogUrl,Buffer.from(JSON.stringify({
      schema:2,
      keyId:'root1',
      payload:catalogPayload.toString('base64url'),
      signature:sign(null,catalogPayload,catalogRootKey.privateKey).toString('base64url'),
    })))
    const market=new Marketplace({
      store:new ControlStore(join(dir,'control')),
      source:officialSource,
      archives:new CommunityArchives(join(dir,'archives')),
      now:()=>Date.parse('2026-12-12T00:00:00Z'),
      fetcher:async url=>{
        const bytes=assetsByUrl.get(String(url))
        return bytes?new Response(bytes,{status:200}):new Response(null,{status:404})
      },
    })
    await market.catalog(()=>true)

    // Install ONLY shiqi.agent-hub@0.1.4 initially (shiqi.env.python is NOT installed yet!)
    const hubPlan=await market.prepare('install','shiqi.agent-hub@0.1.4')
    await market.commit(hubPlan.id,()=>true)

    runtime=new PluginRuntime({
      openMarketplace:async()=>market,
      cacheRoot:join(dir,'cache'),
      dataRoot:join(dir,'plugin-data'),
      loadShellAssets:async()=>({
        guestBytes:Buffer.from('// guest\n'),
        cssBytes:Buffer.from(':root{--paper:#faf9f5;--ink:#1b1a18}\n'),
      }),
      systemProviders:{
        handles(pkgId,cap){
          return cap==='provider:market'&&pkgId==='shiqi.marketplace'
        },
        async list(capability){
          if(capability==='provider:market'){
            return [{
              packageId:'shiqi.marketplace',
              contributionId:'marketplace.bus',
              capability:'provider:market',
              version:'0.2.5',
              methods:['market.install','market.status','market.catalog'],
            }]
          }
          return []
        },
        async call({capability,packageId,method,params}){
          assert.equal(capability,'provider:market')
          assert.equal(packageId,'shiqi.marketplace')
          assert.equal(method,'market.install')
          const cat=await market.catalog(()=>true)
          const best=cat.pluginReleases.find(r=>r.packageId===params.packageId)
          const plan=await market.prepare('install',best.id)
          await market.commit(plan.id,()=>true)
          await runtime.syncWithMarketplace()
          return {ok:true,packageId:params.packageId,version:best.version}
        },
      },
    })

    const lease=await runtime.openViewLease(AGENT_HUB_PACKAGE,'agent-hub.settings')
    const beforeEnsure=await runtime.handleFrameCall(lease.token,'callSelf',{method:'hub.describe',params:{}})
    assert.equal(beforeEnsure.envStatus.pythonConnected,false)

    const afterEnsure=await runtime.handleFrameCall(lease.token,'callSelf',{
      method:'hub.ensureEnvPlugin',
      params:{packageId:'shiqi.env.python'},
    })
    assert.equal(afterEnsure.envStatus.pythonConnected,true,'shiqi.agent-hub worker must auto-install and hot-connect shiqi.env.python via provider:market')
  }finally{
    await runtime?.closeAll?.()
    await rm(dir,{recursive:true,force:true})
  }
})
