import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GAMES, type TurnCase } from "../../../evals/dataset";
import { runEvals } from "../../../evals/evals";
import { judgeGame, runGame, runTurn } from "../../../evals/executors";
import { describeRun, readLastRun, saveRun, type Run } from "../../../evals/history";
import { UnavailableError, type Message, type Model, type Reply } from "../../../src/core/model";
import type { Stockfish } from "../../../src/core/stockfish";

const GAME = GAMES.find(({ id }) => id === "queen-for-a-pawn")!;

/** White is ahead by 5 pawns before move 7, and by 3 before move 3, so those are A1 and A2. */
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

const moment = (move_number: number, result_id: string, better_move = "a3") => ({
  move_number,
  result_id,
  better_move,
  why_mistake: `Why ${move_number} was a mistake.`,
  why_better: "Why it's better.",
  how_to_improve: "What to do next time.",
});
const answer = (...moments: object[]): Reply => ({
  content: JSON.stringify({ moments }),
  toolCalls: [],
});
const GOOD = answer(moment(3, "A2"), moment(7, "A1"));
/** Half of it fails the check on the better moves, which come second. */
const HALF = answer(moment(3, "A2"), moment(7, "A1", "h3"));
/** Half of it fails the check on what went wrong, which comes first. */
const HALF_WRONG = answer(moment(3, "A2"), { ...moment(7, "A1"), why_mistake: "" });
const use = (name: string, args: object | string = {}): Reply => ({
  content: "",
  toolCalls: [
    { id: "c1", name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
  ],
});
const verdict = (is_true: boolean): Reply => ({
  content: `Here you are: ${JSON.stringify({ reason: "Because.", is_true, is_specific: true, is_useful: false })}`,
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
  judgeGame(await runGame(GAME, stockfish, model), GAME, judge);
const coach = (...replies: (Reply | Error)[]) =>
  coachAndJudge(fakeModel(...replies).model, fakeModel(verdict(true)).model);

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

test("a good answer gets full scores", async () => {
  const { scores } = await coach(GOOD);

  expect(scores).toEqual({
    "Passed the first time": 1,
    "Passed in the end": 1,
    "Moments kept": 1,
    "Key mistakes explained": 1,
    "Tool calls that worked": null,
    "Stopped using tools when told": 1,
    "Under 10 seconds": 1,
    "Judged true": 1,
    "Judged specific": 1,
    "Judged useful": 0,
  });
});

test("an answer that needed its fix didn't pass the first time", async () => {
  const { scores } = await coach(GOOD, HALF, GOOD);

  expect(scores).toMatchObject({ "Passed the first time": 0, "Passed in the end": 1 });
});

test("a moment that's left out counts against the answer", async () => {
  const { scores } = await coach(HALF);

  expect(scores).toMatchObject({ "Passed in the end": 0, "Moments kept": 0.5 });
});

test("one moment where two were needed isn't a pass", async () => {
  const { scores } = await coach(answer(moment(7, "A1")));

  expect(scores).toMatchObject({ "Passed in the end": 0, "Key mistakes explained": 0 });
});

test.each<[string, Reply]>([
  ["too many moments", answer(...[3, 7, 3, 7].map((n) => moment(n, n === 3 ? "A2" : "A1")))],
  ["a repeated moment", answer(moment(3, "A2"), moment(7, "A1"), moment(3, "A2"))],
])("%s, even after the fix, isn't a pass", async (_, reply) => {
  const { scores } = await coach(reply);

  expect(scores).toMatchObject({ "Passed in the end": 0, "Moments kept": 1 });
});

test.each([
  ["at once", [new UnavailableError("Stopped")]],
  ["during the fix", [GOOD, HALF, new UnavailableError("Stopped")]],
])("a game where the service can't be used %s isn't scored or judged", async (_, replies) => {
  const result = await coach(...replies);

  expect(result).toMatchObject({ scores: {}, problem: "Stopped" });
  expect(result.verdicts).toBeUndefined();
});

test("any other error counts against the model", async () => {
  const { scores, problem } = await coach(new Error("Too long"));

  expect(problem).toBeUndefined();
  expect(scores).toMatchObject({ "Passed in the end": 0, "Under 10 seconds": 0 });
});

/** Finds nothing before the moves that aren't in `scores`. */
const finds = (scores: Record<number, number>): Stockfish => ({
  ...stockfish,
  bestLines: async (moves, options) => {
    const [line] = await stockfish.bestLines(moves, options);
    return [{ ...line!, score: { centipawns: scores[moves.length] ?? 0 } }];
  },
});

test.each([
  ["a key mistake", { 12: 500 }],
  ["every mistake", {}],
])("if Stockfish misses %s, the model isn't scored for it", async (_, scores) => {
  const { model, asked } = fakeModel(answer(moment(7, "A1")));
  const problem = expect.stringContaining("didn't list the mistake on move 3") as string;

  expect(await runTurn(turn({}), GAME, finds(scores), model)).toMatchObject({
    scores: {},
    problem,
  });
  expect(asked).toHaveLength(0);
  expect(await runGame(GAME, finds(scores), model)).toMatchObject({ scores: {}, problem });
});

test("a model that runs out of time scores nothing, as that's its own doing", async () => {
  vi.useFakeTimers();
  const slow: Model = {
    chat: (_, { signal } = {}) =>
      new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))),
  };
  const running = coachAndJudge(slow, fakeModel(verdict(true)).model);
  await vi.advanceTimersByTimeAsync(60_000);
  vi.useRealTimers();

  const { scores, problem } = await running;

  expect(problem).toBeUndefined();
  expect(scores).toMatchObject({
    "Passed in the end": 0,
    "Moments kept": 0,
    "Under 10 seconds": 0,
    "Judged true": null,
  });
});

