import { Chess } from "chess.js";
import { expect, test } from "vitest";
import { startEngine } from "../../../src/core/engineProcess";
import { createStockfish, type Line, type Stockfish } from "../../../src/core/stockfish";
import { createStockfishPool } from "../../../src/core/stockfishPool";

const OPTIONS = { depth: 16, count: 3, player: "w" } as const;

/** Lets everything that's ready to happen, happen. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

/** Stands in for the copies of Stockfish. Each search waits to be answered or failed. */
function fakeCopies() {
  type Search = { copy: number; moves: readonly string[]; answer: () => void; crash: () => void };
  const searches: Search[] = [];
  const running: boolean[] = [];
  const start = (): Stockfish => {
    const copy = running.push(true) - 1;
    const search = (moves: readonly string[]) =>
      new Promise<Line[]>((resolve, reject) => {
        searches.push({
          copy,
          moves,
          answer: () => resolve([{ score: { centipawns: copy }, moves: [...moves] }]),
          crash: () => {
            running[copy] = false;
            reject(new Error("Stockfish failed"));
          },
        });
      });
    return {
      bestLines: search,
      scoreMove: async (moves, move) => (await search([...moves, move]))[0]!,
      isRunning: () => running[copy]!,
      quit: () => void (running[copy] = false),
    };
  };
  return { start, searches, running };
}

test("FIND-09: four copies each take a search, and the rest wait their turn", async () => {
  const { start, searches } = fakeCopies();
  const pool = createStockfishPool(start);

  const found = ["a", "b", "c", "d", "e", "f"].map((move) => pool.bestLines([move], OPTIONS));
  await settle();
  expect(searches.map((search) => search.moves[0])).toEqual(["a", "b", "c", "d"]);
  expect(new Set(searches.map((search) => search.copy)).size).toBe(4);

  searches[2]!.answer();
  await settle();
  expect(searches.map((search) => search.moves[0])).toEqual(["a", "b", "c", "d", "e"]);
  expect(searches[4]!.copy).toBe(searches[2]!.copy);

  [0, 1, 3, 4].forEach((index) => searches[index]!.answer());
  await settle();
  searches[5]!.answer();

  // Each caller gets the answer to its own search.
  const lines = await Promise.all(found);
  expect(lines.map(([line]) => line!.moves[0])).toEqual(["a", "b", "c", "d", "e", "f"]);
});

test("FACT-04: a chosen move is scored by the same copies", async () => {
  const { start, searches } = fakeCopies();
  const pool = createStockfishPool(start);

  const found = pool.scoreMove(["e2e4"], "e7e5", { depth: 16, player: "b" });
  await settle();
  searches[0]!.answer();

  await expect(found).resolves.toMatchObject({ moves: ["e2e4", "e7e5"] });
});

test("AGENT-03: a copy that stops fails only its own search, and is replaced", async () => {
  const { start, searches, running } = fakeCopies();
  const pool = createStockfishPool(start, 1);
  const first = pool.bestLines(["a"], OPTIONS);
  const second = pool.bestLines(["b"], OPTIONS);
  const rejected = expect(first).rejects.toThrow("Stockfish failed");
  await settle();

  searches[0]!.crash();
  await rejected;
  await settle();
  searches[1]!.answer();

  await expect(second).resolves.toHaveLength(1);
  expect(running).toEqual([false, true]);
});

test("AGENT-03: a copy that stopped while idle is replaced before the next search", async () => {
  const { start, searches, running } = fakeCopies();
  const pool = createStockfishPool(start, 1);
  running[0] = false;

  const found = pool.bestLines(["a"], OPTIONS);
  await settle();
  expect(searches[0]!.copy).toBe(1);
  searches[0]!.answer();

  await expect(found).resolves.toHaveLength(1);
});

test("AGENT-03: a copy that can't be restarted is an error, and the next search tries again", async () => {
  const { start, searches, running } = fakeCopies();
  let broken = false;
  const pool = createStockfishPool(() => {
    if (broken) throw new Error("Stockfish couldn't be started");
    return start();
  }, 1);
  running[0] = false;
  broken = true;

  // The second is already waiting when the first one fails.
  const failed = [pool.bestLines(["a"], OPTIONS), pool.bestLines(["b"], OPTIONS)];
  await Promise.all(failed.map((search) => expect(search).rejects.toThrow("couldn't be started")));

  broken = false;
  const found = pool.bestLines(["c"], OPTIONS);
  await settle();
  searches[0]!.answer();
  await expect(found).resolves.toHaveLength(1);
});

test("AGENT-03: if a copy can't be started at first, the ones already running are stopped", () => {
  const { start, running } = fakeCopies();

  const create = () =>
    createStockfishPool(() => {
      if (running.length === 2) throw new Error("Stockfish couldn't be started");
      return start();
    });

  expect(create).toThrow("couldn't be started");
  expect(running).toEqual([false, false]);
});

test("AGENT-06: quitting stops every copy and ends the searches still waiting", async () => {
  const { start, running } = fakeCopies();
  const pool = createStockfishPool(start);
  const found = ["a", "b", "c", "d", "e"].map((move) => pool.bestLines([move], OPTIONS));
  const waiting = expect(found[4]).rejects.toThrow("quit");
  await settle();

  pool.quit();

  await waiting;
  expect(running).toEqual([false, false, false, false]);
  expect(pool.isRunning()).toBe(false);
  await expect(pool.bestLines([], OPTIONS)).rejects.toThrow("quit");
});

test("FACT-01, FACT-02, FACT-04: the real Stockfish gives lines, mates and a chosen move's score", async () => {
  const pool = createStockfishPool(() => createStockfish(startEngine()));
  try {
    const opening = ["e2e4", "e7e5"];
    const foolsMate = ["f2f3", "e7e5", "g2g4"];
    const [best, chosen, mate, matedAfter] = await Promise.all([
      pool.bestLines(opening, { ...OPTIONS, depth: 10 }),
      pool.scoreMove(opening, "g2g4", { depth: 10, player: "w" }),
      pool.bestLines(foolsMate, { ...OPTIONS, depth: 10 }),
      pool.scoreMove(["f2f3", "e7e5"], "g2g4", { depth: 10, player: "w" }),
    ]);

    expect(best).toHaveLength(3);
    for (const line of [...best, chosen]) {
      expect(line.moves.length).toBeGreaterThan(1);
      const chess = new Chess();
      // chess.js throws on a move that can't be made.
      for (const move of [...opening, ...line.moves]) chess.move(move);
    }
    expect(chosen.moves[0]).toBe("g2g4");
    expect(mate[0]).toEqual({ score: { mateIn: 1, winner: "b" }, moves: ["d8h4"] });
    expect(matedAfter).toEqual({ score: { mateIn: 1, winner: "b" }, moves: ["g2g4", "d8h4"] });
  } finally {
    pool.quit();
  }
}, 20_000);
