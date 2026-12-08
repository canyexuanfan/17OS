import {admitHostContribution,HOST_CONTRIBUTION} from '../plugins/sdk/host-contribution.mjs'
import {MARKETPLACE} from '../plugins/marketplace/catalog.mjs'
import {supportsContribution} from './plugin-interface.mjs'

// Only the verified, installed declaration supplies a panel. A layout may keep
// its reference after revocation, but cannot create a contribution.
export function installedDockContributions(status){
  if(!status?.enabled||!status.installed)return []
  const panelId='professional.'+MARKETPLACE
  const accepted=admitHostContribution({
    contract:HOST_CONTRIBUTION,id:panelId,family:'view',point:'panel',scope:'user',
    required:true,permissions:[],
  },(address,scope)=>supportsContribution(address,scope,'marketplace-declaration'))
  if(accepted.status!=='supported')return []
  return [{
    packageId:MARKETPLACE,panelId,title:'插件市场',version:status.installed.version,
    search:status.installed.search===true,
  }]
}
