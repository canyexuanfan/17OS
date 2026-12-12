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
  computeCommitGraphLayout,
  parsePorcelainStatusZ,
  parseUnifiedDiff,
  validBranchName,
  validRelativeGitPath,
} from '../plugins/git/git-service.mjs'
import {buildGitPluginPackage} from '../plugins/git/package.mjs'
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

test('shiqi.env.node, shiqi.env.git, and shiqi.git enforce zero cross-plugin imports, zero hardcoded colors, paired :hover, and zero scattered CJK',async()=>{
  const pluginSpecs=[
    {dir:'env-node',css:'env-node.css',files:['index.mjs','toolchain.mjs','worker.mjs','runtime-ui.mjs','package.mjs']},
    {dir:'env-git',css:'env-git.css',files:['index.mjs','toolchain.mjs','worker.mjs','runtime-ui.mjs','package.mjs']},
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
        /\.\.\/(?:conversation|sessions|context|usage|trace|env-node|env-git|git)\//.test(src),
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
    setGitLocale({'pkg.panelTitle':'Git Workbench'})
    assert.equal(envNodeText('ui.title'),'Node Runtime')
    assert.equal(envGitText('ui.title'),'Git Runtime')
    assert.equal(gitText('pkg.panelTitle'),'Git Workbench')
  }finally{
    resetEnvNodeLocale()
    resetEnvGitLocale()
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

    for(const pkg of [nodePkg,envGitPkg,gitPkg]){
      assert.equal(verifySignedStatement(pkg.signed,signingKey).ok,true)
      const admitted=assertAuthorCompatibility({
        envelope:pkg.envelope,
        packageId:pkg.envelope.manifest.package.packageId,
        requestedPermissions:pkg.envelope.manifest.package.requestedPermissions,
      })
      assert.ok(Array.isArray(admitted)&&admitted.length>=1)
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

    for(const pkg of [nodePkg,envGitPkg,gitPkg]){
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

    for(const pkg of [nodePkg,envGitPkg,gitPkg]){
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
    const removed=await node.removePortable()
    await refused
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
