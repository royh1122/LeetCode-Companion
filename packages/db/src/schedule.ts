import { and, asc, eq, gte, inArray, isNotNull, lt, lte, max, ne, notInArray, sql } from "drizzle-orm";
import {
  awaitingWeekendReview,
  cumulativeNewShare,
  dayNewShare,
  forecast,
  isReviewDay,
  planDay,
  rankDueReviews,
  srsPriority,
  studyWeekNumber,
  weakProblemIds,
  weeklyNewTarget,
  type DayAdjustments,
  type LastWeekCohort,
  type DayBudget,
  type DueReview,
  type Estimate,
  type Estimator,
} from "@lcc/scheduler";
import {
  addDays,
  diffDays,
  startOfWeek,
  toLocalDate,
  mondayIndex,
  weekdayOf,
  type AssignmentType,
  type LocalDate,
} from "@lcc/shared";
import type { Db } from "./client";
import { bumpRevision, getAppSettings } from "./meta";
import { loadEstimator, newBookedOn, openTasksThrough, usedMinutesToday } from "./estimates";
import { dayBudgetMinutes, getActivePlan, getInactiveLightDays, getLightDays, getLightMinutes, getSkipDates, pendingQueue, practicedProblemIds, type ParsedPlan } from "./plans";
import { emptyStats, getProblemStats } from "./problems";
import { assignments, dailySnapshots, devices, planDays, planQueue, planSkips, problems, reviewState, sessions, studyLists, type Assignment, type Problem } from "./schema";
import { DomainError, listOpenSessions } from "./sessions";

export function todayFor(db: Db, now = Date.now()): LocalDate {
  return toLocalDate(now, getAppSettings(db).timeZone);
}

function nextPosition(db: Db, date: LocalDate, type: AssignmentType) {
  return (
    (db
      .select({ m: max(assignments.position) })
      .from(assignments)
      .where(and(eq(assignments.scheduledDate, date), eq(assignments.type, type)))
      .get()?.m ?? -1) + 1
  );
}

function dueReviewsAsOf(db: Db, today: LocalDate): DueReview[] {
  return db
    .select()
    .from(reviewState)
    .where(and(isNotNull(reviewState.nextDueDate), lte(reviewState.nextDueDate, today)))
    .all()
    .map((r) => ({
      problemId: r.problemId,
      nextDueDate: r.nextDueDate!,
      intervalDays: r.intervalDays,
      lapses: r.lapses,
      lastOutcome: r.lastOutcome,
      firstPracticedDate: r.firstPracticedDate,
    }));
}

/**
 * This week's new questions for a plan, counted by the date each was first
 * scheduled (`originalDate`). Skipped/cancelled ones don't count, so skipping a
 * question leaves the week short until you do more.
 */
function weekNewCounts(db: Db, planId: number, today: LocalDate) {
  const weekStart = startOfWeek(today);
  const rows = db
    .select({ d: assignments.originalDate })
    .from(assignments)
    .where(
      and(
        eq(assignments.planId, planId),
        eq(assignments.type, "new"),
        gte(assignments.originalDate, weekStart),
        lte(assignments.originalDate, addDays(weekStart, 6)),
        notInArray(assignments.status, ["skipped", "cancelled"]),
      ),
    )
    .all();
  return {
    before: rows.filter((r) => r.d < today).length,
    ownToday: rows.filter((r) => r.d === today).length,
    throughToday: rows.filter((r) => r.d <= today).length,
    week: rows.length,
  };
}

function dayAdjustments(db: Db, plan: ParsedPlan): DayAdjustments {
  return { startDate: plan.startDate, skipDates: getSkipDates(db, plan.id), lightDays: getLightDays(db, plan.id, plan) };
}

/** Problems that already got a weekend review for the week starting `weekStart` (any status). */
function weekReviewAssignedFor(db: Db, weekStart: LocalDate): Set<number> {
  return new Set(
    db
      .select({ pid: assignments.problemId })
      .from(assignments)
      .where(and(eq(assignments.type, "weekend_review"), eq(assignments.cohortWeek, weekStart)))
      .all()
      .map((r) => r.pid),
  );
}

/** This week's cohort: new questions completed from Monday up to `until` (exclusive unless `inclusive`), in completion order. */
function weekCohort(db: Db, today: LocalDate, opts: { inclusive?: boolean } = {}) {
  return db
    .select({ problemId: assignments.problemId, completedDate: assignments.completedDate })
    .from(assignments)
    .where(
      and(
        eq(assignments.type, "new"),
        eq(assignments.status, "completed"),
        gte(assignments.completedDate, startOfWeek(today)),
        opts.inclusive ? lte(assignments.completedDate, today) : lt(assignments.completedDate, today),
      ),
    )
    .orderBy(asc(assignments.completedAt))
    .all()
    .map((r) => ({ problemId: r.problemId, completedDate: r.completedDate! }));
}

/** Last week's cohort (all new questions completed that week) and its weekend reviews, for catch-up. */
function lastWeekCohort(db: Db, today: LocalDate): LastWeekCohort {
  const weekStart = addDays(startOfWeek(today), -7);
  const cohort = db
    .select({ problemId: assignments.problemId, completedDate: assignments.completedDate })
    .from(assignments)
    .where(
      and(
        eq(assignments.type, "new"),
        eq(assignments.status, "completed"),
        gte(assignments.completedDate, weekStart),
        lt(assignments.completedDate, startOfWeek(today)),
      ),
    )
    .orderBy(asc(assignments.completedAt))
    .all()
    .map((r) => ({ problemId: r.problemId, completedDate: r.completedDate! }));
  return { weekStart, cohort, reviewAssigned: weekReviewAssignedFor(db, weekStart) };
}

