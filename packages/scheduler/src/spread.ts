/**
 * "Spread topics apart" ordering for a list's queue (docs/SCHEDULING.md, Plan queue).
 * Pure: the database layer supplies the items and writes the order back.
 */

/** Related list sections that count as one topic. */
const FAMILIES: [RegExp, string][] = [
  [/\btrees?\b/, "trees"],
  [/\bgraphs?\b/, "graphs"],
  [/\bdp\b|dynamic programming/, "dp"],
];

/** A list section heading's topic: related sections share one ("Binary Tree BFS" → "trees"). null = no heading. */
export function topicFamily(heading: string | null | undefined): string | null {
  const name = (heading ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!name) return null;
  for (const [re, family] of FAMILIES) if (re.test(name)) return family;
  return name;
}

/**
 * A random order in which no two neighbours share a topic whenever that is possible (best
 * effort otherwise). Items without a topic never clash. `before` is the topic of the item just
 * ahead of this block, so the first item avoids it too.
 *
 * Each pick is random, weighted by how many items a topic has left, but only among topics that
 * still leave a repeat-free finish; picking freely can corner itself (A A B C → B C A A).
 */
export function spreadOrder<T>(items: readonly { id: T; topic: string | null }[], opts: { before?: string | null; random?: () => number } = {}): T[] {
  const random = opts.random ?? Math.random;
  const groups = new Map<string, T[]>();
  items.forEach((it, i) => {
    // A unique key per untagged item, so it never counts as a repeat.
    const key = it.topic == null ? `\u0000${i}` : `t:${it.topic}`;
    const g = groups.get(key);
    if (g) g.push(it.id);
    else groups.set(key, [it.id]);
  });
  for (const g of groups.values()) shuffle(g, random);

  const out: T[] = [];
  let prev = opts.before == null ? null : `t:${opts.before}`;
  let left = items.length;
  while (left > 0) {
    const live = [...groups.entries()];
    let allowed = live.filter(([k]) => k !== prev);
    if (!allowed.length) allowed = live;
    const rest = left - 1;
    // The two largest groups, so each check below is constant time (large lists stay fast).
    let max1 = 0;
    let max2 = 0;
    let maxKey: string | null = null;
    for (const [k, g] of live) {
      if (g.length > max1) [max2, max1, maxKey] = [max1, g.length, k];
      else if (g.length > max2) max2 = g.length;
    }
    // After taking one from `k`: `k` can't start the rest, so it needs one gap per item; any
    // other group needs no more than half the rest, rounded up.
    const safe = allowed.filter(([k, g]) => g.length - 1 <= Math.floor(rest / 2) && (k === maxKey ? max2 : max1) <= Math.ceil(rest / 2));
    const pool = safe.length ? safe : [allowed.reduce((a, b) => (b[1].length > a[1].length ? b : a))];
    const [key, group] = weightedPick(pool, random);
    out.push(group.pop()!);
    if (!group.length) groups.delete(key);
    prev = key;
    left--;
  }
  return out;
}

function shuffle<T>(a: T[], random: () => number) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
}

function weightedPick<T>(pool: [string, T[]][], random: () => number): [string, T[]] {
  const total = pool.reduce((n, [, g]) => n + g.length, 0);
  let r = random() * total;
  for (const entry of pool) {
    r -= entry[1].length;
    if (r < 0) return entry;
  }
  return pool[pool.length - 1]!;
}
