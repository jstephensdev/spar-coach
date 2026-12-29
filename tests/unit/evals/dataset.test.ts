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

test.each(TURNS.filter(({ expected }) => expected !== "answer"))(
  "$id: the call it expects is one that works",
  async ({ game: id, expected }) => {
    if (expected === "answer") return;
    const { game } = GAMES.find((one) => one.id === id)!;
    const input = { move_number: expected.moveNumber, moves: expected.moves };
    const call = { id: "c1", name: expected.tool, arguments: JSON.stringify(input) };

    const { text } = await createTools(game, stockfish, createResults()).run(call);

    expect(text).not.toMatch(/^Error/);
  },
  20_000,
);