/** Today's time-budget inputs for `planDay` (the plan has a time budget). */
function dayBudgetFor(db: Db, plan: ParsedPlan, today: LocalDate, timeZone: string, weekAssigned: number): DayBudget {
  const tb = plan.settings.timeBudget!;
  const est = loadEstimator(db);
  const light = getLightMinutes(db, plan).get(today);
  const base = dayBudgetMinutes(plan, today) ?? 0;
  return {
    // A light day never exceeds the day's own budget (the budget may have been lowered since).
    minutes: light == null ? base : Math.min(light, base),
    light: light != null,
    minNew: tb.minNewPerDay,
    usedMinutes: usedMinutesToday(db, today, timeZone, est).total,
    newBookedToday: newBookedOn(db, plan.id, today),
    weekRemaining: Math.max(0, weeklyNewTarget(plan.settings, today, plan.startDate) - weekAssigned),
    cost: (pid) => est.forProblem(pid).minutes,
  };
}

/**
 * Idempotent daily materialization for the active plan. Safe to call on every
 * page load: allocation for a given day runs once (plan_days), weekend reviews
 * use a cumulative target, and unique indexes back up the no-duplicates rule.
 */
export function ensureSchedule(db: Db, now = Date.now()): { changed: boolean; today: LocalDate } {
  const settings = getAppSettings(db);
  const today = toLocalDate(now, settings.timeZone);
  const plan = getActivePlan(db);
  let changed = false;
  db.transaction((tx) => {
    const open = tx
      .select()
      .from(assignments)
      .where(inArray(assignments.status, ["pending", "in_progress"]))
      .all();
    if (!plan) {
      // Without a plan, still expire stale daily SRS picks.
      for (const a of open) {
        if (a.type === "srs_review" && a.status === "pending" && a.scheduledDate < today) {
          tx.update(assignments).set({ status: "expired", updatedAt: Date.now() }).where(eq(assignments.id, a.id)).run();
          changed = true;
        }
      }
      return;
    }
    const day = tx.select().from(planDays).where(and(eq(planDays.planId, plan.id), eq(planDays.date, today))).get();
    const weekStart = startOfWeek(today);
    const weekReviewAssigned = weekReviewAssignedFor(tx, weekStart);
    const cohort = weekCohort(tx, today);
    const adj = dayAdjustments(tx, plan);
    const counts = weekNewCounts(tx, plan.id, today);
    const result = planDay({
      today,
      plan: { id: plan.id, status: plan.status as "active" | "paused" | "archived", startDate: plan.startDate, settings: plan.settings },
      isSkipped: adj.skipDates!.has(today),
      allocated: { newQuestions: day?.newAllocatedAt != null, srs: day?.srsAllocatedAt != null },
      queue: pendingQueue(tx, plan.id),
      practicedProblemIds: practicedProblemIds(tx),
      openAssignments: open.map((a) => ({ id: a.id, problemId: a.problemId, planId: a.planId, type: a.type, scheduledDate: a.scheduledDate, originalDate: a.originalDate, status: a.status, startedEarly: a.note === STARTED_EARLY })),
      weekReviewAssigned,
      cohort,
      dueReviews: dueReviewsAsOf(tx, today),
      lastWeek: lastWeekCohort(tx, today),
      week: { cumShare: cumulativeNewShare(plan.settings, today, adj), assignedBefore: counts.before, ownToday: counts.ownToday },
      lightNewQuota: adj.lightDays!.get(today) ?? null,
      // Only needed while a part of the day is still to allocate (mandatory reviews pick the same either way).
      budget: plan.settings.timeBudget && !(day?.newAllocatedAt != null && day?.srsAllocatedAt != null) ? dayBudgetFor(tx, plan, today, settings.timeZone, counts.week) : undefined,
    });

    const ts = Date.now();
    for (const id of result.expireSrsIds) {
      tx.update(assignments).set({ status: "expired", note: "Not done that day — still due", updatedAt: ts }).where(eq(assignments.id, id)).run();
    }
    for (const pid of result.skipPracticedQueue) {
      tx.update(planQueue)
        .set({ status: "skipped_practiced", updatedAt: ts })
        .where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, pid)))
        .run();
    }
    const create = (pids: number[], type: AssignmentType, cohortWeek: string | null, note: string | null) => {
      let pos = nextPosition(tx, today, type);
      for (const pid of pids) {
        tx.insert(assignments)
          .values({ planId: plan.id, problemId: pid, type, scheduledDate: today, originalDate: today, cohortWeek, position: pos++, note })
          .run();
      }
    };
    create(result.createCatchUpReview, "weekend_review", addDays(weekStart, -7), "Last week's review");
    create(result.createWeekendReview, "weekend_review", weekStart, null);
    create(result.createNew, "new", weekStart, null);
    create(result.createSrs, "srs_review", null, null);
    for (const pid of result.createNew) {
      tx.update(planQueue)
        .set({ status: "assigned", updatedAt: ts })
        .where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, pid)))
        .run();
    }
    if (result.markAllocated.newQuestions || result.markAllocated.srs) {
      tx.insert(planDays)
        .values({
          planId: plan.id,
          date: today,
          newAllocatedAt: result.markAllocated.newQuestions ? ts : null,
          srsAllocatedAt: result.markAllocated.srs ? ts : null,
        })
        .onConflictDoUpdate({
          target: [planDays.planId, planDays.date],
          set: {
            ...(result.markAllocated.newQuestions ? { newAllocatedAt: ts } : {}),
            ...(result.markAllocated.srs ? { srsAllocatedAt: ts } : {}),
          },
        })
        .run();
    }
    changed =
      result.expireSrsIds.length +
        result.skipPracticedQueue.length +
        result.createNew.length +
        result.createSrs.length +
        result.createWeekendReview.length +
        result.createCatchUpReview.length >
      0;
  });
  writeDailySnapshot(db, today, now);
  if (changed) bumpRevision(db);
  return { changed, today };
}

