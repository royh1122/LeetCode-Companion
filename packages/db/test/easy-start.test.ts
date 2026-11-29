import { describe, expect, it, vi } from "vitest";
import { addDays, planSettingsFromSetup, type Outcome } from "@lcc/shared";
import { createPlan, finishSession, getAppSettings, getTodayView, normalizeSettings, schema, setMeta, startSession, updateAppSettings } from "../src";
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
      const did = doDay(db, date, (pid, type) => (type === "new" && weak++ === 0 ? "hints" : "independent"));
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
