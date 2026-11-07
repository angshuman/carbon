import { randomUUID } from 'crypto';

/**
 * Agent-style reasoning trace for long-running jobs (report generation, etc.).
 * Entries are durable and stored on the report / project so clients can audit
 * how conclusions were reached.
 */

export type TraceLevel =
  | 'thought'
  | 'action'
  | 'observation'
  | 'decision'
  | 'warning'
  | 'error'
  | 'result';

export interface ReasoningLogEntry {
  id: string;
  ts: string;
  phase: string;
  level: TraceLevel;
  message: string;
  data?: Record<string, unknown>;
  durationMs?: number;
}

export interface ReasoningRun {
  runId: string;
  startedAt: string;
  completedAt?: string;
  status: 'running' | 'completed' | 'failed';
  agent: string;
  goal: string;
  /** Links so logs stay with the project (region) as well as the report */
  organizationId?: string;
  regionId?: string;
  calculationId?: string;
  reportId?: string;
  entries: ReasoningLogEntry[];
  summary?: string;
  metrics?: {
    entryCount: number;
    warningCount: number;
    errorCount: number;
    totalDurationMs: number;
  };
}

export type TraceListener = (entry: ReasoningLogEntry, run: ReasoningRun) => void;

export class AgentTrace {
  readonly run: ReasoningRun;
  private phaseStartedAt = new Map<string, number>();
  private currentPhase = 'init';
  private listeners: TraceListener[] = [];

  constructor(opts: {
    agent: string;
    goal: string;
    organizationId?: string;
    regionId?: string;
    calculationId?: string;
    reportId?: string;
    onEntry?: TraceListener;
  }) {
    this.run = {
      runId: randomUUID(),
      startedAt: new Date().toISOString(),
      status: 'running',
      agent: opts.agent,
      goal: opts.goal,
      organizationId: opts.organizationId,
      regionId: opts.regionId,
      calculationId: opts.calculationId,
      reportId: opts.reportId,
      entries: [],
    };
    if (opts.onEntry) this.listeners.push(opts.onEntry);
  }

  /** Subscribe to live log entries (SSE / UI streaming). */
  onEntry(listener: TraceListener): void {
    this.listeners.push(listener);
  }

  phase(name: string): void {
    const prev = this.currentPhase;
    if (this.phaseStartedAt.has(prev)) {
      const started = this.phaseStartedAt.get(prev)!;
      // close previous phase timing on next log of prev if needed
      void started;
    }
    this.currentPhase = name;
    this.phaseStartedAt.set(name, Date.now());
    this.log('thought', `Entering phase: ${name}`);
  }

  thought(message: string, data?: Record<string, unknown>): void {
    this.log('thought', message, data);
  }

  action(message: string, data?: Record<string, unknown>): void {
    this.log('action', message, data);
  }

  /**
   * Codex / Claude Code style: explicit outbound API call.
   * UI renders these as tool invocations.
   */
  apiCall(
    method: string,
    target: string,
    detail?: Record<string, unknown>
  ): void {
    this.log('action', `→ ${method.toUpperCase()} ${target}`, {
      kind: 'api_call',
      method: method.toUpperCase(),
      target,
      ...detail,
    });
  }

  /** Data fetch step (DB, GEE, imagery, reverse geocode, etc.) */
  fetch(label: string, detail?: Record<string, unknown>): void {
    this.log('action', `Fetch · ${label}`, {
      kind: 'fetch',
      label,
      ...detail,
    });
  }

  /** Analysis / computation step */
  analyze(label: string, detail?: Record<string, unknown>): void {
    this.log('action', `Analyze · ${label}`, {
      kind: 'analyze',
      label,
      ...detail,
    });
  }

  observe(message: string, data?: Record<string, unknown>): void {
    this.log('observation', message, data);
  }

  decide(message: string, data?: Record<string, unknown>): void {
    this.log('decision', message, data);
  }

  warn(message: string, data?: Record<string, unknown>): void {
    this.log('warning', message, data);
  }

  error(message: string, data?: Record<string, unknown>): void {
    this.log('error', message, data);
  }

  result(message: string, data?: Record<string, unknown>): void {
    this.log('result', message, data);
  }

  async step<T>(
    phase: string,
    description: string,
    fn: () => Promise<T>
  ): Promise<T> {
    this.phase(phase);
    this.action(description);
    const t0 = Date.now();
    try {
      const out = await fn();
      this.observe(`${description} — completed`, {
        durationMs: Date.now() - t0,
      });
      return out;
    } catch (err) {
      this.error(`${description} — failed`, {
        durationMs: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  complete(summary: string): ReasoningRun {
    this.run.status = 'completed';
    this.run.completedAt = new Date().toISOString();
    this.run.summary = summary;
    this.run.metrics = this.computeMetrics();
    this.result(summary, this.run.metrics);
    return this.snapshot();
  }

  fail(message: string): ReasoningRun {
    this.run.status = 'failed';
    this.run.completedAt = new Date().toISOString();
    this.run.summary = message;
    this.run.metrics = this.computeMetrics();
    this.error(message, this.run.metrics);
    return this.snapshot();
  }

  snapshot(): ReasoningRun {
    return JSON.parse(JSON.stringify(this.run)) as ReasoningRun;
  }

  private log(
    level: TraceLevel,
    message: string,
    data?: Record<string, unknown>
  ): void {
    const phase = this.currentPhase;
    const started = this.phaseStartedAt.get(phase);
    const entry: ReasoningLogEntry = {
      id: randomUUID(),
      ts: new Date().toISOString(),
      phase,
      level,
      message,
      data,
      durationMs: started != null ? Date.now() - started : undefined,
    };
    this.run.entries.push(entry);
    for (const listener of this.listeners) {
      try {
        listener(entry, this.run);
      } catch {
        /* ignore listener errors */
      }
    }
    // Console mirror for container logs
    const prefix = `[${this.run.agent}/${phase}/${level}]`;
    if (level === 'error') console.error(prefix, message, data ?? '');
    else if (level === 'warning') console.warn(prefix, message, data ?? '');
    else console.log(prefix, message);
  }

  private computeMetrics() {
    const entries = this.run.entries;
    const start = new Date(this.run.startedAt).getTime();
    const end = this.run.completedAt
      ? new Date(this.run.completedAt).getTime()
      : Date.now();
    return {
      entryCount: entries.length,
      warningCount: entries.filter((e) => e.level === 'warning').length,
      errorCount: entries.filter((e) => e.level === 'error').length,
      totalDurationMs: end - start,
    };
  }
}
