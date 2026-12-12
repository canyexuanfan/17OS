import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {CommunityArchives} from '../host/community-archives.mjs'
import {ControlStore} from '../host/control-store.mjs'
import {Marketplace} from '../host/marketplace.mjs'
import {assertAuthorCompatibility} from '../host/plugin-interface.mjs'
import {PluginRuntime} from '../host/plugin-runtime.mjs'
import {
  LOCKED_BUILTIN_NPM_SPEC,
  LOCKED_PORTABLE_NODE_SHA256,
  ENV_NODE_PACKAGE,
  envNodeText,
  resetEnvNodeLocale,
  setEnvNodeLocale,
} from '../plugins/env-node/index.mjs'
import { buildEnvNodePluginPackage } from '../plugins/env-node/package.mjs'
import {
  NodeToolchainManager,
  parseShaSums256,
  resolvePortableNodeArchiveSpec,
  sanitizeNodeExecutionEnv,
} from '../plugins/env-node/toolchain.mjs'
import {ENV_GIT_PACKAGE,PORTABLE_GIT_RELEASES,envGitText,resetEnvGitLocale,setEnvGitLocale} from '../plugins/env-git/index.mjs'
import {buildEnvGitPluginPackage} from '../plugins/env-git/package.mjs'
import {
  ENV_PYTHON_PACKAGE,
  LOCKED_PORTABLE_UV_SHA256,
  envPythonText,
  resetEnvPythonLocale,
  setEnvPythonLocale,
} from '../plugins/env-python/index.mjs'
import {buildEnvPythonPluginPackage} from '../plugins/env-python/package.mjs'
import {
  PythonToolchainManager,
  isStubPythonBinary,
  meetsMinimumPython,
  parsePythonVersion,
  parseUvVersion,
  resolvePortableUvArchiveSpec,
  sanitizePythonExecutionEnv,
} from '../plugins/env-python/toolchain.mjs'
import {summarizeProcessRows} from '../host/platform-info.mjs'
import {
  GitToolchainManager,
  assertSafeGitArgs,
  isDarwinAppleShimGitPath,
  isWslStubBashPath,
  meetsMinimumGitVersion,
  resolveRelocatableGitEnv,
  sanitizeGitExecutionEnv,
} from '../plugins/env-git/toolchain.mjs'
import {GIT_PACKAGE,gitText,resetGitLocale,setGitLocale} from '../plugins/git/index.mjs'
import {
  GitRepositoryService,
  buildSplitDiffRows,
  classifyBranchSwitchFailure,
  computeCommitGraphLayout,
  parseAICommitDraft,
  parsePorcelainStatusZ,
  parseUnifiedDiff,
  synthesizeFallbackCommitDraft,
  validBranchName,
  validRelativeGitPath,
} from '../plugins/git/git-service.mjs'
import {buildGitPluginPackage} from '../plugins/git/package.mjs'
import {sha256,verifySignedStatement} from '../plugins/sdk/sign.mjs'
import {
  RESOURCES_SETTINGS_ID,
  buildRedactedDiagnosticReport,
  classifyProcessRows,
  computeResidentSnapshotSummary,
  sortProcessRows,
} from '../plugins/resources/index.mjs'
import {buildResourcesPluginPackage,RESOURCES_PACKAGE} from '../plugins/resources/package.mjs'
import {TaskSources} from '../plugins/resources/tasks.mjs'
import {setTimeout as pause} from 'node:timers/promises'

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

test('shiqi.env.node, shiqi.env.git, shiqi.env.python, and shiqi.git enforce zero cross-plugin imports, zero hardcoded colors, paired :hover, and zero scattered CJK',async()=>{
  const pluginSpecs=[
    {dir:'env-node',css:'env-node.css',files:['index.mjs','toolchain.mjs','worker.mjs','runtime-ui.mjs','package.mjs']},
    {dir:'env-git',css:'env-git.css',files:['index.mjs','toolchain.mjs','worker.mjs','runtime-ui.mjs','package.mjs']},
    {dir:'env-python',css:'env-python.css',files:['index.mjs','toolchain.mjs','worker.mjs','runtime-ui.mjs','package.mjs']},
    {dir:'git',css:'git.css',files:['index.mjs','git-service.mjs','worker.mjs','runtime-ui.mjs','package.mjs']},
  ]

  for(const spec of pluginSpecs){
    const cssRaw=await readFile(join(root,'plugins',spec.dir,spec.css),'utf8')
    const cssClean=cssRaw.replace(/\/\*[\s\S]*?\*\//g,'')
    assert.equal(
      (cssClean.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/g)||[]).length,
      0,
      `plugins/${spec.dir}/${spec.css} must contain zero hardcoded color literals`,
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
          assert.ok(hasBg&&hasFg,`hover selector "${sel}" in ${spec.css} must pair both background and color`)
        }
      }
    }

    for(const file of spec.files){
      const src=await readFile(join(root,'plugins',spec.dir,file),'utf8')
      assert.equal(
        /\.\.\/(?:conversation|sessions|context|usage|trace|env-node|env-git|env-python|git|marketplace|resources|agent-hub)\//.test(src),
        false,
        `plugins/${spec.dir}/${file} must have zero cross-plugin internal imports`,
      )
      const withoutComments=src.replace(/\/\*[\s\S]*?\*\//g,'').split(/\r?\n/).map(l=>l.replace(/\/\/.*$/,'')).join('\n')
      const withoutLocale=withoutComments.replace(/export const [A-Z_]+_LOCALE_ZH_CN=Object\.freeze\(\{[\s\S]*?\r?\n\}\)/,'')
      assert.equal(
        /[\u4e00-\u9fff]/.test(withoutLocale),
        false,
        `plugins/${spec.dir}/${file} must have zero hardcoded CJK strings outside its locale dictionary`,
      )
    }
  }

  try{
    setEnvNodeLocale({'ui.title':'Node Runtime'})
    setEnvGitLocale({'ui.title':'Git Runtime'})
    setEnvPythonLocale({'ui.title':'Python Runtime'})
    setGitLocale({'pkg.panelTitle':'Git Workbench'})
    assert.equal(envNodeText('ui.title'),'Node Runtime')
    assert.equal(envGitText('ui.title'),'Git Runtime')
    assert.equal(envPythonText('ui.title'),'Python Runtime')
    assert.equal(gitText('pkg.panelTitle'),'Git Workbench')
  }finally{
    resetEnvNodeLocale()
    resetEnvGitLocale()
    resetEnvPythonLocale()
    resetGitLocale()
  }
})

