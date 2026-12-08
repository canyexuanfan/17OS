import test from 'node:test'
import assert from 'node:assert/strict'
import {moveDockPanel,readDockLayout,visibleDockGroups} from '../plugins/sdk/workspace-dock-layout.mjs'
const conversation={instance:'conversation',packageId:'desktop.builtin.conversation',panelId:'conversation'}
const panel={instance:'shell-one',packageId:'desktop.terminal',panelId:'shell'}
const empty=id=>({kind:'group',id,active:null,panels:[]})
const withPanel=(id,p)=>({kind:'group',id,active:p.instance,panels:[p]})
const fixture=()=>({version:1,active:'agent',tabs:[
  {id:'agent',main:withPanel('chat',conversation),right:withPanel('side',panel)},
  {id:'code',main:{kind:'split',axis:'horizontal',ratio:0.5,first:empty('code-left'),second:empty('code-right')}},
]})
test('one panel reference moves between right, bottom and different main splits',()=>{
  const start=fixture()
  const bottom=moveDockPanel(start,panel.instance,{tab:'agent',area:'bottom',group:'footer'})
  assert.equal(bottom.tabs[0].bottom.panels[0],panel)
  assert.deepEqual(visibleDockGroups(bottom,()=>true).map(group=>group.area),['main','bottom'])
  const code=moveDockPanel(bottom,panel.instance,{tab:'code',area:'main',group:'code-left'})
  assert.equal(code.tabs[1].main.first.panels[0],panel)
  assert.equal(visibleDockGroups(code,()=>true).length,1)
  const restored=readDockLayout(JSON.parse(JSON.stringify({...code,active:'code'})))
  assert.deepEqual(visibleDockGroups(restored,()=>true),[{area:'main',active:panel,id:'code-left',panels:[panel]}])
  assert.equal(start.tabs[0].right.panels[0],panel)
})
test('stale or disabled declarations collapse their visible group without changing the saved layout',()=>{
  const start=fixture()
  assert.deepEqual(visibleDockGroups(start,p=>p!==panel).map(group=>group.active),[conversation])
  assert.deepEqual(visibleDockGroups(start,()=>false),[])
  assert.equal(start.tabs[0].right.active,panel.instance)
})
test('invalid, duplicate, cyclic and out-of-scope geometry is rejected',()=>{
  const start=fixture()
  assert.equal(readDockLayout({...start,active:'unknown'}),undefined)
  assert.equal(readDockLayout({...start,version:2}),undefined)
  assert.equal(readDockLayout({...start,tabs:[start.tabs[0],{...start.tabs[1],right:withPanel('dupe',panel)}]}),undefined)
  assert.equal(readDockLayout({...start,tabs:[{...start.tabs[0],right:withPanel('side',{...panel,permissions:[]})}]}),undefined)
  const cyclic={kind:'split',axis:'horizontal',ratio:0.5,second:empty('one')}
  cyclic.first=cyclic
  assert.equal(readDockLayout({...start,tabs:[{id:'agent',main:cyclic}]}),undefined)
  assert.equal(moveDockPanel(start,panel.instance,{tab:'code',area:'main',group:'side'}),undefined)
  assert.equal(moveDockPanel(start,panel.instance,{tab:'code',area:'right',group:'chat'}),undefined)
})

test('a global tab can combine nested splits, a right panel and a bottom panel',()=>{
  const auxiliary={instance:'review-one',packageId:'desktop.review',panelId:'review'}
  const start={version:1,active:'work',tabs:[{id:'work',
    main:{kind:'split',axis:'horizontal',ratio:0.6,first:withPanel('left',conversation),
      second:{kind:'split',axis:'vertical',ratio:0.5,first:empty('center-top'),second:empty('center-bottom')}},
    right:withPanel('side',auxiliary),bottom:withPanel('terminal',panel),
  }]}
  assert.deepEqual(readDockLayout(JSON.parse(JSON.stringify(start))),start)
  assert.deepEqual(visibleDockGroups(start,()=>true).map(({area})=>area),['main','right','bottom'])
  const moved=moveDockPanel(start,panel.instance,{tab:'work',area:'main',group:'center-bottom'})
  assert.equal(moved.tabs[0].main.second.second.panels[0],panel)
  assert.deepEqual(visibleDockGroups(moved,()=>true).map(({id})=>id),['left','center-bottom','side'])
})
