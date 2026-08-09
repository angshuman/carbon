'use client';

import { useEffect, useRef } from 'react';
import type { ReasoningLogEntry } from '@/lib/api';

const levelColor: Record<string, string> = {
  thought: 'bg-violet-100 text-violet-800',
  action: 'bg-sky-100 text-sky-800',
  observation: 'bg-emerald-100 text-emerald-800',
  decision: 'bg-amber-100 text-amber-900',
  warning: 'bg-orange-100 text-orange-900',
  error: 'bg-red-100 text-red-800',
  result: 'bg-brand-100 text-brand-900',
};

export function LiveAgentLog({
  entries,
  status,
  title = 'Live analysis log',
  live = false,
}: {
  entries: ReasoningLogEntry[];
  status?: string;
  title?: string;
  /** When true, shows pulse indicator and auto-scrolls to newest entry */
  live?: boolean;
}) {
  const endRef = useRef<HTMLLIElement | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    if (!live && entries.length === 0) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [entries.length, live]);

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 overflow-hidden">
      <div className="px-4 py-2 border-b border-indigo-100 flex items-center justify-between gap-2">
        <div className="font-semibold text-sm text-indigo-950 flex items-center gap-2">
          {live && (
            <span
              className="inline-block h-2 w-2 rounded-full bg-emerald-500 animate-pulse"
              aria-hidden
            />
          )}
          {title}
        </div>
        {status && (
          <span
            className={`text-xs text-indigo-700 ${live ? 'animate-pulse' : ''}`}
          >
            {status}
          </span>
        )}
      </div>
      <ol
        ref={listRef}
        className="max-h-80 overflow-y-auto p-3 space-y-2 text-sm"
      >
        {entries.length === 0 ? (
          <li className="text-slate-500 text-xs">
            {live
              ? 'Waiting for analysis steps…'
              : 'No log entries for this run.'}
          </li>
        ) : (
          entries.map((e, i) => (
            <li
              key={e.id || `${e.ts}-${i}`}
              ref={i === entries.length - 1 ? endRef : undefined}
              className="bg-white border border-indigo-100 rounded-lg px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                <span className="text-[10px] text-slate-400 font-mono">
                  #{i + 1}
                </span>
                <span
                  className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded ${
                    levelColor[e.level] || 'bg-slate-100'
                  }`}
                >
                  {e.level}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                  {e.phase}
                </span>
                {e.ts && (
                  <span className="text-[10px] text-slate-400 ml-auto font-mono">
                    {new Date(e.ts).toLocaleTimeString()}
                  </span>
                )}
              </div>
              <div className="text-slate-800 text-xs sm:text-sm">{e.message}</div>
            </li>
          ))
        )}
      </ol>
    </div>
  );
}
