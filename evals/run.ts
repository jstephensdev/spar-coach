import { startEngine } from "../src/core/engineProcess";
import { createStockfish } from "../src/core/stockfish";
import { createStockfishPool } from "../src/core/stockfishPool";
import { connect } from "../src/server/connection";
import { GAMES, TURNS } from "./dataset";
import { messageOf } from "./errors";
import { runEvals } from "./evals";

/** compose.yaml makes it the project's own folder, which git ignores. */
const FOLDER = "private/evals";

/** A model that can be used now, or an error saying what to do. */
async function findModel(env: Record<string, string | undefined>, prefix: "MODEL" | "JUDGE") {
  const { coach, problem } = connect({
    MODEL_URL: env[`${prefix}_URL`],
    MODEL_NAME: env[`${prefix}_NAME`],
    MODEL_KEY: env[`${prefix}_KEY`],
    MODEL_REASONING: env[`${prefix}_REASONING`],
  });
  const wrong = problem ?? (await coach?.findProblem());
  if (wrong) throw new Error(wrong.replaceAll("MODEL_", `${prefix}_`));
  return coach;
}

async function main() {
  const coach = await findModel(process.env, "MODEL");
  if (!coach) throw new Error("The evals need an AI model. Set one in .env, as in .env.example.");
  const judge = (await findModel(process.env, "JUDGE")) ?? coach;
  const stockfish = createStockfishPool(() => createStockfish(startEngine()));
  try {
    const cases = { games: GAMES, turns: TURNS };
    console.log(`\n${await runEvals(cases, { coach, judge, stockfish }, FOLDER)}`);
  } finally {
    stockfish.quit();
  }
}

main().catch((error: unknown) => {
  console.error(messageOf(error));
  process.exitCode = 1;
});
