import { describe, expect, it } from "vitest";
import type { Difficulty } from "@lcc/shared";
import { DEFAULT_NEW_MINUTES, DEFAULT_REVIEW_MINUTES, buildEstimator, median, type EstimateSession } from "../src";

let seq = 0;
const s = (problemId: number, type: EstimateSession["type"], outcome: EstimateSession["outcome"], minutes: number | null, endedAt = ++seq): EstimateSession => ({
  id: `s${String(endedAt).padStart(4, "0")}`,
  problemId,
  type,
  outcome,
  minutes,
  endedAt,
});
const diff = (entries: [number, Difficulty][]) => new Map(entries);

describe("median", () => {
  it("odd, even, empty", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("buildEstimator", () => {
  it("falls back to defaults with no history", () => {
    const e = buildEstimator([], diff([[1, "Hard"]]));
    expect(e.newQuestion(1).minutes).toBe(DEFAULT_NEW_MINUTES.Hard);
    expect(e.newQuestion(99).minutes).toBe(DEFAULT_NEW_MINUTES.Unknown); // unknown problem → Unknown difficulty
    expect(e.review(1).minutes).toBe(DEFAULT_REVIEW_MINUTES.none);
    expect(e.forProblem(1).minutes).toBe(DEFAULT_NEW_MINUTES.Hard); // never practised → new pricing
  });

  it("uses the per-difficulty median with enough samples, else the overall median", () => {
    const sessions = [1, 2, 3, 4, 5].map((p, i) => s(p, "first_attempt", "independent", 10 + i)); // 10..14, all Medium
    sessions.push(s(6, "first_attempt", "hints", 40)); // one Easy
    const d = diff([[1, "Medium"], [2, "Medium"], [3, "Medium"], [4, "Medium"], [5, "Medium"], [6, "Easy"], [7, "Easy"], [8, "Medium"]]);
    const e = buildEstimator(sessions, d);
    expect(e.newQuestion(8)).toEqual({ minutes: 12, reason: "Your median first attempt on Medium problems" });
    // Easy has 1 sample → overall median of 6 samples (10,11,12,13,14,40) = 12.5 → 13
    expect(e.newQuestion(7)).toEqual({ minutes: 13, reason: "Your median first attempt" });
  });

  it("prices reviews by the problem's last outcome group", () => {
    const xs: EstimateSession[] = [];
    // Five problems solved well, then reviewed in 4 min; five solved with hints, reviewed in 20 min.
    for (let p = 1; p <= 5; p++) xs.push(s(p, "first_attempt", "independent", 10), s(p, "weekend_review", "easy", 4));
    for (let p = 6; p <= 10; p++) xs.push(s(p, "first_attempt", "hints", 30), s(p, "srs_review", "independent", 20));
    xs.push(s(11, "first_attempt", "struggled", 25));
    const e = buildEstimator(xs, new Map());
    expect(e.review(11).minutes).toBe(20); // last outcome struggled → weak group
    expect(e.review(1).minutes).toBe(4); // last outcome easy → good group
    expect(e.forProblem(11).reason).toMatch(/after a struggle/);
  });

  it("keeps untimed sessions in the chronology but not as samples", () => {
    const xs: EstimateSession[] = [];
    for (let p = 1; p <= 5; p++) xs.push(s(p, "first_attempt", "hints", null), s(p, "weekend_review", "independent", 18));
    const e = buildEstimator(xs, new Map());
    // The untimed first attempts set the "previous outcome" (weak) for the timed reviews.
    expect(e.review(100, "hints").minutes).toBe(18);
    expect(e.newQuestion(100).minutes).toBe(DEFAULT_NEW_MINUTES.Unknown); // no timed first attempts
  });

  it("orders by end time, then id, regardless of input order", () => {
    const a = s(1, "first_attempt", "hints", 30, 100);
    const b = s(1, "free_practice", "easy", 5, 200);
    const e1 = buildEstimator([b, a], new Map());
    const e2 = buildEstimator([a, b], new Map());
    expect(e1.forProblem(1)).toEqual(e2.forProblem(1));
    expect(e1.forProblem(1).minutes).toBe(DEFAULT_REVIEW_MINUTES.good); // last outcome easy
  });

  it("prices an untimed session from the history before it, not after", () => {
    const untimed = s(1, "first_attempt", "independent", null); // Unknown difficulty, no history yet
    const later = [2, 3, 4, 5, 6].map((p) => s(p, "first_attempt", "independent", 60));
    const e = buildEstimator([untimed, ...later], new Map());
    expect(e.forSession(untimed.id).minutes).toBe(DEFAULT_NEW_MINUTES.Unknown); // not the later median of 60
    expect(e.newQuestion(99).minutes).toBe(60);
  });

  it("keeps measured minutes exact, including 0", () => {
    const zero = s(1, "first_attempt", "independent", 0);
    const short = s(2, "first_attempt", "independent", 1.5);
    const e = buildEstimator([zero, short], new Map());
    expect(e.forSession(zero.id).minutes).toBe(0);
    expect(e.forSession(short.id).minutes).toBe(1.5);
  });

  it("clamps estimates and prices completed sessions", () => {
    const xs = [1, 2, 3, 4, 5].map((p) => s(p, "first_attempt", "failed", 200));
    const timed = s(6, "first_attempt", "independent", 7);
    const untimedReview = s(6, "srs_review", "independent", null);
    const e = buildEstimator([...xs, timed, untimedReview], new Map());
    expect(e.newQuestion(9).minutes).toBe(90); // median 200 clamped
    expect(e.forSession(timed.id)).toEqual({ minutes: 7, reason: "Time recorded" });
    // Untimed: priced from the history before it (problem 6 had an independent solve → good group default).
    expect(e.forSession(untimedReview.id).minutes).toBe(DEFAULT_REVIEW_MINUTES.good);
    expect(e.forSession("missing").minutes).toBe(DEFAULT_REVIEW_MINUTES.none);
  });
});
