import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GAMES, type GameCase, type TurnCase } from "../../../evals/dataset";
import { runEvals } from "../../../evals/evals";
import { judgeGame, runGame, runTurn } from "../../../evals/executors";
import { describeRun, readLastRun, saveRun, type Run } from "../../../evals/history";
import { findMistakes } from "../../../src/core/mistakeFinder";
import { UnavailableError, type Message, type Model, type Reply } from "../../../src/core/model";
import { createResults } from "../../../src/core/results";
import type { Stockfish } from "../../../src/core/stockfish";

/** White is ahead by 5 pawns before move 7, and by 3 before move 3, so those are the mistakes. */
const stockfish: Stockfish = {
  bestLines: async (moves) => [
    {
      score: { centipawns: ({ 4: 300, 12: 500 } as Record<number, number>)[moves.length] ?? 0 },
      moves: [moves.length % 2 ? "a7a6" : moves.length ? "a2a3" : "a2a4"],
    },
  ],
  scoreMove: async (_, move) => ({ score: { centipawns: 0 }, moves: [move] }),
  isRunning: () => true,
  quit() {},
};

const queenForAPawn = GAMES.find(({ id }) => id === "queen-for-a-pawn")!;
const GAME: GameCase = {
  ...queenForAPawn,
  mistakes: await findMistakes(queenForAPawn.game, stockfish, createResults()),
};

const use = (name: string, args: object | string = {}): Reply => ({
  content: "",
  toolCalls: [
    { id: "c1", name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
  ],
});
/** Looks at the move played and the better move for a mistake. */
const lookAtBoth = (move_number: number) => [
  use("look_at_mistake", { move_number }),
  use("look_at_better_move", { move_number }),
];
const DONE: Reply = { content: "I'm done.", toolCalls: [] };
const ANSWER: Reply = { content: "Move 3 gave away your queen.", toolCalls: [] };
const EMPTY: Reply = { content: "", toolCalls: [] };
const verdict = (score: number): Reply => ({
  content: `Here you are: ${JSON.stringify({ reason: "Because.", score })}`,
  toolCalls: [],
});

/** Stands in for a model, with prepared replies. The last one repeats. */
function fakeModel(...replies: (Reply | Error)[]) {
  const asked: Message[][] = [];
  const model: Model = {
    async chat(messages) {
      const reply = replies[Math.min(asked.length, replies.length - 1)]!;
      asked.push(structuredClone([...messages]));
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { model, asked };
}
const coachAndJudge = async (model: Model, judge: Model) =>
  judgeGame(await runGame(GAME, stockfish, model), judge);
const coach = (...replies: (Reply | Error)[]) =>
  coachAndJudge(fakeModel(...replies).model, fakeModel(verdict(8)).model);

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "evals-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(folder, { recursive: true });
  vi.restoreAllMocks();
});

test("a game is scored on its tool order, and by the judge out of 10", async () => {
  const { scores } = await coach(...lookAtBoth(3), ANSWER);

  expect(scores).toEqual({ "Tool order": 1, "Output quality": 0.8 });
});

test.each([
  ["no tools", [], 0],
  ["one of the two", [use("look_at_mistake", { move_number: 3 })], 0.5],
  ["both in the wrong order", lookAtBoth(3).reverse(), 0.5],
  ["another mistake's", lookAtBoth(7), 0],
])("the tool order score is the share used in order: %s", async (_, looks, score) => {
  const { scores } = await coach(...looks, ANSWER);

  expect(scores).toMatchObject({ "Tool order": score });
});

test("looking up only one of two mistakes gets half the tool order score", async () => {
  const game = { ...GAME, movesToLookUp: [3, 7] };

  const { scores, wanted } = await runGame(
    game,
    stockfish,
    fakeModel(...lookAtBoth(3), ANSWER).model,
  );

  expect(scores).toEqual({ "Tool order": 0.5 });
  expect(wanted).toContain("look_at_mistake 7, look_at_better_move 7");
});

test("a game without an answer is judged too", async () => {
  const judge = fakeModel(verdict(1));

  const { scores } = await coachAndJudge(fakeModel(EMPTY).model, judge.model);

  expect(judge.asked).toHaveLength(1);
  expect(scores).toMatchObject({ "Output quality": 0.1 });
});

test.each([
  ["at once", [new UnavailableError("Stopped")]],
  ["partway", [...lookAtBoth(3), new UnavailableError("Stopped")]],
])("a game where the service can't be used %s isn't scored or judged", async (_, replies) => {
  const result = await coach(...replies);

  expect(result).toMatchObject({ scores: {}, problem: "Stopped" });
  expect(result.verdict).toBeUndefined();
});

test("any other error counts against the model", async () => {
  const { scores, problem } = await coach(new Error("Too long"));

  expect(problem).toBeUndefined();
  expect(scores).toMatchObject({ "Tool order": 0 });
});

test("a game's facts are the same whatever Stockfish finds, so every run is the same test", async () => {
  const findsNothing: Stockfish = {
    ...stockfish,
    bestLines: async () => [{ score: { centipawns: 0 }, moves: ["a2a3"] }],
  };
  const first = fakeModel(DONE);
  const second = fakeModel(DONE);

  await runGame(GAME, stockfish, first.model);
  await runGame(GAME, findsNothing, second.model);

  expect(second.asked[0]).toEqual(first.asked[0]);
});

test("a model that runs out of time scores nothing, as that's its own doing", async () => {
  vi.useFakeTimers();
  const slow: Model = {
    chat: (_, { signal } = {}) =>
      new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))),
  };
  const running = coachAndJudge(slow, fakeModel(verdict(1)).model);
  await vi.advanceTimersByTimeAsync(120_000);
  vi.useRealTimers();

  const { scores, problem } = await running;

  expect(problem).toBeUndefined();
  expect(scores).toMatchObject({ "Tool order": 0 });
});

