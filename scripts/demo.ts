/**
 * Generates a realistic 5-week practice history in a SEPARATE data directory so
 * you can explore the dashboard without touching your real data:
 *   npm run demo            (writes data/demo, then: npm run dev:demo)
 * It drives the same services the app uses (scheduler, sessions, submissions).
 */
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.env.LCC_DATA_DIR ?? "data/demo");
if (path.basename(dir) !== "demo") throw new Error("Refusing to write demo data outside a *demo* directory");
fs.rmSync(dir, { recursive: true, force: true });
process.env.LCC_DATA_DIR = dir;
delete process.env.LCC_DB_PATH; // would otherwise name the database file outside the demo folder

async function main() {
  const db = await import("@lcc/db");
  const { addDays, localDateBounds, startOfWeek, toLocalDate } = await import("@lcc/shared");
  const content = await import("./demo-content");
  const d = db.openDb();
  // The bundled Tech Interview Handbook list (MIT), so the demo shows real question titles; topic tags are added from demo-content.
  const lists = db.builtInLists().map(({ list }) => ({
    ...list,
    planSubGroups: list.planSubGroups.map((g) => ({
      ...g,
      questions: g.questions.map((q) => ({ ...q, topicTags: (content.TOPICS[q.titleSlug] ?? []).map((name) => ({ name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") })) })),
    })),
  }));
  db.importStudyLists(d, lists);
  const tz = db.getAppSettings(d).timeZone;
  const today = toLocalDate(Date.now(), tz);
  const start = addDays(startOfWeek(today), -35);
  db.createPlan(d, { name: "Interview prep", startDate: start, timeZone: tz, settings: { newPerWeekday: [0, 2, 2, 2, 2, 2, 0] } }, localDateBounds(start, tz).start + 8 * 3_600_000);

  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(xs: T[], ws: number[]) => {
    let r = rnd() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < xs.length; i++) if ((r -= ws[i]!) <= 0) return xs[i]!;
    return xs[xs.length - 1]!;
  };
  const at = (date: string, h: number, m = 0) => localDateBounds(date, tz).start + h * 3_600_000 + m * 60_000;
  const topicOf = (slug: string) => content.TOPICS[slug]?.[0] ?? "Array";
  const noteFor = (slug: string) => {
    if (content.INSIGHTS[slug]) return content.INSIGHTS[slug]!;
    const bank = content.NOTES[topicOf(slug)] ?? content.NOTES.Array!;
    return bank[Math.floor(rnd() * bank.length)]!;
  };
  let subId = 700000000;

  for (let day = 0; day < 35; day++) {
    const date = addDays(start, day);
    if (rnd() < 0.08) continue; // missed day
    const view = db.getTodayView(d, at(date, 8));
    const items = [...view.sections.newQuestions, ...view.sections.mandatory, ...view.sections.srs].filter((i) => i.assignment.status === "pending");
    let minute = 0;
    for (const it of items) {
      if (rnd() < 0.1) continue; // leave some unfinished (carry-over)
      const t0 = at(date, 18, minute);
      const { session } = db.startSession(d, { problemId: it.problem.id, assignmentId: it.assignment.id, origin: "dashboard", startedAt: t0 }, t0);
      const review = it.assignment.type !== "new";
      const skill = review ? 0.75 : 0.45;
      const outcome = pick(["easy", "independent", "struggled", "hints", "failed"] as const, review ? [3, 5, 2, 1, 0.3] : [1, 3, 3, 2, 0.6]);
      const dur = Math.round((review ? 9 : 22) * (0.6 + rnd()) * (outcome === "easy" ? 0.6 : outcome === "failed" ? 1.5 : 1));
      const attempts = outcome === "failed" ? 2 : outcome === "easy" ? 1 : 1 + Math.floor(rnd() * (2 / skill));
      for (let k = 0; k < attempts; k++) {
        const last = k === attempts - 1;
        const verdict = last && outcome !== "failed" ? "Accepted" : pick(["Wrong Answer", "Time Limit Exceeded", "Runtime Error"] as const, [5, 2, 1]);
        const at2 = t0 + Math.round(((k + 1) / attempts) * dur * 60_000);
        const real = content.SOLUTIONS[it.problem.slug];
        const code = real ? (verdict === "Accepted" ? real.right : real.wrong) : content.stubSolution(it.problem.slug, k + 1);
        const { submission } = db.recordSubmission(d, { problemId: it.problem.id, claimedSessionId: session.id, kind: "submit", platformSubmissionId: String(subId++), lang: "python3", code, submittedAt: at2, captureSource: "extension_network" });
        db.applyJudgeResult(d, { problemId: it.problem.id, claimedSessionId: session.id, kind: "submit", platformSubmissionId: submission.platformSubmissionId!, verdict, statusCode: verdict === "Accepted" ? 10 : 11, runtime: verdict === "Accepted" ? `${1 + Math.floor(rnd() * 60)} ms` : null, memory: "17.4 MB", totalCorrect: verdict === "Accepted" ? 50 : 20, totalTestcases: 50, lang: "python3", judgedAt: at2 + 2000 });
      }
      db.recordActivity(d, session.id, Math.round(dur * 60_000 * 0.85), t0 + dur * 60_000);
      db.finishSession(
        d,
        session.id,
        {
          outcome,
          hintsUsed: outcome === "hints",
          notes: rnd() < 0.7 ? noteFor(it.problem.slug) : null,
          mistakes: outcome !== "easy" && rnd() < 0.5 ? content.MISTAKES[Math.floor(rnd() * content.MISTAKES.length)] : null,
        },
        t0 + dur * 60_000 + 30_000,
      );
      if (!review && (content.SOLUTIONS[it.problem.slug] || rnd() < 0.4)) {
        const [timeComplexity, spaceComplexity] = content.complexity(topicOf(it.problem.slug));
        db.saveNotes(d, it.problem.id, { insight: noteFor(it.problem.slug), timeComplexity, spaceComplexity });
      }
      minute += dur + 3;
    }
  }
  db.updateAppSettings(d, { gettingStartedHidden: true }); // a demo user has long finished setting up
  db.getTodayView(d); // materialize today
  console.log(`Demo data written to ${dir}. Start it with: npm run dev:demo`);
  d.$client.close();
}

void main();
