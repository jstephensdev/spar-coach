// What the browser tests share. The backup is made up.
import { expect, type Page } from "@playwright/test";
import type { Mistake } from "../../src/core/mistakeFinder";
import type { SavedReview } from "../../src/server/reviews";

const BLACK_WINS = { kind: "win", winner: "b" };

const game = (id: number, endedAt: string, changes: object) => ({
  id: `00000000-0000-4000-8000-00000000000${id}`,
  startedAt: Date.parse(endedAt) - 900_000,
  endedAt: Date.parse(endedAt),
  playerColor: "w",
  timeControl: { initialMs: 900_000, incrementMs: 0 },
  clockLeftMs: 18_000,
  mode: "spar",
  playerRatingBefore: 1184,
  playerRdBefore: 90,
  botTargetRating: 1250,
  botRating: 1251,
  botRd: 50,
  botPolicyId: "multipv-softmax@1",
  seed: 7,
  status: "finished",
  ...changes,
});

const GAMES = [
  game(1, "2026-12-20T12:00:00Z", {
    pgn:
      "1. e4 {[%clk 0:14:50]} e5 2. Qh5 {[%clk 0:14:30]} Nc6 3. Qxe5+ {[%clk 0:12:00]} Nxe5 " +
      "4. d4 {[%clk 0:09:00]} Ng6 5. Nf3 {[%clk 0:02:00]} d5 6. h4 {[%clk 0:00:52]} dxe4 " +
      "7. Rh3 {[%clk 0:00:20]} Bxh3 0-1",
    outcome: { ...BLACK_WINS, reason: "resignation" },
  }),
  game(2, "2026-11-20T12:00:00Z", {
    pgn: "1. f3 e5 2. g4 Qh4# 0-1",
    playerColor: "b",
    mode: "challenge",
    outcome: { ...BLACK_WINS, reason: "checkmate" },
  }),
];

export function backup(games: object[] = GAMES) {
  const profile = { rating: 1200, rd: 90, volatility: 0.06, gamesPlayed: 3 };
  return {
    name: "spar-backup-2026-12-20.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ app: "spar", version: 2, profile, games })),
  };
}

/** Prepared, so that these tests are quick and Stockfish's results are always the same. */
export const MISTAKES: Mistake[] = [
  {
    resultId: "A1",
    moveNumber: 3,
    played: { score: { centipawns: -790 }, moves: ["Qxe5+", "Nxe5", "d4", "Nc6"] },
    best: { score: { centipawns: 35 }, moves: ["Nf3", "g6", "Qh4", "Be7"] },
    timeLeftMs: 870_000,
    position: "",
  },
  {
    resultId: "A2",
    moveNumber: 7,
    played: { score: { centipawns: -1250 }, moves: ["Rh3", "Bxh3", "gxh3", "exf3"] },
    best: { score: { centipawns: -610 }, moves: ["Ng5", "h6", "Nxe4", "Bf5"] },
    timeLeftMs: 52_000,
    position: "",
  },
];

/** What a model could have written about the second one. */
export const EXPLAINED: SavedReview["explained"] = {
  model: "google/gemma-4-e4b",
  leftOut: 1,
  moments: MISTAKES.slice(1).map(({ moveNumber, played, best, timeLeftMs }) => ({
    ...{ moveNumber, played, better: best, timeLeftMs },
    whyMistake: "The bot's bishop can take this rook, and you only get the bishop back for it.",
    whyBetter: "This moves your knight out of danger and attacks the pawn that was after it.",
    howToImprove: "Before each move, look at which of your pieces the bot could take next.",
  })),
};

/** Answers the page's request to review a game in place of the server. */
export const giveMistakes = (
  page: Page,
  mistakes: Mistake[],
  explained?: SavedReview["explained"],
) =>
  page.route("**/api/games/*/review", (route) => {
    const gameId = route.request().url().split("/").at(-2)!;
    const reviewedAt = Date.UTC(2026, 11, 21, 12);
    const review: SavedReview = { gameId, reviewedAt, mistakes, explained };
    return route.fulfill({ json: { review, isSaved: true } });
  });

/**
 * Leaves out saved reviews, as the tests share a server and one of them saves a review. It's
 * done inside the page because Playwright can't pass on a file that Safari's engine sends.
 */
export const hideSavedReviews = (page: Page) =>
  page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = async (...request) => {
      const response = await send(...request);
      if (request[0] !== "/api/backup" || !response.ok) return response;
      return Response.json({ ...(await response.json()), reviews: [] });
    };
  });

export async function loadGames(page: Page, file = backup()) {
  await hideSavedReviews(page);
  await page.goto("/");
  await page.getByLabel("Choose a backup").setInputFiles(file);
}

export async function openMistakes(page: Page) {
  await giveMistakes(page, MISTAKES);
  await loadGames(page);
  await page.getByRole("button", { name: "Coach me" }).first().click();
  await expect(page.getByRole("heading", { name: "Your two biggest mistakes" })).toBeVisible();
}

/** How much wider the page is than the window. */
export const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
