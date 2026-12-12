import assert from 'node:assert/strict'
import test from 'node:test'
import {installedDockContributions} from '../host/dock-contributions.mjs'
import {pluginInterface,supportsContribution} from '../host/plugin-interface.mjs'
import {admitHostContribution,CONTRIBUTION_RULES,CONTRIBUTION_SCOPES,HOST_CONTRIBUTION}
  from '../plugins/sdk/host-contribution.mjs'
import {admitAuthorContributions,AUTHOR_CONTRIBUTION_BYTES,AUTHOR_CONTRIBUTION_FILE,AUTHOR_CONTRIBUTION_LIMIT}
  from '../plugins/sdk/author-contribution.mjs'
import {canonicalJson,sha256} from '../plugins/sdk/sign.mjs'
import {admitAuthorFrontend,AUTHOR_FRONTEND,AUTHOR_FRONTEND_FILE} from '../plugins/sdk/author-frontend.mjs'
import {AUTHOR_RUNTIME_DELIVERY,AUTHOR_RUNTIME_FILE,AUTHOR_RUNTIME_SCHEMA} from '../plugins/sdk/author-runtime.mjs'

const owner={packageId:'example/notes',requestedPermissions:['files.read']}
const panel={contract:HOST_CONTRIBUTION,id:'notes.panel',family:'view',point:'panel',scope:'user',required:true,permissions:[]}
const serialize=rows=>Buffer.from(canonicalJson({contract:HOST_CONTRIBUTION,packageId:owner.packageId,contributions:rows})+'\n')
const admit=(rows,supports=()=>true)=>admitAuthorContributions(serialize(rows),owner,supports)

test('the v1 address and scope table and archive entry are pinned',()=>{
  const addresses=Object.entries(CONTRIBUTION_RULES).flatMap(([family,points])=>
    Object.entries(points).map(([point,scopes])=>({family,point,scopes})))
  assert.equal(addresses.length,48)
  for(const {family,point,scopes} of addresses){
    assert.ok(scopes.length>0&&new Set(scopes).size===scopes.length)
    assert.ok(scopes.every(scope=>CONTRIBUTION_SCOPES.includes(scope)))
    assert.ok(Object.isFrozen(scopes))
    for(const scope of CONTRIBUTION_SCOPES){
      const result=admitHostContribution({...panel,family,point,scope},()=>true)
      assert.equal(result.status,scopes.includes(scope)?'supported':'required-unavailable',family+':'+point+'/'+scope)
    }
  }
  const baseline={contract:HOST_CONTRIBUTION,rules:CONTRIBUTION_RULES,scopes:CONTRIBUTION_SCOPES,
    entry:AUTHOR_CONTRIBUTION_FILE,bytes:AUTHOR_CONTRIBUTION_BYTES,limit:AUTHOR_CONTRIBUTION_LIMIT}
  // Changing the public v1 matrix requires a new contract, rather than a new checksum.
  assert.equal(sha256(canonicalJson(baseline)),'sha256:71dddd41b5eb8887497110fa1e3bb7198bcce6ab990b71bf98aad784131440b7')
})

test('author negotiation is atomic, fail-closed and side-effect free',()=>{
  const unavailable={...panel,id:'notes.future',point:'future-view',required:false}
  const supported=admit([panel,unavailable])
  assert.deepEqual(supported,{status:'supported',contributions:[panel],optionalUnavailable:[unavailable.id]})
  assert.ok(Object.isFrozen(supported.contributions[0].permissions))
  assert.deepEqual(admit([panel,{...unavailable,required:true}]),{status:'required-unavailable',id:unavailable.id})
  assert.deepEqual(admit([{...panel,contract:'s17.desktop.contribution/2',required:false}]),
    {status:'supported',contributions:[],optionalUnavailable:[panel.id]})
  assert.deepEqual(admit([panel]),{status:'supported',contributions:[panel],optionalUnavailable:[]})
  assert.equal(admit([unavailable,unavailable]).status,'invalid')
  assert.equal(admit([{...unavailable,permissions:['files.write']}]).status,'invalid')
  assert.equal(admit([{...panel,permissions:['files.read']}]).status,'supported')
  assert.equal(admit([{...panel,scope:'not-a-scope'}]).status,'invalid')
  assert.equal(admit([{...panel,privateApi:'os:raw'}]).status,'invalid')
  assert.equal(admit(Array.from({length:AUTHOR_CONTRIBUTION_LIMIT+1},(_,index)=>({...panel,id:'notes.'+index}))).status,'invalid')
  const bytes=serialize([panel])
  assert.equal(admitAuthorContributions(bytes,{...owner,packageId:'example/other'},()=>true).status,'invalid')
  assert.equal(admitAuthorContributions(Buffer.alloc(AUTHOR_CONTRIBUTION_BYTES+1),owner,()=>true).status,'invalid')
  assert.equal(admitAuthorContributions(Buffer.from([0xff]),owner,()=>true).status,'invalid')
  assert.equal(admitAuthorContributions(bytes.subarray(0,-1),owner,()=>true).status,'invalid')
  const repeated=Buffer.from(bytes.toString().replace('"packageId":','"packageId":"other","packageId":'))
  assert.equal(admitAuthorContributions(repeated,owner,()=>true).status,'invalid')
})

