import { Handle, Position } from '@xyflow/react';
import {
  Box,
  Cpu,
  Database,
  FileCode2,
  Folder,
  Globe,
  Package,
  Parentheses,
  Radio,
} from 'lucide-react';

const TYPE_STYLES = {
  repository: {
    border: 'border-violet-300/45',
    badge: 'text-white bg-violet-500/25',
    stripe: '#c4b5fd',
    icon: Database,
    label: 'repo',
  },
  folder: {
    border: 'border-slate-400/35',
    badge: 'text-slate-200 bg-slate-500/20',
    stripe: '#94a3b8',
    icon: Folder,
    label: 'folder',
  },
  file: {
    border: 'border-indigo-400/45',
    badge: 'text-indigo-200 bg-indigo-500/20',
    stripe: '#6366f1',
    icon: FileCode2,
    label: 'file',
  },
  component: {
    border: 'border-violet-400/50',
    badge: 'text-violet-200 bg-violet-500/20',
    stripe: '#a855f7',
    icon: Cpu,
    label: 'component',
  },
  function: {
    border: 'border-cyan-400/45',
    badge: 'text-cyan-200 bg-cyan-500/20',
    stripe: '#06b6d4',
    icon: Parentheses,
    label: 'function',
  },
  class: {
    border: 'border-amber-400/45',
    badge: 'text-amber-200 bg-amber-500/20',
    stripe: '#f59e0b',
    icon: Box,
    label: 'class',
  },
  api_route: {
    border: 'border-emerald-400/50',
    badge: 'text-emerald-200 bg-emerald-500/20',
    stripe: '#10b981',
    icon: Globe,
    label: 'route',
  },
  api_call: {
    border: 'border-sky-400/50',
    badge: 'text-sky-200 bg-sky-500/20',
    stripe: '#38bdf8',
    icon: Radio,
    label: 'api call',
  },
  external_package: {
    border: 'border-fuchsia-400/45',
    badge: 'text-fuchsia-200 bg-fuchsia-500/20',
    stripe: '#ec4899',
    icon: Package,
    label: 'pkg',
  },
};

export function ZoneGroupNode({ data }) {
  const accent = data?.accent || '#8b5cf6';
  return (
    <div
      className="pointer-events-none h-full w-full rounded-3xl border-2 border-dashed p-5"
      style={{
        borderColor: `${accent}66`,
        background: `linear-gradient(160deg, ${accent}14 0%, rgba(10,8,24,0.45) 100%)`,
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="font-display text-sm font-bold tracking-wide text-white"
          style={{ textShadow: `0 0 18px ${accent}55` }}
        >
          {data?.title}
        </span>
        <span
          className="rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold"
          style={{
            color: accent,
            borderColor: `${accent}55`,
            backgroundColor: `${accent}20`,
          }}
        >
          {data?.count}
        </span>
      </div>
    </div>
  );
}

export default function ArchitectureNode({ data, selected }) {
  const style = TYPE_STYLES[data.type] || TYPE_STYLES.file;
  const Icon = style.icon;

  const rows = [];
  if (data.relativePath) {
    rows.push({ key: 'path', value: data.relativePath.split('/').slice(-2).join('/') });
  }
  if (data.startLine) {
    const lineStr =
      data.endLine && data.endLine !== data.startLine
        ? `L${data.startLine}–${data.endLine}`
        : `L${data.startLine}`;
    rows.push({ key: 'line', value: lineStr });
  }
  if (data.metadata?.functionsCount > 0) {
    rows.push({ key: 'fn', value: String(data.metadata.functionsCount) });
  }
  if (data.metadata?.routesCount > 0) {
    rows.push({ key: 'routes', value: String(data.metadata.routesCount) });
  }
  if (data.metadata?.handlerName) {
    rows.push({ key: 'handler', value: data.metadata.handlerName });
  }

  return (
    <div
      className={`relative w-[248px] overflow-hidden rounded-xl border bg-[#0f0d22]/95 shadow-[0_14px_30px_-14px_rgba(0,0,0,0.9)] backdrop-blur-md transition ${
        style.border
      } ${selected ? 'ring-2 ring-violet-400 shadow-[0_0_24px_-4px_rgba(139,92,246,0.7)]' : ''}`}
    >
      {/* Left accent stripe */}
      <div
        className="absolute top-0 bottom-0 left-0 w-1"
        style={{ backgroundColor: style.stripe }}
      />

      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border-2 !border-violet-300/70 !bg-[#0d0b1e]"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border-2 !border-sky-300/70 !bg-[#0d0b1e]"
      />

      {/* Header */}
      <div className="flex items-center gap-2.5 border-b border-white/[0.07] px-3.5 py-2.5">
        <div
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          style={{
            backgroundColor: `${style.stripe}22`,
            color: style.stripe,
          }}
        >
          <Icon className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-xs font-semibold text-white">
            {data.label}
          </div>
          <span className={`inline-block rounded px-1.5 py-0 font-mono text-[9px] uppercase ${style.badge}`}>
            {style.label}
          </span>
        </div>
      </div>

      {/* Compact Metadata Body */}
      {rows.length > 0 && (
        <div className="space-y-1 px-3.5 py-2 font-mono text-[10px]">
          {rows.slice(0, 2).map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">{row.key}</span>
              <span className="truncate text-zinc-200">{row.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
