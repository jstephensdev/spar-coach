import { Chess } from "chess.js";
import { expect, test } from "vitest";
import type { FinishedGame } from "../../../src/core/backup";
import type { Mistake } from "../../../src/core/mistakeFinder";
import type { Line, Stockfish } from "../../../src/core/stockfish";
import { createTools } from "../../../src/core/tools";

/** A made-up game. White gives away a queen on move 3. */
const GAME: FinishedGame = {
  id: "00000000-0000-4000-8000-000000000001",
  endedAt: 0,
  playerColor: "w",
  outcome: { kind: "win", winner: "b", reason: "resignation" },
  mode: "spar",
  playerRating: 1200,
  botRating: 1200,
  timeLeftAtEndMs: 0,
  moves: (() => {
    const chess = new Chess();
    for (const move of "e4 e5 Qh5 Nc6 Qxe5+ Nxe5 d4 Ng6".split(" ")) chess.move(move);
    return chess.history({ verbose: true }).map(({ color, san, lan }) => ({
      color,
      san,
      uci: lan,
      ...(color === "w" && { timeLeftMs: 585_000 }),
    }));
  })(),
};

const mistake = (moveNumber: number, played: Line, best: Line): Mistake => ({
  resultId: `A${moveNumber}`,
  moveNumber,
  played,
  best,
  timeLeftMs: 585_000,
  position: "Your pieces (White): made up.",
});
const level = (move: string): Line => ({ score: { centipawns: 0 }, moves: [move] });
const QUEEN = mistake(
  3,
  { score: { centipawns: -790 }, moves: ["Qxe5+", "Nxe5", "d4", "Nc6"] },
  {
    score: { centipawns: 35 },
    moves: ["Nf3", "g6", "Qh4", "Be7", "Qg3", "Nf6", "Nc3", "O-O", "Be2", "d6"],
  },
);
const MISTAKES = [
  QUEEN,
  mistake(1, level("e4"), level("d4")),
  mistake(2, level("Qh5"), level("Nf3")),
  mistake(4, level("d4"), level("Nf3")),
];

const EXPLANATION = {
  why_mistake: "It gave away the queen.",
  why_better: "It develops a knight.",
  how_to_improve: "Check what can take the piece.",
};

function start(
  scoreMove: Stockfish["scoreMove"] = async (_, move) => ({
    score: { centipawns: -120 },
    moves: [move, "g7g6"],
  }),
) {
  const asked: [moves: readonly string[], move: string][] = [];
  const stockfish: Stockfish = {
    bestLines: () => Promise.reject(new Error("Not used")),
    scoreMove(moves, move, options) {
      asked.push([moves, move]);
      return scoreMove(moves, move, options);
    },
    isRunning: () => true,
    quit() {},
  };
  const tools = createTools(GAME, stockfish, MISTAKES);
  const run = (name: string, args: unknown = {}) =>
    tools.run({
      id: "c1",
      name,
      arguments: typeof args === "string" ? args : JSON.stringify(args),
    });
  return { tools, run, asked };
}

test("AGENT-02: there are four tools, and any other is an error", async () => {
  const { tools, run } = start();
  const names = ["look_at_mistake", "look_at_better_move", "try_move", "save_explanation"];

  expect(tools.list.map(({ name }) => name)).toEqual(names);
  expect(await run("read_file")).toEqual({
    text: `Error: there's no tool called read_file. Use ${names.join(", ")}.`,
    failedBy: "model",
  });
});

test("FACT-04, FACT-05, FACT-06: look_at_mistake gives the position and what followed", async () => {
  const { text } = await start().run("look_at_mistake", { move_number: 3 });

  expect(text.split("\n")).toEqual([
    "Move 3, with 9:45 left. You played Qxe5+ (-7.90), then Nxe5 d4 Nc6.",
    "What happens: your queen takes the bot's pawn on e5. The bot's knight takes your queen on e5. In all, you lose a queen, and win a pawn.",
    "The position before your move:",
    "Your pieces (White): made up.",
  ]);
});

