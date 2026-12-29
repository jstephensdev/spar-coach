import { firstMessages } from "../src/core/agent";
import type { Model } from "../src/core/model";
import { createResults } from "../src/core/results";
import type { Stockfish } from "../src/core/stockfish";
import type { GameCase, TurnCase } from "./dataset";
import { judgeGame, runGame, runTurn, unscored, type CaseResult } from "./executors";
import { describeRun, readLastRun, saveRun, type Run } from "./history";

type Named = { name: string; model: Model };

/** Runs every case, one at a time, then saves the scores and gives them as text. */
export async function runEvals(
  { games, turns }: { games: readonly GameCase[]; turns: readonly TurnCase[] },
  { coach, judge, stockfish }: { coach: Named; judge: Named; stockfish: Stockfish },
  folder: string,
): Promise<string> {
  const last = readLastRun(folder);
  const cases: CaseResult[] = [];
  const total = turns.length + games.length;
  /** If Stockfish fails, only this case is lost. */
  async function add({ id }: { id: string }, kind: CaseResult["kind"], run: Promise<CaseResult>) {
    console.log(`${cases.length + 1} of ${total}: ${id}`);
    try {
      cases.push(await run);
    } catch (error) {
      cases.push(unscored(id, kind, error instanceof Error ? error.message : String(error)));
    }
  }

  for (const turn of turns) {
    const about = games.find(({ id }) => id === turn.game);
    if (!about) throw new Error(`${turn.id} needs a game called ${turn.game}`);
    await add(turn, "turn", runTurn(turn, about, stockfish, coach.model));
  }
  for (const one of games) {
    await add(one, "game", runGame(one, stockfish, coach.model));
  }
  const problem = cases.find((one) => one.problem)?.problem;
  if (cases.every((one) => one.problem)) {
    throw new Error(`Every case failed, so nothing was saved. The first one's problem: ${problem}`);
  }

  // Only once the coach is done, as a computer that can hold one model at a time has to load the
  // judge in its place, and the coach's next response would be slow.
  console.log("Judging the explanations");
  for (const [index, result] of cases.entries()) {
    const one = games.find(({ id }) => result.kind === "game" && id === result.id);
    if (one) cases[index] = await judgeGame(result, one, judge.model);
  }
  const run: Run = {
    date: new Date().toISOString(),
    model: coach.name,
    judge: judge.name,
    instructions: firstMessages(games[0]!.game, [], createResults())[0]!.content,
    cases,
  };
  return `${describeRun(run, last)}\n\nSaved in ${saveRun(folder, run)}`;
}
