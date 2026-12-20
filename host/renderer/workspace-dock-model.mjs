import { moveDockPanel, readDockLayout, visibleDockGroups } from '../../plugins/sdk/workspace-dock-layout.mjs';

export const conversationTab = 'conversation';
const conversation = {
  instance: conversationTab,
  packageId: 'desktop.builtin.conversation',
  panelId: conversationTab,
};
const grouped = (id, panels = []) => ({
  kind: 'group',
  id,
  panels,
  active: panels[0]?.instance ?? null,
});
const emptyLayout = () => ({
  version: 1,
  active: conversationTab,
  tabs: [
    {
      id: conversationTab,
      main: grouped('conversation-main', [conversation]),
    },
  ],
});
export const panelLocations = ['tab', 'main', 'right', 'bottom'];

const clamp = (val, min, max) => Math.min(max, Math.max(min, val));
const panelKey = ({ packageId, panelId }) => packageId + ':' + panelId;
const unboundAuthorPanel = ({ packageId }) => /^author\.[a-f0-9]{64}$/.test(packageId);

export const isConversation = (panel) =>
  Boolean(panel) &&
  panel.instance === conversation.instance &&
  panel.packageId === conversation.packageId &&
  panel.panelId === conversation.panelId;

function mainGroups(node) {
  return node.kind === 'group' ? [node] : [...mainGroups(node.first), ...mainGroups(node.second)];
}

function mainDepth(node) {
  return node.kind === 'group' ? 0 : 1 + Math.max(mainDepth(node.first), mainDepth(node.second));
}

export function tabPanels(tab) {
  return [
    ...mainGroups(tab.main),
    ...(tab.right ? [tab.right] : []),
    ...(tab.bottom ? [tab.bottom] : []),
  ].flatMap((group) => group.panels);
}

export function findWorkspacePanelLocation(layout, target) {
  if (!layout || !Array.isArray(layout.tabs) || !target) return undefined;
  const byInstance = typeof target === 'string' ? target : null;
  const byKey = !byInstance && target.packageId && target.panelId ? panelKey(target) : null;
  if (!byInstance && !byKey) return undefined;
  const matches = (p) => (byInstance ? p.instance === byInstance : panelKey(p) === byKey);
  for (const tab of layout.tabs) {
    for (const group of mainGroups(tab.main)) {
      const panel = group.panels.find(matches);
      if (panel) return { tabId: tab.id, area: 'main', groupId: group.id, panel };
    }
    if (tab.right) {
      const panel = tab.right.panels.find(matches);
      if (panel) return { tabId: tab.id, area: 'right', groupId: tab.right.id, panel };
    }
    if (tab.bottom) {
      const panel = tab.bottom.panels.find(matches);
      if (panel) return { tabId: tab.id, area: 'bottom', groupId: tab.bottom.id, panel };
    }
  }
  return undefined;
}

export function recoverWorkspaceDock(value) {
  const layout = readDockLayout(value);
  const home = layout?.tabs.find((tab) => tab.id === conversationTab);
  if (!home || !layout || !mainGroups(home.main).some((group) => group.panels.some(isConversation))) {
    return emptyLayout();
  }
  const panels = layout.tabs.flatMap(tabPanels);
  if (new Set(panels.map(panelKey)).size !== panels.length) return emptyLayout();
  if (panels.some((panel) => panel.instance === conversationTab && !isConversation(panel))) {
    return emptyLayout();
  }
  return panels
    .filter(unboundAuthorPanel)
    .reduce((current, panel) => closeWorkspacePanel(current, panel.instance), layout);
}

function compact(node) {
  if (node.kind === 'group') return node.panels.length ? node : undefined;
  const first = compact(node.first),
    second = compact(node.second);
  return first && second ? { ...node, first, second } : first ?? second;
}

function tidy(layout) {
  const tabs = layout.tabs.flatMap((tab) => {
    const main = compact(tab.main);
    const right = tab.right?.panels.length ? tab.right : undefined;
    const bottom = tab.bottom?.panels.length ? tab.bottom : undefined;
    if (!(main || right || bottom)) return [];
    return [
      {
        id: tab.id,
        main: main ?? grouped(tab.main.kind === 'group' ? tab.main.id : 'empty-' + tab.id),
        ...(right ? { right } : {}),
        ...(bottom ? { bottom } : {}),
      },
    ];
  });
  return readDockLayout({
    ...layout,
    tabs,
    active: tabs.some((tab) => tab.id === layout.active) ? layout.active : conversationTab,
  });
}