test("tool calls are scored, and so is using them after being told to stop", async () => {
  const good = use("analyze_position", { move_number: 3 });

  const { scores } = await coach(good, use("analyze_position", "{"), good, GOOD);

  expect(scores).toMatchObject({
    "Tool calls that worked": 0.5,
    "Stopped using tools when told": 2 / 3,
    "Passed the first time": 0,
    "Passed in the end": 1,
  });
});

test("a call that Stockfish failed on isn't counted, and isn't a fact", async () => {
  const position = use("analyze_position", { move_number: 3, moves: ["Nf3"] });
  const failing: Stockfish = {
    ...stockfish,
    async bestLines(moves, options) {
      if (moves.at(-1) === "g1f3" && moves.length === 5) throw new Error("Stockfish failed");
      return stockfish.bestLines(moves, options);
    },
  };

  const { scores, facts } = await runGame(GAME, failing, fakeModel(position, GOOD).model);

  expect(scores).toMatchObject({ "Tool calls that worked": null, "Passed in the end": 1 });
  // Only what the coach gave it with each question.
  expect(facts).toHaveLength(2);
});

test("a response of 10 seconds or more is slow", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const slow: Model = {
    async chat() {
      now += 10_000;
      return GOOD;
    },
  };

  const { scores } = await runGame(GAME, stockfish, slow);

  expect(scores["Under 10 seconds"]).toBe(0);
});

test("the judge gets all the coach was told and the explanation, for each moment", async () => {
  const { model, asked } = fakeModel(use("get_game"), use("analyze_position", "{"), GOOD);
  const judge = fakeModel(verdict(true), verdict(false));

  const { scores, verdicts } = await coachAndJudge(model, judge.model);

  expect(judge.asked).toHaveLength(2);
  const told = judge.asked[0]!.at(-1)!.content;
  expect(told).toContain(asked[0]![1]!.content); // What followed each move played.
  expect(told).toContain(asked[3]![1]!.content); // What would follow each better move.
  expect(told).toContain(asked[1]!.at(-1)!.content); // What get_game gave.
  expect(told).toContain("about move 3, when you played Qxe5+");
  // Neither the call that failed nor the coach's own orders are facts.
  expect(asked[2]!.at(-1)!.content).toMatch(/^Error:[^]*Write your answer now/);
  expect(told).not.toMatch(/Error:|Write your answer now/);
  expect(told).toContain("Why 3 was a mistake.");
  expect(scores["Judged true"]).toBe(0.5);
  expect(verdicts).toMatchObject([
    { moveNumber: 3, isTrue: true },
    { moveNumber: 7, isTrue: false },
  ]);
});

