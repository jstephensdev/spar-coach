import { coachGame, firstMessages, TIME_MS, type Coaching } from "../src/core/agent";
import type { Model } from "../src/core/model";
import type { Stockfish } from "../src/core/stockfish";
import { createTools } from "../src/core/tools";
import type { ExpectedCall, GameCase, TurnCase } from "./dataset";
import { judgeAnswer, OUTPUT_QUALITY, type Verdict } from "./judge";
import { record, type Response } from "./recorder";
import { describeCall, expectedCalls, scoreToolOrder, scoreTurn, type Scores } from "./scorers";

/** What happened in one case. Everything the model wrote is kept, so that it can be read. */
export type CaseResult = {
  id: string;
  kind: "turn" | "game";
  scores: Scores;
  /** What it should have done, for the report. Missing if the case couldn't be scored. */
  wanted?: string;
  responses: Response[];
  coaching?: Coaching;
  verdict?: Verdict;
  /** Why this case has no scores, if Stockfish or the model's service let the model down. */
  problem?: string;
  /** For the judge: the task, then what the tools say, even if the coach never looked. */
  facts?: string[];
};

/** Asks for the next response at some point in a run. */
export async function runTurn(
  turn: TurnCase,
  { game, mistakes }: GameCase,
  stockfish: Stockfish,
  model: Model,
): Promise<CaseResult> {
  const messages = firstMessages(game, mistakes);
  const tools = createTools(game, stockfish, mistakes);
  for (const [index, { tool, input }] of turn.before.entries()) {
    const call = { id: `call-${index + 1}`, name: tool, arguments: JSON.stringify(input) };
    const { text, failedBy } = await tools.run(call);
    messages.push(
      { role: "assistant", content: "", toolCalls: [call] },
      { role: "tool", toolCallId: call.id, content: text, failedBy },
    );
  }

  const recorded = record(model);
  try {
    await recorded.model.chat(messages, {
      tools: tools.list,
      // As long as a whole run gets (AGENT-06).
      signal: AbortSignal.timeout(TIME_MS),
    });
  } catch (error) {
    console.error(error);
  }
  const response = recorded.responses[0]!;
  const { responses } = recorded;
  if (response.isOutage) return unscored(turn.id, "turn", response.failure!, responses);
  const scores = scoreTurn(turn, response);
  const wanted = turn.expected.map(describeExpected).join(" or ") || "no tool";
  return { id: turn.id, kind: "turn", scores, wanted, responses };
}

const describeExpected = ({ tool, moveNumber }: ExpectedCall) => `${tool} ${moveNumber}`;

/** A failure that isn't the model's doing would spoil the scores, so the case gets none. */
export const unscored = (
  id: string,
  kind: CaseResult["kind"],
  problem: string,
  responses: Response[] = [],
): CaseResult => ({ id, kind, scores: {}, responses, problem });

/** Coaches a whole game as the app does, but with the mistakes that were saved for it. */
export async function runGame(
  { id, game, mistakes, movesToLookUp }: GameCase,
  stockfish: Stockfish,
  model: Model,
): Promise<CaseResult> {
  const { model: recorder, responses, facts: told } = record(model);
  const coaching = await coachGame(game, stockfish, recorder, undefined, mistakes);
  const problem = responses.find(({ isOutage }) => isOutage)?.failure;
  if (problem) return { ...unscored(id, "game", problem, responses), coaching };
  const scores = scoreToolOrder(responses, movesToLookUp);
  const tools = createTools(game, stockfish, mistakes);
  const facts = new Set(told);
  for (const { tool, moveNumber } of mistakes.flatMap((one) => expectedCalls(one.moveNumber))) {
    const input = JSON.stringify({ move_number: moveNumber });
    facts.add((await tools.run({ id: "look", name: tool, arguments: input })).text);
  }
  const calls = movesToLookUp.flatMap(expectedCalls).map(describeExpected);
  const wanted = `${calls.join(", ")}, then an answer`;
  return { id, kind: "game", scores, wanted, responses, coaching, facts: [...facts] };
}

/** Adds the judge's score to a game's. */
export async function judgeGame(result: CaseResult, judge: Model): Promise<CaseResult> {
  const { coaching, facts = [], problem, responses } = result;
  if (problem) return result;
  const [task = "", ...toolResults] = facts;
  const toolsCalled = responses.flatMap(({ reply }) => reply?.toolCalls ?? []).map(describeCall);
  const answer = coaching?.kind === "explained" ? coaching.answer : "";
  const verdict = await judgeAnswer({ task, toolsCalled, toolResults, answer }, judge);
  const scores = { ...result.scores, [OUTPUT_QUALITY]: verdict.score / 10 };
  return { ...result, scores, verdict };
}
