import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { addDays, toLocalDate } from "@lcc/shared";
import {
  backupDatabaseSync,
  createPlan,
  exportAll,
  finishSession,
  getAppSettings,
  getProblemBySlug,
  getProblemStats,
  getTodayView,
  importAll,
  importStudyLists,
  logManualAttempt,
  migrateReviewRules,
  openDb,
  postponeReview,
  recordSubmission,
  rescheduleAssignment,
  sampleLists,
  schema,
  setMeta,
  startOneNow,
  startSession,
  updatePlanSettings,
} from "../src";
import { at, freshDb, TZ } from "./helpers";

const MON = "2026-11-09";
const SAT = "2026-11-14";
const SUN = "2026-11-15";
const NEXT_MON = "2026-11-16";
const LAST_SAT = "2026-10-31";

const stateOf = (db: ReturnType<typeof freshDb>, problemId: number) => db.select().from(schema.reviewState).where(eq(schema.reviewState.problemId, problemId)).get()!;
const sessionOf = (db: ReturnType<typeof freshDb>, id: string) => db.select().from(schema.sessions).where(eq(schema.sessions.id, id)).get()!;

describe("recommended dates come from the replay", () => {
  it("finishing after the review days changed stores the date the replay gives", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    logManualAttempt(db, { problemId: 1, date: LAST_SAT, outcome: "independent" }, at(MON, 8));
    updatePlanSettings(db, plan.id, { reviewDays: [], newPerWeekday: [5, 5, 5, 5, 5, 5, 5] });
    const due = stateOf(db, 1).nextDueDate!; // still the old, moved date
    const { session } = startSession(db, { problemId: 1, origin: "dashboard", startedAt: at(due, 10) }, at(due, 10));
    finishSession(db, session.id, { outcome: "independent", hintsUsed: false }, at(due, 10, 20));
    const s = sessionOf(db, session.id);
    expect(s.recommendedReviewDate).toBe(stateOf(db, 1).nextDueDate);
    expect(s.nextReviewDate).toBe(stateOf(db, 1).nextDueDate);
  });

  it("an attempt logged before existing history gets the date its own history gives", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    logManualAttempt(db, { problemId: 1, date: MON, outcome: "easy" }, at(MON, 20));
    const back = addDays(MON, -6); // a Tuesday; + 7 is a Tuesday too
    const s = logManualAttempt(db, { problemId: 1, date: back, outcome: "independent" }, at(MON, 20));
    expect(sessionOf(db, s.id).recommendedReviewDate).toBe(addDays(back, 7));
  });
});

describe("postponements", () => {
  it("a replay keeps when the postponement was set, so a session that ended after it still clears it", () => {
    const db = freshDb();
    const now = Date.now();
    const today = toLocalDate(now, TZ);
    logManualAttempt(db, { problemId: 1, date: addDays(today, -3), outcome: "independent" }, now);
    postponeReview(db, 1, addDays(today, 10), now);
    const setAt = stateOf(db, 1).updatedAt;
    const { session } = startSession(db, { problemId: 1, origin: "dashboard", startedAt: setAt - 60_000 }, setAt - 60_000);
    const until = Date.now() + 5;
    while (Date.now() < until) {
      /* let the clock move past the postponement */
    }
    setMeta(db, "review_rules_version", "1");
    migrateReviewRules(db); // replays every problem (an upgrade) before the session's finish arrives
    expect(stateOf(db, 1).updatedAt).toBe(setAt);
    finishSession(db, session.id, { outcome: "failed", hintsUsed: false }, setAt); // ended right after postponing
    expect(stateOf(db, 1).postponedTo).toBeNull();
  });

  it("a spaced review can only be postponed to a later day, and not while it is in progress", () => {
    const db = freshDb();
    createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    const p = getProblemBySlug(db, "two-sum")!;
    logManualAttempt(db, { problemId: p.id, date: addDays(MON, -7), outcome: "independent" }, at(MON, 7));
    const pick = getTodayView(db, at(MON, 8)).sections.srs.find((i) => i.problem.id === p.id)!;
    expect(() => rescheduleAssignment(db, pick.assignment.id, MON, at(MON, 9))).toThrow(/later day/);
    startSession(db, { problemId: p.id, assignmentId: pick.assignment.id, origin: "dashboard", startedAt: at(MON, 9) }, at(MON, 9));
    expect(() => rescheduleAssignment(db, pick.assignment.id, addDays(MON, 1), at(MON, 9, 5))).toThrow(/in progress/);
  });
});

