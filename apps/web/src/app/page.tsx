import { AlertTriangle, CalendarOff, CheckCircle2, Coffee, Inbox, PauseCircle, PlayCircle } from "lucide-react";
import Link from "next/link";
import { getAppSettings, getProblemById, getSession, getTodayView, listStudyLists, type NewDayReason, type TodayItem } from "@lcc/db";
import { builtInListsFor } from "@/lib/lists";
import { OUTCOME_LABELS, diffDays, formatLocalDate, type Outcome } from "@lcc/shared";
import { SetupPlanForm } from "@/components/setup-plan-form";
import { ImportListForm } from "@/components/import-list-form";
import { PatternsToggle } from "@/components/patterns-toggle";
import { QuestionRow } from "@/components/question-row";
import { DoMoreMinutes, DoMoreToday, SkipTodayButton } from "@/components/plan-controls";
import { GettingStarted, StartOneNowButton } from "@/components/today-start";
import { Badge, Card, CardHeader, EmptyState, Progress, buttonVariants } from "@/components/ui";
import { db } from "@/lib/server";
import { relativeTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** "today", "tomorrow", or the weekday's name (within a week), else a short date. */
function dayName(date: string, today: string): string {
  const n = diffDays(today, date);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  return n < 7 ? formatLocalDate(date, { weekday: "long" }) : formatLocalDate(date, { weekday: "long", month: "short", day: "numeric" });
}

function newDayReason(reason: NewDayReason, today: string): string {
  switch (reason) {
    case "not_study_day":
      return `No new questions today: ${formatLocalDate(today, { weekday: "long" })} isn't a study day in your plan.`;
    case "skipped":
      return "You skipped today. Your place in the queue is kept.";
    case "target_done":
      return "You've already done this week's new questions.";
    case "paused":
      return "Your plan is paused.";
    case "queue_empty":
      return "You've been through all the questions in your lists.";
    case "not_started":
      return "Your plan hasn't started yet.";
    default:
      return "No new questions today.";
  }
}

function Section({
  id,
  title,
  description,
  items,
  today,
  showPatterns,
  empty,
  accent,
  actions,
}: { id?: string; title: string; description: string; items: TodayItem[]; today: string; showPatterns: boolean; empty: React.ReactNode; accent?: string; actions?: React.ReactNode }) {
  const done = items.filter((i) => i.assignment.status === "completed").length;
  return (
    <Card id={id}>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {accent ? <span className="size-2 rounded-full" style={{ background: accent }} aria-hidden /> : null}
            {title}
            <span className="tabular text-xs font-normal text-muted">
              {done}/{items.length}
            </span>
          </span>
        }
        description={description}
        actions={actions}
      />
      {items.length ? (
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <QuestionRow key={i.assignment.id} item={i} today={today} showPatterns={showPatterns} />
          ))}
        </ul>
      ) : (
        <div className="px-4 py-5 text-xs text-muted">{empty}</div>
      )}
    </Card>
  );
}

