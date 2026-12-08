import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto'
import {mkdtemp,open,rename,rmdir,statfs,unlink,writeFile} from 'node:fs/promises'
import {basename,dirname,resolve} from 'node:path'
import {HOST_CATALOG,HOST_RELEASE,HOST_SOURCE,HOST_TARGETS,fetchHostReleaseManifest,hostReleaseSource,openHostReleaseInstaller,
  verifyHostRelease} from '../host/host-updates.mjs'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {hashPackageFile,inside,readBounded,unredirectedDirectory,windowsInstallerName} from './package-files.mjs'

const hostConfig='runtime/resources/app/host/windows-release-source.json'
const marketConfig='runtime/resources/app/plugins/marketplace/source.json'
const setupLimit=1024**3
const receiptLimit=128*1024
const sameFile=(left,right)=>!!left&&!!right&&left.bytes===right.bytes&&left.sha256===right.sha256
const identify=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
const readJSON=async(file,limit)=>JSON.parse(await readBounded(file,limit,true))

export async function inspectHostCandidate(directory){
  await unredirectedDirectory(directory)
  const [build,installer,payload]=await Promise.all([
    readJSON(resolve(directory,'build-receipt.json'),receiptLimit),
    readJSON(resolve(directory,'installer-manifest.json'),receiptLimit),
    readJSON(resolve(directory,'desktop-payload-manifest.json'),receiptLimit),
  ])
  const name=windowsInstallerName(build.version)
  if(!/^[a-f0-9]{40}$/.test(build.git)||payload.git!==build.git||payload.version!==build.version||
    payload.platform!=='win32'||payload.arch!=='x64'||installer.version!==build.version||
    installer.arch!=='x64'||installer.format!=='nsis'||installer.name!==name||
    !sameFile(payload.files?.['17OS.exe'],build.launcher)||
    !sameFile(payload.files?.['runtime/17OSRuntime.exe'],build.runtime)||
    !sameFile(payload.files?.[marketConfig],build.marketSource)||!payload.files?.[hostConfig])
    throw Error('inconsistent Windows build and installer receipts')
  const file=resolve(directory,name)
  const observed=await hashPackageFile(file,setupLimit)
  if(!sameFile(build.installer,observed)||!sameFile(installer.installer,observed))
    throw Error('installer bytes do not match the Windows receipts')
  return {git:build.git,version:build.version,file,installer:observed,
    hostSource:payload.files[hostConfig],marketSource:payload.files[marketConfig]}
}

export async function issueHostRelease({directory,sourceBytes,marketBytes,signer,tag,now=Date.now()}){
  const config=JSON.parse(sourceBytes)
  const source=hostReleaseSource(config)
  if(!source)throw Error('official host release source is not configured')
  const candidate=await inspectHostCandidate(directory)
  if(!sameFile(candidate.hostSource,identify(sourceBytes))||!sameFile(candidate.marketSource,identify(marketBytes)))
    throw Error('release trust is different from the trust embedded in the installer')
  if(Object.values(JSON.parse(marketBytes).catalogKeys).includes(config.publicKey))
    throw Error('the market key cannot sign host releases')
  if(signer.type!=='private'||signer.asymmetricKeyType!=='ed25519'||
    !createPublicKey(signer).export({format:'der',type:'spki'}).equals(source.publicKey.export({format:'der',type:'spki'})))
    throw Error('the signer does not match the embedded host release key')
  const schema=source.schema===HOST_SOURCE?HOST_CATALOG:HOST_RELEASE
  const asset={version:candidate.version,...candidate.installer}
  const validityMs=schema===HOST_CATALOG?365*24*60*60*1000:7*24*60*60*1000
  const release={schema,target:'win32-x64',contract:HOST_CONTRIBUTION,
    issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+validityMs).toISOString(),
    ...(schema===HOST_CATALOG?{releases:[{...asset,url:tag}]}:{repository:source.repository,tag,...asset})}
  const message=Buffer.from(JSON.stringify(release))
  const envelope=Buffer.from(JSON.stringify({schema,keyId:source.keyId,
    payload:message.toString('base64url'),signature:sign(null,message,signer).toString('base64url')})+'\n')
  verifyHostRelease(envelope,source,'0.0.0',now)
  return envelope
}

export function issuePortableHostCatalog({target,version,bytes,sha256,url,sourceConfig,marketBytes,signer,now=Date.now()}){
  if(!HOST_TARGETS.includes(target))throw Error('unsupported host release target: '+target)
  const source=hostReleaseSource(sourceConfig)
  if(!source||source.schema!==HOST_SOURCE)throw Error('portable host release source is not configured')
  if(Object.values(JSON.parse(marketBytes).catalogKeys).includes(sourceConfig.publicKey))
    throw Error('the market key cannot sign host releases')
  if(signer.type!=='private'||signer.asymmetricKeyType!=='ed25519'||
    !createPublicKey(signer).export({format:'der',type:'spki'}).equals(source.publicKey.export({format:'der',type:'spki'})))
    throw Error('the signer does not match the embedded host release key')
  const validityMs=365*24*60*60*1000
  const release={
    schema:HOST_CATALOG,
    target,
    contract:HOST_CONTRIBUTION,
    issuedAt:new Date(now).toISOString(),
    expiresAt:new Date(now+validityMs).toISOString(),
    releases:[{version,bytes,sha256,url}],
  }
  const message=Buffer.from(JSON.stringify(release))
  const envelope=Buffer.from(JSON.stringify({
    schema:HOST_CATALOG,
    keyId:source.keyId,
    payload:message.toString('base64url'),
    signature:sign(null,message,signer).toString('base64url'),
  })+'\n')
  verifyHostRelease(envelope,source,'0.0.0',now,target)
  return envelope
}

