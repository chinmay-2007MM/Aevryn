import { useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowLeft,
  ArrowRight,
  Filter,
  Info,
  LayoutGrid,
  Maximize2,
  Network,
  Search,
  X,
} from 'lucide-react';
import ArchitectureNode, { ZoneGroupNode } from './ArchitectureNode';
import ArchitectureMapView from './ArchitectureMapView';
import { computeClusteredGridLayout, LAYER_META } from '../utils/architectureLayout';

const NODE_TYPES_CONFIG = [
  { id: 'file', label: 'Files', color: '#6366f1' },
  { id: 'component', label: 'Components', color: '#a855f7' },
  { id: 'api_route', label: 'API Routes', color: '#10b981' },
  { id: 'api_call', label: 'API Calls', color: '#38bdf8' },
  { id: 'class', label: 'Classes', color: '#f59e0b' },
  { id: 'function', label: 'Functions', color: '#06b6d4' },
  { id: 'external_package', label: 'Packages', color: '#ec4899' },
  { id: 'folder', label: 'Folders', color: '#94a3b8' },
];

const ARCHITECTURAL_DEFAULT_TYPES = new Set([
  'file',
  'component',
  'api_route',
  'api_call',
  'class',
  'external_package',
]);

const nodeTypes = {
  architecture: ArchitectureNode,
  zoneGroup: ZoneGroupNode,
};

const EDGE_COLORS = {
  HANDLES_ROUTE: '#10b981',
  RENDERS_COMPONENT: '#a855f7',
  REST_CALLS: '#38bdf8',
  DEPENDS_ON: '#ec4899',
  DEFINES: '#f59e0b',
  IMPORTS: '#818cf8',
};

const MAX_VISIBLE_NODES = 96;

