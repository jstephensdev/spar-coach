import type { Line } from "./stockfish";

/** One of the key mistakes, explained (ANSWER-02). The model writes only the last three parts. */
export type Moment = {
  moveNumber: number;
  /** The move played, with its score and the moves that follow. */
  played: Line;
  /** The better move, with its score and the moves that follow. */
  better: Line;
  /** The player's time before the move. */
  timeLeftMs: number;
  whyMistake: string;
  whyBetter: string;
  howToImprove: string;
};

/** How many an answer has, unless fewer mistakes were found (ANSWER-01). */
export const FEWEST = 2;
export const MOST = 3;
