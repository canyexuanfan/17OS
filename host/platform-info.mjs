import {statfs} from 'node:fs/promises'

export async function platformInfo(page,directory,app){
  if(page==='storage'){
    const disk=await statfs(directory)
    return {directory,totalBytes:disk.bsize*disk.blocks,availableBytes:disk.bsize*disk.bavail}
  }
  const metrics=app.getAppMetrics()
  function total(key){
    if(!metrics.length||metrics.some(entry=>!Number.isFinite(entry.memory[key])))return null
    return metrics.reduce((sum,entry)=>sum+entry.memory[key]*1024,0)
  }
  return {processes:metrics.length,workingSetBytes:total('workingSetSize'),privateBytes:total('privateBytes')}
}
