// Adapted from Spar's src/storage/backup.ts and gameRecord.ts. A change to
// Spar's backup format has to be matched here.
import { Chess, DEFAULT_POSITION, type Color } from "chess.js";

/** Why a file can't be used, in words for the player (BACKUP-02). */
export class BackupError extends Error {}

/** The backup format Spar saves today. */
const VERSION = 2;
/** The most finished games Spar keeps. */
const MAX_GAMES = 1000;
/** Far more than 1,000 games take up, so a bigger file isn't a backup. */
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

const NOT_OURS = "That file isn't a Spar backup.";
const OLDER = "That backup is from an older version of Spar. Save a new one in Spar's Settings.";
const NEWER = "That backup is from a newer version of Spar. The coach can't read it yet.";
const TOO_BIG = "That file is too big to be a Spar backup.";
const DAMAGED = "That backup is damaged, so nothing was loaded.";

export type Mode = "warmup" | "spar" | "challenge";

/** How a game ended. */
export type Outcome =
  | { kind: "win"; winner: Color; reason: "checkmate" | "timeout" | "resignation" }
  | { kind: "draw"; reason: "stalemate" | "threefold" | "fifty-move" | "insufficient-material" };

export type GameMove = {
  color: Color;
  /** As people write it, such as "Nf3". */
  san: string;
  /** As Stockfish writes it, such as "g1f3" or "e7e8q". */
  uci: string;
  /** The player's time before this move. Only the player has a clock. */
  timeLeftMs?: number;
};

export type FinishedGame = {
  id: string;
  /** Epoch milliseconds. */
  endedAt: number;
  playerColor: Color;
  outcome: Outcome;
  mode: Mode;
  /** The player's rating when the game started. */
  playerRating: number;
  botRating: number;
  /** The player's time when the game ended. */
  timeLeftAtEndMs: number;
  moves: GameMove[];
};

/** The finished games in a backup, newest first. All of it is checked, or none is used. */
export function readBackup(text: string): FinishedGame[] {
  if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) throw new BackupError(TOO_BIG);
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new BackupError(NOT_OURS);
  }
  if (!isObject(file) || file.app !== "spar") throw new BackupError(NOT_OURS);
  const { version, games, profile } = file;
  if (typeof version === "number" && version > VERSION) throw new BackupError(NEWER);
  if (typeof version === "number" && version < VERSION) throw new BackupError(OLDER);
  if (
    version !== VERSION ||
    !isProfile(profile) ||
    !Array.isArray(games) ||
    games.length > MAX_GAMES ||
    !games.every(isGameRecord)
  ) {
    throw new BackupError(DAMAGED);
  }
  return games.map(readGame).sort((a, b) => b.endedAt - a.endedAt);
}

/** The parts of a game that Spar saves and the coach uses. */
type GameRecord = {
  id: string;
  endedAt: number;
  playerColor: Color;
  timeControl: { initialMs: number };
  /** The player's time when the game ended. */
  clockLeftMs: number;
  /** The moves, the player's with the time left after them as `[%clk h:mm:ss]`. */
  pgn: string;
  outcome: Outcome;
  mode: Mode;
  playerRatingBefore: number;
  botRating: number;
};

function readGame(record: GameRecord): FinishedGame {
  const { id, endedAt, playerColor, outcome, mode, playerRatingBefore, botRating } = record;
  return {
    id,
    endedAt,
    playerColor,
    outcome,
    mode,
    playerRating: playerRatingBefore,
    botRating,
    timeLeftAtEndMs: record.clockLeftMs,
    moves: readMoves(record),
  };
}

function readMoves(record: GameRecord): GameMove[] {
  const { pgn, playerColor, timeControl } = record;
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
  } catch {
    throw new BackupError(DAMAGED); // A move that can't be made (BACKUP-03).
  }
  if (!endsAsRecorded(chess, record)) throw new BackupError(DAMAGED);
  // chess.js files each comment under the position its move led to.
  const comments = new Map(chess.getComments().map(({ fen, comment }) => [fen, comment]));
  const history = chess.history({ verbose: true });
  // A PGN can set up its own position, but Spar's games never do.
  if ((history[0]?.before ?? chess.fen()) !== DEFAULT_POSITION) throw new BackupError(DAMAGED);

  let timeLeftMs = timeControl.initialMs;
  return history.map(({ color, san, lan, after }) => {
    if (color !== playerColor) return { color, san, uci: lan };
    const move = { color, san, uci: lan, timeLeftMs };
    // Spar records the time after a move, which is the time before the next one.
    timeLeftMs = parseClk(comments.get(after)) ?? timeLeftMs;
    return move;
  });
}

