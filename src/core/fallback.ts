import type { Mistake } from "./mistakeFinder";

/** Why there are no explanations, in words for the player (PAGE-12). */
const REASONS = {
  stopped: "The AI model stopped before it finished.",
  "out-of-time": "The AI model ran out of time.",
  "failed-checks": "The AI model's answer didn't match Stockfish's results.",
};

export type FallbackReason = keyof typeof REASONS;

/** What the player sees when there are no explanations (PAGE-11). */
export type Fallback = {
  message: string;
  /** In the order they were played, as in a full answer. */
  mistakes: Mistake[];
};

/** The mistakes Stockfish found, without the model's help. */
export function createFallback(mistakes: readonly Mistake[], reason: FallbackReason): Fallback {
  return {
    message: `${REASONS[reason]} The explanations are missing, but Stockfish still found your biggest mistakes and a better move for each.`,
    mistakes: mistakes.toSorted((a, b) => a.moveNumber - b.moveNumber),
  };
}
