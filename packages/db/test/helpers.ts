import { localDateBounds, type LocalDate, type Outcome } from "@lcc/shared";
import { finishSession, importStudyLists, openDb, sampleLists, startSession, updateAppSettings, type RootDb } from "../src";

export const TZ = "America/Toronto";

export function freshDb(opts: { seed?: boolean } = {}): RootDb {
  const db = openDb(":memory:", { skipBackup: true });
  updateAppSettings(db, { timeZone: TZ });
  if (opts.seed !== false) importStudyLists(db, sampleLists());
  return db;
}

/** Epoch ms for a local wall-clock time in TZ. */
export function at(date: LocalDate, hour = 9, minute = 0): number {
  return localDateBounds(date, TZ).start + hour * 3_600_000 + minute * 60_000;
}

/** Solve each item in order on `date` from 10:00: 5-minute sessions, 6 minutes apart. */
export function solveAll(db: ReturnType<typeof freshDb>, items: { assignment: { id: number }; problem: { id: number } }[], date: string, outcome: Outcome = "independent") {
  let minute = 0;
  for (const it of items) {
    const { session } = startSession(db, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: at(date, 10, minute) }, at(date, 10, minute));
    finishSession(db, session.id, { outcome, hintsUsed: false }, at(date, 10, minute + 5));
    minute += 6;
  }
}
