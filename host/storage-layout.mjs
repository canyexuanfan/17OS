import {createHash,randomUUID} from 'node:crypto'
import {lstat,mkdir,open,opendir,readFile,realpath,rename,rmdir,statfs,unlink,writeFile} from 'node:fs/promises'
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path'

const roots=['desktop','desktop-profiles','plugin-control','plugin-data']
const marker='.17os-flat-v1'
const same=(a,b)=>relative(a,b)===''
const inside=(a,b)=>{const r=relative(a,b);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep)}
const fail=msg=>{throw Error(msg)}
const info=p=>lstat(p).catch(e=>{if(e.code!=='ENOENT')throw e})
async function directory(p,create=false){
  if(create)await mkdir(p,{recursive:true})
  const s=await info(p)
  if(!s?.isDirectory()||s.isSymbolicLink()||!same(p,await realpath(p)))fail('目录不可用或已重定向')
}
async function text(p,limit=1024){
  const s=await info(p)
  if(!s)return ''
  if(!s.isFile()||s.nlink!==1||s.size>limit)fail('存储位置记录无效')
  return (await readFile(p,'utf8')).replace(/^\uFEFF/,'').trim()
}
async function atomic(p,data){
  const tmp=p+'.'+randomUUID()+'.tmp'
  await writeFile(tmp,data,{flag:'wx',mode:0o600,flush:true})
  try{await rename(tmp,p)}finally{await unlink(tmp).catch(()=>{})}
}
async function present(root){
  for(const name of roots)if(await info(join(root,name)))return true
  return false
}

// The old parent contains profiles. Keep named siblings intact. A rename interrupted
// between the two steps is recoverable without guessing which files belong together.
async function flatten(base){
  const desktop=join(base,'desktop'),other=join(base,'desktop-profiles'),child=join(other,'desktop')
  if(await info(desktop)){
    await directory(desktop)
    const tag=await text(join(desktop,marker))
    if(tag==='v1'){
      if(await info(join(desktop,'desktop'))||await info(child))fail('检测到两套桌面数据，已停止合并')
      return
    }
    if(tag||await info(other))fail('配置目录冲突，原数据已保留')
    if(await info(join(desktop,'desktop')))await directory(join(desktop,'desktop'))
    await rename(desktop,other)
  }
  if(await info(other))await directory(other)
  await directory(child,true)
  const tag=join(child,marker)
  if(await info(tag)&&await text(tag)!=='v1')fail('配置标识冲突')
  await atomic(tag,'v1\n')
  await rename(child,desktop)
  await rmdir(other).catch(e=>{if(e.code!=='ENOTEMPTY'&&e.code!=='EEXIST')throw e})
}

async function digest(path,sink){
  const handle=await open(path,'r')
  try{
    const hash=createHash('sha256')
    for await(const chunk of handle.createReadStream({autoClose:false})){
      hash.update(chunk)
      if(sink)await sink.writeFile(chunk)
    }
    return hash.digest('hex')
  }finally{await handle.close()}
}
async function copyTree(src,dst,budget,depth=0){
  if(depth>96)fail('目录层级过深')
  await directory(src)
  await mkdir(dst,{mode:0o700})
  const start=await lstat(src)
  for await(const item of await opendir(src)){
    if(++budget.total>1000000||Date.now()>budget.end)fail('迁移超过安全预算，原目录未改动')
    const a=join(src,item.name),b=join(dst,item.name),s=await lstat(a)
    if(s.isDirectory()){await copyTree(a,b,budget,depth+1);continue}
    if(!s.isFile()||s.nlink!==1)fail('发现链接或特殊文件，已停止迁移')
    if((budget.free-=s.size)<64*1024**2)fail('目标磁盘剩余空间不足')
    const out=await open(b,'wx',s.mode&0o777)
    let hash
    try{hash=await digest(a,out);await out.sync()}finally{await out.close()}
    const after=await lstat(a)
    if(s.ino!==after.ino||s.ctimeMs!==after.ctimeMs||s.size!==(await lstat(b)).size||hash!==await digest(b))fail('文件已变化或迁移校验失败')
  }
  if(start.mtimeMs!==(await lstat(src)).mtimeMs)fail('迁移期间目录发生变化')
}