function writeDailySnapshot(db: Db, today: LocalDate, now: number) {
  const exists = db.select({ d: dailySnapshots.date }).from(dailySnapshots).where(eq(dailySnapshots.date, today)).get();
  if (exists) return;
  const settings = getAppSettings(db);
  const due = db
    .select({ d: reviewState.nextDueDate })
    .from(reviewState)
    .where(and(isNotNull(reviewState.nextDueDate), lte(reviewState.nextDueDate, today)))
    .all();
  const overdue = due.filter((r) => r.d! < today).length;
  const stats = getProblemStats(db, settings, undefined, now);
  const mastery: Record<string, number> = {};
  for (const s of stats.values()) if (s.completedCount > 0) mastery[s.mastery] = (mastery[s.mastery] ?? 0) + 1;
  db.insert(dailySnapshots).values({ date: today, dueCount: due.length, overdueCount: overdue, mastery }).onConflictDoNothing().run();
}

export interface TodayItem {
  assignment: Assignment;
  problem: Problem;
  stats: ReturnType<typeof emptyStats>;
  openSessionId: string | null;
  carriedOver: boolean;
  daysOverdue: number;
  urgency: "mandatory" | "overdue" | "due" | null;
  /** Estimated minutes for open work (time budget on), else null. */
  estimate: Estimate | null;
}

/**
 * Today's time against the budget: planned = estimates of open work, done = finished today,
 * mandatory = estimates of open mandatory reviews (to explain an over-budget day). Null when off.
 */
export function getDayTime(db: Db, plan: ParsedPlan | null, today: LocalDate, timeZone: string, est?: Estimator) {
  if (!plan?.settings.timeBudget) return null;
  const e = est ?? loadEstimator(db);
  const light = getLightMinutes(db, plan).get(today);
  const base = dayBudgetMinutes(plan, today) ?? 0;
  const used = usedMinutesToday(db, today, timeZone, e);
  const mandatory = openTasksThrough(db, today)
    .filter((a) => a.type === "weekend_review")
    .reduce((acc, a) => acc + e.forProblem(a.problemId).minutes, 0);
  return { minutes: light == null ? base : Math.min(light, base), light: light != null, planned: used.planned, done: used.done, mandatory };
}

export function getTodayView(db: Db, now = Date.now()) {
  const { today } = ensureSchedule(db, now);
  const settings = getAppSettings(db);
  const plan = getActivePlan(db);
  const est = plan?.settings.timeBudget ? loadEstimator(db) : null;
  const rows = db
    .select({ a: assignments, p: problems })
    .from(assignments)
    .innerJoin(problems, eq(problems.id, assignments.problemId))
    .where(
      sql`(${assignments.scheduledDate} = ${today}) or (${assignments.scheduledDate} < ${today} and ${assignments.status} in ('pending','in_progress'))`,
    )
    .orderBy(asc(assignments.scheduledDate), asc(assignments.position))
    .all()
    .filter((r) => !(r.a.status === "expired" || r.a.status === "cancelled"));
  const openSessions = listOpenSessions(db);
  const openByProblem = new Map(openSessions.map((s) => [s.problemId, s.id]));
  const stats = getProblemStats(db, settings, rows.map((r) => r.p.id), now);
  const due = new Map(db.select().from(reviewState).all().map((r) => [r.problemId, r]));

  const items: TodayItem[] = rows.map(({ a, p }) => {
    const rs = due.get(p.id);
    const overdueDays = rs?.nextDueDate ? Math.max(0, diffDays(rs.nextDueDate, today)) : 0;
    return {
      assignment: a,
      problem: p,
      stats: stats.get(p.id) ?? emptyStats(),
      openSessionId: openByProblem.get(p.id) ?? null,
      carriedOver: a.scheduledDate < today,
      daysOverdue: a.type === "srs_review" ? overdueDays : a.scheduledDate < today ? diffDays(a.scheduledDate, today) : 0,
      urgency: a.type === "weekend_review" ? "mandatory" : a.type === "srs_review" ? (overdueDays > 0 ? "overdue" : "due") : null,
      estimate: est && (a.status === "pending" || a.status === "in_progress") ? est.forProblem(p.id) : null,
    };
  });
  const sections = {
    newQuestions: items.filter((i) => i.assignment.type === "new" || i.assignment.type === "manual"),
    mandatory: items.filter((i) => i.assignment.type === "weekend_review"),
    srs: items.filter((i) => i.assignment.type === "srs_review"),
  };
  const done = (xs: TodayItem[]) => xs.filter((i) => i.assignment.status === "completed").length;
  const todayItems = items.filter((i) => !["skipped", "postponed"].includes(i.assignment.status));

  // Weekly progress: new questions completed this week vs. weekly quota; reviews done vs. assigned.
  const weekStart = startOfWeek(today);
  const weekEnd = addDays(weekStart, 6);
  const weekAssignments = db
    .select({ type: assignments.type, status: assignments.status })
    .from(assignments)
    .where(and(gte(assignments.scheduledDate, weekStart), lte(assignments.scheduledDate, weekEnd), ne(assignments.status, "expired")))
    .all();
  const weekNewDone = db
    .select({ c: sql<number>`count(*)` })
    .from(assignments)
    .where(and(eq(assignments.type, "new"), eq(assignments.status, "completed"), gte(assignments.completedDate, weekStart), lte(assignments.completedDate, weekEnd)))
    .get()?.c ?? 0;
  const weekNew = plan ? getWeekNewStatus(db, plan, today) : null;
  const weeklyNewQuota = weekNew?.target ?? 0;
  const weekReviews = weekAssignments.filter((a) => a.type === "weekend_review" || a.type === "srs_review");

  const backlog = db
    .select({ c: sql<number>`count(*)` })
    .from(reviewState)
    .where(and(isNotNull(reviewState.nextDueDate), lte(reviewState.nextDueDate, today)))
    .get()?.c ?? 0;
  const overdue = db
    .select({ c: sql<number>`count(*)` })
    .from(reviewState)
    .where(and(isNotNull(reviewState.nextDueDate), lt(reviewState.nextDueDate, today)))
    .get()?.c ?? 0;
  const staleMs = settings.staleSessionHours * 3_600_000;
  const interrupted = openSessions.filter((s) => now - (s.lastActivityAt ?? s.startedAt) > staleMs);
  const isSkipped = plan ? getSkipDates(db, plan.id).has(today) : false;

  return {
    today,
    timeZone: settings.timeZone,
    plan,
    weekNumber: plan ? studyWeekNumber(plan.startDate, today) : null,
    isReviewDay: plan ? isReviewDay(plan.settings, today) : false,
    isSkipped,
    lightDay: plan ? (getLightDays(db, plan.id, plan).get(today) ?? null) : null,
    weekNew,
    notStartedYet: plan ? today < plan.startDate : false,
    sections,
    progress: {
      todayDone: done(todayItems),
      todayTotal: todayItems.length,
      weekNewDone,
      weeklyNewQuota,
      weekReviewsDone: weekReviews.filter((a) => a.status === "completed").length,
      weekReviewsTotal: weekReviews.length,
    },
    backlog: { due: backlog, overdue },
    openSessions,
    interrupted,
    time: getDayTime(db, plan, today, settings.timeZone, est ?? undefined),
    newStatus: plan ? todayNewStatus(db, plan, today, sections.newQuestions.length > 0) : null,
    gettingStarted: {
      hidden: settings.gettingStartedHidden,
      steps: {
        list: !!db.select({ id: studyLists.id }).from(studyLists).limit(1).get(),
        plan: !!plan,
        firstQuestion: !!db.select({ id: sessions.id }).from(sessions).where(eq(sessions.status, "completed")).limit(1).get(),
        extension: !!db.select({ id: devices.id }).from(devices).limit(1).get(),
      },
    },
  };
}

