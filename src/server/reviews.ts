import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Mistake } from "../core/mistakeFinder";

/** What the coach found in one game. */
export type SavedReview = {
  /** Spar's ID for the game, so it's the same in every backup. */
  gameId: string;
  reviewedAt: number;
  /** In the order they were played. */
  mistakes: Mistake[];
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
        return JSON.parse(readFileSync(fileFor(gameId), "utf8")) as SavedReview;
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