test('NodeToolchainManager & GitToolchainManager detect system toolchains, verify SHASUMS256 fail-closed, and block unsafe git args',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'env-toolchains-test-'))
  try{
    // 1. NodeToolchainManager system detection + portable SHASUMS256 verification & tamper rejection
    const nodeDir=join(dir,'node-data')
    const spec=resolvePortableNodeArchiveSpec({version:'v22.24.0',platform:'win32',arch:'x64'})
    assert.equal(spec.fileName,'node-v22.24.0-win-x64.zip')

    const fakeZipBytes=Buffer.from('MOCK_PORTABLE_NODE_ZIP_PAYLOAD','utf8')
    const validSha=createHash('sha256').update(fakeZipBytes).digest('hex')
    const shasumsText=`${validSha}  ${spec.fileName}\n`
    assert.equal(parseShaSums256(shasumsText,spec.fileName),validSha)

    const nodeMgr=await NodeToolchainManager.open({
      portableDigests:{[spec.fileName]:validSha},
      dataDir:nodeDir,
      platform:'win32',
      arch:'x64',
      probeExec:async(binPath,args)=>{
        if(args[0]==='--version')return 'v22.24.0'
        return '10.9.2'
      },
      fetcher:async url=>{
        if(String(url).endsWith('SHASUMS256.txt')){
          return {ok:true,status:200,text:async()=>shasumsText}
        }
        return {ok:true,status:200,arrayBuffer:async()=>Buffer.from('TAMPERED_BYTES','utf8')}
      },
    })

    const initialNode=await nodeMgr.describe()
    assert.equal(initialNode.registryUrl,'https://registry.npmmirror.com')

    await assert.rejects(
      ()=>nodeMgr.installPortable(),
      err=>err.code==='sha256_mismatch',
    )

    // Now test valid SHA-256 portable deployment & switching
    const nodeMgrValid=await NodeToolchainManager.open({
      portableDigests:{[spec.fileName]:validSha},
      dataDir:nodeDir,
      platform:'win32',
      arch:'x64',
      probeExec:async(_bin,args)=>args[0]==='--version'?'v22.24.0':'10.9.2',
      fetcher:async url=>{
        if(String(url).endsWith('SHASUMS256.txt')){
          return {ok:true,status:200,text:async()=>shasumsText}
        }
        return {ok:true,status:200,arrayBuffer:async()=>fakeZipBytes}
      },
      extractor:async({stageDir,spec:s})=>{
        const inner=join(stageDir,s.folder)
        await mkdir(join(inner,'node_modules','npm','bin'),{recursive:true})
        await writeFile(join(inner,'node.exe'),'stub')
        await writeFile(join(inner,'npm.cmd'),'stub')
        await writeFile(join(inner,'node_modules','npm','bin','npm-cli.js'),'stub')
        await writeFile(join(inner,'node_modules','npm','bin','npx-cli.js'),'stub')
      },
    })
    const installedSnap=await nodeMgrValid.installPortable()
    assert.equal(installedSnap.portable.installed,true)
    assert.equal(installedSnap.portable.version,'v22.24.0')
    const switchedPortable=await nodeMgrValid.configure({preferredSource:'portable',registryPreset:'tencent'})
    assert.equal(switchedPortable.activeSource,'portable')
    assert.equal(switchedPortable.registryUrl,'https://mirrors.cloud.tencent.com/npm/')

    // 2. GitToolchainManager detection, WSL stub rejection & unsafe git argument guard
    assert.equal(isWslStubBashPath('C:\\Windows\\System32\\bash.exe'),true)
    assert.equal(isWslStubBashPath('C:\\Program Files\\Git\\bin\\bash.exe'),false)
    assert.throws(()=>assertSafeGitArgs(['fetch','--upload-pack=evil']),err=>err.code==='unsafe_git_arg')
    assert.throws(()=>assertSafeGitArgs(['-c','core.sshCommand=calc.exe','status']),err=>err.code==='unsafe_git_arg')
    assert.throws(()=>assertSafeGitArgs(['clone','ext::sh -c evil']),err=>err.code==='unsafe_git_arg')

    const gitDataDir=join(dir,'git-data')
    const gitMgr=await GitToolchainManager.open({dataDir:gitDataDir})
    const gitSnap=await gitMgr.describe()
    assert.equal(gitSnap.ready,true,'host machine git should be detected')
    if(process.platform==='win32'&&gitSnap.bashReady){
      assert.ok(gitSnap.claudeCodeEnv.CLAUDE_CODE_GIT_BASH_PATH.toLowerCase().endsWith('bash.exe'))
    }
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})

test('GitRepositoryService parses porcelain -z dual scopes, computes DAG commit graph lanes, and executes full Git workflow on real repo',async()=>{
  // 1. Unit tests for reused parsers & DAG lane layout
  assert.equal(validRelativeGitPath('src/app.mjs'),true)
  assert.equal(validRelativeGitPath('../outside.mjs'),false)
  assert.equal(validRelativeGitPath('-option-inject'),false)
  assert.equal(validBranchName('feat/agent-hub'),true)
  assert.equal(validBranchName('bad..branch'),false)

  const parsedStatus=parsePorcelainStatusZ(
    'MM src/both.mjs\0R  src/new-name.mjs\0src/old-name.mjs\0?? notes/todo.md\0UU conflict.mjs\0',
  )
  assert.equal(parsedStatus.conflicts.length,1)
  assert.equal(parsedStatus.conflicts[0].path,'conflict.mjs')
  assert.equal(parsedStatus.staged.length,2)
  assert.equal(parsedStatus.staged[0].path,'src/both.mjs')
  assert.equal(parsedStatus.staged[1].path,'src/new-name.mjs')
  assert.equal(parsedStatus.staged[1].originalPath,'src/old-name.mjs')
  assert.equal(parsedStatus.worktree.length,2)
  assert.equal(parsedStatus.worktree[0].path,'src/both.mjs')
  assert.equal(parsedStatus.worktree[1].untracked,true)

  const parsedDiff=parseUnifiedDiff([
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1,2 +1,3 @@',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 20;',
    '+const c = 30;',
  ].join('\n'))
  assert.equal(parsedDiff.hunks.length,1)
  assert.deepEqual(parsedDiff.hunks[0].rows.map(r=>r.type),['ctx','del','add','add'])

  const dag=computeCommitGraphLayout([
    {hash:'c4',parents:['c2','c3'],subject:'Merge feature'},
    {hash:'c3',parents:['c1'],subject:'Feature commit'},
    {hash:'c2',parents:['c1'],subject:'Mainline commit'},
    {hash:'c1',parents:[],subject:'Initial commit'},
  ],{mainBranchHead:'c4'})
  assert.equal(dag.laneCount,2)
  assert.equal(dag.nodes[0].isMerge,true)
  assert.equal(dag.nodes[0].lane,0)
  assert.equal(dag.nodes[1].lane,1)
  assert.equal(dag.edges.length,4)

  // 2. Real temporary Git repository workflow
  await mkdir(managedTmp,{recursive:true})
  const repoDir=await mkdtemp(join(managedTmp,'real-git-svc-'))
  try{
    const svc=new GitRepositoryService({ceilingDir:managedTmp})
    const beforeInit=await svc.inspectRepo(repoDir)
    assert.equal(beforeInit.isGitRepo,false)

    const afterInit=await svc.initRepo(repoDir)
    assert.equal(afterInit.isGitRepo,true)

    // Configure local test author inside this isolated temp repo only
    const gitTool=await GitToolchainManager.open({dataDir:join(repoDir,'.git-env-tmp')})
    await gitTool.execGit({cwd:repoDir,args:['config','user.name','17OS Test']})
    await gitTool.execGit({cwd:repoDir,args:['config','user.email','test@17os.local']})
    await rm(join(repoDir,'.git-env-tmp'),{recursive:true,force:true})

    await writeFile(join(repoDir,'hello.txt'),'line 1\n','utf8')
    const dirty1=await svc.inspectRepo(repoDir)
    assert.equal(dirty1.status.worktree.length,1)

    const staged1=await svc.stageFiles(repoDir,['hello.txt'])
    assert.equal(staged1.status.staged.length,1)

    const c1=await svc.commit(repoDir,{message:'Initial commit'})
    assert.equal(c1.repo.status.isClean,true)

    // Create feature branch & commit, then merge back to generate a real 2-parent merge DAG
    const mainBr=c1.repo.currentBranch
    await svc.checkoutBranch(repoDir,{name:'feat/branch-test',create:true})
    await writeFile(join(repoDir,'feature.txt'),'feature work\n','utf8')
    await svc.stageAll(repoDir)
    await svc.commit(repoDir,{message:'Add feature file'})

    await svc.checkoutBranch(repoDir,{name:mainBr,create:false})
    await writeFile(join(repoDir,'hello.txt'),'line 1\nline 2 on main\n','utf8')
    const diffCheck=await svc.getFileDiff(repoDir,{path:'hello.txt',scope:'worktree'})
    assert.equal(diffCheck.hunks[0].rows.some(r=>r.type==='add'&&r.text.includes('line 2 on main')),true)

    // Stash push & pop verification
    await svc.pushStash(repoDir,{message:'wip main line'})
    assert.equal((await svc.inspectRepo(repoDir)).status.isClean,true)
    const brInfo=await svc.listBranchesAndWorktrees(repoDir)
    assert.equal(brInfo.stashes.length,1)
    await svc.popStash(repoDir,{ref:brInfo.stashes[0].ref})
    await svc.stageAll(repoDir)
    await svc.commit(repoDir,{message:'Mainline second commit'})

    const graph=await svc.getCommitGraph(repoDir,{limit:20})
    assert.equal(graph.commits.length,3)
    assert.equal(graph.layout.laneCount>=2,true)
    const detail=await svc.getCommitDetail(repoDir,{hash:graph.commits[0].hash})
    assert.equal(detail.stats.files,1)
  }finally{
    await rm(repoDir,{recursive:true,force:true})
  }
})

