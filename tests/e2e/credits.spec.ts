import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import packages from "../../package.json" with { type: "json" };
import { sideways } from "./coach";

test("PAGE-14, A11Y-01, A11Y-06: the credits page has the sources and licenses", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const opened = context.waitForEvent("page");
  await page.getByRole("link", { name: /Credits and licenses/ }).click();
  const credits = await opened;

  await expect(credits).toHaveTitle("Credits and licenses · Spar Coach");
  for (const source of [
    "https://github.com/jstephensdev/spar-coach",
    "https://github.com/jstephensdev/spar",
    // The version that's really used.
    `https://github.com/nmrugg/stockfish.js/tree/v${packages.dependencies.stockfish}`,
  ]) {
    await expect(credits.locator(`a[href="${source}"]`)).toBeVisible();
  }
  expect(await sideways(credits)).toBeLessThanOrEqual(0);
  expect((await new AxeBuilder({ page: credits }).analyze()).violations).toEqual([]);

  // Every license that's linked to is really there.
  const licenses = await credits.locator('a[href^="/licenses/"]').all();
  expect(licenses).toHaveLength(3);
  for (const link of licenses) {
    const response = await credits.request.get((await link.getAttribute("href"))!);
    expect(response.headers()["content-type"]).toContain("text/plain");
    expect(await response.text()).toMatch(/license|copyright/i);
  }
  // The libraries share one file, each with its own notice.
  const combined = await (await credits.request.get("/licenses/third-party.txt")).text();
  for (const name of ["chess.js", "react", "react-dom", "scheduler"]) {
    expect(combined).toContain(`=== ${name} ===`);
  }
});
