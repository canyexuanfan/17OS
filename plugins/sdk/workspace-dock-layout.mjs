const maxTabs = 12;
const maxNodes = 64;
const maxDepth = 6;
const maxPanels = 48;
const identifier = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const isId = (value)=>typeof value === 'string' && identifier.test(value);
function record(value, required, optional = []) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const keys = Reflect.ownKeys(value);
    return required.every((key)=>Object.hasOwn(value, key)) && keys.every((key)=>typeof key === 'string' && (required.includes(key) || optional.includes(key)));
}
export function readDockLayout(value) {
    if (!record(value, [
        'version',
        'active',
        'tabs'
    ]) || value.version !== 1 || !isId(value.active) || !Array.isArray(value.tabs) || !value.tabs.length || value.tabs.length > maxTabs) return;
    const tabs = new Set(), groups = new Set(), instances = new Set();
    let nodes = 0;
    function admit(node, depth, side = false) {
        if (++nodes > maxNodes || depth > maxDepth) return false;
        if (!side && record(node, [
            'kind',
            'axis',
            'ratio',
            'first',
            'second'
        ]) && node.kind === 'split') {
            return (node.axis === 'horizontal' || node.axis === 'vertical') && typeof node.ratio === 'number' && node.ratio >= 0.15 && node.ratio <= 0.85 && admit(node.first, depth + 1) && admit(node.second, depth + 1);
        }
        if (!record(node, [
            'kind',
            'id',
            'active',
            'panels'
        ]) || node.kind !== 'group' || !isId(node.id) || groups.has(node.id) || !Array.isArray(node.panels) || node.panels.length > maxPanels - instances.size) return false;
        groups.add(node.id);
        const members = new Set();
        for (const panel of node.panels){
            if (!record(panel, [
                'instance',
                'packageId',
                'panelId'
            ]) || !isId(panel.instance) || !isId(panel.packageId) || !isId(panel.panelId) || instances.has(panel.instance)) return false;
            instances.add(panel.instance);
            members.add(panel.instance);
        }
        return members.size ? isId(node.active) && members.has(node.active) : node.active === null;
    }
    for (const tab of value.tabs){
        if (!record(tab, [
            'id',
            'main'
        ], [
            'right',
            'bottom'
        ]) || !isId(tab.id) || tabs.has(tab.id) || !admit(tab.main, 0) || Object.hasOwn(tab, 'right') && !admit(tab.right, 0, true) || Object.hasOwn(tab, 'bottom') && !admit(tab.bottom, 0, true)) return;
        tabs.add(tab.id);
    }
    return tabs.has(value.active) ? value : undefined;
}
function groupsOf(node) {
    return node.kind === 'group' ? [
        node
    ] : [
        ...groupsOf(node.first),
        ...groupsOf(node.second)
    ];
}
function groupsIn(tab, area) {
    return !area ? [
        ...groupsIn(tab, 'main'),
        ...groupsIn(tab, 'right'),
        ...groupsIn(tab, 'bottom')
    ] : area === 'main' ? groupsOf(tab.main) : tab[area] ? [
        tab[area]
    ] : [];
}
function retain(layout, update) {
    function main(node) {
        return node.kind === 'group' ? update(node) : {
            ...node,
            first: main(node.first),
            second: main(node.second)
        };
    }
    return {
        ...layout,
        tabs: layout.tabs.map((tab)=>({
                ...tab,
                main: main(tab.main),
                ...tab.right ? {
                    right: update(tab.right)
                } : {},
                ...tab.bottom ? {
                    bottom: update(tab.bottom)
                } : {}
            }))
    };
}
export function moveDockPanel(layout, instance, target) {
    const destination = layout.tabs.find((tab)=>tab.id === target.tab);
    const source = layout.tabs.flatMap((tab)=>groupsIn(tab)).find((group)=>group.panels.some((panel)=>panel.instance === instance));
    if (!destination || !source) return;
    const group = groupsIn(destination, target.area).find((item)=>item.id === target.group);
    if (!group && (target.area === 'main' || destination[target.area])) return;
    const panel = source.panels.find((item)=>item.instance === instance);
    const moved = retain(layout, (item)=>{
        if (item === group) return item === source ? {
            ...item,
            active: instance
        } : {
            ...item,
            panels: [
                ...item.panels,
                panel
            ],
            active: instance
        };
        if (item !== source) return item;
        const panels = item.panels.filter((item)=>item.instance !== instance);
        return {
            ...item,
            panels,
            active: item.active === instance ? panels[0]?.instance ?? null : item.active
        };
    });
    if (!group && target.area !== 'main') {
        const tab = moved.tabs.find((tab)=>tab.id === target.tab);
        tab[target.area] = {
            kind: 'group',
            id: target.group,
            panels: [
                panel
            ],
            active: instance
        };
    }
    return readDockLayout(moved);
}
export function visibleDockGroups(layout, admitted) {
    const tab = layout.tabs.find((item)=>item.id === layout.active);
    if (!tab) return [];
    return [
        'main',
        'right',
        'bottom'
    ].flatMap((area)=>groupsIn(tab, area).flatMap((group)=>{
            const panels = group.panels.filter(admitted);
            if (!panels.length) return [];
            return [
                {
                    area,
                    id: group.id,
                    panels,
                    active: panels.find((panel)=>panel.instance === group.active) ?? panels[0]
                }
            ];
        }));
}