test('author-runtime-v1 packages build cleanly and shiqi.git collaborates with shiqi.env.git over stdio RPC with hot-unplug fallback',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const suiteDir=await mkdtemp(join(managedTmp,'env-git-runtime-e2e-'))
  let runtime=null
  try{
    const {privateKeyPem,signingKey}=makeTestKeyPair()
    const pkgOut=join(suiteDir,'packages')
    const [nodePkg,envGitPkg,gitPkg]=await Promise.all([
      buildEnvNodePluginPackage({outDir:join(pkgOut,'node'),workRoot:suiteDir,privateKeyPem,signingKey}),
      buildEnvGitPluginPackage({outDir:join(pkgOut,'env-git'),workRoot:suiteDir,privateKeyPem,signingKey}),
      buildGitPluginPackage({outDir:join(pkgOut,'git'),workRoot:suiteDir,privateKeyPem,signingKey}),
    ])

    const packages=[nodePkg,envGitPkg,gitPkg]
    if(process.platform==='win32'&&process.arch==='x64'){
      packages.push(await buildResourcesPluginPackage({outDir:join(pkgOut,'resources'),workRoot:suiteDir,privateKeyPem,signingKey}))
    }
    for(const pkg of packages){
      assert.equal(verifySignedStatement(pkg.signed,signingKey).ok,true)
      const admitted=assertAuthorCompatibility({
        envelope:pkg.envelope,
        packageId:pkg.envelope.manifest.package.packageId,
        requestedPermissions:pkg.envelope.manifest.package.requestedPermissions,
      })
      assert.ok(Array.isArray(admitted)&&admitted.length>=1)
      if(pkg.envelope.manifest.package.packageId===RESOURCES_PACKAGE){
        const settingsProj=admitted.find(item=>item.contributionId===RESOURCES_SETTINGS_ID)
        assert.ok(settingsProj,'shiqi.resources must project view:settings contribution')
        assert.equal(settingsProj.settingsTarget,'diagnostics','shiqi.resources settings view must mount in diagnostics tab')
      }
    }

    // Install all 3 signed packages into an isolated 0.1.25 Marketplace + PluginRuntime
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

    for(const pkg of packages){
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

    for(const pkg of packages){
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

    if(packages.length===4){
      assert.equal(runtime.activeWorkerPid(RESOURCES_PACKAGE),null)
      const resLease=await runtime.openViewLease(RESOURCES_PACKAGE,RESOURCES_SETTINGS_ID)
      assert.ok(resLease,'expected openViewLease for resources.settings')
      const desc=await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.describe',params:null})
      assert.equal(desc.schema,'s17.resources.backend/1')
      assert.equal(desc.supportsProcessSampling,true)
      const sources=await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.taskSources',params:null})
      assert.deepEqual(sources.unavailable,[])
      assert.deepEqual(sources.sources.map(item=>item.packageId).sort(),[ENV_GIT_PACKAGE,ENV_NODE_PACKAGE])
      assert.equal(runtime.activeWorkerPid(ENV_GIT_PACKAGE),null)
      assert.equal(runtime.activeWorkerPid(ENV_NODE_PACKAGE),null)
      const snapshot=await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.snapshot',params:null})
      assert.equal(snapshot.schema,'s17.resources.snapshot/1')
      assert.equal(snapshot.rootPid,process.pid)
      assert.ok(snapshot.totals.workingSetBytes.value>0)
      assert.equal(snapshot.processes.find(item=>item.role==='monitor')?.pid,runtime.activeWorkerPid(RESOURCES_PACKAGE))
      assert.ok(snapshot.processes.some(item=>item.role==='sampler'))
      assert.equal(snapshot.processes.find(item=>item.pid===process.pid).cpuPercentOfCore,null)
      await pause(2050)
      const sampled=await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.snapshot',params:null})
      assert.ok(Number.isFinite(sampled.processes.find(item=>item.pid===process.pid).cpuPercentOfCore))
      assert.deepEqual(await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.release',params:null}),{released:true})
      const afterRelease=await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.snapshot',params:null})
      assert.equal(afterRelease.processes.find(item=>item.pid===process.pid).cpuPercentOfCore,null)
      for(const source of sources.sources){
        const page=await runtime.handleFrameCall(resLease.token,'callSelf',{method:'resources.v1.taskList',params:{source}})
        assert.deepEqual(page.items,[])
      }
      assert.equal(runtime.closeViewLease(resLease.token),true)
    }

    // 1. Lease & call shiqi.env.node worker
    const nodeLease=await runtime.openViewLease(ENV_NODE_PACKAGE,'env.node.settings')
    assert.ok(nodeLease)
    const nodeDesc=await runtime.handleFrameCall(nodeLease.token,'callSelf',{method:'node.describe',params:{}})
    assert.equal(nodeDesc.nodeReady,true)
    assert.equal(nodeDesc.ready,nodeDesc.npmReady&&nodeDesc.npxReady)
    assert.ok(nodeDesc.nodeVersion.startsWith('v'))

    // 2. Lease & call shiqi.git worker -> must automatically discover & route git execution through shiqi.env.git!
    const testRepo=join(suiteDir,'demo-repo')
    await mkdir(testRepo,{recursive:true})
    const gitLease=await runtime.openViewLease(GIT_PACKAGE,'git.panel')
    await assert.rejects(runtime.handleFrameCall(gitLease.token,'callProvider',{
      packageId:ENV_NODE_PACKAGE,capability:'service:runner',method:'node.removePortable',params:{},
    }),/provider method not exported/)
    await assert.rejects(runtime.handleFrameCall(gitLease.token,'callProvider',{
      packageId:ENV_GIT_PACKAGE,capability:'service:runner',method:'gitenv.configure',params:{},
    }),/provider method not exported/)
    assert.ok(gitLease)
    const bootInited=await runtime.handleFrameCall(gitLease.token,'callSelf',{
      method:'git.init',
      params:{path:testRepo},
    })
    assert.equal(bootInited.repo.isGitRepo,true)
    assert.equal(bootInited.toolchain.managed,true,'shiqi.git must use shiqi.env.git over service:runner RPC when enabled')
    const envGitPid=runtime.activeWorkerPid(ENV_GIT_PACKAGE)
    assert.ok(Number.isInteger(envGitPid)&&envGitPid>0)

    // 3. Hot-disable `shiqi.env.git` -> worker PID terminates immediately, and `shiqi.git` seamlessly falls back to system git!
    const prepDisable=await market.prepare('disable',ENV_GIT_PACKAGE)
    await market.commit(prepDisable.id,()=>true)
    await runtime.syncWithMarketplace()
    assert.equal(runtime.activeWorkerPid(ENV_GIT_PACKAGE),null)

    const fallbackBoot=await runtime.handleFrameCall(gitLease.token,'callSelf',{
      method:'git.bootstrap',
      params:{path:testRepo},
    })
    assert.equal(fallbackBoot.repo.isGitRepo,true)
    assert.equal(fallbackBoot.toolchain.managed,false,'shiqi.git must fall back cleanly to system git when shiqi.env.git is disabled')
    if(packages.length===4){
      const sources=await runtime.callPackageWorker(RESOURCES_PACKAGE,'resources.v1.taskSources')
      assert.deepEqual(sources.sources.map(item=>item.packageId),[ENV_NODE_PACKAGE])
      const deadline=Date.now()+5500
      while(runtime.activeWorkerPid(RESOURCES_PACKAGE)&&Date.now()<deadline)await pause(100)
      assert.equal(runtime.activeWorkerPid(RESOURCES_PACKAGE),null)
    }
  }finally{
    await runtime?.closeAll?.()
    await rm(suiteDir,{recursive:true,force:true})
  }
})

test('cross-OS (win32 / darwin / linux) adaptation and automatic zero-touch installation when Node.js or Git is missing',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'cross-os-auto-provision-'))
  try{
    // 1. All 6 desktop targets have verified portable archive specs for BOTH Node.js and Git
    for(const [platform,arch] of [
      ['win32','x64'],
      ['win32','arm64'],
      ['darwin','arm64'],
      ['darwin','x64'],
      ['linux','x64'],
      ['linux','arm64'],
    ]){
      const nodeSpec=resolvePortableNodeArchiveSpec({version:'v22.24.0',platform,arch})
      assert.equal(nodeSpec.format,platform==='win32'?'zip':'tar.gz')
      const gitSpec=PORTABLE_GIT_RELEASES[`${platform}-${arch}`]
      assert.ok(gitSpec,`expected portable Git spec for ${platform}-${arch}`)
      assert.match(gitSpec.sha256,/^[0-9a-f]{64}$/)
    }
    assert.equal(isDarwinAppleShimGitPath('/usr/bin/git'),true)
    assert.equal(isDarwinAppleShimGitPath('/opt/homebrew/bin/git'),false)

    // 2. macOS GUI without login PATH discovers `~/.nvm/versions/node/v22.24.0/bin/node` automatically
    const fakeMacHome=join(dir,'mac-home')
    const nvmBin=join(fakeMacHome,'.nvm','versions','node','v22.24.0','bin')
    await mkdir(nvmBin,{recursive:true})
    await writeFile(join(nvmBin,'node'),'stub')
    await writeFile(join(nvmBin,'npm'),'stub')
    await writeFile(join(nvmBin,'npx'),'stub')
    const macNvmMgr=await NodeToolchainManager.open({
      dataDir:join(dir,'mac-nvm-data'),
      platform:'darwin',
      arch:'arm64',
      env:{PATH:'',HOME:fakeMacHome},
      probeExec:async(binPath,args)=>{
        if(binPath===join(nvmBin,'node')&&args[0]==='--version')return 'v22.24.0'
        if(['npm','npx'].some(tool=>binPath===join(nvmBin,tool))&&args[0]==='--version')return '10.9.2'
        throw Error('missing')
      },
    })
    const macNvmSnap=await macNvmMgr.describe()
    assert.equal(macNvmSnap.ready,true)
    assert.equal(macNvmSnap.activeSource,'system')
    assert.equal(macNvmSnap.nodePath,join(nvmBin,'node'))

    // 3. Bare machine with NO Node.js: `autoProvisionOnDetect: true` + `ensureReady()` auto-installs portable Node once (single-flight!)
    const emptyHome=join(dir,'empty-home')
    await mkdir(emptyHome,{recursive:true})
    const linuxSpec=resolvePortableNodeArchiveSpec({version:'v22.24.0',platform:'linux',arch:'x64'})
    const fakeNodeTar=Buffer.from('LINUX_PORTABLE_NODE_TAR_GZ','utf8')
    const fakeNodeSha=createHash('sha256').update(fakeNodeTar).digest('hex')
    let nodeDownloads=0

    const bareNodeMgr=await NodeToolchainManager.open({
      portableDigests:{[linuxSpec.fileName]:fakeNodeSha},
      dataDir:join(dir,'bare-linux-node'),
      platform:'linux',
      arch:'x64',
      env:{PATH:emptyHome,HOME:emptyHome},
      autoProvisionOnDetect:true,
      probeExec:async(binPath,args)=>{
        if(/np[mx]/.test(String(binPath))&&args.includes('--version'))return '10.9.2'
        if(String(binPath).includes('bare-linux-node')&&args[0]==='--version')return 'v22.24.0'
        throw Error('not installed on bare system')
      },
      fetcher:async url=>{
        if(String(url).endsWith('SHASUMS256.txt')){
          return {ok:true,status:200,text:async()=>`${fakeNodeSha}  ${linuxSpec.fileName}\n`}
        }
        nodeDownloads+=1
        return {ok:true,status:200,arrayBuffer:async()=>fakeNodeTar}
      },
      extractor:async({stageDir,spec})=>{
        const inner=join(stageDir,spec.folder,'bin')
        await mkdir(inner,{recursive:true})
        await writeFile(join(inner,'node'),'stub')
        await writeFile(join(inner,'npm'),'stub')
        await writeFile(join(inner,'npx'),'stub')
      },
    })

    // First describe() detects missing Node & kicks off background auto-install; ensureReady() joins the same single-flight install!
    await bareNodeMgr.describe()
    const ensuredNode=await bareNodeMgr.ensureReady()
    assert.equal(ensuredNode.ready,true,'missing Node.js must be auto-installed automatically')
    assert.equal(ensuredNode.activeSource,'portable')
    assert.equal(ensuredNode.nodeVersion,'v22.24.0')
    assert.equal(nodeDownloads,1,'single-flight mutex must download portable Node archive exactly once')

    // 4. Bare macOS (`darwin-arm64`) without Xcode CLT: skips `/usr/bin/git` popup shim, auto-installs relocatable `dugite-native` Git,
    //    and binds `GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`, and `GIT_SSL_CAINFO`!
    const macGitSpec=PORTABLE_GIT_RELEASES['darwin-arm64']
    const fakeGitTar=Buffer.from('MACOS_ARM64_DUGITE_GIT_TAR_GZ','utf8')
    const fakeGitSha=createHash('sha256').update(fakeGitTar).digest('hex')
    let xcodeSelectChecked=false
    let appleShimExecuted=false
    let gitDownloads=0

    const bareMacGitMgr=await GitToolchainManager.open({
      releases:{'darwin-arm64':{...macGitSpec,sha256:fakeGitSha}},
      dataDir:join(dir,'bare-mac-git'),
      platform:'darwin',
      arch:'arm64',
      env:{PATH:emptyHome,HOME:emptyHome},
      autoProvisionOnDetect:false,
      probeExec:async(binPath,args)=>{
        if(binPath==='/usr/bin/xcode-select'&&args[0]==='-p'){
          xcodeSelectChecked=true
          throw Error('xcode-select: error: unable to get active developer directory')
        }
        if(binPath==='/usr/bin/git'){
          appleShimExecuted=true
          throw Error('must never execute Apple /usr/bin/git shim when CLT is missing')
        }
        if(String(binPath).includes('bare-mac-git')&&args[0]==='--version'){
          return 'git version 2.56.1'
        }
        throw Error('missing')
      },
      fetcher:async url=>{
        assert.ok(String(url).includes(macGitSpec.fileName))
        gitDownloads+=1
        return {ok:true,status:200,arrayBuffer:async()=>fakeGitTar}
      },
      extractor:async({stageDir})=>{
        await mkdir(join(stageDir,'bin'),{recursive:true})
        await mkdir(join(stageDir,'libexec','git-core'),{recursive:true})
        await mkdir(join(stageDir,'share','git-core','templates'),{recursive:true})
        await mkdir(join(stageDir,'ssl'),{recursive:true})
        await writeFile(join(stageDir,'bin','git'),'stub')
        await writeFile(join(stageDir,'ssl','cacert.pem'),'CERT')
      },
    })

    const preGitSnap=await bareMacGitMgr.describe()
    assert.equal(xcodeSelectChecked,true)
    assert.equal(appleShimExecuted,false,'Apple /usr/bin/git shim must never be executed when Xcode CLT is absent')
    assert.equal(preGitSnap.portable.supported,true)

    const installedMacGit=await bareMacGitMgr.installPortable()
    assert.equal(installedMacGit.ready,true)
    assert.equal(installedMacGit.activeSource,'portable')
    assert.equal(installedMacGit.gitVersion,'2.56.1')
    const [gitJob]=bareMacGitMgr.listTasks().items
    assert.equal(gitJob.kind,'toolchain.install')
    assert.equal(gitJob.state,'completed')
    assert.equal(gitJob.actions.cancel,false)
    assert.equal(gitDownloads,1)
    assert.ok(installedMacGit.envPatch.GIT_EXEC_PATH.endsWith(join('libexec','git-core')))
    assert.ok(installedMacGit.envPatch.GIT_TEMPLATE_DIR.endsWith(join('share','git-core','templates')))
    assert.ok(installedMacGit.envPatch.GIT_SSL_CAINFO.endsWith(join('ssl','cacert.pem')))
    assert.deepEqual(Object.keys(resolveRelocatableGitEnv(installedMacGit.rootDir,'system')),[])
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})

