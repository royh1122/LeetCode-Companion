import { describe, expect, it } from "vitest";
import { DEFAULT_TIME_BUDGET, addDays, planSettingsPatchSchema, type Outcome } from "@lcc/shared";
import {
  createPlan,
  doMoreMinutes,
  doMoreToday,
  exportAll,
  finishSession,
  getActivePlan,
  getAnalytics,
  getLightDays,
  getLightMinutes,
  getReviewQueue,
  getTodayView,
  getUpcoming,
  importAll,
  loadEstimator,
  logManualAttempt,
  pendingQueue,
  setDayMode,
  skipDay,
  startSession,
  unskipDay,
  updatePlanSettings,
  usedMinutesToday,
  type Db,
} from "../src";
import { at, freshDb, TZ } from "./helpers";

// The week of 2026-11-09 (Monday).
const MON = "2026-11-09";
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const SAT = addDays(MON, 5);
const NEXT_MON = addDays(MON, 7);
const NEXT_TUE = addDays(MON, 8);

type View = ReturnType<typeof getTodayView>;
type Item = View["sections"]["newQuestions"][number];
const isOpen = (i: Item) => i.assignment.status === "pending" || i.assignment.status === "in_progress";
const openNew = (v: View) => v.sections.newQuestions.filter(isOpen);
const openSrs = (v: View) => v.sections.srs.filter(isOpen);

function budgetPlan(db: Db, minutes = 90, minNew = 1) {
  return createPlan(
    db,
    { startDate: MON, timeZone: TZ, settings: { timeBudget: { minutesPerWeekday: [minutes, minutes, minutes, minutes, minutes, minutes, minutes], minNewPerDay: minNew } } },
    at(MON, 7),
  );
}

/** Finish items with a recorded time (minutes) so they become timing samples. */
function solve(db: Db, items: Item[], date: string, outcome: Outcome = "independent", minutes = 10, hour = 10) {
  let minute = 0;
  for (const it of items) {
    const { session } = startSession(db, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: at(date, hour, minute) }, at(date, hour, minute));
    finishSession(db, session.id, { outcome, hintsUsed: false, durationOverrideMs: minutes * 60_000 }, at(date, hour, minute + 1));
    minute += 2;
  }
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("time budget settings", () => {
  it("is off by default and an old settings blob parses with it off", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 7));
    expect(plan.settings.timeBudget).toBeNull();
    expect(getTodayView(db, at(MON, 8)).time).toBeNull();
  });

  it("a partial save (e.g. a rename) never turns an enabled budget off; explicit null does", () => {
    const db = freshDb();
    const plan = budgetPlan(db);
    const rename = planSettingsPatchSchema.parse({ srsDailyCap: 4 });
    expect("timeBudget" in rename).toBe(false);
    updatePlanSettings(db, plan.id, { ...rename, name: "Renamed" });
    expect(getActivePlan(db)!.settings.timeBudget).toEqual({ minutesPerWeekday: Array(7).fill(90), minNewPerDay: 1 });
    updatePlanSettings(db, plan.id, planSettingsPatchSchema.parse({ timeBudget: null }));
    expect(getActivePlan(db)!.settings.timeBudget).toBeNull();
    updatePlanSettings(db, plan.id, planSettingsPatchSchema.parse({ timeBudget: DEFAULT_TIME_BUDGET }));
    expect(getActivePlan(db)!.settings.timeBudget).toEqual(DEFAULT_TIME_BUDGET);
  });
});