/** Why today has no new questions (null when it has some). */
export type NewDayReason = "not_study_day" | "skipped" | "target_done" | "paused" | "not_started" | "queue_empty" | "nothing_today";

/**
 * Today's new questions in plain terms: why there are none (if so), when the next ones come
 * (from the plan's projection; with the time budget the count is a maximum), and whether
 * "Start one now" can add one.
 */
function todayNewStatus(db: Db, plan: ParsedPlan, today: LocalDate, hasNew: boolean) {
  const active = plan.status === "active";
  const started = today >= plan.startDate;
  const eligible = hasEligibleQueue(db, plan);
  let reason: NewDayReason | null = null;
  if (!hasNew) {
    if (!started) reason = "not_started";
    else if (!active) reason = "paused";
    else if (getSkipDates(db, plan.id).has(today)) reason = "skipped";
    else if (!eligible) reason = "queue_empty";
    else if ((plan.settings.newPerWeekday[weekdayOf(today)] ?? 0) === 0) reason = "not_study_day";
    else if (getWeekNewStatus(db, plan, today).remaining <= 0) reason = "target_done";
    else reason = "nothing_today";
  }
  const nextDay = active && eligible ? projectDays(db, plan, today, 14).find((d) => d.newProblemIds.length > 0) : undefined;
  return {
    reason,
    next: nextDay ? { date: nextDay.date, count: nextDay.newProblemIds.length, upTo: !!plan.settings.timeBudget } : null,
    canStartOne: active && started && eligible && startOneTarget(db, plan, today) != null,
  };
}

/** Move an assignment to another date. New questions keep their queue identity. */
export function rescheduleAssignment(db: Db, id: number, to: LocalDate, now = Date.now()) {
  db.transaction((tx) => {
    const a = tx.select().from(assignments).where(eq(assignments.id, id)).get();
    if (!a) throw new DomainError("not_found", "Assignment not found");
    if (!["pending", "in_progress"].includes(a.status)) throw new DomainError("not_open", "Only open assignments can be rescheduled");
    const today = todayFor(tx, now);
    // A past date would only make the task vanish (a review pick expires, a new question looks carried over).
    if (to < today) throw new DomainError("past_date", "Pick today or a later day.");
    if (a.type === "srs_review") {
      // An SRS pick is just "due"; postponing moves the due date and frees today's slot. It is
      // already due today, so only a later day means anything, and a started one stays put.
      if (to <= today) throw new DomainError("past_date", "Pick a later day to postpone a review.");
      if (a.status === "in_progress") throw new DomainError("in_progress", "This review is in progress: finish or abandon it first.");
      tx.update(reviewState).set({ nextDueDate: to, postponedTo: to, updatedAt: Date.now() }).where(eq(reviewState.problemId, a.problemId)).run();
      tx.update(assignments).set({ status: "postponed", note: `Postponed to ${to}`, updatedAt: Date.now() }).where(eq(assignments.id, id)).run();
    } else {
      // "Started early" marks a question charged to a later study day (see isCarriedIn): keep it.
      const note = a.note === STARTED_EARLY ? STARTED_EARLY : `Rescheduled from ${a.scheduledDate}`;
      tx.update(assignments)
        .set({ scheduledDate: to, note, position: nextPosition(tx, to, a.type), updatedAt: Date.now() })
        .where(eq(assignments.id, id))
        .run();
    }
    bumpRevision(tx);
  });
}

/** Skip one assignment. A skipped new question returns to its place in the queue. */
export function skipAssignment(db: Db, id: number) {
  db.transaction((tx) => {
    const a = tx.select().from(assignments).where(eq(assignments.id, id)).get();
    if (a?.status !== "pending") throw new DomainError("not_open", "Only pending assignments can be skipped");
    tx.update(assignments).set({ status: "skipped", updatedAt: Date.now() }).where(eq(assignments.id, id)).run();
    if (a.type === "new" && a.planId != null) {
      tx.update(planQueue)
        .set({ status: "pending", updatedAt: Date.now() })
        .where(and(eq(planQueue.planId, a.planId), eq(planQueue.problemId, a.problemId)))
        .run();
    }
    bumpRevision(tx);
  });
}

/**
 * Add a problem to a day by hand. `asNew` = practice it as a new question
 * (also used for "restart this problem" — history is never deleted).
 */
