import { afterAll, expect, test } from "vitest";
import { GAMES, TURNS } from "../../../evals/dataset";
import { startEngine } from "../../../src/core/engineProcess";
import { findMistakes, type Mistake } from "../../../src/core/mistakeFinder";
import { createResults } from "../../../src/core/results";
import { createStockfish } from "../../../src/core/stockfish";
import { createStockfishPool } from "../../../src/core/stockfishPool";
import { createTools } from "../../../src/core/tools";

const stockfish = createStockfishPool(() => createStockfish(startEngine()));
afterAll(() => stockfish.quit());

test("every case has its own ID, and every turn has a game", () => {
  const ids = [...GAMES, ...TURNS].map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  const games = GAMES.map(({ id }) => id);
  expect(games).toEqual(expect.arrayContaining(TURNS.map(({ game }) => game)));
});

/** What a mistake cost, in centipawns, with scores capped as the finder does (FIND-06). */
function costOf({ played, best }: Mistake, player: string): number {
  const [before, after] = [best.score, played.score].map((score) => {
    if ("mateIn" in score) return score.winner === player ? 1000 : -1000;
    return Math.max(-1000, Math.min(1000, score.centipawns));
  });
  return before! - after!;
}

test.each(GAMES)(
  "$id: Stockfish finds the mistakes that an answer should explain",
  async ({ game, keyMoves }) => {
    const mistakes = await findMistakes(game, stockfish, createResults());

    const found = mistakes.map(({ moveNumber }) => moveNumber);
    expect(keyMoves.length).toBeGreaterThan(0);
    expect(keyMoves.length).toBeLessThanOrEqual(2);
    expect(found).toEqual(expect.arrayContaining(keyMoves));
    // Stockfish's scores vary a little, so a small mistake would only be found some of the time.
    for (const mistake of mistakes.filter(({ moveNumber }) => keyMoves.includes(moveNumber))) {
      expect(costOf(mistake, game.playerColor)).toBeGreaterThan(300);
    }
  },
  20_000,
);

test.each(GAMES)("$id: its saved mistakes include the key ones", ({ keyMoves, mistakes }) => {
  const saved = mistakes.map(({ moveNumber }) => moveNumber);
  expect(saved).toEqual(expect.arrayContaining(keyMoves));
});

test("the agent should look up every mistake in a game with one or two, as it's told to explain them all", () => {
  const movesToLookUp = (id: string) => GAMES.find((one) => one.id === id)!.movesToLookUp;

  expect(movesToLookUp("missed-mate")).toEqual([4]);
  expect(movesToLookUp("weak-king")).toEqual([2, 1]);
  // It can choose which ones to explain here, but any good answer has the key one.
  expect(movesToLookUp("greedy-knight")).toEqual([5]);
});

test.each(TURNS)(
  "$id: its calls are ones that work",
  async ({ game: id, before, expected }) => {
    const { game, mistakes } = GAMES.find((one) => one.id === id)!;
    const tools = createTools(game, stockfish, mistakes);
    const run = (name: string, input: object) =>
      tools.run({ id: "c1", name, arguments: JSON.stringify(input) });

    for (const { tool, input } of before) {
      expect((await run(tool, input)).text).not.toMatch(/^Error/);
    }
    for (const { tool, moveNumber } of expected) {
      expect((await run(tool, { move_number: moveNumber })).text).not.toMatch(/^Error/);
    }
  },
  20_000,
);
