import {
  addDays,
  diffDays,
  mondayIndex,
  startOfWeek,
  weekdayOf,
  type AssignmentStatus,
  type AssignmentType,
  type LocalDate,
  type Outcome,
  type PlanSettings,
} from "@lcc/shared";

/**
 * Daily allocation — the heart of the study plan. Pure and idempotent given its
 * inputs; the database layer applies the result in one transaction.
 * The policy is documented in docs/SCHEDULING.md.
 */

export interface OpenAssignment {
  id: number;
  problemId: number;
  /** The plan it belongs to (null = added without a plan). Omitted = treated as the current plan's. */
  planId?: number | null;
  type: AssignmentType;
  scheduledDate: LocalDate;
  /** First date it was scheduled for. Defaults to `scheduledDate`. */
  originalDate?: LocalDate;
  /** Taken early for `originalDate` by "Start one now" (sits on an earlier day). */
  startedEarly?: boolean;
  status: AssignmentStatus;
}

/** Days that change a date's share of the week's new questions. */
export interface DayAdjustments {
  /** Plan start: days before it have no share. */
  startDate?: LocalDate;
  skipDates?: ReadonlySet<LocalDate>;
  /** Light days: date → new-question count for that day (capped by the day's quota). */
  lightDays?: ReadonlyMap<LocalDate, number>;
}

/** The plan's daily quotas summed over the Monday–Sunday week of `date`, from the plan start. Skips and light days don't lower it. */
export function weeklyNewTarget(settings: PlanSettings, date: LocalDate, startDate?: LocalDate): number {
  const monday = startOfWeek(date);
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    if (startDate && d < startDate) continue;
    total += settings.newPerWeekday[weekdayOf(d)] ?? 0;
  }
  return total;
}

/** A day's planned share of the week's new questions: 0 on skipped days, the light count on light days. */
export function dayNewShare(settings: PlanSettings, date: LocalDate, adj: DayAdjustments = {}): number {
  if (adj.startDate && date < adj.startDate) return 0;
  if (adj.skipDates?.has(date)) return 0;
  const base = settings.newPerWeekday[weekdayOf(date)] ?? 0;
  const light = adj.lightDays?.get(date);
  return light == null ? base : Math.max(0, Math.min(base, light));
}

/** Sum of the day shares from Monday through `date`. */
export function cumulativeNewShare(settings: PlanSettings, date: LocalDate, adj: DayAdjustments = {}): number {
  const monday = startOfWeek(date);
  let total = 0;
  for (let d = monday; d <= date; d = addDays(d, 1)) total += dayNewShare(settings, d, adj);
  return total;
}

/**
 * How many new questions a day pulls from the queue.
 * - Day cap: the day's share, minus questions already sitting on it (carried over or
 *   rescheduled in, under the "reduce" policy) and questions already added for it.
 * - Week cap: what's left of the week's shares up to this day. Work done ahead
 *   ("Do more today") was assigned on an earlier day, so it uses up the nearest
 *   upcoming days' shares first. Days are never pushed above their share, so a missed
 *   day never turns into debt.
 */
export function newQuestionPull(x: {
  share: number;
  cumShare: number;
  /** This week's new questions first scheduled before this day (not skipped). */
  weekAssignedBefore: number;
  /** New questions first scheduled for this day itself (added by hand, or by an earlier run). */
  ownToday: number;
  /** Open new questions from earlier days now sitting on this day. */
  carriedIn: number;
  carryOverReducesNew: boolean;
}): number {
  const dayCap = x.share - (x.carryOverReducesNew ? x.carriedIn : 0) - x.ownToday;
  const weekCap = x.cumShare - x.weekAssignedBefore - x.ownToday;
  return Math.max(0, Math.min(dayCap, weekCap));
}

export interface DueReview {
  problemId: number;
  nextDueDate: LocalDate;
  intervalDays: number;
  lapses: number;
  lastOutcome: Outcome | null;
  /** Local date of the first completed session for this problem. */
  firstPracticedDate: LocalDate | null;
}