test('InkNexus-style built-in runtime hardening: dirty-host sanitizers, strict Bash/npm probes, zero-network offline seeds, and host builtin Node kernel fallback',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'inknexus-builtin-hardening-'))
  try{
    // 1. Dirty-host environment sanitizers & stub filters
    assert.equal(isWslStubBashPath('C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe'),true)
    assert.equal(meetsMinimumGitVersion('1.8.3.1'),false)
    assert.equal(meetsMinimumGitVersion('2.20.0'),true)
    assert.equal(Object.keys(LOCKED_PORTABLE_NODE_SHA256).length,6)

    const cleanGitEnv=sanitizeGitExecutionEnv({
      GIT_DIR:'/polluted/.git',
      GIT_WORK_TREE:'/polluted',
      GIT_PAGER:'less',
      ELECTRON_RUN_AS_NODE:'1',
      HTTP_PROXY:'broken-proxy-without-scheme',
      HTTPS_PROXY:'http://127.0.0.1:7890',
    })
    assert.equal(cleanGitEnv.GIT_DIR,undefined)
    assert.equal(cleanGitEnv.GIT_WORK_TREE,undefined)
    assert.equal(cleanGitEnv.GIT_PAGER,undefined)
    assert.equal(cleanGitEnv.ELECTRON_RUN_AS_NODE,undefined)
    assert.equal(cleanGitEnv.HTTP_PROXY,undefined)
    assert.equal(cleanGitEnv.HTTPS_PROXY,'http://127.0.0.1:7890')
    assert.equal(cleanGitEnv.GIT_TERMINAL_PROMPT,'0')

    const cleanNodeExt=sanitizeNodeExecutionEnv({
      NPM_CONFIG_PREFIX:'C:\\Program Files\\nodejs',
      NPM_CONFIG_USERCONFIG:'C:\\Users\\bad\\.npmrc',
      NODE_OPTIONS:'--require C:\\inject.js --max-old-space-size=4096 --inspect=9229',
      ALL_PROXY:'   ',
      ELECTRON_RUN_AS_NODE:'1',
    },{},{keepElectronRunAsNode:false})
    assert.equal(cleanNodeExt.NPM_CONFIG_PREFIX,undefined)
    assert.equal(cleanNodeExt.NPM_CONFIG_USERCONFIG,undefined)
    assert.equal(cleanNodeExt.NODE_OPTIONS,'--max-old-space-size=4096')
    assert.equal(cleanNodeExt.ALL_PROXY,undefined)
    assert.equal(cleanNodeExt.ELECTRON_RUN_AS_NODE,undefined)

    const cleanNodeBuiltin=sanitizeNodeExecutionEnv({},{},{keepElectronRunAsNode:true})
    assert.equal(cleanNodeBuiltin.ELECTRON_RUN_AS_NODE,'1')

    // 2. Broken Windows system Git (bash.exe exists on disk as a file, but outputs WSL error instead of GNU bash)
    //    + Offline pre-seeded PortableGit archive -> installs into app-internal portable/current with 0 network calls!
    const fakeBrokenSysGit=join(dir,'broken-sys-git')
    await mkdir(join(fakeBrokenSysGit,'cmd'),{recursive:true})
    await mkdir(join(fakeBrokenSysGit,'bin'),{recursive:true})
    await writeFile(join(fakeBrokenSysGit,'cmd','git.exe'),'stub')
    await writeFile(join(fakeBrokenSysGit,'bin','bash.exe'),'broken-bash-stub')

    const gitDataDir=join(dir,'seeded-win-git')
    const gitSeedDir=join(gitDataDir,'seed')
    await mkdir(gitSeedDir,{recursive:true})
    const winGitSpec=PORTABLE_GIT_RELEASES['win32-x64']
    const fakeSeedGitBytes=Buffer.from('OFFLINE_SEED_PORTABLE_GIT_7Z_SFX','utf8')
    const fakeSeedGitSha=createHash('sha256').update(fakeSeedGitBytes).digest('hex')
    await writeFile(join(gitSeedDir,winGitSpec.fileName),fakeSeedGitBytes)

    let gitNetworkCalls=0
    const seededGitMgr=await GitToolchainManager.open({
      releases:{'win32-x64':{...PORTABLE_GIT_RELEASES['win32-x64'],sha256:fakeSeedGitSha}},
      dataDir:gitDataDir,
      platform:'win32',
      arch:'x64',
      env:{PATH:join(fakeBrokenSysGit,'cmd'),ProgramFiles:dir},
      probeExec:async(binPath,args)=>{
        if(binPath===join(fakeBrokenSysGit,'cmd','git.exe')&&args[0]==='--version'){
          return 'git version 2.45.0.windows.1'
        }
        if(binPath===join(fakeBrokenSysGit,'bin','bash.exe')&&args[0]==='--version'){
          return 'Windows Subsystem for Linux has no installed distributions.'
        }
        if(String(binPath).includes('seeded-win-git')&&String(binPath).endsWith('git.exe')&&args[0]==='--version'){
          return 'git version 2.56.1.windows.2'
        }
        if(String(binPath).includes('seeded-win-git')&&String(binPath).endsWith('bash.exe')&&args[0]==='--version'){
          return 'GNU bash, version 5.2.37(1)-release (x86_64-pc-msys)'
        }
        throw Error('not found')
      },
      fetcher:async()=>{
        gitNetworkCalls+=1
        throw Error('network must not be touched when valid offline seed exists')
      },
      extractor:async({stageDir})=>{
        await mkdir(join(stageDir,'cmd'),{recursive:true})
        await mkdir(join(stageDir,'bin'),{recursive:true})
        await writeFile(join(stageDir,'cmd','git.exe'),'portable-git')
        await writeFile(join(stageDir,'bin','bash.exe'),'portable-bash')
      },
    })

    const preSeedGit=await seededGitMgr.describe()
    assert.equal(preSeedGit.bashReady,false,'broken bash.exe stub must not pass real GNU Bash execution probe')
    const afterSeedGit=await seededGitMgr.installPortable()
    assert.equal(gitNetworkCalls,0,'offline seed installation must perform 0 HTTP requests')
    assert.equal(afterSeedGit.activeSource,'portable')
    assert.equal(afterSeedGit.bashReady,true)
    assert.ok(afterSeedGit.envPatch.PATH_PREPEND.startsWith(afterSeedGit.shimsDir))

    // 3. Bare machine with NO system Node & ALL 5 binary dist mirrors blocked ->
    //    automatically falls back to Host Electron Built-in Node Kernel (`ELECTRON_RUN_AS_NODE=1`) + verified pure-JS npm!
    const fakeHostExe=join(dir,'17OSRuntime.exe')
    await writeFile(fakeHostExe,'electron-host-stub')
    const fakeBuiltinNpmTgz=Buffer.from('PURE_JS_NPM_TARBALL_BYTES','utf8')
    const fakeBuiltinNpmSha512=createHash('sha512').update(fakeBuiltinNpmTgz).digest('base64')
    const nodeBuiltinData=join(dir,'builtin-fallback-node')

    const builtinNodeMgr=await NodeToolchainManager.open({
      builtinNpmSpec:{...LOCKED_BUILTIN_NPM_SPEC,sha512Base64:fakeBuiltinNpmSha512},
      dataDir:nodeBuiltinData,
      platform:'win32',
      arch:'x64',
      env:{PATH:join(dir,'empty-path')},
      hostExecPath:fakeHostExe,
      hostNodeVersion:'v22.24.0',
      probeExec:async(binPath,args)=>{
        if(binPath===fakeHostExe&&args[0]==='--version')return 'v22.24.0'
        if(binPath===fakeHostExe&&/np[mx]-cli[.]js$/.test(String(args[0]))&&args[1]==='--version')return LOCKED_BUILTIN_NPM_SPEC.version
        throw Error('no external system node')
      },
      fetcher:async url=>{
        if(String(url).includes(LOCKED_BUILTIN_NPM_SPEC.fileName)){
          return {ok:true,status:200,arrayBuffer:async()=>fakeBuiltinNpmTgz}
        }
        throw Error('simulated corporate firewall blocking binary dist zip mirrors')
      },
      extractor:async({stageDir,spec})=>{
        assert.equal(spec.fileName,LOCKED_BUILTIN_NPM_SPEC.fileName)
        await mkdir(join(stageDir,'package','bin'),{recursive:true})
        await writeFile(join(stageDir,'package','bin','npm-cli.js'),'// npm-cli')
        await writeFile(join(stageDir,'package','bin','npx-cli.js'),'// npx-cli')
      },
    })

    // Before npm is provisioned, builtin Host Electron Node shim is ALREADY ready at 0 download!
    const instantSnap=await builtinNodeMgr.describe()
    assert.equal(instantSnap.ready,false)
    assert.equal(instantSnap.nodeReady,true)
    assert.equal(instantSnap.activeSource,'builtin')
    assert.equal(instantSnap.npmReady,false)
    assert.equal(instantSnap.useElectronRunAsNode,true)

    // Calling installPortable (with binary mirrors blocked) rescues onto builtin Host kernel + pure-JS npm!
    const rescuedSnap=await builtinNodeMgr.installPortable()
    assert.equal(rescuedSnap.ready,true)
    assert.equal(rescuedSnap.npmReady,true)
    assert.equal(rescuedSnap.activeSource,'builtin')
    assert.equal(rescuedSnap.npmVersion,LOCKED_BUILTIN_NPM_SPEC.version)
    assert.equal(rescuedSnap.envPatch.ELECTRON_RUN_AS_NODE,'1')
    assert.ok(rescuedSnap.envPatch.PATH_PREPEND.startsWith(rescuedSnap.shimsDir))
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})


