import assert from 'node:assert/strict'
import test from 'node:test'
import {recoverWorkspaceDock,openWorkspacePanel,moveWorkspacePanel,workspaceDockPresentation,selectWorkspaceTab,
  closeWorkspacePanel,reorderWorkspaceTab,selectWorkspacePanel,computeHomeWorkbenchGeometry,
  openWorkspacePanelInHomeArea,splitWorkspaceHomeColumn,updateHomeMainSplitRatio} from '../host/renderer/workspace-dock-model.mjs'
const one={panelId:'professional.example.one',packageId:'example.one'}
const two={panelId:'professional.example.two',packageId:'example.two'}
const three={panelId:'professional.example.three',packageId:'example.three'}
const name=panel=>[one,two,three].find(item=>item.panelId===panel.panelId&&item.packageId===panel.packageId)?.panelId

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

test('v0.1.26 Home multi-pane geometry coexists with conversation, supports empty-pane launcher, equal columns, resize ratios, and full-home maximize',()=>{
  let layout=recoverWorkspaceDock(null)

  // 1. Empty-pane launcher on Home right slot shrinks conversation side-by-side without losing Home
  const emptyRightGeom=computeHomeWorkbenchGeometry(layout,name,{emptyRight:true,rightRatio:0.35})
  assert.equal(emptyRightGeom.onHomeTab,true)
  assert.equal(emptyRightGeom.rightOpen,true)
  assert.deepEqual(emptyRightGeom.conversationRect,{x:0,y:0,width:65,height:100})
  assert.equal(emptyRightGeom.panes.length,1)
  assert.equal(emptyRightGeom.panes[0].kind,'empty')
  assert.equal(emptyRightGeom.panes[0].area,'right')
  assert.equal(emptyRightGeom.splitters.length,1)

  // 2. Opening a panel into Home right pane + another into Home bottom pane + equal main split column
  layout=openWorkspacePanelInHomeArea(layout,one,'git-pane','right')
  layout=openWorkspacePanelInHomeArea(layout,two,'term-pane','bottom')
  layout=splitWorkspaceHomeColumn(layout,three,'ide-pane')
  layout=updateHomeMainSplitRatio(layout,'',0.45)

  const multiGeom=computeHomeWorkbenchGeometry(layout,name,{rightRatio:0.3,bottomRatio:0.25})
  assert.equal(multiGeom.rightOpen,true)
  assert.equal(multiGeom.bottomOpen,true)
  assert.ok(multiGeom.conversationRect&&multiGeom.conversationRect.width>0&&multiGeom.conversationRect.height===75)
  assert.equal(multiGeom.panes.length,3) // main split column + right pane + bottom pane
  assert.equal(multiGeom.splitters.length,3) // main vertical + right vertical + bottom horizontal

  // 3. Maximizing the right pane fills 100% of Home and temporarily hides conversationRect & splitters
  const rightCell=multiGeom.panes.find(p=>p.area==='right')
  const maxGeom=computeHomeWorkbenchGeometry(layout,name,{maximizedGroupId:rightCell.id})
  assert.equal(maxGeom.maximizedGroupId,rightCell.id)
  assert.equal(maxGeom.conversationRect,null)
  assert.equal(maxGeom.panes.length,1)
  assert.deepEqual(
    {x:maxGeom.panes[0].x,y:maxGeom.panes[0].y,w:maxGeom.panes[0].width,h:maxGeom.panes[0].height},
    {x:0,y:0,w:100,h:100},
  )
  assert.equal(maxGeom.splitters.length,0)
})
