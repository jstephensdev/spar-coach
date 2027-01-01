import { Chess, type Color } from "chess.js";
import { outcomeOf, type FinishedGame } from "./backup";
import { describeMoves, MOVES_SHOWN } from "./describeMoves";
import { describePosition } from "./describePosition";
import { CLOSE_DEPTH, toReadable, type Mistake } from "./mistakeFinder";
import type { FailedBy, Tool, ToolCall } from "./model";
import type { Results } from "./results";
import type { Line, Stockfish } from "./stockfish";
import { describeOutcome, describeScore, describeTime, DIFFICULTIES } from "./words";

export type ToolResult = {
  /** What the model is told. A mistake in the call is told to it too (AGENT-03). */
  text: string;
  /** Whether this used up one of the positions it can ask about (AGENT-07). */
  askedStockfish: boolean;
  /** Missing if it worked. */
  failedBy?: FailedBy;
};

export type Tools = {
  list: Tool[];
  run: (call: ToolCall) => Promise<ToolResult>;
  /** Whether it can ask about any more positions. */
  hasPositionsLeft: () => boolean;
};

/** Kept low so that a review is quick (AGENT-04). */
export const MAX_POSITIONS = 4;

/** The model's only two tools, for the chosen game (AGENT-02) and the mistakes it's asked about. */
export function createTools(
  game: FinishedGame,
  stockfish: Stockfish,
  results: Results,
  mistakes: readonly Mistake[] = [],
): Tools {
  let positions = 0;
  const hasPositionsLeft = () => positions < MAX_POSITIONS;
  return {
    list: [GET_GAME, ANALYZE_POSITION],
    hasPositionsLeft,
    async run(call) {
      if (call.name === GET_GAME.name) return withoutStockfish(describeGame(game));
      if (call.name === ANALYZE_POSITION.name) {
        if (!hasPositionsLeft()) {
          return failed(`you've asked about all ${MAX_POSITIONS} positions you can.`);
        }
        const result = await analyzePosition(call.arguments, game, stockfish, results, mistakes);
        if (result.askedStockfish) positions++;
        return result;
      }
      return failed(
        `there's no tool called ${call.name}. Use ${GET_GAME.name} or ${ANALYZE_POSITION.name}.`,
      );
    },
  };
}

const GET_GAME: Tool = {
  name: "get_game",
  description:
    "Gives the whole game: its moves, the player's time left before each of their moves, their color, the result, the difficulty and both ratings.",
  parameters: { type: "object", properties: {} },
};

const ANALYZE_POSITION: Tool = {
  name: "analyze_position",
  description:
    "Asks Stockfish about a position in the game, or one that other moves would have led to. Gives a result ID, a description of the position, and the best three moves with their scores and the moves that could follow.",
  parameters: {
    type: "object",
    properties: {
      move_number: {
        type: "integer",
        description: "Starts from the position before the player's move with this number.",
      },
      moves: {
        type: "array",
        items: { type: "string" },
        description:
          'Moves to try from there, in order, taking turns, such as ["Bg5", "h6"]. Leave it out to ask about the position itself.',
      },
    },
    required: ["move_number"],
  },
};

const withoutStockfish = (text: string): ToolResult => ({ text, askedStockfish: false });
const failed = (problem: string): ToolResult => ({
  ...withoutStockfish(`Error: ${problem}`),
  failedBy: "model",
});

async function analyzePosition(
  args: string,
  { moves: played, playerColor: player }: FinishedGame,
  stockfish: Stockfish,
  results: Results,
  mistakes: readonly Mistake[],
): Promise<ToolResult> {
  let input: { move_number?: unknown; moves?: unknown } | null;
  try {
    input = JSON.parse(args);
  } catch {
    return failed("the arguments aren't valid JSON.");
  }

  // How many moves came before the player's first, and then before the one asked about.
  const first = player === "w" ? 0 : 1;
  const last = Math.floor((played.length - first) / 2) + 1;
  const number = input?.move_number;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > last) {
    return failed(`move_number must be a whole number from 1 to ${last}.`);
  }
  const tries = input?.moves ?? [];
  if (!Array.isArray(tries) || !tries.every((move) => typeof move === "string")) {
    return failed('moves must be a list, such as ["Bg5", "h6"].');
  }

  const chess = new Chess();
  for (const { san } of played.slice(0, first + (number - 1) * 2)) chess.move(san);
  let place = `before your move ${number}`;
  for (const [index, move] of tries.entries()) {
    const san = tryMove(chess, move);
    if (!san) return failed(`${move} isn't a legal move ${place}.`);
    place += index ? ` ${san}` : `, then ${san}`;
  }

  const position = describePosition(chess, player);
  const outcome = outcomeOf(chess);
  if (outcome) {
    const ending = describeOutcome(outcome, player);
    return withoutStockfish(`The position ${place}. The game is over here. ${ending}\n${position}`);
  }

  const history = chess.history({ verbose: true });
  let found: Line[];
  try {
    const options = { depth: CLOSE_DEPTH, count: 3, player };
    found = await stockfish.bestLines(
      history.map((move) => move.lan),
      options,
    );
  } catch {
    const text =
      "Error: Stockfish couldn't analyze that position. Try again, or use what you have.";
    return { text, askedStockfish: true, failedBy: "stockfish" };
  }
  const lines = found.map((line) => toReadable(chess, line));
  const id = results.save({ after: history.map((move) => move.san), lines });
  const turn = chess.turn() === player ? "your" : "the bot's";
  // What would follow a better move is kept for the second question (AGENT-09).
  const isMistake = !tries.length && mistakes.some(({ moveNumber }) => moveNumber === number);
  const text = [
    `Result ${id}. The position ${place}. It's ${turn} turn.`,
    position,
    "Stockfish's best moves here, with scores in pawns, where plus is good for you:",
    ...lines.flatMap((line, index) =>
      isMistake
        ? [`${index + 1}. ${describeFirstMove(line, player)}`]
        : [`${index + 1}. ${describeLine(line, player)}`, describeMoves(chess, line.moves, player)],
    ),
  ].join("\n");
  return { text, askedStockfish: true };
}

/** Plays a move and gives it as people write it, or nothing if it isn't legal. */
function tryMove(chess: Chess, move: string): string | undefined {
  try {
    const { san } = chess.move(move);
    // chess.js allows passing, which isn't a legal move, and which stops Stockfish.
    return san === "--" ? undefined : san;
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

function describeGame(game: FinishedGame): string {
  const { moves, playerColor: player, outcome, mode, playerRating, botRating } = game;
  const written = moves.map(({ san, timeLeftMs }) =>
    timeLeftMs === undefined ? san : `${san} (${describeTime(timeLeftMs)})`,
  );
  const rows = Array.from({ length: Math.ceil(moves.length / 2) }, (_, row) =>
    [`${row + 1}.`, ...written.slice(row * 2, row * 2 + 2)].join(" "),
  );
  return [
    `You played ${player === "w" ? "White" : "Black"} against the bot. ${describeOutcome(outcome, player)}`,
    `Difficulty: ${DIFFICULTIES[mode]}. Your rating: ${Math.round(playerRating)}. The bot's rating: ${Math.round(botRating)}.`,
    "The moves, with your time left before each of yours:",
    ...rows,
  ].join("\n");
}
