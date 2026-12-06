import { describe, expect, it } from "vitest";
import { DEFAULT_SRS_SETTINGS, addDays, diffDays, weekdayOf, type LocalDate, type Outcome } from "@lcc/shared";
import { computeNextReview, nudgeOffDays, type ReviewStateCore } from "../src";

const cfg = DEFAULT_SRS_SETTINGS;
const MON = "2026-11-09";
const SAT = 6;
const SUN = 0;
const WEEKEND = new Set([SAT, SUN]);

/** One step as the app does it: the SRS step, then moved off the avoided weekdays. */
function step(prev: ReviewStateCore | null, outcome: Outcome, date: LocalDate, avoid: ReadonlySet<number>, seed: number) {
  return nudgeOffDays(computeNextReview(prev, outcome, date, cfg), avoid, seed, cfg);
}

describe("early reviews grow by the days that passed", () => {
  const first = computeNextReview(null, "independent", MON, cfg); // 7 days
  it.each([
    [0, 7],
    [1, 8],
    [3, 10],
    [5, 12],
    [7, 14],
    [9, 14],
  ])("independent %i days after a 7-day independent → %i days", (elapsed, interval) => {
    expect(computeNextReview(first, "independent", addDays(MON, elapsed), cfg).intervalDays).toBe(interval);
  });

  it("an early easy never drops below the easy base, and a long on-time chain still doubles", () => {
    expect(computeNextReview(first, "easy", addDays(MON, 1), cfg).intervalDays).toBe(21);
    let s = first;
    for (const n of [14, 28, 56]) {
      s = computeNextReview(s, "independent", s.nextDueDate!, cfg);
      expect(s.intervalDays).toBe(n);
    }
  });

  it("weak results are unchanged by timing", () => {
    for (const o of ["struggled", "failed", "hints"] as Outcome[]) {
      expect(computeNextReview(first, o, addDays(MON, 1), cfg).intervalDays).toBe(computeNextReview(first, o, addDays(MON, 7), cfg).intervalDays);
    }
    expect(computeNextReview(first, "struggled", addDays(MON, 1), cfg).intervalDays).toBe(4); // 7 × 0.5, rounded
  });
});

describe("nudgeOffDays", () => {
  const at = (date: LocalDate, interval: number): ReviewStateCore => ({
    ...computeNextReview(null, "independent", date, cfg),
    intervalDays: interval,
    nextDueDate: addDays(date, interval),
  });
  const FRI = addDays(MON, 4);

  it("moves a 7–20 day review off the weekend by at most 2 days, the interval following the date", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const sat = nudgeOffDays(at(MON, 12), WEEKEND, seed, cfg);
      expect([4, 5, 1]).toContain(weekdayOf(sat.nextDueDate!)); // Thu, Fri or Mon
      const sun = nudgeOffDays(at(MON, 13), WEEKEND, seed, cfg);
      expect([5, 1, 2]).toContain(weekdayOf(sun.nextDueDate!)); // Fri, Mon or Tue
      expect(sun.nextDueDate).toBe(addDays(MON, sun.intervalDays));
    }
  });

  it("moves a 3-day struggled review too, but not a next-day re-check", () => {
    const struggled = nudgeOffDays(at(addDays(MON, 2), 3), WEEKEND, 1, cfg); // Wed + 3 = Sat
    expect(struggled.nextDueDate).toBe(addDays(MON, 4)); // Friday, 2 days
    const failed = at(FRI, 1); // Fri + 1 = Sat
    expect(nudgeOffDays(failed, WEEKEND, 1, cfg)).toEqual(failed);
  });

  it("leaves allowed days, and plans without review days, alone", () => {
    const weekday = at(MON, 7);
    expect(nudgeOffDays(weekday, WEEKEND, 1, cfg)).toEqual(weekday);
    const sat = at(FRI, 8);
    expect(nudgeOffDays(sat, new Set(), 1, cfg)).toEqual(sat);
    expect(nudgeOffDays(sat, new Set([0, 1, 2, 3, 4, 5, 6]), 1, cfg)).toEqual(sat);
  });

  it("spreads longer intervals over several weekdays, the same way every time", () => {
    const days = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const moved = nudgeOffDays(at(MON, 26), WEEKEND, seed, cfg); // Mon + 26 = Sat
      expect(WEEKEND.has(weekdayOf(moved.nextDueDate!))).toBe(false);
      expect(Math.abs(moved.intervalDays - 26)).toBeLessThanOrEqual(3);
      expect(nudgeOffDays(at(MON, 26), WEEKEND, seed, cfg)).toEqual(moved);
      days.add(weekdayOf(moved.nextDueDate!));
    }
    expect(days.size).toBeGreaterThanOrEqual(4); // Wed, Thu, Fri, Mon, Tue
  });

  it("widens the reach when no allowed day is within it, and stays under the maximum interval", () => {
    const fri = new Set([5, 6, 0]);
    const moved = nudgeOffDays(at(MON, 12), fri, 1, cfg); // Sat; Fri and Sun avoided too
    expect([4, 1]).toContain(weekdayOf(moved.nextDueDate!));
    const capped = nudgeOffDays(at(addDays(MON, 5), cfg.maxIntervalDays), new Set([weekdayOf(addDays(addDays(MON, 5), cfg.maxIntervalDays))]), 1, cfg);
    expect(capped.intervalDays).toBeLessThanOrEqual(cfg.maxIntervalDays);
  });
});

