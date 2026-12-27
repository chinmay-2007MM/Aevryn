/**
 * Pure deterministic layout and layer-aggregation utilities for the Aevryn Architecture UI.
 * Transforms raw graph nodes/edges into:
 * 1. Grouped left-to-right System Design zones with exact inter-layer flow counts.
 * 2. Balanced multi-column React Flow cluster grids (eliminating unreadable 1-column strips).
 */

export const LAYER_META = {
  component: {
    id: 'component',
    title: 'UI Components',
    shortLabel: 'Components',
    subtitle: 'Interactive views & screens',
    column: 0,
    accent: '#a855f7',
    borderClass: 'border-violet-400/45',
    bgClass: 'bg-violet-500/[0.08]',
    badgeClass: 'bg-violet-500/20 text-violet-200 border-violet-400/35',
    iconBgClass: 'bg-violet-500/20 text-violet-300 border-violet-400/40',
  },
  api_call: {
    id: 'api_call',
    title: 'API Calls',
    shortLabel: 'API Calls',
    subtitle: 'Outbound client requests',
    column: 0,
    accent: '#38bdf8',
    borderClass: 'border-sky-400/45',
    bgClass: 'bg-sky-500/[0.08]',
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/35',
    iconBgClass: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
  },
  api_route: {
    id: 'api_route',
    title: 'API Routes',
    shortLabel: 'API Routes',
    subtitle: 'HTTP endpoints & handlers',
    column: 1,
    accent: '#10b981',
    borderClass: 'border-emerald-400/45',
    bgClass: 'bg-emerald-500/[0.08]',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35',
    iconBgClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
  },
  file: {
    id: 'file',
    title: 'Application Modules',
    shortLabel: 'Files',
    subtitle: 'Core source files & services',
    column: 2,
    accent: '#6366f1',
    borderClass: 'border-indigo-400/45',
    bgClass: 'bg-indigo-500/[0.09]',
    badgeClass: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35',
    iconBgClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40',
  },
  class: {
    id: 'class',
    title: 'Classes & Models',
    shortLabel: 'Classes',
    subtitle: 'Domain objects & controllers',
    column: 3,
    accent: '#f59e0b',
    borderClass: 'border-amber-400/45',
    bgClass: 'bg-amber-500/[0.08]',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/35',
    iconBgClass: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  },
  function: {
    id: 'function',
    title: 'Functions',
    shortLabel: 'Functions',
    subtitle: 'Reusable logic & handlers',
    column: 3,
    accent: '#06b6d4',
    borderClass: 'border-cyan-400/45',
    bgClass: 'bg-cyan-500/[0.08]',
    badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/35',
    iconBgClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40',
  },
  external_package: {
    id: 'external_package',
    title: 'External Packages',
    shortLabel: 'Packages',
    subtitle: 'Dependencies & integrations',
    column: 4,
    accent: '#ec4899',
    borderClass: 'border-fuchsia-400/45',
    bgClass: 'bg-fuchsia-500/[0.08]',
    badgeClass: 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/35',
    iconBgClass: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/40',
  },
  folder: {
    id: 'folder',
    title: 'Directory Zones',
    shortLabel: 'Folders',
    subtitle: 'Repository module boundaries',
    column: 4,
    accent: '#94a3b8',
    borderClass: 'border-slate-400/35',
    bgClass: 'bg-slate-500/[0.07]',
    badgeClass: 'bg-slate-500/20 text-slate-200 border-slate-400/30',
    iconBgClass: 'bg-slate-500/20 text-slate-300 border-slate-400/35',
  },
};

export const MAP_LAYER_ORDER = [
  'component',
  'api_call',
  'api_route',
  'file',
  'class',
  'function',
  'external_package',
  'folder',
];

export function computeNodeDegrees(edges = []) {
  const degrees = new Map();
  for (const e of edges) {
    degrees.set(e.source, (degrees.get(e.source) || 0) + 1);
    degrees.set(e.target, (degrees.get(e.target) || 0) + 1);
  }
  return degrees;
}

/**
 * Builds grouped System Design columns and real aggregated edge flows between visible layers.
 */
