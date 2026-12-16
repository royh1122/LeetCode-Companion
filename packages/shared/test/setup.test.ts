import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN_SETTINGS, describeSetup, firstStudyDate, planSettingsFromSetup, planSettingsSchema, type SetupChoice } from "../src";

const WEEKDAYS = [1, 2, 3, 4, 5];
const ALL = [0, 1, 2, 3, 4, 5, 6];
const base: SetupChoice = { pace: { kind: "steady" }, studyDays: WEEKDAYS, weeklyReview: true, mixedTopics: false, listSlugs: ["a"] };
const SAT = "2026-11-28";
const MON = "2026-11-30";

describe("planSettingsFromSetup", () => {
  it("presets set new questions on study days only", () => {
    expect(planSettingsFromSetup({ ...base, pace: { kind: "light" } }).newPerWeekday).toEqual([0, 2, 2, 2, 2, 2, 0]);
    expect(planSettingsFromSetup(base).newPerWeekday).toEqual([0, 3, 3, 3, 3, 3, 0]);
    expect(planSettingsFromSetup({ ...base, pace: { kind: "intense" }, studyDays: ALL }).newPerWeekday).toEqual([5, 5, 5, 5, 5, 5, 5]);
    expect(planSettingsFromSetup(base).timeBudget).toBeNull();
  });

  it("by minutes turns the time budget on for every day, with up to 5 new on study days", () => {
    const s = planSettingsFromSetup({ ...base, pace: { kind: "minutes", minutes: 75 } });
    expect(s.newPerWeekday).toEqual([0, 5, 5, 5, 5, 5, 0]);
    expect(s.timeBudget).toEqual({ minutesPerWeekday: [75, 75, 75, 75, 75, 75, 75], minNewPerDay: 1 });
  });

  it("weekly reviews go on the weekend days you don't study", () => {
    expect(planSettingsFromSetup(base).reviewDays).toEqual([{ weekday: 6, quota: 12 }, { weekday: 0, quota: null }]);
    expect(planSettingsFromSetup({ ...base, studyDays: [0, 1, 2, 3, 4, 5] }).reviewDays).toEqual([{ weekday: 6, quota: null }]);
    expect(planSettingsFromSetup({ ...base, studyDays: [1, 2, 3, 4, 5, 6] }).reviewDays).toEqual([{ weekday: 0, quota: null }]);
    expect(planSettingsFromSetup({ ...base, studyDays: ALL }).reviewDays).toEqual([{ weekday: 0, quota: null }]);
  });

  it("no weekly review means no review days", () => {
    expect(planSettingsFromSetup({ ...base, weeklyReview: false }).reviewDays).toEqual([]);
    expect(planSettingsFromSetup({ ...base, weeklyReview: false, studyDays: ALL }).reviewDays).toEqual([]);
  });

  it("mixed topics spreads every list; otherwise original order", () => {
    expect(planSettingsFromSetup({ ...base, mixedTopics: true, listSlugs: ["a", "b"] }).listOrder).toEqual({ a: "spread", b: "spread" });
    expect(planSettingsFromSetup(base).listOrder).toEqual({});
    expect(planSettingsFromSetup({ ...base, listSlugs: ["b", "a"] }).listSlugs).toEqual(["b", "a"]);
  });

  it("produces valid plan settings", () => {
    for (const pace of [{ kind: "light" }, { kind: "minutes", minutes: 60 }] as const) {
      expect(() => planSettingsSchema.parse({ ...DEFAULT_PLAN_SETTINGS, ...planSettingsFromSetup({ ...base, pace }) })).not.toThrow();
    }
  });

  it("refuses no study days and out-of-range minutes", () => {
    expect(() => planSettingsFromSetup({ ...base, studyDays: [] })).toThrow();
    expect(() => planSettingsFromSetup({ ...base, pace: { kind: "minutes", minutes: 5 } })).toThrow();
    expect(() => planSettingsFromSetup({ ...base, pace: { kind: "minutes", minutes: 601 } })).toThrow();
  });
});

describe("firstStudyDate / describeSetup", () => {
  it("finds the first study day from today", () => {
    expect(firstStudyDate(WEEKDAYS, SAT)).toBe(MON);
    expect(firstStudyDate(WEEKDAYS, MON)).toBe(MON);
    expect(firstStudyDate(ALL, SAT)).toBe(SAT);
  });

  it("says what the choices add up to, in plain words", () => {
    expect(describeSetup(base, MON)).toBe("You'll get 3 new questions Mon–Fri and review them together at the weekend. Your first questions arrive today.");
    expect(describeSetup(base, SAT)).toBe("You'll get 3 new questions Mon–Fri and review them together at the weekend. Your first questions arrive Monday.");
    expect(describeSetup({ ...base, studyDays: ALL, weeklyReview: false }, SAT)).toBe(
      "You'll get 3 new questions every day; each comes back for review when it's due. Your first questions arrive today.",
    );
    expect(describeSetup({ ...base, pace: { kind: "minutes", minutes: 60 }, studyDays: [1, 3, 5] }, MON)).toBe(
      "Each day is filled up to about 60 minutes of work, with new questions on Mon, Wed and Fri, and you review the week's questions together at the weekend. Your first questions arrive today.",
    );
  });
});
