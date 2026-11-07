import type { ReasoningLogEntry } from './api';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export type SseHandlers = {
  onLog?: (entry: ReasoningLogEntry, meta: { runId?: string; agent?: string }) => void;
  onStatus?: (data: { message?: string; [k: string]: unknown }) => void;
  onPhase?: (data: Record<string, unknown>) => void;
  onComplete?: (data: Record<string, unknown>) => void;
  onError?: (data: { error?: string; [k: string]: unknown }) => void;
};

/**
 * POST that consumes a Server-Sent Events stream (text/event-stream).
 */
export async function postSse(
  path: string,
  body: unknown,
  handlers: SseHandlers
): Promise<void> {
  const token =
    typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;

  const res = await fetch(`${API_URL}/api${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });

  if (!res.ok) {
    let message = res.statusText;
    try {
      const j = await res.json();
      message = j.error || message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }

  if (!res.body) {
    throw new Error('No response stream');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatch = (part: string) => {
    if (!part.trim()) return;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of part.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      return;
    }

    if (event === 'log') {
      const entry = data.entry as ReasoningLogEntry;
      handlers.onLog?.(entry, {
        runId: data.runId as string | undefined,
        agent: data.agent as string | undefined,
      });
    } else if (event === 'status') {
      handlers.onStatus?.(data as { message?: string });
    } else if (event === 'phase') {
      handlers.onPhase?.(data);
    } else if (event === 'complete') {
      handlers.onComplete?.(data);
    } else if (event === 'error') {
      handlers.onError?.(data as { error?: string });
      throw new Error((data.error as string) || 'Stream error');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      // Flush any final event left without a trailing blank line
      buffer += decoder.decode();
      if (buffer.trim()) dispatch(buffer);
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    // SSE events separated by blank line
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      dispatch(part);
    }
  }
}
