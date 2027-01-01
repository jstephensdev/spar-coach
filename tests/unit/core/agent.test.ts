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
 * then level, so the finder's list has move 7, then move 3.
 */
function fakeStockfish(scores: Record<number, number> = { 4: 300, 12: 500 }): Stockfish {
  return {
    bestLines: async (moves) => [
      {
        score: { centipawns: scores[moves.length] ?? 0 },
        moves: [moves.length ? "a2a3" : "a2a4"],
      },
    ],
    scoreMove: async (_, move) => ({ score: { centipawns: 0 }, moves: [move] }),
    isRunning: () => true,
    quit() {},
  };
}

let calls = 0;
/** Uses tools, once for each of these. */
const use = (...uses: [name: string, args: object][]): Reply => ({
  content: "",
  toolCalls: uses.map(([name, args]) => ({
    id: `c${++calls}`,
    name,
    arguments: JSON.stringify(args),
  })),
});
const look = (move_number: number) => use(["look_at_mistake", { move_number }]);
const explanation = (move_number: number, changes: object = {}) => ({
  move_number,
  why_mistake: `Why ${move_number} was a mistake.`,
  why_better: "Why it's better.",
  how_to_improve: "What to do next time.",
  ...changes,
});
const save = (move_number: number, changes?: object) =>
  use(["save_explanation", explanation(move_number, changes)]);
const DONE: Reply = { content: "I'm done.", toolCalls: [] };

type Prepared = Reply | Error | (() => Promise<Reply>);

