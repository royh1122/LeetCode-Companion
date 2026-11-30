"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { describeSetup, planSettingsFromSetup, type SetupChoice, type SetupPace, WEEKDAY_SHORT } from "@lcc/shared";
import { createPlanAction } from "@/lib/actions";
import { Button, Input } from "./ui";

const PACES: { kind: SetupPace["kind"]; title: string; hint: string }[] = [
  { kind: "light", title: "Light", hint: "2 new questions a day · about 45 min" },
  { kind: "steady", title: "Steady", hint: "3 new questions a day · about 1 hour" },
  { kind: "intense", title: "Intense", hint: "5 new questions a day · about 1.5 hours" },
  { kind: "minutes", title: "By minutes", hint: "I'll choose minutes per day; the app fills each day to fit" },
];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** One selectable card: a native radio or checkbox inside its label (keyboard and screen readers work as usual). */
function Choice({ type, name, checked, onChange, title, hint }: { type: "radio" | "checkbox"; name: string; checked: boolean; onChange: () => void; title: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-transparent bg-fill px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
      <input type={type} name={name} checked={checked} onChange={onChange} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)] focus-visible:outline-none" />
      <span>
        <span className="font-medium">{title}</span>
        {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

/**
 * Guided plan setup: time, study days, weekly review and question order, in plain words.
 * The choices only fill in ordinary plan settings; Study plan shows the numbers afterwards.
 */
export function SetupPlanForm({ today, lists }: { today: string; lists: { slug: string; name: string; count: number }[] }) {
  const router = useRouter();
  const id = useId();
  const [pace, setPace] = useState<SetupPace["kind"]>("steady");
  const [minutes, setMinutes] = useState(60);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [weeklyReview, setWeeklyReview] = useState(true);
  const [mixed, setMixed] = useState(false);
  const [order, setOrder] = useState(lists.map((l) => l.slug));
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const choice: SetupChoice = {
    pace: pace === "minutes" ? { kind: "minutes", minutes } : { kind: pace },
    studyDays: days,
    weeklyReview,
    mixedTopics: mixed,
    listSlugs: order,
  };
  const minutesOk = pace !== "minutes" || (minutes >= 15 && minutes <= 600);
  const ready = days.length > 0 && minutesOk;
  const toggleDay = (d: number) => setDays((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d]));
  const moveUp = (i: number) => setOrder((o) => (i <= 0 ? o : [...o.slice(0, i - 1), o[i]!, o[i - 1]!, ...o.slice(i + 1)]));

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        start(async () => {
          setError(null);
          const r = await createPlanAction({ startDate: today, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, settings: planSettingsFromSetup(choice) });
          if (!r.ok) setError(r.error);
          else router.refresh();
        });
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">1. How much time do you have?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {PACES.map((p) => (
            <Choice key={p.kind} type="radio" name={`${id}-pace`} checked={pace === p.kind} onChange={() => setPace(p.kind)} title={p.title} hint={p.hint} />
          ))}
        </div>
        {pace === "minutes" ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor={`${id}-minutes`}>Minutes per day</label>
            <Input id={`${id}-minutes`} type="number" min={15} max={600} step={1} value={minutes} onChange={(e) => setMinutes(Math.round(Number(e.target.value) || 0))} className="w-24" />
            {!minutesOk ? <span className="text-xs text-bad">Between 15 and 600.</span> : null}
          </div>
        ) : null}
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">2. Which days do you study?</legend>
        <div className="flex flex-wrap gap-2">
          {WEEK.map((d) => (
            <label key={d} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-transparent bg-fill px-2.5 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
              <input type="checkbox" checked={days.includes(d)} onChange={() => toggleDay(d)} className="size-4 accent-[var(--accent)] focus-visible:outline-none" />
              {WEEKDAY_SHORT[d]}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-muted">{days.length ? "New questions come on these days. Reviews that are due show up every day." : "Pick at least one day."}</p>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">3. Review the week&apos;s questions together at the weekend?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <Choice type="radio" name={`${id}-weekly`} checked={weeklyReview} onChange={() => setWeeklyReview(true)} title="Yes, at the weekend" hint="Go over the week's new questions together" />
          <Choice type="radio" name={`${id}-weekly`} checked={!weeklyReview} onChange={() => setWeeklyReview(false)} title="No, just when each one is due" hint="Each question comes back on its own schedule" />
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">4. Question order</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <Choice type="radio" name={`${id}-order`} checked={!mixed} onChange={() => setMixed(false)} title="One topic at a time" hint="Good when you're learning a topic" />
          <Choice type="radio" name={`${id}-order`} checked={mixed} onChange={() => setMixed(true)} title="Mixed topics" hint="The order won't hint at the technique" />
        </div>
      </fieldset>

      {lists.length > 1 ? (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Lists, in the order you&apos;ll study them</legend>
          <ol className="space-y-1">
            {order.map((slug, i) => {
              const l = lists.find((x) => x.slug === slug)!;
              return (
                <li key={slug} className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5 text-sm">
                  <span>
                    {i + 1}. {l.name} <span className="text-xs text-subtle">({l.count})</span>
                  </span>
                  {i > 0 ? (
                    <Button size="sm" variant="ghost" onClick={() => moveUp(i)}>
                      Move up
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <p className="mt-1.5 text-xs text-muted">A question in several lists comes once, at its first place.</p>
        </fieldset>
      ) : null}

      <p className="rounded-md bg-surface-2 px-3 py-2 text-sm" aria-live="polite">
        {ready ? describeSetup(choice, today) : "Pick at least one study day to see your plan."}
      </p>
      <p className="text-xs text-subtle">You can change any of this later under Study plan.</p>
      {error ? <p className="text-xs text-bad">{error}</p> : null}
      <Button type="submit" variant="primary" disabled={pending || !ready}>
        Start my plan
      </Button>
    </form>
  );
}
