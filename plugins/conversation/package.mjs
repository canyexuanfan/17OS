import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  AUTHOR_CONTRIBUTION_FILE,
  AUTHOR_VIEW_ARCHIVE_BYTES,
  AUTHOR_VIEW_FILE,
} from '../sdk/author-contribution.mjs'
import {
  AUTHOR_RUNTIME_ARCHIVE_BYTES,
  AUTHOR_RUNTIME_FILE,
  AUTHOR_RUNTIME_SCHEMA,
} from '../sdk/author-runtime.mjs'
import {buildPackage,verifyArchive} from '../sdk/pack.mjs'
import {HOST_CONTRACT,SCHEMA,component,packageManifest} from '../sdk/schema.mjs'
import {canonicalJson} from '../sdk/sign.mjs'
import {CONVERSATION_PACKAGE,conversationHostContributions} from './contracts.mjs'
import {convText} from './ui-text.mjs'

const pluginDir=dirname(fileURLToPath(import.meta.url))
const sdkDir=join(pluginDir,'..','sdk')
const repoRoot=resolve(pluginDir,'..','..')
const CONVERSATION_SDK_SHARES=Object.freeze([
  'host-contribution.mjs',
  'plugin-page-contracts.mjs',
])

export const CONVERSATION_RUNTIME_FILES=Object.freeze([
  'contracts.mjs',
  'controller.mjs',
  'conversation.css',
  'index.mjs',
  'input-trigger.mjs',
  'markdown.mjs',
  'node-storage.mjs',
  'plugin-api.mjs',
  'remote-sessions-slot.mjs',
  'runtime-ui.mjs',
  'store.mjs',
  'tool-cards.mjs',
  'ui-text.mjs',
  'view.mjs',
  'worker.mjs',
])

export const CONVERSATION_EXPORTED_METHODS=Object.freeze([
  'conversation.command',
  'conversation.describe',
  'conversation.fork',
  'conversation.getDraft',
  'conversation.handoff',
  'conversation.importSession',
  'conversation.markRead',
  'conversation.removeBySessionManager',
  'conversation.saveDraft',
  'conversation.searchContent',
  'conversation.selectActive',
  'conversation.snapshot',
  'conversation.syncSessionMeta',
])

export const CONVERSATION_RUNTIME_IMPORTS=Object.freeze([
  'provider:agent',
  'provider:context',
  'provider:model-routing',
  'provider:sessions',
])

export function conversationRuntimeManifest(){
  return {
    exports:[
      {
        id:'conversation.timeline',
        methods:[...CONVERSATION_EXPORTED_METHODS],
      },
    ],
    imports:[...CONVERSATION_RUNTIME_IMPORTS],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[
      {
        entry:'dist/runtime-ui.mjs',
        id:'conversation.composer',
        styles:['dist/conversation.css'],
        title:convText('pkg.composerTitle'),
      },
      {
        entry:'dist/runtime-ui.mjs',
        id:'conversation.settings',
        styles:['dist/conversation.css'],
        title:convText('pkg.settingsTitle'),
      },
    ],
    worker:{
      entry:'dist/worker.mjs',
      maxConcurrency:8,
      timeoutMs:60000,
    },
  }
}

export function conversationDeclarativeViews(){
  return {
    schema:'s17.desktop.text-views/1',
    views:[
      {
        id:'conversation.composer',
        title:convText('pkg.composerTitle'),
        body:convText('pkg.composerBody'),
      },
      {
        id:'conversation.panel',
        title:convText('pkg.panelTitle'),
        body:convText('pkg.panelBody'),
      },
      {
        id:'conversation.settings',
        title:convText('pkg.settingsTitle'),
        body:convText('pkg.settingsBody'),
      },
    ],
  }
}

export function conversationPackageContributions(packageId=CONVERSATION_PACKAGE){
  return conversationHostContributions(packageId)
}

/**
 * Packages & Ed25519-signs `shiqi.conversation` into a deterministic `.s17plugin` archive:
 * - `delivery: 'author-runtime-v1'`: formal production package for 17° OS v0.1.25+ (`s17-plugin://` + `stdio` worker + `provider:conversation` RPC).
 * - `delivery: 'runtime'` (default): bundles ESM + CSS modules & `host-contributions.v1.json`.
 * - `delivery: 'declarative'`: bundles `host-contributions.v1.json` and `host-views.v1.json` (<= 64 KiB).
 */