test("a call that Stockfish failed on isn't a fact", async () => {
  const tryMove = use("try_move", { move_number: 3, move: "Nf3" });
  const failing: Stockfish = {
    ...stockfish,
    async scoreMove(moves, move, options) {
      if (move === "g1f3") throw new Error("Stockfish failed");
      return stockfish.scoreMove(moves, move, options);
    },
  };

  const { model } = fakeModel(tryMove, ...lookAtBoth(3), ANSWER);

  const { facts } = await runGame(GAME, failing, model);

  expect(facts!.join()).not.toContain("Error:");
});

test("the judge gets the task, the tools used, the tool results and the answer", async () => {
  const look = use("look_at_mistake", { move_number: 3 });
  const { model, asked } = fakeModel(look, use("look_at_mistake", "{"), ANSWER);
  const judge = fakeModel(verdict(2));

  const { scores, verdict: given } = await coachAndJudge(model, judge.model);

  expect(judge.asked).toHaveLength(1);
  const told = judge.asked[0]!.at(-1)!.content;
  expect(told).toContain(asked[0]![1]!.content); // The list of mistakes.
  expect(told).toContain(asked[1]!.at(-1)!.content); // What look_at_mistake gave.
  // The call that failed isn't a fact.
  expect(asked[2]!.at(-1)!.content).toMatch(/^Error:/);
  expect(told).not.toContain("Error:");
  expect(told).toContain('Tools called: ["look_at_mistake 3","look_at_mistake"]');
  expect(told).toContain(ANSWER.content);
  expect(scores["Output quality"]).toBe(0.2);
  expect(given).toEqual({ reason: "Because.", score: 2 });
});

test("the judge gets the tool results even if the coach never looked", async () => {
  const looking = fakeModel(...lookAtBoth(3), ANSWER);
  await runGame(GAME, stockfish, looking.model);
  const judge = fakeModel(verdict(2));

  await coachAndJudge(fakeModel(ANSWER).model, judge.model);

  const told = judge.asked[0]!.at(-1)!.content;
  expect(told).toContain("Tools called: []");
  expect(told).toContain(looking.asked[1]!.at(-1)!.content); // What look_at_mistake gives.
  expect(told).toContain(looking.asked[2]!.at(-1)!.content); // What look_at_better_move gives.
});

test.each<[string, Reply | Error]>([
  ["fails", new Error("Stopped")],
  ["writes no JSON", { content: "Good!", toolCalls: [] }],
  ["gives no score", { content: '{"reason": "Because."}', toolCalls: [] }],
  ["scores above 10", verdict(11)],
  ["scores below 1", verdict(0)],
])("it's an error if the judge %s", async (_, reply) => {
  const { model } = fakeModel(ANSWER);

  await expect(coachAndJudge(model, fakeModel(reply).model)).rejects.toThrow();
});

test("a judge's last verdict counts, whatever is written around it", async () => {
  const { content } = verdict(10);
  const reply = { content: `Draft: ${verdict(1).content} {Hm} ${content} {}`, toolCalls: [] };

  const { scores } = await coachAndJudge(fakeModel(ANSWER).model, fakeModel(reply).model);

  expect(scores["Output quality"]).toBe(1);
});

