"use client";

import { Clock } from "lucide-react";
import { useState, useTransition } from "react";
import { addDays, formatLocalDate } from "@lcc/shared";
import { postponeReviewAction, pullEarlyReviewsAction, pullMoreReviewsAction } from "@/lib/actions";
import { Button } from "./ui";
import { offerUndo } from "./undo-toast";

export function PostponeButtons({ problemId, today }: { problemId: number; today: string }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-0.5">
      <Clock className="mr-1 size-3.5 text-subtle" aria-hidden />
      {[1, 3, 7].map((n) => (
        <Button
          key={n}
          size="sm"
          variant="ghost"
          disabled={pending}
          aria-label={`Postpone ${n} day${n > 1 ? "s" : ""}`}
          onClick={() =>
            start(async () => {
              const r = await postponeReviewAction(problemId, addDays(today, n));
              if (!r.ok) return setErr(r.error);
              offerUndo(r.data.undo, `Review postponed to ${formatLocalDate(addDays(today, n))}.`);
            })
          }
        >
          +{n}d
        </Button>
      ))}
      {err ? <span className="text-[11px] text-bad">{err}</span> : null}
    </span>
  );
}

export function PullMore({ available }: { available: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (!available) return null;
  return (
    <span className="flex items-center gap-2">
      {msg ? <span className="text-xs text-muted">{msg}</span> : null}
      {[...new Set([3, 5].map((n) => Math.min(n, available)))].map((n) => (
        <Button
          key={n}
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await pullMoreReviewsAction(n);
              setMsg(r.ok ? `Added ${r.data} to today` : r.error);
            })
          }
        >
          Pull {n} into today
        </Button>
      ))}
    </span>
  );
}

/** Do reviews due in the next 2 days today (when you know a busy day is coming). */
export function PullEarly({ available }: { available: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (!available) return null;
  // The server takes at most 50 at a time (pullEarlyReviewsAction).
  const n = Math.min(available, 50);
  return (
    <span className="flex items-center gap-2">
      {msg ? <span className="text-xs text-muted">{msg}</span> : null}
      <Button
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await pullEarlyReviewsAction(n);
            setMsg(r.ok ? `Added ${r.data} to today` : r.error);
          })
        }
      >
        Do {n} early
      </Button>
    </span>
  );
}