export function selectWorkspaceTab(layout, tab) {
  return layout.tabs.some((item) => item.id === tab) ? { ...layout, active: tab } : undefined;
}

export function reorderWorkspaceTab(layout, id, offset) {
  const tabs = [...layout.tabs],
    index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0 || id === conversationTab || (offset !== -1 && offset !== 1)) return;
  const target = index + offset;
  const next = tabs[target],
    item = tabs[index];
  if (!next || !item || next.id === conversationTab) return layout;
  tabs[index] = next;
  tabs[target] = item;
  return { ...layout, tabs };
}

export function selectWorkspacePanel(layout, instance) {
  const tab = layout.tabs.find((tab) => tabPanels(tab).some((panel) => panel.instance === instance));
  if (!tab) return;
  const group =
    mainGroups(tab.main).find((item) => item.panels.some((panel) => panel.instance === instance)) ??
    (tab.right?.panels.some((panel) => panel.instance === instance) ? tab.right : tab.bottom);
  if (!group) return;
  const area = tab.right === group ? 'right' : tab.bottom === group ? 'bottom' : 'main';
  const next = moveDockPanel(layout, instance, {
    tab: tab.id,
    area,
    group: group.id,
  });
  return next && { ...next, active: tab.id };
}

export function openWorkspacePanel(layout, page, id) {
  const existing = layout.tabs.flatMap(tabPanels).find((panel) => panelKey(panel) === panelKey(page));
  if (existing) return selectWorkspacePanel(layout, existing.instance);
  const panel = { ...page, instance: id };
  return readDockLayout({
    ...layout,
    tabs: [
      ...layout.tabs,
      {
        id,
        main: grouped('view-' + id, [panel]),
      },
    ],
    active: id,
  });
}

export function moveWorkspacePanel(layout, instance, location) {
  if (instance === conversationTab) return;
  const source = layout.tabs.find((tab) => tabPanels(tab).some((panel) => panel.instance === instance));
  if (!source) return;
  if (
    location === 'tab' &&
    source.id !== conversationTab &&
    tabPanels(source).length === 1 &&
    source.main.kind === 'group' &&
    source.main.panels[0]?.instance === instance
  ) {
    return selectWorkspaceTab(layout, source.id);
  }
  let staged = layout;
  let tab = conversationTab,
    group;
  const area = location === 'tab' ? 'main' : location;
  if (location === 'tab') {
    tab = instance;
    group = 'view-' + instance;
    if (layout.tabs.some((item) => item.id === tab)) return;
    staged = {
      ...layout,
      tabs: [...layout.tabs, { id: tab, main: grouped(group) }],
    };
  } else {
    const home = layout.tabs.find((item) => item.id === conversationTab);
    group = 'conversation-' + location;
    if (location === 'main' && !mainGroups(home.main).some((item) => item.id === group)) {
      const main = {
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.5,
        first: home.main,
        second: grouped(group),
      };
      staged = {
        ...layout,
        tabs: layout.tabs.map((item) => (item === home ? { ...home, main } : item)),
      };
    } else if (location !== 'main' && home[location]) {
      group = home[location].id;
    }
  }
  const moved = moveDockPanel(staged, instance, { tab, area, group });
  return moved && tidy({ ...moved, active: tab });
}

