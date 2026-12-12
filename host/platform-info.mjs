import {execFile} from 'node:child_process'
import {statfs} from 'node:fs/promises'
import {performance} from 'node:perf_hooks'
import {promisify} from 'node:util'

const runExec=promisify(execFile)
const CACHE_TTL_MS=1800

let cachedTree=null
let inflightTree=null

export function summarizeProcessRows(rows=[]){
  const live=(Array.isArray(rows)?rows:[]).filter(row=>row&&row.role!=='sampler')
  if(!live.length)return null
  const sumField=key=>{
    const valid=live.filter(row=>Number.isFinite(row[key])&&row[key]>=0)
    return valid.length?valid.reduce((acc,row)=>acc+row[key],0):null
  }
  return {
    processes:live.length,
    workingSetBytes:sumField('workingSetBytes'),
    privateBytes:sumField('privateCommitBytes'),
    privateWorkingSetBytes:sumField('privateWorkingSetBytes'),
  }
}

function fallbackElectronMetrics(app){
  const metrics=typeof app?.getAppMetrics==='function'?app.getAppMetrics():[]
  function total(key){
    if(!metrics.length||metrics.some(entry=>!Number.isFinite(entry?.memory?.[key])))return null
    return metrics.reduce((sum,entry)=>sum+entry.memory[key]*1024,0)
  }
  return {
    processes:metrics.length,
    workingSetBytes:total('workingSetSize'),
    privateBytes:total('privateBytes'),
    privateWorkingSetBytes:null,
  }
}

async function sampleWindowsProcessTree(rootPid){
  const script=[
    `$root=${Number(rootPid)};$self=$PID;`,
    '$procs=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,WorkingSetSize,PrivatePageCount;',
    '$byParent=@{};$byId=@{};',
    'foreach($p in $procs){$id=[int]$p.ProcessId;$pp=[int]$p.ParentProcessId;$byId[$id]=$p;if(-not $byParent.ContainsKey($pp)){$byParent[$pp]=New-Object System.Collections.Generic.List[int]};$byParent[$pp].Add($id)};',
    'if(-not $byId.ContainsKey($root)){exit 1};',
    '$q=New-Object System.Collections.Generic.Queue[int];$seen=New-Object System.Collections.Generic.HashSet[int];',
    '$q.Enqueue($root);[void]$seen.Add($root);$n=0;[int64]$ws=0;[int64]$pv=0;',
    'while($q.Count -gt 0 -and $n -lt 256){$cur=$q.Dequeue();if($cur -eq $self){continue};',
    '$row=$byId[$cur];if($null -eq $row){continue};$n++;$ws+=[int64]($row.WorkingSetSize);$pv+=[int64]($row.PrivatePageCount);',
    'if($byParent.ContainsKey($cur)){foreach($c in $byParent[$cur]){if($c -eq $self){continue};$cr=$byId[$c];if($null -ne $cr -and ($null -eq $row.CreationDate -or $null -eq $cr.CreationDate -or $cr.CreationDate -ge $row.CreationDate) -and $seen.Add($c)){$q.Enqueue($c)}}}};',
    'Write-Output "$n`t$ws`t$pv"',
  ].join('')
  const psBin=process.env.SystemRoot
    ?`${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
    :'powershell.exe'
  const {stdout}=await runExec(psBin,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],{
    timeout:2500,
    maxBuffer:64*1024,
    windowsHide:true,
  })
  const [countStr,wsStr,pvStr]=String(stdout||'').trim().split('\t')
  const count=Number(countStr),ws=Number(wsStr),pv=Number(pvStr)
  if(!Number.isSafeInteger(count)||count<1||!Number.isFinite(ws)||!Number.isFinite(pv))return null
  return {
    processes:count,
    workingSetBytes:ws,
    privateBytes:pv,
    privateWorkingSetBytes:null,
  }
}

async function samplePosixProcessTree(rootPid){
  const {stdout}=await runExec('ps',['-axo','pid=,ppid=,rss='],{
    timeout:1800,
    maxBuffer:256*1024,
  })
  const byParent=new Map()
  const rssByPid=new Map()
  for(const raw of String(stdout||'').split(/\r?\n/)){
    const parts=raw.trim().split(/\s+/)
    if(parts.length<3)continue
    const pid=Number(parts[0]),ppid=Number(parts[1]),rssKb=Number(parts[2])
    if(!Number.isSafeInteger(pid)||pid<1||!Number.isSafeInteger(ppid)||!Number.isFinite(rssKb))continue
    rssByPid.set(pid,Math.max(0,rssKb)*1024)
    if(!byParent.has(ppid))byParent.set(ppid,[])
    byParent.get(ppid).push(pid)
  }
  if(!rssByPid.has(rootPid))return null
  const visited=new Set([rootPid])
  const queue=[rootPid]
  let workingSetBytes=0
  while(queue.length&&visited.size<=256){
    const cur=queue.shift()
    workingSetBytes+=rssByPid.get(cur)||0
    for(const child of byParent.get(cur)||[]){
      if(!visited.has(child)){
        visited.add(child)
        queue.push(child)
      }
    }
  }
  return {
    processes:visited.size,
    workingSetBytes,
    privateBytes:workingSetBytes,
    privateWorkingSetBytes:null,
  }
}

async function sampleOsProcessTree(rootPid=process.pid){
  const now=performance.now()
  if(cachedTree&&now-cachedTree.at<CACHE_TTL_MS)return cachedTree.value
  if(inflightTree)return inflightTree
  inflightTree=(async()=>{
    try{
      const measured=process.platform==='win32'
        ?await sampleWindowsProcessTree(rootPid)
        :await samplePosixProcessTree(rootPid)
      if(measured){
        cachedTree={at:performance.now(),value:measured}
      }
      return measured
    }catch{
      return null
    }finally{
      inflightTree=null
    }
  })()
  return inflightTree
}

export async function platformInfo(page,directory,app,{readResourceSnapshot=null}={}){
  if(page==='storage'){
    const disk=await statfs(directory)
    return {directory,totalBytes:disk.bsize*disk.blocks,availableBytes:disk.bsize*disk.bavail}
  }
  if(typeof readResourceSnapshot==='function'){
    try{
      const snap=await readResourceSnapshot()
      const summary=snap?.processes?summarizeProcessRows(snap.processes):null
      if(summary)return summary
    }catch{}
  }
  const osTree=await sampleOsProcessTree(process.pid)
  if(osTree){
    const electronFallback=fallbackElectronMetrics(app)
    if(osTree.processes>=electronFallback.processes)return osTree
  }
  return fallbackElectronMetrics(app)
}
