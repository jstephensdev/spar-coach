import { Chess, type Color } from "chess.js";
import { afterEach, expect, test, vi } from "vitest";
import type { FinishedGame, Outcome } from "../../../src/core/backup";
import { startEngine } from "../../../src/core/engineProcess";
import { findMistakes } from "../../../src/core/mistakeFinder";
import { createResults } from "../../../src/core/results";
import { createStockfish, type Score, type Stockfish } from "../../../src/core/stockfish";
import { createStockfishPool } from "../../../src/core/stockfishPool";

/** A made-up game. The player has 10 seconds less on the clock before each of their moves. */
function gameOf(text: string, playerColor: Color = "w"): FinishedGame {
  const chess = new Chess();
  for (const move of text.split(" ")) chess.move(move);
  const bot = playerColor === "w" ? "b" : "w";
  const outcome: Outcome = chess.isCheckmate()
    ? { kind: "win", winner: chess.turn() === "w" ? "b" : "w", reason: "checkmate" }
    : chess.isThreefoldRepetition()
      ? { kind: "draw", reason: "threefold" }
      : { kind: "win", winner: bot, reason: "resignation" };
  return {
    id: "00000000-0000-4000-8000-000000000001",
    endedAt: 0,
    playerColor,
    outcome,
    mode: "spar",
    playerRating: 1200,
    botRating: 1200,
    timeLeftAtEndMs: 0,
    moves: chess.history({ verbose: true }).map(({ color, san, lan }, ply) => ({
      color,
      san,
      uci: lan,
      ...(color === playerColor && { timeLeftMs: 900_000 - Math.floor(ply / 2) * 10_000 }),
    })),
  };
}

type Scores = Record<number, Score | number>;
const toScore = (score: Score | number | undefined): Score =>
  typeof score === "object" ? score : { centipawns: score ?? 0 };

/**
 * Stands in for Stockfish, with scores from the player's side by how many moves
 * have been played. `quick` are the first pass's. `best` and `played` are the
 * second's, and are the same as the first's unless given.
 */
function fakeStockfish(quick: Scores, { best = {}, played = {}, others = {} }: Closer = {}) {
  const asked: { ply: number; depth: number; count: number; move?: string }[] = [];
  const legal = (moves: readonly string[]) => {
    const chess = new Chess();
    for (const move of moves) chess.move(move);
    return chess.moves({ verbose: true }).map((move) => move.lan);
  };
  const stockfish: Stockfish = {
    async bestLines(moves, { depth, count }) {
      const ply = moves.length;
      asked.push({ ply, depth, count });
      const score = toScore((count > 1 ? best[ply] : undefined) ?? quick[ply]);
      const lines = legal(moves)
        .filter((move) => !others[ply]?.includes(move))
        .slice(0, count);
      const listed = [...(others[ply] ?? []), ...lines].slice(0, count);
      return listed.map((move) => ({ score, moves: [move] }));
    },
    async scoreMove(moves, move, { depth }) {
      const ply = moves.length;
      asked.push({ ply, depth, count: 1, move });
      return { score: toScore(played[ply] ?? quick[ply + 1]), moves: [move] };
    },
    isRunning: () => true,
    quit: () => {},
  };
  return { stockfish, asked };
}
type Closer = { best?: Scores; played?: Scores; others?: Record<number, string[]> };

afterEach(() => vi.useRealTimers());

const QUIET = "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 d6 O-O Nf6 h3 O-O Nc3 h6 a3 a6";

const find = (game: FinishedGame, stockfish: Stockfish) =>
  findMistakes(game, stockfish, createResults());

