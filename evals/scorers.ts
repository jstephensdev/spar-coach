import type { ToolCall } from "../src/core/model";
import type { ExpectedCall, TurnCase } from "./dataset";
import type { Response } from "./recorder";

/** From 0 to 1. A score that doesn't apply to a case is left out. */
export type Scores = Record<string, number>;

/** The calls that should be made for a mistake, in order. Others can come between them. */
export const expectedCalls = (moveNumber: number): ExpectedCall[] =>
  ["look_at_mistake", "look_at_better_move"].map((tool) => ({ tool, moveNumber }));

/** The share of the expected calls that were made in order, over all the mistakes to look up. */
export function scoreToolOrder(
  responses: readonly Response[],
  movesToLookUp: readonly number[],
): Scores {
  const calls = responses.flatMap(({ reply }) => reply?.toolCalls ?? []);
  let expectedCount = 0;
  let foundCount = 0;
  for (const moveNumber of movesToLookUp) {
    const expected = expectedCalls(moveNumber);
    let found = 0;
    for (const call of calls) {
      const next = expected[found];
      if (next && matches(call, next)) found++;
    }
    expectedCount += expected.length;
    foundCount += found;
  }
  return { "Tool order": foundCount / expectedCount };
}

/** Golden cases expect one call, secondary cases have several that are fair, and negative none. */
export function scoreTurn({ expected }: TurnCase, { reply }: Response): Scores {
  const calls = reply?.toolCalls ?? [];
  if (!expected.length) return { "Tools avoided": Number(!!reply && !calls.length) };
  if (expected.length > 1) return { "Selection score": scoreSelection(calls, expected) };
  const isSelected = expected.every((one) => calls.some((call) => matches(call, one)));
  return { "Tools selected": Number(isSelected) };
}

/** Combines how many of the tools used were right with how many of the right ones were used. */
function scoreSelection(calls: readonly ToolCall[], expected: readonly ExpectedCall[]): number {
  const right = calls.filter((call) => expected.some((one) => matches(call, one)));
  const hits = new Set(right.map(({ name }) => name)).size;
  if (!hits) return 0;
  const precision = hits / new Set(calls.map(({ name }) => name)).size;
  const recall = hits / new Set(expected.map(({ tool }) => tool)).size;
  return (2 * precision * recall) / (precision + recall);
}

const matches = (call: ToolCall, { tool, moveNumber }: ExpectedCall) =>
  call.name === tool && readMoveNumber(call) === moveNumber;

function readMoveNumber({ arguments: args }: ToolCall): unknown {
  try {
    return (JSON.parse(args) as { move_number?: unknown } | null)?.move_number;
  } catch {
    return undefined;
  }
}

/** Such as "look_at_mistake 7", or only the tool's name if the move can't be read. */
export function describeCall(call: ToolCall): string {
  const moveNumber = readMoveNumber(call);
  return moveNumber === undefined ? call.name : `${call.name} ${String(moveNumber)}`;
}
