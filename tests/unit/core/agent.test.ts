import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Chess } from "chess.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { coachGame } from "../../../src/core/agent";
import type { FinishedGame } from "../../../src/core/backup";
import { startEngine } from "../../../src/core/engineProcess";
import { createModel, type Message, type Model, type Reply } from "../../../src/core/model";
import { createStockfish, type Stockfish } from "../../../src/core/stockfish";
import { createStockfishPool } from "../../../src/core/stockfishPool";

/** A made-up game. White gives away a queen on move 3, then a rook on move 7. */
const MOVES = "e4 e5 Qh5 Nc6 Qxe5+ Nxe5 d4 Ng6 Nf3 d5 h4 dxe4 Rh3 Bxh3";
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
    for (const move of MOVES.split(" ")) chess.move(move);
    return chess.history({ verbose: true }).map(({ color, san, lan }, ply) => ({
      color,
      san,
      uci: lan,
      ...(color === "w" && { timeLeftMs: 600_000 - ply * 45_000 }),
    }));
  })(),
};

/**
 * Stands in for Stockfish. Before move 7 White is ahead by 5 pawns, and before move 3 by 3,
 * then level, so the finder's list has move 7 as A1, then move 3 as A2.
 */
function fakeStockfish(scores: Record<number, number> = { 4: 300, 12: 500 }) {
  const bestLines = vi.fn<Stockfish["bestLines"]>(async (moves) => [
    { score: { centipawns: scores[moves.length] ?? 0 }, moves: [moves.length ? "a2a3" : "a2a4"] },
  ]);
  const stockfish: Stockfish = {
    bestLines,
    scoreMove: async (_, move) => ({ score: { centipawns: 0 }, moves: [move] }),
    isRunning: () => true,
    quit() {},
  };
  return { stockfish, bestLines };
}

const moment = (move_number: number, result_id: string, changes: object = {}) => ({
  move_number,
  result_id,
  better_move: "a3",
  why_mistake: `Why ${move_number} was a mistake.`,
  why_better: "Why it's better.",
  how_to_improve: "What to do next time.",
  ...changes,
});
const ROOK = moment(7, "A1");
const QUEEN = moment(3, "A2");

const answer = (...moments: object[]): Reply => ({
  content: JSON.stringify({ moments }),
  toolCalls: [],
});
let calls = 0;
/** Uses tools, once for each of these. */
const use = (...uses: [name: string, args?: object | string][]): Reply => ({
  content: "",
  toolCalls: uses.map(([name, args = {}]) => ({
    id: `c${++calls}`,
    name,
    arguments: typeof args === "string" ? args : JSON.stringify(args),
  })),
});
const analyze = (move_number = 3): [string, object] => ["analyze_position", { move_number }];

type Prepared = Reply | Error | (() => Promise<Reply>);

/** Stands in for the model, with prepared replies. The last one repeats. */
function fakeModel(...replies: Prepared[]) {
  const turns: { messages: Message[]; tools: string[]; canUseTools: boolean }[] = [];
  const model: Model = {
    async chat(messages, { tools = [], canUseTools = true } = {}) {
      const reply = replies[Math.min(turns.length, replies.length - 1)]!;
      turns.push({
        messages: structuredClone([...messages]),
        tools: tools.map((tool) => tool.name),
        canUseTools,
      });
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply() : reply;
    },
  };
  return { model, turns };
}

/** The last thing the model had been told by one of its turns, counting from 1. */
const toldBy = (turns: { messages: Message[] }[], turn: number) =>
  turns[turn - 1]!.messages.at(-1)!.content;

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("AGENT-01, ANSWER-01: it starts with the mistakes found, and gives the model's moments in order", async () => {
  const { model, turns } = fakeModel(answer(ROOK, QUEEN));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({
    kind: "explained",
    leftOut: 0,
    moments: [
      { moveNumber: 3, whyMistake: "Why 3 was a mistake.", better: { score: { centipawns: 300 } } },
      { moveNumber: 7, whyMistake: "Why 7 was a mistake.", better: { score: { centipawns: 500 } } },
    ],
  });
  // One question about what went wrong, then one about the better moves.
  expect(turns).toHaveLength(2);
  for (const { messages } of turns) {
    expect(messages.map(({ role }) => role)).toEqual(["system", "user"]);
    expect(messages[0]!.content).toContain("chess coach");
  }
  expect(turns[0]!.messages[0]!.content).toContain('"why_mistake"');
  expect(turns[1]!.messages[0]!.content).toContain('"result_id"');
});