/** Whether the outcome fits the final position, and the PGN is whole, with that result at its end. */
function endsAsRecorded(chess: Chess, { pgn, playerColor, outcome }: GameRecord): boolean {
  const onBoard = outcomeOf(chess);
  const fits = onBoard
    ? onBoard.reason === outcome.reason && winnerOf(onBoard) === winnerOf(outcome)
    : // Otherwise it ended off the board, and only the player can run out of time or resign.
      (outcome.reason === "timeout" || outcome.reason === "resignation") &&
      outcome.winner !== playerColor;
  const winner = winnerOf(outcome);
  const result = winner === undefined ? "1/2-1/2" : winner === "w" ? "1-0" : "0-1";
  return fits && pgn.trimEnd().endsWith(result);
}

const winnerOf = (outcome: Outcome) => (outcome.kind === "win" ? outcome.winner : undefined);

/** How the game ended on the board, if it did. The same checks as Spar, in the same order. */
export function outcomeOf(chess: Chess): Outcome | undefined {
  if (chess.isCheckmate()) {
    // The side to move is the one that has been mated.
    return { kind: "win", winner: chess.turn() === "w" ? "b" : "w", reason: "checkmate" };
  }
  if (chess.isStalemate()) return { kind: "draw", reason: "stalemate" };
  if (chess.isInsufficientMaterial()) return { kind: "draw", reason: "insufficient-material" };
  if (chess.isThreefoldRepetition()) return { kind: "draw", reason: "threefold" };
  if (chess.isDrawByFiftyMoves()) return { kind: "draw", reason: "fifty-move" };
  return undefined;
}

function parseClk(comment: string | undefined): number | undefined {
  const time = comment?.match(/\[%clk (\d+):(\d\d):(\d\d)\]/);
  if (!time) return undefined;
  const [hours, minutes, seconds] = time.slice(1).map(Number);
  return (hours! * 3600 + minutes! * 60 + seconds!) * 1000;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const isColor = (value: unknown) => value === "w" || value === "b";

const MODES: readonly unknown[] = ["warmup", "spar", "challenge"];
const isMode = (value: unknown) => MODES.includes(value);

const WINS: readonly unknown[] = ["checkmate", "timeout", "resignation"];
const DRAWS: readonly unknown[] = ["stalemate", "threefold", "fifty-move", "insufficient-material"];

function isOutcome(outcome: unknown): outcome is Outcome {
  if (!isObject(outcome)) return false;
  const { kind, winner, reason } = outcome;
  if (kind === "win") return isColor(winner) && WINS.includes(reason);
  return kind === "draw" && DRAWS.includes(reason);
}

/** The format of Spar's game IDs, which come from `crypto.randomUUID()`. */
const GAME_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The coach doesn't use the profile, but a file with a bad one is damaged. */
function isProfile(profile: unknown): boolean {
  if (!isObject(profile)) return false;
  const { rating, rd, volatility, gamesPlayed, mode, lastPlayedAt } = profile;
  return (
    [rating, rd, volatility, gamesPlayed].every(Number.isFinite) &&
    (mode === undefined || isMode(mode)) &&
    (lastPlayedAt === undefined || Number.isFinite(lastPlayedAt))
  );
}

/** Everything Spar checks except the moves, which `readMoves` checks, and the ID's format. */
function isGameRecord(game: unknown): game is GameRecord {
  if (!isObject(game) || !isObject(game.timeControl)) return false;
  const numbers = [
    game.startedAt,
    game.endedAt,
    game.clockLeftMs,
    game.timeControl.initialMs,
    game.timeControl.incrementMs,
    game.playerRatingBefore,
    game.playerRdBefore,
    game.botTargetRating,
    game.botRating,
    game.botRd,
    game.seed,
  ];
  return (
    typeof game.id === "string" &&
    GAME_ID.test(game.id) &&
    typeof game.pgn === "string" &&
    typeof game.botPolicyId === "string" &&
    game.status === "finished" &&
    isMode(game.mode) &&
    isColor(game.playerColor) &&
    isOutcome(game.outcome) &&
    numbers.every(Number.isFinite) &&
    (game.playerRatingAfter === undefined || Number.isFinite(game.playerRatingAfter))
  );
}
