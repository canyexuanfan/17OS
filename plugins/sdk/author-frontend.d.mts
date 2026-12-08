import type {DockLayout} from './workspace-dock-layout.mjs'

export const AUTHOR_FRONTEND_FILE:'host-frontend.v1.json'
export const AUTHOR_FRONTEND:'s17.desktop.frontend/1'
export const AUTHOR_SETTINGS_BYTES:4096
type BaseField={id:string;label:string}
export type AuthorField=BaseField & (
  {type:'text';default:string;required:boolean;maxLength:number} |
  {type:'boolean';default:boolean} |
  {type:'integer';default:number;min:number;max:number} |
  {type:'select';default:string;options:{value:string;label:string}[]}
)
export type AuthorForm={id:string;view:string;version:number;fields:AuthorField[]}
export type AuthorAction={id:string;title:string;kind:'open-view'|'notice';target:string}
export type AuthorDeclaration={id:string} & (
  {kind:'skin';data:{tokens:Record<string,string>}} |
  {kind:'layout'|'workspace-preset';data:{title:string;layout:DockLayout}} |
  {kind:'language';data:{locale:string;messages:Record<string,string>}} |
  {kind:'keymap';data:{bindings:{shortcut:string;action:string}[]}} |
  {kind:'mode';data:{title:string;summary:string}}
)
export type AuthorFrontend={
  schema:typeof AUTHOR_FRONTEND; views:{id:string;actions:string[]}[];actions:AuthorAction[];forms:AuthorForm[];
  declarations:AuthorDeclaration[]
}
export type SettingsValues=Record<string,string|boolean|number>
export type AuthorFrontendBinding={digest:`sha256:${string}`;activation:string;id:string}
export type AuthorActionEffect={kind:'notice';text:string}|{kind:'panel'|'settings';packageId:string;panelId:string}
export type AuthorSettingsSnapshot={revision:number;values:SettingsValues}
export type AuthorSettingsSave=({status:'saved'} & AuthorSettingsSnapshot)|
  {status:'invalid';fields:string[]}|{status:'conflict'|'too-large'}
export function admitAuthorFrontend(value:unknown):value is AuthorFrontend
export function validateAuthorSettings(fields:readonly AuthorField[],values:unknown):
  {status:'valid';values:SettingsValues}|{status:'invalid';fields:string[]}
