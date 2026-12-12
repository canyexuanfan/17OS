import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {packageManifest} from '../sdk/schema.mjs'
import {generateAuthorKey,publicKeyId,releaseStatement,sha256,signStatement} from '../sdk/sign.mjs'
import {encodeTar} from '../sdk/tar.mjs'
import {MARKETPLACE,MARKETPLACE_STYLE_ENTRY,MARKETPLACE_UI_ENTRY} from './catalog.mjs'

const here=dirname(fileURLToPath(import.meta.url))

export async function buildMarketplacePackage({
  version='0.2.5',
  signer=null,
  outDir=null,
}={}){
  const author=signer
    ?{privateKeyPem:signer.privateKeyPem,keyId:signer.keyId??publicKeyId(signer.privateKeyPem)}
    :generateAuthorKey()
  const entryData=await readFile(join(here,'ui','market-view.mjs'))
  const styleData=await readFile(join(here,'ui','market.css'))
  const pluginMd=Buffer.from([
    '## 独立插件市场与皮肤市场',
    '- 完全独立于极简核心的分发与管理插件，统一承载「插件市场」与「皮肤市场」双工作空间。',
    '- **我的插件（打开）**：集中打开已安装插件的工作台面板、专属设置页或首页输入框，并管理启停、回退与移除。',
    '- **我的皮肤（切换）**：在系统内置默认暖白与已安装的官方/第三方/组合皮肤间一键切换，支持自动/浅色/深色模式即时同步。',
  ].join('\n')+'\n','utf8')

  const payload=[
    {path:'PLUGIN.md',data:pluginMd},
    {path:MARKETPLACE_STYLE_ENTRY,data:styleData},
    {path:MARKETPLACE_UI_ENTRY,data:entryData},
  ].sort((a,b)=>(a.path<b.path?-1:a.path>b.path?1:0))

  const manifest={
    schema:'s17.plugin/0-candidate',
    publisher:{id:'shiqi',name:'十七°',signingKey:author.keyId},
    package:packageManifest({
      packageId:MARKETPLACE,
      version,
      components:[{componentId:'marketplace.view',kind:'app',transport:'none',requestedPermissions:[]}],
    }),
    compatibility:{hostContract:{min:1,max:1},platforms:['darwin-arm64','darwin-x64','linux-arm64','linux-x64','win32-x64']},
    contributions:{tools:[],views:[]},
    extensions:{
      provides:['cards','search'].map(id=>({
        id:'desktop.marketplace.'+id,
        title:id,
        version:'1.0.0',
        contributionKinds:['views'],
      })),
    },
    files:payload.map(({path,data})=>({path,bytes:data.length,sha256:sha256(data)})),
  }

  const manifestBytes=Buffer.from(JSON.stringify(manifest))
  const archive=encodeTar([{path:'manifest.json',data:manifestBytes},...payload])
  const archiveSha256=sha256(archive)
  const manifestSha256=sha256(manifestBytes)
  const statement=releaseStatement({manifest,archiveSha256,manifestSha256})
  const signed=signStatement(statement,author.privateKeyPem)
  const signatureBytes=Buffer.from(JSON.stringify(signed))

  let outputs=null
  if(outDir){
    const dir=resolve(outDir)
    await mkdir(dir,{recursive:true})
    const fileName=`${MARKETPLACE}-${version}.s17plugin`
    const archivePath=join(dir,fileName)
    const sigPath=`${archivePath}.sig.json`
    for(const [target,buf] of [[archivePath,archive],[sigPath,signatureBytes]]){
      await writeFile(target+'.partial',buf)
      await rename(target+'.partial',target)
    }
    outputs={archivePath,sigPath,fileName}
  }

  return {
    packageId:MARKETPLACE,
    version,
    signingKey:author.keyId,
    manifest,
    archive,
    archiveSha256,
    signatureBytes,
    signatureSha256:sha256(signatureBytes),
    signed,
    outputs,
  }
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  const outDir=process.argv[2]||resolve(here,'..','..','.workspace','artifacts','marketplace')
  const built=await buildMarketplacePackage({outDir})
  console.log(JSON.stringify({
    packageId:built.packageId,
    version:built.version,
    signingKey:built.signingKey,
    archiveBytes:built.archive.length,
    archiveSha256:built.archiveSha256,
    outputs:built.outputs,
  },null,2))
}