test("AGENT-01, FACT-01, FACT-05, FACT-06: each mistake comes with its facts, biggest first", async () => {
  const { model, turns } = fakeModel(answer(ROOK, QUEEN));

  await coachGame(GAME, fakeStockfish().stockfish, model);

  const told = turns[0]!.messages[1]!.content;
  expect(told).toContain("You played White. You lost by resignation.");
  expect(told.indexOf("Move 7")).toBeLessThan(told.indexOf("Move 3"));
  expect(told).toContain(
    [
      "Move 3, with 7:00 left. You played Qxe5+ (0.00).",
      "What happens: your queen takes the bot's pawn on e5.",
      "The position before it:",
      "Your pieces (White): king e1; queen h5;",
    ].join("\n"),
  );
  expect(told).toContain("Result A2. Stockfish's best moves there:\n1. a3 (+3.00)");
  expect(turns[1]!.messages[1]!.content).toContain(
    "Result A2. Stockfish's best moves there:\n1. a3 (+3.00)\nWhat happens: nothing is captured.",
  );
  // Moves are never written the way Stockfish does.
  for (const { messages } of turns) {
    expect(messages[1]!.content).not.toMatch(/\b[a-h][1-8][a-h][1-8]\b/);
  }
});

test("AGENT-09: what followed the move played is never shown with what would follow a better move", async () => {
  const { stockfish } = fakeStockfish();
  // It asks Stockfish about the mistake's own position before it answers the first question.
  const { model, turns } = fakeModel(use(analyze(3)), answer(ROOK, QUEEN));
  const following: Stockfish = {
    ...stockfish,
    // The move played is one of the best moves too.
    bestLines: async (moves, options) =>
      moves.length === 4
        ? [
            { score: { centipawns: 300 }, moves: ["a2a3", "h7h6"] },
            { score: { centipawns: 0 }, moves: ["h5e5", "c6e5"] },
          ]
        : stockfish.bestLines(moves, options),
  };

  await coachGame(GAME, following, model);

  expect(turns).toHaveLength(3);
  const wrong = turns[0]!.messages[1]!.content;
  expect(wrong).toContain("You played Qxe5+ (0.00), then Nxe5.\nWhat happens: your queen takes");
  expect(wrong).toMatch(/^1\. a3 \(\+3\.00\)$/m);
  expect(wrong).not.toContain("h6");
  const found = toldBy(turns, 2);
  expect(found).toMatch(/\n1\. a3 \(\+3\.00\)\n2\. Qxe5\+ \(0\.00\)$/);
  const better = turns[2]!.messages[1]!.content;
  expect(better).toContain("You played Qxe5+ (0.00).\nThe position before it:");
  expect(better).toContain(
    "1. a3 (+3.00), then h6\nWhat happens: nothing is captured.\n2. Qxe5+ (0.00)",
  );
  expect(better).not.toContain("Nxe5");
});

test("ANSWER-01, ANSWER-05: the model is asked for only as many moments as there are mistakes", async () => {
  const one = fakeModel(answer(ROOK));
  const two = fakeModel(answer(ROOK, QUEEN));

  await coachGame(GAME, fakeStockfish({ 12: 500 }).stockfish, one.model);
  await coachGame(GAME, fakeStockfish().stockfish, two.model);

  const forOne = one.turns[0]!.messages[0]!.content;
  expect(forOne).toContain("There's only one mistake, so explain that one.");
  expect(forOne).toContain("with one moment:");
  expect(forOne).not.toContain("two or three with");
  const forTwo = two.turns[0]!.messages[0]!.content;
  expect(forTwo).toContain("There are two mistakes, so explain both.");
  expect(forTwo).toContain("with two moments:");
});

test("ANSWER-02: the model is asked for something to check before moving", async () => {
  const { model, turns } = fakeModel(answer(ROOK, QUEEN));

  await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(turns[0]!.messages[0]!.content).toContain(
    "- one thing to check before moving that would have caught this mistake",
  );
});