describe("daily allocation under the time budget", () => {
  it("fills the day with new questions up to the budget and the quota", () => {
    const db = freshDb();
    budgetPlan(db, 40);
    const v = getTodayView(db, at(MON, 8));
    const est = loadEstimator(db);
    const costs = openNew(v).map((i) => est.forProblem(i.problem.id).minutes);
    expect(costs.length).toBeGreaterThanOrEqual(1); // the floor
    // Everything after the floor fits the 40 minutes.
    expect(costs.length === 1 || sum(costs) <= 40).toBe(true);
    expect(v.time).toMatchObject({ minutes: 40, done: 0 });
    expect(v.time!.planned).toBe(sum(costs));
    expect(openNew(v).every((i) => i.estimate != null)).toBe(true);
    // Opening again the same day adds nothing.
    expect(openNew(getTodayView(db, at(MON, 20)))).toHaveLength(costs.length);
  });

  it("due reviews come first and new questions get what's left (never fewer than the floor)", () => {
    const db = freshDb();
    budgetPlan(db, 90);
    // Week 1: do every day's new questions so reviews come due next week.
    for (const d of [MON, TUE, WED]) solve(db, openNew(getTodayView(db, at(d, 8))), d, "independent", 10);
    // Weekend reviews (Sat/Sun) done, so next week's spaced reviews come due 7+ days later.
    for (const d of [SAT, addDays(MON, 6)]) {
      const v = getTodayView(db, at(d, 8));
      solve(db, v.sections.mandatory.filter(isOpen), d, "hints", 10);
    }
    const v = getTodayView(db, at(NEXT_TUE, 8));
    const srs = openSrs(v);
    const fresh = openNew(v).filter((i) => !i.carriedOver);
    expect(srs.length).toBeGreaterThan(0);
    expect(fresh.length).toBeGreaterThanOrEqual(1);
    // Reviews (after "hints", 1-day interval) took time first: fewer than the quota of 5 new.
    expect(fresh.length).toBeLessThan(5);
    // Beyond the floor, the day stays within 90 minutes.
    const floorCost = v.time!.planned - sum(srs.map((i) => i.estimate!.minutes)) - sum(fresh.slice(1).map((i) => i.estimate!.minutes));
    expect(v.time!.planned - floorCost).toBeLessThanOrEqual(90);
  });

  it("work finished before the day's allocation counts toward the budget", () => {
    const db = freshDb();
    const plan = budgetPlan(db, 30, 1);
    // An hour of free practice logged before the dashboard is opened today.
    const far = pendingQueue(db, plan.id).at(-1)!.problemId;
    logManualAttempt(db, { problemId: far, date: MON, outcome: "independent", durationMin: 60 }, at(MON, 7, 30));
    const v = getTodayView(db, at(MON, 8));
    expect(v.time!.done).toBe(60);
    expect(openNew(v)).toHaveLength(1); // only the floor
  });

  it("a session crossing midnight counts on the day it ended", () => {
    const db = freshDb();
    budgetPlan(db, 90);
    const mon = getTodayView(db, at(MON, 8));
    const it = openNew(mon)[0]!;
    const { session } = startSession(db, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: at(MON, 23, 30) }, at(MON, 23, 30));
    finishSession(db, session.id, { outcome: "independent", hintsUsed: false, durationOverrideMs: 50 * 60_000 }, at(TUE, 0, 20));
    expect(getTodayView(db, at(TUE, 8)).time!.done).toBe(50);
  });

  it("skip then un-skip: the floor isn't granted twice and a started question still counts", () => {
    const db = freshDb();
    const plan = budgetPlan(db, 1, 1); // 1 minute: only the floor is placed
    const before = openNew(getTodayView(db, at(MON, 8)));
    expect(before).toHaveLength(1);
    startSession(db, { problemId: before[0]!.problem.id, assignmentId: before[0]!.assignment.id, origin: "dashboard" }, at(MON, 8, 30));
    skipDay(db, plan.id, MON);
    unskipDay(db, plan.id, MON);
    const back = openNew(getTodayView(db, at(MON, 10)));
    expect(back.map((i) => i.problem.id)).toEqual([before[0]!.problem.id]);
  });

  it("a 0-minute day gets no new questions or spaced reviews", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ, settings: { timeBudget: { minutesPerWeekday: [0, 0, 90, 90, 90, 90, 0], minNewPerDay: 1 } } }, at(MON, 7));
    const v = getTodayView(db, at(MON, 8));
    expect(openNew(v)).toHaveLength(0);
    expect(v.time!.minutes).toBe(0);
  });
});