export function storageLayout(home,forbidden=()=>false){
  const pointer=join(home,'storage-root.txt'),prior=join(home,'storage-prev-root.txt')
  const queue=join(home,'storage-next.json')
  function valid(p){
    if(!p||!isAbsolute(p)||!same(p,resolve(p))||p!==resolve(p)||dirname(p)===p||Buffer.byteLength(p)>1023||
      /[\0\r\n]/.test(p)||p!==p.trim()||(process.platform==='win32'&&!/^[A-Za-z]:\\/.test(p))||forbidden(p))fail('数据目录路径无效')
    return p
  }
  async function check(from,to){
    valid(from);valid(to)
    if(inside(from,to)||inside(to,from))fail('原目录和新目录不能互相包含')
    await directory(from)
    await directory(to,true)
    if(await present(to)&&await text(join(to,'.17os-retired'))!=='v1')fail('目标已有数据，请选择空目录')
  }
  async function schedule(from,to){
    await check(from,to)
    await atomic(queue,JSON.stringify({from,to}))
  }
  async function move(from,to){
    await check(from,to)
    const stage=join(to,'.17os-copy-'+randomUUID())
    await mkdir(stage,{mode:0o700})
    const disk=await statfs(to)
    const budget={total:0,end:Date.now()+3600000,free:disk.bsize*disk.bavail}
    const ready=[]
    for(const name of roots){
      if(!await info(join(from,name)))continue
      await copyTree(join(from,name),join(stage,name),budget)
      ready.push(name)
    }
    if(!ready.length)fail('原目录不可用')
    await flatten(stage)
    for(const name of ['desktop','desktop-profiles'])if(!ready.includes(name))ready.push(name)
    const backup=join(to,'.17os-backup-'+randomUUID())
    const undo=[]
    async function shift(a,b){await rename(a,b);undo.unshift([b,a])}
    try{
      if(await present(to)){
        if(await text(join(to,'.17os-retired'))!=='v1')fail('目标目录已变化')
        await mkdir(backup,{mode:0o700})
        for(const name of [...roots,'.17os-retired'])if(await info(join(to,name)))await shift(join(to,name),join(backup,name))
      }
      for(const name of ready)if(await info(join(stage,name)))await shift(join(stage,name),join(to,name))
      await atomic(pointer,to+'\n')
    }catch(e){
      for(const [a,b] of undo)await rename(a,b)
      throw e
    }
    await atomic(join(from,'.17os-retired'),'v1').catch(()=>{})
    await rmdir(stage).catch(()=>{})
  }
  async function boot(){
    await directory(home,true)
    const configured=valid(await text(pointer)||home)
    const previous=await text(prior)
    let active=configured
    // Older setup has already advanced the pointer. Reinstate the source
    // before doing any work so native control can't open an incomplete target.
    if(previous&&!same(valid(previous),configured)&&await present(previous)){
      await atomic(pointer,previous+'\n')
      active=previous
    }else if(!previous&&!same(configured,home)&&!await present(configured)&&await present(home)&&!await info(join(home,'.17os-retired'))){
      await atomic(pointer,home+'\n')
      active=home
    }
    let warning=''
    try{
      const request=await text(queue,4096)
      if(!same(active,configured)){
        await move(active,configured);active=configured
      }else if(request){
        const {from,to}=JSON.parse(request)
        if(same(active,valid(from))){await move(from,to);active=to}
        else if(!same(active,valid(to)))fail('原存储位置已变化，请重新选择')
      }
    }catch(e){warning='数据迁移未完成，已保留原位置。'+e.message}
    for(const file of [prior,queue])await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e})
    await directory(active,true)
    await flatten(active)
    return {active,warning}
  }
  return {schedule,boot,cancel:()=>unlink(queue).catch(e=>{if(e.code!=='ENOENT')throw e})}
}
