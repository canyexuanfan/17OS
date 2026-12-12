import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {AUTHOR_CONTRIBUTION_FILE} from '../sdk/author-contribution.mjs'
import {buildPackage,verifyArchive} from '../sdk/pack.mjs'
import {HOST_CONTRACT,SCHEMA,component,packageManifest} from '../sdk/schema.mjs'
import {canonicalJson} from '../sdk/sign.mjs'
import {CONTEXT_PACKAGE,contextHostContributions,contextText} from './index.mjs'

const pluginDir=dirname(fileURLToPath(import.meta.url))
export const CONTEXT_RUNTIME_FILES=Object.freeze(['index.mjs','context.css'])

/**
 * Builds the standalone signed `shiqi.context` package. It declares a dependency on
 * `shiqi.conversation` (whose workbench registries it extends) and ships only its own files.
 */
export async function buildContextPluginPackage({outDir,workRoot,privateKeyPem,signingKey,publisherId='shiqi',publisherName=contextText('pkg.publisherName'),version='1.0.0'}){
  const stageBase=workRoot||outDir
  await mkdir(stageBase,{recursive:true})
  const stageDir=await mkdtemp(join(stageBase,'ctx-pack-'))
  const payloadDir=join(stageDir,'payload')
  await mkdir(join(payloadDir,'dist'),{recursive:true})
  try{
    const contributionBytes=Buffer.from(canonicalJson(contextHostContributions(CONTEXT_PACKAGE))+'\n','utf8')
    await writeFile(join(payloadDir,AUTHOR_CONTRIBUTION_FILE),contributionBytes)
    for(const file of CONTEXT_RUNTIME_FILES){
      await writeFile(join(payloadDir,'dist',file),await readFile(join(pluginDir,file)))
    }
    const built=await buildPackage({
      declaration:{
        schema:SCHEMA,
        publisher:{id:publisherId,name:publisherName,signingKey},
        package:packageManifest({
          packageId:CONTEXT_PACKAGE,
          version,
          components:[component({componentId:'context-panel',kind:'app',transport:'none',requestedPermissions:[]})],
          requestedPermissions:[],
          dependencies:[{packageId:'shiqi.conversation'}],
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
    if(!verified.ok)throw Error(`context archive verification failed: ${verified.code}`)
    return {...built,archiveBytes:archive.byteLength,envelope:{archive,contributionBytes}}
  }finally{
    await rm(stageDir,{recursive:true,force:true})
  }
}
