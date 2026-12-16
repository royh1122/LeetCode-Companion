import { addDays, type LocalDate, WEEKDAY_NAMES, WEEKDAY_SHORT, weekdayOf } from "./dates";
import type { PlanSettings } from "./settings";

/**
 * The guided plan setup: a few plain choices, turned into ordinary plan settings. Nothing about
 * the choices themselves is stored; Study plan shows the resulting numbers.
 */
export type SetupPace = { kind: "light" } | { kind: "steady" } | { kind: "intense" } | { kind: "minutes"; minutes: number };

export interface SetupChoice {
  pace: SetupPace;
  /** JS weekdays (0 = Sunday) with new questions. */
  studyDays: number[];
  /** Review the week's new questions together at the weekend. */
  weeklyReview: boolean;
  /** Spread every list's topics apart instead of the lists' own order. */
  mixedTopics: boolean;
  listSlugs: string[];
}

export const SETUP_PACE_NEW = { light: 2, steady: 3, intense: 5 } as const;
/** New questions per study day with "By minutes": a maximum, the minutes decide. */
const MINUTES_MAX_NEW = 5;
const SAT = 6;
const SUN = 0;

export function planSettingsFromSetup(c: SetupChoice): Pick<PlanSettings, "listSlugs" | "newPerWeekday" | "reviewDays" | "timeBudget" | "listOrder"> {
  const days = new Set(c.studyDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (!days.size) throw new Error("Pick at least one study day.");
  const minutes = c.pace.kind === "minutes" ? Math.round(c.pace.minutes) : null;
  if (minutes != null && !(minutes >= 15 && minutes <= 600)) throw new Error("Minutes per day must be between 15 and 600.");
  const perDay = c.pace.kind === "minutes" ? MINUTES_MAX_NEW : SETUP_PACE_NEW[c.pace.kind];
  return {
    listSlugs: [...c.listSlugs],
    newPerWeekday: Array.from({ length: 7 }, (_, d) => (days.has(d) ? perDay : 0)),
    reviewDays: c.weeklyReview ? weekendReviewDays(days) : [],
    // Minutes on every day, so days without new questions still fit the reviews due then.
    timeBudget: minutes == null ? null : { minutesPerWeekday: Array(7).fill(minutes), minNewPerDay: 1 },
    listOrder: c.mixedTopics ? Object.fromEntries(c.listSlugs.map((s) => [s, "spread" as const])) : {},
  };
}

/** Weekly reviews on the weekend days without new questions (Sunday if both are study days). */
function weekendReviewDays(days: Set<number>): PlanSettings["reviewDays"] {
  const satFree = !days.has(SAT);
  const sunFree = !days.has(SUN);
  if (satFree && sunFree) return [{ weekday: SAT, quota: 12 }, { weekday: SUN, quota: null }];
  if (satFree) return [{ weekday: SAT, quota: null }];
  return [{ weekday: SUN, quota: null }];
}

/** The first study day on or after `today`. */
export function firstStudyDate(studyDays: number[], today: LocalDate): LocalDate {
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i);
    if (studyDays.includes(weekdayOf(d))) return d;
  }
  return today;
}

/** The setup's summary line, e.g. "You'll get 3 new questions Mon–Fri and review them together at the weekend. …". */
export function describeSetup(c: SetupChoice, today: LocalDate): string {
  const days = phraseDays(c.studyDays);
  const first = firstStudyDate(c.studyDays, today);
  const when = first === today ? "today" : WEEKDAY_NAMES[weekdayOf(first)];
  let s: string;
  if (c.pace.kind === "minutes") {
    s = `Each day is filled up to about ${Math.round(c.pace.minutes)} minutes of work, with new questions ${days}`;
    s += c.weeklyReview ? ", and you review the week's questions together at the weekend." : "; each question comes back for review when it's due.";
  } else {
    s = `You'll get ${SETUP_PACE_NEW[c.pace.kind]} new questions ${days}`;
    s += c.weeklyReview ? " and review them together at the weekend." : "; each comes back for review when it's due.";
  }
  return `${s} Your first questions arrive ${when}.`;
}

function phraseDays(studyDays: number[]): string {
  const set = new Set(studyDays);
  if (set.size === 7) return "every day";
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return "Mon–Fri";
  // Monday first.
  const names = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d)).map((d) => WEEKDAY_SHORT[d]);
  return `on ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`;
}
