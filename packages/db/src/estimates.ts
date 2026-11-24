import { and, eq, inArray, lte, notInArray, or } from "drizzle-orm";
import { buildEstimator, type Estimator } from "@lcc/scheduler";
import { effectiveDuration, toLocalDate, type LocalDate } from "@lcc/shared";
import type { Db } from "./client";
import { assignments, problems, sessions } from "./schema";

/**
 * Time estimates and today's used minutes for the daily time budget
 * (docs/SCHEDULING.md, "Daily time budget").
 */

/** Estimator over every completed session. Only manual or extension-measured times are samples. */
export function loadEstimator(db: Db): Estimator {
  const rows = db
    .select({
      id: sessions.id,
      problemId: sessions.problemId,
      type: sessions.type,
      outcome: sessions.outcome,
      startedAt: sessions.startedAt,
      endedAt: sessions.endedAt,
      activeMs: sessions.activeMs,
      durationOverrideMs: sessions.durationOverrideMs,
      pausedMs: sessions.pausedMs,
      pausedAt: sessions.pausedAt,
      status: sessions.status,
    })
    .from(sessions)
    .where(eq(sessions.status, "completed"))
    .all();
  const difficulty = new Map(db.select({ id: problems.id, d: problems.difficulty }).from(problems).all().map((p) => [p.id, p.d]));
  return buildEstimator(
    rows.map((s) => {
      const d = effectiveDuration(s, s.endedAt ?? s.startedAt);
      return {
        id: s.id,
        problemId: s.problemId,
        type: s.type,
        outcome: s.outcome,
        minutes: d.source === "wall_clock" ? null : d.ms / 60_000,
        endedAt: s.endedAt ?? s.startedAt,
      };
    }),
    difficulty,
  );
}

/** Open tasks on or before `today` that the day counts (stale spaced-repetition picks excluded). */
export function openTasksThrough(db: Db, today: LocalDate) {
  return db
    .select({ id: assignments.id, problemId: assignments.problemId, type: assignments.type, status: assignments.status, scheduledDate: assignments.scheduledDate })
    .from(assignments)
    .where(and(inArray(assignments.status, ["pending", "in_progress"]), lte(assignments.scheduledDate, today)))
    .all()
    .filter((a) => !(a.type === "srs_review" && a.status === "pending" && a.scheduledDate < today));
}

/** Completed sessions whose day (stored end date, else the local date they ended) is `today`. */
export function sessionsDoneOn(db: Db, today: LocalDate, timeZone: string) {
  return db
    .select({ id: sessions.id, problemId: sessions.problemId, endedDate: sessions.endedDate, endedAt: sessions.endedAt, startedAt: sessions.startedAt })
    .from(sessions)
    .where(eq(sessions.status, "completed"))
    .all()
    .filter((s) => (s.endedDate ?? toLocalDate(s.endedAt ?? s.startedAt, timeZone)) === today);
}

/**
 * Minutes already taken today: one estimate per problem with open work (the largest, if a problem
 * has several open tasks: one session covers them all), plus finished sessions that ended today.
 */
export function usedMinutesToday(db: Db, today: LocalDate, timeZone: string, est: Estimator) {
  const perProblem = new Map<number, number>();
  for (const a of openTasksThrough(db, today)) perProblem.set(a.problemId, Math.max(perProblem.get(a.problemId) ?? 0, est.forProblem(a.problemId).minutes));
  const planned = [...perProblem.values()].reduce((a, b) => a + b, 0);
  // Measured minutes are summed unrounded (two 90-second sessions are 3 minutes). The fit check
  // uses the exact total; `done` is rounded for display only.
  const doneExact = sessionsDoneOn(db, today, timeZone).reduce((a, s) => a + est.forSession(s.id).minutes, 0);
  return { planned, done: Math.round(doneExact), total: planned + doneExact };
}

/** This plan's new questions scheduled for, or first scheduled for, `today` (not skipped/cancelled). */
export function newBookedOn(db: Db, planId: number, today: LocalDate) {
  return db
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.planId, planId),
        eq(assignments.type, "new"),
        or(eq(assignments.scheduledDate, today), eq(assignments.originalDate, today)),
        notInArray(assignments.status, ["skipped", "cancelled"]),
      ),
    )
    .all().length;
}
