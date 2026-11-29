import { describe, expect, it, vi } from "vitest";
import { getAppSettings, normalizeSettings, setMeta, updateAppSettings } from "../src";
import { freshDb } from "./helpers";

describe("getting-started checklist setting", () => {
  it("settings saved before it existed read it as not hidden, without a warning", () => {
    const db = freshDb();
    const { gettingStartedHidden: _, ...old } = getAppSettings(db);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setMeta(db, "settings", JSON.stringify(old));
    expect(getAppSettings(db).gettingStartedHidden).toBe(false);
    expect(normalizeSettings(old).dropped).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("Hide is remembered", () => {
    const db = freshDb();
    updateAppSettings(db, { gettingStartedHidden: true });
    expect(getAppSettings(db).gettingStartedHidden).toBe(true);
  });
});
