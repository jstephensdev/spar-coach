import { afterEach, expect, test, vi } from "vitest";
import { createStockfish, type EngineProcess } from "../../../src/core/stockfish";

/** Stands in for the engine: records what it's told, and says what we choose. */
function fakeEngine() {
  const sent: string[] = [];
  const engine: EngineProcess & { killed: boolean } = {
    killed: false,
    onLine: null,
    onExit: null,
    send: (command) => sent.push(command),
    kill: () => {
      engine.killed = true;
    },
  };
  const say = (...lines: string[]) => lines.forEach((line) => engine.onLine?.(line));
  const crash = () => engine.onExit?.();
  return { engine, sent, say, crash };
}

/** A client whose engine has started up, and what it's told after that. */
function readyClient() {
  const fake = fakeEngine();
  const stockfish = createStockfish(fake.engine);
  fake.say("uciok", "readyok");
  fake.sent.length = 0;
  return { ...fake, stockfish };
}

const OPTIONS = { depth: 16, count: 3, player: "w" } as const;

afterEach(() => vi.useRealTimers());

test("FACT-01: the engine is given the game's moves, and asked for the best few at a set depth", () => {
  const { stockfish, sent } = readyClient();

  void stockfish.bestLines(["e2e4", "e7e5"], OPTIONS);

  expect(sent).toEqual([
    "setoption name MultiPV value 3",
    "position startpos moves e2e4 e7e5",
    "go depth 16",
  ]);
});

test("FACT-01: each of the best moves has its deepest score and its whole line", async () => {
  const { stockfish, say } = readyClient();
  const found = stockfish.bestLines([], OPTIONS);

  say(
    "info depth 15 seldepth 20 multipv 1 score cp 10 nodes 20 nps 9 hashfull 1 time 4 pv a2a3",
    "info depth 16 seldepth 30 multipv 1 score cp 35 nodes 90 nps 9 hashfull 1 time 9 pv e2e4 e7e5 g1f3",
    "info depth 16 seldepth 30 multipv 2 score cp -20 nodes 90 nps 9 hashfull 1 time 9 pv d2d4 d7d5",
    "info depth 16 seldepth 30 multipv 3 score cp 0 nodes 90 nps 9 hashfull 1 time 9 pv g1f3",
    // A bound is only part of an answer.
    "info depth 16 seldepth 30 multipv 1 score cp 90 lowerbound nodes 95 nps 9 time 9 pv h2h4",
    "info depth 16 currmove e2e4 currmovenumber 1",
    "info string NNUE evaluation enabled",
    "bestmove e2e4 ponder e7e5",
  );

  await expect(found).resolves.toEqual([
    { score: { centipawns: 35 }, moves: ["e2e4", "e7e5", "g1f3"] },
    { score: { centipawns: -20 }, moves: ["d2d4", "d7d5"] },
    { score: { centipawns: 0 }, moves: ["g1f3"] },
  ]);
});

// Stockfish scores a position for the side to move. The coach's are for the player.
test.each([
  ["White on White's move", [], "w", 35, -20],
  ["Black on White's move", [], "b", -35, 20],
  ["White on Black's move", ["e2e4"], "w", -35, 20],
  ["Black on Black's move", ["e2e4"], "b", 35, -20],
] as const)(
  "FACT-01: scores are from the player's side, for %s",
  async (_, moves, player, a, b) => {
    const { stockfish, say } = readyClient();
    const found = stockfish.bestLines(moves, { ...OPTIONS, player });

    say(
      "info depth 16 multipv 1 score cp 35 pv d7d5",
      "info depth 16 multipv 2 score cp -20 pv e7e5",
      "info depth 16 multipv 3 score cp 0 pv c7c5",
      "bestmove d7d5",
    );

    const scores = (await found).map((line) => line.score);
    expect(scores).toEqual([{ centipawns: a }, { centipawns: b }, { centipawns: 0 }]);
  },
);

test.each([
  ["White mating, White to move", [], "mate 3", { mateIn: 3, winner: "w" }],
  ["Black mating, White to move", [], "mate -2", { mateIn: 2, winner: "b" }],
  ["Black mating, Black to move", ["e2e4"], "mate 1", { mateIn: 1, winner: "b" }],
  ["White mating, Black to move", ["e2e4"], "mate -4", { mateIn: 4, winner: "w" }],
] as const)("FACT-02: a forced mate is the moves to it and who mates, for %s", async (...row) => {
  const [, moves, score, expected] = row;
  for (const player of ["w", "b"] as const) {
    const { stockfish, say } = readyClient();
    const found = stockfish.bestLines(moves, { ...OPTIONS, player });

    say(`info depth 16 multipv 1 score ${score} pv d8h4`, "bestmove d8h4");

    expect((await found)[0]!.score).toEqual(expected);
  }
});

test("FACT-04: one chosen move is scored on its own, with the reply that follows it", async () => {
  const { stockfish, sent, say } = readyClient();
  const found = stockfish.scoreMove(["e2e4", "e7e5"], "g2g4", { depth: 16, player: "w" });

  expect(sent).toEqual([
    "setoption name MultiPV value 1",
    "position startpos moves e2e4 e7e5",
    "go depth 16 searchmoves g2g4",
  ]);
  say("info depth 16 multipv 1 score cp -145 pv g2g4 d7d5 d2d3", "bestmove g2g4 ponder d7d5");

  await expect(found).resolves.toEqual({
    score: { centipawns: -145 },
    moves: ["g2g4", "d7d5", "d2d3"],
  });
});

