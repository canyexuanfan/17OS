import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync} from 'node:crypto'
import {mkdir,mkdtemp,readdir,rm,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import test from 'node:test'
import {HOST_CATALOG,HOST_SOURCE,fetchHostReleaseManifest,hostReleaseSource,verifyHostRelease} from '../host/host-updates.mjs'
import {fetchHostInstaller,inspectHostCandidate,issueHostRelease,verifyHostInstaller} from '../tools/host-release.mjs'

const digest=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
const json=value=>Buffer.from(JSON.stringify(value))
const publicKey=key=>key.export({format:'der',type:'spki'}).subarray(12).toString('base64')

async function fixture(t,portable=false){
  const tmp=resolve('.workspace','tmp')
  await mkdir(tmp,{recursive:true})
  const directory=await mkdtemp(resolve(tmp,'host-release-'))
  t.after(()=>rm(directory,{recursive:true,force:true}))
  const version='0.1.17',name='17-OS-0.1.17-x64-setup.exe',file=resolve(directory,name)
  const git='a'.repeat(40),body=Buffer.from('test installer payload')
  const signer=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519')
  const host={keyId:'17os',publicKey:publicKey(signer.publicKey),...(portable?
    {schema:HOST_SOURCE,manifestUrl:'https://catalog.example.com/desktop/host-win32-x64.json'}:
    {repository:'fixture/releases',branch:'desktop-release'})}
  const sourceBytes=json(host),marketBytes=json({catalogKeys:{market:publicKey(other.publicKey)}})
  const launch=digest(Buffer.from('test launcher')),runtime=digest(Buffer.from('test runtime'))
  const installer=digest(body),marketSource=digest(marketBytes)
  const build={git,version,launcher:launch,runtime,marketSource,installer}
  const files={'17OS.exe':launch,'runtime/17OSRuntime.exe':runtime,
    'runtime/resources/app/host/windows-release-source.json':digest(sourceBytes),
    'runtime/resources/app/plugins/marketplace/source.json':marketSource}
  const payload={git,version,platform:'win32',arch:'x64',files}
  await Promise.all([
    writeFile(file,body),
    writeFile(resolve(directory,'build-receipt.json'),json(build)),
    writeFile(resolve(directory,'desktop-payload-manifest.json'),json(payload)),
    writeFile(resolve(directory,'installer-manifest.json'),json({arch:'x64',format:'nsis',version,name,installer})),
  ])
  const now=Date.parse('2026-12-07T01:00:00Z')
  return {file,version,body,installer,host,other:other.privateKey,build,
    issue:{directory,sourceBytes,marketBytes,signer:signer.privateKey,
      tag:portable?'https://store.example.com/objects/setup.exe':'17os-0.1.17',now}}
}

test('signing and verification bind the local installer bytes and embedded host trust',async t=>{
  const f=await fixture(t)
  const manifest=await issueHostRelease(f.issue)
  const source=hostReleaseSource(f.host)
  const data={source,manifest,current:'0.1.16',installer:f.file,now:f.issue.now}
  assert.equal(verifyHostRelease(manifest,source,data.current,data.now).status,'available')
  assert.deepEqual(await verifyHostInstaller(data),{version:f.version,...f.installer})
  await assert.rejects(verifyHostInstaller({...data,current:f.version}),/newer host release/)
  const changed=Buffer.from(f.body)
  changed[0]^=1
  await writeFile(f.file,changed)
  await assert.rejects(inspectHostCandidate(f.issue.directory),/installer bytes/)
  await assert.rejects(verifyHostInstaller(data),/signed length and SHA-256/)
})

test('signing rejects a changed trust file, wrong key, and missing official source',async t=>{
  const f=await fixture(t)
  await assert.rejects(issueHostRelease({...f.issue,sourceBytes:json({...f.host,branch:'other'})}),/embedded/)
  await assert.rejects(issueHostRelease({...f.issue,signer:f.other}),/embedded host release key/)
  await assert.rejects(issueHostRelease({...f.issue,sourceBytes:json(null)}),/not configured/)
})

test('download accepts only complete signed installer bytes and cleans failed staging directories',async t=>{
  const f=await fixture(t)
  const source=hostReleaseSource(f.host),manifest=await issueHostRelease(f.issue)
  const params={source,manifest,current:'0.1.16',directory:f.issue.directory,now:f.issue.now}
  const before=await readdir(f.issue.directory)
  const stream=bytes=>new Response(new ReadableStream({start(controller){
    controller.enqueue(bytes.subarray(0,4))
    controller.enqueue(bytes.subarray(4))
    controller.close()
  }}))
  await assert.rejects(fetchHostInstaller({...params,fetcher:async()=>stream(f.body.subarray(1))}),/signed length/)
  await assert.rejects(fetchHostInstaller({...params,fetcher:async()=>stream(Buffer.concat([f.body,f.body]))}),/exceeds its signed length/)
  await assert.rejects(fetchHostInstaller({...params,fetcher:async()=>Response.redirect('https://example.org/setup.exe')}),/unapproved/)
  assert.deepEqual(await readdir(f.issue.directory),before)
  const staged=await fetchHostInstaller({...params,fetcher:async()=>stream(f.body)})
  assert.equal(staged.status,'verified')
  assert.deepEqual(await verifyHostInstaller({...params,installer:staged.installer}),{version:f.version,...f.installer})
})

test('a signed portable catalog and its Windows installer can be served by separate HTTPS providers',async t=>{
  const f=await fixture(t,true)
  const source=hostReleaseSource(f.host)
  const signed=await issueHostRelease(f.issue)
  assert.equal(JSON.parse(signed).schema,HOST_CATALOG)
  const redirect='https://cdn.example.com/binaries/setup.exe'
  const requests=[]
  const fetcher=async(url,options)=>{
    assert.equal(options.redirect,'manual')
    assert.equal(options.credentials,'omit')
    requests.push(url)
    if(url===source.manifestUrl)return new Response(signed)
    if(url===f.issue.tag)return Response.redirect(redirect)
    if(url===redirect)return new Response(f.body)
    throw Error('unexpected network destination')
  }
  const manifest=await fetchHostReleaseManifest(source,fetcher)
  const params={source,manifest,current:'0.1.16',directory:f.issue.directory,now:f.issue.now}
  const update=await fetchHostInstaller({...params,fetcher})
  assert.deepEqual(requests,[source.manifestUrl,f.issue.tag,redirect])
  assert.deepEqual(await verifyHostInstaller({...params,installer:update.installer}),{version:f.version,...f.installer})
  await assert.rejects(fetchHostInstaller({...params,fetcher:async()=>Response.redirect('https://127.0.0.1/setup.exe')}),
    /invalid https/)
  await assert.rejects(fetchHostInstaller({...params,fetcher:async()=>new Response(Buffer.alloc(f.body.length))}),
    /signed length and SHA-256/)
})
