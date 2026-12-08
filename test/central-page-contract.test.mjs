import test from 'node:test'
import assert from 'node:assert/strict'
import {CentralPageRegistry,PageLifecycleController,PageContractError} from '../host/renderer/central-pages.mjs'
import {admitPageContribution,admitBackgroundContribution} from '../plugins/sdk/plugin-page-contracts.mjs'
const page=(packageId,pageId,extra={})=>({contract:1,pageId,packageId,title:pageId,icon:'panel',entry:'pages/main.js',permissions:['workspace.read'],workspaces:'all',...extra})
const flush=()=>new Promise(r=>setImmediate(r))
// Two regular pages (sessions, history) and one third-party test package; loads and grants are recorded.
function harness({failLoad=new Set(),deny=new Set()}={}) {
  const registry=new CentralPageRegistry(),loads=[],grants=new Map(),released=[]
  registry.register('builtin.sessions',[page('builtin.sessions','sessions',{settings:[{key:'sessions.archive',title:'归档'}]})])
  registry.register('builtin.history',[page('builtin.history','history')])
  registry.register('acme.notes',[page('acme.notes','acme.notes.main',{permissions:['workspace.read','files.read'],workspaces:['ws-a'],settings:[{key:'acme.notes.sort',title:'排序'}]})])
  let n=0
  const controller=new PageLifecycleController(registry,async p=>{
    loads.push(p.pageId)
    if(failLoad.has(p.pageId))throw new Error('module crashed')
    return {default:`view:${p.pageId}`}
  },{
    async grant(p,ws,token){ if(deny.has(p.pageId))return undefined
      grants.set(token,{pageId:p.pageId,ws})
      return {'workspace.read':{root:()=>ws},'files.read':{read:()=>'text'},'agent.invoke':{run:()=>'never'}} },
    release(token){ released.push(token);grants.delete(token) },
  },()=>`t${++n}`)
  return {registry,controller,loads,grants,released}
}
test('contribution admission rejects unknown fields, bad entries and unknown permissions',()=>{
  assert.ok(admitPageContribution(page('p','x')))
  for(const bad of [{entry:'../x.js'},{entry:'/abs.js'},{entry:'https://x/y.js'},{permissions:['shell.exec']},{icon:'rocket'},{contract:2},{workspaces:[]},{extra:1},
    {settings:[{key:'a',title:'A'},{key:'a',title:'B'}]}])assert.equal(admitPageContribution(page('p','x',bad)),undefined,JSON.stringify(bad))
  assert.ok(admitBackgroundContribution({contract:1,serviceId:'svc',packageId:'p',entry:'bg.js',permissions:[]}))
  assert.equal(admitBackgroundContribution({contract:1,serviceId:'svc',packageId:'p',entry:'bg.js',permissions:[],pageId:'x'}),undefined)
})
test('discovery loads nothing; selecting a page loads only that page with declared capabilities',async()=>{
  const h=harness()
  assert.deepEqual(h.loads,[])
  h.controller.select('acme.notes.main','ws-a');await flush()
  assert.deepEqual(h.loads,['acme.notes.main'])
  assert.equal(h.controller.snapshot().status,'ready')
  const ctx=h.controller.context()
  assert.deepEqual(Object.keys(ctx.capabilities).sort(),['files.read','workspace.read'])
  assert.equal(ctx.capabilities['agent.invoke'],undefined,'undeclared grant is not injected')
  assert.equal(ctx.capabilities['workspace.read'].root(),'ws-a')
  h.controller.select('acme.notes.main','ws-a');await flush()
  assert.deepEqual(h.loads,['acme.notes.main'],'reselect does not reload')
})
test('page switch releases signal, disposers, grants and revokes capabilities',async()=>{
  const h=harness()
  h.controller.select('sessions','ws-a');await flush()
  const ctx=h.controller.context(),calls=[]
  ctx.onDispose(()=>calls.push('a'));ctx.onDispose(()=>{throw new Error('bad')});ctx.onDispose(()=>calls.push('c'))
  h.controller.select('history','ws-a');await flush()
  assert.equal(ctx.signal.aborted,true)
  assert.deepEqual(calls,['c','a'],'reverse order, a throwing disposer does not block others')
  assert.throws(()=>ctx.capabilities['workspace.read'].root(),PageContractError)
  assert.deepEqual(h.released,['t1']);assert.deepEqual([...h.grants.values()],[{pageId:'history',ws:'ws-a'}])
  let late=0;ctx.onDispose(()=>late++);assert.equal(late,1,'disposer registered after release runs immediately')
})
test('workspace scope change releases; unavailable workspace yields an error without loading',async()=>{
  const h=harness()
  h.controller.select('sessions','ws-a');await flush()
  const ctx=h.controller.context()
  h.controller.select('sessions','ws-b');await flush()
  assert.equal(ctx.signal.aborted,true);assert.equal(h.controller.context().workspaceId,'ws-b')
  h.controller.select('acme.notes.main','ws-b');await flush()
  assert.equal(h.controller.snapshot().status,'error');assert.equal(h.controller.snapshot().error,'unavailable')
  assert.ok(!h.loads.includes('acme.notes.main'));assert.equal(h.grants.size,0)
  h.controller.select(undefined,undefined);assert.equal(h.controller.context(),undefined)
})
test('disable/uninstall of the open package releases the session and withdraws its settings',async()=>{
  const h=harness()
  h.controller.select('acme.notes.main','ws-a');await flush()
  const ctx=h.controller.context()
  h.registry.unregister('acme.notes')
  assert.equal(ctx.signal.aborted,true);assert.equal(h.grants.size,0)
  assert.equal(h.registry.settingOwner('acme.notes.sort'),undefined)
  assert.equal(h.registry.settingOwner('sessions.archive').packageId,'builtin.sessions')
  h.registry.unregister('builtin.history');assert.equal(h.controller.snapshot().status,'released','unrelated uninstall keeps state')
  h.registry.register('acme.notes',[page('acme.notes','acme.notes.main',{workspaces:['ws-a']})])
  assert.equal(h.registry.available('ws-a').filter(p=>p.pageId==='acme.notes.main').length,1,'reinstall registers once')
})
test('settings have a single owner; conflicting registration is rejected atomically',()=>{
  const h=harness()
  assert.throws(()=>h.registry.register('evil',[page('evil','evil.p',{settings:[{key:'sessions.archive',title:'x'}]})]),PageContractError)
  assert.throws(()=>h.registry.register('evil',[page('evil','sessions')]),PageContractError)
  assert.equal(h.registry.get('evil.p'),undefined)
  assert.equal(h.registry.registeredSettings('ws-a').filter(s=>s.key==='sessions.archive').length,1)
})
test('load failure and denial are isolated to that page; other pages still open',async()=>{
  const h=harness({failLoad:new Set(['acme.notes.main']),deny:new Set(['history'])})
  h.controller.select('acme.notes.main','ws-a');await flush()
  assert.equal(h.controller.snapshot().status,'error');assert.equal(h.grants.size,0,'grant released after load failure')
  h.controller.select('history','ws-a');await flush();assert.equal(h.controller.snapshot().error,'denied')
  h.controller.select('sessions','ws-a');await flush();assert.equal(h.controller.snapshot().status,'ready')
  h.controller.reportViewError('render crashed')
  assert.equal(h.controller.snapshot().status,'error');assert.equal(h.grants.size,0)
})
test('a stale async open after switching never publishes or leaks a grant',async()=>{
  const h=harness()
  h.controller.select('sessions','ws-a');h.controller.select('history','ws-a');await flush();await flush()
  assert.equal(h.controller.snapshot().pageId,'history');assert.equal(h.grants.size,1)
})

