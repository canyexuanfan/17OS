const listMethod='tasks.v1.list'
const cancelMethod='tasks.v1.cancel'
const retryMethod='tasks.v1.retry'
export const taskCapabilities=Object.freeze(['service:job','service:runner'])

const identifier=/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/
const code=/^[a-z][a-z0-9_.-]{0,79}$/
const states=new Set(['queued','running','waiting_for_approval','canceling','canceled','completed','failed','unknown'])
const isId=value=>typeof value==='string'&&identifier.test(value)
const metric=value=>Number.isSafeInteger(value)&&value>=0?value:null
const error=name=>Object.assign(Error(name),{code:name})

function resolveSourceTitle(title,packageId){
  if(typeof title==='string'&&title.trim())return title.trim().slice(0,120)
  if(title&&typeof title==='object'){
    const text=title.zh??title.en
    if(typeof text==='string'&&text.trim())return text.trim().slice(0,120)
  }
  return packageId
}

function sourceRef(row,capability){
  if(!isId(row?.packageId)||!isId(row?.contributionId)||!Array.isArray(row.methods)||
    !row.methods.includes(listMethod)||!['user','workspace','session','task','run'].includes(row.scope))
    return null
  return {packageId:row.packageId,contributionId:row.contributionId,version:row.version,
    title:resolveSourceTitle(row.title,row.packageId),capability,scope:row.scope,
    actions:{cancel:row.methods.includes(cancelMethod),retry:row.methods.includes(retryMethod)}}
}

function taskRow(row,source){
  const revision=metric(row?.revision)
  if(!isId(row?.id)||!revision||!states.has(row.state)||typeof row.kind!=='string'||!code.test(row.kind))
    throw error('invalid_task_snapshot')
  const phase=row.progress?.phase
  return {id:row.id,revision,kind:row.kind,state:row.state,startedAt:metric(row.startedAt),
    finishedAt:metric(row.finishedAt),errorCode:typeof row.errorCode==='string'&&code.test(row.errorCode)?row.errorCode:null,
    progress:typeof phase==='string'&&code.test(phase)?{
      phase,bytesDone:metric(row.progress.bytesDone),bytesTotal:metric(row.progress.bytesTotal),
    }:null,
    actions:{cancel:source.actions.cancel&&row.actions?.cancel===true,retry:source.actions.retry&&row.actions?.retry===true}}
}

export class TaskSources {
  #callHost
  #listing
  constructor(callHost){this.#callHost=callHost}

  async #load(capability){
    const rows=await this.#callHost('listProviders',{capability})
    if(!Array.isArray(rows))throw error('invalid_task_sources')
    return rows.flatMap(row=>{
      const source=sourceRef(row,capability)
      return source?[source]:[]
    })
  }

  discover(){
    if(this.#listing)return this.#listing
    this.#listing=Promise.allSettled(taskCapabilities.map(capability=>this.#load(capability))).then(results=>{
      const sources=[],unavailable=[]
      for(const [index,result] of results.entries()){
        if(result.status==='fulfilled')sources.push(...result.value)
        else unavailable.push(taskCapabilities[index])
      }
      return {sources,unavailable}
    }).finally(()=>{this.#listing=null})
    return this.#listing
  }

  async #source(ref){
    if(!taskCapabilities.includes(ref?.capability)||!isId(ref?.packageId)||!isId(ref?.contributionId)||
      typeof ref.version!=='string'||ref.version.length>80)throw error('invalid_task_source')
    const rows=await this.#load(ref.capability)
    const source=rows.find(row=>row.packageId===ref.packageId&&row.contributionId===ref.contributionId)
    if(!source||source.version!==ref.version)throw error('task_source_changed')
    return source
  }

  #scope(source,scopeId){
    if(source.scope==='user'){
      if(scopeId!=null)throw error('invalid_task_scope')
      return {}
    }
    if(!isId(scopeId))throw error('task_scope_required')
    return {scopeId}
  }

  async list({source:ref,scopeId,limit=10,cursor=null}={}){
    if(!Number.isInteger(limit)||limit<1||limit>16||cursor!==null&&!isId(cursor))
      throw error('invalid_task_page')
    const source=await this.#source(ref)
    const page=await this.#callHost('callProvider',{
      capability:source.capability,packageId:source.packageId,method:listMethod,
      params:{limit,cursor,...this.#scope(source,scopeId)},
    })
    if(!Array.isArray(page?.items)||page.items.length>limit||page.nextCursor!==null&&!isId(page.nextCursor))
      throw error('invalid_task_snapshot')
    const items=page.items.map(row=>taskRow(row,source))
    if(new Set(items.map(row=>row.id)).size!==items.length)throw error('invalid_task_snapshot')
    return {source,items,nextCursor:page.nextCursor}
  }

  async act(action,{source:ref,scopeId,id,revision,token}={}){
    if(!['cancel','retry'].includes(action)||!isId(id)||!metric(revision)||!isId(token))
      throw error('invalid_task_action')
    const source=await this.#source(ref)
    if(!source.actions[action])throw error('task_action_unavailable')
    const result=await this.#callHost('callProvider',{
      capability:source.capability,packageId:source.packageId,method:action==='cancel'?cancelMethod:retryMethod,
      params:{id,revision,token,...this.#scope(source,scopeId)},
    })
    if(!isId(result?.id)||!metric(result.revision)||!states.has(result.state)||
      action==='cancel'&&(result.id!==id||result.revision<=revision))throw error('invalid_task_receipt')
    return {id:result.id,revision:result.revision,state:result.state}
  }
}
