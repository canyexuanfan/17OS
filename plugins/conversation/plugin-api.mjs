import {MAX_ATTACHMENTS,contextAttachment,fileAttachment} from './contracts.mjs'
import {convText} from './ui-text.mjs'

const PLUGIN_NS=/^[a-z0-9][a-z0-9.-]{1,63}$/
const SETTING_KEY=/^[A-Za-z0-9_.-]{1,64}$/
export const pluginCapsuleKey=ns=>`plugin:${ns}`

/**
 * The narrow data API the conversation plugin hands to sibling plugins. Plugins never receive
 * the controller: they read immutable state snapshots and may only (a) add validated attachments
 * and (b) keep small settings in their OWN namespaced per-task capsule. Draft title, text,
 * revision, permission mode and every timeline command stay owned by the conversation plugin.
 */
export function createDraftExtensionApi(controller){
  if(!controller||typeof controller.getState!=='function'||typeof controller.patchDraft!=='function'){
    throw Error('createDraftExtensionApi requires a conversation controller')
  }
  return Object.freeze({
    limits:Object.freeze({maxAttachments:MAX_ATTACHMENTS}),
    getState:()=>controller.getState(),
    addAttachment(input){
      const draft=controller.getState().activeDraft
      if(!draft)return convText('att.errNoActiveDraft')
      if((draft.attachments||[]).length>=MAX_ATTACHMENTS)return convText('att.errLimitReached',{max:MAX_ATTACHMENTS})
      let attachment
      try{
        attachment=input?.kind==='context'
          ?contextAttachment(String(input.content||''))
          :fileAttachment({name:input?.name,path:input?.path,kind:input?.kind})
      }catch(err){
        return err?.message||convText('att.errContentInvalid')
      }
      controller.patchDraft(draft.id,{attachments:[...(draft.attachments||[]),attachment]})
      return undefined
    },
    getTaskSetting(ns,key){
      if(!PLUGIN_NS.test(String(ns)))return undefined
      const capsule=controller.getState().activeDraft?.viewState?.[pluginCapsuleKey(ns)]
      return capsule&&typeof capsule==='object'?capsule[key]:undefined
    },
    setTaskSetting(ns,key,value){
      if(!PLUGIN_NS.test(String(ns))||typeof key!=='string'||!SETTING_KEY.test(key))return false
      if(!['string','number','boolean'].includes(typeof value))return false
      if(typeof value==='string'&&value.length>200)return false
      if(typeof value==='number'&&!Number.isFinite(value))return false
      const draft=controller.getState().activeDraft
      if(!draft)return false
      return controller.patchDraft(draft.id,current=>{
        const capsuleKey=pluginCapsuleKey(ns)
        const prev=current.viewState?.[capsuleKey]
        const capsule=prev&&typeof prev==='object'&&!Array.isArray(prev)?prev:{}
        return {viewState:{...(current.viewState||{}),[capsuleKey]:{...capsule,[key]:value}}}
      })
    },
  })
}
