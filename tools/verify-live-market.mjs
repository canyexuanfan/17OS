import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {ControlStore} from '../host/control-store.mjs'
import {CommunityArchives} from '../host/community-archives.mjs'
import {Marketplace} from '../host/marketplace.mjs'

const source=JSON.parse(await readFile(new URL('../plugins/marketplace/source.json',import.meta.url),'utf8'))
const skinSource=JSON.parse(await readFile(new URL('../plugins/marketplace/skin-source.json',import.meta.url),'utf8').catch(()=>'null'))
const tmp=resolve('.workspace','tmp')
await mkdir(tmp,{recursive:true})
const profile=await mkdtemp(resolve(tmp,'live-market-'))
const store=new ControlStore(resolve(profile,'control'))
const marketArchives=new CommunityArchives(resolve(profile,'market-archives'))
const host=()=>new Marketplace({source,skinSource,store,marketArchives})
const apply=async(market,action,id=null)=>market.commit((await market.prepare(action,id)).id)

try{
  const market=host(),first=await market.catalog()
  const marketReleases=first.pluginReleases.filter(release=>release.packageId==='shiqi.marketplace')
  assert.ok(marketReleases.some(row=>row.version==='0.2.0'),'expected live shiqi.marketplace@0.2.0')
  const latestMarket=marketReleases[marketReleases.length-1]
  const installedMarket=await apply(market,'install',latestMarket.id)
  const cold=host()
  assert.equal((await cold.status()).installed.sha256,installedMarket.installed.sha256)
  assert.equal(Boolean((await cold.resolveMarketUi())?.uiFiles),true)
  assert.equal((await apply(cold,'disable')).search,false)
  assert.equal((await apply(cold,'enable')).search,true)

  const skinIds=[
    'shiqi.skin.warm',
    'shiqi.skin.night',
    'shiqi.skin.ocean',
    'shiqi.skin.obsidian',
    'shiqi.skin.nordic',
    'shiqi.skin.sakura',
    'shiqi.skin.forest',
    'shiqi.skin.amber',
  ]
  for(const packageId of skinIds){
    const matches=first.skinReleases.filter(row=>row.packageId===packageId&&row.supported)
    assert.ok(matches.length>0,'missing approved skin release '+packageId)
    const release=matches[matches.length-1]
    await apply(market,'install',release.id)
  }
  const skins=await cold.status()
  assert.deepEqual(skins.skins.map(row=>row.packageId).sort(),[...skinIds].sort())
  assert.ok(skins.skins.every(row=>row.enabled))
  const verifiedList=await cold.verifiedSkins()
  assert.equal(verifiedList.settled,true)
  assert.equal(verifiedList.skins.length,skinIds.length)
  const warm=skinIds[0]
  const find=status=>status.skins.find(row=>row.packageId===warm)
  assert.equal(find(await apply(cold,'disable',warm)).enabled,false)
  assert.equal(find(await apply(cold,'enable',warm)).enabled,true)
  assert.equal(find(await apply(cold,'uninstall',warm)),undefined)
  console.log(JSON.stringify({
    market:installedMarket.installed,
    coldOpen:true,
    uiVerified:true,
    skins:skins.skins.map(({title,packageId,version,packageSha256})=>({title,packageId,version,packageSha256})),
  }))
}finally{
  await rm(profile,{recursive:true,force:true})
}
