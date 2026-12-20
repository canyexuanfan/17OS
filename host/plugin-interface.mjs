import {CONTRIBUTION_RULES,HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {admitAuthorContributions,AUTHOR_CONTRIBUTION_FILE,AUTHOR_VIEW_ARCHIVE_BYTES} from '../plugins/sdk/author-contribution.mjs'
import {canonicalJson,sha256} from '../plugins/sdk/sign.mjs'
import {isSettingsPlacementTarget,SETTINGS_PLACEMENT_FILE,SETTINGS_PLACEMENT_SCHEMA} from '../plugins/sdk/settings-placement.mjs'
import {isValidViewIconPaths,VIEW_ICONS_FILE,VIEW_ICONS_SCHEMA} from '../plugins/sdk/view-icons.mjs'
import {admitAuthorFrontend,AUTHOR_FRONTEND,AUTHOR_FRONTEND_FILE} from '../plugins/sdk/author-frontend.mjs'
import {
  admitAuthorRuntime,
  AUTHOR_RUNTIME_ARCHIVE_BYTES,
  AUTHOR_RUNTIME_DELIVERY,
  AUTHOR_RUNTIME_FILE,
  AUTHOR_RUNTIME_PACKAGES,
  AUTHOR_RUNTIME_SCHEMA,
} from '../plugins/sdk/author-runtime.mjs'
import {admitFrontendSkinTokens,referencedSkinWallpaperPaths,resolveSkinWallpaperAssets} from '../plugins/sdk/skin-contract.mjs'

export {
  AUTHOR_RUNTIME_ARCHIVE_BYTES,
  AUTHOR_RUNTIME_DELIVERY,
  AUTHOR_RUNTIME_FILE,
  AUTHOR_RUNTIME_PACKAGES,
  AUTHOR_RUNTIME_SCHEMA,
}
export const AUTHOR_VIEW_DELIVERY='author-text-view'
export const AUTHOR_VIEW_PACKAGES=32
export const AUTHOR_SEARCH_DELIVERY='author-search-service'
export const AUTHOR_DECLARATION='author-declaration'
const textPoints=['panel','rail','global-tab','settings']
const runtimeViewAddresses=[
  ...textPoints.map(point=>({family:'view',point,scope:'user'})),
  {family:'view',point:'composer',scope:'session'},
  {family:'view',point:'conversation-tab',scope:'session'},
  {family:'view',point:'artifact',scope:'session'},
  {family:'view',point:'open-file',scope:'workspace'},
]
const runtimeDeclarationAddresses=[
  {family:'declaration',point:'layout',scope:'user'},
  {family:'declaration',point:'workspace-preset',scope:'user'},
]
const runtimeCapabilityAddresses=[
  ...Object.entries(CONTRIBUTION_RULES.provider)
    .filter(([point])=>point!=='market')
    .flatMap(([point,scopes])=>scopes.map(scope=>({family:'provider',point,scope}))),
  ...Object.entries(CONTRIBUTION_RULES.service)
    .flatMap(([point,scopes])=>scopes.map(scope=>({family:'service',point,scope}))),
]
const actionPoints=['command','search','notification']
const frontPoints=[
  ...actionPoints.map(point=>({family:'action',point})),
  {family:'declaration',point:'form'},
  {family:'declaration',point:'skin'},
  {family:'declaration',point:'layout'},
  {family:'declaration',point:'workspace-preset'},
]

export const pluginInterface=Object.freeze({
  contract:HOST_CONTRIBUTION,
  authorEntry:AUTHOR_CONTRIBUTION_FILE,
  frontend:Object.freeze({contract:AUTHOR_FRONTEND,entry:AUTHOR_FRONTEND_FILE}),
  runtime:Object.freeze({contract:AUTHOR_RUNTIME_SCHEMA,entry:AUTHOR_RUNTIME_FILE}),
  supported:Object.freeze([
    Object.freeze({family:'view',point:'panel',scope:'user',delivery:'marketplace-declaration'}),
    ...textPoints.map(point=>Object.freeze({family:'view',point,scope:'user',delivery:AUTHOR_VIEW_DELIVERY})),
    Object.freeze({family:'view',point:'composer',scope:'session',delivery:AUTHOR_VIEW_DELIVERY}),
    ...frontPoints.map(address=>Object.freeze({...address,scope:'user',delivery:AUTHOR_FRONTEND})),
    Object.freeze({family:'service',point:'service',scope:'user',delivery:AUTHOR_SEARCH_DELIVERY}),
    ...runtimeViewAddresses.map(address=>Object.freeze({...address,delivery:AUTHOR_RUNTIME_DELIVERY})),
    ...runtimeDeclarationAddresses.map(address=>Object.freeze({...address,delivery:AUTHOR_RUNTIME_DELIVERY})),
    ...runtimeCapabilityAddresses.map(address=>Object.freeze({...address,delivery:AUTHOR_RUNTIME_DELIVERY})),
  ]),
})

export function supportsContribution({family,point},scope,delivery){
  return pluginInterface.supported.some(item=>item.family===family&&item.point===point&&
    item.scope===scope&&item.delivery===delivery)
}

function readDeclaration(bytes,schema,valid){
  const invalid=()=>Error('插件声明式交付无效：'+schema)
  if(bytes.length>16*1024)throw invalid()
  let value,text
  try{
    text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    value=JSON.parse(text)
  }catch{throw invalid()}
  if(!valid(value)||text!==canonicalJson(value)+'\n')throw invalid()
  return value
}

function readProjection(bytes,schema,key,limit,valid){
  const value=readDeclaration(bytes,schema,item=>item&&Object.keys(item).length===2&&item.schema===schema&&
    Array.isArray(item[key])&&item[key].length<=limit&&item[key].every(row=>row&&
      typeof row.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/.exec(row.id)?.[0]===row.id&&valid(row)))
  const rows=new Map()
  for(const row of value[key]){
    if(rows.has(row.id))throw Error('插件声明式交付有重复标识：'+schema)
    rows.set(row.id,row)
  }
  return rows
}

const validView=row=>Object.keys(row).length===3&&typeof row.title==='string'&&row.title.trim()&&
  row.title.length<=80&&(typeof row.body==='string'&&row.body.length<=2000||typeof row.target==='string')
const validSearch=row=>Object.keys(row).length===2&&Array.isArray(row.records)&&row.records.length<=16&&
  row.records.every(record=>typeof record==='string'&&record.trim()&&record.length<=96)&&
  new Set(row.records).size===row.records.length

const projectionId=(prefix,id)=>prefix+'.'+sha256(id).slice(7)

export function inspectAuthorPackage({envelope,...owner}){
  const {viewBytes,searchBytes,frontendBytes,runtimeBytes,contributionBytes,archive,entries,manifest}=envelope
  const placementBytes=entries?.find(entry=>entry.path===SETTINGS_PLACEMENT_FILE)?.data
  const iconBytes=entries?.find(entry=>entry.path===VIEW_ICONS_FILE)?.data
  if(!contributionBytes&&!viewBytes&&!searchBytes&&!frontendBytes&&!runtimeBytes&&!placementBytes&&!iconBytes){
    return {contributions:[],runtime:null}
  }
  const archiveBudget=runtimeBytes?AUTHOR_RUNTIME_ARCHIVE_BYTES:AUTHOR_VIEW_ARCHIVE_BYTES
  if((viewBytes||searchBytes||frontendBytes||runtimeBytes||placementBytes||iconBytes)&&(!contributionBytes||archive.length>archiveBudget))
    throw Error('插件交付档案超限或缺少贡献声明')

  const views=viewBytes?readProjection(viewBytes,'s17.desktop.text-views/1','views',24,validView):new Map()
  const searches=searchBytes?readProjection(searchBytes,'s17.desktop.search-services/1','services',8,validSearch):new Map()
  const frontend=frontendBytes?readDeclaration(frontendBytes,AUTHOR_FRONTEND,admitAuthorFrontend):undefined
  let runtime=null
  if(runtimeBytes){
    const checked=admitAuthorRuntime(runtimeBytes,{entries,manifest})
    if(checked.status!=='valid')throw Error('插件运行时声明无效（host-runtime.v1.json）：'+checked.reason)
    for(const id of checked.views.keys()){
      if(views.has(id))throw Error('插件运行时视图与纯文本视图标识冲突：'+id)
    }
    runtime=checked
  }

  const actions=new Map(frontend?.actions.map(action=>[action.id,action]))
  const forms=new Map(frontend?.forms.map(form=>[form.id,form]))
  const skinDecls=new Map(frontend?.declarations.filter(d=>d.kind==='skin').map(d=>[d.id,d]))
  const layoutDecls=new Map(frontend?.declarations.filter(d=>d.kind==='layout'||d.kind==='workspace-preset').map(d=>[d.id,d]))
  const declared=new Map()

  const result=admitAuthorContributions(envelope.contributionBytes,owner,
    (address,scope,row)=>{
      const isDeclarative=row.permissions.length===0&&(
        views.has(row.id)&&supportsContribution(address,scope,AUTHOR_VIEW_DELIVERY)||
        searches.has(row.id)&&supportsContribution(address,scope,AUTHOR_SEARCH_DELIVERY)||
        supportsContribution(address,scope,AUTHOR_FRONTEND)&&(
          address.family==='action'?actions.has(row.id):
          address.point==='form'?forms.has(row.id):
          address.point==='skin'?skinDecls.has(row.id):
          (address.point==='layout'||address.point==='workspace-preset')&&layoutDecls.has(row.id)))
      if(isDeclarative)return true
      if(!runtime)return false
      if(address.family==='view'){
        return runtime.views.has(row.id)&&supportsContribution(address,scope,AUTHOR_RUNTIME_DELIVERY)
      }
      if(address.family==='declaration'&&(address.point==='layout'||address.point==='workspace-preset')){
        return supportsContribution(address,scope,AUTHOR_RUNTIME_DELIVERY)
      }
      if(address.family==='provider'||address.family==='service'){
        return Boolean(runtime.worker)&&supportsContribution(address,scope,AUTHOR_RUNTIME_DELIVERY)
      }
      return false
    },
    row=>declared.set(row.id,row))

  if(result.status==='invalid')throw Error('插件接入声明无效（host-contributions.v1.json）')
  if(result.status==='required-unavailable')throw Error('宿主暂不支持插件的必需贡献：'+result.id)

  if(runtime){
    for(const id of runtime.views.keys()){
      if(declared.get(id)?.family!=='view')throw Error('运行时视图未在 host-contributions.v1.json 中声明：'+id)
    }
    for(const id of runtime.exports.keys()){
      const decl=declared.get(id)
      if(!decl||(decl.family!=='provider'&&decl.family!=='service'))
        throw Error('运行时导出能力未绑定有效的 provider/service 贡献：'+id)
    }
  }

  const packageId=projectionId('author-signed',canonicalJson([owner.publisher,owner.signingKey,owner.packageId]))
  const panels=new Map(),settings=new Map(),links=[],services=[],runtimeCapabilities=[],companionViews=[],layoutGrants=[]
  let composer

  for(const {id,family,point,scope} of result.contributions){
    if(family==='declaration'&&(point==='layout'||point==='workspace-preset')){
      layoutGrants.push({kind:'layout-grant',id,point,scope})
      continue
    }
    if(family==='service'&&searches.has(id)){
      services.push({kind:'service',id,records:searches.get(id).records})
      continue
    }
    if((family==='provider'||family==='service')&&runtime?.worker){
      runtimeCapabilities.push({
        kind:'runtime-capability',
        id,
        family,
        point,
        scope,
        capability:`${family}:${point}`,
        methods:runtime.exports.get(id)?.methods??[],
      })
      continue
    }
    if(family!=='view')continue

    if(runtime?.views.has(id)){
      const rView=runtime.views.get(id)
      if(point==='rail'||point==='global-tab'){
        if(!rView.target)throw Error('插件导航必须引用同包面板')
        links.push({id,title:rView.title,target:rView.target,point})
        continue
      }
      if(!rView.entry)throw Error('运行时视图必须提供 entry 模块路径')
      const base={
        packageId,
        rawPackageId:owner.packageId,
        contributionId:id,
        panelId:projectionId('view',canonicalJson([packageId,id])),
        title:rView.title,
        body:'',
        delivery:AUTHOR_RUNTIME_DELIVERY,
        entry:rView.entry,
        styles:rView.styles,
        version:owner.version,
      }
      if(point==='composer'){
        if(composer)throw Error('插件首页输入声明无效')
        composer={...base,kind:'composer'}
      }else if(point==='panel'){
        panels.set(id,base)
      }else if(point==='settings'){
        settings.set(id,{...base,kind:'settings'})
      }else{
        companionViews.push({...base,kind:point})
      }
      continue
    }

    const {title,body,target}=views.get(id)
    if(point==='rail'||point==='global-tab'){
      if(!target)throw Error('插件导航必须引用同包面板')
      links.push({id,title,target,point})
      continue
    }
    if(body===undefined)throw Error('插件视图必须提供文本正文')
    const view={packageId,panelId:projectionId('view',canonicalJson([packageId,id])),title,body,version:owner.version}
    if(point==='composer'){
      if(composer||!body.trim()||body.length>120)throw Error('插件首页输入声明无效')
      composer={...view,kind:'composer'}
    }else if(point==='panel')panels.set(id,view)
    else settings.set(id,{...view,kind:'settings'})
  }

  for(const {title,target,point} of links){
    const panel=panels.get(target)
    const key=point==='rail'?'railTitle':'tabTitle'
    if(!panel||panel[key])throw Error('插件导航引用缺失或重复的同包面板')
    panel[key]=title
  }

  if(placementBytes){
    const placements=readProjection(placementBytes,SETTINGS_PLACEMENT_SCHEMA,'placements',24,
      row=>Object.keys(row).length===2&&isSettingsPlacementTarget(row.target))
    for(const [id,{target}] of placements){
      const contribution=declared.get(id)
      if(contribution?.family!=='view'||contribution.point!=='settings'||
        !runtime?.views.has(id)&&!views.has(id)){
        throw Error('插件设置放置声明必须引用同包设置视图')
      }
      const page=settings.get(id)
      if(page)page.settingsTarget=target
    }
  }

  if(iconBytes){
    const icons=readProjection(iconBytes,VIEW_ICONS_SCHEMA,'icons',24,
      row=>Object.keys(row).length===2&&isValidViewIconPaths(row.paths))
    for(const [id,{paths}] of icons){
      const contribution=declared.get(id)
      if(contribution?.family!=='view'||
        (!runtime?.views.has(id)&&!views.has(id))){
        throw Error('插件视图图标声明必须引用同包视图贡献')
      }
      const cleanPaths=Object.freeze(paths.map(d=>d.trim()))
      if(contribution.point==='rail'){
        const link=links.find(item=>item.point==='rail'&&item.id===id)
        const panel=link?panels.get(link.target):null
        if(panel){
          panel.railIcon=cleanPaths
          if(!panel.iconPaths)panel.iconPaths=cleanPaths
        }
      }else if(contribution.point==='panel'){
        const panel=panels.get(id)
        if(panel){
          panel.iconPaths=cleanPaths
          if(panel.railTitle&&!panel.railIcon)panel.railIcon=cleanPaths
        }
      }else if(contribution.point==='settings'){
        const page=settings.get(id)
        if(page)page.iconPaths=cleanPaths
      }else{
        const comp=companionViews.find(item=>item.contributionId===id)
        if(comp)comp.iconPaths=cleanPaths
      }
    }
  }

  const contributions=[
    ...panels.values(),
    ...settings.values(),
    ...companionViews,
    ...services,
    ...runtimeCapabilities,
    ...layoutGrants,
  ]
  if(composer)contributions.push(composer)
  const completed=frontend
    ?completeFrontend(contributions,frontend,result,panels,settings,views,runtime?.views,actions,declared,owner,entries)
    :contributions
  return {contributions:completed,runtime}
}

export function assertAuthorCompatibility(candidate){
  return inspectAuthorPackage(candidate).contributions
}

function completeFrontend(contributions,frontend,result,panels,settings,views,runtimeViews,actions,declared,owner,entries=[]){
  const active=new Map(result.contributions.map(row=>[row.id,row]))
  const invalid=()=>Error('前端声明必须绑定同包的有效贡献')
  const hasRenderableView=id=>views.get(id)?.body!==undefined||Boolean(runtimeViews?.get(id)?.entry)
  const pages=new Map([...panels,...settings]), deliveredActions=new Map()
  for(const row of frontend.actions){
    const target=pages.get(row.target)
    if(declared.get(row.id)?.family!=='action'||row.kind==='open-view'&&
      (declared.get(row.target)?.family!=='view'||!hasRenderableView(row.target)))throw invalid()
    const contribution=active.get(row.id)
    if(!contribution)continue
    if(row.kind==='open-view'&&!target){
      if(contribution.required)throw invalid()
      continue
    }
    const effect=row.kind==='notice'?{kind:'notice',text:row.target}:
      {kind:target.kind==='settings'?'settings':'panel',packageId:target.packageId,panelId:target.panelId}
    deliveredActions.set(row.id,{kind:'action',id:row.id,title:row.title,point:contribution.point,effect})
  }
  for(const row of frontend.forms){
    const declaredForm=declared.get(row.id), declaredPage=declared.get(row.view)
    if(declaredForm?.family!=='declaration'||declaredForm.point!=='form'||declaredPage?.family!=='view'||
      declaredPage.point!=='settings'||declaredPage.scope!==declaredForm.scope||!hasRenderableView(row.view))throw invalid()
    const contribution=active.get(row.id)
    if(!contribution)continue
    const page=settings.get(row.view)
    if(!page){
      if(contribution.required)throw invalid()
      continue
    }
    page.form=row
  }
  for(const row of frontend.views){
    if(declared.get(row.id)?.family!=='view'||!hasRenderableView(row.id)||row.actions.some(id=>!actions.has(id)))
      throw invalid()
    const page=pages.get(row.id)
    if(page)page.actions=row.actions.map(id=>deliveredActions.get(id)).filter(Boolean)
      .map(({id,title})=>({id,title}))
  }
  const deliveredSkins=[]
  for(const row of frontend.declarations){
    const contribution=declared.get(row.id)
    if(contribution?.family!=='declaration'||contribution.point!==row.kind||
      row.kind==='keymap'&&row.data.bindings.some(binding=>!actions.has(binding.action)))throw invalid()
    if(row.kind==='skin'&&active.has(row.id)){
      const skin=admitFrontendSkinTokens(row.id,owner?.title||owner?.packageId||row.id,row.data.tokens,row.data.style)
      const needed=new Set(referencedSkinWallpaperPaths(skin.style))
      const wpEntries=needed.size&&Array.isArray(entries)?entries.filter(e=>needed.has(e.path)):[]
      const wallpapers=needed.size?resolveSkinWallpaperAssets(skin,wpEntries):undefined
      deliveredSkins.push({
        kind:'skin',
        id:row.id,
        packageId:owner?.packageId,
        title:skin.name,
        light:skin.light,
        dark:skin.dark,
        ...(skin.style?{style:skin.style}:{}),
        ...(wallpapers?{wallpapers}:{}),
      })
    }
  }
  return [...contributions,...deliveredActions.values(),...deliveredSkins]
}
