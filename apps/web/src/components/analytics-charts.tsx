"use client";

import type { getAnalytics } from "@lcc/db";
import { BarSeries, LineSeries } from "./charts";

type Analytics = ReturnType<typeof getAnalytics>;

/** Mastery stages are ordered, so they use one ordinal blue ramp (light → dark). */
const MASTERY_SERIES = [
  { key: "learning", name: "Learning", color: "var(--mastery-learning)" },
  { key: "needs_review", name: "Needs review", color: "var(--mastery-needs-review)" },
  { key: "improving", name: "Improving", color: "var(--mastery-improving)" },
  { key: "mastered", name: "Mastered", color: "var(--mastery-mastered)" },
];

export function AnalyticsCharts({ weekly, snapshots, budgetOn = false }: Pick<Analytics, "weekly" | "snapshots"> & { budgetOn?: boolean }) {
  const w = weekly.map((x) => ({
    ...x,
    label: x.week.slice(5),
    independentPct: x.independentRate == null ? null : Math.round(x.independentRate * 100),
    adherencePct: x.adherence == null ? null : Math.round(x.adherence * 100),
  }));
  const snaps = snapshots.map((s) => ({ label: s.date.slice(5), due: s.dueCount, overdue: s.overdueCount, ...s.mastery }));
  const pct = (v: number) => `${v}%`;
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <BarSeries
        title="Sessions per week"
        data={w}
        stacked
        series={[
          { key: "newQuestions", name: "New questions", color: "var(--series-1)" },
          { key: "reviews", name: "Reviews", color: "var(--series-2)" },
        ]}
      />
      <BarSeries
        title="Study time per week (min)"
        data={w}
        series={
          budgetOn
            ? [
                { key: "studyMinutes", name: "Minutes", color: "var(--series-1)" },
                { key: "budgetMinutes", name: "Budget", color: "var(--series-2)" },
              ]
            : [{ key: "studyMinutes", name: "Minutes", color: "var(--series-1)" }]
        }
        note={
          budgetOn
            ? "Time spent in sessions vs. the week's planned minutes."
            : "Time spent in sessions."
        }
      />
      <LineSeries
        title="Median time to first Accepted, new questions (min)"
        data={w}
        series={[{ key: "medianFirstAcceptedMin", name: "Median minutes", color: "var(--series-1)" }]}
        note="Only sessions where an Accepted submission was captured."
      />
      <LineSeries title="Independent solve rate" data={w} series={[{ key: "independentPct", name: "Independent", color: "var(--series-1)" }]} yDomain={[0, 100]} yFormat={pct} note="Share of sessions rated Easy or Independent." />
      <LineSeries title="Plan adherence" data={w} series={[{ key: "adherencePct", name: "Completed / assigned", color: "var(--series-1)" }]} yDomain={[0, 100]} yFormat={pct} note="Share of the new questions and weekly reviews planned for past days that you finished." />
      <BarSeries
        title={budgetOn ? "New questions vs. weekly maximum" : "Weekly new-question target"}
        data={w}
        series={[
          { key: "newDone", name: "Done", color: "var(--series-1)" },
          { key: "newTarget", name: budgetOn ? "Maximum" : "Target", color: "var(--series-2)" },
        ]}
        note={
          budgetOn
            ? "New questions finished vs. the most the plan allows. Review-heavy weeks take fewer on purpose."
            : "New questions finished vs. the weekly target."
        }
      />
      {snaps.length ? (
        <LineSeries
          title="Review backlog"
          data={snaps}
          series={[
            { key: "due", name: "Due", color: "var(--series-1)" },
            { key: "overdue", name: "Overdue", color: "var(--series-3)" },
          ]}
        />
      ) : null}
      {snaps.length ? <BarSeries title="Mastery progression (practiced problems)" data={snaps} stacked series={MASTERY_SERIES} /> : null}
    </div>
  );
}
