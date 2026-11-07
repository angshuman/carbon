'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReasoningLogEntry } from '@/lib/api';

const levelColor: Record<string, string> = {
  thought: 'text-violet-300',
  action: 'text-sky-300',
  observation: 'text-emerald-300',
  decision: 'text-amber-300',
  warning: 'text-orange-300',
  error: 'text-red-300',
  result: 'text-brand-300',
};

const levelBadge: Record<string, string> = {
  thought: 'bg-violet-500/20 text-violet-200 border-violet-500/30',
  action: 'bg-sky-500/20 text-sky-200 border-sky-500/30',
  observation: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/30',
  decision: 'bg-amber-500/20 text-amber-200 border-amber-500/30',
  warning: 'bg-orange-500/20 text-orange-200 border-orange-500/30',
  error: 'bg-red-500/20 text-red-200 border-red-500/30',
  result: 'bg-brand-500/20 text-brand-100 border-brand-500/30',
};

function kindLabel(data?: Record<string, unknown>): string | null {
  const kind = data?.kind;
  if (kind === 'api_call') return 'API';
  if (kind === 'fetch') return 'FETCH';
  if (kind === 'analyze') return 'ANALYZE';
  return null;
}

function kindBadgeClass(kind: string | null): string {
  if (kind === 'API') return 'bg-cyan-500/25 text-cyan-200 border-cyan-400/40';
  if (kind === 'FETCH') return 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/40';
  if (kind === 'ANALYZE') return 'bg-lime-500/20 text-lime-200 border-lime-400/40';
  return 'bg-slate-700 text-slate-300 border-slate-600';
}

function formatData(data?: Record<string, unknown>): string {
  if (!data || Object.keys(data).length === 0) return '';
  // Drop kind for cleaner dump (shown as badge)
  const { kind: _k, ...rest } = data;
  if (!Object.keys(rest).length) return '';
  try {
    return JSON.stringify(rest, null, 2);
  } catch {
    return String(data);
  }
}

function EntryRow({
  entry,
  index,
  isLast,
}: {
  entry: ReasoningLogEntry;
  index: number;
  isLast: boolean;
}) {
  const [open, setOpen] = useState(
    Boolean(
      entry.data &&
        (entry.data.kind === 'api_call' ||
          entry.data.kind === 'fetch' ||
          entry.data.kind === 'analyze')
    )
  );
  const kind = kindLabel(entry.data);
  const dataStr = formatData(entry.data);
  const hasData = Boolean(dataStr);

  return (
    <li
      className={`font-mono text-[12px] leading-relaxed border-l-2 pl-3 py-1.5 ${
        entry.level === 'error'
          ? 'border-red-500/60'
          : entry.level === 'warning'
            ? 'border-orange-500/50'
            : entry.level === 'result'
              ? 'border-emerald-500/50'
              : 'border-slate-700'
      }`}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-slate-600 select-none w-6 shrink-0">
          {String(index + 1).padStart(2, '0')}
        </span>
        <span
          className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border ${
            levelBadge[entry.level] || 'bg-slate-800 text-slate-300 border-slate-600'
          }`}
        >
          {entry.level}
        </span>
        {kind && (
          <span
            className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border ${kindBadgeClass(kind)}`}
          >
            {kind}
          </span>
        )}
        <span className="text-[10px] text-slate-500">{entry.phase}</span>
        {entry.ts && (
          <span className="text-[10px] text-slate-600 ml-auto tabular-nums">
            {new Date(entry.ts).toLocaleTimeString()}
            {entry.durationMs != null ? ` · ${entry.durationMs}ms` : ''}
          </span>
        )}
      </div>
      <div
        className={`mt-0.5 ${levelColor[entry.level] || 'text-slate-200'} break-words`}
      >
        {entry.message}
      </div>
      {hasData && (
        <div className="mt-1">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="text-[10px] text-slate-500 hover:text-slate-300 underline-offset-2 hover:underline"
          >
            {open ? 'Hide details' : 'Show details (payload / API args)'}
          </button>
          {open && (
            <pre className="mt-1 max-h-40 overflow-auto rounded bg-black/40 border border-slate-800 p-2 text-[10px] text-slate-400 whitespace-pre-wrap">
              {dataStr}
            </pre>
          )}
        </div>
      )}
      {isLast ? null : null}
    </li>
  );
}

export function LiveAgentLog({
  entries,
  status,
  title = 'Agent activity',
  live = false,
  /** denser terminal look (default true for agentic feel) */
  terminal = true,
}: {
  entries: ReasoningLogEntry[];
  status?: string;
  title?: string;
  /** When true, shows pulse indicator and auto-scrolls to newest entry */
  live?: boolean;
  terminal?: boolean;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    if (!live && entries.length === 0) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [entries.length, live]);

  if (!terminal) {
    // legacy light theme fallback (unused but kept for compatibility)
    return (
      <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 overflow-hidden">
        <div className="px-4 py-2 border-b border-indigo-100 flex items-center justify-between gap-2">
          <div className="font-semibold text-sm text-indigo-950 flex items-center gap-2">
            {live && (
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            )}
            {title}
          </div>
          {status && (
            <span className={`text-xs text-indigo-700 ${live ? 'animate-pulse' : ''}`}>
              {status}
            </span>
          )}
        </div>
        <ol className="max-h-80 overflow-y-auto p-3 space-y-2 text-sm">
          {entries.map((e, i) => (
            <li key={e.id || `${e.ts}-${i}`} className="text-xs">
              {e.message}
            </li>
          ))}
        </ol>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 text-slate-200 overflow-hidden shadow-lg">
      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/80">
        <div className="font-semibold text-sm text-slate-100 flex items-center gap-2 font-mono">
          {live ? (
            <span
              className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]"
              aria-hidden
            />
          ) : (
            <span className="inline-block h-2 w-2 rounded-full bg-slate-600" aria-hidden />
          )}
          <span className="text-emerald-400/90">$</span>
          {title}
        </div>
        {status && (
          <span
            className={`text-[11px] font-mono text-slate-400 max-w-[55%] truncate ${
              live ? 'animate-pulse' : ''
            }`}
            title={status}
          >
            {status}
          </span>
        )}
      </div>

      {/* legend */}
      <div className="px-3 py-1.5 border-b border-slate-800/80 flex flex-wrap gap-2 text-[10px] font-mono text-slate-500">
        <span>
          <span className="text-cyan-400">API</span> external calls
        </span>
        <span>·</span>
        <span>
          <span className="text-fuchsia-400">FETCH</span> data loads
        </span>
        <span>·</span>
        <span>
          <span className="text-lime-400">ANALYZE</span> computations
        </span>
        <span>·</span>
        <span>{entries.length} steps</span>
      </div>

      <ol
        ref={listRef}
        className="max-h-[28rem] overflow-y-auto p-3 space-y-1 scrollbar-thin"
      >
        {entries.length === 0 ? (
          <li className="text-slate-500 text-xs font-mono py-6 text-center">
            {live
              ? 'Waiting for agent steps… (API · fetch · analyze will stream here)'
              : 'No log entries for this run.'}
          </li>
        ) : (
          entries.map((e, i) => (
            <EntryRow
              key={e.id || `${e.ts}-${i}`}
              entry={e}
              index={i}
              isLast={i === entries.length - 1}
            />
          ))
        )}
        <div ref={endRef} />
      </ol>
    </div>
  );
}
