import {createInterface} from 'node:readline'
import {CONVERSATION_PACKAGE} from './contracts.mjs'
import {FileConversationPersistence} from './node-storage.mjs'
import {ConversationStore} from './store.mjs'

const dataDir=process.env.S17_PLUGIN_DATA_DIR||process.cwd()
const persistence=new FileConversationPersistence(dataDir,'conversations-v1.json')

let storePromise=null
function getStore(){
  if(!storePromise){
    storePromise=ConversationStore.open({
      persistence,
      recoverInterruptedOnBoot:true,
    })
  }
  return storePromise
}

let writeChain=Promise.resolve()
function serializeWrite(fn){
  const run=writeChain.then(fn,fn)
  writeChain=run.then(()=>{},()=>{})
  return run
}

let hostSeq=0
const hostPending=new Map()

function callHost(action,payload={}){
  const id=`conv_host_${++hostSeq}`
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{
      hostPending.delete(id)
      reject(Error(`host_call timed out (${action})`))
    },30000)
    hostPending.set(id,{
      resolve:val=>{clearTimeout(timer);resolve(val)},
      reject:err=>{clearTimeout(timer);reject(err)},
    })
    process.stdout.write(JSON.stringify({id,type:'host_call',action,payload})+'\n')
  })
}

let activeSessionsProvider=null
let externalModelCatalog=[]
let externalSelectSignal={seq:0,selectedId:''}
let backfilledSessionsPkg=''

async function discoverCapabilities(){
  const store=await getStore()
  const [agentRows,modelRows,sessionRows]=await Promise.all([
    callHost('listProviders',{capability:'provider:agent'}).catch(()=>[]),
    callHost('listProviders',{capability:'provider:model-routing'}).catch(()=>[]),
    callHost('listProviders',{capability:'provider:sessions'}).catch(()=>[]),
  ])

  // 1. Discover all enabled Replaceable Agent Core plugins (`provider:agent`)
  const adapters=[]
  for(const row of Array.isArray(agentRows)?agentRows:[]){
    if(!row?.packageId||!Array.isArray(row.methods))continue
    const hasDescribe=row.methods.includes('agent.describe')
    const hasRun=row.methods.includes('agent.runTurn')
    if(!hasRun)continue
    let meta=null
    if(hasDescribe){
      try{
        meta=await callHost('callProvider',{
          packageId:row.packageId,
          capability:'provider:agent',
          method:'agent.describe',
          params:{},
        })
      }catch{}
    }
    const hasResolve=row.methods.includes('agent.resolveApproval')
    const hasCancel=row.methods.includes('agent.cancelTurn')
    const candidateMetas=Array.isArray(meta?.agents)
      ?meta.agents.filter(item=>item&&item.ready!==false&&typeof item.agentId==='string'&&item.agentId)
      :(meta?.ready===false?[]:[meta])
    for(const item of candidateMetas){
      const agentId=typeof item?.agentId==='string'&&item.agentId?item.agentId:row.packageId
      adapters.push({
        agentId,
        packageId:row.packageId,
        title:item?.title||row.title||row.packageId,
        shortName:item?.shortName||undefined,
        description:item?.description||'',
        defaultModel:item?.defaultModel||undefined,
        models:Array.isArray(item?.models)?item.models:[],
        ...(item?.capabilities&&typeof item.capabilities==='object'?{capabilities:item.capabilities}:{}),
        ...(Array.isArray(item?.slashCommands)?{slashCommands:item.slashCommands}:{}),
        execute:async payload=>callHost('callProvider',{
          packageId:row.packageId,
          capability:'provider:agent',
          method:'agent.runTurn',
          params:{...payload,agentId},
        }),
        ...(hasResolve?{
          resolveApproval:async payload=>callHost('callProvider',{
            packageId:row.packageId,
            capability:'provider:agent',
            method:'agent.resolveApproval',
            params:{...payload,agentId},
          }),
        }:{}),
        ...(hasCancel?{
          cancel:async payload=>callHost('callProvider',{
            packageId:row.packageId,
            capability:'provider:agent',
            method:'agent.cancelTurn',
            params:{...payload,agentId},
          }),
        }:{}),
      })
    }
  }
  store.replaceAgentAdapters(adapters)

  // 2. Discover optional `provider:model-routing` (`shiqi.models`, `cc-switch`-style pool)
  const extModels=[]
  for(const row of Array.isArray(modelRows)?modelRows:[]){
    if(!row?.packageId||!Array.isArray(row.methods)||!row.methods.includes('models.list'))continue
    try{
      const res=await callHost('callProvider',{
        packageId:row.packageId,
        capability:'provider:model-routing',
        method:'models.list',
        params:{},
      })
      if(Array.isArray(res?.models)){
        for(const m of res.models){
          if(m&&(typeof m==='string'||typeof m.id==='string'))extModels.push(m)
        }
      }
    }catch{}
  }
  externalModelCatalog=extModels

  // 3. Discover decoupled `provider:sessions` (`shiqi.sessions`)
  const sesProvider=(Array.isArray(sessionRows)?sessionRows:[]).find(r=>
    r?.packageId&&Array.isArray(r.methods)&&r.methods.includes('sessions.list')&&r.methods.includes('sessions.upsert')
  )||null
  activeSessionsProvider=sesProvider

  if(sesProvider&&backfilledSessionsPkg!==`${sesProvider.packageId}:${sesProvider.version}`){
    backfilledSessionsPkg=`${sesProvider.packageId}:${sesProvider.version}`
    try{
      const snap=store.exportSnapshot()
      for(const draft of snap.drafts||[]){
        await callSessionsProvider('sessions.upsert',{
          session:{
            ...draft,
            statusMeta:store.statusMetaFor(draft.id),
          },
        })
      }
    }catch{}
  }else if(!sesProvider){
    backfilledSessionsPkg=''
  }

  return {
    packageId:CONVERSATION_PACKAGE,
    providers:store.listAgentProviders(),
    externalModelCatalog,
    sessionsConnected:Boolean(activeSessionsProvider),
    sessionsPackageId:activeSessionsProvider?.packageId||null,
    modelRoutingConnected:extModels.length>0||(Array.isArray(modelRows)&&modelRows.length>0),
    externalSelect:externalSelectSignal,
  }
}

