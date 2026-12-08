import {spawn,execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync,existsSync,mkdirSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join,parse,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const extraArgs=process.argv.slice(2)
const localDist=join(root,'node_modules','electron','dist')
const localExe=join(localDist,process.platform==='win32'?'electron.exe':'electron')
const pointerFile=join(root,'.workspace','cache','fast-runtime.json')

function sha256File(filePath){
  const hash=createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex').toLowerCase()
}

function isDriveUsbOrHddWindows(driveLetter){
  if(process.platform!=='win32'||!driveLetter)return false
  try{
    const script=`$p = Get-Partition -DriveLetter '${driveLetter}' -ErrorAction Stop; `+
      `$d = Get-PhysicalDisk | Where-Object { $_.DeviceId -eq $p.DiskNumber } | Select-Object -First 1; `+
      `Write-Output "$($d.BusType)|$($d.MediaType)"`
    const out=execFileSync('powershell.exe',['-NoProfile','-Command',script],{
      encoding:'utf8',
      stdio:['ignore','pipe','ignore'],
      timeout:4000,
      windowsHide:true,
    }).trim()
    return /USB|HDD/i.test(out)
  }catch{
    return false
  }
}

function findFastDataCacheBase(workspaceDrive){
  if(process.env.S17_RUNTIME_CACHE_DIR){
    return resolve(process.env.S17_RUNTIME_CACHE_DIR)
  }
  if(process.platform!=='win32')return null
  for(const candidate of ['F','D','E']){
    if(candidate.toUpperCase()===workspaceDrive.toUpperCase())continue
    if(!existsSync(`${candidate}:\\`))continue
    if(isDriveUsbOrHddWindows(candidate))continue
    if(candidate==='F'&&existsSync('F:\\zcode\\workspace\\default')){
      return 'F:\\zcode\\workspace\\default\\17os-runtime-cache'
    }
    return `${candidate}:\\17os-runtime-cache`
  }
  return null
}

function saveFastPointer(data){
  try{
    mkdirSync(dirname(pointerFile),{recursive:true})
    writeFileSync(pointerFile,JSON.stringify(data,null,2)+'\n')
  }catch{}
}

function resolveFastElectronExecutable(){
  if(!existsSync(localExe))throw Error(`Electron runtime not found: ${localExe} (run npm install first)`)
  if(process.platform!=='win32')return localExe

  const electronPkg=JSON.parse(readFileSync(join(root,'node_modules','electron','package.json'),'utf8'))

  // O(1) sub-millisecond fast path on warm boots (no PowerShell subprocess, no USB binary read)
  if(existsSync(pointerFile)){
    try{
      const ptr=JSON.parse(readFileSync(pointerFile,'utf8'))
      if(ptr.version===electronPkg.version&&typeof ptr.cachedExe==='string'&&existsSync(ptr.cachedExe)){
        const cachedStat=statSync(ptr.cachedExe)
        if(cachedStat.size===ptr.exeBytes)return ptr.cachedExe
      }
    }catch{}
  }

  const workspaceDrive=parse(root).root.replace(/[:\\/]/g,'')
  if(!isDriveUsbOrHddWindows(workspaceDrive)){
    saveFastPointer({version:electronPkg.version,cachedExe:localExe,exeBytes:statSync(localExe).size})
    return localExe
  }

  const cacheBase=findFastDataCacheBase(workspaceDrive)
  if(!cacheBase)return localExe

  const cacheDir=join(cacheBase,`electron-v${electronPkg.version}-${process.platform}-${process.arch}`)
  const cachedExe=join(cacheDir,'electron.exe')
  const markerPath=join(cacheDir,'.verified-runtime.json')
  const localStat=statSync(localExe)

  if(existsSync(cachedExe)&&existsSync(markerPath)){
    try{
      const marker=JSON.parse(readFileSync(markerPath,'utf8'))
      const cachedStat=statSync(cachedExe)
      if(marker.version===electronPkg.version&&
        marker.exeBytes===localStat.size&&
        cachedStat.size===localStat.size&&
        typeof marker.exeSha256==='string'&&marker.exeSha256.length===64){
        saveFastPointer({version:electronPkg.version,cachedExe,exeBytes:localStat.size})
        return cachedExe
      }
    }catch{}
  }

  process.stderr.write(`[17OS] 检测到工作区位于外置/机械硬盘 (${workspaceDrive}:)，正在同步 Electron 运行时至高速固态缓存 (${cacheDir})…\n`)
  const stagingDir=cacheDir+'.staging-'+process.pid
  try{
    rmSync(stagingDir,{recursive:true,force:true})
    mkdirSync(cacheBase,{recursive:true})
    cpSync(localDist,stagingDir,{recursive:true,force:true})
    const expectedHash=sha256File(localExe)
    const stagedExe=join(stagingDir,'electron.exe')
    const actualHash=sha256File(stagedExe)
    if(actualHash!==expectedHash)throw Error('cached Electron SHA-256 mismatch')
    writeFileSync(join(stagingDir,'.verified-runtime.json'),JSON.stringify({
      version:electronPkg.version,
      exeBytes:localStat.size,
      exeSha256:actualHash,
      syncedAt:new Date().toISOString(),
    },null,2)+'\n')
    rmSync(cacheDir,{recursive:true,force:true})
    renameSync(stagingDir,cacheDir)
    saveFastPointer({version:electronPkg.version,cachedExe,exeBytes:localStat.size})
    return cachedExe
  }catch{
    try{rmSync(stagingDir,{recursive:true,force:true})}catch{}
    return localExe
  }
}

if(extraArgs.includes('--warm-only')){
  const t0=performance.now()
  const exe=resolveFastElectronExecutable()
  const ms=Math.round((performance.now()-t0)*100)/100
  process.stdout.write(JSON.stringify({executable:exe,resolveMs:ms})+'\n')
  process.exit(0)
}

const exe=resolveFastElectronExecutable()
const child=spawn(exe,[root,...extraArgs],{
  cwd:root,
  stdio:'inherit',
  windowsHide:false,
})
child.on('exit',(code,signal)=>{
  if(signal)process.exit(1)
  process.exit(code??0)
})