test("FACT-01: the model is shown at most seven of the moves that follow", async () => {
  const { stockfish } = fakeStockfish();
  const long = "h5f3 g8f6 b1c3 f8b4 f1c4 e8g8 g1e2 d7d6 e1g1 c8g4".split(" ");
  const { model, turns } = fakeModel(answer(ROOK, QUEEN));

  await coachGame(
    GAME,
    {
      ...stockfish,
      bestLines: async (moves, options) =>
        moves.length === 4
          ? [{ score: { centipawns: 300 }, moves: long }]
          : stockfish.bestLines(moves, options),
    },
    model,
  );

  const told = turns[1]!.messages[1]!.content;
  expect(told).toContain("1. Qf3 (+3.00), then Nf6 Nc3 Bb4 Bc4 O-O Nge2 d6");
  expect(told).not.toContain("d6 O-O");
});

test("FIND-07: with no mistakes, the model isn't asked", async () => {
  const { model, turns } = fakeModel(answer());

  const coaching = await coachGame(GAME, fakeStockfish({}).stockfish, model);

  expect(coaching).toEqual({ kind: "no-mistakes" });
  expect(turns).toHaveLength(0);
});

test("FIND-10: if the mistakes can't be found, the run ends with the error", async () => {
  const { stockfish } = fakeStockfish();
  const { model, turns } = fakeModel(answer(ROOK, QUEEN));
  const bestLines = () => Promise.reject(new Error("Stockfish failed"));

  await expect(coachGame(GAME, { ...stockfish, bestLines }, model)).rejects.toThrow(
    "Stockfish failed",
  );
  expect(turns).toHaveLength(0);
});

test("AGENT-02: it can use its tools, and gets each call's result", async () => {
  const { model, turns } = fakeModel(use(["get_game"], analyze(7)), answer(ROOK, QUEEN));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching.kind).toBe("explained");
  // The last is the second question.
  expect(turns.map((turn) => turn.canUseTools)).toEqual([true, true, false]);
  const [asked, game, position] = turns[1]!.messages.slice(-3);
  expect(asked).toMatchObject({ role: "assistant", toolCalls: [{}, {}] });
  const ids = (asked as Reply).toolCalls.map((call) => call.id);
  expect(game).toMatchObject({ role: "tool", toolCallId: ids[0] });
  expect(game!.content).toContain("1. e4");
  expect(position).toMatchObject({ role: "tool", toolCallId: ids[1] });
  expect(position!.content).toContain("Result A3.");
});

test("CHECK-02: a moment can use a result from the model's own question", async () => {
  const { model } = fakeModel(use(analyze(7)), answer(moment(7, "A3"), QUEEN));

  expect(await coachGame(GAME, fakeStockfish().stockfish, model)).toMatchObject({
    kind: "explained",
    leftOut: 0,
  });
});

test.each<[string, Reply, string]>([
  ["arguments that can't be read", use(["analyze_position", "{"]), "aren't valid JSON"],
  [
    "an illegal move",
    use(["analyze_position", { move_number: 3, moves: ["Ke3"] }]),
    "Ke3 isn't a legal move",
  ],
  ["a tool that doesn't exist", use(["read_file"]), "there's no tool called read_file"],
])("AGENT-03: %s goes back as an error, and the run carries on", async (_, reply, error) => {
  const { model, turns } = fakeModel(reply, answer(ROOK, QUEEN));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(toldBy(turns, 2)).toContain(error);
  expect(coaching.kind).toBe("explained");
});

test("AGENT-03: Stockfish failing on a question goes back as an error, and the run carries on", async () => {
  const { stockfish, bestLines } = fakeStockfish();
  const { model, turns } = fakeModel(
    async () => {
      bestLines.mockRejectedValueOnce(new Error("Stockfish failed"));
      return use(analyze());
    },
    answer(ROOK, QUEEN),
  );

  const coaching = await coachGame(GAME, stockfish, model);

  expect(toldBy(turns, 2)).toContain("Stockfish couldn't analyze that position");
  expect(coaching.kind).toBe("explained");
});

test("AGENT-04, AGENT-05, AGENT-07: after 2 turns, even with failed calls, it gets a last one without tools", async () => {
  const replies = Array.from({ length: 2 }, () => use(["read_file"]));
  const { model, turns } = fakeModel(...replies, answer(ROOK, QUEEN));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching.kind).toBe("explained");
  expect(turns.map((turn) => turn.canUseTools)).toEqual([true, true, false, false]);
  expect(toldBy(turns, 3)).toContain("Write your answer now");
  expect(toldBy(turns, 2)).not.toContain("Write your answer now");
});