async function callSessionsProvider(method,params={}){
  if(!activeSessionsProvider||!activeSessionsProvider.methods.includes(method))return null
  return callHost('callProvider',{
    packageId:activeSessionsProvider.packageId,
    capability:'provider:sessions',
    method,
    params,
  })
}

async function mirrorDraftToSessions(store,draftId,extra={}){
  if(!activeSessionsProvider||!draftId)return
  try{
    const draft=await store.get({id:draftId})
    await callSessionsProvider('sessions.upsert',{
      session:{
        ...draft,
        ...extra,
        statusMeta:store.statusMetaFor(draftId),
      },
    })
  }catch{}
}

async function handleStoreRpc(envelope){
  const store=await getStore()
  const method=envelope?.method
  const params=envelope?.params&&typeof envelope.params==='object'?envelope.params:{}

  // When `shiqi.sessions` (`provider:sessions`) is active, multi-session catalog & project
  // workspace operations execute directly in `shiqi.sessions`'s separate worker & data dir!
  if(activeSessionsProvider){
    try{
      if(method==='projects.list'){
        const res=await callSessionsProvider('sessions.listProjects',{})
        if(res)return {id:String(envelope.id||''),ok:true,result:res}
      }
      if(method==='projects.add'){
        const res=await callSessionsProvider('sessions.addProject',params)
        if(res)return {id:String(envelope.id||''),ok:true,result:res}
      }
      if(method==='projects.update'){
        const res=await callSessionsProvider('sessions.updateProject',params)
        if(res)return {id:String(envelope.id||''),ok:true,result:res}
      }
      if(method==='workspaces.open'){
        const res=await callSessionsProvider('sessions.openWorkspace',params)
        if(res)return {id:String(envelope.id||''),ok:true,result:res}
      }
      if(method==='drafts.list'){
        if(params?.query&&activeSessionsProvider.methods.includes('sessions.searchAll')){
          const res=await callSessionsProvider('sessions.searchAll',{query:params.query,limit:params.limit||50})
          if(res)return {id:String(envelope.id||''),ok:true,result:res}
        }
        const res=await callSessionsProvider('sessions.list',params)
        if(res)return {id:String(envelope.id||''),ok:true,result:res}
      }
      if(method==='sessions.discoverExternal'){
        const res=await callSessionsProvider('sessions.discoverExternal',params)
        return {id:String(envelope.id||''),ok:true,result:res||{counts:{total:0,claudeCode:0,codex:0},items:[]}}
      }
      if(method==='sessions.importExternal'){
        const res=await callSessionsProvider('sessions.importExternal',params)
        return {id:String(envelope.id||''),ok:true,result:res}
      }
    }catch(err){
      return {
        id:String(envelope.id||''),
        ok:false,
        error:{code:'sessions_provider_error',message:String(err?.message||err),retryable:true},
      }
    }
  }else{
    // Pure 1v1 mode (`shiqi.sessions` absent/disabled): expose zero multi-session catalog or project groups
    if(method==='projects.list'){
      return {id:String(envelope.id||''),ok:true,result:{projects:[],workspace:null}}
    }
    if(method==='drafts.list'){
      return {id:String(envelope.id||''),ok:true,result:{items:[]}}
    }
    if(method==='sessions.discoverExternal'){
      return {id:String(envelope.id||''),ok:true,result:{counts:{total:0,claudeCode:0,codex:0},items:[]}}
    }
  }

  const isMutation=[
    'drafts.save','drafts.remove','drafts.fork',
    'conversation.command','conversation.handoff','conversation.markRead',
    'conversation.rewind','conversation.answerQuestion','conversation.importSession',
    'preferences.update',
  ].includes(method)
  const response=isMutation
    ?await serializeWrite(()=>store.handleRequest(envelope))
    :await store.handleRequest(envelope)

  if(response?.ok&&activeSessionsProvider){
    if(method==='drafts.save'&&response.result?.id){
      await mirrorDraftToSessions(store,response.result.id)
    }else if(method==='drafts.fork'&&response.result?.draft?.id){
      await callSessionsProvider('sessions.recordFork',{
        sourceId:params.id,
        session:{
          ...response.result.draft,
          statusMeta:store.statusMetaFor(response.result.draft.id),
        },
      }).catch(()=>{})
    }else if(method==='drafts.remove'&&params?.id){
      await callSessionsProvider('sessions.remove',{id:params.id,syncConversation:false}).catch(()=>{})
    }else if((method==='conversation.command'||method==='conversation.handoff')&&params?.taskId){
      await mirrorDraftToSessions(store,params.taskId)
    }else if(method==='conversation.markRead'&&params?.taskId){
      await callSessionsProvider('sessions.setUnread',{id:params.taskId,unread:Boolean(params.unread)}).catch(()=>{})
    }
  }

  return response
}