export interface PlanDayInput {
  today: LocalDate;
  /** `id` limits carried-over counting to this plan's own new questions. */
  plan: { id?: number; status: "active" | "paused" | "archived"; startDate: LocalDate; settings: PlanSettings };
  isSkipped: boolean;
  /** Whether today's new-question / SRS allocation already ran (per plan, per date). */
  allocated: { newQuestions: boolean; srs: boolean };
  /** Pending plan-queue items, in queue order. `force` = explicitly added as new (bypasses overlap policy). */
  queue: { problemId: number; force?: boolean }[];
  /** Problems with at least one completed session (for the overlap policy). */
  practicedProblemIds: ReadonlySet<number>;
  /** All open (pending / in_progress) assignments of any date. */
  openAssignments: OpenAssignment[];
  /** Problems that already got a weekend_review assignment for this week's cohort (any status). */
  weekReviewAssigned: ReadonlySet<number>;
  /** New-question assignments completed this week before today, in completion order (this week's cohort). */
  cohort: { problemId: number; completedDate: LocalDate }[];
  /** Problems whose SRS due date ≤ today. */
  dueReviews: DueReview[];
  /** Last week's cohort: its never-assigned mandatory reviews are caught up today. Omitted = none. */
  lastWeek?: LastWeekCohort;
  /**
   * Weekly-target accounting. Omitted = plain daily quota (no week cap).
   * `cumShare` is the sum of this week's day shares through today.
   */
  week?: { cumShare: number; assignedBefore: number; ownToday: number };
  /** Today is a light day: this many new questions (capped by the quota) and no automatic SRS picks. */
  lightNewQuota?: number | null;
  /** Daily time budget. Omitted = count-based allocation (quotas and review caps). See `planDayBudget`. */
  budget?: DayBudget;
}

/** Inputs for a day under the time budget. All minutes are estimates except finished work. */
export interface DayBudget {
  /** Today's budget: the plan's minutes for this weekday, or the light-day minutes. */
  minutes: number;
  /** Light day set in minutes: no new-question floor (reviews still fit within the minutes). */
  light: boolean;
  /** New questions placed on a normal day even over budget (`minNewPerDay`). */
  minNew: number;
  /**
   * Minutes already taken today: open tasks on or before today (not stale spaced-repetition picks
   * from earlier days), one estimate per problem, plus finished sessions that ended today.
   */
  usedMinutes: number;
  /** This plan's new questions scheduled for, or first scheduled for, today (not skipped/cancelled). */
  newBookedToday: number;
  /** What's left of the whole week's new-question target (counting days ahead), a hard ceiling. */
  weekRemaining: number;
  /** Estimated minutes for a problem (new pricing if never practised, review pricing otherwise). */
  cost: (problemId: number) => number;
}

export interface PlanDayResult {
  createNew: number[];
  createWeekendReview: number[];
  /** Last week's mandatory reviews its review days never assigned (cohort week = last week). */
  createCatchUpReview: number[];
  createSrs: number[];
  expireSrsIds: number[];
  /** Queue items to mark as already practiced (overlap policy). */
  skipPracticedQueue: number[];
  markAllocated: { newQuestions: boolean; srs: boolean };
}

/**
 * An open new question sitting on `today` that belongs to an earlier day: carried over, or moved
 * here from an earlier date. One started early for a later study day ("Start one now") is that
 * day's own question until its day comes, not carried in, so it isn't counted twice against that
 * day. Everything else keeps the plain rule (sitting on an earlier day, or moved here from one).
 */
export function isCarriedIn(a: Pick<OpenAssignment, "scheduledDate" | "originalDate" | "startedEarly">, today: LocalDate): boolean {
  const orig = a.originalDate ?? a.scheduledDate;
  if (a.startedEarly) return a.scheduledDate <= today && orig < today;
  return a.scheduledDate < today || (a.scheduledDate === today && orig < today);
}