test("AGENT-04, AGENT-05: after 4 positions, it gets a last turn without tools", async () => {
  const { stockfish, bestLines } = fakeStockfish();
  let found = 0;
  const { model, turns } = fakeModel(
    async () => {
      found = bestLines.mock.calls.length;
      return use(...Array.from({ length: 5 }, () => analyze()), ["get_game"]);
    },
    answer(ROOK, QUEEN),
  );

  const coaching = await coachGame(GAME, stockfish, model);

  expect(coaching.kind).toBe("explained");
  expect(bestLines.mock.calls.length - found).toBe(4);
  expect(turns.map((turn) => turn.canUseTools)).toEqual([true, false, false]);
  // Every call has to get a reply, or a service may refuse the conversation.
  const [fourth, fifth, game] = turns[1]!.messages.slice(-3);
  expect(fourth!.content).toContain("Result A6.");
  expect(fifth!.content).toContain("Error: you've asked about all 4 positions");
  expect(game!.content).toContain("Write your answer now");
});

test("AGENT-07: calls that don't reach Stockfish don't use up a position", async () => {
  const illegal: [string, object] = ["analyze_position", { move_number: 3, moves: ["Ke3"] }];
  const { model, turns } = fakeModel(
    use(...Array.from({ length: 5 }, () => illegal), analyze(), analyze(), analyze()),
    use(analyze()),
    answer(ROOK, QUEEN),
  );

  await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(turns.map((turn) => turn.canUseTools)).toEqual([true, true, false, false]);
  expect(toldBy(turns, 3)).toContain("Result A6.");
});

test("AGENT-05: tools it asks for on its last turn aren't run", async () => {
  const { stockfish, bestLines } = fakeStockfish();
  const replies = Array.from({ length: 2 }, () => use(["get_game"]));
  const { model, turns } = fakeModel(...replies, use(analyze()), answer(ROOK, QUEEN));

  const coaching = await coachGame(GAME, stockfish, model);

  // It had no answer, so it's given its one chance to fix that.
  expect(coaching.kind).toBe("explained");
  expect(turns).toHaveLength(5);
  expect(turns[3]!.canUseTools).toBe(false);
  expect(bestLines).not.toHaveBeenLastCalledWith(expect.anything(), {
    depth: 16,
    count: 3,
    player: "w",
  });
  // Asking for tools here, with no results after it, would be refused by some services.
  expect(turns[3]!.messages.at(-2)).not.toHaveProperty("toolCalls");
  expect(turns[3]!.messages.at(-2)!.content).not.toBe("");
});

const BOTH = answer(ROOK, QUEEN);
/** Fails the second question's check, as there's no such result. */
const BAD_RESULT = answer(ROOK, moment(3, "A9"));
/** Fails the first question's check, as nothing went wrong on move 5. */
const BAD_MOVE = answer(ROOK, moment(5, "A9"));

test.each([
  ["first", [], BAD_MOVE, "- Moment 2: move_number must be one of the mistakes: 3, 7."],
  ["second", [BOTH], BAD_RESULT, "- Moment 2: there's no result A9. The result for move 3 is A2."],
])(
  "CHECK-04: a %s answer that fails gets one fix, without tools, told what failed",
  async (_, before, bad, problem) => {
    const { model, turns } = fakeModel(...before, bad, BOTH);

    const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

    expect(coaching).toMatchObject({ kind: "explained", leftOut: 0, moments: [{}, {}] });
    expect(turns.map((turn) => turn.canUseTools)).toEqual([true, false, false]);
    const [first, fix] = turns[before.length + 1]!.messages.slice(-2);
    expect(first).toEqual({ role: "assistant", content: bad.content });
    expect(fix!.role).toBe("user");
    expect(fix!.content).toContain(problem);
  },
);

test("CHECK-05: a moment that still fails is left out, and counted, with no third chance", async () => {
  const { model, turns } = fakeModel(BOTH, BAD_RESULT);

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({ kind: "explained", leftOut: 1, moments: [{ moveNumber: 7 }] });
  expect(turns).toHaveLength(3);
});

test("CHECK-05: a mistake with no better move, even after the fix, is left out and counted", async () => {
  const { model } = fakeModel(BOTH, answer(ROOK));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({ kind: "explained", leftOut: 1, moments: [{ moveNumber: 7 }] });
});

