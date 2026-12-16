import { DEFAULT_PLAN_SETTINGS, type PlanSettings } from "@lcc/shared";
import type { PlanDayInput } from "../src";

export const MON = "2026-11-09";

/** A Monday of an active plan starting that day: queue 1..40, nothing practised, open or due. */
export function input(over: Partial<PlanDayInput> = {}, settings: PlanSettings = DEFAULT_PLAN_SETTINGS): PlanDayInput {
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
    ...over,
  };
}