export function isReviewDay(settings: PlanSettings, d: LocalDate): boolean {
  return settings.reviewDays.some((r) => r.weekday === weekdayOf(d));
}

/** Cumulative mandatory-review target for the week up to and including `today`. Infinity = "rest". */
export function weekendReviewTarget(settings: PlanSettings, today: LocalDate): number {
  const idx = mondayIndex(today);
  let total = 0;
  for (const r of settings.reviewDays) {
    const rIdx = (r.weekday + 6) % 7;
    if (rIdx <= idx) total += r.quota == null ? Number.POSITIVE_INFINITY : r.quota;
  }
  return total;
}

/** Whether a mandatory review day for the current week is still ahead of (or is) `today`. */
export function hasUpcomingReviewDay(settings: PlanSettings, today: LocalDate): boolean {
  const idx = mondayIndex(today);
  return settings.reviewDays.some((r) => (r.weekday + 6) % 7 >= idx);
}

/**
 * Cohort problems that a weekend review will still cover: no weekend review yet this week, and
 * a review day of this week that is after the day they were finished and not before today.
 * Only these wait for the weekend review instead of getting a spaced-repetition pick; anything
 * else practised this week (free practice, a review, a question finished on the last review day)
 * is reviewed normally. Problems in `weak` (last result failed or needed hints) are never held:
 * they get their next-day spaced review and still keep their place in the weekend review.
 */
export function awaitingWeekendReview(
  settings: PlanSettings,
  today: LocalDate,
  cohort: readonly { problemId: number; completedDate: LocalDate }[],
  weekReviewAssigned: ReadonlySet<number>,
  weak: ReadonlySet<number> = new Set(),
): Set<number> {
  const idx = mondayIndex(today);
  const weekStart = startOfWeek(today);
  const out = new Set<number>();
  for (const c of cohort) {
    if (weekReviewAssigned.has(c.problemId) || weak.has(c.problemId) || c.completedDate < weekStart) continue;
    const done = mondayIndex(c.completedDate);
    if (settings.reviewDays.some((r) => {
      const day = (r.weekday + 6) % 7;
      return day > done && day >= idx;
    })) out.add(c.problemId);
  }
  return out;
}

/** A last result that needs a quick re-check: failed or needed hints. */
export function isWeakOutcome(o: Outcome | null | undefined): boolean {
  return o === "failed" || o === "hints";
}

/** Due problems whose last result was weak (see `isWeakOutcome`). */
export function weakProblemIds(due: readonly DueReview[]): Set<number> {
  return new Set(due.filter((r) => isWeakOutcome(r.lastOutcome)).map((r) => r.problemId));
}

/** Last week's cohort, for catching up mandatory reviews its review days never assigned. */
export interface LastWeekCohort {
  weekStart: LocalDate;
  /** New questions completed that week, in completion order. */
  cohort: { problemId: number; completedDate: LocalDate }[];
  /** Problems that got a weekend review for that week (any status). */
  reviewAssigned: ReadonlySet<number>;
}

/**
 * Mandatory reviews last week should have had but never got (its review days passed without the
 * dashboard being opened): the cohort finished before the week's last review day, up to that
 * day's cumulative target. They land on the first day allocated after that week.
 */
export function catchUpReviews(settings: PlanSettings, startDate: LocalDate, lw: LastWeekCohort, open: ReadonlySet<number>): number[] {
  if (!settings.reviewDays.length) return [];
  const lastIdx = Math.max(...settings.reviewDays.map((r) => (r.weekday + 6) % 7));
  const lastReviewDate = addDays(lw.weekStart, lastIdx);
  if (lastReviewDate < startDate) return [];
  const available = lw.cohort
    .filter((c) => c.completedDate >= lw.weekStart && c.completedDate < lastReviewDate)
    .filter((c) => !lw.reviewAssigned.has(c.problemId))
    .filter((c, i, arr) => arr.findIndex((x) => x.problemId === c.problemId) === i)
    .filter((c) => !open.has(c.problemId));
  const n = Math.max(0, Math.min(available.length, weekendReviewTarget(settings, lastReviewDate) - lw.reviewAssigned.size));
  return available.slice(0, n).map((c) => c.problemId);
}