test.each([
  ["one of two", [ROOK, moment(5, "A9")], [ROOK], 1],
  ["one of three", [ROOK, QUEEN, moment(5, "A9")], [ROOK, QUEEN], 1],
  ["only a repeat", [ROOK, QUEEN, QUEEN], [ROOK, QUEEN], 0],
  ["one that failed, for one that passes", [ROOK, moment(5, "A9")], [ROOK, QUEEN], 0],
])("CHECK-05: a fix that drops %s is counted right", async (_, first, second, leftOut) => {
  const { model } = fakeModel(answer(...first), answer(...second));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({ kind: "explained", leftOut });
});

test("AGENT-05: every request has the same tools, so the service can reuse what it has read", async () => {
  const uses = [use(["get_game"]), use(["get_game"])];
  const { model, turns } = fakeModel(...uses, answer(moment(3, "A9")));

  await coachGame(GAME, fakeStockfish().stockfish, model);

  // The most there can be: three to answer the first question, one for the second, and two fixes.
  const both = ["get_game", "analyze_position"];
  expect(turns.map((turn) => turn.tools)).toEqual(Array(6).fill(both));
  expect(turns.map((turn) => turn.canUseTools)).toEqual([true, true, ...Array(4).fill(false)]);
});

test("CHECK-05: a fix that's worse than the first answer isn't used", async () => {
  const sorry: Reply = { content: "Sorry about that!", toolCalls: [] };
  const { model } = fakeModel(answer(ROOK, QUEEN, moment(5, "A9")), sorry, BOTH);

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({ kind: "explained", leftOut: 1, moments: [{}, {}] });
});

test("CHECK-06, PAGE-11: if none pass, the mistakes are given without explanations", async () => {
  const { model } = fakeModel(answer(moment(7, "A9"), moment(3, "A9")));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({
    kind: "unexplained",
    message: expect.stringContaining("The AI model's answer didn't match Stockfish's results."),
    mistakes: [{ moveNumber: 3 }, { moveNumber: 7 }],
  });
});

test.each([
  ["at once", []],
  ["after using a tool", [use(["get_game"])]],
  ["while fixing an answer with nothing right", [answer(moment(5, "A9"))]],
])("PAGE-11, PAGE-12: a model that fails %s has stopped", async (_, replies: Prepared[]) => {
  const { model } = fakeModel(...replies, new Error("The AI model couldn't be reached"));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({
    kind: "unexplained",
    message: expect.stringContaining("The AI model stopped before it finished."),
    mistakes: [{}, {}],
  });
});

const SECONDS = 1_000;
const never = () => new Promise<never>(() => {});

/** Runs with a clock that's moved by hand. */
function runTimed(stockfish: Stockfish, model: Model) {
  vi.useFakeTimers();
  let coaching: Awaited<ReturnType<typeof coachGame>> | undefined;
  void coachGame(GAME, stockfish, model).then((result) => (coaching = result));
  return { result: () => coaching };
}
const OUT_OF_TIME = {
  kind: "unexplained",
  message: expect.stringContaining("The AI model ran out of time."),
  mistakes: [{}, {}],
};

test("AGENT-06: at 1 minute from the start, including finding the mistakes, the run stops", async () => {
  const { stockfish } = fakeStockfish();
  const slow: Stockfish = {
    ...stockfish,
    async bestLines(...args) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      return stockfish.bestLines(...args);
    },
  };
  const run = runTimed(slow, fakeModel(never).model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS - 1);
  expect(run.result()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);

  expect(run.result()).toMatchObject(OUT_OF_TIME);
});

test("AGENT-06: the model is told to stop when time runs out", async () => {
  let signal: AbortSignal | undefined;
  const model: Model = {
    chat: (_, options) => {
      signal = options?.signal;
      return never();
    },
  };
  runTimed(fakeStockfish().stockfish, model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS - 1);
  expect(signal!.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signal!.aborted).toBe(true);
});

test("AGENT-06: a question to Stockfish doesn't hold up the end", async () => {
  const { stockfish, bestLines } = fakeStockfish();
  const { model } = fakeModel(async () => {
    bestLines.mockImplementation(never);
    return use(analyze());
  });
  const run = runTimed(stockfish, model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS);

  expect(run.result()).toMatchObject(OUT_OF_TIME);
});

/** A reply that takes this long. */
const later = (seconds: number, reply: Reply) => () =>
  new Promise<Reply>((resolve) => setTimeout(() => resolve(reply), seconds * SECONDS));

