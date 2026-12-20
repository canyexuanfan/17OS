import {compactStartup} from './compact-startup.mjs'
import {execFile} from 'node:child_process'
import {lstat,mkdir,mkdtemp,opendir,readFile,rename,rm,writeFile} from 'node:fs/promises'
import {basename,dirname,resolve} from 'node:path'
import {promisify} from 'node:util'
import {brandWindowsRuntime,buildWindowsInstaller,buildWindowsProcessResource,readWindowsVCRuntime,verifyWindowsInstallerToolchain,windowsRuntimePaths}
  from './windows-installer.mjs'
import {desktopApplicationSources,desktopPackageVersion,hashPackageFile,inside,unredirectedDirectory} from './package-files.mjs'

const root=resolve(import.meta.dirname,'..')
const workspace=resolve(root,'.workspace')
const artifacts=resolve(workspace,'artifacts')
const tools=resolve(workspace,'tools')
const limit=1024**3
const execute=promisify(execFile)

export async function readPayload(directory){
  const files={}, folded=new Set()
  let count=0, bytes=0
  async function visit(prefix){
    if(prefix)await unredirectedDirectory(resolve(directory,prefix))
    for await(const entry of await opendir(resolve(directory,prefix))){
      const name=prefix?prefix+'/'+entry.name:entry.name
      if(++count>511||name.length>240||entry.isSymbolicLink()||folded.has(name.toLowerCase()))
        throw Error('invalid Windows payload inventory')
      folded.add(name.toLowerCase())
      if(entry.isDirectory())await visit(name)
      else{
        const out=await hashPackageFile(resolve(directory,name),limit)
        bytes+=out.bytes
        if(bytes>limit)throw Error('Windows payload exceeds its byte budget')
        files[name]=out
      }
    }
  }
  await visit('')
  return files
}

async function run(file,args,cwd,timeout,extra={}){
  const temp=cwd===root?resolve(workspace,'tmp'):cwd
  return execute(file,args,{cwd,windowsHide:true,timeout,maxBuffer:1024*1024,encoding:'buffer',
    env:{...process.env,TMP:temp,TEMP:temp,TMPDIR:temp,...extra}})
}

async function runText(file,args,cwd=root,timeout=60000){
  return (await run(file,args,cwd,timeout)).stdout.toString('utf8').trim()
}

async function currentSource(){
  const status=await runText('git',['status','--porcelain','--untracked-files=no'])
  if(status)throw Error('Windows setup requires a clean tracked Git source')
  const git=await runText('git',['rev-parse','HEAD'])
  if(!/^[a-f0-9]{40}$/.test(git))throw Error('could not bind Windows setup to Git')
  return git
}