export async function buildConversationPluginPackage({
  outDir,
  workRoot,
  privateKeyPem,
  signingKey,
  publisherId='shiqi',
  publisherName=convText('pkg.publisherName'),
  packageId=CONVERSATION_PACKAGE,
  version='1.0.0',
  delivery='runtime',
}){
  if(!['author-runtime-v1','runtime','declarative'].includes(delivery)){
    throw Error(`unsupported conversation package delivery mode: ${delivery}`)
  }
  const stageBase=workRoot||outDir
  await mkdir(stageBase,{recursive:true})
  const stageDir=await mkdtemp(join(stageBase,'conv-pack-'))
  const payloadDir=join(stageDir,'payload')
  await mkdir(payloadDir,{recursive:true})

  try{
    const contributionBytes=Buffer.from(canonicalJson(conversationPackageContributions(packageId))+'\n','utf8')
    await writeFile(join(payloadDir,AUTHOR_CONTRIBUTION_FILE),contributionBytes)

    let viewBytes=undefined
    let runtimeBytes=undefined
    let manifestViews=[]
    let transport='none'

    if(delivery==='declarative'){
      viewBytes=Buffer.from(canonicalJson(conversationDeclarativeViews())+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_VIEW_FILE),viewBytes)
    }else if(delivery==='author-runtime-v1'){
      runtimeBytes=Buffer.from(canonicalJson(conversationRuntimeManifest())+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_RUNTIME_FILE),runtimeBytes)
      await mkdir(join(payloadDir,'dist'),{recursive:true})
      for(const file of CONVERSATION_RUNTIME_FILES){
        const raw=await readFile(join(pluginDir,file))
        await writeFile(join(payloadDir,'dist',file),raw)
      }
      await mkdir(join(payloadDir,'sdk'),{recursive:true})
      for(const file of CONVERSATION_SDK_SHARES){
        await writeFile(join(payloadDir,'sdk',file),await readFile(join(sdkDir,file)))
      }
      await mkdir(join(payloadDir,'assets'),{recursive:true})
      await writeFile(
        join(payloadDir,'assets','desktop-mark-256.png'),
        await readFile(join(repoRoot,'host','assets','desktop-mark-256.png')),
      )
      transport='stdio'
    }else{
      await mkdir(join(payloadDir,'dist'),{recursive:true})
      for(const file of CONVERSATION_RUNTIME_FILES){
        const raw=await readFile(join(pluginDir,file))
        await writeFile(join(payloadDir,'dist',file),raw)
      }
      manifestViews=[
        {
          componentId:'conversation-app',
          slot:'page',
          title:convText('pkg.panelTitle'),
          entry:'dist/index.mjs',
        },
        {
          componentId:'conversation-app',
          slot:'settings',
          title:convText('pkg.settingsTitle'),
          entry:'dist/view.mjs',
        },
      ]
    }

    const declaration={
      schema:SCHEMA,
      publisher:{
        id:publisherId,
        name:publisherName,
        signingKey,
      },
      package:packageManifest({
        packageId,
        version,
        components:[
          component({
            componentId:'conversation-app',
            kind:'app',
            transport,
            requestedPermissions:[],
          }),
        ],
        requestedPermissions:[],
        dependencies:[],
      }),
      compatibility:{
        hostContract:{min:HOST_CONTRACT,max:HOST_CONTRACT},
        platforms:['any','darwin-arm64','darwin-x64','linux-arm64','linux-x64','win32-arm64','win32-x64'],
      },
      contributions:{
        tools:[],
        views:manifestViews,
      },
    }

    const built=await buildPackage({
      declaration,
      payloadDir,
      outDir,
      privateKeyPem,
    })

    const archiveBuffer=await readFile(built.outputs.archive)
    const verified=verifyArchive(archiveBuffer)
    if(!verified.ok){
      throw Error(`conversation archive verification failed: ${verified.code}`)
    }
    const maxBudget=delivery==='declarative'?AUTHOR_VIEW_ARCHIVE_BYTES:AUTHOR_RUNTIME_ARCHIVE_BYTES
    if(archiveBuffer.byteLength>maxBudget){
      throw Error(`${delivery} conversation archive (${archiveBuffer.byteLength} B) exceeds ${maxBudget} B budget`)
    }

    return {
      ...built,
      delivery,
      archiveBytes:archiveBuffer.byteLength,
      envelope:{
        archive:archiveBuffer,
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