test.each<[string, Reply | Error]>([
  ["fails", new Error("Stopped")],
  ["writes no JSON", { content: "Good!", toolCalls: [] }],
  ["misses a question", { content: '{"is_true": true}', toolCalls: [] }],
])("a judge that %s isn't counted as a bad score", async (_, reply) => {
  const { model } = fakeModel(GOOD);

  const result = await coachAndJudge(model, fakeModel(reply).model);

  expect(result.scores["Judged true"]).toBeNull();
  expect(result.unjudged).toBe(2);
});

test("a judge's last verdict counts, whatever is written around it", async () => {
  const { content } = verdict(true);
  const reply = { content: `Draft: ${verdict(false).content} {Hm} ${content} {}`, toolCalls: [] };

  const { scores } = await coachAndJudge(fakeModel(GOOD).model, fakeModel(reply).model);

  expect(scores["Judged true"]).toBe(1);
});

const turn = (changes: Partial<TurnCase>): TurnCase => ({
  id: "turn",
  about: "",
  game: GAME.id,
  expected: "answer",
  ...changes,
});
const NF3 = { tool: "analyze_position", moveNumber: 3, moves: ["Nf3"] };

test.each<[string, TurnCase["expected"], Reply, object]>([
  ["answers", "answer", GOOD, { "Answered without tools": 1, "Answer passed the checks": 1 }],
  [
    "gets it wrong",
    "answer",
    HALF_WRONG,
    { "Answered without tools": 1, "Answer passed the checks": 0 },
  ],
  [
    "uses a tool it doesn't need",
    "answer",
    use("get_game"),
    { "Answered without tools": 0, "Tool calls that worked": 1 },
  ],
  [
    "asks for the right thing",
    NF3,
    use("analyze_position", { move_number: 3, moves: ["Nf3!"] }),
    { "Asked for the right thing": 1, "Tool calls that worked": 1, "Answered without tools": null },
  ],
  [
    "writes the move as Stockfish does",
    NF3,
    use("analyze_position", { move_number: 3, moves: ["g1f3"] }),
    { "Asked for the right thing": 1, "Tool calls that worked": 1 },
  ],
  [
    "asks about another move",
    NF3,
    use("analyze_position", { move_number: 3, moves: ["Nc3"] }),
    { "Asked for the right thing": 0, "Tool calls that worked": 1 },
  ],
  [
    "leaves out the move",
    NF3,
    use("analyze_position", { move_number: 3 }),
    { "Asked for the right thing": 0, "Tool calls that worked": 1 },
  ],
  [
    "writes a call that can't be read",
    NF3,
    use("analyze_position", "{"),
    { "Asked for the right thing": 0, "Tool calls that worked": 0 },
  ],
  [
    "answers instead",
    NF3,
    GOOD,
    { "Asked for the right thing": 0, "Tool calls that worked": null },
  ],
])("a single turn: it %s", async (_, expected, reply, scores) => {
  const { model, asked } = fakeModel(reply);

  const result = await runTurn(turn({ expected, ask: "One more thing." }), GAME, stockfish, model);

  expect(asked).toHaveLength(1);
  expect(asked[0]!.map(({ role }) => role)).toEqual(["system", "user"]);
  expect(asked[0]![1]!.content).toMatch(/One more thing\.$/);
  expect(result.scores).toMatchObject(scores);
});

