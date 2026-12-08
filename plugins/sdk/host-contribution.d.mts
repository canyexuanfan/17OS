export const HOST_CONTRIBUTION:'s17.desktop.contribution/1'
export const CONTRIBUTION_POINTS:Readonly<{
  view:readonly ['rail','global-tab','panel','settings','conversation-tab','composer','artifact','open-file']
  action:readonly ['command','search','task-menu','notification','status','editor']
  declaration:readonly ['skin','layout','language','keymap','form','mode','workspace-preset']
  provider:readonly ['conversation','sessions','workspace','file-ledger','settings','configuration','credentials',
    'context','memory','agent','harness','model-routing','market']
  service:readonly ['tool','skill','mcp','connector','hook','workflow','automation','service','job','runner']
  distribution:readonly ['catalog','package-source','package-recovery','sub-plugin']
}>
export const CONTRIBUTION_SCOPES:readonly ['window','user','workspace','session','task','run']
type Family=keyof typeof CONTRIBUTION_POINTS
type Scope=(typeof CONTRIBUTION_SCOPES)[number]
type Point=Readonly<{[K in Family]:{family:K;point:(typeof CONTRIBUTION_POINTS)[K][number]}}[Family]>
export const CONTRIBUTION_RULES:Readonly<{[K in Family]:Readonly<Record<(typeof CONTRIBUTION_POINTS)[K][number],readonly Scope[]>>}>
export function isContributionScope(address:Readonly<{family:string;point:string}>,scope:string):boolean
export type HostContribution=Readonly<Point & {contract:typeof HOST_CONTRIBUTION;id:string;scope:Scope;required:boolean;
  permissions:readonly string[]}>
export type ContributionAdmission={status:'supported';declaration:HostContribution}|
  {status:'optional-unavailable'}|{status:'required-unavailable'}|{status:'invalid'}
export function admitHostContribution(value:unknown,supports:(address:Point,scope:Scope)=>boolean):ContributionAdmission