test('resource task control binds the discovered version, normalizes bilingual titles, redacts diagnostics, and uses zero hardcoded CSS colors',async()=>{
  const row={packageId:'test.runner',contributionId:'test.runner.jobs',scope:'user',version:'0.1.0',
    title:{zh:'自定义受管任务源',en:'Custom Runner'},
    methods:['tasks.v1.cancel','tasks.v1.list']}
  const calls=[]
  const tasks=new TaskSources(async(action,params)=>{
    if(action==='listProviders')return params.capability==='service:runner'?[row]:[]
    calls.push(params)
    return {id:'job-1',revision:2,state:'canceling',token:'must-not-be-exposed'}
  })
  const [source]=(await tasks.discover()).sources
  assert.equal(source.title,'自定义受管任务源')
  const input={source,id:'job-1',revision:1,token:'owner-issued-token'}
  await assert.rejects(tasks.act('cancel',{...input,token:undefined}),{code:'invalid_task_action'})
  await assert.rejects(tasks.act('cancel',{...input,source:{...source,version:'0.0.1'}}),{code:'task_source_changed'})
  await assert.rejects(tasks.act('cancel',{...input,scopeId:'other-workspace'}),{code:'invalid_task_scope'})
  await assert.rejects(tasks.act('retry',input),{code:'task_action_unavailable'})
  assert.deepEqual(calls,[])
  assert.deepEqual(await tasks.act('cancel',input),{id:'job-1',revision:2,state:'canceling'})
  assert.deepEqual(calls,[{capability:'service:runner',packageId:row.packageId,method:'tasks.v1.cancel',
    params:{id:'job-1',revision:1,token:'owner-issued-token'}}])

  // Process tree grouping, sorting & strict privacy redaction
  const mockSnap={
    status:'ok',
    capturedAt:1797000000000,
    platform:'win32',
    arch:'x64',
    rootPid:100,
    observedProcessCount:4,
    packageAttribution:'monitor-only',
    totals:{privateWorkingSetBytes:{value:90_000_000,measured:4}},
    processes:[
      {pid:100,ppid:0,role:'host',name:'electron.exe',processKind:'host-main',processInstance:'100:1',privateWorkingSetBytes:50_000_000,workingSetBytes:80_000_000,privateCommitBytes:60_000_000,cpuPercentOfCore:0.4},
      {pid:120,ppid:100,role:'descendant',name:'electron.exe',processKind:'chromium-gpu',processInstance:'120:2',privateWorkingSetBytes:25_000_000,workingSetBytes:40_000_000,privateCommitBytes:30_000_000,cpuPercentOfCore:1.2},
      {pid:150,ppid:120,role:'descendant',name:'secret-private-cli.exe',processKind:'tool-external',processInstance:'150:3',privateWorkingSetBytes:10_000_000,workingSetBytes:12_000_000,privateCommitBytes:11_000_000,cpuPercentOfCore:3.5},
      {pid:180,ppid:100,role:'monitor',name:'electron.exe',processKind:'self-worker',processInstance:'180:4',privateWorkingSetBytes:5_000_000,workingSetBytes:8_000_000,privateCommitBytes:6_000_000,cpuPercentOfCore:0.1},
    ],
  }
  const classified=classifyProcessRows(mockSnap)
  assert.deepEqual(classified.map(r=>r.groupKey),['host','shell','tools','self'])
  assert.deepEqual(classified.map(r=>r.depth),[0,1,2,1])
  assert.equal(classified[0].displayTitle,'十七°OS 主控与窗口内核')
  assert.equal(classified[1].displayTitle,'图形合成与界面加速进程')
  assert.ok(classified[1].dutyExplain.includes('图形合成')&&classified[1].lifecycleExplain.length>10)
  assert.equal(sortProcessRows(classified,'cpu')[0].pid,150)

  const tasksMap=new Map([['k1',{loaded:true,items:[{id:'secret-task-uuid-999',state:'running'}]}]])
  const reportJson=JSON.stringify(buildRedactedDiagnosticReport({
    describe:{schema:'s17.resources.backend/1',supportsProcessSampling:true},
    snapshot:mockSnap,
    sources:[source],
    tasksBySourceKey:tasksMap,
  }))
  assert.equal(reportJson.includes('secret-private-cli.exe'),false,'redacted diagnostic must omit process names')
  assert.equal(reportJson.includes('chromium-gpu'),false,'redacted diagnostic must omit detailed process kinds')
  assert.equal(reportJson.includes('secret-task-uuid-999'),false,'redacted diagnostic must omit task IDs')
  assert.equal(reportJson.includes('owner-issued-token'),false,'redacted diagnostic must omit tokens')

  const cssText=await readFile(join(root,'plugins','resources','resources.css'),'utf8')
  assert.equal(/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/.test(cssText),false,'resources.css must contain zero hardcoded color literals')
})