function ExplorerCanvas({ graph, analysis, onOpenSource }) {
  const { fitView } = useReactFlow();
  const isLargeGraph = (graph?.nodes?.length || 0) > 80;

  const [viewMode, setViewMode] = useState('map');
  const [visibleTypes, setVisibleTypes] = useState(() =>
    isLargeGraph
      ? new Set(ARCHITECTURAL_DEFAULT_TYPES)
      : new Set(NODE_TYPES_CONFIG.map((t) => t.id))
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNode, setSelectedNode] = useState(null);
  const [focusNeighborhood, setFocusNeighborhood] = useState(false);

  useEffect(() => {
    setVisibleTypes(
      (graph?.nodes?.length || 0) > 80
        ? new Set(ARCHITECTURAL_DEFAULT_TYPES)
        : new Set(NODE_TYPES_CONFIG.map((t) => t.id))
    );
    setSelectedNode(null);
    setFocusNeighborhood(false);
    setViewMode('map');
  }, [graph]);

  const typeCounts = useMemo(() => {
    const counts = {};
    for (const n of graph?.nodes || []) {
      counts[n.type] = (counts[n.type] || 0) + 1;
    }
    return counts;
  }, [graph]);

  const { flowNodes, visibleIds, isCapped, totalMatched, renderedNodeCount } = useMemo(
    () =>
      computeClusteredGridLayout(
        graph?.nodes || [],
        graph?.edges || [],
        visibleTypes,
        searchQuery,
        focusNeighborhood && selectedNode ? selectedNode.id : null,
        MAX_VISIBLE_NODES
      ),
    [graph, visibleTypes, searchQuery, focusNeighborhood, selectedNode]
  );

  const flowEdges = useMemo(() => {
    const rawEdges = graph?.edges || [];
    return rawEdges
      .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
      .map((e) => {
        const strokeColor =
          e.resolutionStatus === 'inferred'
            ? 'rgba(196, 181, 253, 0.45)'
            : EDGE_COLORS[e.type] || 'rgba(167, 139, 250, 0.55)';
        const isHighlighted =
          selectedNode && (e.source === selectedNode.id || e.target === selectedNode.id);

        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: 'smoothstep',
          animated:
            isHighlighted ||
            e.type === 'HANDLES_ROUTE' ||
            e.type === 'RENDERS_COMPONENT' ||
            e.type === 'REST_CALLS',
          style: {
            stroke: isHighlighted ? '#c4b5fd' : strokeColor,
            strokeWidth: isHighlighted ? 2.4 : 1.35,
            opacity: selectedNode && !isHighlighted ? 0.18 : 0.72,
            strokeDasharray: e.resolutionStatus === 'inferred' ? '5 4' : undefined,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: isHighlighted ? '#c4b5fd' : strokeColor,
            width: 14,
            height: 14,
          },
          data: e,
        };
      });
  }, [graph, visibleIds, selectedNode]);

  useEffect(() => {
    if (viewMode === 'graph') {
      const id = setTimeout(() => {
        fitView({ padding: 0.14, duration: 280 });
      }, 60);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [viewMode, fitView, focusNeighborhood]);

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return { incoming: [], outgoing: [] };
    const allEdges = graph?.edges || [];
    return {
      incoming: allEdges.filter((e) => e.target === selectedNode.id),
      outgoing: allEdges.filter((e) => e.source === selectedNode.id),
    };
  }, [graph, selectedNode]);

  const toggleType = (typeId) => {
    setVisibleTypes((prev) => {
      const next = new Set(prev);
      if (next.has(typeId)) next.delete(typeId);
      else next.add(typeId);
      return next;
    });
  };

  const handleOpenGraphForType = (typeId) => {
    setVisibleTypes(new Set([typeId]));
    setFocusNeighborhood(false);
    setViewMode('graph');
  };

  if (!graph || (graph.nodes?.length || 0) === 0) {
    return (
      <div className="flex h-[420px] items-center justify-center rounded-2xl border border-violet-400/15 bg-[#080716] text-sm text-zinc-400">
        No architecture nodes were extracted from this repository.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-violet-400/20 bg-[#080716] shadow-[0_28px_80px_-28px_rgba(76,29,149,0.55)]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-400/15 bg-[#0c0a20]/95 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-xl border border-violet-400/20 bg-black/40 p-1 font-mono text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition cursor-pointer ${
                viewMode === 'map'
                  ? 'aevryn-btn-primary text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              System Map
            </button>
            <button
              type="button"
              onClick={() => setViewMode('graph')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition cursor-pointer ${
                viewMode === 'graph'
                  ? 'aevryn-btn-primary text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              Interactive Graph
            </button>
          </div>

          <span className="rounded-full border border-violet-400/20 bg-violet-500/10 px-2.5 py-0.5 font-mono text-[10px] text-violet-200">
            {viewMode === 'graph' ? `${renderedNodeCount} / ` : ''}
            {graph.nodes.length} nodes · {graph.edges.length} edges
          </span>

          {viewMode === 'graph' && isCapped && (
            <span className="rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10px] text-amber-200">
              Showing top {MAX_VISIBLE_NODES} of {totalMatched} by connections
            </span>
          )}

          {selectedNode && viewMode === 'graph' && (
            <button
              type="button"
              onClick={() => setFocusNeighborhood((v) => !v)}
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] transition cursor-pointer ${
                focusNeighborhood
                  ? 'border-violet-400/60 bg-violet-500/25 text-white'
                  : 'border-white/15 bg-white/[0.04] text-zinc-300 hover:border-white/30'
              }`}
            >
              {focusNeighborhood ? 'Exit Focus' : 'Focus Neighborhood'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-violet-300/70" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search nodes or paths..."
              className="w-48 rounded-xl border border-violet-400/20 bg-black/45 py-1.5 pr-3 pl-8 font-mono text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-400/60 sm:w-64"
            />
          </div>
          {viewMode === 'graph' && (
            <button
              type="button"
              onClick={() => fitView({ padding: 0.14, duration: 300 })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/20 bg-violet-500/10 px-3 py-1.5 font-mono text-xs text-violet-100 transition hover:bg-violet-500/20 cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Fit View
            </button>
          )}
        </div>
      </div>

      {isLargeGraph && (
        <div className="flex items-center gap-2 border-b border-indigo-400/15 bg-indigo-500/[0.08] px-4 py-2 font-mono text-[11px] text-indigo-200">
          <Info className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span>
            Large repository ({graph.nodes.length} nodes). Grouped cleanly into architectural
            layers in <strong>System Map</strong> — switch to <strong>Interactive Graph</strong>{' '}
            for multi-column node & edge inspection.
          </span>
        </div>
      )}

      {/* Main Workspace */}
      <div className="relative flex h-[640px]">
        {/* Left Vertical Filter Rail */}
        <aside className="flex w-44 shrink-0 flex-col gap-1.5 border-r border-violet-400/15 bg-[#0a0819] p-3">
          <div className="mb-1 flex items-center gap-1.5 px-1 font-mono text-[10px] tracking-wider text-violet-300/70 uppercase">
            <Filter className="h-3 w-3" />
            Node Layers
          </div>
          {NODE_TYPES_CONFIG.map((item) => {
            const active = visibleTypes.has(item.id);
            const count = typeCounts[item.id] || 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleType(item.id)}
                className={`flex items-center justify-between rounded-xl border px-2.5 py-2 font-mono text-[11px] transition cursor-pointer ${
                  active
                    ? 'border-violet-400/35 bg-violet-500/12 text-white'
                    : 'border-white/[0.05] bg-transparent text-zinc-500 hover:border-white/15 hover:text-zinc-300'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: active ? item.color : '#3f3f46' }}
                  />
                  {item.label}
                </span>
                <span className="text-[10px] opacity-75">{count}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() =>
              setVisibleTypes(
                visibleTypes.size === NODE_TYPES_CONFIG.length
                  ? new Set(ARCHITECTURAL_DEFAULT_TYPES)
                  : new Set(NODE_TYPES_CONFIG.map((t) => t.id))
              )
            }
            className="mt-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[10px] text-zinc-400 transition hover:text-white cursor-pointer"
          >
            {visibleTypes.size === NODE_TYPES_CONFIG.length ? 'Core Layers' : 'Show All Layers'}
          </button>

          {analysis?.failedFiles > 0 && (
            <div className="mt-auto rounded-xl border border-amber-400/20 bg-amber-500/10 p-2.5 font-mono text-[10px] text-amber-200">
              {analysis.failedFiles} file(s) had syntax errors and were skipped safely.
            </div>
          )}
        </aside>

        {/* Main Diagram Surface */}
        <div className="min-w-0 flex-1 bg-[#080716]">
          {viewMode === 'map' ? (
            <ArchitectureMapView
              graph={graph}
              visibleTypes={visibleTypes}
              searchQuery={searchQuery}
              selectedNode={selectedNode}
              onSelectNode={setSelectedNode}
              onOpenGraphForType={handleOpenGraphForType}
            />
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              onNodeClick={(_event, node) => {
                if (node.type === 'architecture') setSelectedNode(node.data);
              }}
              onPaneClick={() => setSelectedNode(null)}
              fitView
              fitViewOptions={{ padding: 0.14 }}
              minZoom={0.12}
              maxZoom={1.8}
              colorMode="dark"
            >
              <Background color="rgba(167,139,250,0.16)" gap={24} size={1.2} />
              <Controls />
              <MiniMap
                nodeColor={(n) => {
                  if (n.type === 'zoneGroup') return 'transparent';
                  return LAYER_META[n.data?.type]?.accent || '#8b5cf6';
                }}
                maskColor="rgba(6, 5, 14, 0.78)"
                className="!rounded-xl !border !border-violet-400/20 !bg-[#0c0a20]"
              />
            </ReactFlow>
          )}
        </div>

        {/* Right Node Inspector Drawer */}
        {selectedNode && (
          <aside className="w-80 shrink-0 overflow-y-auto border-l border-violet-400/15 bg-[#0c0a20] p-4">
            <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] pb-3">
              <div className="min-w-0">
                <span
                  className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                  style={{
                    color: LAYER_META[selectedNode.type]?.accent || '#c4b5fd',
                    backgroundColor: `${LAYER_META[selectedNode.type]?.accent || '#8b5cf6'}22`,
                  }}
                >
                  {selectedNode.type}
                </span>
                <h4 className="mt-1.5 truncate font-display text-sm font-bold text-white">
                  {selectedNode.label}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNode(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 font-mono text-xs">
              {selectedNode.relativePath && (
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Source File</div>
                  <div className="mt-0.5 break-all text-zinc-200">
                    {selectedNode.relativePath}
                  </div>
                  {onOpenSource && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenSource({
                          filePath: selectedNode.relativePath,
                          lineStart: selectedNode.startLine || 1,
                          lineEnd: selectedNode.endLine || selectedNode.startLine || 1,
                          title: selectedNode.label,
                          evidence: `${selectedNode.type} node`,
                        })
                      }
                      className="aevryn-btn-primary mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-semibold text-white transition cursor-pointer"
                    >
                      View Source{selectedNode.startLine ? ` (L${selectedNode.startLine})` : ''}
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setFocusNeighborhood(true);
                  setViewMode('graph');
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/12 px-3 py-1.5 text-[11px] text-violet-200 transition hover:bg-violet-500/20 cursor-pointer"
              >
                <Network className="h-3.5 w-3.5" />
                Explore Neighborhood in Graph
              </button>

              {selectedNode.startLine && (
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Location</div>
                  <div className="mt-0.5 text-zinc-200">
                    Line {selectedNode.startLine}
                    {selectedNode.endLine && selectedNode.endLine !== selectedNode.startLine
                      ? ` – ${selectedNode.endLine}`
                      : ''}
                  </div>
                </div>
              )}

              {selectedNode.metadata && Object.keys(selectedNode.metadata).length > 0 && (
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Metadata</div>
                  <pre className="mt-1 overflow-x-auto rounded-lg border border-white/[0.07] bg-black/40 p-2.5 text-[11px] text-zinc-300">
                    {JSON.stringify(selectedNode.metadata, null, 2)}
                  </pre>
                </div>
              )}

              {/* Outgoing Relationships */}
              <div>
                <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase">
                  <ArrowRight className="h-3 w-3 text-sky-300" />
                  Outgoing ({selectedNodeEdges.outgoing.length})
                </div>
                <div className="mt-1.5 space-y-1.5">
                  {selectedNodeEdges.outgoing.slice(0, 12).map((e) => (
                    <div
                      key={e.id}
                      className="rounded-lg border border-white/[0.06] bg-black/35 p-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between text-sky-300">
                        <span>{e.type}</span>
                        {e.line && <span className="text-zinc-500">L{e.line}</span>}
                      </div>
                      <div className="mt-0.5 truncate text-zinc-300">{e.target}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Incoming Relationships */}
              <div>
                <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase">
                  <ArrowLeft className="h-3 w-3 text-emerald-300" />
                  Incoming ({selectedNodeEdges.incoming.length})
                </div>
                <div className="mt-1.5 space-y-1.5">
                  {selectedNodeEdges.incoming.slice(0, 12).map((e) => (
                    <div
                      key={e.id}
                      className="rounded-lg border border-white/[0.06] bg-black/35 p-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between text-emerald-300">
                        <span>{e.type}</span>
                        {e.line && <span className="text-zinc-500">L{e.line}</span>}
                      </div>
                      <div className="mt-0.5 truncate text-zinc-300">{e.source}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

export default function ArchitectureExplorer({ graph, analysis, onOpenSource }) {
  return (
    <section className="animate-fade-up mx-auto max-w-7xl px-6 pb-20">
      <ReactFlowProvider>
        <ExplorerCanvas graph={graph} analysis={analysis} onOpenSource={onOpenSource} />
      </ReactFlowProvider>
    </section>
  );
}