test("a single turn: positions beyond the coach's limit aren't looked at, and count as failed", async () => {
  const [call] = use("analyze_position", { move_number: 3 }).toolCalls;
  const looked = vi.fn<Stockfish["bestLines"]>(stockfish.bestLines);
  const searches = async (count: number) => {
    looked.mockClear();
    const reply = { content: "", toolCalls: Array.from({ length: count }, () => call!) };
    const { scores } = await runTurn(
      turn({ expected: NF3 }),
      GAME,
      { ...stockfish, bestLines: looked },
      fakeModel(reply).model,
    );
    return { calls: looked.mock.calls.length, worked: scores["Tool calls that worked"] };
  };
  const without = await searches(0);

  const eight = await searches(8);

  expect(eight).toEqual({ calls: without.calls + 4, worked: 0.5 });
});

const run = (name: string, reply: Reply | Error) =>
  runEvals(
    { games: [GAME], turns: [turn({})] },
    {
      coach: { name, model: fakeModel(reply).model },
      judge: { name: "judge", model: fakeModel(verdict(true)).model },
      stockfish,
    },
    folder,
  );

test("a run is saved, and the next one is compared with it", async () => {
  const first = await run("one", HALF);
  // Wait, so that the next run's file gets a different name.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await run("two", GOOD);

  expect(first).not.toContain("Compared with");
  expect(second).toContain("Changed since then: model");
  expect(second).toMatch(/Passed in the end +100% {2}\(up 100 over 1 case\)/);
  expect(second).toMatch(/Judged true +100% {2}\(same over 1 case\)/);
  expect(readdirSync(folder)).toHaveLength(2);
  const { last } = readLastRun(folder);
  expect(last).toMatchObject({
    model: "two",
    isFinished: true,
    cases: [{ kind: "turn" }, { kind: "game", coaching: { kind: "explained" } }],
  });
  // What it's told for both questions.
  expect(last!.instructions).toContain('"why_mistake"');
  expect(last!.instructions).toContain('"why_better"');
});

test("without a judge, the explanations aren't judged, and the other scores are still compared", async () => {
  await run("one", HALF);
  // Wait, so that the next run's file gets a different name.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const coach = { name: "one", model: fakeModel(GOOD).model };

  const text = await runEvals({ games: [GAME], turns: [] }, { coach, stockfish }, folder);

  expect(text).toContain("Judge: none, so the explanations weren't judged");
  expect(text).toMatch(/Passed in the end +100% {2}\(up 100 over 1 case\)/);
  expect(text).not.toContain("Judged ");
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
  const named = (name: string, reply: Reply): { name: string; model: Model } => ({
    name,
    model: {
      async chat() {
        order.push(name);
        return reply;
      },
    },
  });
  const failing: Stockfish = {
    ...stockfish,
    async bestLines(moves, options) {
      if (moves[0] === "f2f3") throw new Error("Stockfish failed");
      return stockfish.bestLines(moves, options);
    },
  };
  const cases = { games: [GAME, OTHER, { ...GAME, id: "again" }], turns: [] };
  const models = { coach: named("coach", GOOD), judge: named("judge", verdict(true)) };

  const text = await runEvals(cases, { ...models, stockfish: failing }, folder);

  expect(text).toContain("(1 of 3):\n  weak-king: Stockfish failed");
  expect(text).toMatch(/Passed in the end +100%/);
  expect(readLastRun(folder).last!.cases).toHaveLength(3);
  // All the coaching comes before any judging.
  expect(order).toEqual([...Array(4).fill("coach"), ...Array(4).fill("judge")]);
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
      scores: { "Moments kept": score, "Judged true": score },
      responses: [],
    })),
  });

  const text = describeRun(made("a", ["old", 1], ["new", 0]), made("b", ["old", 1], ["gone", 0]));

  expect(text).toMatch(/Moments kept +50% {2}\(same over 1 case\)/);
  expect(text).toMatch(/Judged true +50%$/m);
});

