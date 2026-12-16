import { describe, expect, it } from "vitest";
import { interpret } from "../src/lib/intercept";
import { reviewText } from "../src/lib/review-text";
import * as F from "./fixtures";
import { drain, setup } from "./helpers";

describe("Copy for review text", () => {
  const problem = { slug: "two-sum", title: "Two Sum", frontendId: "1" };

  it("lays out problem, result, code, notes and complexity", () => {
    const text = reviewText({
      problem,
      code: { code: "class Solution:\n    pass\n\n", lang: "python3", kind: "submit", verdict: "Wrong Answer", totalCorrect: 40, totalTestcases: 63 },
      notes: "  hash map of seen values \n",
      timeComplexity: "O(n)",
      spaceComplexity: "O(n)",
    });
    expect(text).toBe(
      [
        "Problem: 1. Two Sum (https://leetcode.com/problems/two-sum/)",
        "Result: Wrong Answer, 40/63 test cases passed (last submission)",
        "",
        "Code (python3):",
        "```python",
        "class Solution:",
        "    pass",
        "```",
        "",
        "My notes:",
        "hash map of seen values",
        "",
        "Time complexity: O(n)",
        "Space complexity: O(n)",
        "",
      ].join("\n"),
    );
  });

  it("leaves out empty parts and unknown results", () => {
    expect(reviewText({ problem: { slug: "two-sum", title: null, frontendId: null }, notes: " ", timeComplexity: "", spaceComplexity: "O(1)" })).toBe(
      "Problem: two-sum (https://leetcode.com/problems/two-sum/)\n\nSpace complexity: O(1)\n",
    );
    const pending = reviewText({ problem, code: { code: "x = 1", lang: null, kind: "run", verdict: "Pending" } });
    expect(pending).not.toContain("Result:");
    expect(pending).toContain("Code:\n```\nx = 1\n```");
  });

  it("labels a Run and uses a longer fence when the code holds backticks", () => {
    const text = reviewText({ problem, code: { code: 's = "```"', lang: "golang", kind: "run", verdict: "Accepted" } });
    expect(text).toContain("Result: Accepted (last Run)");
    expect(text).toContain('````go\ns = "```"\n````');
    expect(reviewText({ problem, code: { code: "a\n````\nb", lang: "python3", kind: "run", verdict: null } })).toContain("`````python\na\n````\nb\n`````");
  });
});

describe("last code kept for Copy for review", () => {
  it("keeps the last submitted code after it syncs, with the test counts on the submission", async () => {
    const env = setup();
    await env.ctl.setConfig({ token: "t" });
    await env.ctl.onPage(1, { slug: "two-sum" });
    const { sessionId } = await env.ctl.startSession(1);
    await env.ctl.onIntercepted(1, interpret("POST", "https://leetcode.com/problems/two-sum/submit/", F.SUBMIT_BODY, F.SUBMIT_RESPONSE)!);
    await env.ctl.onIntercepted(1, interpret("GET", "https://leetcode.com/submissions/detail/1234567890/check/", null, F.CHECK_ACCEPTED)!);
    await drain(env);
    expect(await env.local.get<unknown[]>("queue")).toEqual([]);
    expect(await env.ctl.lastCode(sessionId!)).toMatchObject({ platformId: "1234567890", kind: "submit", lang: "python3", code: expect.stringContaining("twoSum") });
    const panel = await env.ctl.panelState(1);
    expect(panel.session!.submissions[0]).toMatchObject({ verdict: "Accepted", totalCorrect: 63, totalTestcases: 63 });

    // A Run afterwards replaces it.
    await env.ctl.onIntercepted(1, interpret("POST", "https://leetcode.com/problems/two-sum/interpret_solution/", F.RUN_BODY, F.RUN_RESPONSE)!);
    expect(await env.ctl.lastCode(sessionId!)).toMatchObject({ kind: "run", code: "pass" });

    // A Run captured without code clears it, so the older code isn't copied as the latest.
    await env.ctl.onIntercepted(1, interpret("POST", "https://leetcode.com/problems/two-sum/interpret_solution/", "{}", F.RUN_RESPONSE)!);
    expect(await env.ctl.lastCode(sessionId!)).toBeNull();
  });

  it("forgets the code of a finished session when the next one captures code", async () => {
    const env = setup();
    await env.ctl.setConfig({ token: "t" });
    await env.ctl.onPage(1, { slug: "two-sum" });
    const first = (await env.ctl.startSession(1)).sessionId!;
    await env.ctl.onIntercepted(1, interpret("POST", "https://leetcode.com/problems/two-sum/submit/", F.SUBMIT_BODY, { submission_id: 111 })!);
    await env.ctl.finish(first, { outcome: "independent", hintsUsed: false });
    await env.ctl.onPage(1, { slug: "two-sum" });
    const second = (await env.ctl.startSession(1)).sessionId!;
    await env.ctl.onIntercepted(1, interpret("POST", "https://leetcode.com/problems/two-sum/submit/", F.SUBMIT_BODY, { submission_id: 222 })!);
    expect(await env.ctl.lastCode(first)).toBeNull();
    expect(await env.ctl.lastCode(second)).toMatchObject({ platformId: "222" });
  });
});