/** Stands in for the model, with prepared replies. The last one repeats. */
function fakeModel(...replies: Prepared[]) {
  /** What the model had been told by each of its turns. */
  const turns: Message[][] = [];
  const model: Model = {
    async chat(messages) {
      const reply = replies[Math.min(turns.length, replies.length - 1)]!;
      turns.push(structuredClone([...messages]));
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply() : reply;
    },
  };
  return { model, turns };
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("AGENT-01: it starts with how the game ended and a short list of the mistakes", async () => {
  const { model, turns } = fakeModel(DONE);

  await coachGame(GAME, fakeStockfish(), model);

  const [instructions, task] = turns[0]!;
  expect(instructions).toMatchObject({ role: "system" });
  expect(instructions!.content).toContain("There are two mistakes, so explain both.");
  expect(task).toEqual({
    role: "user",
    content: [
      "You played White. You lost by resignation. Your biggest mistakes, with scores in pawns, where plus is good for you:",
      "- Move 7, with 1:00 left. You played Rh3 (0.00). Better: a3 (+5.00).",
      "- Move 3, with 7:00 left. You played Qxe5+ (0.00). Better: a3 (+3.00).",
    ].join("\n"),
  });
});

test("AGENT-02, AGENT-10, ANSWER-01: it looks things up, saves, and is finished when it stops using tools", async () => {
  const both = use(["look_at_mistake", { move_number: 3 }], ["read_file", {}]);
  const { model, turns } = fakeModel(save(7), both, save(3), DONE);

  const coaching = await coachGame(GAME, fakeStockfish(), model);

  expect(coaching).toMatchObject({
    kind: "explained",
    leftOut: 0,
    mistakes: [{ moveNumber: 3 }, { moveNumber: 7 }],
    moments: [{ moveNumber: 3, whyMistake: "Why 3 was a mistake." }, { moveNumber: 7 }],
  });
  expect(turns).toHaveLength(4);
  // Every call gets its own result, and a bad one doesn't stop the run.
  const [asked, looked, failed] = turns[2]!.slice(-3);
  expect(asked).toEqual({ role: "assistant", ...both });
  expect(looked).toMatchObject({ role: "tool", toolCallId: both.toolCalls[0]!.id });
  expect(looked!.content).toContain("You played Qxe5+");
  expect(failed).toMatchObject({ role: "tool", toolCallId: both.toolCalls[1]!.id });
  expect(failed!.content).toContain("Error: there's no tool called read_file");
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

const BAD: [string, object] = ["look_at_mistake", { move_number: 99 }];
const LOOK: [string, object] = ["look_at_mistake", { move_number: 3 }];

test.each<[string, Prepared, number]>([
  // Two failures in a row aren't enough to stop it.
  ["20 turns", use(BAD, BAD, LOOK), 20],
  ["3 failed calls in a row", use(BAD), 4],
  ["1 minute", never, 2],
  ["the model failing", new Error("It stopped"), 2],
])("AGENT-04, AGENT-06: what it saved is kept after %s", async (_, reply, turnCount) => {
  const { model, turns } = fakeModel(save(7), reply);
  const run = runTimed(fakeStockfish(), model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS);

  expect(run.result()).toMatchObject({ kind: "explained", moments: [{ moveNumber: 7 }] });
  expect(turns).toHaveLength(turnCount);
});

test("AGENT-11: if it finishes with too few explanations, it's reminded once", async () => {
  const { model, turns } = fakeModel(save(7), DONE);

  const coaching = await coachGame(GAME, fakeStockfish(), model);

  expect(coaching).toMatchObject({ kind: "explained", moments: [{ moveNumber: 7 }] });
  expect(turns).toHaveLength(3);
  const [finished, reminder] = turns[2]!.slice(-2);
  expect(finished).toEqual({ role: "assistant", content: "I'm done." });
  expect(reminder).toMatchObject({ role: "user" });
  expect(reminder!.content).toContain("You've saved 1, and the player needs at least 2.");
});

test("CHECK-05: an explanation that's never fixed is left out and counted", async () => {
  const { model } = fakeModel(save(7), save(3, { why_better: "" }), DONE);

  const coaching = await coachGame(GAME, fakeStockfish(), model);

  expect(coaching).toMatchObject({ kind: "explained", leftOut: 1, moments: [{ moveNumber: 7 }] });
});

test("FIND-07: with no mistakes, the model isn't asked", async () => {
  const { model, turns } = fakeModel(DONE);

  const coaching = await coachGame(GAME, fakeStockfish({}), model);

  expect(coaching).toEqual({ kind: "no-mistakes" });
  expect(turns).toHaveLength(0);
});

test("FIND-10: if the mistakes can't be found, the run ends with the error", async () => {
  const { model, turns } = fakeModel(DONE);
  const bestLines = () => Promise.reject(new Error("Stockfish failed"));

  await expect(coachGame(GAME, { ...fakeStockfish(), bestLines }, model)).rejects.toThrow(
    "Stockfish failed",
  );
  expect(turns).toHaveLength(0);
});

test("PAGE-11, PAGE-12: if the model fails with nothing saved, the mistakes are still given", async () => {
  const { model } = fakeModel(look(3), new Error("The AI model couldn't be reached"));

  const coaching = await coachGame(GAME, fakeStockfish(), model);

  expect(coaching).toMatchObject({
    kind: "unexplained",
    message: expect.stringContaining("The AI model stopped before it finished."),
    mistakes: [{ moveNumber: 3 }, { moveNumber: 7 }],
  });
});

test("AGENT-06: at 1 minute from the start, including finding the mistakes, the run stops", async () => {
  const stockfish = fakeStockfish();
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

  expect(run.result()).toMatchObject({
    kind: "unexplained",
    message: expect.stringContaining("The AI model ran out of time."),
    mistakes: [{}, {}],
  });
});

test("AGENT-06: the model is told to stop when time runs out", async () => {
  let signal: AbortSignal | undefined;
  const model: Model = {
    chat: (_, options) => {
      signal = options?.signal;
      return never();
    },
  };
  runTimed(fakeStockfish(), model);

  await vi.advanceTimersByTimeAsync(60 * SECONDS - 1);
  expect(signal!.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signal!.aborted).toBe(true);
});

test("SAVE-05: stopped while explaining, it stops the model and gives nothing", async () => {
  const controller = new AbortController();
  let signal: AbortSignal | undefined;
  const { model } = fakeModel(save(7), () => {
    controller.abort();
    return never();
  });
  const chat: Model["chat"] = (messages, options) => {
    signal = options?.signal;
    return model.chat(messages, options);
  };

  const run = coachGame(GAME, fakeStockfish(), { chat }, controller.signal);

  await expect(run).rejects.toThrow("aborted");
  expect(signal!.aborted).toBe(true);
});

test("SAVE-05: stopped while finding the mistakes, it doesn't ask the model", async () => {
  const controller = new AbortController();
  controller.abort();
  const { model, turns } = fakeModel(DONE);

  const run = coachGame(GAME, fakeStockfish(), model, controller.signal);

  await expect(run).rejects.toBe(controller.signal.reason);
  expect(turns).toHaveLength(0);
});

test("AGENT-06: a run that ends early leaves no timer behind", async () => {
  vi.useFakeTimers();

  await coachGame(GAME, fakeStockfish(), fakeModel(save(7), save(3), DONE).model);

  expect(vi.getTimerCount()).toBe(0);
});

test("AGENT-02, MODEL-02: it works with the real Stockfish and a stand-in for the model's service", async () => {
  const replies = [look(3), save(3), save(7), DONE];
  const asked: { messages: { content: string }[] }[] = [];
  const service = createServer(async (request, response) => {
    asked.push(JSON.parse(Buffer.concat(await request.toArray()).toString()));
    const { content, toolCalls } = replies[asked.length - 1]!;
    const tool_calls = toolCalls.map(({ id, name, arguments: args }) => ({
      id,
      type: "function",
      function: { name, arguments: args },
    }));
    response.end(JSON.stringify({ choices: [{ message: { content, tool_calls } }] }));
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`;
  const pool = createStockfishPool(() => createStockfish(startEngine()));

  try {
    const coaching = await coachGame(GAME, pool, createModel({ url, name: "stand-in" }));

    expect(coaching).toMatchObject({
      kind: "explained",
      leftOut: 0,
      moments: [{ moveNumber: 3 }, { moveNumber: 7 }],
    });
    expect(asked).toHaveLength(4);
    expect(asked[1]!.messages.at(-1)!.content).toContain("You played Qxe5+");
  } finally {
    pool.quit();
    service.close();
  }
}, 20_000);
