import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  backup,
  EXPLAINED,
  giveMistakes,
  loadGames,
  MISTAKES,
  openMistakes,
  sideways,
} from "./coach";

const coachFirst = (page: Page) => page.getByRole("button", { name: "Coach me" }).first().click();

/** Every screen: its title, what shows that it's there, and how to reach it. */
const SCREENS: [title: string, text: string, open: (page: Page) => Promise<unknown>][] = [
  ["Spar Coach", "Drop your backup here", (page) => page.goto("/")],
  [
    "Spar Coach",
    "That's a link, not the file itself.",
    async (page) => {
      await page.goto("/");
      const dataTransfer = await page.evaluateHandle(() => {
        const transfer = new DataTransfer();
        transfer.setData("text/uri-list", "https://example.com/");
        return transfer;
      });
      await page.dispatchEvent("body", "drop", { dataTransfer });
    },
  ],
  [
    "Loading your backup · Spar Coach",
    "Loading your backup",
    async (page) => {
      await page.goto("/");
      await page.route("**/api/backup", () => {}); // Never answered.
      await page.getByLabel("Choose a backup").setInputFiles(backup());
    },
  ],
  [
    "Backup not loaded · Spar Coach",
    "Nothing was loaded.",
    (page) => loadGames(page, { ...backup(), buffer: Buffer.from("{}") }),
  ],
  ["Your games · Spar Coach", "2 games in", (page) => loadGames(page)],
  [
    "Your games · Spar Coach",
    "Reviewed",
    async (page) => {
      await openMistakes(page);
      await page.getByRole("button", { name: "Your games" }).click();
    },
  ],
  [
    "Your games · Spar Coach",
    "No games match these filters.",
    async (page) => {
      await loadGames(page);
      await page.getByLabel("Result").selectOption("Draw");
    },
  ],
  [
    "Your games · Spar Coach",
    "No finished games in this backup",
    (page) => loadGames(page, backup([])),
  ],
  [
    "Looking through your game · Spar Coach",
    "Finding your biggest mistakes",
    async (page) => {
      await page.route("**/api/games/*/review", () => {}); // Never answered.
      await loadGames(page);
      await coachFirst(page);
    },
  ],
  [
    "Your games · Spar Coach",
    "The game you choose will be sent to api.model.test.",
    async (page) => {
      const problem = "It can't be reached. Check that LM Studio, or whatever runs it, is on.";
      const json = { name: "google/gemma-4-e4b", sentTo: "api.model.test", problem };
      await page.route("**/api/coach", (route) => route.fulfill({ json }));
      await loadGames(page);
    },
  ],
  ["Your biggest mistakes · Spar Coach", "The AI coach isn't connected yet.", openMistakes],
  [
    "Your biggest mistakes · Spar Coach",
    "From your coach",
    async (page) => {
      await giveMistakes(page, MISTAKES, EXPLAINED);
      await loadGames(page);
      await coachFirst(page);
    },
  ],
  [
    "Your biggest mistakes · Spar Coach",
    "Stockfish found no mistakes in this game",
    async (page) => {
      await giveMistakes(page, []);
      await loadGames(page);
      await coachFirst(page);
    },
  ],
  [
    "Game not finished · Spar Coach",
    "Stockfish stopped working",
    async (page) => {
      const json = { error: "Stockfish stopped working before it finished looking at your game." };
      await page.route("**/api/games/*/review", (route) => route.fulfill({ status: 500, json }));
      await loadGames(page);
      await coachFirst(page);
    },
  ],
];

for (const [title, text, open] of SCREENS) {
  test(`A11Y-01, A11Y-06, A11Y-08: ${text}`, async ({ page }) => {
    await open(page);
    await expect(page.getByText(text).first()).toBeVisible();

    await expect(page).toHaveTitle(title);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test("A11Y-07: with reduced motion, nothing moves", async ({ page }) => {
  const moving = () => page.evaluate(() => document.getAnimations().length);
  await page.goto("/");
  expect(await moving()).toBeGreaterThan(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await moving()).toBe(0);
});
