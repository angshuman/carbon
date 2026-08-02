import { env } from '../config/env';

/** Health / feature flag helper (narrative generation lives in reportAgent). */
export function isOpenAiConfigured(): boolean {
  return Boolean(env.openaiApiKey);
}

/** @deprecated Use runReportAgent from reportAgent — kept for import stability */
export { runReportAgent as generateReportNarrative } from './reportAgent';