export function srsPriority(r: DueReview, today: LocalDate): number {
  const overdue = Math.max(0, diffDays(r.nextDueDate, today));
  const weak = r.lastOutcome === "failed" || r.lastOutcome === "hints" ? 1 : r.lastOutcome === "struggled" ? 0.5 : 0;
  return overdue / Math.max(1, r.intervalDays) + weak + r.lapses * 0.25;
}

export function rankDueReviews(due: DueReview[], today: LocalDate): DueReview[] {
  return [...due].sort(
    (a, b) =>
      srsPriority(b, today) - srsPriority(a, today) ||
      (a.nextDueDate < b.nextDueDate ? -1 : a.nextDueDate > b.nextDueDate ? 1 : 0) ||
      a.problemId - b.problemId,
  );
}

export function planDay(input: PlanDayInput): PlanDayResult {
  if (input.budget) return planDayBudget(input, input.budget);
  const { today, plan } = input;
  const s = plan.settings;
  const result: PlanDayResult = {
    createNew: [],
    createWeekendReview: [],
    createCatchUpReview: [],
    createSrs: [],
    expireSrsIds: [],
    skipPracticedQueue: [],
    markAllocated: { newQuestions: false, srs: false },
  };

  // Daily SRS picks that weren't done expire; the problem stays due and is re-ranked.
  for (const a of input.openAssignments) {
    if (a.type === "srs_review" && a.status === "pending" && a.scheduledDate < today) result.expireSrsIds.push(a.id);
  }
  if (plan.status !== "active" || today < plan.startDate) return result;

  const expired = new Set(result.expireSrsIds);
  const openByProblem = new Set(input.openAssignments.filter((a) => !expired.has(a.id)).map((a) => a.problemId));
  const claim = (pid: number) => openByProblem.add(pid);

  // 0. Last week's mandatory reviews that never got assigned (its review days were missed).
  if (input.lastWeek) {
    for (const pid of catchUpReviews(s, plan.startDate, input.lastWeek, openByProblem)) {
      result.createCatchUpReview.push(pid);
      claim(pid);
    }
  }

  // 1. Mandatory cohort review (fixed). Idempotent via the cumulative target.
  if (isReviewDay(s, today)) {
    const target = weekendReviewTarget(s, today);
    const already = input.weekReviewAssigned.size;
    const available = input.cohort
      .filter((c) => !input.weekReviewAssigned.has(c.problemId))
      .filter((c, i, arr) => arr.findIndex((x) => x.problemId === c.problemId) === i)
      // Already on the list (e.g. carried over): no duplicate, and it doesn't use up a slot.
      .filter((c) => !openByProblem.has(c.problemId));
    const n = Math.max(0, Math.min(available.length, target - already));
    for (const c of available.slice(0, n)) {
      result.createWeekendReview.push(c.problemId);
      claim(c.problemId);
    }
  }

  // 2. New questions, once per day.
  if (!input.allocated.newQuestions && !input.isSkipped) {
    const quota = s.newPerWeekday[weekdayOf(today)] ?? 0;
    const share = input.lightNewQuota == null ? quota : Math.max(0, Math.min(quota, input.lightNewQuota));
    // Carried over from earlier days, or rescheduled into today from an earlier date. Only this
    // plan's: an archived plan's leftovers must not keep shrinking the new plan's days.
    const ownPlan = (a: OpenAssignment) => plan.id == null || a.planId === undefined || a.planId === plan.id;
    const carried = input.openAssignments.filter(
      (a) => a.type === "new" && ownPlan(a) && isCarriedIn(a, today),
    ).length;
    const pull = newQuestionPull({
      share,
      cumShare: input.week?.cumShare ?? Number.POSITIVE_INFINITY,
      weekAssignedBefore: input.week?.assignedBefore ?? 0,
      ownToday: input.week?.ownToday ?? 0,
      carriedIn: carried,
      carryOverReducesNew: s.carryOverReducesNew,
    });
    for (const q of input.queue) {
      if (result.createNew.length >= pull) break;
      if (openByProblem.has(q.problemId)) continue;
      if (!q.force && s.overlapPolicy === "skip_practiced" && input.practicedProblemIds.has(q.problemId)) {
        result.skipPracticedQueue.push(q.problemId);
        continue;
      }
      result.createNew.push(q.problemId);
      claim(q.problemId);
    }
    result.markAllocated.newQuestions = true;
  }

  // 3. Adaptive SRS reviews, once per day, capped.
  if (!input.allocated.srs) {
    // This week's cohort is covered by the upcoming mandatory review — don't double-book it,
    // except weak results (failed/hints), which get their next-day review too.
    const waits = awaitingWeekendReview(s, today, input.cohort, input.weekReviewAssigned, weakProblemIds(input.dueReviews));
    // A light day picks no reviews: they stay due (and show as overdue tomorrow), nothing is postponed.
    const cap = input.lightNewQuota != null ? 0 : isReviewDay(s, today) ? s.srsReviewDayCap : s.srsDailyCap;
    const candidates = input.dueReviews.filter((r) => {
      if (r.nextDueDate > today) return false;
      if (openByProblem.has(r.problemId)) return false;
      if (waits.has(r.problemId)) return false;
      return true;
    });
    for (const r of rankDueReviews(candidates, today).slice(0, cap)) {
      result.createSrs.push(r.problemId);
      claim(r.problemId);
    }
    result.markAllocated.srs = true;
  }
  return result;
}

