import {
  coachGame,
  firstMessages,
  MAX_POSITIONS,
  NO_MORE_POSITIONS,
  type Coaching,
} from "../src/core/agent";
import { checkAnswer } from "../src/core/answer";
import { findMistakes, type Mistake } from "../src/core/mistakeFinder";
import type { Model } from "../src/core/model";
import { createResults } from "../src/core/results";
import type { Stockfish } from "../src/core/stockfish";
import { ANALYZE_POSITION, createTools } from "../src/core/tools";
import type { GameCase, TurnCase } from "./dataset";
import { judgeMoment, scoreVerdicts, type Verdict } from "./judge";
import { record, type Response } from "./recorder";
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
  /** Explanations the judge gave no usable answer about. They aren't scored. */
  unjudged?: number;
};

/** As long as a whole run gets (AGENT-06). */
const TURN_MS = 60_000;

/** Asks for a single response, and tries any tools it asks for. */
export async function runTurn(
  turn: TurnCase,
  { game, keyMoves }: GameCase,
  stockfish: Stockfish,
  model: Model,
): Promise<CaseResult> {
  const results = createResults();
  const mistakes = await findMistakes(game, stockfish, results);
  const missing = describeMissing(keyMoves, mistakes);
  if (missing) return unscored(turn.id, "turn", missing);
  const messages = firstMessages(game, mistakes, results);
  if (turn.ask)
    messages.push({ role: "user", content: `${messages.pop()!.content}\n\n${turn.ask}` });

  const tools = createTools(game, stockfish, results);
  const recorded = record(model);
  try {
    await recorded.model.chat(messages, {
      tools: tools.list,
      canUseTools: turn.canUseTools ?? true,
      signal: AbortSignal.timeout(TURN_MS),
    });
  } catch (error) {
    console.error(error);
  }
  const response = recorded.responses[0]!;
  const { responses } = recorded;
  if (response.isOutage) return unscored(turn.id, "turn", response.failure!, responses);
  const toolResults: string[] = [];
  let positions = 0;
  for (const call of response.reply?.toolCalls ?? []) {
    // The coach's own limit (AGENT-04), so that a model that repeats itself can't hold things up.
    if (call.name === ANALYZE_POSITION.name && positions === MAX_POSITIONS) {
      toolResults.push(NO_MORE_POSITIONS);
      continue;
    }
    const { text, askedStockfish } = await tools.run(call);
    if (askedStockfish) positions++;
    toolResults.push(text);
  }
  const { moments, problems } = checkAnswer(
    response.reply?.content ?? "",
    mistakes,
    results,
    game.playerColor,
  );
  const passed = moments.length > 0 && !problems.length;
  const scores = scoreTurn(turn, game, response, { toolResults, passed });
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
  for (const moment of coaching?.kind === "explained" ? coaching.moments : []) {
    const verdict = await judgeMoment(moment, game.playerColor, facts, judge);
    if (verdict) verdicts.push(verdict);
    else unjudged++;
  }
  const scores = { ...result.scores, ...scoreVerdicts(verdicts) };
  return { ...result, scores, verdicts, unjudged };
}