export function addAssignment(db: Db, problemId: number, date: LocalDate, opts: { asNew?: boolean; note?: string } = {}) {
  const plan = getActivePlan(db);
  const type: AssignmentType = opts.asNew ? "new" : "manual";
  return db.transaction((tx) => {
    const open = tx
      .select()
      .from(assignments)
      .where(and(eq(assignments.problemId, problemId), inArray(assignments.status, ["pending", "in_progress"])))
      .all();
    const dup = open.find((a) => a.type === type || a.scheduledDate === date);
    if (dup) throw new DomainError("duplicate", `Already scheduled for ${dup.scheduledDate}`);
    const row = tx
      .insert(assignments)
      .values({
        planId: plan?.id ?? null,
        problemId,
        type,
        scheduledDate: date,
        originalDate: date,
        cohortWeek: startOfWeek(date),
        position: nextPosition(tx, date, type),
        note: opts.note ?? (opts.asNew ? "Added as new" : "Added manually"),
      })
      .returning()
      .get();
    if (plan && opts.asNew) {
      tx.update(planQueue)
        .set({ status: "assigned", updatedAt: Date.now() })
        .where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, problemId)))
        .run();
    }
    bumpRevision(tx);
    return row;
  });
}

/** The full due-review backlog, ranked (weakest + most overdue first). */
export function getReviewQueue(db: Db, now = Date.now()) {
  const settings = getAppSettings(db);
  const today = toLocalDate(now, settings.timeZone);
  const all = db.select().from(reviewState).where(isNotNull(reviewState.nextDueDate)).all();
  const due: DueReview[] = all
    .filter((r) => r.nextDueDate! <= addDays(today, 14))
    .map((r) => ({
      problemId: r.problemId,
      nextDueDate: r.nextDueDate!,
      intervalDays: r.intervalDays,
      lapses: r.lapses,
      lastOutcome: r.lastOutcome,
      firstPracticedDate: r.firstPracticedDate,
    }));
  const ids = due.map((d) => d.problemId);
  const probs = new Map(
    db
      .select()
      .from(problems)
      .where(inArray(problems.id, ids.length ? ids : [-1]))
      .all()
      .map((p) => [p.id, p]),
  );
  const stats = getProblemStats(db, settings, ids, now);
  const openAssign = new Map(
    db
      .select()
      .from(assignments)
      .where(and(inArray(assignments.status, ["pending", "in_progress"]), inArray(assignments.problemId, ids.length ? ids : [-1])))
      .all()
      .map((a) => [a.problemId, a]),
  );
  const rank = (xs: DueReview[]) =>
    rankDueReviews(xs, today).map((d) => ({
      due: d,
      priority: srsPriority(d, today),
      daysOverdue: Math.max(0, diffDays(d.nextDueDate, today)),
      problem: probs.get(d.problemId)!,
      stats: stats.get(d.problemId) ?? emptyStats(),
      openAssignment: openAssign.get(d.problemId) ?? null,
    }));
  // Reviews that may be done early: due within EARLY_REVIEW_DAYS, not on a list yet, and not
  // waiting for this week's mandatory review (that review covers them).
  const plan = getActivePlan(db);
  // Same rule as the daily picks (weak results aren't held); questions finished today count too.
  const waits =
    plan && plan.status === "active"
      ? awaitingWeekendReview(plan.settings, today, weekCohort(db, today, { inclusive: true }), weekReviewAssignedFor(db, startOfWeek(today)), weakProblemIds(due))
      : new Set<number>();
  const early = due
    .filter((d) => d.nextDueDate > today && d.nextDueDate <= addDays(today, EARLY_REVIEW_DAYS))
    .filter((d) => !openAssign.has(d.problemId))
    .filter((d) => !waits.has(d.problemId))
    .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate) || srsPriority(b, today) - srsPriority(a, today) || a.problemId - b.problemId);
  const dueNow = rank(due.filter((d) => d.nextDueDate <= today)).map((r) => ({ ...r, waitsForWeekend: waits.has(r.problem.id) }));
  return {
    today,
    earlyAvailable: early.map((d) => d.problemId),
    dueNow,
    /** Due now and not on a list: what the Review queue's "pull more" may add, ranked (you chose to pull them). */
    pullableNow: dueNow.filter((r) => !r.openAssignment).map((r) => r.problem.id),
    /** Same, minus those this week's mandatory review covers: what "I have more time" fills from automatically. */
    autoPullable: dueNow.filter((r) => !r.openAssignment && !r.waitsForWeekend).map((r) => r.problem.id),
    upcoming: due
      .filter((d) => d.nextDueDate > today)
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))
      .map((d) => ({ due: d, problem: probs.get(d.problemId)!, stats: stats.get(d.problemId) ?? emptyStats() })),
  };
}

/** How far ahead a review may be done early. Small, so spacing isn't defeated. */
export const EARLY_REVIEW_DAYS = 2;

/**
 * Pull extra SRS reviews into today beyond the daily cap. `early` pulls reviews
 * due within the next EARLY_REVIEW_DAYS days instead of ones already due; the next
 * interval is then counted from the day you actually do it.
 */
export function pullMoreReviews(db: Db, n: number, now = Date.now(), opts: { early?: boolean } = {}) {
  const q = getReviewQueue(db, now);
  const plan = getActivePlan(db);
  const picks = (opts.early ? q.earlyAvailable : q.pullableNow).slice(0, Math.max(0, n));
  db.transaction((tx) => {
    let pos = nextPosition(tx, q.today, "srs_review");
    for (const pid of picks) {
      tx.insert(assignments)
        .values({ planId: plan?.id ?? null, problemId: pid, type: "srs_review", scheduledDate: q.today, originalDate: q.today, position: pos++, note: opts.early ? "Done early" : "Pulled from backlog" })
        .run();
    }
    bumpRevision(tx);
  });
  return picks.length;
}

