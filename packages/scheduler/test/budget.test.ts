import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN_SETTINGS, addDays, type PlanSettings } from "@lcc/shared";
import { planDay, type DayBudget, type DueReview, type PlanDayInput } from "../src";

const MON = "2026-11-09";
const SAT = addDays(MON, 5);

/** Queue problems 1..40 cost 14 min (new); review problems ≥ 100 cost 7 unless listed. */
const costs = new Map<number, number>();
const cost = (pid: number) => costs.get(pid) ?? (pid >= 100 ? 7 : 14);

function budget(over: Partial<DayBudget> = {}): DayBudget {
  return { minutes: 90, light: false, minNew: 1, usedMinutes: 0, newBookedToday: 0, weekRemaining: 25, cost, ...over };
}
function input(over: Partial<PlanDayInput> = {}, settings: PlanSettings = DEFAULT_PLAN_SETTINGS): PlanDayInput {
  return {
    today: MON,
    plan: { status: "active", startDate: MON, settings },
    isSkipped: false,
    allocated: { newQuestions: false, srs: false },
    queue: Array.from({ length: 40 }, (_, i) => ({ problemId: i + 1 })),
    practicedProblemIds: new Set(),
    openAssignments: [],
    weekReviewAssigned: new Set(),
    cohort: [],
    dueReviews: [],
    budget: budget(),
    ...over,
  };
}
const due = (pid: number, overdue = 0, lastOutcome: DueReview["lastOutcome"] = "independent"): DueReview => ({
  problemId: pid,
  nextDueDate: addDays(MON, -overdue),
  intervalDays: 7,
  lapses: 0,
  lastOutcome,
  firstPracticedDate: addDays(MON, -14),
});

