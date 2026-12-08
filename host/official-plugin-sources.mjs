const limit=16*1024
const emptySource=Object.freeze({catalogKeys:Object.freeze({}),trustedPublishers:Object.freeze([])})
const record=value=>value&&typeof value==='object'&&!Array.isArray(value)

async function readSource(read,file){
  try{
    const bytes=await read(file,limit)
    if(!Buffer.isBuffer(bytes)||bytes.length>limit)return null
    const source=JSON.parse(bytes.toString('utf8'))
    if(!record(source)||!record(source.catalogKeys)||!Array.isArray(source.trustedPublishers))return null
    return source
  }catch{
    return null
  }
}

export function lazyOfficialPluginSources(read){
  let loading
  return ()=>loading??=Promise.all([
    readSource(read,'source.json'),
    readSource(read,'skin-source.json'),
  ]).then(([main,skinSource])=>({
    source:main??emptySource,
    skinSource,
    catalogKeys:[...Object.values(main?.catalogKeys??{}),...Object.values(skinSource?.catalogKeys??{})],
  }))
}
