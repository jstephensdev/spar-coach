import { coachGame, firstMessages, TIME_MS, type Coaching } from "../src/core/agent";
import { findMistakes, type Mistake } from "../src/core/mistakeFinder";
import type { Model } from "../src/core/model";
import { createResults } from "../src/core/results";
import type { Stockfish } from "../src/core/stockfish";
import { createTools } from "../src/core/tools";
import type { GameCase, TurnCase } from "./dataset";
import { messageOf } from "./errors";
import { judgeMoment, scoreVerdicts, type Verdict } from "./judge";
import { record, type Response, type Told } from "./recorder";
import { scoreCoaching, scoreTurn, type Scores } from "./scorers";

/** What happened in one case. Everything the model wrote is kept, so that it can be read. */
export type CaseResult = {
  id: string;
  kind: "turn" | "game";
  scores: Scores;
  responses: Response[];
  coaching?: Coaching;
  verdicts?: Verdict[];
  /** Why this case has no scores, if Stockfish or the model's service let the model down. */
  problem?: string;
  /** What the coach was told, for the judge. */
  facts?: string[];
  /** Explanations with no usable answer from the judge. They aren't scored. */
  unjudged?: number;
  /** What went wrong, if the judge's service couldn't be used for some of those. */
  judgeOutage?: string;
};

/** Asks for the next response at some point in a run, and tries any tools it asks for. */
export async function runTurn(
  turn: TurnCase,
  { game, keyMoves }: GameCase,
  stockfish: Stockfish,
  model: Model,
): Promise<CaseResult> {
  const mistakes = await findMistakes(game, stockfish, createResults());
  const missing = describeMissing(keyMoves, mistakes);
  if (missing) return unscored(turn.id, "turn", missing);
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
  const toolResults: Told[] = [];
  for (const call of response.reply?.toolCalls ?? []) {
    toolResults.push(await tools.run(call));
  }
  const scores = scoreTurn(turn, response, toolResults);
  return { id: turn.id, kind: "turn", scores, responses };
}

/** A failure that isn't the model's doing would spoil the scores, so the case gets none. */
export const unscored = (
  id: string,
  kind: CaseResult["kind"],
  problem: string,
  responses: Response[] = [],
): CaseResult => ({ id, kind, scores: {}, responses, problem });

/**
 * What Stockfish didn't list, if anything. Its searches are cut short on a busy computer, and the
 * model can't explain a mistake that it wasn't told about.
 */
function describeMissing(keyMoves: readonly number[], mistakes: readonly Mistake[]) {
  const missing = keyMoves.filter(
    (move) => !mistakes.some(({ moveNumber }) => moveNumber === move),
  );
  if (!missing.length) return undefined;
  return `Stockfish didn't list the mistake on move ${missing.join(" or ")}, so the model wasn't told about it`;
}

/** Coaches a whole game exactly as the app does. */
export async function runGame(
  { id, game, keyMoves }: GameCase,
  stockfish: Stockfish,
  model: Model,
): Promise<CaseResult> {
  const { model: recorder, responses, facts } = record(model);
  const coaching = await coachGame(game, stockfish, recorder);
  const problem =
    describeMissing(keyMoves, coaching.kind === "no-mistakes" ? [] : coaching.mistakes) ??
    responses.find(({ isOutage }) => isOutage)?.failure;
  if (problem) return { ...unscored(id, "game", problem, responses), coaching };
  const scores = scoreCoaching(coaching, responses, keyMoves);
  return { id, kind: "game", scores, responses, coaching, facts };
}

/** Adds the judge's scores to a game's. */
export async function judgeGame(
  result: CaseResult,
  { game }: GameCase,
  judge: Model,
): Promise<CaseResult> {
  const { coaching, facts = [], problem } = result;
  if (problem) return result;
  const verdicts: Verdict[] = [];
  let unjudged = 0;
  let judgeOutage: string | undefined;
  for (const moment of coaching?.kind === "explained" ? coaching.moments : []) {
    try {
      const verdict = await judgeMoment(moment, game.playerColor, facts, judge);
      if (verdict) verdicts.push(verdict);
      else unjudged++;
    } catch (error) {
      unjudged++;
      judgeOutage = messageOf(error);
    }
  }
  const scores = { ...result.scores, ...scoreVerdicts(verdicts) };
  return { ...result, scores, verdicts, unjudged, judgeOutage };
}