describe("light days in minutes", () => {
  it("count light days only without the budget; minutes only with it; inactive rows are kept", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 7));
    setDayMode(db, plan.id, WED, { mode: "light", newQuota: 2 }, at(MON, 8));
    expect(() => setDayMode(db, plan.id, TUE, { mode: "light_minutes", minutes: 30 }, at(MON, 8))).toThrow(/time budget/);
    updatePlanSettings(db, plan.id, { timeBudget: DEFAULT_TIME_BUDGET });
    const on = getActivePlan(db)!;
    expect(getLightDays(db, plan.id, on).size).toBe(0); // suspended
    expect(() => setDayMode(db, plan.id, TUE, { mode: "light", newQuota: 1 }, at(MON, 8))).toThrow(/minutes/);
    setDayMode(db, plan.id, TUE, { mode: "light_minutes", minutes: 0 }, at(MON, 8));
    expect(() => setDayMode(db, plan.id, addDays(MON, 3), { mode: "light_minutes", minutes: 90 }, at(MON, 8))).toThrow(/0 to 89/);
    expect([...getLightMinutes(db, on)]).toEqual([[TUE, 0]]);
    const days = getUpcoming(db, 7, at(MON, 8)).days;
    expect(days.find((d) => d.date === WED)!.inactiveLight).toBe(true);
    expect(days.find((d) => d.date === TUE)!.budget).toMatchObject({ minutes: 0, lightMinutes: 0, ceiling: 0 });
    // Tuesday under a 0-minute light day: no new questions.
    expect(openNew(getTodayView(db, at(TUE, 8))).filter((i) => !i.carriedOver)).toHaveLength(0);
  });

  it("export/import round-trips both kinds, including 0 minutes", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 7));
    setDayMode(db, plan.id, WED, { mode: "light", newQuota: 2 }, at(MON, 8));
    updatePlanSettings(db, plan.id, { timeBudget: DEFAULT_TIME_BUDGET });
    setDayMode(db, plan.id, TUE, { mode: "light_minutes", minutes: 0 }, at(MON, 8));
    const data = exportAll(db);
    const target = freshDb({ seed: false });
    importAll(target, JSON.parse(JSON.stringify(data)));
    const p = getActivePlan(target)!;
    expect(p.settings.timeBudget).toEqual(DEFAULT_TIME_BUDGET);
    expect([...getLightMinutes(target, p)]).toEqual([[TUE, 0]]);
    expect([...getLightDays(target, p.id)]).toEqual([[WED, 2]]);
    // The documented minutes shape has no newQuota; it must not be dropped.
    const plans = (data as unknown as { plans: { lightDays: unknown[] }[] }).plans;
    expect(plans[0]!.lightDays).toContainEqual({ date: TUE, minutes: 0 });
  });

  it("accepts a hand-written { date, minutes } light day on import", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ, settings: { timeBudget: DEFAULT_TIME_BUDGET } }, at(MON, 7));
    const data = JSON.parse(JSON.stringify(exportAll(db)));
    data.plans[0].lightDays = [{ date: TUE, minutes: 30 }, { date: WED, minutes: -1 }];
    const target = freshDb({ seed: false });
    importAll(target, data);
    expect([...getLightMinutes(target, getActivePlan(target)!)]).toEqual([[TUE, 30]]);
    expect(plan.id).toBeGreaterThan(0);
  });

  it("writes format version 2 and still imports a version-1 file (no budget fields)", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 7));
    setDayMode(db, plan.id, WED, { mode: "light", newQuota: 2 }, at(MON, 8));
    const data = JSON.parse(JSON.stringify(exportAll(db)));
    expect(data.version).toBe(2);
    data.version = 1;
    delete data.plans[0].settings.timeBudget;
    const target = freshDb({ seed: false });
    importAll(target, data);
    const p = getActivePlan(target)!;
    expect(p.settings.timeBudget).toBeNull();
    expect([...getLightDays(target, p.id)]).toEqual([[WED, 2]]);
  });
});