test("FACT-01, FACT-06: look_at_better_move gives the better move and up to seven that follow", async () => {
  const { text } = await start().run("look_at_better_move", { move_number: 3 });

  expect(text.split("\n")).toEqual([
    "Move 3. You didn't play this, but it was better: Nf3 (+0.35), then g6 Qh4 Be7 Qg3 Nf6 Nc3 O-O.",
    "What happens: nothing is captured.",
  ]);
});

test("AGENT-02, FACT-06: try_move gives Stockfish's score for one other move", async () => {
  const { run, asked } = start();

  const { text } = await run("try_move", { move_number: 3, move: "Nf3" });

  expect(asked).toEqual([[["e2e4", "e7e5", "d1h5", "b8c6"], "g1f3"]]);
  expect(text.split("\n")).toEqual([
    "Move 3. You didn't play this, but if you had: Nf3 (-1.20), then g6.",
    "What happens: nothing is captured.",
  ]);
});

test.each<[string, string, unknown, string]>([
  ["arguments that aren't JSON", "look_at_mistake", "{move", "the arguments aren't valid JSON"],
  [
    "no arguments",
    "look_at_mistake",
    "null",
    "move_number must be one of the mistakes: 1, 2, 3, 4",
  ],
  ["a move that isn't a mistake", "look_at_better_move", { move_number: 9 }, "one of the mistakes"],
  ["no move to try", "try_move", { move_number: 3 }, "move must be one move, such as"],
  ["an illegal move", "try_move", { move_number: 3, move: "Ke3" }, "Ke3 isn't a legal move"],
  // chess.js reads this as passing, which Stockfish can't do.
  ["a pass", "try_move", { move_number: 3, move: "--" }, "-- isn't a legal move"],
  [
    "an empty part",
    "save_explanation",
    { ...EXPLANATION, move_number: 3, why_better: " " },
    "why_better must be text, and can't be empty",
  ],
])("AGENT-03: %s is an error", async (_, name, args, problem) => {
  const { run, asked } = start();

  const { text, failedBy } = await run(name, args);

  expect(text).toMatch(/^Error: /);
  expect(text).toContain(problem);
  expect(failedBy).toBe("model");
  expect(asked).toEqual([]);
});

test("AGENT-03, AGENT-04: a Stockfish failure is an error, and a fifth search is refused", async () => {
  const { run, asked } = start(() => Promise.reject(new Error("Stockfish failed")));
  const tryMove = () => run("try_move", { move_number: 3, move: "Nf3" });

  for (let search = 1; search <= 4; search++) {
    expect(await tryMove()).toMatchObject({ failedBy: "stockfish" });
  }

  expect((await tryMove()).text).toContain("you've tried all 4 moves you can");
  expect(asked).toHaveLength(4);
});

test("CHECK-03, CHECK-05, CHECK-08: explanations can be fixed, and are kept once each, three at most", async () => {
  const { tools, run } = start();
  const save = (move_number: number, changes: object = {}) =>
    run("save_explanation", { ...EXPLANATION, move_number, ...changes });

  await save(3, { why_mistake: "" });
  expect(tools.saved()).toEqual({ moments: [], leftOut: 1 });

  expect((await save(3, { better_move: "Qh4", score: "+9" })).text).toMatch(/^Saved/);
  expect((await save(3)).text).toContain("you've already explained move 3");
  await save(1);
  await save(2);
  expect((await save(4)).text).toContain("you've explained 3 mistakes, which is the most you can");

  const { moments, leftOut } = tools.saved();
  expect(leftOut).toBe(0);
  expect(moments.map(({ moveNumber }) => moveNumber)).toEqual([1, 2, 3]);
  expect(moments[2]).toEqual({
    moveNumber: 3,
    played: QUEEN.played,
    better: QUEEN.best,
    timeLeftMs: 585_000,
    whyMistake: EXPLANATION.why_mistake,
    whyBetter: EXPLANATION.why_better,
    howToImprove: EXPLANATION.how_to_improve,
  });
});
