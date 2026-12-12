import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {AUTHOR_CONTRIBUTION_FILE,AUTHOR_VIEW_ARCHIVE_BYTES,AUTHOR_VIEW_FILE} from '../sdk/author-contribution.mjs'
import {AUTHOR_RUNTIME_ARCHIVE_BYTES,AUTHOR_RUNTIME_FILE,AUTHOR_RUNTIME_SCHEMA} from '../sdk/author-runtime.mjs'
import {buildPackage,verifyArchive} from '../sdk/pack.mjs'
import {HOST_CONTRACT,SCHEMA,component,packageManifest} from '../sdk/schema.mjs'
import {canonicalJson} from '../sdk/sign.mjs'
import {ENV_GIT_EXPORTED_METHODS,ENV_GIT_PACKAGE,envGitHostContributions,envGitText} from './index.mjs'

const pluginDir=dirname(fileURLToPath(import.meta.url))
const sdkDir=join(pluginDir,'..','sdk')
const supportDir=join(pluginDir,'..','env-support')

export const ENV_GIT_RUNTIME_FILES=Object.freeze([
  'env-git.css',
  'index.mjs',
  'runtime-ui.mjs',
  'toolchain.mjs',
  'worker.mjs',
])

const SDK_SHARES=Object.freeze([
  'host-contribution.mjs',
  'plugin-page-contracts.mjs',
])

export {ENV_GIT_EXPORTED_METHODS}

export function envGitRuntimeManifest(){
  return {
    exports:[
      {
        id:'env.git.runner',
        methods:[...ENV_GIT_EXPORTED_METHODS],
      },
    ],
    imports:[],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[
      {
        entry:'dist/runtime-ui.mjs',
        id:'env.git.settings',
        styles:['dist/env-git.css'],
        title:envGitText('pkg.settingsTitle'),
      },
    ],
    worker:{
      entry:'dist/worker.mjs',
      maxConcurrency:6,
      timeoutMs:120000,
    },
  }
}

export async function buildEnvGitPluginPackage({
  outDir,
  workRoot,
  privateKeyPem,
  signingKey,
  publisherId='shiqi',
  publisherName=envGitText('pkg.publisherName'),
  packageId=ENV_GIT_PACKAGE,
  version='0.1.3',
  delivery='author-runtime-v1',
}){
  await mkdir(outDir,{recursive:true})
  const baseTmp=workRoot||outDir
  await mkdir(baseTmp,{recursive:true})
  const stageDir=await mkdtemp(join(baseTmp,'s17-env-git-pkg-'))
  const payloadDir=join(stageDir,'payload')
  await mkdir(payloadDir,{recursive:true})
  try{
    const contributionBytes=Buffer.from(canonicalJson(envGitHostContributions(packageId))+'\n','utf8')
    await writeFile(join(payloadDir,AUTHOR_CONTRIBUTION_FILE),contributionBytes)

    let viewBytes
    let runtimeBytes
    let transport='none'

    if(delivery==='declarative'){
      viewBytes=Buffer.from(canonicalJson({
        schema:'s17.desktop.text-views/1',
        views:[{
          id:'env.git.settings',
          title:envGitText('pkg.settingsTitle'),
          body:envGitText('pkg.settingsBody'),
        }],
      })+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_VIEW_FILE),viewBytes)
    }else{
      runtimeBytes=Buffer.from(canonicalJson(envGitRuntimeManifest())+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_RUNTIME_FILE),runtimeBytes)
      await mkdir(join(payloadDir,'dist'),{recursive:true})
      for(const file of ENV_GIT_RUNTIME_FILES){
        await writeFile(join(payloadDir,'dist',file),await readFile(join(pluginDir,file)))
      }
      await mkdir(join(payloadDir,'env-support'),{recursive:true})
      await writeFile(join(payloadDir,'env-support','managed-toolchain.mjs'),await readFile(join(supportDir,'managed-toolchain.mjs')))
      await mkdir(join(payloadDir,'sdk'),{recursive:true})
      for(const sdkFile of SDK_SHARES){
        await writeFile(join(payloadDir,'sdk',sdkFile),await readFile(join(sdkDir,sdkFile)))
      }
      transport='stdio'
    }

    const perms=['network.https','process.spawn']
    const built=await buildPackage({
      declaration:{
        schema:SCHEMA,
        publisher:{id:publisherId,name:publisherName,signingKey},
        package:packageManifest({
          packageId,
          version,
          components:[component({componentId:'env-git-runtime',kind:'app',transport,requestedPermissions:perms})],
          requestedPermissions:perms,
          dependencies:[],
        }),
        compatibility:{
          hostContract:{min:HOST_CONTRACT,max:HOST_CONTRACT},
          platforms:['any','darwin-arm64','darwin-x64','linux-arm64','linux-x64','win32-arm64','win32-x64'],
        },
        contributions:{tools:[],views:[]},
      },
      payloadDir,
      outDir,
      privateKeyPem,
    })
    const archive=await readFile(built.outputs.archive)
    const verified=verifyArchive(archive)
    if(!verified.ok)throw Error(`env-git archive verification failed: ${verified.code}`)
    const maxBudget=delivery==='declarative'?AUTHOR_VIEW_ARCHIVE_BYTES:AUTHOR_RUNTIME_ARCHIVE_BYTES
    if(archive.byteLength>maxBudget)throw Error('env-git package exceeded archive budget')
    return {
      ...built,
      delivery,
      archiveBytes:archive.byteLength,
      envelope:{
        archive,
        manifest:verified.manifest,
        entries:verified.entries,
        contributionBytes,
        ...(viewBytes?{viewBytes}:{}),
        ...(runtimeBytes?{runtimeBytes}:{}),
      },
    }
  }finally{
    await rm(stageDir,{recursive:true,force:true})
  }
}
