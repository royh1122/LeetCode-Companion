import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { addDays, weekdayOf, type Outcome } from "@lcc/shared";
import {
  createPlan,
  finishSession,
  getMeta,
  getProblemDetail,
  getTodayView,
  logManualAttempt,
  migrateReviewRules,
  postponeReview,
  REVIEW_RULES_VERSION,
  schema,
  setMeta,
  startSession,
} from "../src";
import { at, freshDb, TZ } from "./helpers";

const MON = "2026-11-09";
const LAST_SAT = addDays(MON, -9); // 2026-10-31, a Saturday
const isWeekend = (d: string) => weekdayOf(d) === 0 || weekdayOf(d) === 6;

function solveAll(db: ReturnType<typeof freshDb>, items: { assignment: { id: number }; problem: { id: number } }[], date: string, outcome: Outcome = "independent") {
  let minute = 0;
  for (const it of items) {
    const { session } = startSession(db, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: at(date, 10, minute) }, at(date, 10, minute));
    finishSession(db, session.id, { outcome, hintsUsed: false }, at(date, 10, minute + 5));
    minute += 6;
  }
}

function reviewStateOf(db: ReturnType<typeof freshDb>, problemId: number) {
  return db.select().from(schema.reviewState).where(eq(schema.reviewState.problemId, problemId)).get()!;
}

describe("spaced reviews and the weekly review days", () => {
  it("a default week (Mon–Fri new, Sat + Sun review) leaves no spaced review on a weekend", () => {
    const db = freshDb();
    expect(weekdayOf(LAST_SAT)).toBe(6);
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    const solved: { id: number; slug: string; day: number }[] = [];
    for (let d = 0; d < 5; d++) {
      const v = getTodayView(db, at(addDays(MON, d), 8));
      solved.push(...v.sections.newQuestions.map((i) => ({ id: i.problem.id, slug: i.problem.slug, day: d })));
      solveAll(db, v.sections.newQuestions, addDays(MON, d));
    }
    solveAll(db, getTodayView(db, at(addDays(MON, 5), 9)).sections.mandatory, addDays(MON, 5));
    solveAll(db, getTodayView(db, at(addDays(MON, 6), 9)).sections.mandatory, addDays(MON, 6));
    const weekdays = new Set<number>();
    for (const p of solved) {
      const detail = getProblemDetail(db, p.slug, at(addDays(MON, 7), 9))!;
      const due = detail.reviewState!.nextDueDate!;
      expect(isWeekend(due), `${p.slug} due ${due}`).toBe(false);
      weekdays.add(weekdayOf(due));
      // The finish dialog's recommendation is the date the replay stores.
      expect(detail.sessions.at(-1)!.recommendedReviewDate).toBe(due);
    }
    expect(weekdays.size).toBeGreaterThanOrEqual(3);
  });

  it("with review days, a review due on Saturday moves to a weekday; without them it stays", () => {
    const withReview = freshDb();
    createPlan(withReview, { startDate: MON, timeZone: TZ }, at(MON, 8));
    const without = freshDb();
    createPlan(without, { startDate: MON, timeZone: TZ, settings: { reviewDays: [], newPerWeekday: [5, 5, 5, 5, 5, 5, 5] } }, at(MON, 8));
    for (const db of [withReview, without]) logManualAttempt(db, { problemId: 1, date: LAST_SAT, outcome: "independent" }, at(MON, 8));
    const moved = reviewStateOf(withReview, 1);
    expect([addDays(LAST_SAT, 5), addDays(LAST_SAT, 6), addDays(LAST_SAT, 9)]).toContain(moved.nextDueDate); // Thu, Fri or Mon
    expect(moved.nextDueDate).toBe(addDays(LAST_SAT, moved.intervalDays));
    expect(reviewStateOf(without, 1).nextDueDate).toBe(addDays(LAST_SAT, 7)); // Saturday: every day is a normal day
  });

  it("re-derives stored review dates once per rules version, keeping postponements", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    logManualAttempt(db, { problemId: 1, date: LAST_SAT, outcome: "independent" }, at(MON, 8));
    logManualAttempt(db, { problemId: 2, date: LAST_SAT, outcome: "independent" }, at(MON, 8));
    postponeReview(db, 2, addDays(MON, 10), at(MON, 9));
    const fresh = reviewStateOf(db, 1).nextDueDate!;
    // As the old rules stored it: due on the Saturday a week later.
    db.update(schema.reviewState).set({ nextDueDate: addDays(LAST_SAT, 7), intervalDays: 7 }).where(eq(schema.reviewState.problemId, 1)).run();
    setMeta(db, "review_rules_version", "1");
    let backups = 0;
    migrateReviewRules(db, () => backups++, at(LAST_SAT, 12));
    expect(backups).toBe(1);
    expect(getMeta(db, "review_rules_version")).toBe(REVIEW_RULES_VERSION);
    expect(reviewStateOf(db, 1)).toMatchObject({ nextDueDate: fresh, postponedTo: null });
    expect(reviewStateOf(db, 2)).toMatchObject({ nextDueDate: addDays(MON, 10), postponedTo: addDays(MON, 10) });
    // Once done, it does nothing.
    db.update(schema.reviewState).set({ nextDueDate: addDays(LAST_SAT, 7) }).where(eq(schema.reviewState.problemId, 1)).run();
    migrateReviewRules(db, () => backups++);
    expect(backups).toBe(1);
    expect(reviewStateOf(db, 1).nextDueDate).toBe(addDays(LAST_SAT, 7));
  });

  it("never moves a review into the past: it is held at today (or at its old, already overdue date)", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    for (const id of [1, 2]) logManualAttempt(db, { problemId: id, date: LAST_SAT, outcome: "independent" }, at(MON, 8));
    const f1 = reviewStateOf(db, 1).nextDueDate!;
    const f2 = reviewStateOf(db, 2).nextDueDate!;
    const today = addDays(f1 > f2 ? f1 : f2, 5); // both new dates are in the past
    // Old dates: #1 was due after today; #2 was already overdue, but later than its new date.
    db.update(schema.reviewState).set({ nextDueDate: addDays(today, 3) }).where(eq(schema.reviewState.problemId, 1)).run();
    db.update(schema.reviewState).set({ nextDueDate: addDays(today, -1) }).where(eq(schema.reviewState.problemId, 2)).run();
    setMeta(db, "review_rules_version", "1");
    migrateReviewRules(db, undefined, at(today, 9));
    expect(reviewStateOf(db, 1)).toMatchObject({ nextDueDate: today, postponedTo: today });
    expect(reviewStateOf(db, 2)).toMatchObject({ nextDueDate: addDays(today, -1), postponedTo: addDays(today, -1) });
    // The hold lasts until the next session, which schedules from the real date again.
    const { session } = startSession(db, { problemId: 1, origin: "dashboard", startedAt: at(today, 10) }, at(today, 10));
    finishSession(db, session.id, { outcome: "independent", hintsUsed: false }, at(today, 10, 20));
    expect(reviewStateOf(db, 1).postponedTo).toBeNull();
  });
});
