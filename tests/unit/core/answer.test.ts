import { Chess } from "chess.js";
import { expect, test } from "vitest";
import {
  betterMoveFormat,
  checkBetterMoves,
  checkMistakes,
  mistakeFormat,
} from "../../../src/core/answer";
import type { Mistake } from "../../../src/core/mistakeFinder";
import { createResults } from "../../../src/core/results";
import type { Line, Score } from "../../../src/core/stockfish";

/** A made-up game, in which White gives away a queen on move 3 and a rook on move 7. */
const GAME = "e4 e5 Qh5 Nc6 Qxe5+ Nxe5 d4 Ng6 Nf3 d5 h4 dxe4 Rh3 Bxh3".split(" ");
/** The moves before one of White's. */
const before = (moveNumber: number) => GAME.slice(0, (moveNumber - 1) * 2);

const line = (centipawns: number, ...moves: string[]): Line => ({ score: { centipawns }, moves });

/** The run so far: the mistake finder's list, biggest first, and Stockfish's results. */
function run() {
  const results = createResults();
  const mistake = (moveNumber: number, played: Line, ...lines: Line[]): Mistake => ({
    resultId: results.save({ after: before(moveNumber), lines }),
    moveNumber,
    played,
    best: lines[0]!,
    timeLeftMs: 900_000 - moveNumber * 10_000,
    position: "",
  });
  const mistakes = [
    // A1, A2 and A3.
    mistake(
      3,
      line(-790, "Qxe5+", "Nxe5"),
      line(35, "Nf3", "g6"),
      line(20, "Bc4"),
      line(10, "Nc3"),
    ),
    mistake(
      7,
      line(-1250, "Rh3", "Bxh3"),
      line(-610, "Ng5", "h6"),
      line(-640, "Ne5"),
      line(-1250, "Rh3"),
    ),
    mistake(6, line(-600, "h4", "dxe4"), line(-500, "exd5", "Qxd5")),
  ];
  return { results, mistakes };
}

const QUEEN = {
  move_number: 3,
  result_id: "A1",
  better_move: "Nf3",
  why_mistake: "The knight on c6 guards the pawn, so your queen is lost.",
  why_better: "It attacks the pawn and brings out a piece.",
  how_to_improve: "Before you take something, check what guards it.",
};
const ROOK = {
  move_number: 7,
  result_id: "A2",
  better_move: "Ng5",
  why_mistake: "The bishop on c8 can take your rook.",
  why_better: "Your knight moves out of danger.",
  how_to_improve: "Look along the diagonals before you move a piece.",
};

const write = (answer: unknown) => (typeof answer === "string" ? answer : JSON.stringify(answer));
/** Checks an answer about what went wrong. */
const checkWrong = (answer: unknown, { mistakes } = run()) =>
  checkMistakes(write(answer), mistakes);
/** Checks an answer about the better moves, for the queen and rook mistakes. */
const check = (answer: unknown, { results, mistakes } = run()) =>
  checkBetterMoves(write(answer), mistakes.slice(0, 2), results, "w");
/** Checks an answer about the better moves, whose second moment has these changes. */
const checkRook = (changes: object, state = run()) =>
  check({ moments: [QUEEN, { ...ROOK, ...changes }] }, state);

test("ANSWER-01, ANSWER-02, ANSWER-03: what went wrong is given for each moment, in the order played", () => {
  expect(checkWrong({ moments: [ROOK, QUEEN] })).toEqual({
    moments: [
      {
        moveNumber: 3,
        played: line(-790, "Qxe5+", "Nxe5"),
        timeLeftMs: 870_000,
        whyMistake: QUEEN.why_mistake,
        howToImprove: QUEEN.how_to_improve,
      },
      {
        moveNumber: 7,
        played: line(-1250, "Rh3", "Bxh3"),
        timeLeftMs: 830_000,
        whyMistake: ROOK.why_mistake,
        howToImprove: ROOK.how_to_improve,
      },
    ],
    leftOut: 0,
    problems: [],
  });
});

test("ANSWER-01, ANSWER-02: the better move is given for each moment, in the order played", () => {
  expect(check({ moments: [ROOK, QUEEN] })).toEqual({
    moments: [
      { moveNumber: 3, better: line(35, "Nf3", "g6"), whyBetter: QUEEN.why_better },
      { moveNumber: 7, better: line(-610, "Ng5", "h6"), whyBetter: ROOK.why_better },
    ],
    leftOut: 0,
    problems: [],
  });
});

