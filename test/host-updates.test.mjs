import assert from 'node:assert/strict'
import {generateKeyPairSync,sign} from 'node:crypto'
import test from 'node:test'
import {HOST_CATALOG,HOST_RELEASE,HOST_SOURCE,admitHostUpdatePolicy,checkHostRelease,fetchHostReleaseManifest,hostReleaseSource,openHostReleaseInstaller,verifyHostRelease}
  from '../host/host-updates.mjs'
import {isTransientNetworkError} from '../plugins/marketplace/community-network.mjs'
import {formatShellIpcError} from '../host/renderer/ui-text.mjs'
import {HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {lazyOfficialPluginSources} from '../host/official-plugin-sources.mjs'

test('host updates require their own signed and compatible Windows installer release',()=>{
  const pair=generateKeyPairSync('ed25519')
  const trust=hostReleaseSource({repository:'fixture/desktop',branch:'desktop-release',keyId:'desktop',
    publicKey:pair.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')})
  const payload={schema:HOST_RELEASE,repository:'fixture/desktop',target:'win32-x64',contract:HOST_CONTRIBUTION,
    version:'0.1.17',tag:'17os-0.1.17',bytes:100000,sha256:'a'.repeat(64),
    issuedAt:'2026-12-07T00:00:00Z',expiresAt:'2026-12-08T00:00:00Z'}
  const now=Date.parse('2026-12-07T01:00:00Z')
  const seal=(fields,key=pair.privateKey)=>{
    const data=Buffer.from(JSON.stringify({...payload,...fields}))
    return Buffer.from(JSON.stringify({keyId:'desktop',schema:HOST_RELEASE,payload:data.toString('base64url'),
      signature:sign(null,data,key).toString('base64url')}))
  }
  assert.equal(verifyHostRelease(seal({}),trust,'0.1.16',now).url,
    'https://github.com/fixture/desktop/releases/download/17os-0.1.17/17-OS-0.1.17-x64-setup.exe')
  assert.equal(verifyHostRelease(seal({}),trust,'0.1.17',now).status,'current')
  assert.throws(()=>verifyHostRelease(seal({},generateKeyPairSync('ed25519').privateKey),trust,'0.1.16',now),/signature/)
  assert.throws(()=>verifyHostRelease(seal({contract:'other'}),trust,'0.1.16',now),/incompatible/)
  assert.throws(()=>verifyHostRelease(seal({tag:'..'}),trust,'0.1.16',now),/incompatible/)
  assert.throws(()=>verifyHostRelease(seal({}),trust,'0.1.16',Date.parse(payload.expiresAt)),/expired/)
})

test('a portable source verifies a release list and chooses the highest compatible version',()=>{
  const pair=generateKeyPairSync('ed25519')
  const trust=hostReleaseSource({schema:HOST_SOURCE,manifestUrl:'https://cloud.example.com/17os/index.json',keyId:'desktop',
    publicKey:pair.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')})
  const row={version:'0.1.17',url:'https://github.com/owner/releases/releases/download/v1/setup.exe',
    bytes:100000,sha256:'a'.repeat(64)}
  const newer={...row,version:'0.1.20',url:'https://downloads.example.com/17os/windows/setup?release=20'}
  const catalog={schema:HOST_CATALOG,contract:HOST_CONTRIBUTION,target:'win32-x64',
    issuedAt:'2026-12-07T00:00:00Z',expiresAt:'2026-12-08T00:00:00Z',releases:[newer,row]}
  const now=Date.parse('2026-12-07T01:00:00Z')
  function verify(fields,current='0.1.16'){
    const payload=Buffer.from(JSON.stringify({...catalog,...fields}))
    const envelope=Buffer.from(JSON.stringify({schema:HOST_CATALOG,keyId:'desktop',payload:payload.toString('base64url'),
      signature:sign(null,payload,pair.privateKey).toString('base64url')}))
    return verifyHostRelease(envelope,trust,current,now)
  }
  assert.deepEqual(verify({}),{...newer,status:'available'})
  assert.deepEqual(verify({},'0.1.20'),{status:'current',version:'0.1.20'})
  assert.throws(()=>verify({releases:[row,row]}),/duplicate/)
  assert.throws(()=>verify({releases:[{...row,url:'https://127.0.0.1/install'}]}),/invalid/)
  assert.throws(()=>verify({releases:[{...row,url:row.url+'\n'}]}),/invalid/)
  assert.throws(()=>verify({releases:[{...row,version:'99999.0.0'}]}),/invalid/)
  assert.throws(()=>verify({target:'win32-arm64'}),/incompatible/)
})

test('absent or invalid optional host trust leaves the updater disabled',async()=>{
  const pair=generateKeyPairSync('ed25519')
  const key=pair.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')
  const config={schema:HOST_SOURCE,manifestUrl:'https://updates.example.com/host.json',keyId:'desktop',publicKey:key}
  const policy=raw=>admitHostUpdatePolicy(Buffer.from(JSON.stringify(raw)),[key])
  assert.deepEqual(policy(null),{source:null,invalid:false})
  assert.deepEqual(policy(config),{source:null,invalid:true})
  assert.deepEqual(admitHostUpdatePolicy(Buffer.from('{broken'),[]),{source:null,invalid:true})
  assert.throws(()=>hostReleaseSource({...config,manifestUrl:'https://admin:pw@updates.example.com/list.json'}),/trust/)
  assert.deepEqual(await checkHostRelease(null,'0.1.16',()=>{throw Error('unexpected network request')}),{status:'unconfigured'})
})

test('optional catalog settings have independent trust and reject malformed or oversized inputs',async()=>{
  const key=generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')
  const skin={catalogKeys:{skin:key},trustedPublishers:['trusted/skin'],catalogUrl:'https://skins.example.com/catalog.json'}
  const calls=[]
  const sources=lazyOfficialPluginSources(async(file,limit)=>{
    calls.push(file)
    return file==='source.json'?Buffer.alloc(limit+1):Buffer.from(JSON.stringify(skin))
  })
  assert.deepEqual(calls,[])
  const pending=sources()
  assert.equal(sources(),pending)
  const {source,skinSource,catalogKeys}=await pending
  assert.deepEqual(source,{catalogKeys:{},trustedPublishers:[]})
  assert.deepEqual(skinSource,skin)
  assert.deepEqual(catalogKeys,[key])
  assert.deepEqual(calls.sort(),['skin-source.json','source.json'])
  const conflicting=Buffer.from(JSON.stringify({schema:HOST_SOURCE,keyId:'desktop',publicKey:key,
    manifestUrl:'https://updates.example.com/host.json'}))
  assert.deepEqual(admitHostUpdatePolicy(conflicting,catalogKeys),{source:null,invalid:true})
})

test('dual-source manifestUrls fails over from GitHub to official website backup mirror',async()=>{
  const pair=generateKeyPairSync('ed25519')
  const key=pair.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')
  const trust=hostReleaseSource({
    schema:HOST_SOURCE,
    keyId:'17os-host-202612',
    publicKey:key,
    manifestUrl:'https://raw.githubusercontent.com/canyexuanfan/17OS/market/host-win32-x64.json',
    manifestUrls:[
      'https://raw.githubusercontent.com/canyexuanfan/17OS/market/host-win32-x64.json',
      'https://dl.17os.dev/core/host-win32-x64.json',
    ],
  })
  const catalog={schema:HOST_CATALOG,contract:HOST_CONTRIBUTION,target:'win32-x64',
    issuedAt:'2026-12-09T00:00:00Z',expiresAt:'2027-12-09T00:00:00Z',
    releases:[{version:'0.1.20',bytes:1024,sha256:'b'.repeat(64),url:'https://dl.17os.dev/core/0.1.20/17-OS-0.1.20-x64-setup.exe'}]}
  const payload=Buffer.from(JSON.stringify(catalog))
  const envelope=Buffer.from(JSON.stringify({schema:HOST_CATALOG,keyId:'17os-host-202612',
    payload:payload.toString('base64url'),signature:sign(null,payload,pair.privateKey).toString('base64url')}))
  const tried=[]
  const fetcher=async url=>{
    tried.push(url)
    if(url.includes('raw.githubusercontent.com'))return new Response('unavailable',{status:503})
    return new Response(envelope,{status:200})
  }
  const bytes=await fetchHostReleaseManifest(trust,fetcher)
  assert.equal(tried.length,2)
  assert.equal(verifyHostRelease(bytes,trust,'0.1.19',Date.parse('2026-12-10T00:00:00Z')).version,'0.1.20')
})

test('macOS and Linux host catalogs bind exact target platform-arch and reject cross-OS manifests',()=>{
  const pair=generateKeyPairSync('ed25519')
  const key=pair.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')
  const trust=hostReleaseSource({
    schema:HOST_SOURCE,
    keyId:'17os-host-202612',
    publicKey:key,
    manifestUrl:'https://raw.githubusercontent.com/canyexuanfan/17OS/market/host-darwin-arm64.json',
  })
  const now=Date.parse('2026-12-10T00:00:00Z')
  for(const [target,url] of [
    ['darwin-arm64','https://github.com/canyexuanfan/17OS/releases/download/v0.1.22/17-OS-0.1.22-arm64.dmg'],
    ['darwin-x64','https://github.com/canyexuanfan/17OS/releases/download/v0.1.22/17-OS-0.1.22-x64.dmg'],
    ['linux-x64','https://github.com/canyexuanfan/17OS/releases/download/v0.1.22/17-OS-0.1.22-x86_64.AppImage'],
    ['linux-arm64','https://github.com/canyexuanfan/17OS/releases/download/v0.1.22/17-OS-0.1.22-arm64.AppImage'],
  ]){
    const catalog={schema:HOST_CATALOG,contract:HOST_CONTRIBUTION,target,
      issuedAt:'2026-12-09T00:00:00Z',expiresAt:'2027-12-09T00:00:00Z',
      releases:[{version:'0.1.22',bytes:90000000,sha256:'c'.repeat(64),url}]}
    const payload=Buffer.from(JSON.stringify(catalog))
    const envelope=Buffer.from(JSON.stringify({schema:HOST_CATALOG,keyId:'17os-host-202612',
      payload:payload.toString('base64url'),signature:sign(null,payload,pair.privateKey).toString('base64url')}))
    assert.equal(verifyHostRelease(envelope,trust,'0.1.21',now,target).version,'0.1.22')
    assert.throws(()=>verifyHostRelease(envelope,trust,'0.1.21',now,'win32-x64'),/incompatible/)
  }
})

test('updater detects transient TLS disconnect errors, forwards HTTP Range headers, and formats clean localized IPC errors',async()=>{
  const tlsDisconnect=Object.assign(new TypeError('fetch failed'),{
    cause:Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'),{code:'ECONNRESET'}),
  })
  assert.equal(isTransientNetworkError(tlsDisconnect),true)
  assert.equal(isTransientNetworkError(new DOMException('aborted','AbortError')),false)

  const friendly=formatShellIpcError(
    new Error("Error invoking remote method 'os:host:install-update': Error: Client network socket disconnected before secure TLS connection was established"),
  )
  assert.doesNotMatch(friendly,/Error invoking remote method/i)
  assert.match(friendly,/TLS|网络连接/)

  const pair=generateKeyPairSync('ed25519')
  const key=pair.publicKey.export({format:'der',type:'spki'}).subarray(12).toString('base64')
  const trust=hostReleaseSource({
    schema:HOST_SOURCE,
    keyId:'17os-host-202612',
    publicKey:key,
    manifestUrl:'https://raw.githubusercontent.com/canyexuanfan/17OS/market/host-win32-x64.json',
  })
  let observedRange=''
  const res=await openHostReleaseInstaller(
    trust,
    'https://github.com/canyexuanfan/17OS/releases/download/v0.1.24/17-OS-0.1.24-x64-setup.exe',
    AbortSignal.timeout(5000),
    async(_url,init)=>{
      observedRange=init?.headers?.range||''
      return new Response('partial-bytes',{status:206,headers:{'content-range':'bytes 1048576-1048588/274484951'}})
    },
    {range:'bytes=1048576-'},
  )
  assert.equal(observedRange,'bytes=1048576-')
  assert.equal(res.status,206)
})
