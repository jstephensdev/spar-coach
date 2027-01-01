import { Chess } from "chess.js";
import type { Coaching } from "../src/core/agent";
import type { FinishedGame } from "../src/core/backup";
import type { ToolCall } from "../src/core/model";
import type { ExpectedCall, TurnCase } from "./dataset";
import type { Response, Told } from "./recorder";

/** From 0 to 1, or null where a score doesn't apply, so that it isn't counted. */
export type Scores = Record<string, number | null>;

/** The aim for each response, in DESIGN.md. */
const QUICK_MS = 10_000;

/** How a whole run went. `keyMoves` are the mistakes a good answer explains. */
export function scoreCoaching(
  coaching: Coaching,
  responses: readonly Response[],
  keyMoves: readonly number[],
): Scores {
  const moments = coaching.kind === "explained" ? coaching.moments : [];
  const leftOut = coaching.kind === "explained" ? coaching.leftOut : 0;
  const passed = coaching.kind === "explained" && !leftOut && !coaching.problems.length;
  const explained = moments.map(({ moveNumber }) => moveNumber);
  const results = responses.flatMap(({ toolResults }) => toolResults);
  return {
    "Passed the first time": Number(passed && !responses.some(({ isFix }) => isFix)),
    "Passed in the end": Number(passed),
    "Moments kept": moments.length ? moments.length / (moments.length + leftOut) : 0,
    "Key mistakes explained": share(keyMoves, (move) => explained.includes(move)),
    "Tool calls that worked": scoreCalls(results),
    // Only right after it used one. It can't use them for a fix or the second question either, but
    // then it has nothing to stop.
    "Stopped using tools when told": share(
      responses.filter(
        ({ canUseTools, toolResults, reply }) => !canUseTools && toolResults.length && reply,
      ),
      ({ reply }) => !reply!.toolCalls.length,
    ),
    "Under 10 seconds": scoreSpeed(responses),
  };
}

/** How one turn went. `toolResults` are for the calls it made, and `passed` is for its answer. */
export function scoreTurn(
  { expected }: TurnCase,
  game: FinishedGame,
  response: Response,
  { toolResults, passed }: { toolResults: Told[]; passed: boolean },
): Scores {
  const calls = response.reply?.toolCalls ?? [];
  const shouldAnswer = expected === "answer";
  return {
    "Answered without tools": shouldAnswer ? Number(!!response.reply && !calls.length) : null,
    "Answer passed the checks": shouldAnswer ? Number(passed) : null,
    "Asked for the right thing": shouldAnswer
      ? null
      : Number(calls.some((call) => matches(call, expected, game))),
    "Tool calls that worked": scoreCalls(toolResults),
    "Under 10 seconds": scoreSpeed([response]),
  };
}

const scoreSpeed = (responses: readonly Response[]) =>
  share(responses, ({ ms, reply }) => !!reply && ms < QUICK_MS);

/** How many of these pass, from 0 to 1, or null if there are none. */
export function share<Item>(items: readonly Item[], passes: (item: Item) => boolean) {
  return items.length ? items.filter(passes).length / items.length : null;
}

/** Stockfish failing isn't the model's mistake, so those calls aren't counted. */
const scoreCalls = (results: readonly Told[]) =>
  share(
    results.filter(({ failedBy }) => failedBy !== "stockfish"),
    ({ failedBy }) => !failedBy,
  );

function matches(
  { name, arguments: args }: ToolCall,
  expected: ExpectedCall,
  game: FinishedGame,
): boolean {
  if (name !== expected.tool) return false;
  if (expected.moveNumber === undefined) return true;
  let input: { move_number?: unknown; moves?: unknown } | null;
  try {
    input = JSON.parse(args);
  } catch {
    return false;
  }
  if (input?.move_number !== expected.moveNumber) return false;
  const reached = positionAfter(game, expected.moveNumber, input.moves ?? []);
  return !!reached && reached === positionAfter(game, expected.moveNumber, expected.moves ?? []);
}

/**
 * The position these moves lead to from before the player's move with this number, or nothing if
 * they can't be played. Positions are compared, as a move can be written in several ways.
 */
function positionAfter(game: FinishedGame, moveNumber: number, moves: unknown): string | undefined {
  if (!Array.isArray(moves) || !moves.every((move) => typeof move === "string")) return undefined;
  const before = (moveNumber - 1) * 2 + (game.playerColor === "w" ? 0 : 1);
  const chess = new Chess();
  try {
    for (const { san } of game.moves.slice(0, before)) chess.move(san);
    for (const move of moves) chess.move(move);
  } catch {
    return undefined;
  }
  return chess.fen();
}
