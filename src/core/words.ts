// Words the model and the page both use. Nothing here may need Node, as the page runs in a browser.
import type { Color, PieceSymbol } from "chess.js";
import type { Mode, Outcome } from "./backup";
import type { Score } from "./stockfish";

/** Strongest first. */
export const PIECES: [type: PieceSymbol, name: string][] = [
  ["k", "king"],
  ["q", "queen"],
  ["r", "rook"],
  ["b", "bishop"],
  ["n", "knight"],
  ["p", "pawn"],
];

/** How many there are of each, strongest first, such as "a bishop" and "2 pawns". */
export function countPieces(pieces: readonly PieceSymbol[]): string[] {
  return PIECES.flatMap(([type, name]) => {
    const count = pieces.filter((piece) => piece === type).length;
    if (!count) return [];
    return count > 1 ? `${count} ${name}s` : `a ${name}`;
  });
}

/** In pawns, or as a forced mate, which is never a number of pawns (FACT-02). */
export function describeScore(score: Score, player: Color, decimals = 2): string {
  if ("mateIn" in score) {
    return `${score.winner === player ? "you mate" : "the bot mates"} in ${score.mateIn}`;
  }
  const scale = 10 ** decimals;
  // Just below zero rounds to minus zero, so that's made plain.
  const pawns = Math.round((score.centipawns * scale) / 100) / scale || 0;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(decimals)}`;
}

/** The names Spar gives them. */
export const DIFFICULTIES: Record<Mode, string> = {
  warmup: "Warm-up",
  spar: "Spar",
  challenge: "Challenge",
};

export const ENDINGS: Record<Outcome["reason"], string> = {
  checkmate: "by checkmate",
  timeout: "on time",
  resignation: "by resignation",
  stalemate: "by stalemate",
  threefold: "by repetition",
  "fifty-move": "by the fifty-move rule",
  "insufficient-material": "by insufficient material",
};

/** Such as "You lost on time." */
export function describeOutcome(outcome: Outcome, player: Color): string {
  const result = outcome.kind === "draw" ? "drew" : outcome.winner === player ? "won" : "lost";
  return `You ${result} ${ENDINGS[outcome.reason]}.`;
}

/** Such as "9:55", or "1:00:05" with hours. */
export function describeTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const end = twoDigits(seconds % 60);
  return hours ? `${hours}:${twoDigits(minutes)}:${end}` : `${minutes}:${end}`;
}
