import type { FinishedGame } from "../core/backup";
import type { SavedReview } from "../server/reviews";

/** The finished games in a backup, newest first, and any saved reviews of them. */
export const loadBackup = (file: File) =>
  post<{ games: FinishedGame[]; reviews: SavedReview[] }>("/api/backup", { body: file });

/** Finds a game's mistakes, with explanations if a model is connected, and saves its review. */
export const reviewGame = (game: FinishedGame) =>
  post<{ review: SavedReview; isSaved: boolean }>(`/api/games/${game.id}/review`);

/** Asks the server. If it can't help, the error's message is in words for the player. */
async function post<Answer>(address: string, options?: RequestInit): Promise<Answer> {
  let response: Response;
  let answer: Answer & { error?: string };
  try {
    response = await fetch(address, { method: "POST", ...options });
    answer = await response.json();
  } catch {
    throw new Error("The coach isn't answering. Check that it's still running, then try again.");
  }
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
