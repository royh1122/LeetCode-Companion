import type { Difficulty, Outcome, SessionType } from "@lcc/shared";

/**
 * Time estimates for the daily time budget, from the user's own history.
 * Pure: the database layer passes every completed session (timed or not).
 *
 * - A new question costs the median first attempt for its difficulty, else for all
 *   difficulties, else a default.
 * - A review costs the median review time after a similar result: reviews are grouped by the
 *   outcome of the session before them on the same problem (good = independent/easy, weak =
 *   struggled/hints/failed), and a problem is priced by its own last outcome.
 * Medians need MIN_SAMPLES samples; estimates are whole minutes within [MIN_MINUTES, MAX_MINUTES].
 */

export interface EstimateSession {
  id: string;
  problemId: number;
  type: SessionType;
  outcome: Outcome | null;
  /** Measured minutes (manual entry or the extension's active time). null = untimed (wall clock only). */
  minutes: number | null;
  /** When it ended (ms), for ordering. */
  endedAt: number;
}

export interface Estimate {
  minutes: number;
  reason: string;
}

export const MIN_SAMPLES = 5;
export const MIN_MINUTES = 3;
export const MAX_MINUTES = 90;
export const DEFAULT_NEW_MINUTES: Record<Difficulty, number> = { Easy: 12, Medium: 20, Hard: 35, Unknown: 20 };
export const DEFAULT_REVIEW_MINUTES = { good: 8, weak: 15, none: 12 } as const;

type Group = keyof typeof DEFAULT_REVIEW_MINUTES;
const REVIEW_TYPES: ReadonlySet<SessionType> = new Set(["weekend_review", "srs_review", "free_practice"]);

function groupOf(o: Outcome | null | undefined): Group {
  if (o === "independent" || o === "easy") return "good";
  if (o === "struggled" || o === "hints" || o === "failed") return "weak";
  return "none";
}

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const clamp = (n: number) => Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(n)));

export interface Estimator {
  /** A problem with no completed session yet. */
  newQuestion(problemId: number): Estimate;
  /** A problem seen before, priced by its last outcome (or `prevOutcome` when given). */
  review(problemId: number, prevOutcome?: Outcome | null): Estimate;
  /** An assignment: new pricing if the problem has no completed session, otherwise review pricing. */
  forProblem(problemId: number): Estimate;
  /** A completed session: its measured minutes (unrounded, 0 allowed), else the estimate from the history before it. */
  forSession(sessionId: string): Estimate;
}

export function buildEstimator(sessions: readonly EstimateSession[], difficulty: ReadonlyMap<number, Difficulty>): Estimator {
  const sorted = [...sessions].sort((a, b) => a.endedAt - b.endedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const newSamples = new Map<Difficulty | "all", number[]>();
  const reviewSamples: Record<Group, number[]> = { good: [], weak: [], none: [] };
  const last = new Map<number, Outcome | null>();
  /** Per completed session: its measured minutes, or (untimed) the estimate from the history before it. */
  const sessionMinutes = new Map<string, Estimate>();
  for (const s of sorted) {
    const seen = last.has(s.problemId);
    const prev = last.get(s.problemId) ?? null;
    if (s.minutes != null) sessionMinutes.set(s.id, { minutes: s.minutes, reason: "Time recorded" });
    else sessionMinutes.set(s.id, seen ? priceReview(reviewSamples, groupOf(prev)) : priceNew(newSamples, difficulty.get(s.problemId) ?? "Unknown"));
    // A recorded 0 counts as time spent today but not as a timing sample (it says nothing about pace).
    if (s.minutes != null && s.minutes > 0) {
      if (s.type === "first_attempt") {
        const d = difficulty.get(s.problemId) ?? "Unknown";
        for (const k of [d, "all"] as const) {
          const arr = newSamples.get(k) ?? [];
          arr.push(s.minutes);
          newSamples.set(k, arr);
        }
      } else if (REVIEW_TYPES.has(s.type) && seen) {
        reviewSamples[groupOf(prev)].push(s.minutes);
      }
    }
    last.set(s.problemId, s.outcome);
  }
  // The full history is fixed from here on: price each difficulty / outcome group once.
  const newCache = new Map<Difficulty, Estimate>();
  const reviewCache = new Map<Group, Estimate>();
  const newQuestion = (problemId: number): Estimate => {
    const d = difficulty.get(problemId) ?? "Unknown";
    let est = newCache.get(d);
    if (!est) newCache.set(d, (est = priceNew(newSamples, d)));
    return est;
  };
  const review = (problemId: number, prevOutcome?: Outcome | null): Estimate => {
    const g = groupOf(prevOutcome === undefined ? last.get(problemId) : prevOutcome);
    let est = reviewCache.get(g);
    if (!est) reviewCache.set(g, (est = priceReview(reviewSamples, g)));
    return est;
  };
  return {
    newQuestion,
    review,
    forProblem: (pid) => (last.has(pid) ? review(pid) : newQuestion(pid)),
    forSession: (sid) => sessionMinutes.get(sid) ?? { minutes: DEFAULT_REVIEW_MINUTES.none, reason: "Default" },
  };
}

const enough = (xs: readonly number[] | undefined) => (xs && xs.length >= MIN_SAMPLES ? median(xs) : null);

function priceNew(samples: ReadonlyMap<Difficulty | "all", number[]>, d: Difficulty): Estimate {
  const byDiff = enough(samples.get(d));
  if (byDiff != null) return { minutes: clamp(byDiff), reason: `Your median first attempt on ${d} problems` };
  const all = enough(samples.get("all"));
  if (all != null) return { minutes: clamp(all), reason: "Your median first attempt" };
  return { minutes: DEFAULT_NEW_MINUTES[d], reason: "Default for a new problem (not enough timed history yet)" };
}

const LABEL: Record<Group, string> = { good: "after an independent or easy solve", weak: "after a struggle or hints", none: "" };
function priceReview(samples: Readonly<Record<Group, number[]>>, g: Group): Estimate {
  const m = enough(samples[g]);
  return m != null
    ? { minutes: clamp(m), reason: `Your median review ${LABEL[g]}`.trim() }
    : { minutes: DEFAULT_REVIEW_MINUTES[g], reason: "Default for a review (not enough timed history yet)" };
}