test('host discovery advertises only the implemented delivery and cannot authorize an author package',()=>{
  const runtimeViews=[
    ...['panel','rail','global-tab','settings'].map(point=>({family:'view',point,scope:'user',delivery:AUTHOR_RUNTIME_DELIVERY})),
    {family:'view',point:'composer',scope:'session',delivery:AUTHOR_RUNTIME_DELIVERY},
    {family:'view',point:'conversation-tab',scope:'session',delivery:AUTHOR_RUNTIME_DELIVERY},
    {family:'view',point:'artifact',scope:'session',delivery:AUTHOR_RUNTIME_DELIVERY},
    {family:'view',point:'open-file',scope:'workspace',delivery:AUTHOR_RUNTIME_DELIVERY},
  ]
  const runtimeDecls=[
    {family:'declaration',point:'layout',scope:'user',delivery:AUTHOR_RUNTIME_DELIVERY},
    {family:'declaration',point:'workspace-preset',scope:'user',delivery:AUTHOR_RUNTIME_DELIVERY},
  ]
  const runtimeCaps=[
    ...Object.entries(CONTRIBUTION_RULES.provider)
      .filter(([point])=>point!=='market')
      .flatMap(([point,scopes])=>scopes.map(scope=>({family:'provider',point,scope,delivery:AUTHOR_RUNTIME_DELIVERY}))),
    ...Object.entries(CONTRIBUTION_RULES.service)
      .flatMap(([point,scopes])=>scopes.map(scope=>({family:'service',point,scope,delivery:AUTHOR_RUNTIME_DELIVERY}))),
  ]
  assert.deepEqual(pluginInterface,{contract:HOST_CONTRIBUTION,authorEntry:AUTHOR_CONTRIBUTION_FILE,
    frontend:{contract:AUTHOR_FRONTEND,entry:AUTHOR_FRONTEND_FILE},
    runtime:{contract:AUTHOR_RUNTIME_SCHEMA,entry:AUTHOR_RUNTIME_FILE},
    supported:[{family:'view',point:'panel',scope:'user',delivery:'marketplace-declaration'},
      ...['panel','rail','global-tab','settings'].map(point=>({family:'view',point,scope:'user',delivery:'author-text-view'})),
      {family:'view',point:'composer',scope:'session',delivery:'author-text-view'},
      ...['command','search','notification'].map(point=>({family:'action',point,scope:'user',delivery:AUTHOR_FRONTEND})),
      ...['form','skin','layout','workspace-preset'].map(point=>({family:'declaration',point,scope:'user',delivery:AUTHOR_FRONTEND})),
      {family:'service',point:'service',scope:'user',delivery:'author-search-service'},
      ...runtimeViews,
      ...runtimeDecls,
      ...runtimeCaps]})
  const address={family:'view',point:'panel'}
  const marketplace=(value,scope)=>supportsContribution(value,scope,'marketplace-declaration')
  const author=(value,scope)=>supportsContribution(value,scope,'author-plugin')
  const runtime=(value,scope)=>supportsContribution(value,scope,AUTHOR_RUNTIME_DELIVERY)
  assert.equal(marketplace(address,'user'),true)
  assert.equal(marketplace(address,'workspace'),false)
  assert.equal(runtime(address,'user'),true)
  assert.equal(runtime({family:'provider',point:'market'},'user'),false)
  assert.equal(author(address,'user'),false)
  assert.equal(admit([panel],author).status,'required-unavailable')
  const market={enabled:true,installed:{version:'2.0.0',search:true}}
  assert.equal(installedDockContributions(market).length,1)
  assert.deepEqual(installedDockContributions({...market,enabled:false}),[])
})

test('frontend v1 restricts dormant declaration payloads and author view bindings to documented data',()=>{
  const layout={version:1,active:'home',tabs:[{id:'home',main:{kind:'group',id:'panel',active:null,panels:[]}}]}
  const descriptor={schema:AUTHOR_FRONTEND,views:[{id:'panel',actions:['open']}],
    actions:[{id:'open',title:'Open panel',kind:'open-view',target:'panel'}],forms:[],
    declarations:[
      {id:'skin',kind:'skin',data:{tokens:{paper:'#ffffff'}}},
      {id:'layout',kind:'layout',data:{title:'Simple',layout}},
      {id:'locale',kind:'language',data:{locale:'zh-CN',messages:{hello:'你好'}}},
      {id:'keys',kind:'keymap',data:{bindings:[{shortcut:'Ctrl+G',action:'open'}]}},
      {id:'mode',kind:'mode',data:{title:'Focus',summary:'A focused view'}},
      {id:'preset',kind:'workspace-preset',data:{title:'Simple',layout}},
    ]}
  assert.equal(admitAuthorFrontend(descriptor),true)
  assert.equal(admitAuthorFrontend({...descriptor,actions:[{...descriptor.actions[0],kind:'exec'}]}),false)
  assert.equal(admitAuthorFrontend({...descriptor,views:[{...descriptor.views[0],html:'<form/>'}]}),false)
  assert.equal(admitAuthorFrontend({...descriptor,declarations:[{id:'skin',kind:'skin',data:{tokens:{paper:'inherit'}}}]}),false)
  assert.equal(admitAuthorFrontend({...descriptor,declarations:[{id:'layout',kind:'layout',data:{title:'Bad',layout:{}}}]}),false)
})