/** The parts of a moment that a format asks for. */
const partsIn = (format: string) => {
  const example = JSON.parse(format.match(/\{[^]*\}/)![0]) as { moments: object[] };
  return Object.keys(example.moments[0]!);
};

test("CHECK-01: the formats given to the model have every part that's checked", () => {
  expect(partsIn(mistakeFormat(3))).toEqual(["move_number", "why_mistake", "how_to_improve"]);
  expect(partsIn(betterMoveFormat(3))).toEqual([
    "move_number",
    "result_id",
    "better_move",
    "why_better",
  ]);
});

test("CHECK-01: the format has no real-looking ID or move that could be copied", () => {
  expect(betterMoveFormat(3)).not.toMatch(/"A\d+"/);
  expect(betterMoveFormat(3)).not.toMatch(/"[KQRBN]?[a-h][1-8]"/);
});

test("ANSWER-02: the format asks for something to check before moving", () => {
  const example = JSON.parse(mistakeFormat(3).match(/\{[^]*\}/)![0]) as {
    moments: { how_to_improve: string }[];
  };

  expect(example.moments[0]!.how_to_improve).toBe(
    "One thing to check before moving that would have caught this mistake.",
  );
});

test.each([
  [1, "with one moment:"],
  [2, "with two moments:"],
  [3, "with two or three moments:"],
  [5, "with two or three moments:"],
])("ANSWER-01: for %i found, the format asks for an answer %s", (mistakeCount, expected) => {
  expect(mistakeFormat(mistakeCount)).toContain(expected);
});

test.each([
  ["in a code block", (json: string) => `\`\`\`json\n${json}\n\`\`\``],
  ["with words around it", (json: string) => `Here's your review:\n${json}\nGood luck!`],
  ["with braces before it", (json: string) => `I'll use {A1} and {"A2"}, then {\n${json}`],
  ["with braces after it", (json: string) => `${json}\nScores are from {A1}. :-}`],
  ["with braces in its words", (json: string) => json.replace("The bishop", 'A \\"}{\\" bishop')],
])("CHECK-01: an answer %s can still be read", (_, wrap) => {
  const { moments, problems } = check(wrap(JSON.stringify({ moments: [QUEEN, ROOK] })));

  expect(moments).toHaveLength(2);
  expect(problems).toEqual([]);
});

test("CHECK-01: if the answer is written more than once, the last one counts", () => {
  const draft = JSON.stringify({ moments: [{ ...QUEEN, result_id: "A9" }] });
  const final = JSON.stringify({ moments: [QUEEN, ROOK] });

  const { moments, problems } = check(`Draft:\n${draft}\nFinal:\n${final}\n{"done": true}`);

  expect(moments).toHaveLength(2);
  expect(problems).toEqual([]);
});

test.each([
  ["nothing", ""],
  ["only words", "Your queen was lost on move 3."],
  ["half an answer", '{"moments": [{"move_number": 3'],
  ["no list of moments", { answer: [QUEEN] }],
  ["a list with nothing in it", { moments: [] }],
])("CHECK-01, CHECK-06: %s gives no moments, and the model is told", (_, answer) => {
  for (const { moments, leftOut, problems } of [checkWrong(answer), check(answer)]) {
    expect(moments).toEqual([]);
    expect(leftOut).toBe(0);
    expect(problems).toHaveLength(1);
  }
});

test.each([
  ["result_id", undefined],
  ["result_id", 2],
  ["better_move", undefined],
  ["better_move", " "],
  ["why_better", ""],
])("CHECK-01, ANSWER-02: a better move whose %s is %j fails", (part, value) => {
  const { moments, leftOut, problems } = checkRook({ [part]: value });

  expect(moments.map((moment) => moment.moveNumber)).toEqual([3]);
  expect(leftOut).toBe(1);
  expect(problems).toEqual([`Moment 2: ${part} must be text, and can't be empty.`]);
});

test.each([
  ["why_mistake", undefined],
  ["how_to_improve", ["Look first."]],
])("ANSWER-02: a mistake whose %s is %j fails", (part, value) => {
  const { moments, leftOut, problems } = checkWrong({
    moments: [QUEEN, { ...ROOK, [part]: value }],
  });

  expect(moments.map((moment) => moment.moveNumber)).toEqual([3]);
  expect(leftOut).toBe(1);
  expect(problems).toEqual([`Moment 2: ${part} must be text, and can't be empty.`]);
});