export function openWorkspacePanelInTabArea(
  layout,
  page,
  id,
  area = 'right',
  targetGroupId = null,
  targetTabId = layout.active,
) {
  const destTab =
    layout.tabs.find((item) => item.id === targetTabId) ??
    layout.tabs.find((item) => item.id === conversationTab);
  if (!destTab || !['right', 'bottom', 'main'].includes(area)) return undefined;
  const destId = destTab.id;
  const existing = layout.tabs.flatMap(tabPanels).find((panel) => panelKey(panel) === panelKey(page));

  if (existing) {
    if (existing.instance === conversationTab) return undefined;
    if (area === 'main' && targetGroupId && mainGroups(destTab.main).some((g) => g.id === targetGroupId)) {
      const moved = moveDockPanel(layout, existing.instance, {
        tab: destId,
        area: 'main',
        group: targetGroupId,
      });
      return moved && tidy({ ...moved, active: destId });
    }
    return moveWorkspacePanelToDropZone(layout, existing.instance, {
      kind: 'area',
      area,
      tabId: destId,
      ...(targetGroupId ? { groupId: targetGroupId } : {}),
    });
  }

  const panel = { packageId: page.packageId, panelId: page.panelId, instance: id };
  let nextTabs;
  if (area === 'right' || area === 'bottom') {
    const prevGroup = destTab[area];
    const groupId = prevGroup?.id ?? destId.slice(0, 48) + '-' + area;
    const nextGroup = {
      kind: 'group',
      id: groupId,
      panels: [...(prevGroup?.panels ?? []), panel],
      active: panel.instance,
    };
    nextTabs = layout.tabs.map((item) => (item === destTab ? { ...destTab, [area]: nextGroup } : item));
  } else {
    const groups = mainGroups(destTab.main);
    const primaryNonHomeGroupId = destId !== conversationTab ? groups[0]?.id : null;
    const chosenGroup =
      (targetGroupId && groups.find((g) => g.id === targetGroupId)) ||
      groups.find((g) => !g.panels.some(isConversation) && g.id !== primaryNonHomeGroupId) ||
      null;
    if (chosenGroup) {
      function appendToGroup(node) {
        if (node.kind === 'split') {
          return { ...node, first: appendToGroup(node.first), second: appendToGroup(node.second) };
        }
        if (node.id !== chosenGroup.id) return node;
        return { ...node, panels: [...node.panels, panel], active: panel.instance };
      }
      nextTabs = layout.tabs.map((item) => (item === destTab ? { ...destTab, main: appendToGroup(destTab.main) } : item));
    } else {
      if (mainDepth(destTab.main) >= 5) return undefined;
      const splitGroupId =
        targetGroupId && !groups.some((g) => g.id === targetGroupId)
          ? targetGroupId
          : destId.slice(0, 36) + '-col-' + id.slice(0, 8);
      const colCount = groups.length + 1;
      const ratio = clamp(Number(((colCount - 1) / colCount).toFixed(3)), 0.2, 0.8);
      const nextMain = {
        kind: 'split',
        axis: 'horizontal',
        ratio,
        first: destTab.main,
        second: grouped(splitGroupId, [panel]),
      };
      nextTabs = layout.tabs.map((item) => (item === destTab ? { ...destTab, main: nextMain } : item));
    }
  }
  return readDockLayout({
    ...layout,
    active: destId,
    tabs: nextTabs,
  });
}

export function openWorkspacePanelInHomeArea(layout, page, id, area = 'right', targetGroupId = null) {
  return openWorkspacePanelInTabArea(layout, page, id, area, targetGroupId, conversationTab);
}

export function splitWorkspaceTabMain(layout, page, id, targetTabId = layout.active, side = 'right') {
  const destTab =
    layout.tabs.find((item) => item.id === targetTabId) ??
    layout.tabs.find((item) => item.id === conversationTab);
  if (!destTab || mainDepth(destTab.main) >= 5) return undefined;
  const destId = destTab.id;
  const groups = mainGroups(destTab.main);
  const newGroupId = destId.slice(0, 36) + '-col-' + id.slice(0, 8);
  const isVertAxis = side === 'top' || side === 'bottom';
  const putFirst = side === 'left' || side === 'top';
  const colCount = groups.length + 1;
  const ratio = putFirst
    ? clamp(Number((1 / colCount).toFixed(3)), 0.2, 0.8)
    : clamp(Number(((colCount - 1) / colCount).toFixed(3)), 0.2, 0.8);
  const axis = isVertAxis ? 'vertical' : 'horizontal';
  const existing = layout.tabs.flatMap(tabPanels).find((panel) => panelKey(panel) === panelKey(page));

  if (existing) {
    if (existing.instance === conversationTab) return undefined;
    return moveWorkspacePanelToDropZone(layout, existing.instance, {
      kind: 'split-main',
      side,
      tabId: destId,
    });
  }

  const panel = { packageId: page.packageId, panelId: page.panelId, instance: id };
  const newGroup = grouped(newGroupId, [panel]);
  return readDockLayout({
    ...layout,
    active: destId,
    tabs: layout.tabs.map((item) =>
      item === destTab
        ? {
            ...destTab,
            main: {
              kind: 'split',
              axis,
              ratio,
              first: putFirst ? newGroup : destTab.main,
              second: putFirst ? destTab.main : newGroup,
            },
          }
        : item
    ),
  });
}

