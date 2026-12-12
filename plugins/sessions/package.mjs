import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  AUTHOR_CONTRIBUTION_FILE,
  AUTHOR_SEARCH_FILE,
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
import {SESSIONS_PACKAGE,sessionsHostContributions,sessionsText} from './index.mjs'

const pluginDir=dirname(fileURLToPath(import.meta.url))
const sdkDir=join(pluginDir,'..','sdk')
export const SESSIONS_RUNTIME_FILES=Object.freeze([
  'catalog.mjs',
  'external-discovery.mjs',
  'index.mjs',
  'runtime-ui.mjs',
  'sessions.css',
  'worker.mjs',
])
const SESSIONS_SDK_SHARES=Object.freeze([
  'host-contribution.mjs',
  'plugin-page-contracts.mjs',
])

export const SESSIONS_EXPORTED_METHODS=Object.freeze([
  'sessions.addProject',
  'sessions.batchMutate',
  'sessions.describe',
  'sessions.discoverExternal',
  'sessions.exportBundle',
  'sessions.formatMarkdown',
  'sessions.get',
  'sessions.importBundle',
  'sessions.importExternal',
  'sessions.list',
  'sessions.listProjects',
  'sessions.moveToProject',
  'sessions.openInConversation',
  'sessions.openWorkspace',
  'sessions.recordFork',
  'sessions.remove',
  'sessions.rename',
  'sessions.reorderPinned',
  'sessions.searchAll',
  'sessions.setArchived',
  'sessions.setPinned',
  'sessions.setUnread',
  'sessions.updateProject',
  'sessions.upsert',
])

export function sessionsRuntimeManifest(){
  return {
    exports:[
      {
        id:'sessions.provider',
        methods:[...SESSIONS_EXPORTED_METHODS],
      },
    ],
    imports:['provider:conversation'],
    schema:AUTHOR_RUNTIME_SCHEMA,
    views:[
      {
        entry:'dist/runtime-ui.mjs',
        id:'sessions.panel',
        styles:['dist/sessions.css'],
        title:sessionsText('pkg.panelTitle'),
      },
      {
        id:'sessions.rail',
        target:'sessions.panel',
        title:sessionsText('pkg.panelTitle'),
      },
    ],
    worker:{
      entry:'dist/worker.mjs',
      maxConcurrency:8,
      timeoutMs:15000,
    },
  }
}

export function sessionsDeclarativeViews(){
  return {
    schema:'s17.desktop.text-views/1',
    views:[
      {
        id:'sessions.panel',
        title:sessionsText('pkg.panelTitle'),
        body:sessionsText('pkg.panelBody'),
      },
      {
        id:'sessions.rail',
        target:'sessions.panel',
        title:sessionsText('pkg.panelTitle'),
      },
    ],
  }
}

export function sessionsSearchServices(){
  return {
    schema:'s17.desktop.search-services/1',
    services:[
      {
        id:'sessions.search',
        records:[
          sessionsText('pkg.search.newDraft'),
          sessionsText('pkg.search.catalog'),
          sessionsText('pkg.search.projects'),
          sessionsText('pkg.search.archive'),
          sessionsText('pkg.search.fork'),
        ],
      },
    ],
  }
}

/**
 * Builds the standalone signed `shiqi.sessions` (Conversation Management) package.
 * - `delivery: 'author-runtime-v1'`: formal production package for 17° OS v0.1.25+ (`s17-plugin://` + `stdio` worker + `provider:sessions` RPC, zero dependencies).
 * - `delivery: 'runtime'` (default): legacy companion bundle compatibility.
 * - `delivery: 'declarative'`: K4 declarative <= 64 KiB text-view & search package.
 */
export async function buildSessionsPluginPackage({
  outDir,
  workRoot,
  privateKeyPem,
  signingKey,
  publisherId='shiqi',
  publisherName=sessionsText('pkg.publisherName'),
  packageId=SESSIONS_PACKAGE,
  version='1.0.0',
  delivery='runtime',
}){
  if(!['author-runtime-v1','runtime','declarative'].includes(delivery)){
    throw Error(`unsupported sessions package delivery mode: ${delivery}`)
  }
  const stageBase=workRoot||outDir
  await mkdir(stageBase,{recursive:true})
  const stageDir=await mkdtemp(join(stageBase,'sessions-pack-'))
  const payloadDir=join(stageDir,'payload')
  await mkdir(payloadDir,{recursive:true})
  try{
    const contributionBytes=Buffer.from(canonicalJson(sessionsHostContributions(packageId))+'\n','utf8')
    await writeFile(join(payloadDir,AUTHOR_CONTRIBUTION_FILE),contributionBytes)

    let viewBytes=undefined
    let searchBytes=undefined
    let runtimeBytes=undefined
    let dependencies=[]
    let transport='none'

    if(delivery==='declarative'){
      viewBytes=Buffer.from(canonicalJson(sessionsDeclarativeViews())+'\n','utf8')
      searchBytes=Buffer.from(canonicalJson(sessionsSearchServices())+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_VIEW_FILE),viewBytes)
      await writeFile(join(payloadDir,AUTHOR_SEARCH_FILE),searchBytes)
    }else if(delivery==='author-runtime-v1'){
      runtimeBytes=Buffer.from(canonicalJson(sessionsRuntimeManifest())+'\n','utf8')
      searchBytes=Buffer.from(canonicalJson(sessionsSearchServices())+'\n','utf8')
      await writeFile(join(payloadDir,AUTHOR_RUNTIME_FILE),runtimeBytes)
      await writeFile(join(payloadDir,AUTHOR_SEARCH_FILE),searchBytes)
      await mkdir(join(payloadDir,'dist'),{recursive:true})
      for(const file of SESSIONS_RUNTIME_FILES){
        await writeFile(join(payloadDir,'dist',file),await readFile(join(pluginDir,file)))
      }
      await mkdir(join(payloadDir,'sdk'),{recursive:true})
      for(const file of SESSIONS_SDK_SHARES){
        await writeFile(join(payloadDir,'sdk',file),await readFile(join(sdkDir,file)))
      }
      transport='stdio'
      dependencies=[]
    }else{
      await mkdir(join(payloadDir,'dist'),{recursive:true})
      for(const file of SESSIONS_RUNTIME_FILES){
        await writeFile(join(payloadDir,'dist',file),await readFile(join(pluginDir,file)))
      }
      dependencies=[{packageId:'shiqi.conversation'}]
    }

    const built=await buildPackage({
      declaration:{
        schema:SCHEMA,
        publisher:{id:publisherId,name:publisherName,signingKey},
        package:packageManifest({
          packageId,
          version,
          components:[component({componentId:'sessions-manager',kind:'app',transport,requestedPermissions:[]})],
          requestedPermissions:[],
          dependencies,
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
    if(!verified.ok)throw Error(`sessions archive verification failed: ${verified.code}`)
    const maxBudget=delivery==='declarative'?AUTHOR_VIEW_ARCHIVE_BYTES:AUTHOR_RUNTIME_ARCHIVE_BYTES
    if(archive.byteLength>maxBudget){
      throw Error(`${delivery} sessions archive (${archive.byteLength} B) exceeds ${maxBudget} B budget`)
    }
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
        ...(searchBytes?{searchBytes}:{}),
        ...(runtimeBytes?{runtimeBytes}:{}),
      },
    }
  }finally{
    await rm(stageDir,{recursive:true,force:true})
  }
}
