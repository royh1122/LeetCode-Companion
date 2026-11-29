import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN_SETTINGS, listOrderMode, planSettingsPatchSchema, planSettingsSchema } from "../src";

describe("plan list order setting", () => {
  it("a plan saved before the setting existed reads as original order", () => {
    const { listOrder: _, ...old } = { ...DEFAULT_PLAN_SETTINGS, listSlugs: ["a"] };
    const s = planSettingsSchema.parse(old);
    expect(s.listOrder).toEqual({});
    expect(listOrderMode(s, "a")).toBe("original");
  });

  it("keeps a spread list", () => {
    const s = planSettingsSchema.parse({ ...DEFAULT_PLAN_SETTINGS, listSlugs: ["a", "b"], listOrder: { b: "spread" } });
    expect(listOrderMode(s, "b")).toBe("spread");
    expect(listOrderMode(s, "a")).toBe("original");
  });

  it("an unrelated partial save doesn't carry a list order (it would reset spread lists)", () => {
    expect("listOrder" in planSettingsPatchSchema.parse({ srsDailyCap: 4 })).toBe(false);
    expect(planSettingsPatchSchema.parse({ listOrder: { b: "spread" } }).listOrder).toEqual({ b: "spread" });
  });

  it("rejects unknown modes", () => {
    expect(() => planSettingsPatchSchema.parse({ listOrder: { b: "random" } })).toThrow();
  });
});