/** Projection of the `days` days after today (same rules as the daily allocation). */
function projectDays(db: Db, plan: ParsedPlan, today: LocalDate, days: number) {
  if (plan.status !== "active" || days <= 0) return [];
  const weekStart = startOfWeek(today);
  // This plan's new questions on this week's days (assumed done before the review day). Ones
  // already placed on next week's days belong to next week's cohort.
  const cohortSoFar =
    db
      .select({ c: sql<number>`count(*)` })
      .from(assignments)
      .where(
        and(
          eq(assignments.planId, plan.id),
          eq(assignments.type, "new"),
          gte(assignments.scheduledDate, weekStart),
          lte(assignments.scheduledDate, addDays(weekStart, 6)),
          ne(assignments.status, "skipped"),
          ne(assignments.status, "cancelled"),
        ),
      )
      .get()?.c ?? 0;
  const reviewsAssigned =
    db
      .select({ c: sql<number>`count(*)` })
      .from(assignments)
      .where(and(eq(assignments.type, "weekend_review"), eq(assignments.cohortWeek, weekStart)))
      .get()?.c ?? 0;
  const practiced = practicedProblemIds(db);
  const open = new Set(
    db
      .select({ pid: assignments.problemId })
      .from(assignments)
      .where(inArray(assignments.status, ["pending", "in_progress"]))
      .all()
      .map((r) => r.pid),
  );
  const pending = pendingQueue(db, plan.id);
  // The allocation passes over a problem that already has an open task; so does the projection.
  const effectiveQueue = (plan.settings.overlapPolicy === "skip_practiced" ? pending.filter((q) => q.force || !practiced.has(q.problemId)) : pending)
    .filter((q) => !open.has(q.problemId))
    .map((q) => q.problemId);
  // New questions already placed on future days: added for that day, or moved there from an earlier one.
  const persisted = new Map<LocalDate, { own: number; inbound: number }>();
  for (const a of db
    .select({ s: assignments.scheduledDate, o: assignments.originalDate })
    .from(assignments)
    .where(and(eq(assignments.planId, plan.id), eq(assignments.type, "new"), gte(assignments.scheduledDate, addDays(today, 1)), inArray(assignments.status, ["pending", "in_progress"])))
    .all()) {
    const p = persisted.get(a.s) ?? { own: 0, inbound: 0 };
    if (a.o < a.s) p.inbound++;
    else p.own++;
    persisted.set(a.s, p);
  }
  // Every new question by the day it was first scheduled for, if that is still ahead, wherever it
  // sits now and done or not (the week target and the day's own count go by it, as in allocation):
  // added for a later day, moved, or started early ("Start one now").
  const originals = new Map<LocalDate, number>();
  for (const a of db
    .select({ o: assignments.originalDate })
    .from(assignments)
    .where(and(eq(assignments.planId, plan.id), eq(assignments.type, "new"), sql`${assignments.originalDate} > ${today}`, notInArray(assignments.status, ["skipped", "cancelled"])))
    .all()) {
    originals.set(a.o, (originals.get(a.o) ?? 0) + 1);
  }
  const startFrom = addDays(today, 1);
  const newWeek = weekdayOf(startFrom) === 1;
  const adj = dayAdjustments(db, plan);
  return forecast({
    from: startFrom,
    days,
    settings: plan.settings,
    queue: effectiveQueue,
    skipDates: adj.skipDates!,
    lightDays: adj.lightDays,
    startDate: plan.startDate,
    cohortSoFar: newWeek ? 0 : cohortSoFar,
    reviewsAssignedThisWeek: newWeek ? 0 : reviewsAssigned,
    weekAssignedBefore: newWeek ? 0 : weekNewCounts(db, plan.id, today).throughToday,
    persisted,
    originals,
  });
}

/**
 * This week's new-question target and how much of it is used.
 * - `behind`: shares of earlier days (and today) never assigned, e.g. a missed day.
 *   "Do more today" makes these up first, so it doesn't lighten any later day.
 * - `lightens`: the upcoming day "Do more today" takes from once nothing is behind
 *   (null = no later day this week has questions left).
 */
export function getWeekNewStatus(db: Db, plan: ParsedPlan, today: LocalDate) {
  const target = weeklyNewTarget(plan.settings, today, plan.startDate);
  const counts = weekNewCounts(db, plan.id, today);
  const behind = Math.max(0, cumulativeNewShare(plan.settings, today, dayAdjustments(db, plan)) - counts.throughToday);
  const daysLeft = 6 - mondayIndex(today);
  const lightens = projectDays(db, plan, today, daysLeft).find((d) => d.newProblemIds.length > 0)?.date ?? null;
  return { target, assigned: counts.week, remaining: Math.max(0, target - counts.week), behind, lightens };
}

/**
 * "Do more today": take the next `n` questions from the queue into today. They
 * count toward this week's target, so the nearest upcoming study days get lighter
 * (never past Sunday). Refused once the week's target is reached.
 */
export function doMoreToday(db: Db, n: number, now = Date.now()) {
  const plan = getActivePlan(db);
  if (plan?.status !== "active") throw new DomainError("no_plan", "No active plan");
  const today = todayFor(db, now);
  if (today < plan.startDate) throw new DomainError("not_started", "Your plan hasn't started yet");
  // A dashboard left open from before the time budget was turned on must not add by count.
  if (plan.settings.timeBudget) throw new DomainError("budget_on", "The daily time budget is on: reload and use “I have more time”.");
  ensureSchedule(db, now);
  return db.transaction((tx) => {
    // Re-read inside the transaction: the budget may have been turned on since the check above.
    const current = getActivePlan(tx);
    if (current?.id !== plan.id || current.status !== "active") throw new DomainError("plan_changed", "The plan changed: reload and try again.");
    if (current.settings.timeBudget) throw new DomainError("budget_on", "The daily time budget is on: reload and use “I have more time”.");
    const { remaining } = getWeekNewStatus(tx, current, today);
    if (remaining <= 0) throw new DomainError("target_reached", "This week's target is reached");
    const want = Math.min(Math.max(0, Math.floor(n)), remaining);
    const picks = takeFromQueue(tx, current, want);
    if (want > 0 && !picks.length) throw new DomainError("queue_empty", QUEUE_EMPTY_MESSAGE);
    assignNew(tx, current, today, picks, today, "Worked ahead");
    bumpRevision(tx);
    return picks.length;
  });
}