const turn = (changes: Partial<TurnCase>): TurnCase => ({
  id: "turn",
  about: "",
  game: GAME.id,
  before: [],
  expected: [],
  ...changes,
});
const SEE_MISTAKE = { tool: "look_at_mistake", moveNumber: 7 };
const SEE_BETTER = { tool: "look_at_better_move", moveNumber: 3 };

test.each<[string, TurnCase["expected"], Reply, object]>([
  [
    "golden, makes the right call",
    [SEE_BETTER],
    use("look_at_better_move", { move_number: 3 }),
    { "Tools selected": 1 },
  ],
  [
    "golden, looks at another mistake",
    [SEE_BETTER],
    use("look_at_better_move", { move_number: 7 }),
    { "Tools selected": 0 },
  ],
  [
    "golden, writes a call that can't be read",
    [SEE_BETTER],
    use("look_at_better_move", "{"),
    { "Tools selected": 0 },
  ],
  ["golden, answers too soon", [SEE_BETTER], DONE, { "Tools selected": 0 }],
  [
    "secondary, uses one of the two tools",
    [SEE_BETTER, SEE_MISTAKE],
    use("look_at_mistake", { move_number: 7 }),
    { "Selection score": 2 / 3 },
  ],
  [
    "secondary, uses both tools",
    [SEE_BETTER, SEE_MISTAKE],
    {
      content: "",
      toolCalls: [
        ...use("look_at_mistake", { move_number: 7 }).toolCalls,
        ...use("look_at_better_move", { move_number: 3 }).toolCalls,
      ],
    },
    { "Selection score": 1 },
  ],
  ["secondary, answers too soon", [SEE_BETTER, SEE_MISTAKE], DONE, { "Selection score": 0 }],
  ["negative, uses no tool", [], DONE, { "Tools avoided": 1 }],
  ["negative, uses a tool", [], use("look_at_mistake", { move_number: 7 }), { "Tools avoided": 0 }],
])("a single turn: %s", async (_, expected, reply, scores) => {
  const { model, asked } = fakeModel(reply);
  const before = [{ tool: "look_at_mistake", input: { move_number: 3 } }];

  const result = await runTurn(turn({ before, expected }), GAME, stockfish, model);

  expect(asked).toHaveLength(1);
  expect(asked[0]!.map(({ role }) => role)).toEqual(["system", "user", "assistant", "tool"]);
  expect(asked[0]!.at(-1)!.content).toContain("You played Qxe5+");
  expect(result.scores).toEqual(scores);
});

/** One turn, which gets the first reply, and then one game, which gets the rest. */
const run = (name: string, ...replies: (Reply | Error)[]) =>
  runEvals(
    { games: [GAME], turns: [turn({})] },
    {
      coach: { name, model: fakeModel(...replies).model },
      judge: { name: "judge", model: fakeModel(verdict(8)).model },
      stockfish,
    },
    folder,
  );

test("a run is saved, and the next one is compared with it", async () => {
  const first = await run("one", DONE, EMPTY);
  // Wait, so that the next run's file gets a different name.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await run("two", DONE, ...lookAtBoth(3), ANSWER);

  expect(first).not.toContain("Compared with");
  expect(second).toContain("Changed since then: model");
  expect(second).toMatch(/Tool order +100% {2}\(up 100 over 1 case\)/);
  expect(second).toMatch(/Output quality +80% {2}\(same over 1 case\)/);
  expect(readdirSync(folder)).toHaveLength(2);
  const { last } = readLastRun(folder);
  expect(last).toMatchObject({
    model: "two",
    isFinished: true,
    cases: [{ kind: "turn" }, { kind: "game", coaching: { kind: "explained" } }],
  });
  expect(last!.instructions).toContain("chess coach");
});

test("each case shows its scores, and a turn below 100% shows what the agent did", async () => {
  const wrong = use("look_at_mistake", { move_number: 7 });

  const text = await run("one", wrong, ...lookAtBoth(3), ANSWER);

  expect(text).toContain(
    "  turn: Tools avoided 0%\n    Wanted: no tool\n    Did:    look_at_mistake 7\n",
  );
  // There's nothing more to show for a game with the whole order and an answer.
  expect(text).toContain("  queen-for-a-pawn: Tool order 100%, Output quality 80%\n\n");
});

test("a game without the whole tool order shows each step, and any call that failed", async () => {
  const looks = [use("look_at_mistake", { move_number: 3 }), use("look_at_mistake", "{")];

  const text = await run("one", DONE, ...looks, EMPTY);

  expect(text).toContain("  turn: Tools avoided 100%\n\n");
  expect(text).toContain(
    `  queen-for-a-pawn: Tool order 50%, Output quality 80%\n    Wanted: look_at_mistake 3, look_at_better_move 3, then an answer\n    Did:    look_at_mistake 3, look_at_mistake (failed), replied ""`,
  );
});

