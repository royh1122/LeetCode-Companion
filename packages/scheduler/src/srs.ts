import { addDays, diffDays, weekdayOf, type LocalDate, type Outcome, type ReviewStage, type SrsSettings } from "@lcc/shared";

export interface ReviewStateCore {
  intervalDays: number;
  /** Consecutive independent/easy sessions. */
  successStreak: number;
  /** Failures (failed / needed hints) after the problem had reached the review stage. */
  lapses: number;
  reviewCount: number;
  stage: ReviewStage;
  lastOutcome: Outcome | null;
  lastReviewedDate: LocalDate | null;
  nextDueDate: LocalDate | null;
}

/**
 * Compute the recommended next interval after a completed session.
 *
 * Policy (all numbers configurable in Settings):
 *  - failed / needed hints → base interval (1 day). Streak resets; history is kept.
 *    A lapse is counted only if the problem was in the review stage or on a success streak
 *    (it had been going well), not for a first failure while still learning.
 *  - struggled → base (3 days) on first sight; after a long interval it shrinks to
 *    prev × struggledFactor, but never below the base and never above prev.
 *  - independent → base (7) the first time, then grows prev × independentMultiplier.
 *  - easy → base (21) the first time, then grows prev × easyMultiplier.
 *  - A review done before the interval was up grows it only in proportion to the days that
 *    passed: prev + (multiplier − 1) × elapsed (never below the base).
 *  - Growth only happens on top of an existing independent streak, so one lucky
 *    "easy" after a series of struggles doesn't jump straight to months.
 */
export function computeNextReview(
  prev: ReviewStateCore | null,
  outcome: Outcome,
  today: LocalDate,
  cfg: SrsSettings,
): ReviewStateCore {
  const base = cfg.baseIntervals[outcome];
  const prevInterval = prev?.intervalDays ?? 0;
  const prevStreak = prev?.successStreak ?? 0;
  let interval: number;
  let streak: number;
  let lapses = prev?.lapses ?? 0;
  let stage: ReviewStage;

  switch (outcome) {
    case "failed":
    case "hints": {
      interval = base;
      streak = 0;
      if (prev && (prev.stage === "review" || prevStreak > 0)) lapses += 1;
      stage = prev && (prev.stage === "review" || prev.stage === "relearning") ? "relearning" : "learning";
      break;
    }
    case "struggled": {
      interval = prevInterval > base ? Math.max(base, Math.min(prevInterval, Math.round(prevInterval * cfg.struggledFactor))) : base;
      streak = 0;
      stage = prev?.stage === "review" ? "review" : "learning";
      break;
    }
    case "independent":
    case "easy": {
      const mult = outcome === "easy" ? cfg.easyMultiplier : cfg.independentMultiplier;
      // An early review (before the interval was up) earns growth only for the days that actually
      // passed: a review one day after a solve shouldn't double the interval like one a week later.
      const elapsed = prev?.lastReviewedDate ? Math.max(0, diffDays(prev.lastReviewedDate, today)) : prevInterval;
      const grown = elapsed < prevInterval ? prevInterval + (mult - 1) * elapsed : prevInterval * mult;
      interval = prevStreak > 0 && prevInterval > 0 ? Math.max(base, Math.round(grown)) : base;
      streak = prevStreak + 1;
      stage = "review";
      break;
    }
  }
  interval = Math.min(Math.max(1, interval), cfg.maxIntervalDays);
  return {
    intervalDays: interval,
    successStreak: streak,
    lapses,
    reviewCount: (prev?.reviewCount ?? 0) + 1,
    stage,
    lastOutcome: outcome,
    lastReviewedDate: today,
    nextDueDate: addDays(today, interval),
  };
}

/** Intervals shorter than this are never moved: a next-day re-check after failed/hints stays on time. */
export const NUDGE_MIN_INTERVAL = 3;

/**
 * Move a spaced review off the weekdays in `avoid` (the plan's weekly review days), so reviews
 * don't collect on them. Only intervals of `NUDGE_MIN_INTERVAL` days or more move, by at most
 * 1 day (interval under 7), 2 (under 21) or 3, widened up to 3 if that finds no allowed day
 * (never to an interval under 1 day).
 * Among the allowed days in range, `seed` (the problem id) picks one deterministically, so the
 * moved reviews spread over several weekdays instead of piling onto one, and a replay of the
 * same history gives the same date. Nothing moves when every weekday is avoided or none fits.
 */
export function nudgeOffDays(state: ReviewStateCore, avoid: ReadonlySet<number>, seed: number, cfg: Pick<SrsSettings, "maxIntervalDays">): ReviewStateCore {
  const due = state.nextDueDate;
  if (!due || state.intervalDays < NUDGE_MIN_INTERVAL || avoid.size === 0 || avoid.size >= 7 || !avoid.has(weekdayOf(due))) return state;
  for (let reach = state.intervalDays < 7 ? 1 : state.intervalDays < 21 ? 2 : 3; reach <= 3; reach++) {
    const options: number[] = [];
    for (let off = -reach; off <= reach; off++) {
      const interval = state.intervalDays + off;
      if (off !== 0 && interval >= 1 && interval <= cfg.maxIntervalDays && !avoid.has(weekdayOf(addDays(due, off)))) options.push(off);
    }
    if (options.length > 0) {
      const off = options[pick(seed, diffDays("2000-01-01", due), options.length)]!;
      return { ...state, intervalDays: state.intervalDays + off, nextDueDate: addDays(due, off) };
    }
  }
  return state;
}

/** A deterministic, well-mixed index in [0, n) from two integers. */
function pick(a: number, b: number, n: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) % n;
}

/** Explicit override of the next review date (user picked a date). */
export function overrideNextReview(state: ReviewStateCore, nextDue: LocalDate, today: LocalDate): ReviewStateCore {
  const d = Math.max(1, Math.round((Date.parse(`${nextDue}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000));
  return { ...state, nextDueDate: nextDue, intervalDays: d };
}
