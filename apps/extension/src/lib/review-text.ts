/**
 * The "Copy for review" text: the problem, the last submitted or run code with its result,
 * and the user's notes and complexity, laid out to paste into an AI chat. Empty parts are left out.
 */
import type { ProblemHint } from "@lcc/shared";
import { problemUrl } from "@lcc/shared/leetcode";

export interface ReviewInput {
  problem: Pick<ProblemHint, "slug" | "title" | "frontendId">;
  /** The last Submit or Run that kept its code, with its verdict if known. */
  code?: { code: string; lang: string | null; kind: "submit" | "run"; verdict?: string | null; totalCorrect?: number | null; totalTestcases?: number | null } | null;
  notes?: string;
  timeComplexity?: string;
  spaceComplexity?: string;
}

/** LeetCode language ids → code-fence names that chat apps highlight. */
const FENCE: Record<string, string> = { python3: "python", python: "python", golang: "go", csharp: "csharp", cpp: "cpp", javascript: "javascript", typescript: "typescript" };

function resultLine(c: NonNullable<ReviewInput["code"]>): string | null {
  const v = c.verdict && c.verdict !== "Pending" && c.verdict !== "Unknown" ? c.verdict : null;
  const tests = c.totalCorrect != null && c.totalTestcases ? `${c.totalCorrect}/${c.totalTestcases} test cases passed` : null;
  if (!v && !tests) return null;
  const what = c.kind === "run" ? "last Run" : "last submission";
  return `Result: ${[v, tests].filter(Boolean).join(", ")} (${what})`;
}

export function reviewText(x: ReviewInput): string {
  const name = `${x.problem.frontendId ? `${x.problem.frontendId}. ` : ""}${x.problem.title ?? x.problem.slug}`;
  const parts: string[] = [`Problem: ${name} (${problemUrl(x.problem.slug)})`];
  const c = x.code;
  if (c?.code.trim()) {
    const result = resultLine(c);
    if (result) parts[0] += `\n${result}`;
    const lang = c.lang ?? "";
    // Longer than any run of backticks in the code, so the block can't close early.
    const fence = "`".repeat(Math.max(3, ...(c.code.match(/`+/g) ?? []).map((r) => r.length + 1)));
    parts.push(`Code${lang ? ` (${lang})` : ""}:\n${fence}${FENCE[lang] ?? lang}\n${c.code.replace(/\s+$/, "")}\n${fence}`);
  }
  if (x.notes?.trim()) parts.push(`My notes:\n${x.notes.trim()}`);
  const cx = [x.timeComplexity?.trim() ? `Time complexity: ${x.timeComplexity.trim()}` : "", x.spaceComplexity?.trim() ? `Space complexity: ${x.spaceComplexity.trim()}` : ""].filter(Boolean);
  if (cx.length) parts.push(cx.join("\n"));
  return `${parts.join("\n\n")}\n`;
}
