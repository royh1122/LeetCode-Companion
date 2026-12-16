import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Session } from "@lcc/db";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function pct(x: number | null | undefined) {
  return x == null ? "—" : `${(x * 100).toFixed(0)}%`;
}

export function relativeTime(ms: number | null | undefined) {
  if (ms == null) return "never";
  const diff = Date.now() - ms;
  const abs = Math.abs(diff);
  const m = Math.round(abs / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return diff > 0 ? `${m}m ago` : `in ${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return diff > 0 ? `${h}h ago` : `in ${h}h`;
  const d = Math.round(h / 24);
  if (d < 60) return diff > 0 ? `${d}d ago` : `in ${d}d`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(ms: number | null | undefined, timeZone?: string) {
  if (ms == null) return "—";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone }).format(ms);
}

/** A session's editable fields, as EditSessionForm takes them. */
export function editSessionProps(s: Session) {
  return {
    id: s.id,
    notes: s.notes ?? "",
    struggles: s.struggles ?? "",
    mistakes: s.mistakes ?? "",
    takeaway: s.takeaway ?? "",
    timeComplexity: s.timeComplexity ?? "",
    spaceComplexity: s.spaceComplexity ?? "",
    durationMin: s.durationOverrideMs != null ? Math.round(s.durationOverrideMs / 60_000) : null,
    outcome: s.outcome,
    hintsUsed: s.hintsUsed,
    difficultyRating: s.difficultyRating,
  };
}
