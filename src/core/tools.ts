import { Chess, type Color } from "chess.js";
import type { FinishedGame } from "./backup";
import { describeMoves, movesToShow } from "./describeMoves";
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
};

/** How many moves `try_move` can ask Stockfish about (AGENT-04). */
export const MAX_TRIES = 4;

const MOVE_NUMBER = { type: "integer", description: "The mistake's move number, from the list." };

const LOOK_AT_MISTAKE: Tool = {
  name: "look_at_mistake",
  description:
    "Shows what went wrong in one of the mistakes: the position, the move the player made, and what followed it. Use it once for each mistake you explain.",
  parameters: {
    type: "object",
    properties: { move_number: MOVE_NUMBER },
    required: ["move_number"],
  },
};

const LOOK_AT_BETTER_MOVE: Tool = {
  name: "look_at_better_move",
  description:
    "Shows why the better move works for one of the mistakes: what would have followed it. Use it once for each mistake you explain, after look_at_mistake.",
  parameters: {
    type: "object",
    properties: { move_number: MOVE_NUMBER },
    required: ["move_number"],
  },
};

const TRY_MOVE: Tool = {
  name: "try_move",
  description:
    "Asks Stockfish about a different move the player could have made instead of one of the mistakes. Gives its score and what would have followed. It doesn't show the better move, so use look_at_better_move for that.",
  parameters: {
    type: "object",
    properties: {
      move_number: MOVE_NUMBER,
      move: { type: "string", description: 'The one move to try, such as "Nf3".' },
    },
    required: ["move_number", "move"],
  },
};

const ALL_TOOLS = [LOOK_AT_MISTAKE, LOOK_AT_BETTER_MOVE, TRY_MOVE];

/** The model's only tools, for the mistakes in the chosen game (AGENT-02). */
export function createTools(
  game: FinishedGame,
  stockfish: Stockfish,
  mistakes: readonly Mistake[],
): Tools {
  const player = game.playerColor;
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
      return tryMove(mistake, input.move);
    },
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
  const [move, ...rest] = movesToShow(moves);
  const then = rest.length ? `, then ${rest.join(" ")}` : "";
  return `${move} (${describeScore(score, player)})${then}`;
}