export function buildArchitectureMapData(rawNodes = [], rawEdges = [], visibleTypes, searchQuery = '') {
  const query = searchQuery.trim().toLowerCase();
  const degrees = computeNodeDegrees(rawEdges);
  const nodeById = new Map(rawNodes.map((n) => [n.id, n]));

  const filtered = rawNodes.filter((n) => {
    if (n.type === 'repository') return false;
    if (visibleTypes && !visibleTypes.has(n.type)) return false;
    if (query) {
      const hay = `${n.label} ${n.relativePath || ''} ${n.type}`.toLowerCase();
      return hay.includes(query);
    }
    return true;
  });

  const groupsByType = new Map();
  for (const type of MAP_LAYER_ORDER) {
    groupsByType.set(type, []);
  }
  for (const node of filtered) {
    if (!groupsByType.has(node.type)) continue;
    groupsByType.get(node.type).push({
      ...node,
      degree: degrees.get(node.id) || 0,
    });
  }

  // Sort each layer by connectivity descending, then label
  for (const list of groupsByType.values()) {
    list.sort((a, b) => (b.degree - a.degree) || String(a.label).localeCompare(String(b.label)));
  }

  // Aggregate real inter-layer relationships between active layers
  const flowMap = new Map();
  for (const edge of rawEdges) {
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt) continue;
    if (src.type === tgt.type) continue;
    if (src.type === 'repository' || tgt.type === 'repository') continue;
    if (visibleTypes && (!visibleTypes.has(src.type) || !visibleTypes.has(tgt.type))) continue;

    const key = `${src.type}->${tgt.type}`;
    const existing = flowMap.get(key) || {
      id: key,
      fromType: src.type,
      toType: tgt.type,
      count: 0,
      relationTypes: {},
    };
    existing.count += 1;
    existing.relationTypes[edge.type] = (existing.relationTypes[edge.type] || 0) + 1;
    flowMap.set(key, existing);
  }

  const flows = [...flowMap.values()]
    .map((f) => {
      const topRel = Object.entries(f.relationTypes).sort(([, a], [, b]) => b - a)[0]?.[0] || 'LINKS';
      return { ...f, primaryRelation: topRel };
    })
    .sort((a, b) => b.count - a.count);

  // Organize non-empty layers into balanced left-to-right columns (0..4)
  const columnsMap = new Map();
  for (const type of MAP_LAYER_ORDER) {
    const nodes = groupsByType.get(type) || [];
    if (nodes.length === 0) continue;
    const meta = LAYER_META[type];
    if (!meta) continue;
    if (!columnsMap.has(meta.column)) columnsMap.set(meta.column, []);
    columnsMap.get(meta.column).push({ ...meta, nodes });
  }

  const columns = [...columnsMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([columnIndex, layers]) => ({ columnIndex, layers }));

  return {
    columns,
    flows,
    totalVisibleNodes: filtered.length,
    degrees,
  };
}

/**
 * Computes a balanced multi-column React Flow cluster layout (no giant 1-column skyscrapers!).
 */
export function computeClusteredGridLayout(
  rawNodes = [],
  rawEdges = [],
  visibleTypes,
  searchQuery = '',
  focusNodeId = null,
  maxVisibleNodes = 120
) {
  const query = searchQuery.trim().toLowerCase();
  const degrees = computeNodeDegrees(rawEdges);

  let neighborhoodIds = null;
  if (focusNodeId) {
    neighborhoodIds = new Set([focusNodeId]);
    for (const e of rawEdges) {
      if (e.source === focusNodeId) neighborhoodIds.add(e.target);
      if (e.target === focusNodeId) neighborhoodIds.add(e.source);
    }
  }

  const matchedNodes = rawNodes
    .filter((n) => {
      if (neighborhoodIds) return neighborhoodIds.has(n.id);
      if (n.type !== 'repository' && !visibleTypes.has(n.type)) return false;
      if (query) {
        const hay = `${n.label} ${n.relativePath || ''} ${n.type}`.toLowerCase();
        return hay.includes(query);
      }
      return true;
    })
    .sort((a, b) => (degrees.get(b.id) || 0) - (degrees.get(a.id) || 0));

  const isCapped = !neighborhoodIds && matchedNodes.length > maxVisibleNodes;
  const filteredRawNodes = isCapped ? matchedNodes.slice(0, maxVisibleNodes) : matchedNodes;
  const visibleIds = new Set(filteredRawNodes.map((n) => n.id));

  const order = ['repository', ...MAP_LAYER_ORDER];
  const buckets = new Map(order.map((t) => [t, []]));
  for (const node of filteredRawNodes) {
    const b = buckets.get(node.type) || buckets.get('file');
    b.push(node);
  }

  const CARD_W = 248;
  const CARD_H = 112;
  const GAP_X = 28;
  const GAP_Y = 24;
  const CLUSTER_PAD_X = 28;
  const CLUSTER_TOP = 64;
  const CLUSTER_PAD_BOTTOM = 28;
  const CLUSTER_GAP_X = 110;

  const flowNodes = [];
  let cursorX = 0;

  for (const type of order) {
    const group = buckets.get(type) || [];
    if (group.length === 0) continue;

    const cols = Math.min(7, Math.max(1, Math.ceil(Math.sqrt(group.length * 1.1))));
    const rows = Math.ceil(group.length / cols);
    const clusterW = cols * CARD_W + (cols - 1) * GAP_X + CLUSTER_PAD_X * 2;
    const clusterH = rows * CARD_H + (rows - 1) * GAP_Y + CLUSTER_TOP + CLUSTER_PAD_BOTTOM;

    const meta = LAYER_META[type] || {
      title: type === 'repository' ? 'Repository Root' : type,
      accent: '#a78bfa',
    };

    // Dashed System-Design zone container behind nodes
    const groupId = `zone::${type}`;
    flowNodes.push({
      id: groupId,
      type: 'zoneGroup',
      position: { x: cursorX, y: 0 },
      draggable: false,
      selectable: false,
      style: { width: clusterW, height: clusterH, zIndex: 0 },
      data: {
        title: meta.title,
        count: group.length,
        accent: meta.accent,
      },
    });

    group.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      flowNodes.push({
        id: node.id,
        type: 'architecture',
        position: {
          x: cursorX + CLUSTER_PAD_X + col * (CARD_W + GAP_X),
          y: CLUSTER_TOP + row * (CARD_H + GAP_Y),
        },
        style: { zIndex: 2 },
        data: node,
      });
    });

    cursorX += clusterW + CLUSTER_GAP_X;
  }

  return {
    flowNodes,
    visibleIds,
    isCapped,
    totalMatched: matchedNodes.length,
    renderedNodeCount: filteredRawNodes.length,
  };
}
