import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  createImpactSourceTarget,
  getImpactEdgePresentation,
} from '../../utils/timeMachineImpactGraph';

function ImpactNode({ data }) {
  const inferred = data.certainty === 'inferred';
  const kind = data.impactKinds?.includes('direct') && data.impactKinds?.includes('transitive')
    ? 'Direct + transitive'
    : data.impactKinds?.includes('direct')
      ? 'Direct'
      : data.impactKinds?.includes('transitive')
        ? 'Transitive'
        : 'Target';

  return (
    <div className={`w-[252px] rounded-xl border bg-[#0f0d22]/95 shadow-lg ${
      inferred ? 'border-dashed border-amber-400/60' : 'border-cyan-400/45'
    }`}>
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-2 !border-cyan-200 !bg-[#0f0d22]" />
      <div className="border-b border-white/[0.07] px-3 py-2">
        <div className="truncate font-mono text-xs font-semibold text-white" title={data.label}>{data.label}</div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 uppercase">{kind}</span>
          <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] uppercase ${
            inferred ? 'bg-amber-400/15 text-amber-200' : data.certainty === 'verified' ? 'bg-cyan-400/15 text-cyan-200' : 'bg-violet-400/15 text-violet-200'
          }`}>
            {inferred ? 'Inferred path' : data.certainty === 'verified' ? 'Verified path' : 'Changed target'}
          </span>
        </div>
      </div>
      <div className="space-y-1 px-3 py-2 font-mono text-[10px]">
        {data.relativePath && <div className="truncate text-zinc-300" title={data.relativePath}>{data.relativePath}</div>}
        {Number.isInteger(data.startLine) && <div className="text-zinc-500">L{data.startLine}{Number.isInteger(data.endLine) && data.endLine !== data.startLine ? `–L${data.endLine}` : ''}</div>}
      </div>
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-2 !border-cyan-200 !bg-[#0f0d22]" />
    </div>
  );
}

const nodeTypes = { impact: ImpactNode };

function openEvidenceSource(onOpenSource, filePath, line, title, evidence) {
  const target = createImpactSourceTarget({ filePath, line, title, evidence });
  if (target) onOpenSource?.(target);
}

function UnresolvedRelationships({ items, onOpenSource }) {
  if (!items?.length) return null;
  return (
    <section className="border-t border-white/[0.08] bg-amber-500/[0.035] px-4 py-3" aria-label="Unresolved relationships">
      <h4 className="font-mono text-[11px] font-semibold text-amber-200 uppercase">
        Unresolved relationships ({items.length})
      </h4>
      <p className="mt-1 font-mono text-[10px] text-zinc-400">
        These items are evidence of unresolved analysis only; no graph edge is drawn for them.
      </p>
      <div className="mt-2 max-h-40 space-y-2 overflow-y-auto">
        {items.map((item) => (
          <div key={item.id} className="rounded-lg border border-amber-300/15 bg-black/25 p-2.5 font-mono text-[10px]">
            <div className="text-amber-100">{item.type} · {item.resolutionStatus}</div>
            <div className="mt-1 break-all text-zinc-300">
              {item.sourcePath || 'Source location unavailable'}
              {Number.isInteger(item.line) ? `:${item.line}` : ''}
              {' → '}{item.targetPath || 'unresolved target'}
              {Number.isInteger(item.targetLine) ? `:${item.targetLine}` : ''}
            </div>
            {item.evidence && <div className="mt-1 text-zinc-500">{item.evidence}</div>}
            {item.sourcePath && onOpenSource && (
              <button
                type="button"
                onClick={() => openEvidenceSource(onOpenSource, item.sourcePath, item.line, item.type, item.evidence)}
                className="mt-2 rounded border border-amber-300/20 px-2 py-1 text-amber-200 hover:bg-amber-300/10 cursor-pointer"
              >
                View source{Number.isInteger(item.line) ? ` (L${item.line})` : ''}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function ImpactDependencyGraph({ model, onOpenSource }) {
  const flowNodes = model.nodes.map((node) => ({
    id: node.id,
    type: 'impact',
    position: node.position,
    data: node,
  }));
  const flowEdges = model.edges.map((edge) => {
    const presentation = getImpactEdgePresentation(edge);
    const color = presentation.color;
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'smoothstep',
      label: presentation.label,
      style: {
        stroke: color,
        strokeWidth: presentation.inferred ? 1.5 : 1.8,
        ...(presentation.strokeDasharray ? { strokeDasharray: presentation.strokeDasharray } : {}),
      },
      labelStyle: { fill: presentation.inferred ? '#fcd34d' : '#a5f3fc', fontSize: 9, fontFamily: 'JetBrains Mono, monospace' },
      labelBgStyle: { fill: '#09090c', fillOpacity: 0.96 },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
      data: edge,
    };
  });

  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#09090c]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0d0e13] px-4 py-2.5 font-mono text-xs">
        <span className="text-zinc-200">Evidence-Backed Impact Paths</span>
        <span className="flex flex-wrap items-center gap-3 text-[10px]">
          <span className="text-cyan-200">━━ Verified</span>
          <span className="text-amber-200">┅┅ Inferred</span>
          <span className="text-zinc-500">{model.nodes.length} nodes · {model.edges.length} evidence edges</span>
        </span>
      </div>

      {flowEdges.length > 0 ? (
        <div className="h-[440px]">
          <ReactFlowProvider>
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 0.85 }}
              minZoom={0.12}
              maxZoom={1.5}
              colorMode="dark"
              nodesDraggable
              nodesConnectable={false}
              elementsSelectable
              aria-label="Backend evidence-backed impact paths"
            >
              <Background color="#27272a" gap={20} size={1} />
              <Controls className="!border-white/10 !bg-[#101116] !text-zinc-200" />
            </ReactFlow>
          </ReactFlowProvider>
        </div>
      ) : (
        <div className="flex min-h-36 items-center justify-center px-6 py-8 text-center font-mono text-xs text-zinc-400" role="status">
          {model.omittedPathCount > 0
            ? 'Returned impact paths did not contain a continuous, renderable evidence chain. No dependency edges are shown.'
            : model.unbackedAffectedCount > 0
              ? 'Affected items were returned without usable impact-path evidence. They are omitted from this graph.'
              : 'No evidence-backed downstream impact paths were returned.'}
        </div>
      )}

      {model.unbackedAffectedCount > 0 && flowEdges.length > 0 && (
        <div className="border-t border-amber-400/15 px-4 py-2 font-mono text-[10px] text-amber-200" role="status">
          {model.unbackedAffectedCount} listed affected item(s) had no renderable path evidence and were omitted from the graph.
        </div>
      )}
      {model.omittedPathCount > 0 && (
        <div className="border-t border-amber-400/15 px-4 py-2 font-mono text-[10px] text-amber-200" role="status">
          {model.omittedPathCount} malformed or discontinuous path(s) were omitted; this visualization may be incomplete.
        </div>
      )}
      <UnresolvedRelationships items={model.unresolvedRelationships} onOpenSource={onOpenSource} />
    </div>
  );
}
