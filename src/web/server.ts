import type { FinishedGame } from "../core/backup";
import type { Mistake } from "../core/mistakeFinder";

/** The finished games in a backup, newest first. */
export async function loadBackup(file: File): Promise<FinishedGame[]> {
  const { games } = await post<{ games: FinishedGame[] }>("/api/backup", { body: file });
  return games;
}

/** A game's mistakes, in the order they were played. */
export async function findMistakes(game: FinishedGame): Promise<Mistake[]> {
  const { mistakes } = await post<{ mistakes: Mistake[] }>(`/api/games/${game.id}/mistakes`);
  return mistakes;
}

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
