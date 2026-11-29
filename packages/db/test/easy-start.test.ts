import { describe, expect, it, vi } from "vitest";
import { addDays, planSettingsFromSetup, type Outcome } from "@lcc/shared";
import {
  addAssignment,
  rescheduleAssignment,
  createPlan,
  doMoreToday,
  finishSession,
  getAppSettings,
  getTodayView,
  getUpcoming,
  importStudyLists,
  normalizeSettings,
  schema,
  setMeta,
  setPlanPaused,
  skipDay,
  startOneNow,
  startSession,
  updateAppSettings,
} from "../src";
import { at, freshDb, TZ } from "./helpers";

const MON = "2026-11-09";
type DB = ReturnType<typeof freshDb>;

/** Open today's list and finish everything on it; `outcome` picks each result. */
function doDay(db: DB, date: string, outcome: (pid: number, type: string) => Outcome = () => "independent") {
  const v = getTodayView(db, at(date, 9));
  const open = [...v.sections.mandatory, ...v.sections.srs, ...v.sections.newQuestions].filter((i) => i.assignment.status === "pending");
  let m = 0;
  for (const it of open) {
    const { session } = startSession(db, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: at(date, 10, m) }, at(date, 10, m));
    const o = outcome(it.problem.id, it.assignment.type);
    finishSession(db, session.id, { outcome: o, hintsUsed: o === "hints" }, at(date, 10, m + 5));
    m += 6;
  }
  return open.map((i) => ({ pid: i.problem.id, type: i.assignment.type }));
}

describe("plan without weekly reviews", () => {
  it("every finished question goes straight to spaced reviews; nothing waits for a weekend", () => {
    const db = freshDb();
    const settings = planSettingsFromSetup({ pace: { kind: "steady" }, studyDays: [0, 1, 2, 3, 4, 5, 6], weeklyReview: false, mixedTopics: false, listSlugs: ["sample-a", "sample-b"] });
    createPlan(db, { startDate: MON, timeZone: TZ, settings }, at(MON, 8));
    const mon = doDay(db, MON);
    const tue = doDay(db, addDays(MON, 1));
    expect(tue.filter((t) => t.type === "new")).toHaveLength(3);
    let weak = 0;
    const days: { date: string; did: { pid: number; type: string }[] }[] = [];
    for (let i = 2; i <= 7; i++) {
      const date = addDays(MON, i);
      const did = doDay(db, date, (_pid, type) => (type === "new" && weak++ === 0 ? "hints" : "independent"));
      days.push({ date, did });
    }
    // Wednesday's first new question needed hints → Thursday has its spaced review.
    const wedHints = days[0]!.did.find((d) => d.type === "new")!.pid;
    expect(days[1]!.did).toContainEqual({ pid: wedHints, type: "srs_review" });
    // Next Monday: Monday's independent questions are due (7 days) as spaced reviews.
    expect(days[5]!.did.filter((d) => d.type === "srs_review").map((d) => d.pid)).toEqual(expect.arrayContaining(mon.slice(0, 3).map((m) => m.pid)));
    // Saturday and Sunday are study days here: new questions, and never a weekly review.
    const types = db.select({ t: schema.assignments.type }).from(schema.assignments).all().map((r) => r.t);
    expect(types).not.toContain("weekend_review");
  });

  it("days without new questions still show the reviews due then", () => {
    const db = freshDb();
    const settings = planSettingsFromSetup({ pace: { kind: "steady" }, studyDays: [1, 2, 3, 4, 5], weeklyReview: false, mixedTopics: false, listSlugs: ["sample-a"] });
    createPlan(db, { startDate: MON, timeZone: TZ, settings }, at(MON, 8));
    for (let i = 0; i < 4; i++) doDay(db, addDays(MON, i));
    const fri = doDay(db, addDays(MON, 4), (_pid, type) => (type === "new" ? "hints" : "independent"));
    const sat = doDay(db, addDays(MON, 5));
    expect(sat.filter((d) => d.type === "new")).toEqual([]);
    expect(sat.map((d) => d.pid).sort()).toEqual(fri.filter((d) => d.type === "new").map((d) => d.pid).sort());
    expect(sat.every((d) => d.type === "srs_review")).toBe(true);
  });
});

