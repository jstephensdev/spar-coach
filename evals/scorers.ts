import type { Coaching } from "../src/core/agent";
import { FEWEST } from "../src/core/answer";
import type { ToolCall } from "../src/core/model";
import type { ExpectedCall, TurnCase } from "./dataset";
import type { Response, Told } from "./recorder";

/** From 0 to 1, or null where a score doesn't apply, so that it isn't counted. */
export type Scores = Record<string, number | null>;

/** How a whole run went. `keyMoves` are the mistakes a good answer explains. */
export function scoreCoaching(
  coaching: Coaching,
  responses: readonly Response[],
  keyMoves: readonly number[],
): Scores {
  const moments = coaching.kind === "explained" ? coaching.moments : [];
  const leftOut = coaching.kind === "explained" ? coaching.leftOut : 0;
  const mistakeCount = coaching.kind === "no-mistakes" ? 0 : coaching.mistakes.length;
  const hasEnough = moments.length > 0 && moments.length >= Math.min(FEWEST, mistakeCount);
  const explained = moments.map(({ moveNumber }) => moveNumber);
  const results = responses.flatMap(({ toolResults }) => toolResults);
  return {
    "Passed in the end": Number(hasEnough && !leftOut),
    "Moments kept": moments.length ? moments.length / (moments.length + leftOut) : 0,
    "Key mistakes explained": share(keyMoves, (move) => explained.includes(move)),
    "Looked before saving": share(explained, (move) => lookedBeforeSaving(move, responses)),
    "Tool calls that worked": scoreCalls(results),
  };
}

/** Whether it had looked at the mistake and the better move before it first tried to explain them. */
function lookedBeforeSaving(moveNumber: number, responses: readonly Response[]): boolean {
  const used = (tool: string, { reply }: Response) =>
    !!reply?.toolCalls.some((call) => matches(call, { tool, moveNumber }));
  const firstSave = responses.findIndex((response) => used("save_explanation", response));
  const earlier = responses.slice(0, firstSave);
  return ["look_at_mistake", "look_at_better_move"].every((tool) =>
    earlier.some((response) => used(tool, response)),
  );
}

/** How one turn went. Only its first call is checked, and `toolResults` are for all of them. */
export function scoreTurn(
  { expected }: TurnCase,
  response: Response,
  toolResults: readonly Told[],
): Scores {
  const [call] = response.reply?.toolCalls ?? [];
  const isRight = Number(!!call && expected.some((one) => matches(call, one)));
  return {
    "Golden: made the right call": expected.length === 1 ? isRight : null,
    "Secondary: made a fair call": expected.length > 1 ? isRight : null,
    "Negative: used no tool": expected.length ? null : Number(!!response.reply && !call),
    "Tool calls that worked": scoreCalls(toolResults),
  };
}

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

function matches({ name, arguments: args }: ToolCall, expected: ExpectedCall): boolean {
  if (name !== expected.tool) return false;
  try {
    const input = JSON.parse(args) as { move_number?: unknown } | null;
    return input?.move_number === expected.moveNumber;
  } catch {
    return false;
  }
}
