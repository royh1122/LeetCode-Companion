import { afterEach, expect, it, vi } from "vitest";
import type { Controller } from "../src/lib/controller";
import type { BgRequest } from "../src/lib/messages";
import { setup } from "./helpers";

type PanelState = Awaited<ReturnType<Controller["panelState"]>>;

// The panel only needs these DOM operations for a bound session. Run its real
// event handlers without a browser or an extra test dependency.
class Element extends EventTarget {
  children: Element[] = [];
  hidden = false;
  value = "";
  textContent = "";
  onclick?: () => void;
  append(...children: (Element | string)[]) {
    this.children.push(...children.filter((child): child is Element => typeof child !== "string"));
  }
  replaceChildren(...children: Element[]) {
    this.children = children;
  }
  setAttribute(name: string, value: string) {
    if (name === "value") this.value = value;
  }
}

async function openPanel(timeZone?: string) {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-15T10:30:00Z"));
  const env = setup();
  const context = env.api.context;
  env.api.context = async (slug) => {
    const result = await context(slug);
    return result.ok ? { ok: true, data: { ...result.data, timeZone } } : result;
  };
  await env.ctl.setConfig({ token: "t" });
  await env.ctl.onPage(1, { slug: "two-sum" });
  const { sessionId } = await env.ctl.startSession(1);
  const id = sessionId!;
  const panel: PanelState = await env.ctl.panelState(1);
  const session = panel.session!;
  session.notes = "stale panel notes";
  session.timeComplexity = "O(n)";
  session.spaceComplexity = "O(1)";

  const elements = new Map<string, Element>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id)!;
  };
  const addListener = () => undefined;
  const sendMessage = vi.fn(async (msg: BgRequest) => {
    if (msg.type === "panel:get") return { ok: true, data: panel };
    if (msg.type === "notes") await env.ctl.setNotes(id, msg);
    if (msg.type === "finish") await env.ctl.finish(id, msg.reflection);
    return { ok: true };
  });
  vi.stubGlobal("document", { createElement: () => new Element(), getElementById: element });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("chrome", {
    runtime: { sendMessage },
    storage: { onChanged: { addListener } },
    tabs: {
      query: async () => [{ id: 1, url: "https://leetcode.com/problems/two-sum/" }],
      onActivated: { addListener },
      onUpdated: { addListener },
    },
  });

  await import("../src/sidepanel/sidepanel");
  await vi.advanceTimersByTimeAsync(0);
  return {
    env, element, session,
    selectOutcome: () => element("s-outcomes").children[0]!.dispatchEvent(new Event("click")),
    edit: (field: string, value: string) => {
      element(field).value = value;
      element(field).dispatchEvent(new Event("input"));
    },
    finish: async () => {
      element("s-finish").dispatchEvent(new Event("click"));
      await vi.advanceTimersByTimeAsync(0);
      await env.ctl.flush();
      return env.sent.filter((e) => e.type === "session.notes" || e.type === "session.finish");
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("finishes without resending untouched panel text", async () => {
  const panel = await openPanel();
  panel.selectOutcome();
  const [finish] = await panel.finish();
  expect(finish).toMatchObject({ type: "session.finish", payload: { reflection: { outcome: expect.any(String) } } });
  const reflection = finish!.payload.reflection;
  for (const key of ["notes", "timeComplexity", "spaceComplexity"]) expect(reflection).not.toHaveProperty(key);
});

it("keeps an autosaved edit before Finish and includes only the pending edit in Finish", async () => {
  const panel = await openPanel();
  panel.edit("s-notes", "picked hash map");
  await vi.advanceTimersByTimeAsync(700);
  panel.edit("s-tc", "");
  panel.selectOutcome();
  const events = await panel.finish();
  expect(events.map((e) => e.type)).toEqual(["session.notes", "session.finish"]);
  expect(events[0]!.payload).toMatchObject({ notes: "picked hash map" });
  const reflection = events[1]!.payload.reflection;
  expect(reflection).toMatchObject({ timeComplexity: "" });
  expect(reflection).not.toHaveProperty("notes");
  expect(reflection).not.toHaveProperty("spaceComplexity");
});

it.each([
  ["Pacific/Kiritimati", "2026-06-17"],
  ["America/Los_Angeles", "2026-06-16"],
])("uses the dashboard calendar day in %s for Tomorrow", async (timeZone, tomorrow) => {
  const panel = await openPanel(timeZone);
  expect(panel.session.timeZone).toBe(timeZone);
  expect(panel.element("s-review").children[1]?.value).toBe(tomorrow);
});

it("recomputes review options when rendering after dashboard midnight", async () => {
  const panel = await openPanel("Pacific/Kiritimati");
  vi.setSystemTime(new Date("2026-06-16T10:30:00Z"));
  panel.selectOutcome();
  expect(panel.element("s-review").children[1]?.value).toBe("2026-06-18");
});

it("uses the same browser calendar day for missing and invalid dashboard zones", async () => {
  const legacy = await openPanel();
  const tomorrow = legacy.element("s-review").children[1]?.value;
  expect(tomorrow).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const invalid = await openPanel("Unknown/Zone");
  expect(invalid.element("s-review").children[1]?.value).toBe(tomorrow);
});

it("does not subtract active time when the clock moves backward", async () => {
  const panel = await openPanel();
  panel.session.activity = { activeMs: 60_000, lastTickAt: Date.now() + 5_000, lastActive: true, lastTabId: 1 };
  await vi.advanceTimersByTimeAsync(1_000);
  expect(panel.element("s-active").textContent).toBe("≈01:00");
});
