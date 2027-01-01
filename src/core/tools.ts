import { Chess, type Color } from "chess.js";
import { MOST, type Moment } from "./answer";
import type { FinishedGame } from "./backup";
import { describeMoves, MOVES_SHOWN } from "./describeMoves";
import { CLOSE_DEPTH, toReadable, type Mistake } from "./mistakeFinder";
import type { FailedBy, Tool, ToolCall } from "./model";
import type { Line, Stockfish } from "./stockfish";
import { describeScore, describeTime } from "./words";

export type ToolResult = {
  /** What the model is told. A mistake in the call is told to it too (AGENT-03). */
  text: string;
  /** Missing if it worked. */
  failedBy?: FailedBy;
};

export type Tools = {
  list: Tool[];
  run: (call: ToolCall) => Promise<ToolResult>;
  /** The explanations kept so far, in the order played, and how many failed and weren't fixed. */
  saved: () => { moments: Moment[]; leftOut: number };
};

/** How many moves `try_move` can ask Stockfish about (AGENT-04). */
export const MAX_TRIES = 4;

const MOVE_NUMBER = { type: "integer", description: "The mistake's move number, from the list." };

const LOOK_AT_MISTAKE: Tool = {
  name: "look_at_mistake",
  description:
    "Shows what went wrong in one of the mistakes: the position, the move the player made, and what followed it.",
  parameters: {
    type: "object",
    properties: { move_number: MOVE_NUMBER },
    required: ["move_number"],
  },
};

const LOOK_AT_BETTER_MOVE: Tool = {
  name: "look_at_better_move",
  description:
    "Shows why the better move works for one of the mistakes: what would have followed it.",
  parameters: {
    type: "object",
    properties: { move_number: MOVE_NUMBER },
    required: ["move_number"],
  },
};

const TRY_MOVE: Tool = {
  name: "try_move",
  description:
    "Asks Stockfish about a different move the player could have made instead of one of the mistakes. Gives its score and what would have followed.",
  parameters: {
    type: "object",
    properties: {
      move_number: MOVE_NUMBER,
      move: { type: "string", description: 'The one move to try, such as "Nf3".' },
    },
    required: ["move_number", "move"],
  },
};

const SAVE_EXPLANATION: Tool = {
  name: "save_explanation",
  description:
    "Saves your finished explanation of one of the mistakes, for the player to read. Use it once for each mistake you explain.",
  parameters: {
    type: "object",
    properties: {
      move_number: MOVE_NUMBER,
      why_mistake: { type: "string", description: "What went wrong." },
      why_better: { type: "string", description: "Why the better move works." },
      how_to_improve: {
        type: "string",
        description: "One thing to check before moving that would have caught this mistake.",
      },
    },
    required: ["move_number", "why_mistake", "why_better", "how_to_improve"],
  },
};

const ALL_TOOLS = [LOOK_AT_MISTAKE, LOOK_AT_BETTER_MOVE, TRY_MOVE, SAVE_EXPLANATION];

