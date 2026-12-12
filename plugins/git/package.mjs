import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {AUTHOR_CONTRIBUTION_FILE,AUTHOR_VIEW_ARCHIVE_BYTES,AUTHOR_VIEW_FILE} from '../sdk/author-contribution.mjs'
import {AUTHOR_RUNTIME_ARCHIVE_BYTES,AUTHOR_RUNTIME_FILE,AUTHOR_RUNTIME_SCHEMA} from '../sdk/author-runtime.mjs'
import {buildPackage,verifyArchive} from '../sdk/pack.mjs'
import {HOST_CONTRACT,SCHEMA,component,packageManifest} from '../sdk/schema.mjs'
import {canonicalJson} from '../sdk/sign.mjs'
import {GIT_PACKAGE,gitHostContributions,gitText} from './index.mjs'

const pluginDir=dirname(fileURLToPath(import.meta.url))
const sdkDir=join(pluginDir,'..','sdk')

export const GIT_RUNTIME_FILES=Object.freeze([
  'git-service.mjs',
  'git.css',
  'index.mjs',
  'runtime-ui.mjs',
  'worker.mjs',
])

const SDK_SHARES=Object.freeze([
  'host-contribution.mjs',
  'plugin-page-contracts.mjs',
])

export function gitRuntimeManifest(){
  return {
    exports:[],
    imports:['provider:sessions','service:runner'],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[
      {
        entry:'dist/runtime-ui.mjs',
        id:'git.panel',
        styles:['dist/git.css'],
        title:gitText('pkg.panelTitle'),
      },
    ],
    worker:{
      entry:'dist/worker.mjs',
      maxConcurrency:6,
      timeoutMs:60000,
    },
  }
}

export async function buildGitPluginPackage({
  outDir,
  workRoot,
  privateKeyPem,
  signingKey,
  publisherId='shiqi',
  publisherName=gitText('pkg.publisherName'),
  packageId=GIT_PACKAGE,
  version='0.1.0',
  delivery='author-runtime-v1',
}){
  await mkdir(outDir,{recursive:true})
  const baseTmp=workRoot||outDir
  await mkdir(baseTmp,{recursive:true})
  const stageDir=await mkdtemp(join(baseTmp,'s17-git-pkg-'))
  const payloadDir=join(stageDir,'payload')
  await mkdir(payloadDir,{recursive:true})
  try{
    const contributionBytes=Buffer.from(canonicalJson(gitHostContributions(packageId))+'\n','utf8')
    await writeFile(join(payloadDir,AUTHOR_CONTRIBUTION_FILE),contributionBytes)

    let viewBytes
    let runtimeBytes
    let transport='none'

    if(delivery==='declarative'){
      viewBytes=Buffer.from(canonicalJson({
        schema:'s17.desktop.text-views/1',
        views:[
          {
            id:'git.panel',
            title:gitText('pkg.panelTitle'),
            body:gitText('pkg.panelBody'),
          },
        ],
      })+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_VIEW_FILE),viewBytes)
    }else{
      runtimeBytes=Buffer.from(canonicalJson(gitRuntimeManifest())+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_RUNTIME_FILE),runtimeBytes)
      await mkdir(join(payloadDir,'dist'),{recursive:true})
      for(const file of GIT_RUNTIME_FILES){
        await writeFile(join(payloadDir,'dist',file),await readFile(join(pluginDir,file)))
      }
      await mkdir(join(payloadDir,'sdk'),{recursive:true})
      for(const sdkFile of SDK_SHARES){
        await writeFile(join(payloadDir,'sdk',sdkFile),await readFile(join(sdkDir,sdkFile)))
      }
      transport='stdio'
    }

    const perms=['process.spawn','workspace.read','workspace.write']
    const built=await buildPackage({
      declaration:{
        schema:SCHEMA,
        publisher:{id:publisherId,name:publisherName,signingKey},
        package:packageManifest({
          packageId,
          version,
          components:[component({componentId:'git-workbench',kind:'app',transport,requestedPermissions:perms})],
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
    if(!verified.ok)throw Error(`git archive verification failed: ${verified.code}`)
    const maxBudget=delivery==='declarative'?AUTHOR_VIEW_ARCHIVE_BYTES:AUTHOR_RUNTIME_ARCHIVE_BYTES
    if(archive.byteLength>maxBudget)throw Error('git package exceeded archive budget')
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