test("AGENT-06, CHECK-04: fixing the answer doesn't extend the time", async () => {
  const { model } = fakeModel(later(40, answer(moment(5, "A9"))), later(40, BOTH));
  const run = runTimed(fakeStockfish().stockfish, model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS);

  expect(run.result()).toMatchObject(OUT_OF_TIME);
});

const ONE_PASSED = { kind: "explained", leftOut: 1, moments: [{ moveNumber: 7 }] };

test("AGENT-06, CHECK-05: if time runs out during the fix, the moments that passed are kept", async () => {
  const { model } = fakeModel(BOTH, later(40, BAD_RESULT), never);
  const run = runTimed(fakeStockfish().stockfish, model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS);

  expect(run.result()).toMatchObject(ONE_PASSED);
});

test("CHECK-05: if the model stops during the fix, the moments that passed are kept", async () => {
  const { model } = fakeModel(BOTH, BAD_RESULT, new Error("It stopped"));

  expect(await coachGame(GAME, fakeStockfish().stockfish, model)).toMatchObject(ONE_PASSED);
});

test("PAGE-11: the mistakes come with the explanations, all in the order they were played", async () => {
  const { model } = fakeModel(answer(ROOK));

  const coaching = await coachGame(GAME, fakeStockfish().stockfish, model);

  expect(coaching).toMatchObject({
    kind: "explained",
    mistakes: [{ moveNumber: 3 }, { moveNumber: 7 }],
    moments: [{ moveNumber: 7 }],
  });
});

test.each([
  ["explaining", []],
  ["fixing an answer that's partly right", [BOTH, BAD_RESULT]],
])("SAVE-05: stopped while %s, it stops the model and gives nothing", async (_, first) => {
  const controller = new AbortController();
  let signal: AbortSignal | undefined;
  const { model } = fakeModel(...first, () => {
    controller.abort();
    return never();
  });
  const chat: Model["chat"] = (messages, options) => {
    signal = options?.signal;
    return model.chat(messages, options);
  };

  const run = coachGame(GAME, fakeStockfish().stockfish, { chat }, controller.signal);

  await expect(run).rejects.toThrow("aborted");
  expect(signal!.aborted).toBe(true);
});

test("SAVE-05: stopped while finding the mistakes, it doesn't ask the model", async () => {
  const controller = new AbortController();
  controller.abort();
  const { model, turns } = fakeModel(answer(ROOK, QUEEN));

  const run = coachGame(GAME, fakeStockfish().stockfish, model, controller.signal);

  await expect(run).rejects.toBe(controller.signal.reason);
  expect(turns).toHaveLength(0);
});

test("AGENT-06: a run that ends early leaves no timer behind", async () => {
  vi.useFakeTimers();

  await coachGame(GAME, fakeStockfish().stockfish, fakeModel(answer(ROOK, QUEEN)).model);

  expect(vi.getTimerCount()).toBe(0);
});

test("AGENT-01, AGENT-02, MODEL-02: it works with the real Stockfish and a stand-in for the model's service", async () => {
  type Body = { messages: { role: string; content: string }[]; tools?: object[] };
  const asked: Body[] = [];
  const service = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString()) as Body;
    asked.push(body);
    const message =
      asked.length === 1
        ? {
            content: null,
            tool_calls: [
              {
                id: "c1",
                type: "function",
                function: { name: "analyze_position", arguments: '{"move_number":3}' },
              },
            ],
          }
        : { content: write(body.messages) };
    response.end(JSON.stringify({ choices: [{ message }] }));
  });
  /** Uses each fact exactly as it was told, as a model should. */
  const write = (messages: Body["messages"]) => {
    const told = messages[1]!.content;
    const facts = [...told.matchAll(/^Move (\d+),[^]*?^Result (A\d+)\.[^]*?^1\. (\S+) /gm)];
    const moments = facts
      .slice(0, 2)
      .map(([, number, id, better_move]) => moment(Number(number), id!, { better_move }));
    return JSON.stringify({ moments });
  };
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`;
  const pool = createStockfishPool(() => createStockfish(startEngine()));

  try {
    const coaching = await coachGame(GAME, pool, createModel({ url, name: "stand-in" }));

    expect(coaching).toMatchObject({ kind: "explained", leftOut: 0, moments: [{}, {}] });
    expect(asked).toHaveLength(3);
    expect(asked[1]!.messages.at(-1)!.content).toMatch(/^Result A\d+\. The position before/);
  } finally {
    pool.quit();
    service.close();
  }
}, 20_000);