test("FIND-01, FIND-08: every position is searched at depth 14, and only the player's moves are judged", async () => {
  // Both sides lose a pawn on every move.
  const game = gameOf("e4 e5 Nf3 Nc6 Bc4");
  const { stockfish, asked } = fakeStockfish({ 0: 100, 1: 0, 2: 100, 3: 0, 4: 100, 5: 0 });

  const mistakes = await find(game, stockfish);

  const quick = asked.filter(({ depth }) => depth === 14);
  expect(quick.map(({ ply }) => ply)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(mistakes.map((mistake) => mistake.played.moves[0])).toEqual(["e4", "Nf3", "Bc4"]);
});

test("FIND-01: as Black, only Black's moves are judged", async () => {
  const { stockfish } = fakeStockfish({ 0: 0, 1: 100, 2: 0, 3: 100, 4: 0, 5: 0 });

  const mistakes = await find(gameOf("e4 e5 Nf3 d6 Bc4", "b"), stockfish);

  expect(mistakes.map((mistake) => mistake.played.moves[0])).toEqual(["e5", "d6"]);
});

test("FIND-02, FIND-03, FIND-08: the five biggest are searched again at depth 16, and listed biggest first", async () => {
  // White's moves at 0, 2, 4 ... lose this many pawns, by the first pass.
  const losses = [1, 7, 3, 2, 6, 5, 4, 0];
  const quick: Scores = {};
  losses.forEach((loss, index) => {
    quick[index * 2] = 0;
    quick[index * 2 + 1] = -loss * 100;
  });
  const { stockfish, asked } = fakeStockfish(quick);

  const mistakes = await find(gameOf(QUIET), stockfish);

  const closer = asked.filter(({ depth }) => depth === 16);
  expect(new Set(closer.map(({ ply }) => ply))).toEqual(new Set([2, 4, 8, 10, 12]));
  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([2, 5, 6, 7, 3]);
});

test("FIND-08: the sizes, order and scores come from the second pass", async () => {
  const { stockfish } = fakeStockfish(
    { 0: 0, 1: -300, 2: 0, 3: -200 },
    { best: { 0: 20, 2: 30 }, played: { 0: -100, 2: -400 } },
  );

  const mistakes = await find(gameOf("e4 e5 Nf3 Nc6"), stockfish);

  expect(
    mistakes.map(({ moveNumber, best, played }) => [moveNumber, best.score, played.score]),
  ).toEqual([
    [2, { centipawns: 30 }, { centipawns: -400 }],
    [1, { centipawns: 20 }, { centipawns: -100 }],
  ]);
});

// White's moves at 0, 2, 4 ... each lose this many pawns, by the first pass.
const quickLosses = (...losses: number[]): Scores =>
  Object.fromEntries(
    losses.flatMap((loss, index) => [
      [index * 2, 0],
      [index * 2 + 1, -loss * 100],
    ]),
  );

test("FIND-03, FIND-08: one that turns out not to be a mistake is replaced by the next biggest", async () => {
  // Moves 1 and 2 look like the biggest, but aren't mistakes. Nor is 6, which takes their place.
  const { stockfish, asked } = fakeStockfish(quickLosses(8, 7, 6, 5, 4, 3, 2, 1), {
    played: { 0: 0, 2: -49, 10: 0 },
  });

  const mistakes = await find(gameOf(QUIET), stockfish);

  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([3, 4, 5, 7, 8]);
  // The five biggest first, then only as many as are missing.
  const closer = asked.filter(({ depth, count }) => depth === 16 && count === 3);
  expect(closer.map(({ ply }) => ply)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
});

test("FIND-05, FIND-08: a loss under half a pawn in the first pass isn't looked at again", async () => {
  const { stockfish, asked } = fakeStockfish(quickLosses(1, 0.49, 0.2));

  expect(await find(gameOf(QUIET), stockfish)).toHaveLength(1);
  expect(asked.filter(({ depth }) => depth === 16).map(({ ply }) => ply)).toEqual([0, 0]);
});

/** The same Stockfish, but the first try at each of these searches fails. */
function failingOnce(stockfish: Stockfish, fails: (ply: number, depth: number) => boolean) {
  const failed = new Set<string>();
  const check = (kind: string, ply: number, depth: number) => {
    const search = `${kind} ${ply} ${depth}`;
    if (!fails(ply, depth) || failed.has(search)) return;
    failed.add(search);
    throw new Error("Stockfish failed");
  };
  const flaky: Stockfish = {
    ...stockfish,
    bestLines: async (moves, options) => {
      check("best", moves.length, options.depth);
      return stockfish.bestLines(moves, options);
    },
    scoreMove: async (moves, move, options) => {
      check("score", moves.length, options.depth);
      return stockfish.scoreMove(moves, move, options);
    },
  };
  return flaky;
}

test("FIND-10: a search that fails is tried once more, in either pass", async () => {
  const { stockfish } = fakeStockfish(quickLosses(3, 2));
  const flaky = failingOnce(stockfish, (ply, depth) => (depth === 14 ? ply === 5 : ply === 2));

  const mistakes = await find(gameOf(QUIET), flaky);

  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([1, 2]);
});

test("FIND-10: a search that fails twice is an error", async () => {
  const { stockfish } = fakeStockfish(quickLosses(3, 2));
  const broken: Stockfish = {
    ...stockfish,
    bestLines: () => Promise.reject(new Error("Stockfish failed")),
  };

  await expect(find(gameOf(QUIET), broken)).rejects.toThrow("Stockfish failed");
});

test("FIND-05: losing half a pawn is a mistake, and losing less isn't", async () => {
  const { stockfish } = fakeStockfish(
    { 0: 0, 1: -100, 2: 0, 3: -100 },
    { played: { 0: -50, 2: -49 } },
  );

  const mistakes = await find(gameOf("e4 e5 Nf3 Nc6"), stockfish);

  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([1]);
});

const mate = (mateIn: number, winner: Color): Score => ({ mateIn, winner });

test("FIND-06: beyond 10 pawns and mates count as 10, so a decided game doesn't fill the list", async () => {
  const { stockfish } = fakeStockfish({
    // Already winning by far more than 10, before and after.
    ...{ 0: 2500, 1: 1200 },
    // Already being mated, only sooner.
    ...{ 2: mate(6, "b"), 3: mate(2, "b") },
    // Winning by 10 or more counts the same as a mate that was missed.
    ...{ 4: mate(3, "w"), 5: 1100 },
    // From level to being mated is 10, which is less than from 3 up to 9 down.
    ...{ 6: 0, 7: mate(1, "b") },
    ...{ 8: 300, 9: -900 },
  });

  const mistakes = await find(gameOf(QUIET), stockfish);

  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([5, 4]);
});

test("FIND-04, FACT-03, FACT-04, FACT-05: each mistake has everything needed to explain it", async () => {
  const game = gameOf("e4 e5 Nf3 Nf6 Nc3 Nxe4 Nxe4");
  const fake = fakeStockfish({ 4: 40, 5: -160 });
  const stockfish: Stockfish = {
    ...fake.stockfish,
    bestLines: async (moves, options) =>
      options.count === 1
        ? fake.stockfish.bestLines(moves, options)
        : [
            { score: { centipawns: 40 }, moves: ["f3e5", "d7d6", "e5f3"] },
            { score: { centipawns: 30 }, moves: ["d2d4", "e5d4"] },
            { score: { centipawns: 20 }, moves: ["f1c4", "f6e4"] },
          ],
    scoreMove: async () => ({ score: { centipawns: -160 }, moves: ["b1c3", "f6e4", "c3e4"] }),
  };
  const results = createResults();

  const mistakes = await findMistakes(game, stockfish, results);

  expect(mistakes).toEqual([
    {
      resultId: "A1",
      moveNumber: 3,
      played: { score: { centipawns: -160 }, moves: ["Nc3", "Nxe4", "Nxe4"] },
      best: { score: { centipawns: 40 }, moves: ["Nxe5", "d6", "Nf3"] },
      timeLeftMs: 880_000,
      position: expect.stringContaining("The bot's pieces (Black): king e8;") as string,
    },
  ]);
  expect(results.get("A1")).toEqual({
    after: ["e4", "e5", "Nf3", "Nf6"],
    lines: [
      { score: { centipawns: 40 }, moves: ["Nxe5", "d6", "Nf3"] },
      { score: { centipawns: 30 }, moves: ["d4", "exd4"] },
      { score: { centipawns: 20 }, moves: ["Bc4", "Nxe4"] },
    ],
  });
});

test("FACT-03: results are numbered in the order they're saved", () => {
  const results = createResults();
  const analysis = { after: [], lines: [] };

  expect([results.save(analysis), results.save(analysis)]).toEqual(["A1", "A2"]);
  expect(results.get("A3")).toBeUndefined();
});

test("FIND-02: a move already among the best three keeps that score, and isn't searched again", async () => {
  // Alone, a move can score differently, which could turn the best move into a mistake.
  const { stockfish, asked } = fakeStockfish(
    { 0: 0, 1: -200 },
    { others: { 0: ["d2d4", "e2e4"] }, played: { 0: -300 } },
  );

  const mistakes = await find(gameOf("e4 e5"), stockfish);

  expect(asked.filter(({ move }) => move)).toEqual([]);
  expect(mistakes).toEqual([]);
});

test("FIND-01: a move that ends the game is judged by how it ended", async () => {
  // Mate is the best there is, whatever the first pass made of the moves before.
  const mated = fakeStockfish({ 6: 900 });
  expect(await find(gameOf("e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#"), mated.stockfish)).toEqual([]);
  expect(mated.asked.map(({ ply }) => ply)).not.toContain(7);

  // A draw is worth nothing, so repeating the position a third time is a mistake when winning.
  const drawn = fakeStockfish({ 10: 300 }, { played: { 10: 0 } });
  const repeated = gameOf("e4 e5 d3 Nf6 Nf3 Ng8 Ng1 Nf6 Nf3 Ng8 Ng1");
  const mistakes = await find(repeated, drawn.stockfish);
  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([6]);
});

test("FIND-07: with no mistakes, or no moves by the player, the list is empty", async () => {
  expect(await find(gameOf(QUIET), fakeStockfish({}).stockfish)).toEqual([]);

  const unplayed = fakeStockfish({});
  expect(await find(gameOf("e4", "b"), unplayed.stockfish)).toEqual([]);
  expect(unplayed.asked).toEqual([]);
});

/** A made-up game of 100 moves by each side, going back and forth. */
const LONG = Array(50).fill("Nf3 Nf6 Ng1 Ng8").join(" ");

/**
 * Four copies on a computer so slow that every search takes all the time it's
 * allowed. The ones that get stuck fail half a second later, as the client does.
 */
function slowPool(quick: Scores, isStuck: (depth: number) => boolean, closer?: Closer) {
  const limits: Record<number, number[]> = { 14: [], 16: [] };
  const pool = createStockfishPool(() => {
    const { stockfish } = fakeStockfish(quick, closer);
    let running = true;
    const wait = async ({ depth, limitMs }: { depth: number; limitMs?: () => number }) => {
      const limit = Math.max(1, limitMs!());
      limits[depth]!.push(limit);
      const stuck = isStuck(depth);
      await new Promise((resolve) => setTimeout(resolve, limit + (stuck ? 500 : 0)));
      if (!stuck) return;
      running = false;
      throw new Error("Stockfish didn't answer");
    };
    return {
      ...stockfish,
      isRunning: () => running,
      bestLines: (moves, options) => wait(options).then(() => stockfish.bestLines(moves, options)),
      scoreMove: (moves, move, options) =>
        wait(options).then(() => stockfish.scoreMove(moves, move, options)),
    };
  });
  return { pool, limits };
}

/** The mistakes, and how long they took to find. */
async function timed(game: FinishedGame, pool: Stockfish) {
  vi.useFakeTimers();
  const start = performance.now();
  const found = find(game, pool).then((mistakes) => ({
    mistakes,
    took: performance.now() - start,
  }));
  await vi.runAllTimersAsync();
  return found;
}

// White loses a pawn on every move.
const ALWAYS_LOSING = Object.fromEntries(
  Array.from({ length: 201 }, (_, ply) => [ply, -100 * (ply % 2)]),
);

test("FIND-09: on a computer too slow for any search to finish, it still takes at most 10 seconds", async () => {
  const { pool, limits } = slowPool(ALWAYS_LOSING, () => false);

  const { mistakes, took } = await timed(gameOf(LONG), pool);

  expect(mistakes).toHaveLength(5);
  expect(took).toBeLessThanOrEqual(10_000);
  // The time is shared out, so that no position goes without.
  expect(limits[14]).toHaveLength(200);
  expect(Math.min(...limits[14]!)).toBeGreaterThan(90);
  expect(limits[16]).toHaveLength(10);
  expect(Math.min(...limits[16]!)).toBeGreaterThan(500);
});

test("FIND-09: with a search stuck in each pass too, it still takes at most 10 seconds", async () => {
  const stuck = new Set([14, 16]);
  // The first at each depth gets stuck.
  const { pool } = slowPool(ALWAYS_LOSING, (depth) => stuck.delete(depth));

  const { mistakes, took } = await timed(gameOf(LONG), pool);

  expect(mistakes).toHaveLength(5);
  expect(took).toBeLessThanOrEqual(10_000);
});

test("FIND-08, FIND-09: with no time left, a mistake that was dropped isn't replaced", async () => {
  const played = { 0: 0 };
  const { pool, limits } = slowPool(quickLosses(8, 7, 6, 5, 4, 3), () => false, { played });

  const { mistakes, took } = await timed(gameOf(QUIET), pool);

  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([2, 3, 4, 5]);
  expect(limits[16]).toHaveLength(10);
  expect(took).toBeLessThanOrEqual(10_000);
});

test("FIND-04, FIND-08: the real Stockfish finds a queen given away, and the reply that takes it", async () => {
  const pool = createStockfishPool(() => createStockfish(startEngine()));
  try {
    const game = gameOf("e4 e5 Qh5 Nc6 Qxe5+ Nxe5 d4 Ng6 Nf3 d5 a3 dxe4");

    const [first] = await findMistakes(game, pool, createResults());

    expect(first).toMatchObject({ resultId: "A1", moveNumber: 3, timeLeftMs: 880_000 });
    expect(first!.played.moves.slice(0, 2)).toEqual(["Qxe5+", "Nxe5"]);
    expect(first!.best.moves[0]).not.toBe("Qxe5+");
  } finally {
    pool.quit();
  }
}, 20_000);