test('environment installation cancellation, component health, and stale shim withdrawal',async()=>{
  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'env012-guard-'))
  try{
    const bytes=Buffer.from('portable mock payload')
    const spec=resolvePortableNodeArchiveSpec({platform:'win32',arch:'x64'})
    const digest=createHash('sha256').update(bytes).digest('hex')
    const dataDir=join(dir,'node')
    const runtimeDir=join(dir,'custom')
    const npmBin=join(runtimeDir,'node_modules','npm','bin')
    await mkdir(npmBin,{recursive:true})
    await writeFile(join(runtimeDir,'node.exe'),'fixture')
    await writeFile(join(npmBin,'npm-cli.js'),'fixture')
    let reached
    const started=new Promise(resolve=>{reached=resolve})
    let grabbedSignal
    const node=await NodeToolchainManager.open({platform:'win32',arch:'x64',env:{},dataDir,
      portableDigests:{[spec.fileName]:digest},
      probeExec:async(_path,args)=>args[0]==='--version'?spec.version:'10.9.4',
      async fetcher(_url,{signal}){
        grabbedSignal=signal
        reached()
        return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
      },
      extractor:async()=>assert.fail('canceled download cannot extract'),
    })
    let state=await node.configure({preferredSource:'custom',customNodeDir:runtimeDir,autoInstallMissing:false})
    assert.equal(state.nodeReady,true)
    assert.equal(state.npmReady,true)
    assert.equal(state.ready,false)
    const shim=join(state.shimsDir,'npm.cmd')
    assert.match(await readFile(shim,'utf8'),/NPM_CONFIG_USERCONFIG=/)
    await assert.rejects(node.verifyActive())
    state=await node.configure({customNodeDir:join(dir,'missing')})
    assert.equal(state.envPatch.PATH_PREPEND,'')
    await assert.rejects(readFile(shim),{code:'ENOENT'})
    const install=node.installPortable()
    const refused=assert.rejects(install,{code:'install_canceled'})
    await started
    const [running]=node.listTasks().items
    assert.equal(running.state,'running')
    assert.equal(running.progress.phase,'downloading')
    const peer={kind:'peer',packageId:RESOURCES_PACKAGE,capability:'service:runner'}
    assert.throws(()=>node.cancelTask(running,peer),{code:'task_cancel_not_authorized'})
    const grant=node.authorizeTaskCancel({...running,audience:RESOURCES_PACKAGE})
    assert.throws(()=>node.cancelTask(grant,{...peer,packageId:'someone.else'}),{code:'task_cancel_not_authorized'})
    assert.equal(node.cancelTask(grant,peer).state,'canceling')
    assert.throws(()=>node.cancelTask(grant,peer),{code:'task_changed'})
    const removed=await node.removePortable()
    await refused
    assert.equal(node.listTasks().items[0].state,'canceled')
    assert.equal(node.listTasks().items[0].id,running.id)
    assert.equal(JSON.stringify(node.listTasks()).includes(grant.token),false)
    assert.equal(grabbedSignal.aborted,true)
    assert.equal(removed.portable.installed,false)
    assert.equal(removed.config.autoInstallMissing,false)

    const gitRoot=join(dir,'git-active')
    await mkdir(join(gitRoot,'cmd'),{recursive:true})
    await writeFile(join(gitRoot,'cmd','git.exe'),'fixture')
    const git=await GitToolchainManager.open({platform:'win32',arch:'x64',env:{},dataDir:join(dir,'git'),
      probeExec:async(path,args,env)=>args[0]==='--version'?'git version 2.56.1.windows.2':'',
    })
    const gitStatus=await git.configure({preferredSource:'custom',customGitRoot:gitRoot,autoInstallMissing:false})
    assert.equal(gitStatus.gitReady,true)
    assert.equal(gitStatus.bashReady,false)
    assert.equal(gitStatus.ready,false)
    assert.match(await readFile(join(gitStatus.shimsDir,'git.cmd'),'utf8'),/GIT_CONFIG_GLOBAL=/)
    await assert.rejects(git.verifyActive())
  }finally{await rm(dir,{recursive:true,force:true})}
})

