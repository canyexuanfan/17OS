import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {AUTHOR_CONTRIBUTION_FILE} from '../sdk/author-contribution.mjs'
import {AUTHOR_RUNTIME_FILE,AUTHOR_RUNTIME_SCHEMA} from '../sdk/author-runtime.mjs'
import {buildPackage,verifyArchive} from '../sdk/pack.mjs'
import {HOST_CONTRACT,SCHEMA,component,packageManifest} from '../sdk/schema.mjs'
import {SETTINGS_PLACEMENT_FILE,SETTINGS_PLACEMENT_SCHEMA} from '../sdk/settings-placement.mjs'
import {canonicalJson} from '../sdk/sign.mjs'
import {
  RESOURCES_BACKEND_ID,
  RESOURCES_PACKAGE,
  RESOURCES_SETTINGS_ID,
  resourcesHostContributions,
  resourcesText,
} from './index.mjs'
import {taskCapabilities} from './tasks.mjs'

export {RESOURCES_PACKAGE,resourcesHostContributions}

const run=promisify(execFile)
const runtimeFiles=['index.mjs','resources.css','runtime-ui.mjs','sampler.mjs','tasks.mjs','worker.mjs']
const sdkShares=['host-contribution.mjs']
const permissions=['process.spawn']
const packageBudget=2*1024*1024

function resolveRustcCommand(){
  const cargoRustc=join(homedir(),'.cargo','bin',process.platform==='win32'?'rustc.exe':'rustc')
  return existsSync(cargoRustc)?cargoRustc:'rustc'
}

async function compileSampler(stage,output){
  const cwd=stage
  const rustc=resolveRustcCommand()
  const options={cwd,env:{...process.env,TMP:stage,TEMP:stage,TMPDIR:stage},
    windowsHide:true,timeout:45_000,maxBuffer:128*1024}
  const {stdout}=await run(rustc,['--print','sysroot'],options)
  const toolchain=stdout.trim()
  if(!toolchain)throw Error('Rust sysroot is unavailable')
  const source=join(stage,'windows-sampler.rs')
  await writeFile(source,await readFile(new URL('./windows-sampler.rs',import.meta.url)))
  await run(rustc,['--edition=2024','--target=x86_64-pc-windows-msvc','-C','opt-level=s',
    '-C','strip=symbols','-C','panic=abort','-C','target-feature=+crt-static',
    '-C','link-arg=/DEBUG:NONE','--remap-path-prefix='+toolchain+'=/rust-toolchain',
    '--remap-path-prefix='+stage+'=/plugin-source',source,'-o',output],options)
  const image=await readFile(output)
  for(const prefix of [toolchain,stage]){
    if([prefix,prefix.replaceAll('\\','/')].some(path=>
      [Buffer.from(path),Buffer.from(path,'utf16le')].some(bytes=>image.includes(bytes))))
      throw Error('Resource sampler contains an unremapped build path')
  }
}

export function resourcesRuntimeManifest(){
  return {
    exports:[{id:RESOURCES_BACKEND_ID,methods:['resources.v1.describe']}],
    imports:[...taskCapabilities],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[{
      entry:'dist/runtime-ui.mjs',
      id:RESOURCES_SETTINGS_ID,
      styles:['dist/resources.css'],
      title:resourcesText('pkg.settingsTitle'),
    }],
    worker:{entry:'dist/worker.mjs',maxConcurrency:6,timeoutMs:7500},
  }
}

export function resourcesSettingsPlacement(){
  return {
    placements:[{id:RESOURCES_SETTINGS_ID,target:'diagnostics'}],
    schema:SETTINGS_PLACEMENT_SCHEMA,
  }
}

export async function buildResourcesPluginPackage({
  outDir,workRoot,privateKeyPem,signingKey,packageId=RESOURCES_PACKAGE,version='0.1.2',
  publisherId='shiqi',publisherName=resourcesText('pkg.publisherName'),
}){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('Windows x64 is required to compile the resources package')
  await mkdir(outDir,{recursive:true})
  const scratch=workRoot??outDir
  await mkdir(scratch,{recursive:true})
  const stage=await mkdtemp(join(scratch,'s17-resources-pkg-'))
  try{
    const payloadDir=join(stage,'payload')
    const dist=join(payloadDir,'dist')
    const sdkOut=join(payloadDir,'sdk')
    await mkdir(dist,{recursive:true})
    await mkdir(sdkOut,{recursive:true})
    const runtimeBytes=Buffer.from(canonicalJson(resourcesRuntimeManifest())+'\n')
    const contributionBytes=Buffer.from(canonicalJson(resourcesHostContributions(packageId))+'\n')
    const placementBytes=Buffer.from(canonicalJson(resourcesSettingsPlacement())+'\n')
    await writeFile(join(payloadDir,AUTHOR_RUNTIME_FILE),runtimeBytes)
    await writeFile(join(payloadDir,AUTHOR_CONTRIBUTION_FILE),contributionBytes)
    await writeFile(join(payloadDir,SETTINGS_PLACEMENT_FILE),placementBytes)
    await writeFile(join(payloadDir,'PLUGIN.md'),await readFile(new URL('./PLUGIN.md',import.meta.url)))
    for(const file of runtimeFiles)await writeFile(join(dist,file),await readFile(new URL('./'+file,import.meta.url)))
    for(const sdkFile of sdkShares)await writeFile(join(sdkOut,sdkFile),await readFile(new URL('../sdk/'+sdkFile,import.meta.url)))
    await compileSampler(stage,join(dist,'windows-sampler.exe'))

    const built=await buildPackage({outDir,payloadDir,privateKeyPem,declaration:{
      schema:SCHEMA,publisher:{id:publisherId,name:publisherName,signingKey},
      package:packageManifest({packageId,version,dependencies:[],requestedPermissions:permissions,
        components:[component({componentId:RESOURCES_BACKEND_ID,kind:'app',transport:'stdio',requestedPermissions:permissions})]}),
      compatibility:{hostContract:{min:HOST_CONTRACT,max:HOST_CONTRACT},platforms:['win32-x64']},
      contributions:{tools:[],views:[]},
    }})
    const archive=await readFile(built.outputs.archive)
    const verified=verifyArchive(archive)
    if(!verified.ok||archive.byteLength>packageBudget)throw Error('Resource backend archive failed verification')
    return {...built,archiveBytes:archive.byteLength,envelope:{archive,manifest:verified.manifest,
      entries:verified.entries,runtimeBytes,contributionBytes,placementBytes}}
  }finally{
    await rm(stage,{recursive:true,force:true})
  }
}