describe("planDay with a time budget", () => {
  it("without a budget, nothing changes (count-based day)", () => {
    const r = planDay(input({ budget: undefined, dueReviews: [due(100), due(101)] }));
    expect(r.createNew).toEqual([1, 2, 3, 4, 5]);
    expect(r.createSrs).toEqual([100, 101]);
  });

  it("no reviews due: new questions fill the budget up to the day's quota", () => {
    // 5 × 14 = 70 ≤ 90; the quota (5) is the limit.
    expect(planDay(input()).createNew).toEqual([1, 2, 3, 4, 5]);
    // A 40-minute day: 2 fit (28), a third would be 42.
    expect(planDay(input({ budget: budget({ minutes: 40 }) })).createNew).toEqual([1, 2]);
  });

  it("reviews go first; new questions get what's left", () => {
    const reviews = Array.from({ length: 8 }, (_, i) => due(100 + i, 1));
    const r = planDay(input({ dueReviews: reviews }));
    // Floor reserves 14; reviews fill up to 76 → 10 reviews would be 70 but only 8 are due (56).
    expect(r.createSrs).toHaveLength(8);
    // 56 + 14 (floor) = 70; one more new (84) fits; another (98) doesn't.
    expect(r.createNew).toEqual([1, 2]);
  });

  it("the floor is placed even when reviews fill the day (option A), and reviews leave room for it", () => {
    const reviews = Array.from({ length: 20 }, (_, i) => due(100 + i, 1));
    const r = planDay(input({ dueReviews: reviews }));
    // 90 − 14 reserved = 76 → 10 reviews (70).
    expect(r.createSrs).toHaveLength(10);
    expect(r.createNew).toEqual([1]);
    // Already-used minutes (carried work) can push past the budget: the floor still comes.
    const heavy = planDay(input({ dueReviews: reviews, budget: budget({ usedMinutes: 100 }) }));
    expect(heavy.createSrs).toEqual([]);
    expect(heavy.createNew).toEqual([1]);
  });

  it("skips a review that doesn't fit and tries the next; never auto-picks one longer than the day", () => {
    costs.set(100, 80).set(101, 95);
    try {
      const r = planDay(input({ dueReviews: [due(101, 3), due(100, 2), due(102, 1)], budget: budget({ minNew: 0 }) }));
      // 101 (95 min) is longer than the whole 90-minute day; 100 (80) fits; 102 (7) still fits (87).
      expect(r.createSrs).toEqual([100, 102]);
      expect(r.createNew).toEqual([]);
    } finally {
      costs.clear();
    }
  });

  it("a 0-minute day picks only mandatory reviews", () => {
    const cohort = [1, 2, 3].map((pid) => ({ problemId: pid, completedDate: MON }));
    const r = planDay(input({ today: SAT, cohort, dueReviews: [due(100)], budget: budget({ minutes: 0 }) }));
    expect(r.createWeekendReview).toEqual([1, 2, 3]);
    expect(r.createSrs).toEqual([]);
    expect(r.markAllocated).toEqual({ newQuestions: true, srs: true });
  });

  it("mandatory reviews are always placed and use up the budget", () => {
    const cohort = Array.from({ length: 12 }, (_, i) => ({ problemId: 200 + i, completedDate: MON }));
    costs.set(100, 7);
    for (let i = 0; i < 12; i++) costs.set(200 + i, 9); // 12 × 9 = 108 of 120
    try {
      const r = planDay(input({ today: SAT, cohort, dueReviews: [due(100), due(101)], budget: budget({ minutes: 120 }) }));
      expect(r.createWeekendReview).toHaveLength(12);
      // 108 used; one 7-minute review fits (115), the second doesn't (122). No new on Saturday (quota 0).
      expect(r.createSrs).toEqual([100]);
      expect(r.createNew).toEqual([]);
    } finally {
      costs.clear();
    }
  });

  it("light day in minutes: reviews still fit, no floor", () => {
    const r = planDay(input({ dueReviews: [due(100), due(101)], budget: budget({ minutes: 10, light: true }) }));
    expect(r.createSrs).toEqual([100]);
    expect(r.createNew).toEqual([]);
  });

  it("skipped day: no new questions and the new part stays open; reviews still fit", () => {
    const r = planDay(input({ isSkipped: true, dueReviews: [due(100)] }));
    expect(r.createNew).toEqual([]);
    expect(r.createSrs).toEqual([100]);
    expect(r.markAllocated).toEqual({ newQuestions: false, srs: true });
  });

  it("after un-skip, the floor isn't granted twice and counts toward the day's pull", () => {
    // Quota 2 here; one new question already booked today (started before the skip).
    const settings = { ...DEFAULT_PLAN_SETTINGS, newPerWeekday: [0, 2, 2, 2, 2, 2, 0] };
    const open = [{ id: 1, problemId: 1, type: "new" as const, scheduledDate: MON, status: "in_progress" as const }];
    const r = planDay(
      input(
        {
          allocated: { newQuestions: false, srs: true },
          openAssignments: open,
          week: { cumShare: 2, assignedBefore: 0, ownToday: 1 },
          budget: budget({ minNew: 2, newBookedToday: 1, usedMinutes: 90 }),
        },
        settings,
      ),
    );
    // pull = 2 − 1 = 1; floorLeft = min(1, 2 − 1) = 1 → exactly one more, even over budget.
    expect(r.createNew).toEqual([2]);
    // With minNew 1 and one booked, no floor is left, and the full budget leaves no room.
    const r2 = planDay(
      input(
        { allocated: { newQuestions: false, srs: true }, openAssignments: open, week: { cumShare: 2, assignedBefore: 0, ownToday: 1 }, budget: budget({ newBookedToday: 1, usedMinutes: 90 }) },
        settings,
      ),
    );
    expect(r2.createNew).toEqual([]);
  });

  it("never passes the week's remaining target, even with the floor", () => {
    expect(planDay(input({ budget: budget({ weekRemaining: 0 }) })).createNew).toEqual([]);
    expect(planDay(input({ budget: budget({ weekRemaining: 2 }) })).createNew).toEqual([1, 2]);
  });

  it("keeps queue order for new questions and the overlap policy", () => {
    costs.set(2, 60);
    try {
      const r = planDay(input({ practicedProblemIds: new Set([1]), budget: budget({ minutes: 50, minNew: 0 }) }));
      // 1 is practised (skipped); 2 costs 60 and doesn't fit → stop, don't jump ahead to 3.
      expect(r.skipPracticedQueue).toEqual([1]);
      expect(r.createNew).toEqual([]);
    } finally {
      costs.clear();
    }
  });

  it("is idempotent once both parts ran", () => {
    const r = planDay(input({ allocated: { newQuestions: true, srs: true }, dueReviews: [due(100)] }));
    expect(r.createNew).toEqual([]);
    expect(r.createSrs).toEqual([]);
  });

  it("this week's cohort waits for the weekend review instead of a spaced pick", () => {
    const cohort = [{ problemId: 100, completedDate: MON }];
    const r = planDay(input({ today: addDays(MON, 1), cohort, dueReviews: [due(100, 0)] }));
    expect(r.createSrs).toEqual([]);
  });
});