/** The model's only tools, for the mistakes in the chosen game (AGENT-02). */
export function createTools(
  game: FinishedGame,
  stockfish: Stockfish,
  mistakes: readonly Mistake[],
): Tools {
  const player = game.playerColor;
  const saved = new Map<number, Moment>();
  /** The mistakes whose explanation failed and hasn't been fixed (CHECK-05). */
  const unfixed = new Set<number>();
  let tries = 0;

  function lookAtMistake({ moveNumber, played, timeLeftMs, position }: Mistake): ToolResult {
    const text = [
      `Move ${moveNumber}, with ${describeTime(timeLeftMs)} left. You played ${describeLine(played, player)}.`,
      describeMoves(boardBefore(game, moveNumber), played.moves, player),
      "The position before your move:",
      position,
    ].join("\n");
    return { text };
  }

  function lookAtBetterMove({ moveNumber, best }: Mistake): ToolResult {
    const text = [
      `Move ${moveNumber}. You didn't play this, but it was better: ${describeLine(best, player)}.`,
      describeMoves(boardBefore(game, moveNumber), best.moves, player),
    ].join("\n");
    return { text };
  }

  async function tryMove({ moveNumber }: Mistake, move: unknown): Promise<ToolResult> {
    if (typeof move !== "string") return failed('move must be one move, such as "Nf3".');
    const board = boardBefore(game, moveNumber);
    const before = board.history({ verbose: true }).map(({ lan }) => lan);
    const chosen = readMove(board, move);
    if (!chosen) return failed(`${move} isn't a legal move on move ${moveNumber}.`);
    if (tries >= MAX_TRIES) return failed(`you've tried all ${MAX_TRIES} moves you can.`);

    tries++;
    let found: Line;
    try {
      found = await stockfish.scoreMove(before, chosen, { depth: CLOSE_DEPTH, player });
    } catch {
      const text = "Error: Stockfish couldn't look at that move. Try again, or use what you have.";
      return { text, failedBy: "stockfish" };
    }
    const line = toReadable(board, found);
    const text = [
      `Move ${moveNumber}. You didn't play this, but if you had: ${describeLine(line, player)}.`,
      describeMoves(board, line.moves, player),
    ].join("\n");
    return { text };
  }

  function saveExplanation(mistake: Mistake, input: Input): ToolResult {
    const { moveNumber, played, best, timeLeftMs } = mistake;
    if (saved.has(moveNumber)) return failed(`you've already explained move ${moveNumber}.`);
    if (saved.size >= MOST) {
      return failed(`you've explained ${MOST} mistakes, which is the most you can.`);
    }
    const parts = ["why_mistake", "why_better", "how_to_improve"];
    const empty = parts.filter((part) => !readText(input[part]));
    if (empty.length) {
      unfixed.add(moveNumber);
      return failed(`${empty.join(" and ")} must be text, and can't be empty.`);
    }

    unfixed.delete(moveNumber);
    saved.set(moveNumber, {
      moveNumber,
      played,
      better: best,
      timeLeftMs,
      whyMistake: readText(input.why_mistake),
      whyBetter: readText(input.why_better),
      howToImprove: readText(input.how_to_improve),
    });
    return { text: `Saved your explanation of move ${moveNumber}.` };
  }

  return {
    list: ALL_TOOLS,

    async run({ name, arguments: args }) {
      if (!ALL_TOOLS.some((tool) => tool.name === name)) {
        const names = ALL_TOOLS.map((tool) => tool.name).join(", ");
        return failed(`there's no tool called ${name}. Use ${names}.`);
      }
      const input = readInput(args);
      if (!input) return failed("the arguments aren't valid JSON.");
      const mistake = mistakes.find(({ moveNumber }) => moveNumber === input.move_number);
      if (!mistake) {
        const numbers = mistakes.map(({ moveNumber }) => moveNumber).sort((a, b) => a - b);
        return failed(`move_number must be one of the mistakes: ${numbers.join(", ")}.`);
      }

      if (name === LOOK_AT_MISTAKE.name) return lookAtMistake(mistake);
      if (name === LOOK_AT_BETTER_MOVE.name) return lookAtBetterMove(mistake);
      if (name === TRY_MOVE.name) return tryMove(mistake, input.move);
      return saveExplanation(mistake, input);
    },

    saved: () => ({
      moments: [...saved.values()].sort((a, b) => a.moveNumber - b.moveNumber),
      leftOut: unfixed.size,
    }),
  };
}

/** What the model wrote for a tool, which may not be what was asked for. */
type Input = Record<string, unknown>;

const failed = (problem: string): ToolResult => ({ text: `Error: ${problem}`, failedBy: "model" });

/** Nothing if it isn't JSON. */
function readInput(args: string): Input | undefined {
  try {
    return (JSON.parse(args) ?? {}) as Input;
  } catch {
    return undefined;
  }
}

/** The text without spaces around it, which is empty if it isn't text. */
const readText = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** The position before the player's move with this number. */
function boardBefore({ moves, playerColor }: FinishedGame, moveNumber: number): Chess {
  const board = new Chess();
  const movesBefore = (moveNumber - 1) * 2 + (playerColor === "w" ? 0 : 1);
  for (const { san } of moves.slice(0, movesBefore)) board.move(san);
  return board;
}

/** The move the way Stockfish writes it, such as "g1f3", or nothing if it isn't legal. */
function readMove(board: Chess, move: string): string | undefined {
  try {
    const { san, lan } = board.move(move);
    board.undo();
    // chess.js allows passing, which isn't a legal move, and which stops Stockfish.
    return san === "--" ? undefined : lan;
  } catch {
    return undefined;
  }
}

/** Such as "Bb5 (+0.35), then a6 Ba4". */
export function describeLine({ score, moves }: Line, player: Color): string {
  const [move, ...rest] = moves;
  const then = rest.length ? `, then ${rest.slice(0, MOVES_SHOWN).join(" ")}` : "";
  return `${move} (${describeScore(score, player)})${then}`;
}

/** The same, without the moves that follow, such as "Bb5 (+0.35)". */
export const describeFirstMove = (line: Line, player: Color) =>
  describeLine({ ...line, moves: line.moves.slice(0, 1) }, player);
