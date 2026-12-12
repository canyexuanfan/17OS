import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import {buildHighlightSnippet,FileSessionsPersistence,SessionsCatalogStore} from './catalog.mjs'
import {ExternalSessionDiscovery} from './external-discovery.mjs'

const dataDir=process.env.S17_PLUGIN_DATA_DIR||process.cwd()
const persistence=new FileSessionsPersistence(dataDir,'sessions-v1.json')
const externalDiscovery=new ExternalSessionDiscovery({
  ...(process.env.S17_CLAUDE_PROJECTS_DIR?{claudeProjectsDir:process.env.S17_CLAUDE_PROJECTS_DIR}:{}),
  ...(process.env.S17_CODEX_SESSIONS_DIR?{codexSessionsDir:process.env.S17_CODEX_SESSIONS_DIR}:{}),
})

let storePromise=null
function getStore(){
  if(!storePromise){
    storePromise=SessionsCatalogStore.open({persistence})
  }
  return storePromise
}

// Serialized mutation queue so concurrent RPC calls commit deterministically
let writeChain=Promise.resolve()
function serializeWrite(fn){
  const run=writeChain.then(fn,fn)
  writeChain=run.then(()=>{},()=>{})
  return run
}

let hostSeq=0
const hostPending=new Map()

function callHost(action,payload={}){
  const id=`ses_host_${++hostSeq}`
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{
      hostPending.delete(id)
      reject(Error(`host_call timed out (${action})`))
    },8000)
    hostPending.set(id,{
      resolve:val=>{clearTimeout(timer);resolve(val)},
      reject:err=>{clearTimeout(timer);reject(err)},
    })
    process.stdout.write(JSON.stringify({id,type:'host_call',action,payload})+'\n')
  })
}

async function notifyConversationUpdate(method,params){
  try{
    const list=await callHost('listProviders',{capability:'provider:conversation'})
    const target=Array.isArray(list)?list.find(p=>Array.isArray(p.methods)&&p.methods.includes(method)):null
    if(!target)return {connected:false}
    const res=await callHost('callProvider',{
      packageId:target.packageId,
      capability:'provider:conversation',
      method,
      params,
    })
    return {connected:true,result:res}
  }catch{
    return {connected:false}
  }
}

