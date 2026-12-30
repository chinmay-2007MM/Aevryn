import { useMemo, useState } from 'react';
import { FileCode2, Search } from 'lucide-react';
import {
  buildImpactGraphModel,
  createImpactSourceTarget,
} from '../../utils/timeMachineImpactGraph';

function sourceTarget(onOpenSource, filePath, line, title, evidence) {
  const target = createImpactSourceTarget({ filePath, line, title, evidence });
  if (target) onOpenSource?.(target);
}

function LocationLink({ path, line, title, evidence, onOpenSource, children }) {
  if (!path) return <span className="text-zinc-500">Source location unavailable</span>;
  return (
    <div className="flex flex-wrap items-center gap-2 break-all text-zinc-300">
      <span>{path}{Number.isInteger(line) ? `:${line}` : ''}</span>
      {onOpenSource && (
        <button
          type="button"
          onClick={() => sourceTarget(onOpenSource, path, line, title, evidence)}
          className="shrink-0 rounded border border-cyan-300/20 px-2 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-300/10 cursor-pointer"
        >
          {children || (Number.isInteger(line) ? `View L${line}` : 'View file')}
        </button>
      )}
    </div>
  );
}

export default function ImpactFileList({ impact, impactModel, onOpenSource }) {
  const [filter, setFilter] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const model = useMemo(() => impactModel || buildImpactGraphModel(impact), [impactModel, impact]);

  if (!impact) return null;

  const records = new Map([
    ...(impact.directDependents || []).map((item) => [item.id, item]),
    ...(impact.indirectDependents || []).map((item) => [item.id, item]),
  ]);
  const allItems = model.nodes
    .filter((node) => node.id !== impact.target?.id)
    .map((node) => ({
      ...records.get(node.id),
      ...node,
      paths: model.paths.filter((path) => path.dependentId === node.id),
    }))
    .filter((item) => {
      if (!filter.trim()) return true;
      const query = filter.toLowerCase();
      return String(item.label || '').toLowerCase().includes(query) ||
        String(item.relativePath || '').toLowerCase().includes(query);
    });
  const selectedDep = allItems.find((item) => item.id === selectedId) || null;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-black/35 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-sm font-semibold text-white uppercase tracking-wide">
          Evidence-Backed Impact Items ({allItems.length})
        </h3>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter impacted..."
            aria-label="Filter evidence-backed impact items"
            className="rounded-lg border border-white/10 bg-black/50 py-1.5 pr-3 pl-8 font-mono text-xs text-white placeholder-zinc-500 outline-none focus:border-cyan-400/50"
          />
        </div>
      </div>

      {allItems.length === 0 ? (
        <p className="mt-4 font-mono text-xs text-zinc-500" role="status">
          No downstream items with valid backend impact paths were returned.
        </p>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1 lg:col-span-5">
            {allItems.map((item) => {
              const kind = item.impactKinds.includes('direct') && item.impactKinds.includes('transitive')
                ? 'Direct + transitive'
                : item.impactKinds.includes('direct') ? 'Direct' : 'Transitive';
              const inferred = item.certainty === 'inferred';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left font-mono text-xs transition cursor-pointer ${
                    selectedDep?.id === item.id
                      ? 'border-cyan-400/45 bg-cyan-500/10'
                      : inferred
                        ? 'border-dashed border-amber-400/30 bg-amber-500/[0.035] hover:border-amber-300/50'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/20'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <FileCode2 className={`h-3.5 w-3.5 shrink-0 ${inferred ? 'text-amber-300' : 'text-cyan-300'}`} />
                      <span className="truncate text-white">{item.label}</span>
                    </div>
                    {item.relativePath && <div className="mt-0.5 truncate text-[11px] text-zinc-400">{item.relativePath}</div>}
                  </div>
                  <span className={`shrink-0 rounded px-2 py-0.5 text-[9px] uppercase ${
                    inferred ? 'bg-amber-500/15 text-amber-200' : 'bg-cyan-500/15 text-cyan-200'
                  }`}>
                    {kind} · {inferred ? 'Inferred' : 'Verified'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="max-h-[30rem] overflow-y-auto rounded-xl border border-white/[0.07] bg-black/40 p-4 font-mono text-xs lg:col-span-7">
            {selectedDep ? (
              <div className="space-y-3">
                <div className="text-[10px] text-zinc-500 uppercase">Impact Evidence Inspector</div>
                <div className="text-sm font-semibold text-white">{selectedDep.label}</div>
                {selectedDep.relativePath && (
                  <div className="space-y-1 text-zinc-300">
                    <div>Node: {selectedDep.relativePath}{Number.isInteger(selectedDep.startLine) ? `:${selectedDep.startLine}` : ''}</div>
                    <LocationLink
                      path={selectedDep.relativePath}
                      line={selectedDep.startLine}
                      title={selectedDep.label}
                      evidence="Impact node source"
                      onOpenSource={onOpenSource}
                      >View node source{Number.isInteger(selectedDep.startLine) ? ` (L${selectedDep.startLine})` : ''}</LocationLink>
                  </div>
                )}
                <div className={selectedDep.certainty === 'inferred' ? 'text-amber-200' : 'text-cyan-200'}>
                  Path certainty: {selectedDep.certainty}
                </div>
                {selectedDep.paths.length > 0 ? selectedDep.paths.map((path, pathIndex) => (
                  <details key={path.signature} className="rounded-lg border border-white/[0.08] bg-white/[0.025] p-3" open={pathIndex === 0}>
                    <summary className={`cursor-pointer text-[11px] ${path.certainty === 'inferred' ? 'text-amber-200' : 'text-cyan-200'}`}>
                      {path.edges.length === 1 ? 'Direct' : 'Transitive'} path {pathIndex + 1} · {path.certainty} · {path.edges.length} edge(s)
                    </summary>
                    {path.dependencyPath?.length > 0 && (
                      <div className="mt-2 break-words text-[10px] text-zinc-400">{path.dependencyPath.join(' → ')}</div>
                    )}
                    <ol className="mt-2 space-y-2">
                      {path.edges.map((edge, edgeIndex) => (
                        <li key={`${path.signature}:${edgeIndex}`} className="rounded-md border border-white/[0.05] p-2">
                          <div className="text-zinc-100">{edge.type}</div>
                          {edge.sourcePath ? (
                            <LocationLink
                              path={edge.sourcePath}
                              line={edge.line}
                              title={edge.type}
                              evidence={edge.evidence}
                              onOpenSource={onOpenSource}
                            />
                          ) : <div className="text-zinc-500">Source location unavailable</div>}
                          {edge.targetPath && (
                            <div className="mt-1 text-zinc-500">
                              Target: {edge.targetPath}{Number.isInteger(edge.targetLine) ? `:${edge.targetLine}` : ''}
                            </div>
                          )}
                          {edge.evidence && <div className="mt-1 text-zinc-500">{edge.evidence}</div>}
                        </li>
                      ))}
                    </ol>
                  </details>
                )) : (
                  <p className="text-amber-200">No complete path detail is available for this item.</p>
                )}
              </div>
            ) : (
              <div className="flex min-h-36 items-center justify-center text-center text-zinc-500">
                Select an evidence-backed item to inspect its exact impact paths and source locations.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