describe("weekday solves with a weekend review (default plan: Sat + Sun review days)", () => {
  it("no spaced review lands on a weekend, and they spread over the week", () => {
    const dueDays = new Set<number>();
    let seed = 0;
    for (let week = 0; week < 4; week++) {
      for (let d = 0; d < 5; d++) {
        for (const outcomes of [
          ["independent", "independent", "independent", "independent", "independent"],
          ["independent", "independent", "struggled", "independent", "easy"],
          ["struggled", "independent", "independent", "independent"],
        ] as Outcome[][]) {
          seed++;
          const solved = addDays(MON, week * 7 + d);
          let s = step(null, outcomes[0]!, solved, WEEKEND, seed);
          s = step(s, outcomes[1]!, addDays(MON, week * 7 + 5), WEEKEND, seed); // the Saturday review
          for (const o of outcomes.slice(2)) {
            const due = s.nextDueDate!;
            expect(WEEKEND.has(weekdayOf(due))).toBe(false);
            dueDays.add(weekdayOf(due));
            s = step(s, o, due, WEEKEND, seed); // done on the day it is due
          }
          expect(WEEKEND.has(weekdayOf(s.nextDueDate!))).toBe(false);
        }
      }
    }
    expect([...dueDays].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("the first spaced review after the weekend comes 8–12 days later (±2 off the weekend), not a fortnight", () => {
    for (let d = 0; d < 5; d++) {
      for (let seed = 1; seed <= 20; seed++) {
        const s = step(step(null, "independent", addDays(MON, d), WEEKEND, seed), "independent", addDays(MON, 5), WEEKEND, seed);
        const gap = diffDays(addDays(MON, 5), s.nextDueDate!);
        expect(Math.abs(gap - (7 + 5 - d))).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe("a plan without review days: every day is a normal day", () => {
  it("spaced reviews fall on every weekday, weekends included", () => {
    const dueDays = new Set<number>();
    let seed = 0;
    for (let d = 0; d < 14; d++) {
      seed++;
      let s = step(null, "independent", addDays(MON, d), new Set(), seed);
      for (let r = 0; r < 4; r++) {
        dueDays.add(weekdayOf(s.nextDueDate!));
        s = step(s, r === 1 ? "easy" : "independent", s.nextDueDate!, new Set(), seed);
      }
    }
    expect([...dueDays].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("an early review is still scaled, but nothing is moved", () => {
    const s = step(step(null, "independent", MON, new Set(), 1), "independent", addDays(MON, 4), new Set(), 1);
    expect(s.intervalDays).toBe(11); // 7 + 4
    expect(s.nextDueDate).toBe(addDays(MON, 15));
  });
});