test('registered pages snapshot declarations and expose settings only in their workspace',()=>{
  const registry=new CentralPageRegistry()
  const original=page('acme.notes','notes.main',{workspaces:['ws-a'],settings:[{key:'notes.sort',title:'Sort'}]})
  registry.register('acme.notes',[original])
  original.workspaces[0]='ws-b'
  original.permissions.push('agent.invoke')
  original.settings[0].title='Changed'
  original.title='Changed by caller'
  assert.equal(registry.get('notes.main').title,'notes.main')
  assert.deepEqual(registry.get('notes.main').permissions,['workspace.read'])
  assert.deepEqual(registry.registeredSettings('ws-a').map(setting=>setting.title),['Sort'])
  assert.deepEqual(registry.registeredSettings('ws-b'),[])
  assert.deepEqual(registry.registeredSettings(),[])
  assert.throws(()=>registry.get('notes.main').settings[0].title='Changed again',TypeError)
  assert.throws(()=>registry.settingOwner('notes.sort').pageId='history',TypeError)

  let accessed=false
  const forged=Object.defineProperty(page('acme.notes','notes.forged'),'entry',{
    enumerable:true,get(){accessed=true;return 'pages/main.js'},
  })
  assert.equal(admitPageContribution(forged),undefined)
  assert.equal(accessed,false)
  assert.equal(admitPageContribution(page('acme.notes','notes.main\n')),undefined)
  assert.equal(admitPageContribution(page('acme.notes','notes.main',{workspaces:Array(1)})),undefined)
})

test('revocation blocks both late capability results and new calls even if another observer fails',async()=>{
  const registry=new CentralPageRegistry()
  registry.register('acme.notes',[page('acme.notes','notes.main')])
  registry.onRemoved(ids=>{ids.clear();throw Error('observer crashed')})
  let resolveRead,rejectRead,releases=0
  const controller=new PageLifecycleController(registry,async()=>({default:'notes'}),{
    async grant(){return {'workspace.read':{
      read:()=>new Promise(resolve=>{resolveRead=resolve}),
      fail:()=>new Promise((_,reject)=>{rejectRead=reject}),
      unrelatedData:'private',
    }}},
    release(){releases++},
  })
  controller.subscribe(()=>{throw Error('view observer crashed')})
  controller.select('notes.main','ws-a')
  await flush()
  const context=controller.context(),capabilities=context.capabilities['workspace.read']
  assert.equal(capabilities.unrelatedData,undefined)
  const read=assert.rejects(capabilities.read(),PageContractError)
  const fail=assert.rejects(capabilities.fail(),PageContractError)
  registry.unregister('acme.notes')
  assert.equal(context.signal.aborted,true)
  assert.equal(releases,1)
  assert.throws(()=>capabilities.read(),PageContractError)
  resolveRead('stale text')
  rejectRead(Error('stale private error'))
  await Promise.all([read,fail])

  controller.dispose()
  registry.register('acme.notes',[page('acme.notes','notes.main')])
  controller.select('notes.main','ws-a')
  await flush()
  assert.equal(controller.context(),undefined)
})
