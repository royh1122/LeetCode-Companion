import { describe, expect, it } from "vitest";
import { spreadOrder, topicFamily } from "../src";

/** Small seeded random (mulberry32) so orders are repeatable. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const items = (spec: Record<string, number>) =>
  Object.entries(spec).flatMap(([topic, n]) => Array.from({ length: n }, (_, i) => ({ id: `${topic}${i}`, topic })));
const topicOf = (id: string) => id.replace(/\d+$/, "");
const repeats = (ids: string[]) => ids.slice(1).filter((id, i) => topicOf(id) === topicOf(ids[i]!)).length;

describe("topicFamily", () => {
  it("groups related sections", () => {
    for (const t of ["Binary Tree General", "Binary Tree BFS", "Binary Search Tree", "Binary Tree - DFS", "Trees"]) expect(topicFamily(t)).toBe("trees");
    for (const t of ["Graph General", "Graph BFS", "Graphs - DFS", "Graphs"]) expect(topicFamily(t)).toBe("graphs");
    for (const t of ["1D DP", "Multidimensional DP", "DP - 1D", "Dynamic Programming"]) expect(topicFamily(t)).toBe("dp");
  });
  it("keeps other sections apart and normalises them", () => {
    expect(topicFamily("Binary Search")).toBe("binary search");
    expect(topicFamily("Trie")).toBe("trie");
    expect(topicFamily("Array / String")).toBe("array string");
    expect(topicFamily("Kadane's Algorithm")).toBe("kadane s algorithm");
    expect(topicFamily("  ")).toBeNull();
    expect(topicFamily(null)).toBeNull();
    expect(topicFamily(undefined)).toBeNull();
  });
});

describe("spreadOrder", () => {
  // Top Interview 150's sections, as families, minus a few shared with LeetCode 75.
  const top150 = { arr: 22, tp: 4, sw: 3, matrix: 5, hash: 8, intervals: 4, stack: 5, ll: 10, trees: 19, graphs: 8, trie: 3, bt: 6, dc: 4, kadane: 2, bs: 6, heap: 4, bits: 5, math: 6, dp: 12 };

  it("keeps every item exactly once", () => {
    const input = items(top150);
    const out = spreadOrder(input, { random: seeded(1) });
    expect(out).toHaveLength(input.length);
    expect(new Set(out).size).toBe(input.length);
  });

  it("never puts the same topic twice in a row when that is possible", () => {
    for (let seed = 1; seed <= 200; seed++) {
      expect(repeats(spreadOrder(items(top150), { random: seeded(seed) }))).toBe(0);
      expect(repeats(spreadOrder(items({ A: 2, B: 1, C: 1 }), { random: seeded(seed) }))).toBe(0);
      expect(repeats(spreadOrder(items({ A: 3, B: 2 }), { random: seeded(seed) }))).toBe(0);
      expect(repeats(spreadOrder(items({ A: 5, B: 3, C: 2 }), { random: seeded(seed) }))).toBe(0);
    }
  });

  it("starts on a different topic from the one before the block", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const out = spreadOrder(items({ A: 2, B: 2 }), { before: "A", random: seeded(seed) });
      expect(topicOf(out[0]!)).toBe("B");
      expect(repeats(out)).toBe(0);
    }
  });

  it("does its best when repeats can't be avoided", () => {
    const out = spreadOrder(items({ A: 5, B: 1 }), { random: seeded(3) });
    expect(out).toHaveLength(6);
    // A B A then A A A: the fewest repeats possible is 3.
    expect(repeats(out)).toBe(3);
  });

  it("items without a topic never clash", () => {
    const input = [...Array.from({ length: 4 }, (_, i) => ({ id: `n${i}`, topic: null })), { id: "A0", topic: "A" }];
    for (let seed = 1; seed <= 50; seed++) expect(spreadOrder(input, { random: seeded(seed) })).toHaveLength(5);
  });

  it("is random but repeatable", () => {
    const a = spreadOrder(items(top150), { random: seeded(7) });
    expect(spreadOrder(items(top150), { random: seeded(7) })).toEqual(a);
    expect(spreadOrder(items(top150), { random: seeded(8) })).not.toEqual(a);
  });

  it("stays fast on a large list, with or without headings", () => {
    const t0 = performance.now();
    const plain = spreadOrder(Array.from({ length: 3000 }, (_, i) => ({ id: i, topic: null })), { random: seeded(1) });
    const big = spreadOrder(items({ A: 1000, B: 1000, C: 1000 }), { random: seeded(2) });
    expect(plain).toHaveLength(3000);
    expect(repeats(big)).toBe(0);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it("handles an empty list", () => {
    expect(spreadOrder([], {})).toEqual([]);
  });
});
