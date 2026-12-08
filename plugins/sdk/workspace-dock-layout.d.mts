export type DockPanel = { instance: string; packageId: string; panelId: string }
export type DockGroup = { kind: 'group'; id: string; active: string | null; panels: DockPanel[] }
export type DockNode = DockGroup | { kind: 'split'; axis: 'horizontal' | 'vertical'; ratio: number; first: DockNode; second: DockNode }
export type DockTab = { id: string; main: DockNode; right?: DockGroup; bottom?: DockGroup }
export type DockLayout = { version: 1; active: string; tabs: DockTab[] }
export type DockArea = 'main' | 'right' | 'bottom'
export type DockTarget = { tab: string; area: DockArea; group: string }

export function readDockLayout(value:unknown):DockLayout|undefined
export function moveDockPanel(layout:DockLayout,instance:string,target:DockTarget):DockLayout|undefined
export function visibleDockGroups(layout:DockLayout,admitted:(panel:DockPanel)=>boolean):{area:DockArea;id:string;panels:DockPanel[];active:DockPanel}[]
