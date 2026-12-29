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
  const { last, skipped } = readLastRun(folder);
  const cases: CaseResult[] = [];
  const run: Run = {
    date: new Date().toISOString(),
    model: coach.name,
    judge: judge.name,
    instructions: firstMessages(games[0]!.game, [], createResults())[0]!.content,
    isFinished: false,
    cases,
  };
  /** Scores from a model that was never there would spoil the next comparison. */
  const isWorthSaving = () =>
    cases.some(({ problem, responses }) => !problem && responses.some(({ reply }) => reply));
  /** Done after every case, so that little is lost if the run is stopped. Says how it went. */
  function save(): string {
    if (!isWorthSaving()) return "Nothing to save yet";
    try {
      return `Saved in ${saveRun(folder, run)}`;
    } catch (error) {
      return `These scores couldn't be saved: ${describe(error)}`;
    }
  }

  const total = turns.length + games.length;
  /** If Stockfish fails, only this case is lost. */
  async function add({ id }: { id: string }, kind: CaseResult["kind"], made: Promise<CaseResult>) {
    console.log(`${cases.length + 1} of ${total}: ${id}`);
    try {
      cases.push(await made);
    } catch (error) {
      cases.push(unscored(id, kind, describe(error)));
    }
    save();
  }

  for (const turn of turns) {
    const about = games.find(({ id }) => id === turn.game);
    if (!about) throw new Error(`${turn.id} needs a game called ${turn.game}`);
    await add(turn, "turn", runTurn(turn, about, stockfish, coach.model));
  }
  for (const one of games) {
    await add(one, "game", runGame(one, stockfish, coach.model));
  }
  if (!isWorthSaving()) {
    const failure = cases.flatMap(({ responses }) => responses).find((one) => one.failure)?.failure;
    const why = cases.find(({ problem }) => problem)?.problem ?? failure ?? "It ran out of time";
    throw new Error(`Every case failed, so nothing was saved. The first problem: ${why}`);
  }

  // Only once the coach is done, as a computer that can hold one model at a time has to load the
  // judge in its place, and the coach's next response would be slow.
  console.log("Judging the explanations");
  for (const [index, result] of cases.entries()) {
    const one = games.find(({ id }) => result.kind === "game" && id === result.id);
    if (!one) continue;
    cases[index] = await judgeGame(result, one, judge.model);
    save();
  }
  run.isFinished = true;
  const saved = save();
  return `${describeRun(run, last, skipped)}\n\n${saved}`;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