test.each([[null], ["Move 7"], [7]])("CHECK-01: a moment that's %j fails", (moment) => {
  const answer = { moments: [QUEEN, moment] };

  for (const { moments, leftOut, problems } of [checkWrong(answer), check(answer)]) {
    expect(moments).toHaveLength(1);
    expect(leftOut).toBe(1);
    expect(problems.length).toBeGreaterThan(0);
  }
});

test.each(["Result A2", "result A2"])("CHECK-01: the ID can be written as %j", (result_id) => {
  const { moments, problems } = checkRook({ result_id });

  expect(moments.map((moment) => moment.moveNumber)).toEqual([3, 7]);
  expect(problems).toEqual([]);
});

test.each(["A9", "Result A9"])("CHECK-02: an ID that doesn't exist fails: %j", (result_id) => {
  const { moments, problems } = checkRook({ result_id });

  expect(moments).toHaveLength(1);
  expect(problems).toEqual(["Moment 2: there's no result A9. The result for move 7 is A2."]);
});

test("CHECK-02: a result for another position fails, even if it lists the move", () => {
  const state = run();
  const id = state.results.save({ after: [...before(7), "Ng5", "h6"], lines: [line(0, "Ng5")] });

  for (const result_id of [id, "A1"]) {
    const { moments, problems } = checkRook({ result_id }, state);
    expect(moments).toHaveLength(1);
    expect(problems).toEqual([
      `Moment 2: result ${result_id} isn't for the position before move 7. The result for move 7 is A2.`,
    ]);
  }
});

test("CHECK-02: another result for the same position passes, with its own score", () => {
  const state = run();
  const result_id = state.results.save({ after: before(7), lines: [line(-590, "Nc3", "Bb4")] });

  const { moments, problems } = checkRook({ result_id, better_move: "Nc3" }, state);

  expect(problems).toEqual([]);
  expect(moments[1]!.better).toEqual(line(-590, "Nc3", "Bb4"));
});

test.each(["Qe2", "f3g5"])("CHECK-02: %s fails, as the result doesn't list it that way", (move) => {
  const { moments, problems } = checkRook({ better_move: move });

  expect(moments).toHaveLength(1);
  expect(problems).toEqual([`Moment 2: result A2 doesn't list ${move}. It lists Ng5, Ne5, Rh3.`]);
});

test("CHECK-02: a move further along a line isn't one that the result lists", () => {
  expect(checkRook({ better_move: "h6" }).moments).toHaveLength(1);
});

test("CHECK-02: marks after a move, such as + or !, don't matter", () => {
  const state = run();
  const result_id = state.results.save({ after: before(7), lines: [line(-590, "Bb5+")] });

  for (const better_move of ["Bb5", "Bb5+", "Bb5+!", " Bb5# "]) {
    const { moments } = checkRook({ result_id, better_move }, state);
    expect(moments[1]!.better.moves[0]).toBe("Bb5+");
  }
});

test("CHECK-03: scores come from the results, whatever the model writes", () => {
  const changes = { score: "+9.00", played: "Nh4", why_better: "It's worth +9." };

  expect(checkRook(changes).moments[1]!.better.score).toEqual({ centipawns: -610 });
  const { moments } = checkWrong({ moments: [QUEEN, { ...ROOK, ...changes }] });
  expect(moments[1]!.played).toEqual(line(-1250, "Rh3", "Bxh3"));
});

test("CHECK-04: the model is told about everything that failed at once", () => {
  const { problems } = check({
    moments: [
      { ...QUEEN, better_move: "Qe2", why_better: "" },
      { ...ROOK, result_id: "A9" },
    ],
  });

  expect(problems).toHaveLength(3);
});

test("CHECK-05, CHECK-06: if none pass, there are no moments", () => {
  const { moments, leftOut } = check({
    moments: [
      { ...QUEEN, result_id: "A9" },
      { ...ROOK, result_id: "A9" },
    ],
  });

  expect(moments).toEqual([]);
  expect(leftOut).toBe(2);
});

test("CHECK-07: the move that was played isn't a better move", () => {
  const { moments, problems } = checkRook({ better_move: "Rh3" });

  expect(moments).toHaveLength(1);
  expect(problems).toEqual(["Moment 2: Rh3 is the move that was played, so it can't be better."]);
});

test.each([[5], [99], ["7"], [undefined]])(
  "CHECK-08: move_number %j isn't one of the mistakes found, so it fails",
  (move_number) => {
    const { moments, leftOut, problems } = checkWrong({
      moments: [QUEEN, { ...ROOK, move_number }],
    });

    expect(moments).toHaveLength(1);
    expect(leftOut).toBe(1);
    expect(problems).toEqual(["Moment 2: move_number must be one of the mistakes: 3, 6, 7."]);
  },
);