/**
 * The next `want` eligible questions from the plan queue, in order: no problem with an open task,
 * and (under the overlap policy) already-practiced ones are marked skipped on the way.
 */
function takeFromQueue(tx: Db, plan: ParsedPlan, want: number): number[] {
  const open = new Set(
    tx
      .select({ pid: assignments.problemId })
      .from(assignments)
      .where(inArray(assignments.status, ["pending", "in_progress"]))
      .all()
      .map((r) => r.pid),
  );
  const practiced = practicedProblemIds(tx);
  const picks: number[] = [];
  const ts = Date.now();
  for (const q of pendingQueue(tx, plan.id)) {
    if (picks.length >= want) break;
    if (open.has(q.problemId)) continue;
    if (!q.force && plan.settings.overlapPolicy === "skip_practiced" && practiced.has(q.problemId)) {
      tx.update(planQueue).set({ status: "skipped_practiced", updatedAt: ts }).where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, q.problemId))).run();
      continue;
    }
    picks.push(q.problemId);
  }
  return picks;
}

/** New-question tasks on `today`, counted toward the day `chargedTo` (today, or a study day ahead). */
function assignNew(tx: Db, plan: ParsedPlan, today: LocalDate, pids: number[], chargedTo: LocalDate, note: string) {
  const ts = Date.now();
  let pos = nextPosition(tx, today, "new");
  for (const pid of pids) {
    tx.insert(assignments)
      .values({ planId: plan.id, problemId: pid, type: "new", scheduledDate: today, originalDate: chargedTo, cohortWeek: startOfWeek(today), position: pos++, note })
      .run();
    tx.update(planQueue).set({ status: "assigned", updatedAt: ts }).where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, pid))).run();
  }
}

/** Whether any question in the plan queue could still be started (not already open, not skipped as practiced). */
export function hasEligibleQueue(db: Db, plan: ParsedPlan): boolean {
  const open = new Set(db.select({ pid: assignments.problemId }).from(assignments).where(inArray(assignments.status, ["pending", "in_progress"])).all().map((r) => r.pid));
  const practiced = plan.settings.overlapPolicy === "skip_practiced" ? practicedProblemIds(db) : new Set<number>();
  return pendingQueue(db, plan.id).some((q) => !open.has(q.problemId) && (q.force || !practiced.has(q.problemId)));
}

/**
 * Which day a question started now would count toward (docs/SCHEDULING.md, "Start one now"):
 * this week while its target has room (making up missed days first, as Do more does), otherwise
 * the first study day after this week, until that day's share is used up (counting questions
 * already moved onto it from earlier days, which take its slots too). null = nothing to start.
 */
export const STARTED_EARLY = "Started early";
const QUEUE_EMPTY_MESSAGE = "You've been through all the questions in your lists. Import another list, then add it to your plan under Study plan → List order.";

export function startOneTarget(db: Db, plan: ParsedPlan, today: LocalDate): LocalDate | null {
  if (getWeekNewStatus(db, plan, today).remaining > 0) return today;
  const adj = dayAdjustments(db, plan);
  const nextMonday = addDays(startOfWeek(today), 7);
  for (let i = 0; i < 14; i++) {
    const d = addDays(nextMonday, i);
    const share = dayNewShare(plan.settings, d, adj);
    if (share <= 0) continue;
    const charged = db
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.planId, plan.id), eq(assignments.type, "new"), eq(assignments.originalDate, d), notInArray(assignments.status, ["skipped", "cancelled"])))
      .all().length;
    // Open questions moved onto that day from an earlier one take its slots (carry-over policy).
    const inbound = plan.settings.carryOverReducesNew
      ? db
          .select({ id: assignments.id })
          .from(assignments)
          .where(and(eq(assignments.planId, plan.id), eq(assignments.type, "new"), eq(assignments.scheduledDate, d), lt(assignments.originalDate, d), inArray(assignments.status, ["pending", "in_progress"])))
          .all().length
      : 0;
    return charged + inbound < share ? d : null;
  }
  return null;
}

/**
 * "Start one now": one new question into today, wherever the day stands (a day off, a finished
 * day, with or without the time budget). It counts toward this week while the week has room,
 * otherwise toward the next study day, which then takes one fewer. Never adds reviews.
 */
export function startOneNow(db: Db, now = Date.now()): { problemId: number; chargedTo: LocalDate } {
  const plan = getActivePlan(db);
  if (plan?.status !== "active") throw new DomainError("no_plan", "No active plan");
  const today = todayFor(db, now);
  if (today < plan.startDate) throw new DomainError("not_started", "Your plan hasn't started yet");
  ensureSchedule(db, now);
  return db.transaction((tx) => {
    const current = getActivePlan(tx);
    if (current?.id !== plan.id || current.status !== "active") throw new DomainError("plan_changed", "The plan changed: reload and try again.");
    const chargedTo = startOneTarget(tx, current, today);
    if (!chargedTo) throw new DomainError("nothing_to_start", "There's nothing more to start early: your next study day's questions are already started.");
    const [pid] = takeFromQueue(tx, current, 1);
    if (pid == null) throw new DomainError("queue_empty", QUEUE_EMPTY_MESSAGE);
    assignNew(tx, current, today, [pid], chargedTo, chargedTo === today ? "Worked ahead" : STARTED_EARLY);
    bumpRevision(tx);
    return { problemId: pid, chargedTo };
  });
}

/**
 * "Do more today" under the time budget: "I have N more minutes". Adds what fits, in the same
 * order as the day: due reviews not on a list (ranked, not covered by this week's review day),
 * then new questions from the queue (within the week's target, queue order). Fit-only: nothing
 * is added past the minutes given.
 */