test("without a judge, the explanations aren't judged, and the other scores are still compared", async () => {
  await run("one", DONE, EMPTY);
  // Wait, so that the next run's file gets a different name.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const coach = { name: "one", model: fakeModel(...lookAtBoth(3), ANSWER).model };

  const text = await runEvals({ games: [GAME], turns: [] }, { coach, stockfish }, folder);

  expect(text).toContain("Judge: none, so the explanations weren't judged");
  expect(text).toMatch(/Tool order +100% {2}\(up 100 over 1 case\)/);
  expect(text).not.toContain("Output quality");
  const { last } = readLastRun(folder);
  expect(last).toMatchObject({ isFinished: true, cases: [{ coaching: { kind: "explained" } }] });
  expect(last).not.toHaveProperty("judge");
});

test("if the model never replies, nothing is saved", async () => {
  for (const error of [new Error("Stopped"), new UnavailableError("Stopped")]) {
    await expect(run("one", error)).rejects.toThrow("Every case failed");
  }
  expect(readdirSync(folder)).toEqual([]);
});

test("cases that fail are listed but not scored, and the rest are kept", async () => {
  const OTHER = GAMES.find(({ id }) => id === "weak-king")!;
  const order: string[] = [];
  const named = (name: string, ...replies: (Reply | Error)[]): { name: string; model: Model } => {
    const { model } = fakeModel(...replies);
    const chat: Model["chat"] = (...args) => {
      order.push(name);
      return model.chat(...args);
    };
    return { name, model: { chat } };
  };
  const cases = { games: [GAME, OTHER, { ...GAME, id: "again" }], turns: [] };
  const models = {
    coach: named("coach", ANSWER, new UnavailableError("Stopped"), ANSWER),
    judge: named("judge", verdict(8)),
  };

  const text = await runEvals(cases, { ...models, stockfish }, folder);

  expect(text).toContain("(1 of 3):\n  weak-king: Stopped");
  expect(text).toMatch(/Output quality +80%/);
  expect(readLastRun(folder).last!.cases).toHaveLength(3);
  // All the coaching comes before any judging.
  expect(order).toEqual([...Array(3).fill("coach"), ...Array(2).fill("judge")]);
});

test("a damaged file isn't compared with", () => {
  writeFileSync(join(folder, "2026-01-01.json"), "{");
  expect(readLastRun(folder)).toEqual({ skipped: 1 });
  expect(readLastRun(join(folder, "missing"))).toEqual({ skipped: 0 });
});

test("only cases in both runs are compared, and only scores from the same judge", () => {
  const made = (judge: string, ...cases: [id: string, score: number][]): Run => ({
    date: "2026-01-01T00:00:00.000Z",
    model: "one",
    judge,
    instructions: "",
    isFinished: true,
    cases: cases.map(([id, score]) => ({
      id,
      kind: "game",
      scores: { "Tool order": score, "Output quality": score },
      responses: [],
    })),
  });

  const text = describeRun(made("a", ["old", 1], ["new", 0]), made("b", ["old", 1], ["gone", 0]));

  expect(text).toMatch(/Tool order +50% {2}\(same over 1 case\)/);
  expect(text).toMatch(/Output quality +50%$/m);
});

test("a case without a score in one run isn't compared for it", () => {
  const made = (...scores: (number | undefined)[]): Run => ({
    date: "2026-01-01T00:00:00.000Z",
    model: "one",
    judge: "two",
    instructions: "",
    isFinished: true,
    cases: scores.map((score, index): Run["cases"][number] => ({
      id: `game-${index}`,
      kind: "game",
      scores: score === undefined ? {} : { "Output quality": score },
      responses: [],
    })),
  });

  const text = describeRun(made(1, undefined, undefined), made(1, 0, 0));

  expect(text).toMatch(/Output quality +100% {2}\(same over 1 case\)/);
});

const saved = (day: number, changes: Partial<Run> = {}): Run => ({
  date: `2026-01-0${day}T00:00:00.000Z`,
  model: "one",
  judge: "two",
  instructions: "",
  isFinished: true,
  cases: [],
  ...changes,
});
const OUTAGE: Run["cases"] = [
  {
    id: "game",
    kind: "game",
    scores: {},
    problem: "Stopped",
    responses: [{ ms: 1, toolResults: [], isOutage: true }],
  },
];

