import { Chess, type Color } from "chess.js";
import { expect, test } from "vitest";
import type { FinishedGame, Outcome } from "../../../src/core/backup";
import { startEngine } from "../../../src/core/engineProcess";
import { createResults } from "../../../src/core/results";
import { createStockfish, type Line, type Stockfish } from "../../../src/core/stockfish";
import { createTools } from "../../../src/core/tools";

const RESIGNED: Outcome = { kind: "win", winner: "b", reason: "resignation" };

/** A made-up game. The player has 10 seconds less on the clock before each of their moves. */
function gameOf(text: string, playerColor: Color = "w", outcome = RESIGNED): FinishedGame {
  const chess = new Chess();
  for (const move of text.split(" ")) chess.move(move);
  return {
    id: "00000000-0000-4000-8000-000000000001",
    endedAt: 0,
    playerColor,
    outcome,
    mode: "challenge",
    playerRating: 1204.6,
    botRating: 1310.2,
    timeLeftAtEndMs: 0,
    moves: chess.history({ verbose: true }).map(({ color, san, lan }, ply) => ({
      color,
      san,
      uci: lan,
      ...(color === playerColor && { timeLeftMs: 605_000 - Math.floor(ply / 2) * 10_000 }),
    })),
  };
}

const GAME = "e4 e5 Nf3 Nc6 Bc4";

/** Stands in for Stockfish: gives these lines, and notes what it was asked. */
function fakeStockfish(lines: Line[] = [{ score: { centipawns: 35 }, moves: ["d2d4"] }]) {
  const asked: { moves: readonly string[]; depth: number; count: number; player: Color }[] = [];
  const stockfish: Stockfish = {
    async bestLines(moves, { depth, count, player }) {
      asked.push({ moves, depth, count, player });
      return lines;
    },
    scoreMove: () => Promise.reject(new Error("Not used")),
    isRunning: () => true,
    quit() {},
  };
  return { stockfish, asked };
}

function toolsFor(game: FinishedGame, stockfish = fakeStockfish().stockfish) {
  const results = createResults();
  const tools = createTools(game, stockfish, results);
  const run = (name: string, args: unknown = {}) =>
    tools.run({
      id: "c1",
      name,
      arguments: typeof args === "string" ? args : JSON.stringify(args),
    });
  return { tools, results, run, analyze: (args: unknown) => run("analyze_position", args) };
}

test("AGENT-02: there are two tools, and any other is an error", async () => {
  const { tools, run } = toolsFor(gameOf(GAME));

  expect(tools.list.map((tool) => tool.name)).toEqual(["get_game", "analyze_position"]);
  expect(await run("read_file")).toEqual({
    text: "Error: there's no tool called read_file. Use get_game or analyze_position.",
    askedStockfish: false,
    failedBy: "model",
  });
});

test("AGENT-02: get_game gives the chosen game, with the player's times", async () => {
  const { text, askedStockfish } = await toolsFor(gameOf(GAME)).run("get_game");

  expect(text).toBe(
    [
      "You played White against the bot. You lost by resignation.",
      "Difficulty: Challenge. Your rating: 1205. The bot's rating: 1310.",
      "The moves, with your time left before each of yours:",
      "1. e4 (10:05) e5",
      "2. Nf3 (9:55) Nc6",
      "3. Bc4 (9:45)",
    ].join("\n"),
  );
  expect(askedStockfish).toBe(false);
});

test("AGENT-02: get_game as Black, with hours on the clock", async () => {
  const game = gameOf(GAME, "b", { kind: "win", winner: "b", reason: "checkmate" });
  game.moves[1]!.timeLeftMs = 3_605_900;

  const { text } = await toolsFor(game).run("get_game");

  expect(text).toContain("You played Black against the bot. You won by checkmate.");
  expect(text).toContain("1. e4 e5 (1:00:05)\n2. Nf3 Nc6 (9:55)\n3. Bc4");
});

test.each<[string, Outcome]>([
  ["You lost on time.", { kind: "win", winner: "b", reason: "timeout" }],
  ["You drew by stalemate.", { kind: "draw", reason: "stalemate" }],
  ["You drew by repetition.", { kind: "draw", reason: "threefold" }],
  ["You drew by the fifty-move rule.", { kind: "draw", reason: "fifty-move" }],
  ["You drew by insufficient material.", { kind: "draw", reason: "insufficient-material" }],
])("AGENT-02: get_game says how the game ended: %s", async (expected, outcome) => {
  expect((await toolsFor(gameOf(GAME, "w", outcome)).run("get_game")).text).toContain(expected);
});

