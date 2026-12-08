import assert from 'node:assert/strict'
import test from 'node:test'
import {recoverWorkspaceDock,openWorkspacePanel,moveWorkspacePanel,workspaceDockPresentation,selectWorkspaceTab,
  closeWorkspacePanel,reorderWorkspaceTab,selectWorkspacePanel} from '../host/renderer/workspace-dock-model.mjs'
const one={panelId:'professional.example.one',packageId:'example.one'}
const two={panelId:'professional.example.two',packageId:'example.two'}
const name=panel=>[one,two].find(item=>item.panelId===panel.panelId&&item.packageId===panel.packageId)?.panelId

test('cold recovery removes old unsigned layout references and preserves signer-bound instances',()=>{
  const legacy={packageId:'author.'+'a'.repeat(64),panelId:'view.'+'b'.repeat(64)}
  const current={...legacy,packageId:'author-signed.'+'c'.repeat(64)}
  let layout=openWorkspacePanel(recoverWorkspaceDock(null),legacy,'old')
  layout=openWorkspacePanel(layout,current,'current')
  const restored=recoverWorkspaceDock(JSON.parse(JSON.stringify(layout)))
  assert.deepEqual(restored.tabs.map(t=>t.id),['conversation','current'])
  assert.equal(restored.active,'current')
})

test('the real shell projection keeps an instance through every destination and never clones it on reopen',()=>{
  let layout=openWorkspacePanel(recoverWorkspaceDock(null),one,'one')
  for(const area of ['tab','right','bottom','main','tab']){
    layout=moveWorkspacePanel(layout,'one',area)
    const view=workspaceDockPresentation(layout,name)
    const cells=view.cells.filter(item=>item.active.instance==='one')
    assert.equal(cells.length,1)
    assert.equal(cells[0].area,area==='tab'?'main':area)
    assert.equal(view.active,area==='tab'?'one':'conversation')
    assert.deepEqual(openWorkspacePanel(layout,one,'other'),layout)
  }
  assert.deepEqual(workspaceDockPresentation(recoverWorkspaceDock(JSON.parse(JSON.stringify(layout))),name),
    workspaceDockPresentation(layout,name))
})

test('global and local tabs project only their chosen views; revocation never grants a saved ID',()=>{
  let layout=openWorkspacePanel(openWorkspacePanel(recoverWorkspaceDock(null),one,'one'),two,'two')
  layout=reorderWorkspaceTab(layout,'two',-1)
  assert.deepEqual(workspaceDockPresentation(layout,name).tabs.map(t=>t.id),['conversation','two','one'])
  layout=selectWorkspaceTab(layout,'one')
  assert.deepEqual(workspaceDockPresentation(layout,name).cells.map(c=>c.active.instance),['one'])
  const denied=workspaceDockPresentation(layout,()=>undefined)
  assert.deepEqual(denied.tabs.map(t=>t.id),['conversation'])
  assert.deepEqual(denied.cells.map(c=>c.active.instance),['conversation'])
  layout=moveWorkspacePanel(moveWorkspacePanel(layout,'one','right'),'two','right')
  assert.deepEqual(workspaceDockPresentation(layout,name).cells.map(c=>c.active.instance),['conversation','two'])
  layout=selectWorkspacePanel(layout,'one')
  assert.deepEqual(workspaceDockPresentation(layout,name).cells.map(c=>c.active.instance),['conversation','one'])
  layout=closeWorkspacePanel(layout,'one')
  assert.deepEqual(workspaceDockPresentation(layout,name).cells.map(c=>c.active.instance),['conversation','two'])
})
