import type { SessionSummary } from "./metrics";
import { loadJson, saveJson, STORAGE_KEYS } from "./storage";

export interface HistoryEntry {
  id: string;
  startedAt: number;
  durationMs: number;
  avgRate: number | null;
  coverage: number;
  faceObservations: number;
  threshold: number;
}

const MAX_HISTORY = 12;

export function loadHistory(): HistoryEntry[] {
  const history = loadJson<HistoryEntry[]>(STORAGE_KEYS.history, []);
  return Array.isArray(history) ? history.slice(0, MAX_HISTORY) : [];
}

export function addHistoryEntry(summary: SessionSummary): HistoryEntry[] {
  const entry: HistoryEntry = {
    id: summary.id,
    startedAt: summary.startedAt,
    durationMs: summary.durationMs,
    avgRate: summary.avgRate,
    coverage: summary.coverage,
    faceObservations: summary.faceObservations,
    threshold: summary.threshold
  };
  const current = loadHistory().filter((item) => item.id !== entry.id);
  const next = [entry, ...current].slice(0, MAX_HISTORY);
  saveJson(STORAGE_KEYS.history, next);
  return next;
}