test("FACT-01, FACT-03, FACT-05, FACT-06, AGENT-08: a move number gives the position the player faced", async () => {
  const { stockfish, asked } = fakeStockfish([
    { score: { centipawns: 35 }, moves: ["f1b5", "a7a6"] },
    { score: { centipawns: -120 }, moves: ["d2d4"] },
    { score: { centipawns: 0 }, moves: ["b1c3"] },
  ]);
  const { analyze, results } = toolsFor(gameOf(GAME), stockfish);

  const { text, askedStockfish } = await analyze({ move_number: 3 });

  expect(asked).toEqual([
    { moves: ["e2e4", "e7e5", "g1f3", "b8c6"], depth: 16, count: 3, player: "w" },
  ]);
  expect(askedStockfish).toBe(true);
  const lines = text.split("\n");
  expect(lines[0]).toBe("Result A1. The position before your move 3. It's your turn.");
  expect(lines[1]).toMatch(/^Your pieces \(White\): king e1;/);
  expect(lines.slice(6)).toEqual([
    "Stockfish's best moves here, with scores in pawns, where plus is good for you:",
    "1. Bb5 (+0.35), then a6",
    "What happens: nothing is captured.",
    "2. d4 (-1.20)",
    "What happens: nothing is captured.",
    "3. Nc3 (0.00)",
    "What happens: nothing is captured.",
  ]);
  expect(results.get("A1")).toEqual({
    after: ["e4", "e5", "Nf3", "Nc6"],
    lines: [
      { score: { centipawns: 35 }, moves: ["Bb5", "a6"] },
      { score: { centipawns: -120 }, moves: ["d4"] },
      { score: { centipawns: 0 }, moves: ["Nc3"] },
    ],
  });
});

test("AGENT-08: as Black, a move number is Black's move", async () => {
  const { stockfish, asked } = fakeStockfish([{ score: { centipawns: 1 }, moves: ["b8c6"] }]);

  const { text } = await toolsFor(gameOf(GAME, "b"), stockfish).analyze({ move_number: 2 });

  expect(asked[0]).toMatchObject({ moves: ["e2e4", "e7e5", "g1f3"], player: "b" });
  expect(text).toContain("before your move 2. It's your turn.");
});

test("AGENT-08: moves can be tried from there, one or several", async () => {
  const { stockfish, asked } = fakeStockfish([{ score: { centipawns: 1 }, moves: ["g8f6"] }]);
  const { analyze, results } = toolsFor(gameOf(GAME), stockfish);

  const one = await analyze({ move_number: 2, moves: ["Bc4"] });
  // The same move can be written more fully, and is given back in the usual way.
  await analyze({ move_number: 2, moves: ["f1c4", "Bc5", "0-0"] });

  expect(one.text).toContain(
    "Result A1. The position before your move 2, then Bc4. It's the bot's",
  );
  expect(asked[0]!.moves).toEqual(["e2e4", "e7e5", "f1c4"]);
  expect(results.get("A1")!.after).toEqual(["e4", "e5", "Bc4"]);
  expect(asked).toHaveLength(1);
});

test("FACT-02: a forced mate says who mates and in how many moves", async () => {
  const { stockfish } = fakeStockfish([
    { score: { mateIn: 3, winner: "w" }, moves: ["d2d4"] },
    { score: { mateIn: 1, winner: "b" }, moves: ["d2d3"] },
  ]);

  const { text } = await toolsFor(gameOf(GAME), stockfish).analyze({ move_number: 2 });

  expect(text).toContain("1. d4 (you mate in 3)");
  expect(text).toContain("2. d3 (the bot mates in 1)");
});

test("FACT-01: a long line is shortened for the model, but saved whole", async () => {
  const moves = "f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6".split(" ");
  const { stockfish } = fakeStockfish([{ score: { centipawns: 35 }, moves }]);
  const { analyze, results } = toolsFor(gameOf(GAME), stockfish);

  const { text } = await analyze({ move_number: 3 });

  expect(text).toMatch(/1\. Bb5 \(\+0\.35\), then a6 Ba4 Nf6 O-O Be7 Re1 b5\n/);
  expect(results.get("A1")!.lines[0]!.moves).toHaveLength(10);
});