describe("getting-started checklist setting", () => {
  it("settings saved before it existed read it as not hidden, without a warning", () => {
    const db = freshDb();
    const { gettingStartedHidden: _, ...old } = getAppSettings(db);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setMeta(db, "settings", JSON.stringify(old));
    expect(getAppSettings(db).gettingStartedHidden).toBe(false);
    expect(normalizeSettings(old).dropped).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("Hide is remembered", () => {
    const db = freshDb();
    updateAppSettings(db, { gettingStartedHidden: true });
    expect(getAppSettings(db).gettingStartedHidden).toBe(true);
  });
});

describe("Start one now", () => {
  const SAT = "2026-11-14";
  const NEXT_MON = "2026-11-16";
  const newOn = (db: DB, date: string) => getTodayView(db, at(date, 9)).sections.newQuestions.filter((i) => i.assignment.type === "new");

  it("on a day off with nothing left this week, it takes one early from the next study day", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8)); // 5 new Mon–Fri
    expect(newOn(db, SAT)).toHaveLength(0);
    const r = startOneNow(db, at(SAT, 10));
    expect(r.chargedTo).toBe(NEXT_MON);
    expect(newOn(db, SAT)).toHaveLength(1);
    doDay(db, SAT);
    // The calendar shows Monday one lighter, and Monday takes one fewer.
    expect(getUpcoming(db, 14, at(SAT, 12)).days.find((d) => d.date === NEXT_MON)!.newProblemIds).toHaveLength(4);
    expect(newOn(db, NEXT_MON)).toHaveLength(4);
    // Done on Saturday: it counts as done that week.
    expect(getTodayView(db, at(SAT, 12)).progress.weekNewDone).toBe(1);
  });

  it("one started early but left open shows on Monday without Monday losing a second question", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8));
    startOneNow(db, at(SAT, 10));
    expect(newOn(db, NEXT_MON)).toHaveLength(5); // the early one, still open, plus 4
  });

  it("repeated presses stop at the next study day's share", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8));
    for (let i = 0; i < 5; i++) expect(startOneNow(db, at(SAT, 10 + i)).chargedTo).toBe(NEXT_MON);
    expect(() => startOneNow(db, at(SAT, 16))).toThrow(/nothing more to start early/i);
    expect(newOn(db, NEXT_MON)).toHaveLength(5);
    // Tuesday is untouched.
    expect(getUpcoming(db, 14, at(SAT, 17)).days.find((d) => d.date === "2026-11-17")!.newProblemIds).toHaveLength(5);
  });

  it("makes up this week first when the week still has room, even with no study days left", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    for (let i = 0; i < 4; i++) doDay(db, addDays(MON, i)); // Friday is never opened
    const r = startOneNow(db, at(SAT, 10));
    expect(r.chargedTo).toBe(SAT);
    expect(newOn(db, NEXT_MON)).toHaveLength(5);
  });

  it("with the time budget on, it adds one new question and no reviews", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ, settings: { timeBudget: { minutesPerWeekday: [60, 600, 600, 600, 600, 600, 60], minNewPerDay: 1 } } }, at(SAT, 8));
    getTodayView(db, at(SAT, 9));
    const before = db.select().from(schema.assignments).all().length;
    expect(startOneNow(db, at(SAT, 10)).chargedTo).toBe(NEXT_MON);
    const added = db.select().from(schema.assignments).all().slice(before);
    expect(added.map((a) => a.type)).toEqual(["new"]);
    doDay(db, SAT);
    expect(newOn(db, NEXT_MON)).toHaveLength(4);
  });

  it("Do more today is unchanged: it still stops at this week's target", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8));
    expect(() => doMoreToday(db, 1, at(SAT, 10))).toThrow(/target is reached/i);
  });
});

describe("Today: why a day has no new questions, and the getting-started steps", () => {
  const SAT = "2026-11-14";
  const NEXT_MON = "2026-11-16";
  const view = (db: DB, date: string, hour = 9) => getTodayView(db, at(date, hour));

  it("a day off says so, when the next questions come, and that one can be started now", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8));
    const v = view(db, SAT);
    expect(v.newStatus).toEqual({ reason: "not_study_day", next: { date: NEXT_MON, count: 5, upTo: false }, canStartOne: true });
    startOneNow(db, at(SAT, 10));
    // A question is on today now: no reason, and another can still be started.
    expect(view(db, SAT, 11).newStatus).toMatchObject({ reason: null, canStartOne: true });
  });

  it("skipped, paused, not started yet", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    skipDay(db, plan.id, MON);
    expect(view(db, MON).newStatus?.reason).toBe("skipped");
    setPlanPaused(db, plan.id, true);
    expect(view(db, addDays(MON, 1)).newStatus).toEqual({ reason: "paused", next: null, canStartOne: false });
    const later = freshDb();
    createPlan(later, { startDate: NEXT_MON, timeZone: TZ }, at(MON, 8));
    expect(view(later, MON).newStatus).toMatchObject({ reason: "not_started", canStartOne: false });
  });

  it("this week's questions already done ahead", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    view(db, MON);
    doMoreToday(db, 20, at(MON, 10)); // the whole week's 25 on Monday…
    doDay(db, MON); // …all finished
    expect(view(db, addDays(MON, 1)).newStatus).toEqual({ reason: "target_done", next: { date: NEXT_MON, count: 5, upTo: false }, canStartOne: true });
  });

  it("every question in the lists used up", () => {
    const db = freshDb();
    importStudyLists(db, [{ slug: "tiny", name: "Tiny", planSubGroups: [{ name: null, questions: [{ titleSlug: "two-sum" }, { titleSlug: "sample-problem-1" }] }] }]);
    createPlan(db, { startDate: MON, timeZone: TZ, settings: { listSlugs: ["tiny"] } }, at(MON, 8));
    doDay(db, MON);
    expect(view(db, addDays(MON, 1)).newStatus).toEqual({ reason: "queue_empty", next: null, canStartOne: false });
  });

  it("with the time budget, the next day's count is a maximum", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ, settings: { timeBudget: { minutesPerWeekday: [60, 60, 60, 60, 60, 60, 60], minNewPerDay: 1 } } }, at(SAT, 8));
    expect(view(db, SAT).newStatus?.next).toMatchObject({ date: NEXT_MON, upTo: true });
  });

  it("getting-started steps follow the data; Hide is kept", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    expect(view(db, MON).gettingStarted).toEqual({ hidden: false, steps: { list: true, plan: true, firstQuestion: false, extension: false } });
    doDay(db, MON);
    db.insert(schema.devices).values({ id: "00000000-0000-4000-8000-000000000001", name: "Chrome", tokenHash: "x" }).run();
    expect(view(db, MON, 12).gettingStarted.steps).toEqual({ list: true, plan: true, firstQuestion: true, extension: true });
    updateAppSettings(db, { gettingStartedHidden: true });
    expect(view(db, MON, 13).gettingStarted.hidden).toBe(true);
  });
});

