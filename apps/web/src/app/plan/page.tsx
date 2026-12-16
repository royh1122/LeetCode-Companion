import Link from "next/link";
import { getActivePlan, getAppSettings, getQueue, getUpcoming, listSkipDates, listStudyLists, practicedProblemIds, queueCounts, todayFor } from "@lcc/db";
import { formatLocalDate } from "@lcc/shared";
import { DifficultyBadge } from "@/components/badges";
import { SetupPlanForm } from "@/components/setup-plan-form";
import { AddProblemForm, DayModeControls, PauseButton, PlanSettingsForm, QueueControls, SkipTodayButton } from "@/components/plan-controls";
import { Badge, Card, CardHeader, PageHeader } from "@/components/ui";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Study plan" };

const STATUS_LABEL: Record<string, string> = {
  pending: "Up next",
  assigned: "Assigned",
  done: "Done",
  skipped_practiced: "Already practiced",
  removed: "Removed",
};

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show = "pending" } = await searchParams;
  const d = db();
  const plan = getActivePlan(d);
  const lists = listStudyLists(d);
  const today = todayFor(d);
  if (!plan) {
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="Study plan" description="No active plan yet." />
        <Card className="p-5">
          {lists.length ? (
            <SetupPlanForm today={today} lists={lists.map((l) => ({ slug: l.slug, name: l.name, count: l.count }))} />
          ) : (
            <p className="text-sm">
              First choose a question list on{" "}
              <a href="/" className="text-link hover:underline">
                Today
              </a>
              , then come back to set up your plan.
            </p>
          )}
        </Card>
      </div>
    );
  }
  const queue = getQueue(d, plan.id);
  const counts = queueCounts(d, plan.id);
  const upcoming = getUpcoming(d, 14);
  const skips = listSkipDates(d, plan);
  const appSettings = getAppSettings(d);
  const showPatterns = appSettings.showPatterns;
  const practiced = practicedProblemIds(d);
  const shown = queue.filter((q) => (show === "all" ? true : show === "skipped" ? q.status === "skipped_practiced" || q.status === "removed" : q.status === "pending"));
  const pendingIdx = new Map(queue.filter((q) => q.status === "pending").map((q, i) => [q.problemId, i + 1]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study plan"
        // Days follow the time zone in Settings (the plan's stored one is not used for scheduling).
        description={`${plan.name} · started ${formatLocalDate(plan.startDate)} · ${appSettings.timeZone}`}
        actions={
          <>
            {plan.status === "active" ? <SkipTodayButton planId={plan.id} today={today} skipped={skips.some((s) => s.date === today)} /> : null}
            <PauseButton planId={plan.id} paused={plan.status === "paused"} />
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader title="Plan settings" description="Defaults are a starting point — change anything." />
          <div className="p-4">
            <PlanSettingsForm planId={plan.id} name={plan.name} startDate={plan.startDate} settings={plan.settings} lists={lists.map((l) => ({ slug: l.slug, name: l.name }))} />
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Next 14 days"
            description={
              upcoming.budgetOn
                ? "Each day's minutes and the most new questions it can get (reviews come first). Busy day? Give it fewer minutes or skip it."
                : "A forecast: new questions are assigned on the day itself. Busy day? Make it light or skip it."
            }
          />
          <ul className="divide-y divide-border text-xs">
            {upcoming.days.map((day) => (
              <li key={day.date} className="px-4 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{formatLocalDate(day.date)}</span>
                  <span className="flex gap-1">
                    {day.skipped ? <Badge tone="outline">Skipped</Badge> : null}
                    {day.lightNew != null ? <Badge tone="outline">Light</Badge> : null}
                    {day.budget ? <Badge tone={day.budget.lightMinutes != null ? "outline" : "neutral"}>{day.budget.lightMinutes != null ? `Light · ${day.budget.minutes} min` : `${day.budget.minutes} min`}</Badge> : null}
                    {day.budget && day.budget.ceiling > 0 ? <Badge tone="info">up to {day.budget.ceiling} new</Badge> : null}
                    {day.newProblems.length ? <Badge tone="info">{day.newProblems.length} new</Badge> : null}
                    {day.mandatoryReviews ? <Badge tone="neutral">≤{day.mandatoryReviews} weekly review</Badge> : null}
                    {day.srsDue ? <Badge tone="neutral">{day.srsDue} spaced due</Badge> : null}
                  </span>
                </div>
                {day.newProblems.length ? <div className="mt-1 truncate text-muted">{day.newProblems.map((p) => p.title).join(" · ")}</div> : null}
                {day.lightNew != null && day.srsDue ? <div className="mt-1 text-subtle">Reviews aren&apos;t picked on a light day; they stay due.</div> : null}
                {day.inactiveLight ? <div className="mt-1 text-subtle">A light day set {upcoming.budgetOn ? "by count" : "in minutes"} has no effect while you plan by {upcoming.budgetOn ? "minutes" : "count"}.</div> : null}
                {plan.status === "active" && !day.reviewDay && ((day.budget ? day.budget.base > 0 : day.quota > 0) || day.skipped || day.lightNew != null || day.budget?.lightMinutes != null) ? (
                  <div className="mt-1.5 flex justify-end">
                    <DayModeControls
                      planId={plan.id}
                      date={day.date}
                      mode={day.skipped ? "skip" : day.lightNew != null || day.budget?.lightMinutes != null ? "light" : "normal"}
                      lightNew={day.lightNew}
                      quota={day.quota}
                      budget={day.budget ? { base: day.budget.base, lightMinutes: day.budget.lightMinutes } : null}
                    />
                  </div>
                ) : null}
                {upcoming.future
                  .filter((f) => f.a.scheduledDate === day.date)
                  .map((f) => (
                    <div key={f.a.id} className="mt-1 text-muted">
                      Rescheduled: {f.p.title}
                    </div>
                  ))}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Question queue"
          description={`${counts.pending} up next · ${counts.assigned} assigned · ${counts.done} done · ${counts.skipped_practiced} skipped as already practiced`}
          actions={
            <div className="flex rounded-md border border-border p-0.5 text-xs">
              {[
                ["pending", "Up next"],
                ["skipped", "Skipped"],
                ["all", "All"],
              ].map(([k, l]) => (
                <Link key={k} href={`/plan?show=${k}`} className={`rounded px-2 py-1 ${show === k ? "bg-surface-2 text-fg" : "text-muted"}`}>
                  {l}
                </Link>
              ))}
            </div>
          }
        />
        <div className="border-b border-border p-4">
          <AddProblemForm planId={plan.id} today={today} />
        </div>
        <ul className="max-h-[640px] divide-y divide-border overflow-y-auto">
          {shown.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
              <span className="tabular w-8 text-right text-xs text-subtle">{q.status === "pending" ? pendingIdx.get(q.problemId) : ""}</span>
              <span className="tabular w-12 font-mono text-xs text-subtle">{q.frontendId ? `#${q.frontendId}` : ""}</span>
              <Link href={`/problems/${q.slug}`} className="min-w-0 flex-1 truncate hover:underline">
                {q.title}
              </Link>
              <DifficultyBadge d={q.difficulty} className="w-14" />
              {showPatterns ? <span className="hidden w-40 truncate text-xs text-muted md:inline">{q.patterns[0]}</span> : null}
              <span className="hidden w-32 text-xs text-subtle sm:inline">{q.listName ?? (q.addedManually ? "Added" : "")}</span>
              {q.status !== "pending" ? <Badge tone={q.status === "done" ? "good" : "outline"}>{STATUS_LABEL[q.status]}</Badge> : null}
              {q.addedManually && q.status === "pending" && practiced.has(q.problemId) ? <Badge tone="info">As new</Badge> : null}
              <QueueControls planId={plan.id} problemId={q.problemId} status={q.status} />
            </li>
          ))}
          {!shown.length ? <li className="px-4 py-6 text-center text-xs text-muted">Nothing here.</li> : null}
        </ul>
      </Card>
    </div>
  );
}