/**
 * The day under a time budget (docs/SCHEDULING.md, "Daily time budget"). Order:
 * 1. mandatory cohort reviews, always (they only use up minutes);
 * 2. a 0-minute day picks nothing else;
 * 3. on a normal day, the new-question floor is reserved first and placed even over budget;
 * 4. due spaced reviews by priority, each if it fits what's left after the floor;
 * 5. more new questions in queue order while they fit, up to the day's count limits.
 * The two parts (reviews, new questions) still run once per day each, as in `planDay`.
 */
export function planDayBudget(input: PlanDayInput, b: DayBudget): PlanDayResult {
  const { today, plan } = input;
  const s = plan.settings;
  const result: PlanDayResult = {
    createNew: [],
    createWeekendReview: [],
    createCatchUpReview: [],
    createSrs: [],
    expireSrsIds: [],
    skipPracticedQueue: [],
    markAllocated: { newQuestions: false, srs: false },
  };
  for (const a of input.openAssignments) {
    if (a.type === "srs_review" && a.status === "pending" && a.scheduledDate < today) result.expireSrsIds.push(a.id);
  }
  if (plan.status !== "active" || today < plan.startDate) return result;

  const expired = new Set(result.expireSrsIds);
  const openByProblem = new Set(input.openAssignments.filter((a) => !expired.has(a.id)).map((a) => a.problemId));
  const claim = (pid: number) => openByProblem.add(pid);
  let used = b.usedMinutes;

  // 0. Last week's missed mandatory reviews, like the count-based day; they only use up minutes.
  if (input.lastWeek) {
    for (const pid of catchUpReviews(s, plan.startDate, input.lastWeek, openByProblem)) {
      result.createCatchUpReview.push(pid);
      claim(pid);
      used += b.cost(pid);
    }
  }

  // 1. Mandatory cohort review: same selection as the count-based day.
  if (isReviewDay(s, today)) {
    const target = weekendReviewTarget(s, today);
    const already = input.weekReviewAssigned.size;
    const available = input.cohort
      .filter((c) => !input.weekReviewAssigned.has(c.problemId))
      .filter((c, i, arr) => arr.findIndex((x) => x.problemId === c.problemId) === i)
      .filter((c) => !openByProblem.has(c.problemId));
    const n = Math.max(0, Math.min(available.length, target - already));
    for (const c of available.slice(0, n)) {
      result.createWeekendReview.push(c.problemId);
      claim(c.problemId);
      used += b.cost(c.problemId);
    }
  }

  const doNew = !input.allocated.newQuestions && !input.isSkipped;
  const doSrs = !input.allocated.srs;
  // Same flags as the count-based day: a skipped day leaves the new part open (un-skip runs it).
  result.markAllocated = { newQuestions: doNew, srs: doSrs };
  // 2. A 0-minute day: nothing beyond the mandatory reviews.
  if (b.minutes <= 0) return result;

  // How many new questions the count rules allow today, never past the week's target.
  let pull = 0;
  if (doNew) {
    const ownPlan = (a: OpenAssignment) => plan.id == null || a.planId === undefined || a.planId === plan.id;
    const carried = input.openAssignments.filter(
      (a) => a.type === "new" && ownPlan(a) && isCarriedIn(a, today),
    ).length;
    pull = Math.min(
      Math.max(0, b.weekRemaining),
      newQuestionPull({
        share: s.newPerWeekday[weekdayOf(today)] ?? 0,
        cumShare: input.week?.cumShare ?? Number.POSITIVE_INFINITY,
        weekAssignedBefore: input.week?.assignedBefore ?? 0,
        ownToday: input.week?.ownToday ?? 0,
        carriedIn: carried,
        carryOverReducesNew: s.carryOverReducesNew,
      }),
    );
  }
  // Eligible queue items in order (the same rules as the count-based pass), read lazily.
  let qi = 0;
  const nextNew = (): number | null => {
    while (qi < input.queue.length) {
      const q = input.queue[qi++]!;
      if (openByProblem.has(q.problemId)) continue;
      if (!q.force && s.overlapPolicy === "skip_practiced" && input.practicedProblemIds.has(q.problemId)) {
        result.skipPracticedQueue.push(q.problemId);
        continue;
      }
      return q.problemId;
    }
    return null;
  };

  // 3. The floor: reserved before reviews, placed even over budget, never twice in a day.
  const floorLeft = doNew && !b.light ? Math.min(pull, Math.max(0, b.minNew - b.newBookedToday)) : 0;
  const floorIds: number[] = [];
  while (floorIds.length < floorLeft) {
    const pid = nextNew();
    if (pid == null) break;
    floorIds.push(pid);
    claim(pid);
  }
  const reserve = floorIds.reduce((a, pid) => a + b.cost(pid), 0);

  // 4. Spaced reviews that fit, in priority order; one longer than the whole day is never auto-picked.
  if (doSrs) {
    const waits = awaitingWeekendReview(s, today, input.cohort, input.weekReviewAssigned, weakProblemIds(input.dueReviews));
    const candidates = input.dueReviews.filter((r) => r.nextDueDate <= today && !openByProblem.has(r.problemId) && !waits.has(r.problemId));
    for (const r of rankDueReviews(candidates, today)) {
      const c = b.cost(r.problemId);
      if (c > b.minutes || used + reserve + c > b.minutes) continue;
      result.createSrs.push(r.problemId);
      claim(r.problemId);
      used += c;
    }
  }

  // 5. New questions: the floor, then more while they fit, in queue order.
  if (doNew) {
    result.createNew.push(...floorIds);
    used += reserve;
    while (result.createNew.length < pull) {
      const pid = nextNew();
      if (pid == null) break;
      const c = b.cost(pid);
      // Keep queue order: stop at the first one that doesn't fit.
      if (used + c > b.minutes) break;
      result.createNew.push(pid);
      claim(pid);
      used += c;
    }
  }
  return result;
}