async function dispatch(method,params={}){
  const store=await getStore()
  switch(method){
    case 'sessions.describe':
      return store.describe()
    case 'sessions.listProjects':
      return store.listProjects()
    case 'sessions.addProject':
      return serializeWrite(()=>store.addProject(params))
    case 'sessions.updateProject':
      return serializeWrite(()=>store.updateProject(params))
    case 'sessions.openWorkspace':
      return serializeWrite(()=>store.openWorkspace(params))
    case 'sessions.list':
      return store.list(params)
    case 'sessions.get':
      return store.get(params)
    case 'sessions.upsert':
      return serializeWrite(()=>store.upsert(params))
    case 'sessions.rename':
      return serializeWrite(async()=>{
        const updated=await store.rename(params)
        if(params?.syncConversation!==false){
          await notifyConversationUpdate('conversation.syncSessionMeta',{
            id:updated.id,
            title:updated.title,
          })
        }
        return updated
      })
    case 'sessions.setPinned':
      return serializeWrite(async()=>{
        const updated=await store.setPinned(params)
        if(params?.syncConversation!==false){
          await notifyConversationUpdate('conversation.syncSessionMeta',{
            id:updated.id,
            pinned:updated.pinned,
          })
        }
        return updated
      })
    case 'sessions.setArchived':
      return serializeWrite(async()=>{
        const updated=await store.setArchived(params)
        if(params?.syncConversation!==false){
          await notifyConversationUpdate('conversation.syncSessionMeta',{
            id:updated.id,
            archived:updated.archived,
            pinned:updated.pinned,
          })
        }
        return updated
      })
    case 'sessions.setUnread':
      return serializeWrite(()=>store.setUnread(params))
    case 'sessions.moveToProject':
      return serializeWrite(async()=>{
        const updated=await store.moveToProject(params)
        if(params?.syncConversation!==false){
          await notifyConversationUpdate('conversation.syncSessionMeta',{
            id:updated.id,
            projectId:updated.projectId||null,
          })
        }
        return updated
      })
    case 'sessions.recordFork':
      return serializeWrite(()=>store.recordFork(params))
    case 'sessions.remove':
      return serializeWrite(async()=>{
        const res=await store.remove(params)
        if(params?.syncConversation!==false&&params?.id){
          await notifyConversationUpdate('conversation.removeBySessionManager',{id:params.id})
        }
        return res
      })
    case 'sessions.formatMarkdown':
      return {markdown:store.formatMarkdown(params)}
    case 'sessions.openInConversation':
      return notifyConversationUpdate('conversation.selectActive',{id:params?.id})
    case 'sessions.reorderPinned':
      return serializeWrite(()=>store.reorderPinned(params))
    case 'sessions.batchMutate':
      return serializeWrite(async()=>{
        const res=await store.batchMutate(params)
        if(params?.syncConversation!==false){
          for(const item of res.affected){
            await notifyConversationUpdate('conversation.syncSessionMeta',{
              id:item.id,
              pinned:item.pinned,
              archived:item.archived,
              projectId:item.projectId||null,
            })
          }
          for(const removedId of res.removedIds){
            await notifyConversationUpdate('conversation.removeBySessionManager',{id:removedId})
          }
        }
        return res
      })
    case 'sessions.exportBundle':
      if(params?.format==='markdown'){
        const bundle=store.exportBundle({ids:params?.ids||null})
        const md=bundle.sessions.map(s=>store.formatMarkdown({session:s,events:[]})).join('\n\n---\n\n')
        return {format:'markdown',content:md,count:bundle.sessions.length}
      }
      return {format:'json',bundle:store.exportBundle({ids:params?.ids||null})}
    case 'sessions.importBundle':
      return serializeWrite(async()=>{
        const res=await store.importBundle(params)
        for(const row of res.imported){
          await notifyConversationUpdate('conversation.importSession',{
            session:row.session,
            events:row.events,
            activate:false,
          })
        }
        return {count:res.count,items:res.imported.map(r=>r.session)}
      })
    case 'sessions.discoverExternal':
      return externalDiscovery.discover(params)
    case 'sessions.importExternal':
      return serializeWrite(async()=>{
        const externalId=String(params?.externalId||'').trim()
        if(!externalId)throw Error('missing externalId')
        const parsed=await externalDiscovery.parseForImport(externalId)
        if(!parsed)throw Error(`external session not found: ${externalId}`)
        const {info,events}=parsed
        let project=null
        if(info.projectPath){
          project=await store.ensureProjectByPath({name:info.projectName,path:info.projectPath})
        }
        const safeSlug=String(info.rawSessionId||'').replace(/[^A-Za-z0-9._-]/g,'_').slice(-24)||randomUUID().slice(0,12)
        const sessionId=`ext_${info.source==='claude-code'?'cc':'cx'}_${safeSlug}`
        const sessionSummary=await store.upsert({
          session:{
            id:sessionId,
            title:info.title,
            ...(project?{projectId:project.id}:{}),
            agentId:info.agentId,
            model:info.model,
            reasoning:'Balanced',
            pinned:false,
            archived:false,
            updatedAt:info.updatedAt,
            createdAt:info.createdAt,
            externalSource:info.source,
            statusMeta:{state:'succeeded',pendingKind:null,unread:false,eventCount:events.length},
          },
        })
        const activate=params?.activate!==false
        const convRes=await notifyConversationUpdate('conversation.importSession',{
          session:sessionSummary,
          events,
          activate,
        })
        return {
          imported:true,
          session:sessionSummary,
          eventCount:events.length,
          conversationConnected:convRes.connected,
        }
      })
    case 'sessions.searchAll':{
      const query=String(params?.query||'').trim()
      const limit=Math.max(1,Math.min(100,Number(params?.limit)||40))
      if(!query)return store.list({archived:false,limit})
      const [localPage,contentRes]=await Promise.all([
        store.list({query,limit}),
        notifyConversationUpdate('conversation.searchContent',{query,limit}),
      ])
      const byId=new Map()
      for(const item of localPage.items){
        byId.set(item.id,{...item})
      }
      const contentHits=Array.isArray(contentRes?.result?.hits)?contentRes.result.hits:[]
      for(const hit of contentHits){
        if(!hit?.sessionId)continue
        if(byId.has(hit.sessionId)){
          const cur=byId.get(hit.sessionId)
          cur.contentSnippet=buildHighlightSnippet(hit.snippet||'',query,136)
          cur.contentMatchCount=hit.matchCount||1
        }else{
          try{
            const summary=await store.get({id:hit.sessionId})
            if(summary&&!summary.archived){
              byId.set(summary.id,{
                ...summary,
                contentSnippet:buildHighlightSnippet(hit.snippet||'',query,136),
                contentMatchCount:hit.matchCount||1,
              })
            }
          }catch{}
        }
      }
      return {items:[...byId.values()].slice(0,limit)}
    }
    default:
      throw Error(`unsupported sessions method: ${method}`)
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
        error:{code:err?.code||'sessions_error',message:String(err?.message||err)},
      })+'\n')
    })
  }
})
