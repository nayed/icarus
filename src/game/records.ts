// The best run on each ring-run circuit and each search, kept in this browser's local storage: it
// stays on this device and browser (nothing is sent anywhere), and clearing the site's data forgets it.
// A circuit is kept under its id ('fjord'), a search under 'search.' and its id ('search.boat').
import type { Grade } from './grading.ts';

export interface BestRun {
  /** what the grade was read from (0..100): the time against par, and on a mail run or a search the touchdown too */
  score: number;
  grade: Grade;
  /** the time with the penalties (s) */
  seconds: number;
  /** the flight model it was flown with */
  model: string;
  /** when, as an ISO date */
  date: string;
}

const KEY = 'icarus.best.v1';

function load(): Record<string, BestRun> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Record<string, BestRun>;
  } catch {
    // storage can be unavailable (private mode, blocked site data) or hold something unreadable
  }
  return {};
}

/** The circuit's or search's best run so far, if any. */
export function bestRun(id: string): BestRun | null {
  return load()[id] ?? null;
}

/**
 * Keeps a finished run if it is the best so far: a higher score, or the same score in less time.
 * Only runs that succeeded count (no crash; on a mail run, a landing on the strip; on a search, the
 * pickup). Returns whether it was kept.
 */
export function recordRun(id: string, run: Omit<BestRun, 'date'>, success: boolean): boolean {
  if (!success) return false;
  const all = load();
  const prev = all[id];
  if (prev && (run.score < prev.score || (run.score === prev.score && run.seconds >= prev.seconds))) return false;
  all[id] = { ...run, date: new Date().toISOString().slice(0, 10) };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // ignore: the run just isn't remembered
  }
  return true;
}