test('shiqi.git v0.2.0 implements ZCode & InkNexus 6 pillars: AI draft, Split diff, branch compare, undo commit, thorough discard, Switch Assist, worktree lock/dirty, commit-file diff, and live fs.watch',async()=>{
  // 1. Pure parsers: AI commit XML tags, fallback synthesizer, Split diff pairing & Switch Assist classifier
  const aiParsed=parseAICommitDraft('<summary>feat(git): 支持双栏对比与切分支协助</summary>\n<body>\n- 新增双栏对比\n- 支持智能切分支\n</body>')
  assert.equal(aiParsed.summary,'feat(git): 支持双栏对比与切分支协助')
  assert.match(aiParsed.description,/新增双栏对比/)

  const fallbackDraft=synthesizeFallbackCommitDraft([
    {path:'plugins/git/git-service.mjs',code:'M',added:42,removed:8},
    {path:'plugins/git/runtime-ui.mjs',code:'A',added:110,removed:0},
  ])
  assert.match(fallbackDraft.summary,/^feat\(git\):/)
  assert.match(fallbackDraft.description,/plugins\/git\/git-service\.mjs/)

  const splitPairs=buildSplitDiffRows([
    {type:'ctx',oldNo:1,newNo:1,text:'const a = 1;'},
    {type:'del',oldNo:2,newNo:null,text:'const b = 2;'},
    {type:'add',oldNo:null,newNo:2,text:'const b = 20;'},
    {type:'add',oldNo:null,newNo:3,text:'const c = 30;'},
  ])
  assert.equal(splitPairs.length,3)
  assert.equal(splitPairs[1].left.type,'del')
  assert.equal(splitPairs[1].right.type,'add')
  assert.equal(splitPairs[2].left.type,'pad')
  assert.equal(splitPairs[2].right.type,'add')

  const classified=classifyBranchSwitchFailure(
    'error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/index.js\nPlease commit your changes or stash them before you switch branches.\nAborting',
    'main',
    'feat/demo',
  )
  assert.equal(classified?.code,'tracked-changes-would-be-overwritten')
  assert.deepEqual(classified?.conflictPaths,['src/index.js'])
  assert.equal(classified?.canStashAndSwitch,true)

  // 2. Real Git repository end-to-end verification across all 6 pillars
  await mkdir(managedTmp,{recursive:true})
  const baseDir=await mkdtemp(join(managedTmp,'git020-pillars-'))
  const repoDir=join(baseDir,'repo')
  let wtPath=''
  try{
    const svc=new GitRepositoryService({ceilingDir:managedTmp})
    await svc.initRepo(repoDir)

    // Identity check & setup
    await svc.setIdentity(repoDir,{name:'17OS Author',email:'author@17os.local'})
    const idSnap=await svc.inspectRepo(repoDir)
    assert.equal(idSnap.identity.configured,true)
    assert.equal(idSnap.identity.name,'17OS Author')

    // Monorepo sub-workspace inspection + includeUnstaged commit with summary & body
    await mkdir(join(repoDir,'packages','app'),{recursive:true})
    await writeFile(join(repoDir,'packages','app','main.js'),'const v = 1;\n','utf8')
    await writeFile(join(repoDir,'README.md'),'# Demo\n','utf8')
    const subSnap=await svc.inspectRepo(join(repoDir,'packages','app'))
    assert.equal(subSnap.workspaceSubpath,'packages/app')
    assert.equal(subSnap.status.worktree.find(e=>e.path==='packages/app/main.js')?.inSubpath,true)
    assert.equal(subSnap.status.worktree.find(e=>e.path==='README.md')?.inSubpath,false)
    assert.ok(subSnap.status.worktree.find(e=>e.path==='README.md')?.added>=1)

    const c1=await svc.commit(repoDir,{
      summary:'feat(init): initial project files',
      description:'- add app entry\n- add readme',
      includeUnstaged:true,
    })
    assert.equal(c1.repo.status.isClean,true)
    assert.equal(c1.repo.canUndoLastCommit,false,'root commit cannot reset HEAD~1')
    const mainBranch=c1.repo.currentBranch

    // Feature branch + Branch Comparison against base + Historical per-file commit diff + Undo Last Commit
    const coFeat=await svc.checkoutBranch(repoDir,{name:'feat/v2',create:true})
    assert.equal(coFeat.ok,true)
    await writeFile(join(repoDir,'packages','app','main.js'),'const v = 2;\nexport default v;\n','utf8')
    const c2=await svc.commit(repoDir,{summary:'feat(app): bump v to 2',includeUnstaged:true})
    assert.equal(c2.repo.canUndoLastCommit,true)

    const brCmp=await svc.getBranchComparison(repoDir,{baseRef:mainBranch,workspaceSubpath:'packages/app'})
    assert.equal(brCmp.baseRef,mainBranch)
    assert.equal(brCmp.entries.length,1)
    assert.equal(brCmp.entries[0].path,'packages/app/main.js')
    assert.equal(brCmp.entries[0].added,2)
    assert.equal(brCmp.entries[0].removed,1)

    const graphPage1=await svc.getCommitGraph(repoDir,{limit:1,skip:0,workspaceSubpath:'packages/app'})
    assert.equal(graphPage1.commits.length,1)
    assert.equal(graphPage1.hasMore,true)
    assert.equal(graphPage1.commits[0].touchesSubpath,true)
    const graphPage2=await svc.getCommitGraph(repoDir,{limit:1,skip:1})
    assert.equal(graphPage2.commits.length,1)
    assert.equal(graphPage2.hasMore,false)

    const commitFileDiff=await svc.getFileDiff(repoDir,{
      path:'packages/app/main.js',
      scope:'commit',
      commitHash:graphPage1.commits[0].hash,
    })
    assert.equal(commitFileDiff.empty,false)
    assert.ok(commitFileDiff.hunks[0].splitRows.length>=2)

    // Undo Last Commit (`reset --soft HEAD~1`) keeps file staged!
    const afterUndo=await svc.undoLastCommit(repoDir)
    assert.equal(afterUndo.status.staged.length,1)
    assert.equal(afterUndo.status.staged[0].path,'packages/app/main.js')
    await svc.commit(repoDir,{summary:'feat(app): recommit v2'})

    // Dirty worktree Switch Assist -> 1-click stashAndCheckout!
    await writeFile(join(repoDir,'packages','app','main.js'),'const v = 999; // dirty conflict\n','utf8')
    const blockedSwitch=await svc.checkoutBranch(repoDir,{name:mainBranch})
    assert.equal(blockedSwitch.ok,false)
    assert.equal(blockedSwitch.switchAssist?.code,'tracked-changes-would-be-overwritten')
    assert.equal(blockedSwitch.switchAssist?.canStashAndSwitch,true)

    const assistedSwitch=await svc.stashAndCheckout(repoDir,{name:mainBranch})
    assert.equal(assistedSwitch.ok,true)
    assert.equal(assistedSwitch.currentBranch,mainBranch)

    // Thorough discard of staged-added (`A`) and renamed (`R`) files
    await writeFile(join(repoDir,'temp-added.txt'),'staged new\n','utf8')
    await svc.stageFiles(repoDir,['temp-added.txt'])
    const withStagedAdd=await svc.inspectRepo(repoDir)
    const addedItem=withStagedAdd.status.staged.find(e=>e.path==='temp-added.txt')
    assert.ok(addedItem)
    const afterDiscardAdd=await svc.discardFiles(repoDir,[addedItem])
    assert.equal(afterDiscardAdd.status.isClean,true)

    // Parallel Worktree dirty indicator & branch occupation lock (`occupiedByWorktree`)
    const wtCreated=await svc.createWorktree(repoDir,{branch:'agent/parallel-wt'})
    wtPath=wtCreated.worktreePath
    await writeFile(join(wtPath,'README.md'),'# Dirty in parallel worktree\n','utf8')
    const brAndWt=await svc.listBranchesAndWorktrees(repoDir)
    const lockedBranch=brAndWt.localBranches.find(b=>b.name==='agent/parallel-wt')
    assert.ok(lockedBranch?.occupiedByWorktree,'branch checked out in linked worktree must report occupiedByWorktree')
    const linkedWt=brAndWt.worktrees.find(w=>w.branch==='agent/parallel-wt')
    assert.equal(linkedWt?.dirty,true)
    assert.ok((linkedWt?.dirtyCount||0)>=1)

    await svc.removeWorktree(repoDir,{worktreePath:wtPath})
    wtPath=''
    await svc.deleteBranch(repoDir,{name:'agent/parallel-wt',force:true})
  }finally{
    if(wtPath)await rm(wtPath,{recursive:true,force:true}).catch(()=>{})
    await rm(baseDir,{recursive:true,force:true}).catch(()=>{})
  }
})