test("AGENT-07, FACT-05: moves that end the game say how, without asking Stockfish", async () => {
  const { stockfish, asked } = fakeStockfish();
  const game = gameOf("e4 e5 Bc4 Nc6 Qh5 Nf6 d3");

  const { text, askedStockfish } = await toolsFor(game, stockfish).analyze({
    move_number: 4,
    moves: ["Qxf7#"],
  });

  expect(text).toMatch(
    /^The position before your move 4, then Qxf7#\. The game is over here\. You won by checkmate\./,
  );
  expect(text).toContain("Your pieces (White): king e1; queen f7;");
  expect(askedStockfish).toBe(false);
  expect(asked).toEqual([]);
});

test.each<[string, unknown, string]>([
  ["arguments that aren't JSON", "{move", "the arguments aren't valid JSON"],
  ["arguments that aren't an object", "null", "move_number must be a whole number from 1 to 3"],
  ["no move number", {}, "move_number must be a whole number from 1 to 3"],
  ["a move number in words", { move_number: "2" }, "a whole number from 1 to 3"],
  ["part of a move number", { move_number: 1.5 }, "a whole number from 1 to 3"],
  ["a move number before the game", { move_number: 0 }, "a whole number from 1 to 3"],
  ["a move number after the game", { move_number: 4 }, "a whole number from 1 to 3"],
  ["moves that aren't a list", { move_number: 1, moves: "e4" }, 'a list, such as ["Bg5", "h6"]'],
  ["a move that isn't text", { move_number: 1, moves: [4] }, 'a list, such as ["Bg5", "h6"]'],
  [
    "an illegal move",
    { move_number: 1, moves: ["Ke2"] },
    "Ke2 isn't a legal move before your move 1",
  ],
  [
    "an illegal move after a legal one",
    { move_number: 1, moves: ["d4", "e4"] },
    "e4 isn't a legal move before your move 1, then d4",
  ],
  // chess.js reads this as passing, which Stockfish can't do.
  ["a pass", { move_number: 1, moves: ["--"] }, "-- isn't a legal move"],
  ["a pass with a mark", { move_number: 1, moves: ["--+"] }, "--+ isn't a legal move"],
  ["a pass with a comment", { move_number: 1, moves: ["--?!"] }, "--?! isn't a legal move"],
])("AGENT-03, AGENT-07: %s is an error, and Stockfish isn't asked", async (_, args, message) => {
  const { stockfish, asked } = fakeStockfish();
  const { analyze, results } = toolsFor(gameOf(GAME), stockfish);

  const { text, askedStockfish } = await analyze(args);

  expect(text).toMatch(/^Error: /);
  expect(text).toContain(message);
  expect(askedStockfish).toBe(false);
  expect(asked).toEqual([]);
  expect(results.get("A1")).toBeUndefined();
});

test("AGENT-08: the last position can be asked about, if it was the player's turn", async () => {
  const { analyze } = toolsFor(gameOf("e4 e5 Nf3 Nc6"));

  expect((await analyze({ move_number: 3 })).text).toContain("before your move 3");
});

test("AGENT-03, AGENT-07: an engine failure is an error, and counts as asking Stockfish", async () => {
  const { stockfish } = fakeStockfish();
  stockfish.bestLines = () => Promise.reject(new Error("Stockfish failed"));
  const { analyze, results } = toolsFor(gameOf(GAME), stockfish);

  expect(await analyze({ move_number: 1 })).toEqual({
    text: "Error: Stockfish couldn't analyze that position. Try again, or use what you have.",
    askedStockfish: true,
    failedBy: "stockfish",
  });
  expect(results.get("A1")).toBeUndefined();
});

test("AGENT-08, FACT-01: the real Stockfish finds the mate in one", async () => {
  const stockfish = createStockfish(startEngine());
  try {
    const { analyze } = toolsFor(gameOf("e4 e5 Bc4 Nc6 Qh5 a6 d3"), stockfish);

    const { text } = await analyze({ move_number: 3, moves: ["Qh5", "a6"] });

    expect(text).toContain("1. Qxf7# (you mate in 1)");
    expect(text).toMatch(/\n3\. /);
  } finally {
    stockfish.quit();
  }
}, 20_000);
