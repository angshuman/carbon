import type { Response } from 'express';
import type { ReasoningLogEntry, ReasoningRun } from '../services/agentTrace';

export function initSse(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  // Flush headers if available
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (res as any).flushHeaders?.();
}

export function sseSend(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function sseLogListener(res: Response) {
  return (entry: ReasoningLogEntry, run: ReasoningRun) => {
    sseSend(res, 'log', {
      entry,
      runId: run.runId,
      agent: run.agent,
      status: run.status,
    });
  };
}

export function sseEnd(res: Response, event: string, data: unknown): void {
  sseSend(res, event, data);
  res.end();
}