describe("Do more today in minutes", () => {
  it("adds only what fits, reviews first, then new questions within the week's target", () => {
    const db = freshDb();
    budgetPlan(db, 20, 0);
    getTodayView(db, at(MON, 8));
    const r = doMoreMinutes(db, 45, at(MON, 12));
    expect(r.reviews).toBe(0); // nothing due yet
    expect(r.newQuestions).toBeGreaterThan(0);
    expect(r.minutes).toBeLessThanOrEqual(45);
    // 0 minutes adds nothing.
    expect(doMoreMinutes(db, 0, at(MON, 13))).toEqual({ reviews: 0, newQuestions: 0, minutes: 0 });
  });

  it("refuses without a budget; the count-based Do more refuses with one (stale dashboard)", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 7));
    expect(() => doMoreMinutes(db, 30, at(MON, 9))).toThrow(/off/);
    const on = freshDb();
    budgetPlan(on);
    expect(() => doMoreToday(on, 1, at(MON, 9))).toThrow(/time budget is on/);
  });

  it("takes due reviews first, and still adds reviews once the week's new target is used up", () => {
    const db = freshDb();
    const plan = budgetPlan(db, 90, 1);
    // Practise five far-off problems two weeks ago (independent) → due now, not this week's cohort.
    const far = pendingQueue(db, plan.id).slice(-5).map((q) => q.problemId);
    for (const pid of far) logManualAttempt(db, { problemId: pid, date: addDays(MON, -14), outcome: "independent", durationMin: 10 }, at(addDays(MON, -14), 20));
    // A 1-minute day: the floor only; the due reviews don't fit and stay off the list.
    updatePlanSettings(db, plan.id, { timeBudget: { minutesPerWeekday: Array(7).fill(1), minNewPerDay: 1 } });
    const v = getTodayView(db, at(MON, 8));
    expect(openSrs(v)).toHaveLength(0);
    // Ask for exactly enough for one review or one new question, not both: reviews first means a
    // review is taken and the new question no longer fits (new-first would take the new one).
    const est = loadEstimator(db);
    const reviewCost = est.forProblem(far[0]!).minutes;
    const nextNew = pendingQueue(db, plan.id).find((q) => !far.includes(q.problemId))!.problemId;
    const newCost = est.forProblem(nextNew).minutes;
    expect(reviewCost).toBeGreaterThan(0);
    expect(newCost).toBeGreaterThan(0);
    const ask = Math.max(reviewCost, newCost);
    const r = doMoreMinutes(db, ask, at(MON, 9));
    expect(r.reviews).toBeGreaterThan(0);
    expect(r.newQuestions).toBe(0);
    expect(r.minutes).toBeLessThanOrEqual(ask);
    const after = getTodayView(db, at(MON, 10));
    expect(openSrs(after).map((i) => i.problem.id).every((pid) => far.includes(pid))).toBe(true);
    expect(openSrs(after).length).toBeLessThan(far.length); // some reviews are still due
    // Use up the week's new target, then ask again: the remaining reviews still come, never new.
    updatePlanSettings(db, plan.id, { newPerWeekday: [0, 1, 0, 0, 0, 0, 0] });
    const again = doMoreMinutes(db, 90, at(MON, 11));
    expect(again.reviews).toBeGreaterThan(0);
    expect(again.newQuestions).toBe(0);
  });
});

describe("analytics with the time budget", () => {
  it("adds each week's budget minutes from the plan start; none without a budget", () => {
    const db = freshDb();
    createPlan(db, { startDate: WED, timeZone: TZ, settings: { timeBudget: DEFAULT_TIME_BUDGET } }, at(MON, 7));
    const a = getAnalytics(db, {}, at(NEXT_MON, 9));
    expect(a.budgetOn).toBe(true);
    const week1 = a.weekly.find((w) => w.week === MON)!;
    // Wed–Fri 3 × 90 + Sat/Sun 2 × 120 = 510.
    expect(week1.budgetMinutes).toBe(510);
    expect(a.weekly.find((w) => w.week === NEXT_MON)!.budgetMinutes).toBe(5 * 90 + 2 * 120);
    expect(a.weekly.find((w) => w.week === addDays(MON, -7))!.budgetMinutes).toBeNull();

    const off = freshDb();
    createPlan(off, { startDate: MON, timeZone: TZ }, at(MON, 7));
    const b = getAnalytics(off, {}, at(NEXT_MON, 9));
    expect(b.budgetOn).toBe(false);
    expect(b.weekly.every((w) => w.budgetMinutes == null)).toBe(true);
  });
});

describe("Review queue and the weekend review", () => {
  it("this week's cohort is marked covered and left out of \"I have more time\", but can still be pulled by hand", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 7));
    // Struggled on Monday → due Thursday, but Saturday's review covers it.
    solve(db, openNew(getTodayView(db, at(MON, 8))).slice(0, 1), MON, "struggled", 10);
    const q = getReviewQueue(db, at(addDays(MON, 3), 9));
    expect(q.dueNow.some((r) => r.waitsForWeekend)).toBe(true);
    expect(q.autoPullable).toHaveLength(0); // "I have more time" leaves it for the review day
    expect(q.pullableNow).toHaveLength(1); // the Review queue's manual pull may still take it (as on main)
    // Next week the problem is reviewed normally again.
    expect(getReviewQueue(db, at(NEXT_MON, 9)).dueNow.every((r) => !r.waitsForWeekend)).toBe(true);
  });
});

describe("time already spent today", () => {
  it("is exact for the fit check and rounded only for display", () => {
    const db = freshDb();
    budgetPlan(db, 90, 1);
    const v = getTodayView(db, at(MON, 8));
    solve(db, openNew(v).slice(0, 1), MON, "independent", 0.4); // 24 seconds
    const used = usedMinutesToday(db, MON, TZ, loadEstimator(db));
    expect(used.done).toBe(0);
    expect(used.total).toBeCloseTo(used.planned + 0.4);
  });
});
