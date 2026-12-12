import {createServer} from 'node:http'
import {mkdir,readFile,stat} from 'node:fs/promises'
import {extname,join,normalize,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {CommunityArchives} from '../../host/community-archives.mjs'
import {ControlStore} from '../../host/control-store.mjs'
import {Marketplace} from '../../host/marketplace.mjs'
import {platformInfo} from '../../host/platform-info.mjs'
import {pluginInterface} from '../../host/plugin-interface.mjs'
import {HOST_CONTRIBUTION} from '../sdk/host-contribution.mjs'
import {isDarkPalette} from '../sdk/skin-contract.mjs'
import {OFFICIAL_SKINS_SPEC} from '../../tools/build-official-skins.mjs'
import {buildHighlightSnippet,FileSessionsPersistence,SessionsCatalogStore} from '../sessions/catalog.mjs'
import {ExternalSessionDiscovery} from '../sessions/external-discovery.mjs'
import {emptyDraft} from './contracts.mjs'
import {FileConversationPersistence} from './node-storage.mjs'
import {ConversationStore} from './store.mjs'

const root=resolve(fileURLToPath(new URL('../../',import.meta.url)))
const rendererDir=join(root,'host','renderer')
const assetsDir=join(root,'host','assets')
const pluginsDir=join(root,'plugins')
const port=Number(process.env.S17_CONV_PORT||4180)
const host='127.0.0.1'

const profileRoot=join(root,'.workspace','runtime',`conv-port-${port}`)
await mkdir(profileRoot,{recursive:true})

const pkgJson=JSON.parse(await readFile(join(root,'package.json'),'utf8'))
const marketSource=JSON.parse(await readFile(join(root,'plugins','marketplace','source.json'),'utf8'))
const communityCatalogPath=join(root,'plugins','marketplace','community-catalog.json')

const controlStore=new ControlStore(join(profileRoot,'plugin-control'))
const communityArchives=new CommunityArchives(join(profileRoot,'community-archives'))
const market=new Marketplace({
  store:controlStore,
  source:marketSource,
  archives:communityArchives,
  communityCatalogPath,
})
const marketSearch={
  async search(releases,query){
    const needle=String(query||'').trim().toLowerCase()
    if(!needle)return releases.map(r=>r.packageId)
    return releases
      .filter(r=>[r.packageId,r.title,r.summary,r.publisher].some(f=>String(f||'').toLowerCase().includes(needle)))
      .map(r=>r.packageId)
  },
  async searchRecords(records,query){
    const needle=String(query||'').trim().toLowerCase()
    return records.filter(r=>String(r).toLowerCase().includes(needle))
  },
  close(){},
}

// Production decoupled stores: `shiqi.conversation` and `shiqi.sessions` persist in separate directories.
// Fake simulated replies & dummy seed conversations are disabled by default (opt-in only via S17_CONV_DEMO_SEED=1).
const demoSeedEnabled=process.env.S17_CONV_DEMO_SEED==='1'
const storeDirSuffix=demoSeedEnabled?'demo':'prod'
const convPersistence=new FileConversationPersistence(join(profileRoot,`conversations-${storeDirSuffix}`))
const convStore=await ConversationStore.open({persistence:convPersistence,recoverInterruptedOnBoot:true})
const sessionsPersistence=new FileSessionsPersistence(join(profileRoot,`sessions-${storeDirSuffix}`))
const sessionsStore=await SessionsCatalogStore.open({persistence:sessionsPersistence})
const externalDiscovery=new ExternalSessionDiscovery()
let previewSessionsEnabled=true

if(demoSeedEnabled){
  const previewDelay=ms=>new Promise(resolveDelay=>setTimeout(resolveDelay,ms))
  convStore.registerAgentAdapter('agent.shiqi',{
    title:'17 Agent',
    models:['DeepSeek-V3.2','DeepSeek-R1'],
    async execute({command,draft}){
      await previewDelay(1200)
      const lines=String(command.text||'').split('\n').length
      return {
        state:'succeeded',
        events:[
          {
            kind:'reasoning',
            title:'思考过程',
            durationMs:640,
            text:`先确认任务范围：用户输入 ${lines} 行，推理强度为「${draft.reasoning}」。`,
          },
          {
            kind:'assistant',
            title:'17 Agent',
            text:`已处理：**${command.text}**`,
          },
        ],
      }
    },
  })
}

const existingList=await sessionsStore.list({limit:5})
const existingArchived=await sessionsStore.list({archived:true,limit:5})
if(demoSeedEnabled&&existingList.items.length===0&&existingArchived.items.length===0){
  await sessionsStore.addProject({
    name:'官网与多端发行工作区',
    path:'C:\\Users\\wzm33\\.gemini\\antigravity\\worktrees\\agent\\create_official_website',
  })
  const coreWsRes=await sessionsStore.addProject({
    name:'17OS 核心与插件工作区',
    path:'G:\\Trae AI\\17OS',
  })
  const coreProjId=coreWsRes.workspace.projectId

  const first=await convStore.save({
    draft:{
      ...emptyDraft({
        title:'十七°OS 对话管理插件架构核验',
        projectId:coreProjId,
        agentId:'agent.shiqi',
        model:'Auto',
        reasoning:'Smarter',
      }),
      id:'',
      pinned:true,
    },
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })
  await convStore.appendEvents(first.id,[
    {
      kind:'user',
      title:'用户消息',
      text:'将 F 盘项目的完整对话体系（项目分组、时间线工作卡片、Diff 变更检视、右侧检视器与新建首屏）移植为独立插件，同时把会话列表改为可扩展菜单而非堆叠按钮。',
    },
    {
      kind:'reasoning',
      title:'思考过程',
      durationMs:580,
      text:'1. 核对 17° 原型尺寸与状态规范：对话时间线宽度控制在 820px 以内，用户气泡右上角小圆角、最大 72% 宽度，待确认权限请求固定在输入框上方防冲刷。\n2. 参考 DeepSeek Harness 与 Codex / Goose：已完成轮次将思考、工具、计划与 Diff 折叠为单条步骤摘要，保持回复正文与操作栏清晰可读。',
    },
    {
      kind:'tool',
      title:'扫描插件槽位与状态合同',
      status:'succeeded',
      durationMs:340,
      input:'rg "s17.desktop.contribution/1" plugins/ host/',
      output:[
        'plugins/sdk/host-contribution.mjs:1: export const HOST_CONTRIBUTION = "s17.desktop.contribution/1"',
        'plugins/conversation/contracts.mjs:645: export function conversationHostContributions()',
        'plugins/context/index.mjs:12: export const CONTEXT_PACKAGE = "shiqi.context"',
        'plugins/usage/index.mjs:10: export const USAGE_PACKAGE = "shiqi.usage"',
        'plugins/trace/index.mjs:9: export const TRACE_PACKAGE = "shiqi.trace"',
        '校验完成：4 个插件包零循环依赖，样式表各自独立',
        '耗时 340ms · 退出码 0',
      ].join('\n'),
    },
    {
      kind:'plan',
      title:'移植 F 盘对话工作台与可扩展会话菜单体系',
      durationMs:1400,
      steps:[
        {id:'p1',title:'升级会话存储、项目工作区与分支 (Fork) 合同',status:'done',detail:'支持 drafts.fork、projects.*、未读状态与乐观锁 CAS'},
        {id:'p2',title:'重构 32px 单行紧凑会话行与 SessionMenuRegistry',status:'done',detail:'常态显示时间与置顶图标，悬停/右键平滑唤出 ··· 扩展菜单'},
        {id:'p3',title:'接入四标签任务检视器与三态密度切换',status:'done',detail:'支持精简 / 标准 / 详细视图切换及文件 Diff 逐行比对'},
      ],
    },
    {
      kind:'diff',
      title:'对话插件核心模块变更',
      files:[
        {
          path:'plugins/conversation/contracts.mjs',
          additions:94,
          deletions:6,
          before:'export const SESSION_METHODS = ["drafts.list", "drafts.get", "drafts.save"]',
          after:'export const SESSION_METHODS = ["drafts.list", "drafts.get", "drafts.save", "drafts.fork", "projects.list", "conversation.markRead"]\nexport function createSessionMenuRegistry(initial = []) { /* ordered extensible contributions */ }',
        },
        {
          path:'plugins/conversation/view.mjs',
          additions:312,
          deletions:88,
          before:'// 旧版：在列表项下方直接堆叠 [置顶] [归档] [删除] 按钮',
          after:'// 新版：32px 单行紧凑会话项 + 双击内联重命名 + 右键/··· 可扩展注册表菜单 + 右侧四标签检视器',
        },
      ],
    },
    {
      kind:'assistant',
      title:'十七°Agent',
      detail:'全部合同与视觉基线已对齐 · 点击右上角「详情」可打开四标签检视器',
      text:[
        '### 对话工作台核对清单',
        '',
        '| 模块 | 移植与升级要点 | 状态 |',
        '| --- | --- | --- |',
        '| 左侧任务目录 | 32px 单行紧凑行、状态圆点、双击重命名、`···` / 右键 9 项可扩展菜单 | 已就绪 |',
        '| 项目工作区分组 | `ACTIVE` / `COLD` 状态胶囊、悬停文件夹平滑切换折叠箭头、项目内快捷新建 | 已就绪 |',
        '| 新建任务首屏 | 点击左上角 **新建任务** 即可查看猫咪圆标 + 居中输入卡一体化首屏 | 已就绪 |',
        '| 右侧任务检视器 | 涵盖 **运行 / 上下文 / 追踪 / 详情** 四个标签页，可查看完整文件 Diff | 已就绪 |',
        '',
        '```js',
        '// 后续任何插件均可通过 menuRegistry 按 order 注入新会话能力，无需改动列表布局：',
        'mounted.menuRegistry.register({',
        '  id: "plugin.share-link",',
        '  order: 500,',
        '  resolve: ({ draft }) => [{ label: "生成分享快照", run: () => share(draft.id) }],',
        '});',
        '```',
      ].join('\n'),
    },
    {
      kind:'approval',
      title:'请求读取宿主插件贡献点清单',
      text:'核对 shiqi.conversation 在 s17.desktop.contribution/1 下的槽位声明',
      request:{
        id:'seed_req_1',
        target:'docs/宿主插件接口规范-v1.md',
        scope:'workspace (只读)',
        reason:'验证宿主零耦合挂载与撤权释放边界',
        revision:1,
        stale:false,
        choices:['批准一次','仅本次会话允许','拒绝'],
      },
    },
  ],{nextState:'waiting_approval'})

  const second=await convStore.save({
    draft:{
      ...emptyDraft({
        title:'会话行可扩展上下文菜单与零溢出布局验收',
        projectId:coreProjId,
        agentId:'agent.deepseek-harness',
        model:'DeepSeek-V3.2',
        reasoning:'Balanced',
      }),
      id:'',
    },
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })
  await convStore.appendEvents(second.id,[
    {
      kind:'user',
      title:'用户消息',
      text:'验证侧栏在 220px~312px 任意宽度下是否存在徽标或时间戳被裁切的问题。',
    },
    {
      kind:'assistant',
      title:'DeepSeek Harness',
      text:'已通过弹性单行约束核验：标题区采用 `flex: 1; min-width: 0; text-overflow: ellipsis`，尾部常态显示短相对时间（如 `刚刚`、`待确认`）与置顶图标，悬停时原地切换为 `22×22` 的 `···` 菜单触发器，零横向溢出、零高度跳动。',
    },
  ],{nextState:'succeeded',unread:true})

  const third=await convStore.save({
    draft:{
      ...emptyDraft({
        title:'官网双语发布与国内镜像清单核对',
        agentId:'agent.shiqi',
        model:'Auto',
        reasoning:'Balanced',
      }),
      id:'',
      text:'待补充：核对 Windows / macOS / Linux 三端安装包切换器交互细节…',
    },
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })
  await convStore.appendEvents(third.id,[
    {
      kind:'user',
      title:'用户消息',
      text:'整理官网四个页面的上线核对项，并保留未发送草稿自动保存。',
    },
    {
      kind:'assistant',
      title:'十七°Agent',
      text:'首页、下载、文档、共创四页均已就绪。底部输入框中未发送的草稿已通过 `revision` 乐观锁自动保存，切换会话不会丢失。',
    },
  ],{nextState:'idle'})

  await convStore.save({
    draft:{
      ...emptyDraft({
        title:'早期原型草稿备份（可在归档视图一键恢复）',
        agentId:'agent.shiqi',
      }),
      id:'',
      archived:true,
    },
    expectedRevision:0,
    creationToken:crypto.randomUUID(),
  })
  for(const d of convStore.exportSnapshot().drafts||[]){
    await sessionsStore.upsert({session:{...d,statusMeta:convStore.statusMetaFor(d.id)}})
  }
}

const MIME={
  '.html':'text/html; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.png':'image/png',
  '.ico':'image/x-icon',
  '.svg':'image/svg+xml',
}

const PREVIEW_VERIFIED_SKINS=OFFICIAL_SKINS_SPEC.map(spec=>({
  ref:`${spec.packageId}:${spec.id}`,
  packageId:spec.packageId,
  id:spec.id,
  version:spec.version,
  name:spec.name,
  defaultScheme:isDarkPalette(spec.light)?'dark':'light',
  light:spec.light,
  dark:spec.dark,
}))

const BRIDGE_SCRIPT=`(() => {
  const listeners = new Set();
  async function invoke(action, args = []) {
    const res = await fetch('/__api/os', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, args }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'host bridge error');
    if (action === 'apply') {
      for (const fn of [...listeners]) { try { fn(); } catch {} }
    }
    return data.result;
  }
  window.shiqiOS = Object.freeze({
    about: () => invoke('about'),
    verifiedSkins: () => invoke('verifiedSkins'),
    syncTitleBar: () => Promise.resolve(true),
    pluginContract: () => invoke('pluginContract'),
    searchPluginService: (packageId, id, query) => invoke('searchPluginService', [packageId, id, query]),
    platformInfo: (page) => invoke('platformInfo', [page]),
    dockContributions: () => invoke('dockContributions'),
    onDockChanged: (notify) => { listeners.add(notify); return () => listeners.delete(notify); },
    checkHostUpdate: () => invoke('checkHostUpdate'),
    marketStatus: () => invoke('marketStatus'),
    catalog: () => invoke('catalog'),
    prepare: (action, id) => invoke('prepare', [action, id]),
    inspectCommunity: (url) => invoke('inspectCommunity', [url]),
    inspectCommunityListing: (id) => invoke('inspectCommunityListing', [id]),
    prepareCommunity: (action, id) => invoke('prepareCommunity', [action, id]),
    apply: (ticket) => invoke('apply', [ticket]),
    search: (query) => invoke('search', [query]),
    cancel: () => invoke('cancel'),
    copyText: async (text) => {
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(text); return true; } catch {}
      }
      return true;
    },
  });
})();
`

const MOUNT_CONV_SCRIPT=`import { openConversationSession } from '/plugins/conversation/index.mjs';
import { mountSessionsPlugin } from '/plugins/sessions/index.mjs';
import { mountContextPlugin } from '/plugins/context/index.mjs';
import { mountTracePlugin } from '/plugins/trace/index.mjs';
import { mountUsagePlugin } from '/plugins/usage/index.mjs';
import { selectActiveSkin, setSkinColorMode, syncVerifiedAppearance } from '/shell-settings.mjs';

const main = document.querySelector('main');

const transport = async (request) => {
  const res = await fetch('/__api/conversation', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  return res.json();
};

await syncVerifiedAppearance(window.shiqiOS).catch(() => []);
const providersRes = await fetch('/__api/conversation-providers').then(r => r.json()).catch(() => ({ providers: [] }));

let activeSession = null;
let autoMountEnabled = true;
let mounting = false;
let sessionsPluginEnabled = true;
let contextPluginEnabled = true;
let tracePluginEnabled = true;
let usagePluginEnabled = true;
let disposeSessionsPlugin = null;
let disposeUsagePlugin = null;
let disposeContextPlugin = null;
let disposeTracePlugin = null;

function syncCompanionPlugins() {
  if (!activeSession) {
    if (disposeSessionsPlugin) { disposeSessionsPlugin(); disposeSessionsPlugin = null; }
    if (disposeContextPlugin) { disposeContextPlugin(); disposeContextPlugin = null; }
    if (disposeTracePlugin) { disposeTracePlugin(); disposeTracePlugin = null; }
    if (disposeUsagePlugin) { disposeUsagePlugin(); disposeUsagePlugin = null; }
    return;
  }
  const wb = activeSession.controllerSession.workbench;
  if (sessionsPluginEnabled && !disposeSessionsPlugin) {
    disposeSessionsPlugin = mountSessionsPlugin(wb, { stylesheetHref: '/plugins/sessions/sessions.css' });
  } else if (!sessionsPluginEnabled && disposeSessionsPlugin) {
    disposeSessionsPlugin();
    disposeSessionsPlugin = null;
  }
  if (contextPluginEnabled && !disposeContextPlugin) {
    disposeContextPlugin = mountContextPlugin(wb, { stylesheetHref: '/plugins/context/context.css' });
  } else if (!contextPluginEnabled && disposeContextPlugin) {
    disposeContextPlugin();
    disposeContextPlugin = null;
  }
  if (usagePluginEnabled && !disposeUsagePlugin) {
    disposeUsagePlugin = mountUsagePlugin(wb, { stylesheetHref: '/plugins/usage/usage.css' });
  } else if (!usagePluginEnabled && disposeUsagePlugin) {
    disposeUsagePlugin();
    disposeUsagePlugin = null;
  }
  if (tracePluginEnabled && !disposeTracePlugin) {
    disposeTracePlugin = mountTracePlugin(wb, { stylesheetHref: '/plugins/trace/trace.css' });
  } else if (!tracePluginEnabled && disposeTracePlugin) {
    disposeTracePlugin();
    disposeTracePlugin = null;
  }
}

function syncHostFrameVisibility() {
  if (!activeSession) return;
  const hasActiveSurfaceSlot = Array.from(main.children).some(
    child => child !== activeSession.hostDiv && child.classList.contains('warm-surface-slot') && !child.hidden
  );
  if (activeSession.hostDiv.hidden !== hasActiveSurfaceSlot) {
    activeSession.hostDiv.hidden = hasActiveSurfaceSlot;
  }
}

async function mountConversation() {
  if (mounting || activeSession) return;
  mounting = true;
  autoMountEnabled = true;
  try {
    const hostDiv = document.createElement('div');
    hostDiv.dataset.pluginPackage = 'shiqi.conversation';
    hostDiv.className = 'workspace-dock conv-host-frame';
    main.append(hostDiv);
    const controllerSession = await openConversationSession(hostDiv, {
      providers: providersRes.providers || [],
      transport,
      stylesheetHref: '/plugins/conversation/conversation.css',
      brandLogoSrc: '/assets/desktop-mark-256.png',
      startOnNewTask: true,
      productionMode: true,
      onRefreshProviders: async () => {
        const fresh = await fetch('/__api/conversation-providers').then(r => r.json()).catch(() => ({ providers: [] }));
        controllerSession.setRuntimeCatalog({ providers: fresh.providers || [] });
      },
    });
    activeSession = { hostDiv, controllerSession };
    syncCompanionPlugins();
    syncHostFrameVisibility();
  } finally {
    mounting = false;
  }
}

async function unmountConversation() {
  autoMountEnabled = false;
  if (!activeSession) return;
  const s = activeSession;
  activeSession = null;
  syncCompanionPlugins();
  if (typeof s.controllerSession.flushForClose === 'function') {
    await s.controllerSession.flushForClose().catch(() => {});
  }
  s.controllerSession.dispose();
  if (s.hostDiv.parentNode === main) s.hostDiv.remove();
}

const observer = new MutationObserver(() => {
  if (activeSession && !activeSession.hostDiv.isConnected) {
    const s = activeSession;
    activeSession = null;
    syncCompanionPlugins();
    s.controllerSession.dispose();
  }
  syncHostFrameVisibility();
  if (!activeSession && autoMountEnabled && !mounting) {
    void mountConversation();
  }
});
observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });

window.__s17PreviewConv = Object.freeze({
  getSession: () => activeSession,
  mountConversation,
  unmountConversation,
  setCompanionEnabled(kind, enabled) {
    if (kind === 'sessions') {
      sessionsPluginEnabled = Boolean(enabled);
      void fetch('/__api/sessions-toggle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: sessionsPluginEnabled }),
      }).then(() => activeSession?.controllerSession?.controller?.refreshAllCatalogs?.());
    }
    if (kind === 'context') contextPluginEnabled = Boolean(enabled);
    if (kind === 'usage') usagePluginEnabled = Boolean(enabled);
    if (kind === 'trace') tracePluginEnabled = Boolean(enabled);
    syncCompanionPlugins();
  },
  setSessionsEnabled(enabled) {
    sessionsPluginEnabled = Boolean(enabled);
    void fetch('/__api/sessions-toggle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: sessionsPluginEnabled }),
    }).then(() => activeSession?.controllerSession?.controller?.refreshAllCatalogs?.());
    syncCompanionPlugins();
  },
  selectSkin: async (ref) => selectActiveSkin(ref, window.shiqiOS),
  setColorMode: async (mode) => { setSkinColorMode(mode); return syncVerifiedAppearance(window.shiqiOS); },
});

await mountConversation();
`

const EXTRA_HOST_CSS=`
main:has(> .conv-host-frame:not([hidden])):not(:has(> .warm-surface-slot:not([hidden]))) {
  overflow: hidden;
}
main:has(> .warm-surface-slot:not([hidden])) > .conv-host-frame {
  display: none !important;
}
.conv-host-frame {
  height: 100%;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.conv-host-frame[hidden] {
  display: none !important;
}
`

function readJsonBody(req,maxBytes=512*1024){
  return new Promise((resolveBody,rejectBody)=>{
    const chunks=[]
    let total=0
    req.on('data',chunk=>{
      total+=chunk.length
      if(total>maxBytes){
        rejectBody(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end',()=>{
      try{
        resolveBody(JSON.parse(Buffer.concat(chunks,total).toString('utf8')||'{}'))
      }catch(e){
        rejectBody(e)
      }
    })
    req.on('error',rejectBody)
  })
}

function sendJson(res,status,payload){
  const bytes=Buffer.from(JSON.stringify(payload),'utf8')
  res.writeHead(status,{
    'content-type':'application/json; charset=utf-8',
    'content-length':bytes.byteLength,
    'cache-control':'no-store',
  })
  res.end(bytes)
}

async function handleOsApi(action,args){
  switch(action){
    case 'about':{
      const state=await market.status().catch(()=>undefined)
      return {
        version:pkgJson.version,
        contract:HOST_CONTRIBUTION,
        platform:process.platform,
        arch:process.arch,
        packaged:false,
        nativeControl:false,
        marketVersion:state?.installed?.version??null,
        enabled:state?.enabled??false,
        hostUpdateConfigured:false,
      }
    }
    case 'pluginContract':
      return pluginInterface
    case 'verifiedSkins':
      return {settled:true,skins:PREVIEW_VERIFIED_SKINS}
    case 'platformInfo':
      return platformInfo(args[0],profileRoot,{
        getAppMetrics:()=>{
          const mem=process.memoryUsage()
          return [{memory:{workingSetSize:Math.round(mem.rss/1024),privateBytes:Math.round(mem.heapUsed/1024)}}]
        },
      })
    case 'dockContributions':
      return market.dockContributions(()=>true)
    case 'checkHostUpdate':
      return {status:'unconfigured'}
    case 'marketStatus':
      return market.status(true)
    case 'catalog':
      return market.catalog(()=>true)
    case 'prepare':
      return market.prepare(args[0],args[1])
    case 'inspectCommunity':
      return market.inspectCommunity(args[0],()=>true)
    case 'inspectCommunityListing':
      return market.inspectCommunityListing(args[0],()=>true)
    case 'prepareCommunity':
      return market.prepareCommunity(args[0],args[1])
    case 'apply':{
      const next=await market.commit(args[0],()=>true)
      if(!next.search)marketSearch.close()
      return next
    }
    case 'search':
      return market.search(args[0],marketSearch,()=>true)
    case 'searchPluginService':
      return market.searchAuthorService(args[0],args[1],args[2],(records,q)=>marketSearch.searchRecords(records,q),()=>true)
    case 'cancel':
      market.cancel()
      marketSearch.close()
      return null
    default:
      throw new Error(`unknown os action: ${action}`)
  }
}

async function serveSafeFile(res,baseDir,relPath){
  const cleanRel=relPath.replace(/^\/+/,'')
  const full=resolve(baseDir,normalize(cleanRel))
  if(!full.toLowerCase().startsWith(resolve(baseDir).toLowerCase())){
    res.writeHead(403);res.end('Forbidden');return
  }
  const info=await stat(full).catch(()=>null)
  if(!info||!info.isFile()){
    res.writeHead(404);res.end('Not Found');return
  }
  const bytes=await readFile(full)
  const mime=MIME[extname(full).toLowerCase()]||'application/octet-stream'
  res.writeHead(200,{
    'content-type':mime,
    'content-length':bytes.byteLength,
    'cache-control':'no-store',
  })
  res.end(bytes)
}

const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url||'/','http://127.0.0.1')
    const pathname=decodeURIComponent(url.pathname)

    if(req.method==='POST'&&pathname==='/__api/os'){
      const {action,args}=await readJsonBody(req)
      try{
        const result=await handleOsApi(action,Array.isArray(args)?args:[])
        sendJson(res,200,{ok:true,result})
      }catch(err){
        sendJson(res,400,{ok:false,error:String(err?.message||err)})
      }
      return
    }

    if(req.method==='POST'&&pathname==='/__api/sessions-toggle'){
      const body=await readJsonBody(req)
      previewSessionsEnabled=Boolean(body?.enabled)
      if(previewSessionsEnabled){
        for(const d of convStore.exportSnapshot().drafts||[]){
          await sessionsStore.upsert({session:{...d,statusMeta:convStore.statusMetaFor(d.id)}})
        }
      }
      sendJson(res,200,{ok:true,enabled:previewSessionsEnabled})
      return
    }

    if(req.method==='POST'&&pathname==='/__api/conversation'){
      const rpcReq=await readJsonBody(req)
      const method=rpcReq?.method
      const params=rpcReq?.params&&typeof rpcReq.params==='object'?rpcReq.params:{}
      if(previewSessionsEnabled){
        if(method==='projects.list'){sendJson(res,200,{id:rpcReq.id,ok:true,result:await sessionsStore.listProjects()});return}
        if(method==='projects.add'){sendJson(res,200,{id:rpcReq.id,ok:true,result:await sessionsStore.addProject(params)});return}
        if(method==='projects.update'){sendJson(res,200,{id:rpcReq.id,ok:true,result:await sessionsStore.updateProject(params)});return}
        if(method==='workspaces.open'){sendJson(res,200,{id:rpcReq.id,ok:true,result:await sessionsStore.openWorkspace(params)});return}
        if(method==='sessions.discoverExternal'){
          sendJson(res,200,{id:rpcReq.id,ok:true,result:await externalDiscovery.discover(params)})
          return
        }
        if(method==='sessions.importExternal'){
          const parsed=await externalDiscovery.parseForImport(String(params?.externalId||''))
          if(!parsed){
            sendJson(res,200,{id:rpcReq.id,ok:false,error:{code:'not_found',message:'external session not found',retryable:false}})
            return
          }
          const {info,events}=parsed
          let project=null
          if(info.projectPath){
            project=await sessionsStore.ensureProjectByPath({name:info.projectName,path:info.projectPath})
          }
          const safeSlug=String(info.rawSessionId||'').replace(/[^A-Za-z0-9._-]/g,'_').slice(-24)||crypto.randomUUID().slice(0,12)
          const sessionId=`ext_${info.source==='claude-code'?'cc':'cx'}_${safeSlug}`
          const sessionSummary=await sessionsStore.upsert({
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
          await convStore.importSession({session:sessionSummary,events})
          sendJson(res,200,{id:rpcReq.id,ok:true,result:{imported:true,session:sessionSummary,eventCount:events.length}})
          return
        }
        if(method==='drafts.list'){
          if(params?.query){
            const limit=params.limit||50
            const [localPage,contentRes]=await Promise.all([
              sessionsStore.list(params),
              convStore.searchContent({query:params.query,limit}),
            ])
            const byId=new Map(localPage.items.map(it=>[it.id,{...it}]))
            for(const hit of contentRes.hits||[]){
              if(byId.has(hit.sessionId)){
                byId.get(hit.sessionId).contentSnippet=buildHighlightSnippet(hit.snippet,params.query,136)
              }else{
                try{
                  const sum=await sessionsStore.get({id:hit.sessionId})
                  if(sum&&!sum.archived){
                    byId.set(sum.id,{...sum,contentSnippet:buildHighlightSnippet(hit.snippet,params.query,136)})
                  }
                }catch{}
              }
            }
            sendJson(res,200,{id:rpcReq.id,ok:true,result:{items:[...byId.values()].slice(0,limit)}})
            return
          }
          sendJson(res,200,{id:rpcReq.id,ok:true,result:await sessionsStore.list(params)})
          return
        }
      }else{
        if(method==='projects.list'){sendJson(res,200,{id:rpcReq.id,ok:true,result:{projects:[],workspace:null}});return}
        if(method==='drafts.list'){sendJson(res,200,{id:rpcReq.id,ok:true,result:{items:[]}});return}
        if(method==='sessions.discoverExternal'){sendJson(res,200,{id:rpcReq.id,ok:true,result:{counts:{total:0,claudeCode:0,codex:0},items:[]}});return}
      }
      const rpcRes=await convStore.handleRequest(rpcReq)
      if(rpcRes?.ok&&previewSessionsEnabled){
        if(method==='drafts.save'&&rpcRes.result?.id){
          const d=await convStore.get({id:rpcRes.result.id})
          await sessionsStore.upsert({session:{...d,statusMeta:convStore.statusMetaFor(d.id)}})
        }else if(method==='drafts.fork'&&rpcRes.result?.draft?.id){
          await sessionsStore.recordFork({sourceId:params.id,session:{...rpcRes.result.draft,statusMeta:convStore.statusMetaFor(rpcRes.result.draft.id)}})
        }else if(method==='drafts.remove'&&params?.id){
          await sessionsStore.remove({id:params.id})
        }else if((method==='conversation.command'||method==='conversation.handoff')&&params?.taskId){
          const d=await convStore.get({id:params.taskId})
          await sessionsStore.upsert({session:{...d,statusMeta:convStore.statusMetaFor(d.id)}})
        }else if(method==='conversation.markRead'&&params?.taskId){
          await sessionsStore.setUnread({id:params.taskId,unread:Boolean(params.unread)})
        }
      }
      sendJson(res,200,rpcRes)
      return
    }

    if(req.method==='GET'&&pathname==='/__api/conversation-providers'){
      sendJson(res,200,{providers:convStore.listAgentProviders()})
      return
    }

    if(req.method==='GET'&&pathname==='/__preview/bridge.js'){
      const b=Buffer.from(BRIDGE_SCRIPT,'utf8')
      res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','content-length':b.byteLength,'cache-control':'no-store'})
      res.end(b)
      return
    }

    if(req.method==='GET'&&pathname==='/__preview/mount-conversation.mjs'){
      const b=Buffer.from(MOUNT_CONV_SCRIPT,'utf8')
      res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','content-length':b.byteLength,'cache-control':'no-store'})
      res.end(b)
      return
    }

    if(req.method==='GET'&&pathname==='/__preview/conv-host.css'){
      const b=Buffer.from(EXTRA_HOST_CSS,'utf8')
      res.writeHead(200,{'content-type':'text/css; charset=utf-8','content-length':b.byteLength,'cache-control':'no-store'})
      res.end(b)
      return
    }

    if(req.method==='GET'&&(pathname==='/'||pathname==='/index.html')){
      const rawHtml=await readFile(join(rendererDir,'index.html'),'utf8')
      const patchedHtml=rawHtml
        .replace("connect-src 'none'","connect-src 'self'")
        .replace(
          '<script type="module" src="workspace.mjs"></script>',
          '<link rel="stylesheet" href="/__preview/conv-host.css">\n  <link rel="stylesheet" href="/plugins/conversation/conversation.css">\n  <script src="/__preview/bridge.js"></script>\n  <script type="module" src="workspace.mjs"></script>\n  <script type="module" src="/__preview/mount-conversation.mjs"></script>',
        )
      const bytes=Buffer.from(patchedHtml,'utf8')
      res.writeHead(200,{
        'content-type':'text/html; charset=utf-8',
        'content-length':bytes.byteLength,
        'cache-control':'no-store',
      })
      res.end(bytes)
      return
    }

    if(req.method==='GET'&&pathname==='/favicon.ico'){
      await serveSafeFile(res,assetsDir,'desktop-mark.png')
      return
    }

    if(req.method==='GET'&&pathname.startsWith('/assets/')){
      await serveSafeFile(res,assetsDir,pathname.slice('/assets/'.length))
      return
    }

    if(req.method==='GET'&&pathname.startsWith('/plugins/')){
      await serveSafeFile(res,pluginsDir,pathname.slice('/plugins/'.length))
      return
    }

    if(req.method==='GET'){
      await serveSafeFile(res,rendererDir,pathname)
      return
    }

    res.writeHead(405)
    res.end('Method Not Allowed')
  }catch(err){
    res.writeHead(500,{'content-type':'text/plain; charset=utf-8'})
    res.end('Internal Error: '+String(err?.message||err))
  }
})

server.listen(port,host,()=>{
  console.log(`17OS + Conversation Plugin running at http://${host}:${port}/ (isolated profile: ${profileRoot})`)
})