test("CHECK-08: the same mistake twice counts once", () => {
  const { moments, leftOut, problems } = checkWrong({ moments: [QUEEN, QUEEN, ROOK] });

  expect(moments.map((moment) => moment.moveNumber)).toEqual([3, 7]);
  expect(leftOut).toBe(0);
  expect(problems).toEqual(["Moment 2: move 3 already has a moment."]);
});

const mate = (mateIn: number, winner: "w" | "b"): Score => ({ mateIn, winner });
test.each<[better: Score, played: Score, passes: boolean]>([
  [{ centipawns: -99 }, { centipawns: -100 }, true],
  [{ centipawns: -100 }, { centipawns: -100 }, false],
  [{ centipawns: -101 }, { centipawns: -100 }, false],
  // Scores over 10 pawns still count in full here, unlike in FIND-06.
  [{ centipawns: 1500 }, { centipawns: 1200 }, true],
  [mate(5, "w"), { centipawns: 2000 }, true],
  [{ centipawns: 2000 }, mate(5, "w"), false],
  [mate(2, "w"), mate(5, "w"), true],
  [mate(5, "w"), mate(2, "w"), false],
  [{ centipawns: -2000 }, mate(5, "b"), true],
  [mate(5, "b"), mate(1, "b"), true],
  [mate(1, "b"), mate(5, "b"), false],
  [mate(3, "b"), mate(3, "b"), false],
])("CHECK-09: %j instead of %j passes: %j", (score, playedScore, passes) => {
  const state = run();
  state.mistakes[1]!.played = { score: playedScore, moves: ["Rh3"] };
  const result_id = state.results.save({ after: before(7), lines: [{ score, moves: ["Ng5"] }] });

  const { moments, problems } = checkRook({ result_id }, state);

  expect(moments).toHaveLength(passes ? 2 : 1);
  expect(problems).toEqual(
    passes ? [] : ["Moment 2: Ng5 doesn't score higher than Rh3, the move that was played."],
  );
});

test("CHECK-09: for Black, scores are compared from Black's side", () => {
  const results = createResults();
  const after = ["e4"];
  const better: Line = { score: mate(4, "b"), moves: ["e5"] };
  const id = results.save({ after, lines: [better] });
  const mistake = { ...run().mistakes[0]!, resultId: id, moveNumber: 1, best: better };
  mistake.played = { score: mate(4, "w"), moves: ["g5"] };
  const answer = { moments: [{ ...QUEEN, move_number: 1, result_id: id, better_move: "e5" }] };

  const { moments } = checkBetterMoves(JSON.stringify(answer), [mistake], results, "b");

  expect(moments).toHaveLength(1);
});

test("ANSWER-01: one moment is too few if there were more mistakes, but it's still given", () => {
  const { moments, leftOut, problems } = checkWrong({ moments: [QUEEN] });

  expect(moments).toHaveLength(1);
  expect(leftOut).toBe(0);
  expect(problems).toEqual(["Give two or three moments, not 1."]);
});

test("ANSWER-01: one moment is enough if only one mistake was found", () => {
  const { results, mistakes } = run();

  const state = { results, mistakes: [mistakes[0]!] };

  expect(checkWrong({ moments: [QUEEN] }, state).problems).toEqual([]);
  expect(check({ moments: [QUEEN] }, state).problems).toEqual([]);
});

test("ANSWER-01: with more than three, the first three that pass are given", () => {
  const state = run();
  state.mistakes.push({ ...state.mistakes[0]!, moveNumber: 5, played: line(-590, "Nf3") });
  const PAWN = { ...QUEEN, move_number: 6 };
  const KNIGHT = { ...QUEEN, move_number: 5 };
  const answer = { moments: [ROOK, PAWN, QUEEN, KNIGHT] };

  const { moments, leftOut, problems } = checkWrong(answer, state);

  expect(moments.map((moment) => moment.moveNumber)).toEqual([3, 6, 7]);
  expect(leftOut).toBe(0);
  expect(problems).toEqual(["Give two or three moments, not 4."]);
});

test("CHECK-02: the made-up game in these tests can really be played", () => {
  const chess = new Chess();
  for (const move of GAME) chess.move(move);

  expect(chess.history()).toEqual(GAME);
});