/** After finishing a session: what happened and when the question comes back. */
function FinishedNotice({ sessionId, today }: { sessionId: string; today: string }) {
  const d = db();
  const s = getSession(d, sessionId);
  if (s?.status !== "completed") return null;
  const p = getProblemById(d, s.problemId);
  const outcome = s.outcome ? (OUTCOME_LABELS[s.outcome as Outcome]?.label ?? s.outcome) : null;
  const inDays = s.nextReviewDate ? diffDays(today, s.nextReviewDate) : null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm">
      <span className="flex items-center gap-2">
        <CheckCircle2 className="size-4 text-good" aria-hidden />
        <span>
          Finished <span className="font-medium">{p?.title ?? "the question"}</span>
          {outcome ? <> · {outcome}</> : null}
          {s.nextReviewDate ? (
            <>
              {" "}
              · next review {formatLocalDate(s.nextReviewDate)}
              {inDays != null && inDays > 0 ? ` (in ${inDays} day${inDays === 1 ? "" : "s"})` : ""}
              {s.nextReviewOverridden ? ", your choice" : ""}
            </>
          ) : (
            " · no review scheduled"
          )}
        </span>
      </span>
      <span className="flex items-center gap-3 text-xs">
        <Link href={`/sessions/${s.id}`} className="text-accent hover:underline">
          Session
        </Link>
        <Link href="/" className="text-muted hover:text-fg" aria-label="Dismiss">
          Dismiss
        </Link>
      </span>
    </div>
  );
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const d = db();
  const v = getTodayView(d);
  const lists = listStudyLists(d);

  if (!v.plan && !lists.length) {
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="text-xl font-semibold tracking-tight">Import a question list</h1>
        <p className="mb-6 mt-1 text-sm text-muted">Pick the questions you want to study, then create a plan from them.</p>
        <Card className="p-5">
          <ImportListForm builtIns={builtInListsFor(lists)} />
        </Card>
      </div>
    );
  }
  if (!v.plan) {
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="text-xl font-semibold tracking-tight">Set up your study plan</h1>
        <p className="mb-6 mt-1 text-sm text-muted">
          {lists.length === 1 ? `Your list has ${lists[0]!.count} questions.` : `${lists.length} lists imported (${lists.reduce((a, l) => a + l.count, 0)} questions).`} A few quick choices and you&apos;re ready. Want another list too?{" "}
          <Link href="/library" className="text-accent hover:underline">
            Import it first
          </Link>
          .
        </p>
        <Card className="p-5">
          <SetupPlanForm today={v.today} lists={lists.map((l) => ({ slug: l.slug, name: l.name, count: l.count }))} />
        </Card>
      </div>
    );
  }

  const { progress, sections } = v;
  const openSessions = v.openSessions.map((s) => ({ s, p: getProblemById(d, s.problemId)! }));
  const interruptedIds = new Set(v.interrupted.map((s) => s.id));
  const showPatterns = getAppSettings(d).showPatterns;
  // Weekly (mandatory) reviews first: they're fixed; spaced ones follow in priority order.
  const reviews = [...sections.mandatory, ...sections.srs];
  const doMore =
    v.weekNew && v.plan.status === "active" && !v.notStartedYet ? (
      v.time ? (
        <DoMoreMinutes remainingNew={v.weekNew.remaining} />
      ) : (
        <DoMoreToday remaining={v.weekNew.remaining} behind={v.weekNew.behind} lightens={v.weekNew.lightens} />
      )
    ) : null;
  // Why there are no new questions today, and when the next ones come (plain words, no jargon).
  const ns = v.newStatus!;
  // Count-based Do more, unless there is nothing left to add.
  const countDoMore = !v.time && doMore != null && (v.weekNew?.remaining ?? 0) > 0 && ns.reason !== "queue_empty";
  // "Start one now" where count-based Do more isn't offered (a full week, a day off, the time budget).
  const startOne = ns.canStartOne && !countDoMore ? <StartOneNowButton again={sections.newQuestions.length > 0} variant={sections.newQuestions.length > 0 ? "ghost" : "primary"} /> : null;
  const reasonText = ns.reason ? newDayReason(ns.reason, v.today) : null;
  const nextText = ns.next
    ? `Your next questions arrive ${dayName(ns.next.date, v.today)}: ${ns.next.upTo ? "up to " : ""}${ns.next.count} new.`
    : ns.reason === "paused"
      ? "Resume your plan on Study plan to get new questions again."
      : ns.reason === "queue_empty"
        ? "Import another list in the Question library, then add it to your plan under Study plan → List order."
        : null;
  const queueEmptyLinks =
    ns.reason === "queue_empty" ? (
      <>
        <Link href="/library" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          Import a list
        </Link>
        <Link href="/plan" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          Add it on Study plan
        </Link>
      </>
    ) : null;
  // Nothing at all to do today: one card that explains why, instead of two empty ones.
  const emptyDay = !v.notStartedYet && ns.reason != null && reviews.length === 0 && openSessions.length === 0;
  // The New card only shows when it has something: questions, a reason there are none, or room to do more.
  // "I have more time" (time budget) also adds reviews, so it moves to the Reviews card instead.
  const showNew = sections.newQuestions.length > 0 || (ns.reason != null && !v.notStartedYet) || countDoMore || startOne != null;
  const gs = v.gettingStarted;
  const firstOpenNew = sections.newQuestions.find((i) => i.assignment.status === "pending" || i.assignment.status === "in_progress");
  const showGettingStarted = !gs.hidden && !(gs.steps.list && gs.steps.plan && gs.steps.firstQuestion && gs.steps.extension);

  return (
    <div className="space-y-6">
      {sp.finished ? <FinishedNotice sessionId={sp.finished} today={v.today} /> : null}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-subtle">{formatLocalDate(v.today, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">Today&apos;s questions</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <Link href="/plan" className="hover:underline">
              {v.plan.name}
            </Link>
            <span>·</span>
            <span>Week {v.weekNumber}</span>
            {v.plan.status === "paused" ? <Badge tone="warn">Paused</Badge> : null}
            {v.isSkipped ? <Badge tone="outline">Day skipped</Badge> : null}
            {v.lightDay != null ? <Badge tone="outline">Light day · {v.lightDay} new, no automatic reviews</Badge> : null}
            {v.time?.light && !v.isSkipped ? <Badge tone="outline">Light day · {v.time.minutes} min</Badge> : null}
            {v.isReviewDay ? <Badge tone="accent">Review day</Badge> : null}
            <PatternsToggle shown={showPatterns} />
          </p>
        </div>
        <div className={`grid w-full grid-cols-2 gap-x-6 gap-y-3 sm:w-auto ${v.time ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4"} [&>*]:min-w-32`}>
          {v.time ? (
            <div className="min-w-28" title="Estimated minutes of today's open work, plus time already spent today, against today's budget.">
              <div className="flex justify-between text-xs text-muted">
                <span>Time</span>
                <span className="tabular">
                  ~{v.time.planned + v.time.done}/{v.time.minutes} min
                </span>
              </div>
              <Progress className="mt-1.5" value={Math.min(v.time.done, v.time.minutes)} max={Math.max(1, v.time.minutes)} label="Minutes done today" />
              <div className="tabular mt-1 text-[11px] text-subtle">{v.time.done} min done</div>
            </div>
          ) : null}
          <div className="min-w-28">
            <div className="flex justify-between text-xs text-muted">
              <span>Today</span>
              <span className="tabular">
                {progress.todayDone}/{progress.todayTotal}
              </span>
            </div>
            <Progress className="mt-1.5" value={progress.todayDone} max={progress.todayTotal} label="Today's progress" />
          </div>
          <div className="min-w-28">
            <div className="flex justify-between text-xs text-muted">
              <span title={v.time ? "With the time budget, the weekly number is a maximum, not a target." : undefined}>{v.time ? "New / week (max)" : "Weekly target"}</span>
              <span className="tabular">
                {progress.weekNewDone}/{progress.weeklyNewQuota}
              </span>
            </div>
            <Progress className="mt-1.5" value={progress.weekNewDone} max={progress.weeklyNewQuota} label="Weekly new-question progress" />
          </div>
          <div className="min-w-28">
            <div className="flex justify-between text-xs text-muted">
              <span>Reviews / week</span>
              <span className="tabular">
                {progress.weekReviewsDone}/{progress.weekReviewsTotal}
              </span>
            </div>
            <Progress className="mt-1.5" value={progress.weekReviewsDone} max={progress.weekReviewsTotal} label="Weekly review progress" />
          </div>
          <Link href="/reviews" className="min-w-28 rounded-md hover:bg-surface-2">
            <div className="text-xs text-muted">Review backlog</div>
            <div className="tabular mt-0.5 text-sm font-medium">
              {v.backlog.due} due {v.backlog.overdue ? <span className="text-warn">· {v.backlog.overdue} overdue</span> : null}
            </div>
          </Link>
        </div>
      </header>

      {showGettingStarted ? (
        <GettingStarted
          steps={gs.steps}
          firstQuestionAction={
            firstOpenNew ? (
              <a href="#new-questions" className="text-xs text-accent hover:underline">
                Start →
              </a>
            ) : ns.canStartOne ? (
              <StartOneNowButton variant="ghost" />
            ) : null
          }
        />
      ) : null}

      {openSessions.length ? (
        <Card className="divide-y divide-border">
          {openSessions.map(({ s, p }) => {
            const interrupted = interruptedIds.has(s.id);
            return (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  {interrupted ? <AlertTriangle className="size-4 text-warn" /> : s.status === "paused" ? <PauseCircle className="size-4 text-muted" /> : <PlayCircle className="size-4 text-accent" />}
                  <div>
                    <div className="font-medium">
                      {interrupted ? "Interrupted session: " : s.status === "paused" ? "Paused: " : "In progress: "}
                      {p.title}
                    </div>
                    <div className="text-xs text-muted">
                      Started {relativeTime(s.startedAt)} · last activity {relativeTime(s.lastActivityAt ?? s.startedAt)}
                      {interrupted ? " — resume it, or finish it with the time you actually spent." : ""}
                    </div>
                  </div>
                </div>
                <Link href={`/sessions/${s.id}`} className={buttonVariants({ variant: interrupted ? "secondary" : "primary", size: "sm" })}>
                  {interrupted ? "Resume or finish" : "Continue"}
                </Link>
              </div>
            );
          })}
        </Card>
      ) : null}

      {v.time && v.time.mandatory > v.time.minutes ? (
        <Card className="flex items-center gap-2.5 px-4 py-3 text-sm">
          <AlertTriangle className="size-4 shrink-0 text-warn" />
          <span>
            Today&apos;s mandatory reviews alone are about {v.time.mandatory} minutes, over your {v.time.minutes}-minute budget. They stay on the list; nothing else was added beyond your minimum of new questions.
          </span>
        </Card>
      ) : null}

      {v.notStartedYet ? (
        <Card>
          <EmptyState icon={<CalendarOff />} title={`Your plan starts ${formatLocalDate(v.plan.startDate)}`}>
            Questions will appear here from the start date. You can change it in Study plan.
          </EmptyState>
        </Card>
      ) : null}

      {emptyDay ? (
        <Card id="new-questions">
          <div className="space-y-3 px-5 py-7 text-center text-sm">
            <p className="font-medium">{reasonText}</p>
            <p className="text-muted">
              {nextText}{" "}
              {v.backlog.due ? (
                <>
                  Reviews that are due wait in the{" "}
                  <Link href="/reviews" className="text-accent hover:underline">
                    Review queue
                  </Link>
                  .
                </>
              ) : gs.steps.firstQuestion ? (
                "Nothing to review today."
              ) : (
                "Nothing to review yet."
              )}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {startOne}
              {countDoMore || v.time ? doMore : null}
              {ns.reason === "not_study_day" ? (
                <Link href="/plan" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Change study days
                </Link>
              ) : null}
              {queueEmptyLinks}
            </div>
          </div>
        </Card>
      ) : (
        <>
          {showNew ? (
            <Section
              id="new-questions"
              title="New questions"
              description="First encounters from your plan queue, plus anything you added."
              items={sections.newQuestions}
              today={v.today}
              showPatterns={showPatterns}
              accent="var(--series-1)"
              actions={
                <span className="flex flex-wrap items-center justify-end gap-2">
                  {countDoMore || v.time ? doMore : null}
                  {startOne}
                  {queueEmptyLinks}
                </span>
              }
              empty={
                <>
                  {reasonText ?? "No new questions today."} {nextText}
                </>
              }
            />
          ) : null}
        </>
      )}
      {!emptyDay ? (
      <Section
        title="Reviews"
        description={
          v.time
            ? "Weekly reviews of this week's questions, then spaced reviews due today, weakest and most overdue first, as many as fit your minutes."
            : "Weekly reviews of this week's questions, then spaced reviews due today, weakest and most overdue first (capped per day)."
        }
        items={reviews}
        today={v.today}
        showPatterns={showPatterns}
        accent="var(--series-2)"
        actions={showNew ? null : doMore}
        empty={
          v.lightDay != null && v.backlog.due
            ? "Light day: no reviews picked automatically. They stay due — pull some from the Review queue if you have time."
            : v.backlog.due
              ? v.time
                ? "No more due reviews fit today's minutes, or they're already scheduled. Use “I have more time” or the Review queue to add some."
                : "Today's cap is reached or the remaining due reviews are already scheduled. See the Review queue to pull more."
              : "Nothing due. Nice."
        }
      />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <p className="max-w-xl">
          <Inbox className="mr-1.5 inline size-3.5 align-[-2px]" />
          Practicing something off-plan? Open it from the{" "}
          <Link href="/library" className="text-accent hover:underline">
            library
          </Link>
          , or just open it on LeetCode — the extension will offer to track it.
        </p>
        {v.plan.status === "active" ? (
          <SkipTodayButton planId={v.plan.id} today={v.today} skipped={v.isSkipped} />
        ) : (
          <span className="flex items-center gap-1">
            <Coffee className="size-3.5" /> Plan paused
          </span>
        )}
      </div>
    </div>
  );
}
