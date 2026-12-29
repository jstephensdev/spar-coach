import { expect, test } from "@playwright/test";
import { backup, giveMistakes, hideSavedReviews, loadGames, MISTAKES, openMistakes } from "./coach";

test("PAGE-01, PAGE-04, PAGE-06, PAGE-07, SAVE-01, SAVE-02: a dropped backup leads to real mistakes on the board, which are saved", async ({
  page,
  context,
}) => {
  await hideSavedReviews(page);
  await page.goto("/");
  const { name, buffer } = backup();
  const dataTransfer = await page.evaluateHandle(
    ([name, text]) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text!], name!));
      return transfer;
    },
    [name, buffer.toString()],
  );
  await page.dispatchEvent("body", "dragover", { dataTransfer });
  await page.dispatchEvent("body", "drop", { dataTransfer });
  await page.getByRole("button", { name: "Coach me" }).first().click();

  // From Stockfish itself, which can take 10 seconds.
  await expect(page.getByRole("heading", { name: /biggest mistakes?$/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: /^\S* ?Move 3: .* was better/ })).toBeVisible();
  await expect(page.locator(".arrow")).toHaveCount(2);

  // In a page that's opened afresh, the review opens without another run.
  const fresh = await context.newPage();
  await fresh.route("**/api/games/*/review", (route) => route.abort());
  await fresh.goto("/");
  await fresh.getByLabel("Choose a backup").setInputFiles(backup());
  await fresh.getByRole("button", { name: "See review" }).click();
  await expect(fresh.getByText(/^Reviewed .* with Stockfish$/)).toBeVisible();
  await expect(fresh.locator(".arrow")).toHaveCount(2);
});

test("BACKUP-02: a file that isn't a backup is refused", async ({ page }) => {
  await loadGames(page, { ...backup(), buffer: Buffer.from("{}") });

  await expect(page.getByRole("alert")).toContainText("Nothing was loaded.");
});

test("PAGE-01, BACKUP-02: a dropped folder is refused", async ({ page }, { project }) => {
  test.skip(project.name === "iphone", "Only Chrome can be made to drop a real folder.");
  await page.goto("/");

  const chrome = await page.context().newCDPSession(page);
  const data = { items: [], files: [import.meta.dirname], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await chrome.send("Input.dispatchDragEvent", { type, x: 100, y: 200, data });
  }

  await expect(page.getByRole("alert")).toContainText("That's a folder, not a Spar backup");
  await expect(page.getByText("Drop your backup here")).toBeVisible();
});

test("PAGE-01: a link to a file is refused, and no tab opens", async ({ page, context }, {
  project,
}) => {
  test.skip(project.name === "iphone", "Only Chrome can be made to drop a real link.");
  await page.goto("/");

  const chrome = await context.newCDPSession(page);
  const link = { mimeType: "text/uri-list", data: "file:///tmp/spar-backup-2026-12-20.json" };
  const data = { items: [link], files: [], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await chrome.send("Input.dispatchDragEvent", { type, x: 100, y: 200, data });
  }

  await expect(page.getByRole("alert")).toContainText("That's a link, not the file itself");
  await expect(page.getByText("Drop your backup here")).toBeVisible();
  expect(context.pages()).toHaveLength(1);
});

test("PAGE-01, A11Y-02: the message about a link doesn't cover the menu", async ({ page }) => {
  await loadGames(page);
  await expect(page.getByText("2 games in")).toBeVisible();
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/uri-list", "https://example.com/");
    return transfer;
  });
  await page.dispatchEvent("body", "drop", { dataTransfer });

  const message = await page.getByRole("alert").locator(".card").boundingBox();
  const menu = await page.getByRole("navigation", { name: "Main" }).boundingBox();
  expect(message!.y).toBeGreaterThanOrEqual(menu!.y + menu!.height);
});

test("PAGE-03: games can be filtered", async ({ page }) => {
  await loadGames(page);

  await page.getByLabel("Color").selectOption("Black");

  await expect(page.getByRole("button", { name: "Coach me" })).toHaveCount(1);
  await expect(page.getByText("1 of 2 games")).toBeVisible();
});

test("A11Y-02: everything works with only the keyboard, and focus is always visible", async ({
  page,
}, { project }) => {
  test.skip(project.name === "iphone", "A phone has no keyboard.");
  await giveMistakes(page, MISTAKES);
  await hideSavedReviews(page);
  await page.goto("/");

  /** Presses Tab until the control with this name has focus, checking each stop on the way. */
  const tabTo = async (name: string) => {
    for (let presses = 0; presses < 40; presses++) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const element = document.activeElement!;
        const label = (element as HTMLInputElement).labels?.[0];
        // A file input is out of sight, so its label has the outline.
        const shown = element.matches("input[type=file]") ? label! : element;
        const { top, bottom, left, width } = shown.getBoundingClientRect();
        const onTop = document.elementFromPoint(left + width / 2, (top + bottom) / 2);
        return {
          name: element.ariaLabel ?? label?.textContent ?? element.textContent,
          outline: getComputedStyle(shown).outlineStyle,
          inView: top >= 0 && bottom <= window.innerHeight && shown.contains(onTop),
        };
      });
      expect(stop, stop.name).toMatchObject({ outline: "solid", inView: true });
      if (stop.name.includes(name)) return;
    }
    throw new Error(`Tab never reached "${name}".`);
  };

  await tabTo("Choose a backup");
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(backup());
  await expect(page.getByRole("main", { name: "Your games" })).toBeFocused();

  await tabTo("Coach me");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main", { name: "Your biggest mistakes" })).toBeFocused();

  await tabTo("Next move");
  await page.keyboard.press("Enter");
  await expect(page.getByText("After 3. Qxe5+")).toBeAttached();
  await tabTo("Move 7");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Move 7: you played Rh3, Ng5 was better")).toBeAttached();
  await tabTo("7… Bxh3");
  await page.keyboard.press("Enter");
  await expect(page.getByText("After 7… Bxh3")).toBeAttached();
});

for (const [width, height] of [
  [1280, 720],
  // A 1280×720 window at 200% zoom.
  [640, 360],
  [390, 664],
  [320, 568],
] as const) {
  test(`PAGE-07, A11Y-06: at ${width}×${height}, a chosen mistake stays in sight`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openMistakes(page);

    const mistake = page.getByRole("button", { name: /Move 7/ });
    await mistake.click();

    await expect(mistake).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("table", { name: "Chess board" })).toBeInViewport({ ratio: 1 });
  });
}