export function studyWeekNumber(startDate: LocalDate, today: LocalDate): number {
  return Math.floor(diffDays(startOfWeek(startDate), startOfWeek(today)) / 7) + 1;
}

export interface ForecastDay {
  date: LocalDate;
  newProblemIds: number[];
  mandatoryReviews: number;
  skipped: boolean;
  /** Light day: its new-question count, otherwise null. */
  lightNew: number | null;
}

/**
 * Projection of upcoming days (not persisted). Assumes each day's pull is fully
 * consumed and every new question gets its mandatory review. Uses the same
 * weekly-target rule as `planDay`, so work done ahead shows up as lighter days.
 */
export function forecast(opts: {
  from: LocalDate;
  days: number;
  settings: PlanSettings;
  queue: number[];
  skipDates: ReadonlySet<LocalDate>;
  lightDays?: ReadonlyMap<LocalDate, number>;
  startDate?: LocalDate;
  /** New questions already completed this week (cohort size so far). */
  cohortSoFar: number;
  /** Mandatory reviews already assigned this week. */
  reviewsAssignedThisWeek: number;
  /** New questions first scheduled in `from`'s week before `from` (not skipped). Omitted = no week cap. */
  weekAssignedBefore?: number;
  /** Persisted future new questions per date: first scheduled for that day (`own`) or moved there from an earlier day (`inbound`). */
  persisted?: ReadonlyMap<LocalDate, { own: number; inbound: number }>;
  /**
   * Persisted future new questions per date they were first scheduled for (wherever they sit
   * now). The week target counts them there, as the real allocation does; one moved from a
   * future day to a later one still uses up its original day's week. Omitted = `persisted.own`.
   */
  originals?: ReadonlyMap<LocalDate, number>;
}): ForecastDay[] {
  const out: ForecastDay[] = [];
  const adj: DayAdjustments = { startDate: opts.startDate, skipDates: opts.skipDates, lightDays: opts.lightDays };
  const weekCapped = opts.weekAssignedBefore != null;
  let qi = 0;
  let cohort = opts.cohortSoFar;
  let reviewed = opts.reviewsAssignedThisWeek;
  let assigned = opts.weekAssignedBefore ?? 0;
  for (let i = 0; i < opts.days; i++) {
    const date = addDays(opts.from, i);
    if (mondayIndex(date) === 0 && i > 0) {
      cohort = 0;
      reviewed = 0;
      assigned = 0;
    }
    const skipped = opts.skipDates.has(date);
    let mandatory = 0;
    if (isReviewDay(opts.settings, date)) {
      const target = weekendReviewTarget(opts.settings, date);
      mandatory = Math.max(0, Math.min(cohort, target) - reviewed);
      reviewed += mandatory;
    }
    const p = opts.persisted?.get(date) ?? { own: 0, inbound: 0 };
    // Like the real allocation: questions first scheduled for this day count as its own, wherever they sit now.
    const own = opts.originals ? (opts.originals.get(date) ?? 0) : p.own;
    const pull = skipped
      ? 0
      : newQuestionPull({
          share: dayNewShare(opts.settings, date, adj),
          cumShare: weekCapped ? cumulativeNewShare(opts.settings, date, adj) : Number.POSITIVE_INFINITY,
          weekAssignedBefore: assigned,
          ownToday: own,
          carriedIn: p.inbound,
          carryOverReducesNew: opts.settings.carryOverReducesNew,
        });
    const ids = opts.queue.slice(qi, qi + pull);
    qi += ids.length;
    cohort += ids.length;
    assigned += ids.length + own;
    const light = opts.lightDays?.get(date);
    out.push({ date, newProblemIds: ids, mandatoryReviews: mandatory, skipped, lightNew: light == null ? null : light });
  }
  return out;
}