test("FACT-04: a move Stockfish swapped for another isn't given that one's score", async () => {
  const { stockfish, say } = readyClient();
  const found = stockfish.scoreMove([], "a1a5", { depth: 16, player: "w" });
  const rejected = expect(found).rejects.toThrow("Stockfish can't play a1a5 here");

  // What it does with an illegal move.
  say("info depth 16 multipv 1 score cp 41 pv b1c3 b8c6", "bestmove b1c3");

  await rejected;
});

test("FIND-09: a search can be given a time limit, worked out when it starts", () => {
  const { engine, sent, say } = fakeEngine();
  const stockfish = createStockfish(engine);
  let limit = 900;
  void stockfish.scoreMove([], "e2e4", { depth: 16, player: "w", limitMs: () => limit });

  limit = 250.4; // It changed while the engine was starting up.
  say("uciok", "readyok");

  expect(sent.at(-1)).toBe("go depth 16 movetime 250 searchmoves e2e4");
});

test("FIND-09: a search with no time left still gets a moment", () => {
  const { stockfish, sent } = readyClient();

  void stockfish.bestLines([], { ...OPTIONS, limitMs: () => -5 });

  expect(sent.at(-1)).toBe("go depth 16 movetime 1");
});

test("FIND-09: a search cut short keeps the last complete set of lines", async () => {
  const { stockfish, say } = readyClient();
  const found = stockfish.bestLines([], OPTIONS);

  say(
    "info depth 9 multipv 1 score cp 30 pv e2e4 e7e5",
    "info depth 9 multipv 2 score cp 20 pv d2d4 d7d5",
    "info depth 9 multipv 3 score cp 10 pv g1f3 g8f6",
    // Cut off while it was rethinking the best move, so this set doesn't fit together.
    "info depth 10 multipv 1 score cp 45 lowerbound pv d2d4",
    "info depth 9 multipv 2 score cp 30 pv e2e4 e7e5",
    "info depth 9 multipv 3 score cp 10 pv g1f3 g8f6",
    "bestmove d2d4",
  );

  expect((await found).map((line) => line.moves[0])).toEqual(["e2e4", "d2d4", "g1f3"]);
});

test("FACT-01: a position with no moves left is an error, and the next search still works", async () => {
  const { stockfish, say } = readyClient();
  const rejected = expect(stockfish.bestLines([], OPTIONS)).rejects.toThrow("no move");
  say("info depth 0 score mate 0", "bestmove (none)");
  await rejected;

  const next = stockfish.bestLines([], OPTIONS);
  say("info depth 16 multipv 1 score cp 35 pv e2e4", "bestmove e2e4");

  await expect(next).resolves.toHaveLength(1);
});

test("FACT-01: a search waits until the engine is ready", () => {
  const { engine, sent, say } = fakeEngine();
  void createStockfish(engine).bestLines([], OPTIONS);
  expect(sent).toEqual(["uci"]);

  say("uciok");
  expect(sent).toEqual(["uci", "isready"]);

  say("readyok");
  expect(sent.slice(2)).toEqual([
    "setoption name MultiPV value 3",
    "position startpos",
    "go depth 16",
  ]);
});

test("FACT-01: one copy does one search at a time", async () => {
  const { stockfish } = readyClient();
  void stockfish.bestLines([], OPTIONS);

  await expect(stockfish.bestLines([], OPTIONS)).rejects.toThrow("already thinking");
});

test("AGENT-03: if the engine stops, the search fails instead of hanging", async () => {
  const { stockfish, crash } = readyClient();
  const rejected = expect(stockfish.bestLines([], OPTIONS)).rejects.toThrow("Stockfish failed");
  expect(stockfish.isRunning()).toBe(true);

  crash();

  await rejected;
  expect(stockfish.isRunning()).toBe(false);
  await expect(stockfish.bestLines([], OPTIONS)).rejects.toThrow("Stockfish failed");
});

test("AGENT-03: a search with no answer after 30 seconds is given up on, and the engine killed", async () => {
  vi.useFakeTimers();
  const { stockfish, engine } = readyClient();
  let failure: Error | undefined;
  stockfish.bestLines([], OPTIONS).catch((error: Error) => (failure = error));

  await vi.advanceTimersByTimeAsync(29_999);
  expect(failure).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);

  expect(failure?.message).toBe("Stockfish didn't answer");
  expect(stockfish.isRunning()).toBe(false);
  expect(engine.killed).toBe(true);
});

/** Whether a search has failed yet, and why. */
function watch(search: Promise<unknown>) {
  const seen: { failure?: string } = {};
  search.catch((error: Error) => (seen.failure = error.message));
  return seen;
}

test("FIND-09: a search with a time limit is given up on half a second after it", async () => {
  vi.useFakeTimers();
  const { stockfish, engine } = readyClient();
  const seen = watch(stockfish.bestLines([], { ...OPTIONS, limitMs: () => 200 }));

  await vi.advanceTimersByTimeAsync(699);
  expect(seen.failure).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);

  expect(seen.failure).toBe("Stockfish didn't answer");
  expect(engine.killed).toBe(true);
});

test("FIND-09: an engine that never gets ready is given up on after 5 seconds", async () => {
  vi.useFakeTimers();
  const { engine } = fakeEngine();
  const seen = watch(createStockfish(engine).bestLines([], { ...OPTIONS, limitMs: () => 200 }));

  await vi.advanceTimersByTimeAsync(4_999);
  expect(seen.failure).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);

  expect(seen.failure).toBe("Stockfish didn't answer");
});

test("AGENT-06: quitting kills the engine and ends a search in progress", async () => {
  const { stockfish, engine } = readyClient();
  const rejected = expect(stockfish.bestLines([], OPTIONS)).rejects.toThrow("quit");

  stockfish.quit();

  await rejected;
  expect(engine.killed).toBe(true);
});
