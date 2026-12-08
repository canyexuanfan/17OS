import { moveDockPanel, readDockLayout, visibleDockGroups } from '../../plugins/sdk/workspace-dock-layout.mjs';
export const conversationTab = 'conversation';
const conversation = {
    instance: conversationTab,
    packageId: 'desktop.builtin.conversation',
    panelId: conversationTab
};
const grouped = (id, panels = [])=>({
        kind: 'group',
        id,
        panels,
        active: panels[0]?.instance ?? null
    });
const emptyLayout = ()=>({
        version: 1,
        active: conversationTab,
        tabs: [
            {
                id: conversationTab,
                main: grouped('conversation-main', [
                    conversation
                ])
            }
        ]
    });
export const panelLocations = [
    'tab',
    'main',
    'right',
    'bottom'
];
const panelKey = ({ packageId, panelId })=>packageId + ':' + panelId;
const unboundAuthorPanel = ({packageId})=>/^author\.[a-f0-9]{64}$/.test(packageId);
export const isConversation = (panel)=>panel.instance === conversation.instance && panel.packageId === conversation.packageId && panel.panelId === conversation.panelId;
function mainGroups(node) {
    return node.kind === 'group' ? [
        node
    ] : [
        ...mainGroups(node.first),
        ...mainGroups(node.second)
    ];
}
function tabPanels(tab) {
    return [
        ...mainGroups(tab.main),
        ...tab.right ? [
            tab.right
        ] : [],
        ...tab.bottom ? [
            tab.bottom
        ] : []
    ].flatMap((group)=>group.panels);
}
export function recoverWorkspaceDock(value) {
    const layout = readDockLayout(value);
    const home = layout?.tabs.find((tab)=>tab.id === conversationTab);
    if (!home || !layout || !mainGroups(home.main).some((group)=>group.panels.some(isConversation))) return emptyLayout();
    const panels = layout.tabs.flatMap(tabPanels);
    if (new Set(panels.map(panelKey)).size !== panels.length) return emptyLayout();
    if (panels.some((panel)=>panel.instance === conversationTab && !isConversation(panel))) return emptyLayout();
    return panels.filter(unboundAuthorPanel).reduce((current,panel)=>closeWorkspacePanel(current,panel.instance),layout);
}
function compact(node) {
    if (node.kind === 'group') return node.panels.length ? node : undefined;
    const first = compact(node.first), second = compact(node.second);
    return first && second ? {
        ...node,
        first,
        second
    } : first ?? second;
}
function tidy(layout) {
    const tabs = layout.tabs.flatMap((tab)=>{
        const main = compact(tab.main);
        const right = tab.right?.panels.length ? tab.right : undefined;
        const bottom = tab.bottom?.panels.length ? tab.bottom : undefined;
        if (!(main || right || bottom)) return [];
        return [
            {
                id: tab.id,
                main: main ?? grouped(tab.main.kind === 'group' ? tab.main.id : 'empty-' + tab.id),
                ...right ? {
                    right
                } : {},
                ...bottom ? {
                    bottom
                } : {}
            }
        ];
    });
    return readDockLayout({
        ...layout,
        tabs,
        active: tabs.some((tab)=>tab.id === layout.active) ? layout.active : conversationTab
    });
}
export function selectWorkspaceTab(layout, tab) {
    return layout.tabs.some((item)=>item.id === tab) ? {
        ...layout,
        active: tab
    } : undefined;
}
export function reorderWorkspaceTab(layout, id, offset) {
    const tabs = [
        ...layout.tabs
    ], index = tabs.findIndex((tab)=>tab.id === id);
    if (index < 0 || id === conversationTab || offset !== -1 && offset !== 1) return;
    const target = index + offset;
    const next = tabs[target], item = tabs[index];
    if (!next || !item || next.id === conversationTab) return layout;
    tabs[index] = next;
    tabs[target] = item;
    return {
        ...layout,
        tabs
    };
}
export function selectWorkspacePanel(layout, instance) {
    const tab = layout.tabs.find((tab)=>tabPanels(tab).some((panel)=>panel.instance === instance));
    if (!tab) return;
    const group = mainGroups(tab.main).find((item)=>item.panels.some((panel)=>panel.instance === instance)) ?? (tab.right?.panels.some((panel)=>panel.instance === instance) ? tab.right : tab.bottom);
    if (!group) return;
    const area = tab.right === group ? 'right' : tab.bottom === group ? 'bottom' : 'main';
    const next = moveDockPanel(layout, instance, {
        tab: tab.id,
        area,
        group: group.id
    });
    return next && {
        ...next,
        active: tab.id
    };
}
export function openWorkspacePanel(layout, page, id) {
    const existing = layout.tabs.flatMap(tabPanels).find((panel)=>panelKey(panel) === panelKey(page));
    if (existing) return selectWorkspacePanel(layout, existing.instance);
    const panel = {
        ...page,
        instance: id
    };
    return readDockLayout({
        ...layout,
        tabs: [
            ...layout.tabs,
            {
                id,
                main: grouped('view-' + id, [
                    panel
                ])
            }
        ],
        active: id
    });
}
export function moveWorkspacePanel(layout, instance, location) {
    if (instance === conversationTab) return;
    const source = layout.tabs.find((tab)=>tabPanels(tab).some((panel)=>panel.instance === instance));
    if (!source) return;
    if (location === 'tab' && source.id !== conversationTab && tabPanels(source).length === 1 && source.main.kind === 'group' && source.main.panels[0]?.instance === instance) return selectWorkspaceTab(layout, source.id);
    let staged = layout;
    let tab = conversationTab, group;
    const area = location === 'tab' ? 'main' : location;
    if (location === 'tab') {
        tab = instance;
        group = 'view-' + instance;
        if (layout.tabs.some((item)=>item.id === tab)) return;
        staged = {
            ...layout,
            tabs: [
                ...layout.tabs,
                {
                    id: tab,
                    main: grouped(group)
                }
            ]
        };
    } else {
        const home = layout.tabs.find((item)=>item.id === conversationTab);
        group = 'conversation-' + location;
        if (location === 'main' && !mainGroups(home.main).some((item)=>item.id === group)) {
            const main = {
                kind: 'split',
                axis: 'horizontal',
                ratio: 0.57,
                first: home.main,
                second: grouped(group)
            };
            staged = {
                ...layout,
                tabs: layout.tabs.map((item)=>item === home ? {
                        ...home,
                        main
                    } : item)
            };
        } else if (location !== 'main' && home[location]) {
            group = home[location].id;
        }
    }
    const moved = moveDockPanel(staged, instance, {
        tab,
        area,
        group
    });
    return moved && tidy({
        ...moved,
        active: tab
    });
}
export function closeWorkspacePanel(layout, instance) {
    if (instance === conversationTab) return;
    function remove(node) {
        if (node.kind === 'split') return {
            ...node,
            first: remove(node.first),
            second: remove(node.second)
        };
        const panels = node.panels.filter((panel)=>panel.instance !== instance);
        return {
            ...node,
            panels,
            active: node.active === instance ? panels[0]?.instance ?? null : node.active
        };
    }
    return tidy({
        ...layout,
        tabs: layout.tabs.map((tab)=>({
                ...tab,
                main: remove(tab.main),
                ...tab.right ? {
                    right: remove(tab.right)
                } : {},
                ...tab.bottom ? {
                    bottom: remove(tab.bottom)
                } : {}
            }))
    });
}
export function closeWorkspaceTab(layout, tab) {
    if (tab === conversationTab || !layout.tabs.some((item)=>item.id === tab)) return;
    return tidy({
        ...layout,
        tabs: layout.tabs.filter((item)=>item.id !== tab)
    });
}
export function workspaceDockPresentation(layout, title) {
    const admitted = (panel)=>isConversation(panel) || title(panel) !== undefined;
    const tabs = layout.tabs.flatMap((tab)=>{
        if (tab.id === conversationTab) return [
            {
                id: tab.id,
                label: undefined
            }
        ];
        const name = tabPanels(tab).map(title).find((value)=>value !== undefined);
        return name === undefined ? [] : [
            {
                id: tab.id,
                label: name
            }
        ];
    });
    const active = tabs.some((tab)=>tab.id === layout.active) ? layout.active : conversationTab;
    const tab = layout.tabs.find((item)=>item.id === active);
    const groups = visibleDockGroups({
        ...layout,
        active
    }, admitted);
    const byId = new Map(groups.map((group)=>[
            group.id,
            group
        ]));
    const width = groups.some((group)=>group.area === 'right') ? 66 : 100;
    const height = groups.some((group)=>group.area === 'bottom') ? 68 : 100;
    const cells = [];
    function visible(node) {
        return node.kind === 'group' ? byId.has(node.id) : visible(node.first) || visible(node.second);
    }
    function add(node, rect) {
        if (node.kind === 'group') {
            const group = byId.get(node.id);
            if (group) cells.push({
                ...group,
                ...rect
            });
            return;
        }
        if (!visible(node.first)) {
            add(node.second, rect);
            return;
        }
        if (!visible(node.second)) {
            add(node.first, rect);
            return;
        }
        if (node.axis === 'horizontal') {
            const left = rect.width * node.ratio;
            add(node.first, {
                ...rect,
                width: left
            });
            add(node.second, {
                ...rect,
                x: rect.x + left,
                width: rect.width - left
            });
        } else {
            const top = rect.height * node.ratio;
            add(node.first, {
                ...rect,
                height: top
            });
            add(node.second, {
                ...rect,
                y: rect.y + top,
                height: rect.height - top
            });
        }
    }
    add(tab.main, {
        x: 0,
        y: 0,
        width,
        height
    });
    if (tab.right) add(tab.right, {
        x: width,
        y: 0,
        width: 100 - width,
        height
    });
    if (tab.bottom) add(tab.bottom, {
        x: 0,
        y: height,
        width: 100,
        height: 100 - height
    });
    return {
        active,
        tabs,
        cells
    };
}