export function splitWorkspaceHomeColumn(layout, page, id) {
  return splitWorkspaceTabMain(layout, page, id, conversationTab, 'right');
}

export function moveWorkspacePanelToDropZone(layout, instance, zone) {
  if (!zone || typeof zone !== 'object' || instance === conversationTab) return undefined;
  const source = layout.tabs.find((tab) => tabPanels(tab).some((panel) => panel.instance === instance));
  if (!source) return undefined;

  if (zone.kind === 'tab') {
    return moveWorkspacePanel(layout, instance, 'tab');
  }

  let destId = zone.tabId || layout.active || conversationTab;
  let destTab = layout.tabs.find((item) => item.id === destId);
  if (!destTab) {
    destId = conversationTab;
    destTab = layout.tabs.find((item) => item.id === conversationTab);
  }
  if (!destTab) return undefined;

  // If moving the SOLE panel of a non-Home tab into right/bottom/split without another panel on that tab, dock into Home
  if (source.id === destId && destId !== conversationTab && tabPanels(source).length <= 1) {
    destId = conversationTab;
    destTab = layout.tabs.find((item) => item.id === conversationTab);
    if (!destTab) return undefined;
  }

  if (zone.kind === 'group' && zone.groupId) {
    const area = zone.area || (destTab.right?.id === zone.groupId ? 'right' : destTab.bottom?.id === zone.groupId ? 'bottom' : 'main');
    const moved = moveDockPanel(layout, instance, {
      tab: destId,
      area,
      group: zone.groupId,
    });
    return moved && tidy({ ...moved, active: destId });
  }

  if (zone.kind === 'split-main') {
    const side = ['left', 'right', 'top', 'bottom'].includes(zone.side) ? zone.side : 'right';
    // Prevent splitting a single-panel main group against itself when no other panel remains in main
    const mainPanels = mainGroups(destTab.main).flatMap((g) => g.panels);
    if (destTab === source && mainPanels.length === 1 && mainPanels[0]?.instance === instance) {
      return selectWorkspaceTab(layout, destId);
    }
    if (mainDepth(destTab.main) >= 5) return undefined;
    const axis = side === 'top' || side === 'bottom' ? 'vertical' : 'horizontal';
    const putFirst = side === 'left' || side === 'top';
    const newGroupId = destId.slice(0, 32) + '-split-' + instance.slice(0, 12) + '-' + side;
    const emptyGroup = grouped(newGroupId);
    const staged = {
      ...layout,
      tabs: layout.tabs.map((item) =>
        item === destTab
          ? {
              ...destTab,
              main: {
                kind: 'split',
                axis,
                ratio: 0.5,
                first: putFirst ? emptyGroup : destTab.main,
                second: putFirst ? destTab.main : emptyGroup,
              },
            }
          : item
      ),
    };
    const moved = moveDockPanel(staged, instance, {
      tab: destId,
      area: 'main',
      group: newGroupId,
    });
    return moved && tidy({ ...moved, active: destId });
  }

  if (zone.kind === 'area') {
    const area = zone.area;
    if (!['right', 'bottom', 'main'].includes(area)) return undefined;
    if (destId === conversationTab && !zone.groupId) {
      return moveWorkspacePanel(layout, instance, area);
    }
    let staged = layout;
    let groupId = zone.groupId || destId.slice(0, 40) + '-' + area;
    if (area === 'main') {
      const groups = mainGroups(destTab.main);
      const existingGroup = zone.groupId ? groups.find((g) => g.id === zone.groupId) : null;
      if (existingGroup) {
        groupId = existingGroup.id;
      } else {
        if (mainDepth(destTab.main) >= 5) return undefined;
        groupId = destId.slice(0, 32) + '-main-' + instance.slice(0, 12);
        const nextMain = {
          kind: 'split',
          axis: 'horizontal',
          ratio: 0.5,
          first: destTab.main,
          second: grouped(groupId),
        };
        staged = {
          ...layout,
          tabs: layout.tabs.map((item) => (item === destTab ? { ...destTab, main: nextMain } : item)),
        };
      }
    } else if (destTab[area]) {
      groupId = destTab[area].id;
    }
    const moved = moveDockPanel(staged, instance, {
      tab: destId,
      area,
      group: groupId,
    });
    return moved && tidy({ ...moved, active: destId });
  }

  return undefined;
}