describe("Start one now: review fixes", () => {
  const SAT = "2026-11-14";
  const FRI = "2026-11-13";
  const NEXT_MON = "2026-11-16";
  const openNewOn = (db: DB, date: string) =>
    getTodayView(db, at(date, 9)).sections.newQuestions.filter((i) => i.assignment.type === "new" && (i.assignment.status === "pending" || i.assignment.status === "in_progress"));

  it("a question added for a later day and moved earlier still counts as carried over (unchanged rule)", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ, settings: { newPerWeekday: [0, 3, 3, 3, 3, 3, 0] } }, at(MON, 8));
    const mon = getTodayView(db, at(MON, 9)).sections.newQuestions.map((i) => i.problem.id);
    const extra = db.select().from(schema.problems).all().find((p) => !mon.includes(p.id) && p.slug === "sample-problem-70")!;
    const a = addAssignment(db, extra.id, addDays(MON, 2), { asNew: true }); // for Wednesday
    rescheduleAssignment(db, a.id, MON, at(MON, 10)); // moved to Monday
    // Finish Monday's own three; the moved one stays open over night.
    let m = 0;
    for (const it of getTodayView(db, at(MON, 11)).sections.newQuestions.filter((i) => i.problem.id !== extra.id)) {
      const { session } = startSession(db, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: at(MON, 12, m) }, at(MON, 12, m));
      finishSession(db, session.id, { outcome: "independent", hintsUsed: false }, at(MON, 12, m + 5));
      m += 6;
    }
    // Tuesday: the carried-over question takes one of Tuesday's 3 slots, as before.
    expect(openNewOn(db, addDays(MON, 1))).toHaveLength(3);
  });

  it("borrowing counts questions already moved onto the next study day", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ, settings: { newPerWeekday: [0, 3, 3, 3, 3, 3, 0] } }, at(MON, 8));
    for (let i = 0; i < 4; i++) doDay(db, addDays(MON, i));
    const fri = getTodayView(db, at(FRI, 9)).sections.newQuestions;
    rescheduleAssignment(db, fri[0]!.assignment.id, NEXT_MON, at(FRI, 10)); // one of Friday's moved to Monday
    doDay(db, FRI);
    let n = 0;
    for (; n < 5; n++) {
      try {
        startOneNow(db, at(SAT, 10 + n));
      } catch {
        break;
      }
    }
    expect(n).toBe(2); // Monday's 3 = the moved one + 2 started early
    expect(openNewOn(db, NEXT_MON)).toHaveLength(3);
  });

  it("the calendar counts a question started early, moved to its day and finished", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8));
    const { problemId } = startOneNow(db, at(SAT, 10));
    const a = db.select().from(schema.assignments).all().find((x) => x.problemId === problemId)!;
    const { session } = startSession(db, { problemId, assignmentId: a.id, origin: "dashboard", startedAt: at(SAT, 11) }, at(SAT, 11));
    rescheduleAssignment(db, a.id, NEXT_MON, at(SAT, 11, 30));
    finishSession(db, session.id, { outcome: "independent", hintsUsed: false }, at(SAT, 12));
    expect(getUpcoming(db, 14, at(SAT, 13)).days.find((d) => d.date === NEXT_MON)!.newProblemIds).toHaveLength(4);
  });
});

describe("Do more with every question used up", () => {
  it("says so instead of silently adding nothing", () => {
    const db = freshDb();
    importStudyLists(db, [{ slug: "tiny", name: "Tiny", planSubGroups: [{ name: null, questions: [{ titleSlug: "two-sum" }] }] }]);
    createPlan(db, { startDate: MON, timeZone: TZ, settings: { listSlugs: ["tiny"] } }, at(MON, 8));
    doDay(db, MON);
    expect(() => doMoreToday(db, 1, at(MON, 12))).toThrow(/all the questions in your lists/i);
  });
});
