import {
  CONVERSATION_PACKAGE,
  conversationHostContributions,
  conversationPageContributions,
} from './contracts.mjs'
import {ConversationStore,ConversationStoreError} from './store.mjs'
import {createConversationController} from './controller.mjs'
import {mountConversationView} from './view.mjs'
import {createDraftExtensionApi} from './plugin-api.mjs'
import {
  applyTriggerReplacement,
  cycleTriggerIndex,
  detectInputTrigger,
  filterTriggerItems,
  resolveTriggerKeyAction,
} from './input-trigger.mjs'
import {MAX_MARKDOWN_BYTES,decodeEntities,parseDiffFence,renderMarkdown,safeUrl,tokenizeCodeLine} from './markdown.mjs'
import {
  classifyToolSemantic,
  computeInlineDiffRows,
  extractActiveQuestionEvent,
  extractLatestTodoSnapshot,
  headTailCap,
  parseAnsiSegments,
  renderQuestionCard,
  renderSemanticToolCard,
} from './tool-cards.mjs'
import {
  CONVERSATION_LOCALE_ZH_CN,
  convText,
  getConversationLocale,
  resetConversationLocale,
  setConversationLocale,
  subscribeConversationLocale,
} from './ui-text.mjs'

export * from './contracts.mjs'
export {
  CONVERSATION_LOCALE_ZH_CN,
  ConversationStore,
  ConversationStoreError,
  MAX_MARKDOWN_BYTES,
  applyTriggerReplacement,
  classifyToolSemantic,
  computeInlineDiffRows,
  convText,
  createConversationController,
  createDraftExtensionApi,
  cycleTriggerIndex,
  decodeEntities,
  detectInputTrigger,
  extractActiveQuestionEvent,
  extractLatestTodoSnapshot,
  filterTriggerItems,
  getConversationLocale,
  headTailCap,
  mountConversationView,
  parseAnsiSegments,
  parseDiffFence,
  renderMarkdown,
  renderQuestionCard,
  renderSemanticToolCard,
  resetConversationLocale,
  resolveTriggerKeyAction,
  safeUrl,
  setConversationLocale,
  subscribeConversationLocale,
  tokenizeCodeLine,
}

/**
 * Registers `shiqi.conversation` pages & scoped settings into 17OS `CentralPageRegistry`.
 */
export function registerConversationPlugin(registry,packageId=CONVERSATION_PACKAGE){
  const pages=conversationPageContributions(packageId)
  registry.register(packageId,pages)
  return ()=>registry.unregister(packageId)
}

/**
 * Creates a full wired Conversation Management session inside a host container / dock pane,
 * exposing `menuRegistry`, `inspectorRegistry`, and `composerRegistry` for decoupled sibling
 * plugins (`shiqi.context`, `shiqi.trace`, etc.) to mount and release on demand.
 */
export async function openConversationSession(container,{
  store=new ConversationStore(),
  transport=req=>store.handleRequest(req),
  providers,
  modelCatalog=[],
  externalModelCatalog=[],
  menuContributions=[],
  inspectorContributions=[],
  composerContributions=[],
  stylesheetHref=new URL('./conversation.css',import.meta.url).href,
  brandLogoSrc,
  startOnNewTask=true,
  productionMode=false,
  defaultSidebarOpen,
  hostHandlesHomeSidebar=false,
  onHomeSidebarStateChange,
  onToggleHostRail,
  onRefreshProviders,
  copyText,
  signal,
  onDispose,
  autoSaveMs,
  pageSize,
}={}){
  const controller=createConversationController({
    transport,
    signal,
    onDispose,
    autoSaveMs,
    pageSize,
    startOnNewTask,
  })
  await controller.initialize()
  const mounted=mountConversationView(container,{
    controller,
    providers:Array.isArray(providers)?providers:(typeof store.listAgentProviders==='function'?store.listAgentProviders():[]),
    modelCatalog,
    externalModelCatalog,
    menuContributions,
    inspectorContributions,
    composerContributions,
    stylesheetHref,
    ...(brandLogoSrc?{brandLogoSrc}:{}),
    productionMode,
    defaultSidebarOpen,
    hostHandlesHomeSidebar,
    onHomeSidebarStateChange,
    onToggleHostRail,
    onRefreshProviders,
    copyText,
    signal,
    onDispose,
  })
  return {
    store,
    controller,
    root:mounted.root,
    workbench:mounted,
    menuRegistry:mounted.menuRegistry,
    inspectorRegistry:mounted.inspectorRegistry,
    composerRegistry:mounted.composerRegistry,
    registerSessionManager:mounted.registerSessionManager,
    setRuntimeCatalog:opts=>mounted.setRuntimeCatalog(opts),
    openHomeNewTask:opts=>mounted.openHomeNewTask(opts),
    isCloseReady:()=>controller.isCloseReady(),
    flushForClose:()=>controller.flushForClose(),
    dispose(){
      mounted.destroy()
      controller.dispose()
    },
  }
}

export default {
  packageId:CONVERSATION_PACKAGE,
  hostContributions:conversationHostContributions,
  pageContributions:conversationPageContributions,
  registerConversationPlugin,
  openConversationSession,
}
