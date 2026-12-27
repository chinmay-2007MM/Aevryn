import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Box,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileCode2,
  Folder,
  Globe,
  Layers,
  Package,
  Parentheses,
  Radio,
} from 'lucide-react';
import { buildArchitectureMapData, LAYER_META } from '../utils/architectureLayout';

const LAYER_ICONS = {
  component: Cpu,
  api_call: Radio,
  api_route: Globe,
  file: FileCode2,
  class: Box,
  function: Parentheses,
  external_package: Package,
  folder: Folder,
};

const DEFAULT_LIMIT = 6;

export default function ArchitectureMapView({
  graph,
  visibleTypes,
  searchQuery,
  selectedNode,
  onSelectNode,
  onOpenGraphForType,
}) {
  const [expandedLayers, setExpandedLayers] = useState(() => new Set());

  const { columns, flows, totalVisibleNodes } = useMemo(
    () =>
      buildArchitectureMapData(
        graph?.nodes || [],
        graph?.edges || [],
        visibleTypes,
        searchQuery
      ),
    [graph, visibleTypes, searchQuery]
  );

  const toggleExpand = (layerId) => {
    setExpandedLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layerId)) next.delete(layerId);
      else next.add(layerId);
      return next;
    });
  };

  if (columns.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-10 text-center font-mono text-xs text-zinc-400">
        No layers match the current filters or search query. Enable layers on the left rail to
        display the system map.
      </div>
    );
  }

  // Group flows leaving each column to render clean directional connector strips between columns
  const columnLayerTypes = columns.map((c) => new Set(c.layers.map((l) => l.id)));

  const getFlowsBetweenColumns = (leftIdx, rightIdx) => {
    const leftSet = columnLayerTypes[leftIdx];
    const rightSet = columnLayerTypes[rightIdx];
    return flows.filter(
      (f) =>
        (leftSet.has(f.fromType) && rightSet.has(f.toType)) ||
        (rightSet.has(f.fromType) && leftSet.has(f.toType))
    );
  };

  return (
    <div className="bg-grid-diagram h-full w-full overflow-auto p-4 sm:p-5">
      {/* Header banner inside canvas */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-mono text-[10px] font-semibold tracking-[0.2em] text-violet-300 uppercase">
            <Layers className="h-3.5 w-3.5" />
            Layered System Architecture
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            Showing <span className="font-semibold text-white">{totalVisibleNodes}</span> nodes
            grouped into <span className="font-semibold text-white">{columns.length}</span>{' '}
            architectural stages. Ranked by connections — click any card to inspect source code.
          </p>
        </div>

        {/* Summary Flow Chips */}
        {flows.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {flows.slice(0, 4).map((f) => {
              const fromMeta = LAYER_META[f.fromType];
              const toMeta = LAYER_META[f.toType];
              return (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 font-mono text-[10px] text-zinc-300 backdrop-blur-sm"
                >
                  <span style={{ color: fromMeta?.accent }}>{fromMeta?.shortLabel}</span>
                  <ArrowRight className="h-2.5 w-2.5 text-zinc-500" />
                  <span style={{ color: toMeta?.accent }}>{toMeta?.shortLabel}</span>
                  <span className="ml-0.5 rounded bg-white/10 px-1 text-[9px] font-semibold text-white">
                    {f.count}
                  </span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Left-to-Right System Design Columns with Dashed Zone Containers & Flow Arrows */}
      <div className="flex min-w-max items-stretch gap-1 pb-4">
        {columns.map((column, colIdx) => {
          const bridgeFlows =
            colIdx < columns.length - 1 ? getFlowsBetweenColumns(colIdx, colIdx + 1) : [];

          return (
            <div key={column.columnIndex} className="flex items-stretch gap-1">
              {/* Column of Dashed Zone Containers */}
              <div className="flex w-[224px] flex-col gap-4">
                {column.layers.map((layer) => {
                  const Icon = LAYER_ICONS[layer.id] || FileCode2;
                  const isExpanded = expandedLayers.has(layer.id);
                  const visibleNodes = isExpanded
                    ? layer.nodes
                    : layer.nodes.slice(0, DEFAULT_LIMIT);
                  const hiddenCount = Math.max(0, layer.nodes.length - visibleNodes.length);

                  return (
                    <div
                      key={layer.id}
                      className={`rounded-2xl border-2 border-dashed ${layer.borderClass} ${layer.bgClass} p-3.5 shadow-[0_12px_40px_-20px_rgba(0,0,0,0.85)] backdrop-blur-md transition`}
                    >
                      {/* Zone Header */}
                      <div className="mb-3.5 flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${layer.iconBgClass}`}
                          >
                            <Icon className="h-4 w-4" />
                          </div>
                          <div>
                            <h3 className="font-display text-sm font-bold text-white">
                              {layer.title}
                            </h3>
                            <p className="font-mono text-[10px] text-zinc-400">
                              {layer.subtitle}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${layer.badgeClass}`}
                        >
                          {layer.nodes.length}
                        </span>
                      </div>

                      {/* Balanced Card Grid inside Dashed Zone */}
                      <div className="grid grid-cols-1 gap-2">
                        {visibleNodes.map((node) => {
                          const isSelected = selectedNode?.id === node.id;
                          return (
                            <button
                              key={node.id}
                              type="button"
                              onClick={() => onSelectNode(node)}
                              title={node.relativePath || node.label}
                              className={`group flex flex-col justify-between rounded-xl border p-2.5 text-left transition duration-200 hover:-translate-y-0.5 cursor-pointer ${
                                isSelected
                                  ? 'border-violet-400 bg-violet-500/20 shadow-[0_0_20px_-6px_rgba(139,92,246,0.8)]'
                                  : 'border-white/[0.1] bg-[#0d0b1e]/90 hover:border-violet-400/50 hover:bg-[#14112c]'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: layer.accent }}
                                />
                                <span className="truncate font-mono text-[11px] font-medium text-zinc-100">
                                  {node.label}
                                </span>
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-1 font-mono text-[9px] text-zinc-400">
                                <span className="truncate">
                                  {node.relativePath
                                    ? node.relativePath.split('/').slice(-2, -1)[0] || 'root'
                                    : node.metadata?.handlerName || node.type}
                                </span>
                                {node.degree > 0 && (
                                  <span
                                    className="shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold"
                                    style={{
                                      color: layer.accent,
                                      backgroundColor: `${layer.accent}1f`,
                                    }}
                                  >
                                    {node.degree}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Zone Footer Actions */}
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2.5 font-mono text-[10px]">
                        {layer.nodes.length > DEFAULT_LIMIT ? (
                          <button
                            type="button"
                            onClick={() => toggleExpand(layer.id)}
                            className="inline-flex items-center gap-1 text-violet-300 transition hover:text-white cursor-pointer"
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp className="h-3 w-3" />
                                Show less
                              </>
                            ) : (
                              <>
                                <ChevronDown className="h-3 w-3" />
                                +{hiddenCount} more
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="text-zinc-500">All shown</span>
                        )}

                        {onOpenGraphForType && (
                          <button
                            type="button"
                            onClick={() => onOpenGraphForType(layer.id)}
                            className="inline-flex items-center gap-1 text-sky-300 transition hover:text-sky-200 cursor-pointer"
                          >
                            Inspect in Graph
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Directional Connector Arrow Column between adjacent stages */}
              {colIdx < columns.length - 1 && (
                <div className="flex w-7 shrink-0 flex-col items-center justify-center gap-1.5">
                  <svg
                    viewBox="0 0 28 20"
                    className="h-5 w-7 overflow-visible"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient
                        id={`arrow-grad-${colIdx}`}
                        x1="0"
                        y1="0"
                        x2="28"
                        y2="0"
                        gradientUnits="userSpaceOnUse"
                      >
                        <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.65" />
                        <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.95" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M1 10H23"
                      stroke={`url(#arrow-grad-${colIdx})`}
                      strokeWidth="2.1"
                      strokeLinecap="round"
                    />
                    <path
                      d="M18 5L25 10L18 15"
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  {bridgeFlows.length > 0 && (
                    <div className="rounded border border-violet-400/25 bg-[#0e0c22]/90 px-1 py-0.5 text-center font-mono text-[8px] text-violet-200 shadow">
                      <div className="font-semibold text-white">
                        {bridgeFlows.reduce((s, f) => s + f.count, 0)}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Color Legend */}
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/[0.08] pt-4 font-mono text-[10px] text-zinc-400">
        <span className="uppercase tracking-wider text-zinc-500">Legend:</span>
        {Object.values(LAYER_META).map((m) => (
          <span key={m.id} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: m.accent }} />
            {m.shortLabel}
          </span>
        ))}
        <span className="ml-auto text-zinc-500">
          Badge number = connected edges · Switch to Interactive Graph for individual edge paths
        </span>
      </div>
    </div>
  );
}