describe("Start one now", () => {
  it("a question started early and then moved still counts toward the day it was taken from", () => {
    const db = freshDb();
    createPlan(db, { startDate: SAT, timeZone: TZ }, at(SAT, 8));
    const { problemId, chargedTo } = startOneNow(db, at(SAT, 10));
    expect(chargedTo).toBe(NEXT_MON);
    const a = db.select().from(schema.assignments).all().find((x) => x.problemId === problemId)!;
    rescheduleAssignment(db, a.id, SUN, at(SAT, 11));
    expect(db.select().from(schema.assignments).where(eq(schema.assignments.id, a.id)).get()!.note).toBe("Started early");
    // Monday: its 5 = the one started early + 4 new (not 3: it must not count twice).
    const open = getTodayView(db, at(NEXT_MON, 9)).sections.newQuestions.filter((i) => i.assignment.type === "new");
    expect(open).toHaveLength(5);
  });
});

describe("problem stats", () => {
  it("order sessions like the replay: by when they ended", () => {
    const db = freshDb();
    const today = toLocalDate(Date.now(), TZ);
    const { session } = startSession(db, { problemId: 1, origin: "dashboard", startedAt: at(today, 9) }, at(today, 9));
    logManualAttempt(db, { problemId: 1, date: today, outcome: "failed" }); // noon
    finishSession(db, session.id, { outcome: "independent", hintsUsed: false }, Math.min(Date.now(), at(today, 13)));
    const ended = sessionOf(db, session.id).endedAt!;
    const manualEnd = at(today, 12);
    const stats = getProblemStats(db, getAppSettings(db), [1])!.get(1)!;
    expect(stats.lastOutcome).toBe(ended >= manualEnd ? "independent" : "failed");
    expect(stats.lastOutcome).toBe(stateOf(db, 1).lastOutcome);
  });
});

describe("merge import", () => {
  it("survives a question number held by another slug and a second open task, and learns first-Accepted times", () => {
    const src = freshDb();
    createPlan(src, { startDate: MON, timeZone: TZ }, at(MON, 8));
    const first = getTodayView(src, at(MON, 9)).sections.newQuestions[0]!;
    const { session } = startSession(src, { problemId: first.problem.id, assignmentId: first.assignment.id, origin: "dashboard", startedAt: at(MON, 10) }, at(MON, 10));
    finishSession(src, session.id, { outcome: "independent", hintsUsed: false }, at(MON, 10, 30));
    const data = JSON.parse(JSON.stringify(exportAll(src)));
    const two = data.problems.find((p: { slug: string }) => p.slug === "two-sum");
    data.problems.push({ ...two, slug: "two-sum-renamed", platformQuestionId: "9999", title: "Renamed" });

    const target = freshDb();
    target.update(schema.problems).set({ platformQuestionId: "9999" }).where(eq(schema.problems.slug, "two-sum")).run();
    // An open task of the same type for the same problem already here.
    target.insert(schema.assignments).values({ planId: null, problemId: getProblemBySlug(target, first.problem.slug)!.id, type: "new", scheduledDate: addDays(MON, 3), originalDate: addDays(MON, 3), position: 0 }).run();
    importAll(target, data, at(MON, 12));
    expect(getProblemBySlug(target, "two-sum-renamed")!.platformQuestionId).toBeNull();
    expect(sessionOf(target, session.id)).toBeTruthy();

    // Later, the session's Accepted submission arrives from the other machine.
    recordSubmission(src, { problemId: first.problem.id, claimedSessionId: session.id, forceSessionId: session.id, kind: "submit", platformSubmissionId: "555", lang: "python3", code: "x", submittedAt: at(MON, 10, 20), captureSource: "manual", verdict: "Accepted" });
    importAll(target, JSON.parse(JSON.stringify(exportAll(src))), at(MON, 13));
    expect(sessionOf(target, session.id).firstAcceptedAt).toBe(at(MON, 10, 20));
  });
});

describe("fresh install", () => {
  it("the first plan's time zone becomes the app's, but never replaces one already set", () => {
    const db = openDb(":memory:", { skipBackup: true });
    importStudyLists(db, sampleLists());
    createPlan(db, { timeZone: "Asia/Tokyo" });
    expect(getAppSettings(db).timeZone).toBe("Asia/Tokyo");
    createPlan(db, { timeZone: "Europe/Paris" });
    expect(getAppSettings(db).timeZone).toBe("Asia/Tokyo");
  });
});

describe("backups", () => {
  it("go next to the database file that is open, not the default one", () => {
    const prev = process.env.LCC_DATA_DIR;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lcc-own-"));
    process.env.LCC_DATA_DIR = path.join(tmp, "default");
    try {
      const file = path.join(tmp, "other", "x.db");
      const db = openDb(file, { skipBackup: true });
      const backup = backupDatabaseSync(db.$client, "test");
      expect(path.dirname(backup)).toBe(path.join(tmp, "other", "backups"));
      db.$client.close();
    } finally {
      if (prev === undefined) delete process.env.LCC_DATA_DIR;
      else process.env.LCC_DATA_DIR = prev;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
