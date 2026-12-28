import { Chess, type Color } from "chess.js";
import { outcomeOf, type FinishedGame, type Mode, type Outcome } from "./backup";
import { describePosition } from "./describePosition";
import { CLOSE_DEPTH, toReadable } from "./mistakeFinder";
import type { Tool, ToolCall } from "./model";
import type { Results } from "./results";
import type { Line, Score, Stockfish } from "./stockfish";

export type ToolResult = {
  /** What the model is told. A mistake in the call is told to it too (AGENT-03). */
  text: string;
  /** Whether this used up one of the positions it can ask about (AGENT-07). */
  askedStockfish: boolean;
};

export type Tools = {
  list: Tool[];
  run: (call: ToolCall) => Promise<ToolResult>;
};

/** How many of the moves that follow the model is shown, so that results stay short. */
const MOVES_SHOWN = 7;

/** The model's only two tools, for the chosen game (AGENT-02). */
export function createTools(game: FinishedGame, stockfish: Stockfish, results: Results): Tools {
  return {
    list: [GET_GAME, ANALYZE_POSITION],
    async run(call) {
      if (call.name === GET_GAME.name) return withoutStockfish(describeGame(game));
      if (call.name === ANALYZE_POSITION.name) {
        return analyzePosition(call.arguments, game, stockfish, results);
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
const failed = (problem: string) => withoutStockfish(`Error: ${problem}`);

async function analyzePosition(
  args: string,
  { moves: played, playerColor: player }: FinishedGame,
  stockfish: Stockfish,
  results: Results,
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
    return { text, askedStockfish: true };
  }
  const lines = found.map((line) => toReadable(chess, line));
  const id = results.save({ after: history.map((move) => move.san), lines });
  const turn = chess.turn() === player ? "your" : "the bot's";
  const text = [
    `Result ${id}. The position ${place}. It's ${turn} turn.`,
    position,
    "Stockfish's best moves here, with scores in pawns, where plus is good for you:",
    ...lines.map((line, index) => `${index + 1}. ${describeLine(line, player)}`),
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
function describeLine({ score, moves }: Line, player: Color): string {
  const [move, ...rest] = moves;
  const then = rest.length ? `, then ${rest.slice(0, MOVES_SHOWN).join(" ")}` : "";
  return `${move} (${describeScore(score, player)})${then}`;
}

/** In pawns, or as a forced mate, which is never a number of pawns (FACT-02). */
function describeScore(score: Score, player: Color): string {
  if ("mateIn" in score) {
    return `${score.winner === player ? "you mate" : "the bot mates"} in ${score.mateIn}`;
  }
  return `${score.centipawns > 0 ? "+" : ""}${(score.centipawns / 100).toFixed(2)}`;
}

/** The names Spar gives them. */
const DIFFICULTIES: Record<Mode, string> = {
  warmup: "Warm-up",
  spar: "Spar",
  challenge: "Challenge",
};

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

const ENDINGS: Record<Outcome["reason"], string> = {
  checkmate: "by checkmate",
  timeout: "on time",
  resignation: "by resignation",
  stalemate: "by stalemate",
  threefold: "by repetition",
  "fifty-move": "by the fifty-move rule",
  "insufficient-material": "by insufficient material",
};

/** Such as "You lost on time." */
function describeOutcome(outcome: Outcome, player: Color): string {
  const result = outcome.kind === "draw" ? "drew" : outcome.winner === player ? "won" : "lost";
  return `You ${result} ${ENDINGS[outcome.reason]}.`;
}

/** Such as "9:55", or "1:00:05" with hours. */
function describeTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const end = twoDigits(seconds % 60);
  return hours ? `${hours}:${twoDigits(minutes)}:${end}` : `${minutes}:${end}`;
}
