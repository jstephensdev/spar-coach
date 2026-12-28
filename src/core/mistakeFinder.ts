import { Chess, type Color } from "chess.js";
import type { FinishedGame } from "./backup";
import { describePosition } from "./describePosition";
import type { Results } from "./results";
import type { Line, Score, Stockfish } from "./stockfish";
import { COPIES } from "./stockfishPool";

/** One of the player's mistakes. Moves are as people write them, such as "Nf3" (FIND-04). */
export type Mistake = {
  /** The Stockfish result for the position the player faced. */
  resultId: string;
  moveNumber: number;
  /** The move played, and the line that follows it, starting with the best reply. */
  played: Line;
  /** The best move, and the line that follows it. */
  best: Line;
  /** The player's time before the move. */
  timeLeftMs: number;
  /** The position they faced, in plain words. */
  position: string;
};

const MOST_MISTAKES = 5;
/** A smaller loss isn't a mistake, in centipawns (FIND-05). */
const SMALLEST_LOSS = 50;
/** Scores beyond this, and mates, count as this much, in centipawns (FIND-06). */
const MOST_WORTH = 1000;

const QUICK_DEPTH = 14;
export const CLOSE_DEPTH = 16;
/**
 * Both passes together have to take under 10 seconds (FIND-09). The last second
 * is for a search that gets stuck, and trying it again.
 */
const TIME_MS = 9_000;
/** The most the quick pass can use. The closer look gets whatever is left. */
const QUICK_MS = 6_000;
/** With less time than this left, no more moves are looked at. */
const LEAST_MS = 1_000;

/**
 * The player's biggest mistakes, biggest first. A quick pass over the whole game
 * ranks them, and a closer look at the top five decides their sizes and order. One
 * that turns out not to be a mistake is replaced by the next biggest (FIND-08).
 */
export async function findMistakes(
  game: FinishedGame,
  stockfish: Stockfish,
  results: Results,
): Promise<Mistake[]> {
  const start = performance.now();
  if (!game.moves.some((move) => move.color === game.playerColor)) return [];

  const worth = await quickPass(game, stockfish, start + QUICK_MS);
  const ranked = game.moves
    .map(({ color }, ply) => ({ color, ply, loss: worth[ply]! - worth[ply + 1]! }))
    .filter(({ color, loss }) => color === game.playerColor && loss >= SMALLEST_LOSS)
    .sort((a, b) => b.loss - a.loss);

  const endsAt = start + TIME_MS;
  const mistakes: Look[] = [];
  while (
    ranked.length &&
    mistakes.length < MOST_MISTAKES &&
    endsAt - performance.now() >= LEAST_MS
  ) {
    // As many as are still missing. Each takes up to two searches.
    const next = ranked.splice(0, MOST_MISTAKES - mistakes.length);
    const time = shareTime(endsAt, next.length * 2);
    const looks = await Promise.all(next.map(({ ply }) => lookCloser(game, ply, stockfish, time)));
    mistakes.push(...looks.filter(({ loss }) => loss >= SMALLEST_LOSS));
  }
  return mistakes.sort((a, b) => b.loss - a.loss).map((look) => toMistake(game, look, results));
}

/** In the order they were played, which is how the player sees them. */
export const inOrder = (mistakes: readonly Mistake[]) =>
  mistakes.toSorted((a, b) => a.moveNumber - b.moveNumber);

/** Tries a search that fails once more, as a copy that stopped has been replaced by then. */
async function tryTwice<Result>(search: () => Promise<Result>): Promise<Result> {
  try {
    return await search();
  } catch {
    return search();
  }
}

/** What every position in the game is worth to the player, from before the first move. */
async function quickPass(game: FinishedGame, stockfish: Stockfish, endsAt: number) {
  const moves = game.moves.map((move) => move.uci);
  const { outcome, playerColor: player } = game;
  // If the game ended on the board, there's nothing to search in the last position.
  let end: number | undefined;
  if (outcome.kind === "draw") end = 0;
  else if (outcome.reason === "checkmate") {
    end = outcome.winner === player ? MOST_WORTH : -MOST_WORTH;
  }

  const plies = Array.from({ length: moves.length + (end === undefined ? 1 : 0) }, (_, ply) => ply);
  const { limitMs } = shareTime(endsAt, plies.length);
  const options = { depth: QUICK_DEPTH, count: 1, player, limitMs };
  const worth = await Promise.all(
    plies.map(async (ply) => {
      const [best] = await tryTwice(() => stockfish.bestLines(moves.slice(0, ply), options));
      return worthOf(best!.score, player);
    }),
  );
  return end === undefined ? worth : [...worth, end];
}

type Look = { ply: number; lines: Line[]; played: Line; loss: number };

/** One of the player's moves, compared with the best three there. */
async function lookCloser(
  { moves, playerColor: player }: FinishedGame,
  ply: number,
  stockfish: Stockfish,
  { limitMs, skip }: TimeShare,
): Promise<Look> {
  const before = moves.slice(0, ply).map((move) => move.uci);
  const move = moves[ply]!.uci;
  const options = { depth: CLOSE_DEPTH, player, limitMs };
  const lines = await tryTwice(() => stockfish.bestLines(before, { ...options, count: 3 }));
  // Searched alone, a move can score a little differently, so one that's listed keeps its score.
  let played = lines.find((line) => line.moves[0] === move);
  if (played) skip();
  else played = await tryTwice(() => stockfish.scoreMove(before, move, options));
  return {
    ply,
    lines,
    played,
    loss: worthOf(lines[0]!.score, player) - worthOf(played.score, player),
  };
}

function toMistake(
  { moves, playerColor }: FinishedGame,
  { ply, lines, played }: Look,
  results: Results,
): Mistake {
  const chess = new Chess();
  const before = moves.slice(0, ply);
  for (const { uci } of before) play(chess, uci);
  const readable = lines.map((line) => toReadable(chess, line));
  return {
    resultId: results.save({ after: before.map((move) => move.san), lines: readable }),
    moveNumber: chess.moveNumber(),
    played: toReadable(chess, played),
    best: readable[0]!,
    timeLeftMs: moves[ply]!.timeLeftMs!,
    position: describePosition(chess, playerColor),
  };
}

/** In centipawns, for comparing sizes only (FIND-06). */
function worthOf(score: Score, player: Color): number {
  if ("mateIn" in score) return score.winner === player ? MOST_WORTH : -MOST_WORTH;
  return Math.max(-MOST_WORTH, Math.min(MOST_WORTH, score.centipawns));
}

const play = (chess: Chess, uci: string) =>
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

/** The line with "g1f3" written as "Nf3". The position is left as it was. */
export function toReadable(chess: Chess, { score, moves }: Line): Line {
  const readable = moves.map((uci) => play(chess, uci).san);
  moves.forEach(() => chess.undo());
  return { score, moves: readable };
}

type TimeShare = { limitMs: () => number; skip: () => void };

/**
 * Shares out the time left before `endsAt` between a number of searches. Each
 * one's limit is worked out as it starts, so time saved by quick searches goes
 * to the later ones.
 */
function shareTime(endsAt: number, searches: number): TimeShare {
  let left = searches;
  return {
    limitMs() {
      const remaining = endsAt - performance.now();
      // The copies work side by side, so each search can have more than an equal part. They
      // don't all finish at once, so a little is kept back for the last few to start.
      // A search that's tried again was already counted, so there may be none left.
      return (remaining * COPIES) / (Math.max(1, left--) + COPIES - 1);
    },
    /** For a search that turned out not to be needed. */
    skip: () => void left--,
  };
}
