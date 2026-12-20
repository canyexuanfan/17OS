export const SETTINGS_PLACEMENT_FILE='host-settings-placement.v1.json'
export const SETTINGS_PLACEMENT_SCHEMA='s17.desktop.settings-placement/1'
export const SYSTEM_SETTINGS_TARGETS=Object.freeze(['general','placements','shortcuts','storage','diagnostics','about'])
export const SETTINGS_CATEGORY_TARGETS=Object.freeze([
  'cat:account','cat:runtime','cat:agent','cat:conversation','cat:devtools','cat:presets',
  'cat:network','cat:security','cat:extensions',
])

export function isSettingsPlacementTarget(target){
  if(typeof target!=='string')return false
  if(SYSTEM_SETTINGS_TARGETS.includes(target)||SETTINGS_CATEGORY_TARGETS.includes(target))return true
  const prefix='cat:custom:'
  if(!target.startsWith(prefix))return false
  const label=target.slice(prefix.length)
  return label.length>0&&label.length<=80&&label===label.trim().toLowerCase()&&
    !/[\x00-\x1f\x7f]/.test(label)
}