test('shiqi.env.python@0.1.0 filters WindowsApps stub, verifies SHA-256 locked uv + CPython 3.12, runs isolated uv tool install, and aligns diagnostics resident process accounting',async()=>{
  assert.equal(parsePythonVersion('Python 3.12.4'),'3.12.4')
  assert.equal(parseUvVersion('uv 0.13.15 (a1b2c3 2026-11-01)'),'0.13.15')
  assert.equal(meetsMinimumPython('3.12.4'),true)
  assert.equal(meetsMinimumPython('3.10.0'),true)
  assert.equal(meetsMinimumPython('3.9.18'),false)
  assert.equal(
    isStubPythonBinary('C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe','win32'),
    true,
  )
  assert.equal(isStubPythonBinary('E:\\Program\\anaconda3\\python.exe','win32'),false)

  const sanitized=sanitizePythonExecutionEnv({
    PYTHONHOME:'C:\\polluted',
    PYTHONPATH:'C:\\polluted-lib',
    VIRTUAL_ENV:'C:\\venv',
    CONDA_PREFIX:'E:\\conda',
    HTTPS_PROXY:'not-a-valid-url',
    HTTP_PROXY:'http://127.0.0.1:7890',
    ELECTRON_RUN_AS_NODE:'1',
  })
  assert.equal(sanitized.PYTHONHOME,undefined)
  assert.equal(sanitized.PYTHONPATH,undefined)
  assert.equal(sanitized.VIRTUAL_ENV,undefined)
  assert.equal(sanitized.HTTPS_PROXY,undefined)
  assert.equal(sanitized.HTTP_PROXY,'http://127.0.0.1:7890')
  assert.equal(sanitized.PYTHONUTF8,'1')

  // Verify all 6 desktop targets have locked SHA-256 digests
  for(const [plat,arch] of [['win32','x64'],['win32','arm64'],['darwin','arm64'],['darwin','x64'],['linux','x64'],['linux','arm64']]){
    const spec=resolvePortableUvArchiveSpec({platform:plat,arch})
    assert.match(LOCKED_PORTABLE_UV_SHA256[spec.fileName]||'',/^[0-9a-f]{64}$/)
  }

  // Verify unified diagnostics vs shiqi.resources@0.1.2 resident process accounting (excluding one-shot windows-sampler)
  const rawSnap={
    schema:'s17.resources.snapshot/1',
    processes:[
      {pid:100,ppid:1,name:'electron.exe',role:'host',workingSetBytes:120*1024*1024,privateCommitBytes:90*1024*1024,privateWorkingSetBytes:60*1024*1024,cpuPercent:1.2},
      {pid:101,ppid:100,name:'electron.exe',role:'renderer',workingSetBytes:150*1024*1024,privateCommitBytes:110*1024*1024,privateWorkingSetBytes:80*1024*1024,cpuPercent:0.8},
      {pid:102,ppid:100,name:'electron.exe',role:'plugin',pluginId:'shiqi.resources',workingSetBytes:40*1024*1024,privateCommitBytes:30*1024*1024,privateWorkingSetBytes:20*1024*1024,cpuPercent:0.3},
      {pid:103,ppid:102,name:'windows-sampler.exe',role:'sampler',pluginId:'shiqi.resources',workingSetBytes:12*1024*1024,privateCommitBytes:8*1024*1024,privateWorkingSetBytes:5*1024*1024,cpuPercent:null},
    ],
  }
  const residentSummary=computeResidentSnapshotSummary(rawSnap)
  const hostDiagSummary=summarizeProcessRows(rawSnap.processes)
  const uiClassified=classifyProcessRows(rawSnap,{excludeTransientSampler:true})
  const rawClassified=classifyProcessRows(rawSnap)
  assert.equal(rawClassified.length,4,'raw s17.resources.snapshot/1 classification keeps all 4 rows for schema compatibility')
  assert.equal(uiClassified.length,3,'transient windows-sampler helper excluded from displayed resident list')
  assert.equal(residentSummary.totalCount,3)
  assert.equal(hostDiagSummary.processes,residentSummary.totalCount,'Host diagnostics and shiqi.resources must agree on resident process count')
  assert.equal(hostDiagSummary.workingSetBytes,residentSummary.totals.workingSetBytes.value,'Host diagnostics and shiqi.resources must agree on workingSetBytes')
  assert.equal(hostDiagSummary.privateBytes,residentSummary.totals.privateCommitBytes.value,'Host diagnostics and shiqi.resources must agree on privateBytes')

  await mkdir(managedTmp,{recursive:true})
  const dir=await mkdtemp(join(managedTmp,'env-python-suite-'))
  try{
    // Build & verify signed shiqi.env.python@0.1.0 package targeting `cat:runtime`
    const {privateKeyPem,signingKey}=makeTestKeyPair()
    const pyPkg=await buildEnvPythonPluginPackage({
      outDir:join(dir,'pkg'),
      workRoot:dir,
      privateKeyPem,
      signingKey,
      version:'0.1.0',
    })
    assert.equal(verifySignedStatement(pyPkg.signed,signingKey).ok,true)
    assert.equal(pyPkg.envelope.manifest.package.packageId,ENV_PYTHON_PACKAGE)
    const placementEntry=pyPkg.envelope.entries.find(e=>e.path==='host-settings-placement.v1.json')
    const placementDoc=JSON.parse(placementEntry.data.toString('utf8'))
    assert.equal(placementDoc.placements?.[0]?.target,'cat:runtime')
    const admitted=assertAuthorCompatibility({
      envelope:pyPkg.envelope,
      packageId:ENV_PYTHON_PACKAGE,
      requestedPermissions:pyPkg.envelope.manifest.package.requestedPermissions,
    })
    assert.ok(admitted.length>=2)

    const uvSpec=resolvePortableUvArchiveSpec({platform:'win32',arch:'x64'})
    const fakeArchiveBytes=Buffer.from('MOCK_UV_PORTABLE_ZIP','utf8')
    const validSha=createHash('sha256').update(fakeArchiveBytes).digest('hex')

    // 1. Tampered SHA-256 must fail closed
    const badMgr=await PythonToolchainManager.open({
      dataDir:join(dir,'py-bad'),
      platform:'win32',
      arch:'x64',
      env:{PATH:''},
      portableDigests:{[uvSpec.fileName]:validSha},
      probeExec:async()=>'Python 3.12.9',
      fetcher:async()=>new Response(Buffer.from('TAMPERED','utf8'),{status:200}),
    })
    await assert.rejects(()=>badMgr.installPortable(),err=>err?.code==='sha256_mismatch')

    // 2. Valid SHA-256 portable uv + CPython 3.12 + isolated uv tool install + tasks.v1 cancel grant
    const uvInvocations=[]
    const goodMgr=await PythonToolchainManager.open({
      dataDir:join(dir,'py-good'),
      platform:'win32',
      arch:'x64',
      env:{PATH:'C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps'},
      portableDigests:{[uvSpec.fileName]:validSha},
      probeExec:async(binPath,args)=>{
        if(args?.[0]==='tool'){
          uvInvocations.push({binPath,args})
          return 'Installed kimi-cli'
        }
        if(String(binPath).toLowerCase().includes('uv'))return 'uv 0.13.15'
        return 'Python 3.12.9'
      },
      fetcher:async()=>new Response(fakeArchiveBytes,{status:200,headers:{'content-length':String(fakeArchiveBytes.length)}}),
      extractor:async(_archivePath,destDir)=>{
        await mkdir(destDir,{recursive:true})
        await writeFile(join(destDir,'uv.exe'),'mock-uv','utf8')
        await writeFile(join(destDir,'uvx.exe'),'mock-uvx','utf8')
      },
    })
    const installed=await goodMgr.installPortable({installPython:true})
    assert.equal(installed.ready,true)
    assert.equal(installed.portable.uvInstalled,true)
    assert.equal(installed.portable.pythonInstalled,true)
    assert.equal(installed.activeIndexUrl,'https://pypi.tuna.tsinghua.edu.cn/simple')

    const toolRes=await goodMgr.runUvTool({action:'install',pkg:'kimi-cli',pythonVersion:'3.12'})
    assert.equal(toolRes.ok,true)
    assert.equal(uvInvocations.length,1)
    assert.ok(uvInvocations[0].args.includes('kimi-cli'))
    assert.ok(uvInvocations[0].args.includes('https://pypi.tuna.tsinghua.edu.cn/simple'))

    const tasksAfter=goodMgr.listTasks()
    assert.equal(tasksAfter.items[0]?.state,'completed')
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})


