"use client";

import { Check, Play, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { hideGettingStartedAction, startOneNowAction } from "@/lib/actions";
import { Button, Card } from "./ui";

/** "Start one now" / "Start another": one new question into today (see docs/SCHEDULING.md). */
export function StartOneNowButton({ again = false, variant = "primary" }: { again?: boolean; variant?: "primary" | "secondary" | "ghost" }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant={variant}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await startOneNowAction();
            if (!r.ok) setError(r.error ?? "Couldn't start one");
          })
        }
      >
        <Play /> {again ? "Start another" : "Start one now"}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-bad">
          {error}
        </span>
      ) : null}
    </span>
  );
}

export interface GettingStartedSteps {
  list: boolean;
  plan: boolean;
  firstQuestion: boolean;
  extension: boolean;
}

/** The getting-started checklist at the top of Today. Steps tick off from real data; Hide is remembered. */
export function GettingStarted({ steps, firstQuestionAction }: { steps: GettingStartedSteps; firstQuestionAction: React.ReactNode }) {
  const [pending, start] = useTransition();
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (hidden) return null;
  const rows: { done: boolean; title: string; hint?: string; action?: React.ReactNode }[] = [
    { done: steps.list, title: "Choose a question list" },
    { done: steps.plan, title: "Set up your plan" },
    { done: steps.firstQuestion, title: "Do your first question", hint: "Solve it on LeetCode, then tell the app how it went.", action: firstQuestionAction },
    {
      done: steps.extension,
      title: "Connect the browser extension (optional)",
      hint: "Saves your code and time automatically.",
      action: (
        <Link href="/settings#extension" className="text-xs text-link hover:underline">
          How to connect →
        </Link>
      ),
    },
  ];
  const done = rows.filter((r) => r.done).length;
  return (
    <Card className="px-4 py-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          Getting started <span className="font-normal text-muted">· {done} of {rows.length} done</span>
        </h2>
        <span className="flex items-center gap-2">
          {error ? (
            <span role="alert" className="text-xs text-bad">
              {error}
            </span>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await hideGettingStartedAction();
                if (r.ok) setHidden(true);
                else setError(r.error ?? "Couldn't hide it");
              })
            }
          >
            <X /> Hide
          </Button>
        </span>
      </div>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.title} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${r.done ? "border-good bg-good text-white" : "border-border-strong"}`} aria-hidden>
              {r.done ? <Check className="size-3" strokeWidth={3} /> : null}
            </span>
            <span className={`min-w-0 flex-1 ${r.done ? "text-muted line-through" : ""}`}>
              {r.title}
              <span className="sr-only">{r.done ? " (done)" : " (not done yet)"}</span>
              {!r.done && r.hint ? <span className="block text-xs text-muted no-underline">{r.hint}</span> : null}
            </span>
            {!r.done && r.action ? <span className="ml-auto">{r.action}</span> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