export function updateWorkspaceTabMainSplitRatio(layout, targetTabId, splitPath, nextRatio) {
  const clamped = Number(clamp(Number(nextRatio), 0.16, 0.84).toFixed(4));
  if (!Number.isFinite(clamped)) return undefined;
  const destId = targetTabId || conversationTab;
  const steps = splitPath ? splitPath.split('.').filter(Boolean) : [];
  function patch(node, idx) {
    if (node.kind !== 'split') return node;
    if (idx === steps.length) return { ...node, ratio: clamped };
    const dir = steps[idx];
    if (dir === 'first') return { ...node, first: patch(node.first, idx + 1) };
    if (dir === 'second') return { ...node, second: patch(node.second, idx + 1) };
    return node;
  }
  return readDockLayout({
    ...layout,
    tabs: layout.tabs.map((tab) => (tab.id === destId ? { ...tab, main: patch(tab.main, 0) } : tab)),
  });
}

export function updateHomeMainSplitRatio(layout, splitPath, nextRatio) {
  return updateWorkspaceTabMainSplitRatio(layout, conversationTab, splitPath, nextRatio);
}

export function closeWorkspacePanel(layout, instance) {
  if (instance === conversationTab) return;
  function remove(node) {
    if (node.kind === 'split') {
      return { ...node, first: remove(node.first), second: remove(node.second) };
    }
    const panels = node.panels.filter((panel) => panel.instance !== instance);
    return {
      ...node,
      panels,
      active: node.active === instance ? panels[0]?.instance ?? null : node.active,
    };
  }
  return tidy({
    ...layout,
    tabs: layout.tabs.map((tab) => ({
      ...tab,
      main: remove(tab.main),
      ...(tab.right ? { right: remove(tab.right) } : {}),
      ...(tab.bottom ? { bottom: remove(tab.bottom) } : {}),
    })),
  });
}

export function closeWorkspaceTab(layout, tab) {
  if (tab === conversationTab || !layout.tabs.some((item) => item.id === tab)) return;
  return tidy({
    ...layout,
    tabs: layout.tabs.filter((item) => item.id !== tab),
  });
}

export function workspaceDockPresentation(layout, title) {
  const admitted = (panel) => isConversation(panel) || title(panel) !== undefined;
  const tabs = layout.tabs.flatMap((tab) => {
    if (tab.id === conversationTab) return [{ id: tab.id, label: undefined }];
    const name = tabPanels(tab).map(title).find((value) => value !== undefined);
    return name === undefined ? [] : [{ id: tab.id, label: name }];
  });
  const active = tabs.some((tab) => tab.id === layout.active) ? layout.active : conversationTab;
  const tab = layout.tabs.find((item) => item.id === active);
  const groups = visibleDockGroups({ ...layout, active }, admitted);
  const byId = new Map(groups.map((group) => [group.id, group]));
  const width = groups.some((group) => group.area === 'right') ? 66 : 100;
  const height = groups.some((group) => group.area === 'bottom') ? 68 : 100;
  const cells = [];
  function visible(node) {
    return node.kind === 'group' ? byId.has(node.id) : visible(node.first) || visible(node.second);
  }
  function add(node, rect) {
    if (node.kind === 'group') {
      const group = byId.get(node.id);
      if (group) cells.push({ ...group, ...rect });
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
      add(node.first, { ...rect, width: left });
      add(node.second, { ...rect, x: rect.x + left, width: rect.width - left });
    } else {
      const top = rect.height * node.ratio;
      add(node.first, { ...rect, height: top });
      add(node.second, { ...rect, y: rect.y + top, height: rect.height - top });
    }
  }
  add(tab.main, { x: 0, y: 0, width, height });
  if (tab.right) add(tab.right, { x: width, y: 0, width: 100 - width, height });
  if (tab.bottom) add(tab.bottom, { x: 0, y: height, width: 100, height: 100 - height });
  return { active, tabs, cells };
}

