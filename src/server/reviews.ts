import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Moment } from "../core/answer";
import type { Mistake } from "../core/mistakeFinder";
import type { Line } from "../core/stockfish";

/** What the coach found in one game. */
export type SavedReview = {
  /** Spar's ID for the game, so it's the same in every backup. */
  gameId: string;
  reviewedAt: number;
  /** In the order they were played. */
  mistakes: Mistake[];
  /** The mistakes that matter most, explained by the AI model with this name. */
  explained?: { model: string; moments: Moment[]; leftOut: number };
  /** Why there are no explanations, in words for the player, if a model was asked (PAGE-12). */
  problem?: string;
};

/**
 * Keeps one review for each game, in a file named by the game's ID (SAVE-01). `readBackup`
 * only accepts IDs in Spar's format, so they're safe to use in a file's name.
 */
export function createReviews(folder: string) {
  const fileFor = (gameId: string) => join(folder, `${gameId}.json`);
  return {
    /** A game's review, or nothing if it has none that can be read. */
    find(gameId: string): SavedReview | undefined {
      try {
        const review: unknown = JSON.parse(readFileSync(fileFor(gameId), "utf8"));
        if (isReview(review) && review.gameId === gameId) return review;
        console.error(`The saved review of game ${gameId} is damaged.`);
        return undefined;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(error);
        return undefined;
      }
    },
    /** Replaces any earlier review of the same game. Gives whether it worked. */
    save(review: SavedReview): boolean {
      const file = fileFor(review.gameId);
      try {
        mkdirSync(folder, { recursive: true });
        // Renamed once it's complete, so the earlier review is never left half replaced.
        writeFileSync(`${file}.new`, JSON.stringify(review));
        renameSync(`${file}.new`, file);
        return true;
      } catch (error) {
        console.error(error);
        return false;
      }
    },
  };
}

/** Whether a file has all that the page needs, as it may have been changed by hand. */
function isReview(value: unknown): value is SavedReview {
  const review = value as SavedReview | null;
  return (
    typeof review?.reviewedAt === "number" &&
    Array.isArray(review.mistakes) &&
    review.mistakes.every((mistake: Mistake | null) => isMistake(mistake, mistake?.best)) &&
    (review.problem === undefined || typeof review.problem === "string") &&
    (review.explained === undefined || isExplained(review.explained))
  );
}

function isExplained(explained: SavedReview["explained"] | null): boolean {
  return (
    typeof explained?.model === "string" &&
    typeof explained.leftOut === "number" &&
    Array.isArray(explained.moments) &&
    explained.moments.length > 0 &&
    explained.moments.every(
      (moment: Moment | null) =>
        isMistake(moment, moment?.better) &&
        [moment?.whyMistake, moment?.whyBetter, moment?.howToImprove].every(
          (part) => typeof part === "string",
        ),
    )
  );
}

/** Whether it has what's shown of every mistake, explained or not. */
function isMistake(mistake: Mistake | Moment | null, better: Line | undefined): boolean {
  return (
    Number.isInteger(mistake?.moveNumber) &&
    typeof mistake?.timeLeftMs === "number" &&
    isLine(mistake.played) &&
    isLine(better)
  );
}

function isLine(line: Line | undefined): boolean {
  return (
    typeof line?.score === "object" &&
    line.score !== null &&
    Array.isArray(line.moves) &&
    line.moves.length > 0 &&
    line.moves.every((move) => typeof move === "string")
  );
}
