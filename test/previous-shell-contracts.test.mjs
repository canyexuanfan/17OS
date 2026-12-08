import assert from 'node:assert/strict'
import test from 'node:test'
import {admitPageContribution,admitBackgroundContribution} from '../plugins/sdk/plugin-page-contracts.mjs'
import {shellShortcutAction,shortcutIdentity} from '../host/renderer/shortcuts.mjs'
import {CONTRIBUTION_POINTS,CONTRIBUTION_SCOPES,HOST_CONTRIBUTION,admitHostContribution} from '../plugins/sdk/host-contribution.mjs'

test('the public v1 contribution addresses and scope negotiation remain stable',()=>{
  assert.equal(HOST_CONTRIBUTION,'s17.desktop.contribution/1')
  assert.deepEqual(CONTRIBUTION_SCOPES,['window','user','workspace','session','task','run'])
  assert.deepEqual(CONTRIBUTION_POINTS,{
    view:['rail','global-tab','panel','settings','conversation-tab','composer','artifact','open-file'],
    action:['command','search','task-menu','notification','status','editor'],
    declaration:['skin','layout','language','keymap','form','mode','workspace-preset'],
    provider:['conversation','sessions','workspace','file-ledger','settings','configuration','credentials',
      'context','memory','agent','harness','model-routing','market'],
    service:['tool','skill','mcp','connector','hook','workflow','automation','service','job','runner'],
    distribution:['catalog','package-source','package-recovery','sub-plugin'],
  })
  const panel={contract:HOST_CONTRIBUTION,id:'example.panel',family:'view',point:'panel',scope:'user',required:true,permissions:[]}
  const supports=(address,scope)=>address.family==='view'&&address.point==='panel'&&scope==='user'
  assert.equal(admitHostContribution(panel,supports).status,'supported')
  assert.equal(admitHostContribution({...panel,scope:'workspace'},supports).status,'required-unavailable')
  assert.equal(admitHostContribution({...panel,scope:'workspace',required:false},supports).status,'optional-unavailable')
  assert.equal(admitHostContribution({...panel,contract:'s17.desktop.contribution/2'},supports).status,'required-unavailable')
  assert.equal(admitHostContribution({...panel,unexpected:true},supports).status,'invalid')
})

test('keeps the previous page, settings and background contribution contracts',()=>{
  const page={contract:1,pageId:'sample.page',packageId:'sample.plugin',title:'Sample',icon:'panel',
    entry:'dist/panel.js',permissions:['workspace.read'],workspaces:['sample.workspace'],
    settings:[{key:'sample.setting',title:'Sample setting'}]}
  assert.deepEqual(admitPageContribution(page),page)
  assert.equal(admitPageContribution({...page,entry:'../outside.js'}),undefined)
  assert.equal(admitPageContribution({...page,permissions:['files.write']}),undefined)
  assert.equal(admitPageContribution({...page,settings:[...page.settings,...page.settings]}),undefined)
  const service={contract:1,serviceId:'sample.service',packageId:'sample.plugin',entry:'dist/worker.js',permissions:[]}
  assert.deepEqual(admitBackgroundContribution(service),service)
  assert.equal(admitBackgroundContribution({...service,entry:'https://example.com/worker.js'}),undefined)
})

test('keeps the verified shell shortcuts and ignores IME composition',()=>{
  const event={key:'k',ctrlKey:true,altKey:false,metaKey:false,shiftKey:false}
  assert.equal(shellShortcutAction(event,{}),'search')
  assert.equal(shellShortcutAction({...event,isComposing:true},{}),undefined)
  assert.equal(shellShortcutAction({...event,key:','},{}),'settings')
  assert.equal(shortcutIdentity(' Ctrl + K ', 'windows'),shortcutIdentity('Ctrl+K','windows'))
})
