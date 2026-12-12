import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,rm,stat,unlink} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {gitText} from './index.mjs'

const execFileAsync=promisify(execFile)

const FIELD_SEP='\u001f'
const RECORD_SEP='\u001e'
const CONFLICT_CODES=new Set(['DD','AU','UD','UA','DU','AA','UU'])
const MAX_DIFF_CHARS=200_000
const MAX_DIFF_LINES=1500

/**
 * Strict relative path validator ported from `F:\Trae AI\agent\apps\desktop\src\main\git-dto.ts`.
 * Prevents option injection (`-foo`), path traversal (`..`), drive-letter jumps (`C:`), and NUL bytes.
 */
export function validRelativeGitPath(relPath){
  if(typeof relPath!=='string'||!relPath||relPath.length>2048)return false
  if(relPath.startsWith('/')||relPath.startsWith('\\')||relPath.startsWith('-'))return false
  if(relPath.includes(':')||relPath.includes('\0')||relPath.includes('\r')||relPath.includes('\n'))return false
  const norm=relPath.replace(/\\/g,'/')
  const parts=norm.split('/')
  if(parts.some(seg=>!seg||seg==='.'||seg==='..'))return false
  return true
}

export function validBranchName(name){
  if(typeof name!=='string')return false
  const s=name.trim()
  if(!s||s.length>160||s.startsWith('-')||s.startsWith('.')||s.endsWith('.')||s.endsWith('.lock')||s.endsWith('/'))return false
  if(/[\0-\x20~^:?*\[\\]|@{|\.\.|\/\//.test(s))return false
  return true
}

/**
 * Parses `git status --porcelain=v1 -z -uall` output into dual-scope `{ conflicts, staged, worktree }`
 * entries (ported from `F:\Trae AI\InkNexus 17°\packages\ide\src\renderer\src\components\Git\GitPanel.tsx`
 * with exact `XY NEW_PATH\0OLD_PATH\0` rename/copy token ordering).
 */
export function parsePorcelainStatusZ(rawBufferOrStr){
  const text=typeof rawBufferOrStr==='string'?rawBufferOrStr:Buffer.from(rawBufferOrStr||'').toString('utf8')
  const tokens=text.split('\0')
  const rawEntries=[]
  for(let i=0;i<tokens.length;i++){
    const entry=tokens[i]
    if(!entry||entry.length<4)continue
    const xy=entry.slice(0,2)
    const currentPath=entry.slice(3)
    let originalPath=''
    if((xy[0]==='R'||xy[0]==='C'||xy[1]==='R'||xy[1]==='C')&&i+1<tokens.length){
      originalPath=tokens[i+1]||''
      i+=1
    }
    rawEntries.push({xy,path:currentPath,originalPath})
  }

  const conflicts=[]
  const staged=[]
  const worktree=[]

  for(const item of rawEntries){
    const {xy,path,originalPath}=item
    if(CONFLICT_CODES.has(xy)){
      conflicts.push({
        path,
        originalPath,
        code:xy,
        scope:'conflict',
      })
      continue
    }
    if(xy==='??'){
      worktree.push({
        path,
        originalPath:'',
        code:'U',
        xy,
        scope:'worktree',
        untracked:true,
      })
      continue
    }
    const indexCode=xy[0]
    const wtCode=xy[1]
    if(indexCode&&indexCode!==' '&&indexCode!=='?'){
      staged.push({
        path,
        originalPath,
        code:indexCode,
        xy,
        scope:'staged',
      })
    }
    if(wtCode&&wtCode!==' '&&wtCode!=='?'){
      worktree.push({
        path,
        originalPath,
        code:wtCode,
        xy,
        scope:'worktree',
        untracked:false,
      })
    }
  }

  return {
    conflicts,
    staged,
    worktree,
    isClean:conflicts.length===0&&staged.length===0&&worktree.length===0,
  }
}

/**
 * Bounded Unified Diff parser ported from `claudecodeui` `GitDiffViewer.tsx`.
 */
export function parseUnifiedDiff(rawDiffText){
  const full=String(rawDiffText||'')
  if(!full.trim()){
    return {binary:false,empty:true,truncated:false,hunks:[],maxLines:MAX_DIFF_LINES}
  }
  if(/^Binary files .* differ$/m.test(full)||/^GIT binary patch$/m.test(full)){
    return {binary:true,empty:false,truncated:false,hunks:[],maxLines:MAX_DIFF_LINES}
  }
  const clippedChar=full.length>MAX_DIFF_CHARS?full.slice(0,MAX_DIFF_CHARS):full
  const allLines=clippedChar.split(/\r?\n/)
  const truncated=full.length>MAX_DIFF_CHARS||allLines.length>MAX_DIFF_LINES
  const lines=allLines.slice(0,MAX_DIFF_LINES)

  const hunks=[]
  let currentHunk=null
  let oldLine=0
  let newLine=0

  for(const line of lines){
    if(line.startsWith('diff --git ')||line.startsWith('index ')||line.startsWith('--- ')||line.startsWith('+++ ')||
       line.startsWith('new file mode')||line.startsWith('deleted file mode')||line.startsWith('similarity index')||
       line.startsWith('rename from ')||line.startsWith('rename to ')){
      continue
    }
    const m=/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/.exec(line)
    if(m){
      oldLine=Number(m[1])
      newLine=Number(m[3])
      currentHunk={
        header:line,
        context:(m[5]||'').trim(),
        rows:[],
      }
      hunks.push(currentHunk)
      continue
    }
    if(!currentHunk)continue
    if(line.startsWith('+')){
      currentHunk.rows.push({type:'add',oldNo:null,newNo:newLine++,text:line.slice(1)})
    }else if(line.startsWith('-')){
      currentHunk.rows.push({type:'del',oldNo:oldLine++,newNo:null,text:line.slice(1)})
    }else if(line.startsWith('\\')){
      currentHunk.rows.push({type:'meta',oldNo:null,newNo:null,text:line})
    }else{
      currentHunk.rows.push({type:'ctx',oldNo:oldLine++,newNo:newLine++,text:line.startsWith(' ')?line.slice(1):line})
    }
  }

  return {
    binary:false,
    empty:hunks.length===0,
    truncated,
    hunks,
    maxLines:MAX_DIFF_LINES,
  }
}

/**
 * DAG Commit Graph Lane Assignment & Cubic Bézier Edge Router ported directly from
 * `F:\Trae AI\InkNexus 17°\packages\ide\src\renderer\src\components\Git\GitGraphDialog.tsx` (lines 140–264).
 */
export function computeCommitGraphLayout(commits=[],{
  mainBranchHead='',
  rowHeight=54,
  laneGap=22,
  leftPadding=24,
  topPadding=28,
}={}){
  const list=Array.isArray(commits)?commits:[]
  const commitMap=new Map(list.map(c=>[c.hash,c]))

  // 1. Mainline first-parent walk
  const mainlineHashes=new Set()
  let walkHash=mainBranchHead&&commitMap.has(mainBranchHead)?mainBranchHead:(list[0]?.hash||'')
  while(walkHash&&!mainlineHashes.has(walkHash)){
    mainlineHashes.add(walkHash)
    const node=commitMap.get(walkHash)
    walkHash=node?.parents?.[0]&&commitMap.has(node.parents[0])?node.parents[0]:''
  }

  // 2. Active topological lane allocation
  const activeLanes=[]
  const assignLane=hash=>{
    const existing=activeLanes.indexOf(hash)
    if(existing!==-1)return existing
    const free=activeLanes.indexOf(null)
    if(free!==-1){
      activeLanes[free]=hash
      return free
    }
    activeLanes.push(hash)
    return activeLanes.length-1
  }

  const nodes=[]
  const nodeByHash=new Map()
  let maxLane=0

  list.forEach((commit,row)=>{
    const lane=assignLane(commit.hash)
    activeLanes[lane]=null
    if(lane>maxLane)maxLane=lane

    const knownParents=(commit.parents||[]).filter(p=>commitMap.has(p))
    if(knownParents[0]){
      activeLanes[lane]=knownParents[0]
    }
    for(const mergeParent of knownParents.slice(1)){
      const mpLane=assignLane(mergeParent)
      if(mpLane>maxLane)maxLane=mpLane
    }
    while(activeLanes.length>0&&activeLanes[activeLanes.length-1]===null){
      activeLanes.pop()
    }

    const x=leftPadding+lane*laneGap
    const y=topPadding+row*rowHeight
    const isMainline=mainlineHashes.has(commit.hash)
    const positioned={
      ...commit,
      row,
      lane,
      x,
      y,
      isMainline,
      isMerge:(commit.parents?.length||0)>1,
    }
    nodes.push(positioned)
    nodeByHash.set(commit.hash,positioned)
  })

  // 3. Cubic Bézier edge routing
  const edges=[]
  for(const node of nodes){
    ;(node.parents||[]).forEach((parentHash,pIdx)=>{
      const target=nodeByHash.get(parentHash)
      if(!target)return
      const isMainline=pIdx===0&&node.isMainline&&target.isMainline
      const controlY=node.y+(target.y-node.y)*0.48
      const d=`M ${node.x} ${node.y} C ${node.x} ${controlY}, ${target.x} ${controlY}, ${target.x} ${target.y}`
      edges.push({
        from:node.hash,
        to:parentHash,
        fromLane:node.lane,
        toLane:target.lane,
        fromX:node.x,
        fromY:node.y,
        toX:target.x,
        toY:target.y,
        d,
        isMainline,
      })
    })
  }

  const laneCount=nodes.length>0?maxLane+1:0
  const svgWidth=Math.max(68,leftPadding*2+Math.max(0,laneCount-1)*laneGap)
  const svgHeight=nodes.length>0?topPadding*2+(nodes.length-1)*rowHeight:60

  return {
    nodes,
    edges,
    laneCount,
    svgWidth,
    svgHeight,
    rowHeight,
  }
}

export class GitRepositoryService {
  #runGitFn
  #ceilingDir

  /**
   * @param {{ ceilingDir?: string, runGit?: (opts: { args: string[], cwd: string, timeoutMs?: number, allowNonZero?: boolean }) => Promise<{ exitCode: number, stdout: string, stderr: string, gitPath?: string, source?: string, version?: string }> }} opts
   */
  constructor({runGit=null,ceilingDir=''}={}){
    this.#ceilingDir=ceilingDir?resolve(ceilingDir):''
    this.#runGitFn=runGit||this.#defaultRunGit.bind(this)
  }

  async #defaultRunGit({args,cwd,timeoutMs=25_000,allowNonZero=false}){
    const cleanEnv={
      ...process.env,
      GIT_TERMINAL_PROMPT:'0',
      GCM_INTERACTIVE:'never',
      LC_ALL:'C.UTF-8',
      ...(this.#ceilingDir?{GIT_CEILING_DIRECTORIES:this.#ceilingDir}:{}),
    }
    delete cleanEnv.ELECTRON_RUN_AS_NODE
    const fullArgs=['-c','core.quotepath=false','--no-optional-locks',...args]
    try{
      const {stdout,stderr}=await execFileAsync('git',fullArgs,{
        cwd,
        timeout:timeoutMs,
        maxBuffer:4*1024*1024,
        windowsHide:true,
        env:cleanEnv,
      })
      return {exitCode:0,stdout:String(stdout||''),stderr:String(stderr||''),source:'system'}
    }catch(err){
      const code=Number.isInteger(err?.code)?err.code:1
      if(allowNonZero){
        return {exitCode:code,stdout:String(err?.stdout||''),stderr:String(err?.stderr||err?.message||''),source:'system'}
      }
      throw Object.assign(Error(String(err?.stderr||err?.message||err).trim()),{code:'git_exec_failed',exitCode:code})
    }
  }

  async inspectRepo(dirPath){
    const target=resolve(String(dirPath||'').trim())
    if(!existsSync(target)){
      return {exists:false,isGitRepo:false,path:target}
    }
    const probe=await this.#runGitFn({
      cwd:target,
      args:['rev-parse','--show-toplevel'],
      allowNonZero:true,
    })
    if(probe.exitCode!==0||!probe.stdout.trim()){
      return {exists:true,isGitRepo:false,path:target}
    }
    const repoRoot=resolve(probe.stdout.trim())

    // Unborn-safe current branch detection (`claudecodeui` pattern)
    let currentBranch=''
    let detachedHead=''
    const sym=await this.#runGitFn({cwd:repoRoot,args:['symbolic-ref','--short','HEAD'],allowNonZero:true})
    if(sym.exitCode===0&&sym.stdout.trim()){
      currentBranch=sym.stdout.trim()
    }else{
      const sha=await this.#runGitFn({cwd:repoRoot,args:['rev-parse','--short','HEAD'],allowNonZero:true})
      detachedHead=sha.exitCode===0?sha.stdout.trim():''
    }

    // Ahead / Behind & Remote check
    let upstream=''
    let ahead=0
    let behind=0
    const upRes=await this.#runGitFn({cwd:repoRoot,args:['rev-parse','--abbrev-ref','@{upstream}'],allowNonZero:true})
    if(upRes.exitCode===0&&upRes.stdout.trim()){
      upstream=upRes.stdout.trim()
      const lr=await this.#runGitFn({cwd:repoRoot,args:['rev-list','--left-right','--count',`${upstream}...HEAD`],allowNonZero:true})
      if(lr.exitCode===0){
        const parts=lr.stdout.trim().split(/\s+/)
        behind=Number(parts[0])||0
        ahead=Number(parts[1])||0
      }
    }
    const remRes=await this.#runGitFn({cwd:repoRoot,args:['remote'],allowNonZero:true})
    const remotes=remRes.exitCode===0?remRes.stdout.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[]

    // Status porcelain -z
    const statusRes=await this.#runGitFn({
      cwd:repoRoot,
      args:['status','--porcelain=v1','-z','-uall','--','.'],
    })
    const status=parsePorcelainStatusZ(statusRes.stdout)

    return {
      exists:true,
      isGitRepo:true,
      path:target,
      repoRoot,
      repoName:basename(repoRoot),
      currentBranch,
      detachedHead,
      upstream,
      ahead,
      behind,
      hasRemote:remotes.length>0,
      remotes,
      status,
    }
  }

  async initRepo(dirPath){
    const target=resolve(String(dirPath||'').trim())
    await mkdir(target,{recursive:true})
    await this.#runGitFn({cwd:target,args:['init']})
    return this.inspectRepo(target)
  }

  #assertSafePaths(paths){
    const list=Array.isArray(paths)?paths:[paths]
    if(!list.length||list.some(p=>!validRelativeGitPath(p))){
      throw Error(gitText('err.invalidPath'))
    }
    return list
  }

  async stageFiles(repoRoot,paths){
    const safe=this.#assertSafePaths(paths)
    await this.#runGitFn({cwd:repoRoot,args:['add','--',...safe]})
    return this.inspectRepo(repoRoot)
  }

  async stageAll(repoRoot){
    await this.#runGitFn({cwd:repoRoot,args:['add','-A','--','.']})
    return this.inspectRepo(repoRoot)
  }

  async unstageFiles(repoRoot,paths){
    const safe=this.#assertSafePaths(paths)
    const headProbe=await this.#runGitFn({cwd:repoRoot,args:['rev-parse','--verify','HEAD'],allowNonZero:true})
    if(headProbe.exitCode===0){
      await this.#runGitFn({cwd:repoRoot,args:['restore','--staged','--',...safe]})
    }else{
      await this.#runGitFn({cwd:repoRoot,args:['rm','--cached','-r','--',...safe]})
    }
    return this.inspectRepo(repoRoot)
  }

  async unstageAll(repoRoot){
    const headProbe=await this.#runGitFn({cwd:repoRoot,args:['rev-parse','--verify','HEAD'],allowNonZero:true})
    if(headProbe.exitCode===0){
      await this.#runGitFn({cwd:repoRoot,args:['restore','--staged','--','.']})
    }else{
      await this.#runGitFn({cwd:repoRoot,args:['rm','--cached','-r','--','.'],allowNonZero:true})
    }
    return this.inspectRepo(repoRoot)
  }

  async discardFile(repoRoot,{path,untracked=false}={}){
    if(!validRelativeGitPath(path))throw Error(gitText('err.invalidPath'))
    const rootResolved=resolve(repoRoot)
    const fullTarget=resolve(rootResolved,path)
    if(!fullTarget.startsWith(rootResolved)){
      throw Error(gitText('err.invalidPath'))
    }
    if(untracked){
      const st=await stat(fullTarget).catch(()=>null)
      if(st?.isDirectory())await rm(fullTarget,{recursive:true,force:true})
      else if(st)await unlink(fullTarget).catch(()=>{})
    }else{
      await this.#runGitFn({cwd:rootResolved,args:['checkout','--',path]})
    }
    return this.inspectRepo(rootResolved)
  }

  async getFileDiff(repoRoot,{path,scope='worktree',untracked=false}={}){
    if(!validRelativeGitPath(path))throw Error(gitText('err.invalidPath'))
    let raw=''
    if(scope==='staged'){
      const headProbe=await this.#runGitFn({cwd:repoRoot,args:['rev-parse','--verify','HEAD'],allowNonZero:true})
      const args=headProbe.exitCode===0
        ?['diff','--cached','--unified=3','--',path]
        :['diff','--cached','--unified=3','--',path]
      const res=await this.#runGitFn({cwd:repoRoot,args,allowNonZero:true})
      raw=res.stdout
    }else if(untracked){
      const res=await this.#runGitFn({
        cwd:repoRoot,
        args:['diff','--no-index','--unified=3','--','/dev/null',path],
        allowNonZero:true,
      })
      raw=res.stdout
    }else{
      const res=await this.#runGitFn({cwd:repoRoot,args:['diff','--unified=3','--',path],allowNonZero:true})
      raw=res.stdout
    }
    return {
      path,
      scope,
      ...parseUnifiedDiff(raw),
    }
  }

  async commit(repoRoot,{message,amend=false}={}){
    const msg=String(message||'').trim()
    if(!msg)throw Error(gitText('err.commitEmpty'))
    const args=['commit','-m',msg,...(amend?['--amend']:[])]
    const res=await this.#runGitFn({cwd:repoRoot,args})
    const firstLine=msg.split(/\r?\n/)[0].slice(0,72)
    return {
      summary:firstLine,
      output:res.stdout.trim(),
      repo:await this.inspectRepo(repoRoot),
    }
  }

  async getCommitGraph(repoRoot,{limit=120}={}){
    const maxCount=Math.max(10,Math.min(300,Number(limit)||120))
    const headProbe=await this.#runGitFn({cwd:repoRoot,args:['rev-parse','--verify','HEAD'],allowNonZero:true})
    if(headProbe.exitCode!==0){
      return {commits:[],layout:computeCommitGraphLayout([]),mainBranchHead:''}
    }

    const [refsRes,logRes,headHashRes]=await Promise.all([
      this.#runGitFn({
        cwd:repoRoot,
        args:['for-each-ref','--format=%(objectname)\t%(refname)\t%(refname:short)','refs/heads','refs/remotes','refs/tags'],
        allowNonZero:true,
      }),
      this.#runGitFn({
        cwd:repoRoot,
        args:['log','--all','--topo-order',`-n${maxCount}`,`--format=%H${FIELD_SEP}%h${FIELD_SEP}%P${FIELD_SEP}%s${FIELD_SEP}%an${FIELD_SEP}%at${RECORD_SEP}`],
      }),
      this.#runGitFn({cwd:repoRoot,args:['rev-parse','HEAD'],allowNonZero:true}),
    ])

    const headHash=headHashRes.stdout.trim()
    const refsByHash=new Map()
    let mainBranchHead=''
    for(const line of refsRes.stdout.split(/\r?\n/)){
      if(!line.trim())continue
      const [hash,fullName,shortName]=line.split('\t')
      if(!hash||!fullName||fullName.endsWith('/HEAD'))continue
      const kind=fullName.startsWith('refs/tags/')?'tag':(fullName.startsWith('refs/remotes/')?'remote':'head')
      const isMain=kind==='head'&&(shortName==='main'||shortName==='master')
      if(isMain&&!mainBranchHead)mainBranchHead=hash
      const arr=refsByHash.get(hash)||[]
      arr.push({
        name:shortName||fullName,
        fullName,
        kind,
        isMain,
        isHead:hash===headHash&&kind==='head',
      })
      refsByHash.set(hash,arr)
    }
    if(!mainBranchHead)mainBranchHead=headHash

    const commits=[]
    for(const rec of logRes.stdout.split(RECORD_SEP)){
      const clean=rec.trim()
      if(!clean)continue
      const [hash,shortHash,parentsStr,subject,author,tsStr]=clean.split(FIELD_SEP)
      if(!hash)continue
      const ts=Number(tsStr)||0
      commits.push({
        hash,
        shortHash:shortHash||hash.slice(0,7),
        parents:parentsStr?parentsStr.split(/\s+/).filter(Boolean):[],
        subject:subject||'',
        author:author||'',
        timestamp:ts,
        dateIso:ts?new Date(ts*1000).toISOString():'',
        refs:refsByHash.get(hash)||[],
      })
    }

    const layout=computeCommitGraphLayout(commits,{mainBranchHead})
    return {commits,layout,mainBranchHead}
  }

  async getCommitDetail(repoRoot,{hash}={}){
    if(!/^[0-9a-f]{7,64}$/i.test(String(hash||'')))throw Error('invalid commit hash')
    const [metaRes,filesRes,statRes]=await Promise.all([
      this.#runGitFn({
        cwd:repoRoot,
        args:['show','-s',`--format=%H${FIELD_SEP}%h${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%at${FIELD_SEP}%s${FIELD_SEP}%b`,hash],
      }),
      this.#runGitFn({
        cwd:repoRoot,
        args:['show','--format=','--name-status','--find-renames',hash],
      }),
      this.#runGitFn({
        cwd:repoRoot,
        args:['show','--format=','--numstat',hash],
      }),
    ])

    const [fullHash,shortHash,parentsStr,author,authorEmail,tsStr,subject,body]=metaRes.stdout.split(FIELD_SEP)
    const files=[]
    for(const line of filesRes.stdout.split(/\r?\n/)){
      if(!line.trim())continue
      const parts=line.split('\t')
      const status=parts[0]||''
      if(status.startsWith('R')||status.startsWith('C')){
        files.push({status:status[0],originalPath:parts[1]||'',path:parts[2]||parts[1]||''})
      }else{
        files.push({status:status[0]||'M',path:parts[1]||''})
      }
    }

    let additions=0
    let deletions=0
    for(const line of statRes.stdout.split(/\r?\n/)){
      if(!line.trim())continue
      const [a,d]=line.split('\t')
      if(a!=='-')additions+=Number(a)||0
      if(d!=='-')deletions+=Number(d)||0
    }

    const ts=Number(tsStr)||0
    return {
      hash:fullHash?.trim()||hash,
      shortHash:shortHash?.trim()||hash.slice(0,7),
      parents:(parentsStr||'').trim().split(/\s+/).filter(Boolean),
      author:(author||'').trim(),
      authorEmail:(authorEmail||'').trim(),
      timestamp:ts,
      dateIso:ts?new Date(ts*1000).toISOString():'',
      subject:(subject||'').trim(),
      body:(body||'').trim(),
      stats:{files:files.length,additions,deletions},
      files,
    }
  }

  async listBranchesAndWorktrees(repoRoot){
    const [brRes,wtRes,stashRes]=await Promise.all([
      this.#runGitFn({
        cwd:repoRoot,
        args:['for-each-ref','--format=%(refname)\t%(refname:short)\t%(upstream:short)\t%(HEAD)','refs/heads','refs/remotes'],
        allowNonZero:true,
      }),
      this.#runGitFn({cwd:repoRoot,args:['worktree','list','--porcelain'],allowNonZero:true}),
      this.#runGitFn({cwd:repoRoot,args:['stash','list',`--format=%gd${FIELD_SEP}%gs${FIELD_SEP}%cr`],allowNonZero:true}),
    ])

    const localBranches=[]
    const remoteBranches=[]
    for(const line of brRes.stdout.split(/\r?\n/)){
      if(!line.trim())continue
      const [full,short,upstream,headFlag]=line.split('\t')
      if(!full||full.endsWith('/HEAD'))continue
      if(full.startsWith('refs/heads/')){
        localBranches.push({name:short,upstream:upstream||'',current:headFlag==='*'})
      }else if(full.startsWith('refs/remotes/')){
        remoteBranches.push({name:short})
      }
    }

    const worktrees=[]
    let cur=null
    for(const line of wtRes.stdout.split(/\r?\n/)){
      if(line.startsWith('worktree ')){
        if(cur)worktrees.push(cur)
        cur={path:line.slice('worktree '.length).trim(),head:'',branch:'',primary:worktrees.length===0}
      }else if(cur&&line.startsWith('HEAD ')){
        cur.head=line.slice('HEAD '.length).trim().slice(0,8)
      }else if(cur&&line.startsWith('branch ')){
        cur.branch=line.slice('branch '.length).trim().replace(/^refs\/heads\//,'')
      }
    }
    if(cur)worktrees.push(cur)

    const stashes=[]
    for(const line of stashRes.stdout.split(/\r?\n/)){
      if(!line.trim())continue
      const [ref,message,relTime]=line.split(FIELD_SEP)
      if(ref)stashes.push({ref,message:message||'',relTime:relTime||''})
    }

    return {localBranches,remoteBranches,worktrees,stashes}
  }

  async checkoutBranch(repoRoot,{name,create=false}={}){
    if(!validBranchName(name))throw Error(gitText('err.invalidBranch'))
    const args=create?['checkout','-b',name.trim()]:['checkout',name.trim()]
    await this.#runGitFn({cwd:repoRoot,args})
    return this.inspectRepo(repoRoot)
  }

  async createWorktree(repoRoot,{branch}={}){
    if(!validBranchName(branch))throw Error(gitText('err.invalidBranch'))
    const cleanBranch=branch.trim()
    const slug=cleanBranch.replace(/[^A-Za-z0-9._-]/g,'-')
    const parentDir=join(dirname(resolve(repoRoot)),`${basename(resolve(repoRoot))}-worktrees`)
    await mkdir(parentDir,{recursive:true})
    const targetPath=join(parentDir,slug)
    // Apply 17 Desktop LFS smudge bypass guard so Windows worktree creation never fails when sh/lfs is absent
    await this.#runGitFn({
      cwd:repoRoot,
      args:[
        '-c','filter.lfs.process=',
        '-c','filter.lfs.smudge=',
        '-c','filter.lfs.required=false',
        'worktree','add','-b',cleanBranch,targetPath,
      ],
    })
    return {worktreePath:targetPath,branch:cleanBranch}
  }

  async removeWorktree(repoRoot,{worktreePath}={}){
    const target=resolve(String(worktreePath||'').trim())
    await this.#runGitFn({cwd:repoRoot,args:['worktree','remove','--force',target]})
    return {removed:target}
  }

  async pushStash(repoRoot,{message=''}={}){
    const msg=String(message||'').trim()
    const args=msg?['stash','push','-u','-m',msg]:['stash','push','-u']
    await this.#runGitFn({cwd:repoRoot,args})
    return this.inspectRepo(repoRoot)
  }

  async popStash(repoRoot,{ref='stash@{0}'}={}){
    if(!/^stash@\{\d+\}$/.test(String(ref||'')))throw Error('invalid stash ref')
    await this.#runGitFn({cwd:repoRoot,args:['stash','pop',ref]})
    return this.inspectRepo(repoRoot)
  }

  async syncRemote(repoRoot,{action='fetch'}={}){
    if(action==='fetch'){
      await this.#runGitFn({cwd:repoRoot,args:['fetch','--prune'],timeoutMs:60_000})
    }else if(action==='pull'){
      await this.#runGitFn({cwd:repoRoot,args:['pull','--ff-only'],timeoutMs:60_000})
    }else if(action==='push'){
      const pushRes=await this.#runGitFn({cwd:repoRoot,args:['push'],timeoutMs:60_000,allowNonZero:true})
      if(pushRes.exitCode!==0){
        if(/no upstream|has no upstream branch/i.test(pushRes.stderr)){
          const sym=await this.#runGitFn({cwd:repoRoot,args:['symbolic-ref','--short','HEAD']})
          const br=sym.stdout.trim()
          await this.#runGitFn({cwd:repoRoot,args:['push','-u','origin',br],timeoutMs:60_000})
        }else{
          throw Error(pushRes.stderr.trim()||'git push failed')
        }
      }
    }else{
      throw Error(`unsupported sync action: ${action}`)
    }
    return this.inspectRepo(repoRoot)
  }
}
