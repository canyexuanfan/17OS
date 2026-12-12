import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SETTINGS_GROUP_ICONS,
  classifySettingsContribution,
  groupSettingsContributions,
  resolveSettingsRoute,
} from '../host/renderer/settings-groups.mjs'
import {shellText} from '../host/renderer/ui-text.mjs'

test('same-category settings plugins merge into one left tab while open-ended custom categories create new tabs',()=>{
  const coreIds=['general','shortcuts','storage','diagnostics','about']
  const items=[
    {
      panelId:'view.node',
      rawPackageId:'shiqi.env.node',
      title:'Node.js 环境',
      category:'运行环境',
    },
    {
      panelId:'view.git',
      rawPackageId:'shiqi.env.git',
      title:'Git 基础环境',
      category:'运行环境',
    },
    {
      panelId:'view.agent',
      rawPackageId:'shiqi.agent-hub',
      title:'Agent 与模型',
      category:'Agent 核心',
    },
    {
      panelId:'view.conv',
      rawPackageId:'shiqi.conversation',
      title:'对话偏好',
      category:'对话与会话',
    },
    {
      panelId:'view.bio-a',
      packageId:'author-signed.aaa',
      rawPackageId:'biolab/seq-a',
      title:'序列比对引擎',
      category:'生物信息学',
    },
    {
      panelId:'view.bio-b',
      packageId:'author-signed.bbb',
      rawPackageId:'biolab/seq-b',
      title:'蛋白折叠参数',
      category:'生物信息学',
    },
  ]

  const groups=groupSettingsContributions(items,shellText)
  // Expect 4 merged left tabs: 运行环境 (2), Agent 与模型 (1), 对话与会话 (1), 生物信息学 (2)
  assert.equal(groups.length,4)
  assert.equal(groups[0].id,'cat:runtime')
  assert.equal(groups[0].label,'运行环境')
  assert.equal(groups[0].icon,'runtime')
  assert.deepEqual(groups[0].items.map(i=>i.panelId),['view.node','view.git'])
  assert.ok(Array.isArray(SETTINGS_GROUP_ICONS[groups[0].icon]))

  assert.equal(groups[1].id,'cat:agent')
  assert.equal(groups[1].icon,'agent')
  assert.equal(groups[1].items.length,1)

  assert.equal(groups[2].id,'cat:conversation')
  assert.equal(groups[2].icon,'conversation')
  assert.equal(groups[2].items.length,1)

  // Custom third-party category dynamically gets its own merged tab!
  assert.equal(groups[3].id,'cat:custom:生物信息学')
  assert.equal(groups[3].label,'生物信息学')
  assert.equal(groups[3].items.length,2)

  // Direct panelId navigation resolves cleanly to its merged group tab + focusPanelId
  const routeGit=resolveSettingsRoute('view.git',coreIds,groups)
  assert.equal(routeGit.pageId,'cat:runtime')
  assert.equal(routeGit.group?.id,'cat:runtime')
  assert.equal(routeGit.focusPanelId,'view.git')

  const routeGroup=resolveSettingsRoute('cat:runtime',coreIds,groups)
  assert.equal(routeGroup.pageId,'cat:runtime')
  assert.equal(routeGroup.group?.id,'cat:runtime')
  assert.equal(routeGroup.focusPanelId,'')

  const routeCore=resolveSettingsRoute('storage',coreIds,groups)
  assert.equal(routeCore.pageId,'storage')
  assert.equal(routeCore.group,null)

  const fallback=resolveSettingsRoute('nonexistent-panel',coreIds,groups)
  assert.equal(fallback.pageId,'general')
  assert.equal(fallback.group,null)

  // Uncategorized third-party plugin falls under extensions group cleanly
  const solo=classifySettingsContribution({
    panelId:'view.solo',
    packageId:'author-signed.solo',
    title:'独立番茄钟设置',
  },shellText)
  assert.equal(solo.id,'cat:extensions')
})

test('signed placements choose core or group tabs without duplicating navigation or losing plugin deep links',()=>{
  const coreIds=['general','shortcuts','storage','diagnostics','about']
  const shared=[
    ...coreIds.map(id=>({panelId:'view.'+id,settingsTarget:id,category:'验证类别'})),
    {panelId:'view.resources-extra',settingsTarget:'diagnostics',category:'验证类别'},
    {panelId:'view.env',rawPackageId:'shiqi.env.node'},
    {panelId:'view.tool',settingsTarget:'cat:runtime',category:'工具'},
    {panelId:'view.anchor',category:'摄影'},
    {panelId:'view.join',settingsTarget:'cat:custom:摄影',category:'第三方插件'},
    {panelId:'view.missing',settingsTarget:'cat:custom:缺席',category:'第三方插件'},
  ]
  const groups=groupSettingsContributions(shared,shellText)
  assert.deepEqual(groups.filter(group=>group.core).map(group=>group.id),coreIds)
  for(const id of coreIds){
    const byTab=resolveSettingsRoute(id,coreIds,groups)
    assert.equal(byTab.group.core,true)
    assert.equal(byTab.group.items[0].panelId,'view.'+id)
    const direct=resolveSettingsRoute('view.'+id,coreIds,groups)
    assert.equal(direct.pageId,id)
    assert.equal(direct.focusPanelId,'view.'+id)
  }
  assert.deepEqual(groups.find(g=>g.id==='diagnostics').items.map(v=>v.panelId),['view.diagnostics','view.resources-extra'])
  assert.deepEqual(groups.find(g=>g.id==='cat:runtime').items.map(v=>v.panelId),['view.env','view.tool'])
  assert.deepEqual(groups.find(g=>g.id==='cat:custom:摄影').items.map(v=>v.panelId),['view.anchor','view.join'])
  assert.equal(resolveSettingsRoute('view.missing',coreIds,groups).pageId,'cat:extensions')
  const afterRemoval=groupSettingsContributions(shared.filter(x=>x.panelId!=='view.anchor'),shellText)
  assert.equal(resolveSettingsRoute('view.join',coreIds,afterRemoval).pageId,'cat:extensions')
})