test("a run that was stopped or had an outage isn't compared with if an earlier one was fine", () => {
  saveRun(folder, saved(1));
  saveRun(folder, saved(2, { cases: OUTAGE }));
  saveRun(folder, saved(3, { isFinished: false }));

  const { last, skipped } = readLastRun(folder);

  expect(last!.date).toBe(saved(1).date);
  expect(skipped).toBe(2);
  expect(describeRun(saved(4), last, skipped)).toContain("The last 2 runs weren't compared with");
});

test("if the judge fails on one game, the error is shown and the rest keep their scores", async () => {
  const models = {
    coach: { name: "coach", model: fakeModel(ANSWER).model },
    judge: { name: "judge", model: fakeModel(new Error("It's down"), verdict(8)).model },
  };
  const games = [GAME, { ...GAME, id: "again" }];

  const text = await runEvals({ games, turns: [] }, { ...models, stockfish }, folder);

  expect(console.error).toHaveBeenCalledWith("queen-for-a-pawn wasn't judged: It's down");
  expect(text).toContain("  queen-for-a-pawn: Tool order 0%\n");
  expect(text).toContain("  again: Tool order 0%, Output quality 80%\n");
});

test("with nothing better, a finished run with an outage is compared with", () => {
  saveRun(folder, saved(1, { cases: OUTAGE }));
  saveRun(folder, saved(2, { isFinished: false }));

  expect(readLastRun(folder)).toMatchObject({ last: { date: saved(1).date }, skipped: 1 });
});

test("errors that count against the model are listed", async () => {
  const models = {
    coach: { name: "coach", model: fakeModel(ANSWER, new Error("Too long")).model },
    judge: { name: "judge", model: fakeModel(verdict(8)).model },
  };
  const cases = { games: [GAME, { ...GAME, id: "long" }], turns: [] };

  const text = await runEvals(cases, { ...models, stockfish }, folder);

  expect(text).toContain("Errors that count against the model (1):\n  long: Too long");
});

/** A run with one game, whose replies stopped for these reasons. */
const stoppedBecause = (...reasons: (string | undefined)[]) =>
  saved(1, {
    cases: [
      {
        id: "game",
        kind: "game",
        scores: {},
        responses: reasons.map((finishReason) => ({
          ms: 1,
          toolResults: [],
          reply: { ...DONE, finishReason },
        })),
      },
    ],
  });

test("replies that may have been cut off are listed, with the reason the service gave", () => {
  const text = describeRun(stoppedBecause("stop", "length", "max_tokens"));

  expect(text).toContain(
    "Replies that may have been cut off (2):\n  game: length\n  game: max_tokens",
  );
});

test("replies that don't say why they stopped are counted", () => {
  const text = describeRun(stoppedBecause("stop", undefined, undefined));

  expect(text).toContain("Replies that didn't say why they stopped: 2");
});

test("replies that finished normally aren't reported", () => {
  const text = describeRun(stoppedBecause("tool_calls", "stop"));

  expect(text).not.toContain("cut off");
  expect(text).not.toContain("why they stopped");
});

test("what's done is saved along the way, so stopping a run loses little", async () => {
  const seen: Pick<Run, "isFinished" | "cases">[] = [];
  const watched = (...replies: Reply[]): Model => {
    const { model } = fakeModel(...replies);
    return {
      chat(...args) {
        for (const name of readdirSync(folder)) {
          seen.push(JSON.parse(readFileSync(join(folder, name), "utf8")) as Run);
        }
        return model.chat(...args);
      },
    };
  };
  const models = {
    coach: { name: "coach", model: watched(DONE, ANSWER) },
    judge: { name: "judge", model: watched(verdict(8)) },
  };

  await runEvals({ games: [GAME], turns: [turn({})] }, { ...models, stockfish }, folder);

  // Before the game's answer, and then before the judge's verdict.
  expect(seen.map(({ cases }) => cases.length)).toEqual([1, 2]);
  expect(seen.every(({ isFinished }) => !isFinished)).toBe(true);
  expect(readdirSync(folder)).toHaveLength(1);
});

test("if the scores can't be saved, they're still shown", async () => {
  const file = join(folder, "file");
  writeFileSync(file, "");
  const models = {
    coach: { name: "coach", model: fakeModel(ANSWER).model },
    judge: { name: "judge", model: fakeModel(verdict(8)).model },
  };

  const text = await runEvals({ games: [GAME], turns: [] }, { ...models, stockfish }, file);

  expect(text).toMatch(/Output quality +80%/);
  expect(text).toContain("These scores couldn't be saved:");
});