async function dispatch(method,params={}){
  const store=await getStore()
  switch(method){
    case 'runtime.discoverProviders':
      return discoverCapabilities()
    case 'runtime.pollExternalSelect':
      return externalSelectSignal
    case 'conversation.rpc':
      return handleStoreRpc(params)
    case 'conversation.describe':
      return {
        packageId:CONVERSATION_PACKAGE,
        providers:store.listAgentProviders(),
        preferences:store.getPreferences(),
      }
    case 'conversation.getDraft':
      return store.get(params)
    case 'conversation.saveDraft':
      return serializeWrite(async()=>{
        const saved=await store.save(params)
        await mirrorDraftToSessions(store,saved.id)
        return saved
      })
    case 'conversation.snapshot':
      return store.getSnapshot(params)
    case 'conversation.command':
      return serializeWrite(async()=>{
        const res=await store.submitCommand(params)
        await mirrorDraftToSessions(store,params?.taskId)
        return res
      })
    case 'conversation.handoff':
      return serializeWrite(async()=>{
        const res=await store.handoffAgent(params)
        await mirrorDraftToSessions(store,params?.taskId)
        return res
      })
    case 'conversation.fork':
      return serializeWrite(async()=>{
        const res=await store.fork(params)
        if(activeSessionsProvider&&res?.draft?.id){
          await callSessionsProvider('sessions.recordFork',{
            sourceId:params?.id,
            session:{...res.draft,statusMeta:store.statusMetaFor(res.draft.id)},
          }).catch(()=>{})
        }
        return res
      })
    case 'conversation.markRead':
      return serializeWrite(async()=>{
        const res=await store.markRead(params)
        if(activeSessionsProvider&&params?.taskId){
          await callSessionsProvider('sessions.setUnread',{id:params.taskId,unread:Boolean(params.unread)}).catch(()=>{})
        }
        return res
      })
    case 'conversation.syncSessionMeta':
      return serializeWrite(()=>store.syncExternalSessionMeta(params))
    case 'conversation.removeBySessionManager':
      return serializeWrite(()=>store.forceRemoveById(params?.id))
    case 'conversation.importSession':
      return serializeWrite(async()=>{
        const imported=await store.importSession(params)
        if(params?.activate!==false&&imported?.draft?.id){
          externalSelectSignal={seq:externalSelectSignal.seq+1,selectedId:imported.draft.id}
          await store.updatePreferences({values:{'ui.lastDraftId':imported.draft.id}}).catch(()=>{})
        }
        return imported
      })
    case 'conversation.searchContent':
      return store.searchContent(params)
    case 'conversation.selectActive':{
      const targetId=typeof params?.id==='string'?params.id:''
      if(targetId){
        externalSelectSignal={seq:externalSelectSignal.seq+1,selectedId:targetId}
        await store.updatePreferences({values:{'ui.lastDraftId':targetId}}).catch(()=>{})
      }
      return {ok:Boolean(targetId),...externalSelectSignal}
    }
    default:
      throw Error(`unsupported conversation worker method: ${method}`)
  }
}

const rl=createInterface({input:process.stdin,crlfDelay:Infinity})
rl.on('line',rawLine=>{
  const trimmed=rawLine.trim()
  if(!trimmed)return
  let msg
  try{msg=JSON.parse(trimmed)}catch{return}
  if(!msg||typeof msg!=='object')return

  if((msg.type==='host_result'||msg.type==='host_error')&&hostPending.has(msg.id)){
    const pending=hostPending.get(msg.id)
    hostPending.delete(msg.id)
    if(msg.type==='host_result')pending.resolve(msg.result)
    else pending.reject(Error(msg.error?.message||'host call error'))
    return
  }

  if(msg.type==='call'&&(typeof msg.id==='number'||typeof msg.id==='string')){
    void dispatch(msg.method,msg.params??{}).then(result=>{
      process.stdout.write(JSON.stringify({id:msg.id,type:'result',result})+'\n')
    }).catch(err=>{
      process.stdout.write(JSON.stringify({
        id:msg.id,
        type:'error',
        error:{code:err?.code||'conversation_error',message:String(err?.message||err)},
      })+'\n')
    })
  }
})
