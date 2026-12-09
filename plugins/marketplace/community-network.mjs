import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import {BlockList,isIP} from 'node:net'
import {Readable} from 'node:stream'

// Allow 198.18.0.0/15 for Fake-IP TUN virtual DNS routing; communityUrl() still blocks literal IP URLs and TLS verifies domain certs.
const blocked=new BlockList()
for(const [address,bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4],
])blocked.addSubnet(address,bits,'ipv4')
for(const [address,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]])
  blocked.addSubnet(address,bits,'ipv6')
const globalIPv6=new BlockList()
globalIPv6.addSubnet('2000::',3,'ipv6')

export function publicCommunityAddress(address){
  const family=isIP(address)
  return family===4?!blocked.check(address,'ipv4'):
    family===6&&globalIPv6.check(address,'ipv6')&&!blocked.check(address,'ipv6')
}

export function communityUrl(raw){
  try{
    const url=new URL(raw)
    const host=url.hostname.replace(/\.$/,'')
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.hash&&host.includes('.')&&
      !host.startsWith('[')&&!isIP(host)&&!/(?:^|\.)(localhost|local|internal|home|lan)$/.test(host))return url
  }catch{}
}

// Use the validated addresses for the actual TLS connection, including after redirects.
function publicLookup(hostname,options,callback){
  void lookup(hostname,{all:true,family:options.family,hints:options.hints}).then(addresses=>{
    if(!addresses.length||addresses.some(item=>!publicCommunityAddress(item.address))){
      callback(Error('plugin source must resolve to public addresses'))
      return
    }
    if(options.all)callback(null,addresses)
    else callback(null,addresses[0].address,addresses[0].family)
  },callback)
}

export function isTransientNetworkError(error){
  if(!error||error.name==='AbortError'||error.name==='TimeoutError')return false
  const msg=String(error.message||error)+' '+String(error.cause?.message||'')+' '+String(error.code||error.cause?.code||'')
  return /disconnected before secure TLS|ECONNRESET|EPIPE|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|socket hang up|network socket disconnected/i.test(msg)
}

export function fetchCommunity(url,{headers,signal}){
  return new Promise((resolve,reject)=>{
    const target=communityUrl(url)
    if(!target){reject(Error('invalid https plugin source'));return}
    const pending=request(target,{lookup:publicLookup,signal,headers,agent:false},response=>{
      resolve({status:response.statusCode,ok:response.statusCode>=200&&response.statusCode<300,
        headers:new Headers(response.headers),body:Readable.toWeb(response)})
    })
    pending.on('error',reject)
    pending.end()
  })
}

export async function openPublicDownload(rawUrl,signal,fetcher=fetchCommunity,extraHeaders=null){
  let next=new URL(String(rawUrl).trim())
  for(let hop=0;hop<=4;hop++){
    signal.throwIfAborted()
    if(!communityUrl(next.href))throw Error('invalid https plugin source')
    let response,lastErr
    const maxAttempts=fetcher===fetchCommunity?3:1
    for(let attempt=1;attempt<=maxAttempts;attempt++){
      signal.throwIfAborted()
      try{
        response=await fetcher(next.href,{
          redirect:'manual',credentials:'omit',cache:'no-store',
          headers:{accept:'application/json, application/octet-stream, */*',...(extraHeaders??{})},signal,
        })
        lastErr=undefined
        break
      }catch(err){
        lastErr=err
        if(attempt>=maxAttempts||signal.aborted||!isTransientNetworkError(err))throw err
        await new Promise(r=>setTimeout(r,300*attempt))
      }
    }
    if(lastErr)throw lastErr
    if(response.status>=300&&response.status<400){
      const location=response.headers.get('location')
      await response.body?.cancel()
      if(!location||hop===4)throw Error('redirect limit exceeded')
      next=new URL(location,next)
      continue
    }
    if(!response.ok||!response.body){
      await response.body?.cancel()
      throw Error('plugin source unavailable: HTTP '+response.status)
    }
    return response
  }
  throw Error('redirect limit exceeded')
}