export async function verifyHostInstaller({source,manifest,current,installer,now=Date.now()}){
  const release=verifyHostRelease(manifest,source,current,now)
  if(release.status!=='available'||basename(installer)!==windowsInstallerName(release.version))
    throw Error('installer does not name the verified newer host release')
  await unredirectedDirectory(dirname(installer))
  const actual=await hashPackageFile(installer,release.bytes)
  if(!sameFile(actual,release))throw Error('installer does not match the signed length and SHA-256')
  return {version:release.version,...actual}
}

export async function fetchHostInstaller({source,manifest,current,directory,fetcher,now}){
  const release=verifyHostRelease(manifest,source,current,now)
  if(release.status!=='available')return release
  await unredirectedDirectory(directory)
  const disk=await statfs(directory,{bigint:true})
  const free=disk.bavail*disk.bsize
  const size=BigInt(release.bytes)
  if(free-size<6n*1024n**3n||free<2n*size)throw Error('not enough workspace space for the host installer')
  const stage=await mkdtemp(resolve(directory,'host-install-'))
  const temporary=resolve(stage,'installer.part')
  const installer=resolve(stage,windowsInstallerName(release.version))
  try{
    const signal=AbortSignal.timeout(180000)
    const hash=createHash('sha256')
    let bytes=0
    const handle=await open(temporary,'wx',0o600)
    try{
      const response=await openHostReleaseInstaller(source,release.url,signal,fetcher)
      if(response.status!==200){await response.body.cancel();throw Error('incomplete host installer response')}
      for await(const chunk of response.body){
        signal.throwIfAborted()
        bytes+=chunk.byteLength
        if(bytes>release.bytes)throw Error('host installer exceeds its signed length')
        hash.update(chunk)
        await handle.writeFile(chunk)
      }
      if(bytes!==release.bytes||hash.digest('hex')!==release.sha256)
        throw Error('download does not match the signed length and SHA-256')
      await handle.sync()
    }finally{await handle.close()}
    verifyHostRelease(manifest,source,current,now)
    await unredirectedDirectory(stage)
    await rename(temporary,installer)
    return {status:'verified',version:release.version,bytes,sha256:release.sha256,installer}
  }catch(error){
    await unlink(temporary).catch(failure=>{if(failure.code!=='ENOENT')throw failure})
    await rmdir(stage)
    throw error
  }
}

async function main([verb,...args]){
  const workspace=resolve(import.meta.dirname,'../.workspace')
  if(verb==='inspect'&&args.length===1){
    console.log(JSON.stringify(await inspectHostCandidate(resolve(args[0]))))
    return
  }
  if(verb==='issue'&&args.length===6){
    const [candidate,hostSource,marketSource,key,tag,output]=args
    const destination=resolve(output)
    if(!inside(workspace,destination)||basename(destination)!=='host-win32-x64.json')
      throw Error('the signed manifest output must be host-win32-x64.json under .workspace')
    await unredirectedDirectory(dirname(destination))
    const sourceBytes=await readBounded(resolve(hostSource),16384,true)
    const marketBytes=await readBounded(resolve(marketSource),16384,true)
    const keyBytes=await readBounded(resolve(key),16384,true)
    let signer
    try{signer=createPrivateKey(keyBytes)}finally{keyBytes.fill(0)}
    const manifest=await issueHostRelease({directory:resolve(candidate),sourceBytes,marketBytes,signer,tag})
    await writeFile(destination,manifest,{flag:'wx'})
    console.log(JSON.stringify({manifest:destination}))
    return
  }
  if(verb==='verify'&&args.length===4){
    const [hostSource,manifestFile,current,installer]=args
    const source=hostReleaseSource(await readJSON(resolve(hostSource),16384))
    const manifest=await readBounded(resolve(manifestFile),16384,true)
    console.log(JSON.stringify(await verifyHostInstaller({source,manifest,current,installer:resolve(installer)})))
    return
  }
  if(verb==='fetch'&&args.length===3){
    const [hostSource,current,target]=args
    const source=hostReleaseSource(await readJSON(resolve(hostSource),16384))
    const directory=resolve(target)
    if(!source||!inside(workspace,directory))throw Error('fetch requires a configured source and a destination under .workspace')
    const manifest=await fetchHostReleaseManifest(source)
    console.log(JSON.stringify(await fetchHostInstaller({source,manifest,current,directory})))
    return
  }
  throw Error('Usage: host-release.mjs inspect <candidate> | issue <candidate> <host-source> <market-source> <key-file> <tag-or-download-url> <output> | verify <host-source> <manifest> <current> <installer> | fetch <host-source> <current> <work-directory>')
}

if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename)await main(process.argv.slice(2))