test("a case without a score in one run isn't compared for it", () => {
  const made = (...scores: (number | null)[]): Run => ({
    date: "2026-01-01T00:00:00.000Z",
    model: "one",
    judge: "two",
    instructions: "",
    isFinished: true,
    cases: scores.map((score, index) => ({
      id: `game-${index}`,
      kind: "game",
      scores: { "Judged true": score },
      responses: [],
    })),
  });

  const text = describeRun(made(1, null, null), made(1, 0, 0));

  expect(text).toMatch(/Judged true +100% {2}\(same over 1 case\)/);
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
    responses: [{ ms: 1, canUseTools: true, isFix: false, toolResults: [], isOutage: true }],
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

test("a judge's outage is reported, and that run isn't compared with", async () => {
  const judged = async (reply: Reply | Error) => {
    const models = {
      coach: { name: "coach", model: fakeModel(GOOD).model },
      judge: { name: "judge", model: fakeModel(verdict(true), reply).model },
    };
    const text = await runEvals({ games: [GAME], turns: [] }, { ...models, stockfish }, folder);
    // Wait, so that the next run's file gets a different name.
    await new Promise((resolve) => setTimeout(resolve, 5));
    return text;
  };

  await judged(verdict(true));
  const down = await judged(new UnavailableError("It's down"));
  const after = await judged(verdict(false));

  expect(down).toContain("Explanations with no usable answer from the judge: 1");
  expect(down).toContain("The judge's service couldn't be used for some of them: It's down");
  // The verdict it did give still counts.
  expect(down).toMatch(/Judged true +100%/);
  expect(after).toContain("The last run wasn't compared with");
  expect(after).toMatch(/Judged true +50% {2}\(down 50 over 1 case\)/);
  expect(after).not.toContain("couldn't be used");
});

test("with nothing better, a finished run with an outage is compared with", () => {
  saveRun(folder, saved(1, { cases: OUTAGE }));
  saveRun(folder, saved(2, { isFinished: false }));

  expect(readLastRun(folder)).toMatchObject({ last: { date: saved(1).date }, skipped: 1 });
});

test("errors that count against the model are listed", async () => {
  const models = {
    coach: { name: "coach", model: fakeModel(GOOD, GOOD, new Error("Too long")).model },
    judge: { name: "judge", model: fakeModel(verdict(true)).model },
  };
  const cases = { games: [GAME, { ...GAME, id: "long" }], turns: [] };

  const text = await runEvals(cases, { ...models, stockfish }, folder);

  expect(text).toMatch(/Passed in the end +50%/);
  expect(text).toContain("Errors that count against the model (1):\n  long: Too long");
});

test("what's done is saved along the way, so stopping a run loses little", async () => {
  const seen: Pick<Run, "isFinished" | "cases">[] = [];
  const watched = (reply: Reply): Model => ({
    async chat() {
      for (const name of readdirSync(folder)) {
        seen.push(JSON.parse(readFileSync(join(folder, name), "utf8")) as Run);
      }
      return reply;
    },
  });
  const models = {
    coach: { name: "coach", model: watched(GOOD) },
    judge: { name: "judge", model: watched(verdict(true)) },
  };

  await runEvals({ games: [GAME], turns: [turn({})] }, { ...models, stockfish }, folder);

  // Before each of the game's two questions, and then before each of the judge's two verdicts.
  expect(seen.map(({ cases }) => cases.length)).toEqual([1, 1, 2, 2]);
  expect(seen.every(({ isFinished }) => !isFinished)).toBe(true);
  expect(readdirSync(folder)).toHaveLength(1);
});

test("if the scores can't be saved, they're still shown", async () => {
  const file = join(folder, "file");
  writeFileSync(file, "");
  const models = {
    coach: { name: "coach", model: fakeModel(GOOD).model },
    judge: { name: "judge", model: fakeModel(verdict(true)).model },
  };

  const text = await runEvals({ games: [GAME], turns: [] }, { ...models, stockfish }, file);

  expect(text).toMatch(/Passed in the end +100%/);
  expect(text).toContain("These scores couldn't be saved:");
});
