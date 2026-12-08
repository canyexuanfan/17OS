const port=process.parentPort
port.on('message',({data})=>{
  const {ids,query}=data
  if(!Array.isArray(ids)||ids.length>16||typeof query!=='string'||query.length>120||
    ids.some(id=>typeof id!=='string'||id.length>96)){
    port.postMessage([])
    return
  }
  const normalized=query.trim().toLowerCase()
  port.postMessage(ids.filter(id=>id.toLowerCase().includes(normalized)))
})
