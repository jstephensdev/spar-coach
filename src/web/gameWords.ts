import type { FinishedGame } from "../core/backup";
import { DIFFICULTIES, ENDINGS } from "../core/words";

const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/** Such as "Dec 20, 2026". */
export const describeDate = (time: number) => DATE.format(time);

export type Result = "Won" | "Lost" | "Draw";

/** The parts of a game's description, each in the words the page uses (PAGE-03). */
export function describeGame(game: FinishedGame) {
  const { endedAt, outcome, playerColor, mode, moves, playerRating, botRating } = game;
  const won = outcome.kind === "win" && outcome.winner === playerColor;
  const result: Result = outcome.kind === "draw" ? "Draw" : won ? "Won" : "Lost";
  // Each full move is one by White and one by Black.
  const count = Math.ceil(moves.length / 2);
  return {
    result,
    /** Such as "by checkmate". */
    how: ENDINGS[outcome.reason],
    date: describeDate(endedAt),
    difficulty: DIFFICULTIES[mode],
    ratings: `You ${Math.round(playerRating)}, bot ${Math.round(botRating)}`,
    color: `as ${playerColor === "w" ? "White" : "Black"}`,
    moves: `${count} ${count === 1 ? "move" : "moves"}`,
  };
}

/** Such as "Lost by checkmate · Dec 20, 2026 · Spar · You 1184, bot 1251 · as White". */
export function summarize(game: FinishedGame): string {
  const { result, how, date, difficulty, ratings, color } = describeGame(game);
  return [`${result} ${how}`, date, difficulty, ratings, color].join(" · ");
}

/** A model's name without who made it, as in "google/gemma-4-e4b". */
export const shortName = (model: string) => model.split("/").at(-1)!;
