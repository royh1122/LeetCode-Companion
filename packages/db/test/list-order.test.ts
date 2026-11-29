import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { topicFamily } from "@lcc/scheduler";
import {
  createPlan,
  enqueueProblem,
  exportAll,
  getPlan,
  getQueue,
  getTodayView,
  importAll,
  importStudyLists,
  pendingQueue,
  reshuffleList,
  sampleLists,
  schema,
  skipDay,
  updatePlanSettings,
} from "../src";
import { at, freshDb, TZ } from "./helpers";

const MON = "2026-11-09";
type DB = ReturnType<typeof freshDb>;

/** Topic family of each problem in a list, by problem id. */
function topics(db: DB, slug: string) {
  const list = db.select().from(schema.studyLists).where(eq(schema.studyLists.slug, slug)).get()!;
  const rows = db.select().from(schema.studyListProblems).where(eq(schema.studyListProblems.listId, list.id)).all();
  return new Map(rows.map((r) => [r.problemId, topicFamily(r.groupName)]));
}

/** The list's rows in queue order, with status and position. */
function listRows(db: DB, planId: number, slug: string) {
  return getQueue(db, planId).filter((q) => q.listSlug === slug && !q.addedManually);
}

const repeats = (ids: number[], t: Map<number, string | null>) => ids.slice(1).filter((id, i) => t.get(id) === t.get(ids[i]!)).length;

/** List B first, so its questions are the ones a day takes. */
function planB(db: DB, listOrder: Record<string, "original" | "spread"> = {}) {
  return createPlan(db, { startDate: MON, timeZone: TZ, settings: { listSlugs: ["sample-b", "sample-a"], listOrder } }, at(MON, 8));
}

