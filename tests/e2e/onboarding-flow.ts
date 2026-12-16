/**
 * First-run E2E: lists imported, no plan yet → guided setup (Steady, Mon–Fri, weekly review,
 * mixed topics) → Today shows the getting-started checklist; on a weekend the empty-day card and
 * "Start one now"; Study plan shows the numbers the setup chose. Runs before setup-plan.ts
 * replaces this plan with the one the other flows use.
 */
import { chromium, expect } from "@playwright/test";
import { E2E_BASE } from "./port";

const BASE = process.env.LCC_URL ?? E2E_BASE;

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(BASE);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Set up your study plan" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/You'll get 3 new questions Mon–Fri and review them together at the weekend/)).toBeVisible();
  // A click before the page is interactive (dev server) is lost: retry until Today appears.
  await expect(async () => {
    if (await page.getByRole("button", { name: "Start my plan" }).isVisible()) {
      await page.getByLabel(/Mixed topics/).check();
      await page.getByRole("button", { name: "Start my plan" }).click();
    }
    await expect(page.getByRole("heading", { name: "Today's questions" })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30000 });
  console.log("✓ guided setup → plan created");

  await expect(page.getByText("Getting started")).toBeVisible();
  await expect(page.getByText("2 of 4 done")).toBeVisible();
  console.log("✓ getting-started checklist: 2 of 4 done");

  const weekend = [0, 6].includes(new Date().getDay());
  if (weekend) {
    await expect(page.getByText(/isn't a study day in your plan/)).toBeVisible();
    await expect(page.getByText(/Your next questions arrive (Monday|tomorrow): 3 new/)).toBeVisible();
    await page.getByRole("button", { name: "Start one now" }).last().click();
    await expect(page.getByRole("button", { name: "Start another" })).toBeVisible({ timeout: 10000 });
    console.log("✓ weekend: empty-day card → Start one now → Start another");
  } else {
    const newSection = page.locator("#new-questions");
    await expect(newSection.locator("li")).toHaveCount(3);
    console.log("✓ weekday: 3 new questions today");
  }

  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("New questions on Mon")).toHaveValue("3");
  await expect(page.getByLabel("New questions on Sat")).toHaveValue("0");
  for (const sel of await page.getByLabel(/^Question order for /).all()) await expect(sel).toHaveValue("spread");
  console.log("✓ Settings shows the plan setup's numbers (3 on weekdays, 0 at weekends, topics spread)");

  if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
  console.log("ONBOARDING FLOW OK");
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