export function computeHomeWorkbenchGeometry(layout, title, options = {}) {
  const admitted = (panel) => isConversation(panel) || title(panel) !== undefined;
  const tabs = layout.tabs.flatMap((tab) => {
    if (tab.id === conversationTab) return [{ id: tab.id, label: undefined }];
    const name = tabPanels(tab).map(title).find((value) => value !== undefined);
    return name === undefined ? [] : [{ id: tab.id, label: name }];
  });
  const active = tabs.some((tab) => tab.id === layout.active) ? layout.active : conversationTab;
  const onHomeTab = active === conversationTab;
  const tab = layout.tabs.find((item) => item.id === active);
  const groups = visibleDockGroups({ ...layout, active }, admitted);
  const byId = new Map(groups.map((group) => [group.id, group]));

  const hasRightGroup = groups.some((g) => g.area === 'right');
  const hasBottomGroup = groups.some((g) => g.area === 'bottom');
  const showEmptyRight = !hasRightGroup && Boolean(options.emptyRight);
  const showEmptyBottom = !hasBottomGroup && Boolean(options.emptyBottom);
  const showEmptyMainSplit = Boolean(options.emptyMainSplit);

  const rightOpen = hasRightGroup || showEmptyRight;
  const bottomOpen = hasBottomGroup || showEmptyBottom;

  const rightRatio = clamp(Number.isFinite(options.rightRatio) ? options.rightRatio : 0.34, 0.18, 0.72);
  const bottomRatio = clamp(Number.isFinite(options.bottomRatio) ? options.bottomRatio : 0.32, 0.18, 0.68);
  const mainWidth = rightOpen ? Number(((1 - rightRatio) * 100).toFixed(3)) : 100;
  const mainHeight = bottomOpen ? Number(((1 - bottomRatio) * 100).toFixed(3)) : 100;
  const primaryMainGroup = !onHomeTab ? groups.find((g) => g.area === 'main') : null;
  const activePrimaryPackageId = primaryMainGroup?.active?.packageId ?? null;

  const rawCells = [];
  const splitters = [];

  function visible(node) {
    return node.kind === 'group' ? byId.has(node.id) : visible(node.first) || visible(node.second);
  }

  function addMain(node, rect, path = '') {
    if (node.kind === 'group') {
      const group = byId.get(node.id);
      if (group) rawCells.push({ kind: 'group', ...group, ...rect });
      return;
    }
    const v1 = visible(node.first);
    const v2 = visible(node.second);
    if (!v1) {
      addMain(node.second, rect, path ? path + '.second' : 'second');
      return;
    }
    if (!v2) {
      addMain(node.first, rect, path ? path + '.first' : 'first');
      return;
    }
    if (node.axis === 'horizontal') {
      const leftW = Number((rect.width * node.ratio).toFixed(3));
      const splitX = Number((rect.x + leftW).toFixed(3));
      splitters.push({
        id: 'split-main-' + (path || 'root'),
        kind: 'main',
        axis: 'vertical',
        splitPath: path,
        x: splitX,
        y: rect.y,
        width: 0,
        height: rect.height,
        parentRect: rect,
      });
      addMain(node.first, { ...rect, width: leftW }, path ? path + '.first' : 'first');
      addMain(
        node.second,
        { ...rect, x: splitX, width: Number((rect.width - leftW).toFixed(3)) },
        path ? path + '.second' : 'second'
      );
    } else {
      const topH = Number((rect.height * node.ratio).toFixed(3));
      const splitY = Number((rect.y + topH).toFixed(3));
      splitters.push({
        id: 'split-main-' + (path || 'root'),
        kind: 'main',
        axis: 'horizontal',
        splitPath: path,
        x: rect.x,
        y: splitY,
        width: rect.width,
        height: 0,
        parentRect: rect,
      });
      addMain(node.first, { ...rect, height: topH }, path ? path + '.first' : 'first');
      addMain(
        node.second,
        { ...rect, y: splitY, height: Number((rect.height - topH).toFixed(3)) },
        path ? path + '.second' : 'second'
      );
    }
  }

  if (showEmptyMainSplit) {
    const splitColW = Number((mainWidth * 0.5).toFixed(3));
    addMain(tab.main, { x: 0, y: 0, width: splitColW, height: mainHeight }, '');
    rawCells.push({
      kind: 'empty',
      id: 'empty-slot-main',
      area: 'main',
      x: splitColW,
      y: 0,
      width: Number((mainWidth - splitColW).toFixed(3)),
      height: mainHeight,
    });
  } else {
    addMain(tab.main, { x: 0, y: 0, width: mainWidth, height: mainHeight }, '');
  }

  if (hasRightGroup && tab.right) {
    const rightGroup = byId.get(tab.right.id);
    if (rightGroup) {
      rawCells.push({
        kind: 'group',
        ...rightGroup,
        x: mainWidth,
        y: 0,
        width: Number((100 - mainWidth).toFixed(3)),
        height: mainHeight,
      });
    }
  } else if (showEmptyRight) {
    rawCells.push({
      kind: 'empty',
      id: 'empty-slot-right',
      area: 'right',
      x: mainWidth,
      y: 0,
      width: Number((100 - mainWidth).toFixed(3)),
      height: mainHeight,
    });
  }

  if (rightOpen) {
    splitters.push({
      id: 'split-right',
      kind: 'right',
      axis: 'vertical',
      x: mainWidth,
      y: 0,
      width: 0,
      height: mainHeight,
    });
  }

  if (hasBottomGroup && tab.bottom) {
    const bottomGroup = byId.get(tab.bottom.id);
    if (bottomGroup) {
      rawCells.push({
        kind: 'group',
        ...bottomGroup,
        x: 0,
        y: mainHeight,
        width: 100,
        height: Number((100 - mainHeight).toFixed(3)),
      });
    }
  } else if (showEmptyBottom) {
    rawCells.push({
      kind: 'empty',
      id: 'empty-slot-bottom',
      area: 'bottom',
      x: 0,
      y: mainHeight,
      width: 100,
      height: Number((100 - mainHeight).toFixed(3)),
    });
  }

  if (bottomOpen) {
    splitters.push({
      id: 'split-bottom',
      kind: 'bottom',
      axis: 'horizontal',
      x: 0,
      y: mainHeight,
      width: 100,
      height: 0,
    });
  }

  const allGroupTabs = [];
  for (const cell of rawCells) {
    if (cell.kind !== 'group') continue;
    for (const p of cell.panels) {
      allGroupTabs.push({
        groupId: cell.id,
        area: cell.area,
        panel: p,
        isConversation: isConversation(p),
      });
    }
  }

  const candidateMax =
    typeof options.maximizedGroupId === 'string' && options.maximizedGroupId
      ? rawCells.find((cell) => {
          if (cell.id !== options.maximizedGroupId) return false;
          if (cell.kind === 'group' && isConversation(cell.active)) {
            return allGroupTabs.length > 1;
          }
          return true;
        })
      : null;

  if (candidateMax) {
    if (candidateMax.kind === 'group' && isConversation(candidateMax.active)) {
      return {
        active,
        tabs,
        onHomeTab,
        activePrimaryPackageId,
        isSoloSinglePane: false,
        mainWidth,
        mainHeight,
        rightOpen,
        bottomOpen,
        maximizedGroupId: candidateMax.id,
        maximizedTabs: allGroupTabs,
        homeMainGroup: candidateMax,
        conversationRect: { x: 0, y: 0, width: 100, height: 100 },
        panes: [],
        splitters: [],
      };
    }
    return {
      active,
      tabs,
      onHomeTab,
      activePrimaryPackageId,
      isSoloSinglePane: false,
      mainWidth,
      mainHeight,
      rightOpen,
      bottomOpen,
      maximizedGroupId: candidateMax.id,
      maximizedTabs: allGroupTabs,
      homeMainGroup: null,
      conversationRect: null,
      panes: [{ ...candidateMax, x: 0, y: 0, width: 100, height: 100, maximized: true }],
      splitters: [],
    };
  }

  const convCell = rawCells.find((cell) => cell.kind === 'group' && isConversation(cell.active));
  const panes = rawCells.filter((cell) => !(cell.kind === 'group' && isConversation(cell.active)));
  const isSoloSinglePane =
    !onHomeTab &&
    panes.length === 1 &&
    panes[0].kind === 'group' &&
    panes[0].panels.length === 1;

  return {
    active,
    tabs,
    onHomeTab,
    activePrimaryPackageId,
    isSoloSinglePane,
    mainWidth,
    mainHeight,
    rightOpen,
    bottomOpen,
    maximizedGroupId: null,
    maximizedTabs: [],
    homeMainGroup: onHomeTab && convCell ? convCell : null,
    conversationRect: onHomeTab && convCell ? { x: convCell.x, y: convCell.y, width: convCell.width, height: convCell.height } : null,
    panes,
    splitters: panes.length ? splitters : [],
  };
}