describe("per-list question order", () => {
  it("a new plan keeps the lists' own order", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    expect(plan.settings.listOrder).toEqual({});
    const ids = getQueue(db, plan.id).map((q) => q.problemId);
    const want = [...sampleLists()[0]!.planSubGroups, ...sampleLists()[1]!.planSubGroups].flatMap((g) => g.questions.map((q) => q.titleSlug));
    expect(getQueue(db, plan.id).map((q) => q.slug)).toEqual([...new Set(want)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("spreading a list moves only that list's waiting questions, within the places they held", () => {
    const db = freshDb();
    const plan = createPlan(db, { startDate: MON, timeZone: TZ }, at(MON, 8));
    getTodayView(db, at(MON, 9)); // Monday takes 5 of list A
    const manual = db.select().from(schema.problems).where(eq(schema.problems.slug, "sample-problem-200")).get()!;
    enqueueProblem(db, plan.id, manual.id, "front");
    const before = getQueue(db, plan.id);
    const bBefore = before.filter((q) => q.listSlug === "sample-b" && q.status === "pending" && !q.addedManually);

    updatePlanSettings(db, plan.id, { listOrder: { "sample-b": "spread" } });

    const after = getQueue(db, plan.id);
    const pos = (rows: typeof after) => new Map(rows.map((q) => [q.problemId, q.position]));
    const a = pos(after);
    // Everything that isn't a waiting list-B question kept its exact place.
    for (const q of before) if (!bBefore.some((b) => b.problemId === q.problemId)) expect(a.get(q.problemId)).toBe(q.position);
    // List B's questions hold the same places, in a new order with no topic back to back.
    const bAfter = after.filter((q) => bBefore.some((b) => b.problemId === q.problemId));
    expect(bAfter.map((q) => q.position).sort((x, y) => x - y)).toEqual(bBefore.map((q) => q.position).sort((x, y) => x - y));
    expect(bAfter.map((q) => q.problemId)).not.toEqual(bBefore.map((q) => q.problemId));
    expect(repeats(bAfter.map((q) => q.problemId), topics(db, "sample-b"))).toBe(0);
    expect(getPlan(db, plan.id)!.settings.listOrder).toEqual({ "sample-b": "spread" });
  });

  it("the first spread question differs from the last one you got from that list", () => {
    for (let run = 0; run < 6; run++) {
      const db = freshDb();
      const plan = planB(db);
      getTodayView(db, at(MON, 9)); // 5 of list B assigned
      const assigned = listRows(db, plan.id, "sample-b").filter((q) => q.status === "assigned");
      expect(assigned).toHaveLength(5);
      updatePlanSettings(db, plan.id, { listOrder: { "sample-b": "spread" } });
      const t = topics(db, "sample-b");
      const firstPending = listRows(db, plan.id, "sample-b").find((q) => q.status === "pending")!;
      expect(t.get(firstPending.problemId)).not.toBe(t.get(assigned[4]!.problemId));
    }
  }, 30_000);

  it("switching back to original restores the list's order in the same places", () => {
    const db = freshDb();
    const plan = planB(db);
    const original = getQueue(db, plan.id).map((q) => [q.problemId, q.position]);
    updatePlanSettings(db, plan.id, { listOrder: { "sample-b": "spread" } });
    updatePlanSettings(db, plan.id, { listOrder: { "sample-b": "original" } });
    expect(getQueue(db, plan.id).map((q) => [q.problemId, q.position])).toEqual(original);
  });

  it("a save that names one list's order leaves other lists' orders alone (e.g. from a stale tab)", () => {
    const db = freshDb();
    const plan = planB(db, { "sample-b": "spread" });
    const order = getQueue(db, plan.id).map((q) => q.problemId);
    updatePlanSettings(db, plan.id, { listOrder: { "sample-a": "original" } });
    expect(getPlan(db, plan.id)!.settings.listOrder).toEqual({ "sample-b": "spread", "sample-a": "original" });
    expect(getQueue(db, plan.id).map((q) => q.problemId)).toEqual(order);
  });

  it("changing a list's order and excluding it in the same save still rearranges its waiting questions", () => {
    const db = freshDb();
    const plan = planB(db, { "sample-b": "spread" });
    updatePlanSettings(db, plan.id, { listSlugs: ["sample-a"], listOrder: { "sample-b": "original" } });
    const ids = listRows(db, plan.id, "sample-b").map((q) => q.problemId);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
  });

  it("an unrelated save leaves the order setting and the queue alone", () => {
    const db = freshDb();
    const plan = planB(db, { "sample-b": "spread" });
    const order = getQueue(db, plan.id).map((q) => q.problemId);
    updatePlanSettings(db, plan.id, { name: "Renamed", srsDailyCap: 4 });
    expect(getPlan(db, plan.id)!.settings.listOrder).toEqual({ "sample-b": "spread" });
    expect(getQueue(db, plan.id).map((q) => q.problemId)).toEqual(order);
  });

  it("a plan created with a spread list starts spread, and Monday takes from that order", () => {
    const db = freshDb();
    const plan = planB(db, { "sample-b": "spread" });
    const rows = listRows(db, plan.id, "sample-b");
    expect(repeats(rows.map((q) => q.problemId), topics(db, "sample-b"))).toBe(0);
    const v = getTodayView(db, at(MON, 9));
    expect(v.sections.newQuestions.map((n) => n.problem.id)).toEqual(rows.slice(0, 5).map((q) => q.problemId));
  });

  it("reshuffle gives a new spread order; an original list can't be reshuffled", () => {
    const db = freshDb();
    const plan = planB(db, { "sample-b": "spread" });
    const first = listRows(db, plan.id, "sample-b").map((q) => q.problemId);
    reshuffleList(db, plan.id, "sample-b");
    const second = listRows(db, plan.id, "sample-b").map((q) => q.problemId);
    expect(second).not.toEqual(first);
    expect([...second].sort()).toEqual([...first].sort());
    expect(repeats(second, topics(db, "sample-b"))).toBe(0);
    expect(() => reshuffleList(db, plan.id, "sample-a")).toThrow(/spread/i);
  });

  it("questions added to a spread list later are spread too", () => {
    const db = freshDb();
    const lists = sampleLists();
    const b = lists[1]!;
    // In list order these would come as tree, tree, tree, heap, heap, heap.
    const extra = [
      { name: "Trees", questions: Array.from({ length: 3 }, (_, i) => ({ titleSlug: `extra-tree-${i}` })) },
      { name: "Heap", questions: Array.from({ length: 3 }, (_, i) => ({ titleSlug: `extra-heap-${i}` })) },
    ];
    const plan = planB(db, { "sample-b": "spread" });
    const before = listRows(db, plan.id, "sample-b").map((q) => q.problemId);
    importStudyLists(db, [{ ...b, planSubGroups: [...b.planSubGroups, ...extra] }]);
    updatePlanSettings(db, plan.id, {}); // what the import action does: rebuild the queue
    const rows = listRows(db, plan.id, "sample-b");
    expect(rows.slice(0, before.length).map((q) => q.problemId)).toEqual(before);
    const added = rows.slice(before.length);
    expect(added).toHaveLength(6);
    const t = topics(db, "sample-b");
    expect(repeats([before[before.length - 1]!, ...added.map((q) => q.problemId)], t)).toBe(0);
  });

  it("a waiting question that left its list keeps its place", () => {
    const db = freshDb();
    const plan = planB(db);
    const b = sampleLists()[1]!;
    const gone = b.planSubGroups[3]!.questions[0]!.titleSlug;
    importStudyLists(db, [{ ...b, planSubGroups: b.planSubGroups.map((g) => ({ ...g, questions: g.questions.filter((q) => q.titleSlug !== gone) })) }]);
    const at0 = getQueue(db, plan.id).find((q) => q.slug === gone)!;
    updatePlanSettings(db, plan.id, { listOrder: { "sample-b": "spread" } });
    expect(getQueue(db, plan.id).find((q) => q.slug === gone)!.position).toBe(at0.position);
  });

  it("questions Skip day put back are rearranged with the rest", () => {
    const db = freshDb();
    const plan = planB(db);
    getTodayView(db, at(MON, 9));
    const returned = listRows(db, plan.id, "sample-b").filter((q) => q.status === "assigned").map((q) => q.problemId);
    skipDay(db, plan.id, MON);
    expect(listRows(db, plan.id, "sample-b").slice(0, 5).map((q) => q.problemId)).toEqual(returned);
    updatePlanSettings(db, plan.id, { listOrder: { "sample-b": "spread" } });
    const rows = listRows(db, plan.id, "sample-b");
    expect(rows.every((q) => q.status === "pending")).toBe(true);
    expect(rows.slice(0, 5).map((q) => q.problemId)).not.toEqual(returned);
    expect(repeats(rows.map((q) => q.problemId), topics(db, "sample-b"))).toBe(0);
  });

  it("export and import keep the setting and the order", () => {
    const db = freshDb();
    const plan = planB(db, { "sample-b": "spread" });
    const order = getQueue(db, plan.id).map((q) => q.slug);
    const target = freshDb({ seed: false });
    importAll(target, JSON.parse(JSON.stringify(exportAll(db))));
    const p = target.select().from(schema.studyPlans).orderBy(asc(schema.studyPlans.id)).all().at(-1)!;
    expect(getPlan(target, p.id)!.settings.listOrder).toEqual({ "sample-b": "spread" });
    expect(getQueue(target, p.id).map((q) => q.slug)).toEqual(order);
    expect(pendingQueue(target, p.id).length).toBe(pendingQueue(db, plan.id).length);
  });
});