export function doMoreMinutes(db: Db, minutes: number, now = Date.now()) {
  const plan = getActivePlan(db);
  if (plan?.status !== "active") throw new DomainError("no_plan", "No active plan");
  if (!plan.settings.timeBudget) throw new DomainError("no_budget", "The daily time budget is off.");
  const today = todayFor(db, now);
  if (today < plan.startDate) throw new DomainError("not_started", "Your plan hasn't started yet");
  ensureSchedule(db, now);
  return db.transaction((tx) => {
    // Re-read inside the transaction: the plan must be the one the picks are checked against.
    const current = getActivePlan(tx);
    if (current?.id !== plan.id || current.status !== "active" || !current.settings.timeBudget) throw new DomainError("plan_changed", "The plan changed: reload and try again.");
    const est = loadEstimator(tx);
    let left = Math.max(0, Math.floor(minutes));
    const reviews: number[] = [];
    for (const pid of getReviewQueue(tx, now).autoPullable) {
      const c = est.forProblem(pid).minutes;
      if (c > left) continue;
      reviews.push(pid);
      left -= c;
    }
    const open = new Set(
      tx
        .select({ pid: assignments.problemId })
        .from(assignments)
        .where(inArray(assignments.status, ["pending", "in_progress"]))
        .all()
        .map((r) => r.pid),
    );
    for (const pid of reviews) open.add(pid);
    const practiced = practicedProblemIds(tx);
    const remaining = getWeekNewStatus(tx, current, today).remaining;
    const picks: number[] = [];
    let queueChanged = false;
    const ts = Date.now();
    for (const q of pendingQueue(tx, plan.id)) {
      if (picks.length >= remaining) break;
      if (open.has(q.problemId)) continue;
      if (!q.force && current.settings.overlapPolicy === "skip_practiced" && practiced.has(q.problemId)) {
        tx.update(planQueue).set({ status: "skipped_practiced", updatedAt: ts }).where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, q.problemId))).run();
        queueChanged = true;
        continue;
      }
      const c = est.forProblem(q.problemId).minutes;
      if (c > left) break; // keep queue order
      picks.push(q.problemId);
      left -= c;
    }
    let rpos = nextPosition(tx, today, "srs_review");
    for (const pid of reviews) {
      tx.insert(assignments)
        .values({ planId: plan.id, problemId: pid, type: "srs_review", scheduledDate: today, originalDate: today, position: rpos++, note: "Added with Do more" })
        .run();
    }
    let pos = nextPosition(tx, today, "new");
    for (const pid of picks) {
      tx.insert(assignments)
        .values({ planId: plan.id, problemId: pid, type: "new", scheduledDate: today, originalDate: today, cohortWeek: startOfWeek(today), position: pos++, note: "Worked ahead" })
        .run();
      tx.update(planQueue).set({ status: "assigned", updatedAt: ts }).where(and(eq(planQueue.planId, plan.id), eq(planQueue.problemId, pid))).run();
    }
    if (reviews.length || picks.length || queueChanged) bumpRevision(tx);
    return { reviews: reviews.length, newQuestions: picks.length, minutes: Math.max(0, Math.floor(minutes)) - left };
  });
}

/** Upcoming days: persisted future assignments + a projection from the queue. */
export function getUpcoming(db: Db, days = 14, now = Date.now()) {
  const settings = getAppSettings(db);
  const today = toLocalDate(now, settings.timeZone);
  const plan = getActivePlan(db);
  const future = db
    .select({ a: assignments, p: problems })
    .from(assignments)
    .innerJoin(problems, eq(problems.id, assignments.problemId))
    .where(and(gte(assignments.scheduledDate, addDays(today, 1)), inArray(assignments.status, ["pending"])))
    .orderBy(asc(assignments.scheduledDate))
    .all();
  if (!plan) return { today, days: [], future };
  const fc = projectDays(db, plan, today, days);
  const ids = [...new Set(fc.flatMap((d) => d.newProblemIds))];
  const probs = new Map(
    db
      .select()
      .from(problems)
      .where(inArray(problems.id, ids.length ? ids : [-1]))
      .all()
      .map((p) => [p.id, p]),
  );
  const dueByDate = new Map<string, number>();
  for (const r of db.select({ d: reviewState.nextDueDate }).from(reviewState).where(isNotNull(reviewState.nextDueDate)).all()) {
    if (r.d! > today) dueByDate.set(r.d!, (dueByDate.get(r.d!) ?? 0) + 1);
  }
  // Time budget: the real number of new questions depends on the reviews due that day, so the
  // calendar shows each day's ceiling instead of projected titles (no queue consumed across days).
  const lightMinutes = getLightMinutes(db, plan);
  const inactiveLight = getInactiveLightDays(db, plan);
  const budgetOn = !!plan.settings.timeBudget;
  return {
    today,
    future,
    budgetOn,
    days: fc.map((d) => {
      const quota = plan.settings.newPerWeekday[weekdayOf(d.date)] ?? 0;
      const minutes = dayBudgetMinutes(plan, d.date);
      const light = lightMinutes.get(d.date) ?? null;
      const dayMinutes = minutes == null ? null : light == null ? minutes : Math.min(light, minutes);
      return {
        ...d,
        newProblems: budgetOn ? [] : d.newProblemIds.map((id) => probs.get(id)!).filter(Boolean),
        // Mandatory counts come from projected new picks, which budget mode doesn't project.
        mandatoryReviews: budgetOn ? 0 : d.mandatoryReviews,
        srsDue: dueByDate.get(d.date) ?? 0,
        reviewDay: isReviewDay(plan.settings, d.date),
        /** The day's normal new-question quota (light/skip only make sense when it's above 0). */
        quota,
        /** Time budget on: the day's minutes (light minutes if set) and the most new questions it can get. */
        budget: dayMinutes == null ? null : { minutes: dayMinutes, base: minutes!, lightMinutes: light, ceiling: d.skipped || d.date < plan.startDate || dayMinutes <= 0 ? 0 : quota },
        /** A light day of the other mode (count vs minutes) is kept but does nothing now. */
        inactiveLight: inactiveLight.has(d.date),
      };
    }),
  };
}

export function listSkipDates(db: Db, plan: ParsedPlan) {
  return db.select().from(planSkips).where(eq(planSkips.planId, plan.id)).orderBy(asc(planSkips.date)).all();
}