async function build(){
  if(process.platform!=='win32'||process.arch!=='x64'||process.env.S17_WINDOWS_BUILD!=='1')
    throw Error('use tools/workspace.ps1 package')
  const git=await currentSource()
  const gitDir=await runText('git',['rev-parse','--absolute-git-dir'])
  const version=desktopPackageVersion(JSON.parse(await readFile(resolve(root,'package.json'),'utf8')).version)
  const compiler=resolve(tools,'nsis-3.13','makensis.exe')
  await verifyWindowsInstallerToolchain(compiler)
  const redist=await readWindowsVCRuntime()
  await mkdir(artifacts,{recursive:true})
  await unredirectedDirectory(artifacts)
  const target=resolve(artifacts,'windows-'+version+'-'+git.slice(0,12))
  if(await lstat(target).catch(error=>{if(error.code!=='ENOENT')throw error}))throw Error('candidate already exists')
  const stage=await mkdtemp(resolve(workspace,'tmp','windows-payload-'))
  const payload=resolve(stage,'payload'),runtime=resolve(payload,'runtime'),app=resolve(runtime,'resources/app')
  const action=await readFile(resolve(root,'package-lock.json'),'utf8')
  const electron=JSON.parse(action).packages['node_modules/electron'].version
  const name='electron-v'+electron+'-win32-x64.zip'
  const archiveHash=JSON.parse(await readFile(resolve(root,'node_modules/electron/checksums.json'),'utf8'))[name]
  const cache=resolve(workspace,'cache/electron')
  try{
    const archives=[]
    for await(const folder of await opendir(cache)){
      if(!folder.isDirectory()||!/^\w{64}$/.test(folder.name))continue
      const candidate=resolve(cache,folder.name,name)
      if(await lstat(candidate).catch(error=>{if(error.code!=='ENOENT')throw error}))archives.push(candidate)
    }
    if(archives.length!==1||(await hashPackageFile(archives[0],256*1024*1024)).sha256!==archiveHash)
      throw Error('verified Electron archive is unavailable')
    await mkdir(runtime,{recursive:true})
    // The pinned archive has 76 files. Keep extraction bounded while allowing Windows realtime scanning.
    await run(resolve(process.env.SystemRoot,'System32/tar.exe'),['-xf',archives[0],'-C',runtime],stage,480000)
    await rename(resolve(runtime,'electron.exe'),resolve(runtime,'17OSRuntime.exe'))
    // The pinned Electron archive contains the development launcher UI; installed apps ship their own.
    await rm(resolve(runtime,'resources/default_app.asar'),{force:true})
    await mkdir(app)
    const encoding=await run('git',['ls-tree','--full-tree','-r','--name-only','-z',git,'--','host','plugins','package.json'],stage,60000,
      {GIT_DIR:gitDir,GIT_WORK_TREE:root})
    const tracked=desktopApplicationSources(encoding.stdout.toString('utf8').split('\0'))
    const required=['package.json','host/main.mjs','host/preload.cjs','host/renderer/index.html',
      'host/assets/desktop-mark.ico','plugins/marketplace/source.json']
    if(tracked.length>96||required.some(path=>!tracked.includes(path)))throw Error('invalid application source inventory')
    for(const path of tracked){
      if(!/^(host\/|plugins\/|package\.json$)/.test(path)||path.split('/').includes('..'))throw Error('invalid app source')
      const {stdout}=await run('git',['show',git+':'+path],stage,60000,{GIT_DIR:gitDir,GIT_WORK_TREE:root})
      const output=resolve(app,path)
      await mkdir(dirname(output),{recursive:true})
      await writeFile(output,stdout,{flag:'wx'})
    }
    // Work on the Git-bound projection before computing the payload manifest.
    const bootCompiler=resolve(process.env.S17_BOOT_COMPILER||resolve(tools,'esbuild.exe'))
    if(!inside(workspace,bootCompiler))throw Error('Startup compiler must be in the managed workspace')
    await compactStartup({app,stage,compiler:bootCompiler})
    for(const path of windowsRuntimePaths)
      await writeFile(resolve(payload,path),redist)
    const launcher=resolve(payload,'17OS.exe')
    const nativeSource=resolve(stage,'launcher.rs')
    const {stdout:source}=await run('git',['show',git+':native/launcher.rs'],stage,60000,
      {GIT_DIR:gitDir,GIT_WORK_TREE:root})
    await writeFile(nativeSource,source,{flag:'wx'})
    const {stdout:iconBytes}=await run('git',['show',git+':host/assets/desktop-mark.ico'],stage,60000,
      {GIT_DIR:gitDir,GIT_WORK_TREE:root})
    const upstreamRuntime=await brandWindowsRuntime({stage,iconBytes,version})
    const launcherRes=await buildWindowsProcessResource({stage,iconBytes,version,filename:'17OS.exe'})
    const rustRoot=await runText('rustc',['--print','sysroot'])
    const launcherArgs=['--edition=2024','--target=x86_64-pc-windows-msvc','-C','opt-level=s','-C','strip=symbols',
      '-C','panic=abort','-C','link-arg='+launcherRes,'-C','link-arg=/DEBUG:NONE',
      '--remap-path-prefix='+rustRoot+'=/rust-toolchain','--remap-path-prefix='+stage+'=/release-source',
      nativeSource,'-o',launcher]
    await run('rustc',launcherArgs,stage,300000)
    const image=await readFile(launcher)
    for(const path of [rustRoot,stage]){
      if([path,path.replaceAll('\\','/')].some(name=>
        [Buffer.from(name),Buffer.from(name,'utf16le')].some(bytes=>image.includes(bytes))))
        throw Error('Windows launcher contains an unremapped build path')
    }
    if(await lstat(resolve(payload,'17OS.pdb')).catch(error=>{if(error.code!=='ENOENT')throw error}))
      throw Error('Windows release payload must not contain linker debugging data')
    const files=await readPayload(payload)
    if(await currentSource()!==git)throw Error('Windows setup source changed')
    const output=await buildWindowsInstaller({compiler,directory:payload,version,files,target})
    if(await currentSource()!==git)throw Error('Windows setup source changed during installer creation')
    await writeFile(resolve(target,'desktop-payload-manifest.json'),
      JSON.stringify({git,version,platform:'win32',arch:'x64',files},null,2)+'\n',{flag:'wx'})
    const identity={git,version,launcher:files['17OS.exe'],runtime:files['runtime/17OSRuntime.exe'],upstreamRuntime,
      marketSource:files['runtime/resources/app/plugins/marketplace/source.json'],installer:output.installer,
      file:resolve(target,output.name)}
    await writeFile(resolve(target,'build-receipt.json'),JSON.stringify(identity,null,2)+'\n',{flag:'wx'})
    if(!inside(workspace,stage)||!basename(stage).startsWith('windows-payload-')||dirname(stage)!==resolve(workspace,'tmp'))
      throw Error('unexpected packaging stage')
    await unredirectedDirectory(stage)
    await rm(stage,{recursive:true,force:false})
    console.log(JSON.stringify(identity))
  }catch(error){console.error('Owned setup staging retained:',stage);throw error}
}

if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename))await build()
