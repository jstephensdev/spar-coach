import { join } from "node:path";
import { startEngine } from "../core/engineProcess";
import { createStockfish } from "../core/stockfish";
import { createStockfishPool } from "../core/stockfishPool";
import { connect } from "./connection";
import { createServer } from "./server";

/** The port inside Docker. compose.yaml makes it 8090 on this computer. */
const PORT = 8080;
/** Where the build puts the page, beside this file's own folder. */
const PAGE = join(import.meta.dirname, "../web");
/** compose.yaml makes it the project's own private/reviews folder. */
const REVIEWS = "private/reviews";

const startStockfish = () => createStockfishPool(() => createStockfish(startEngine()));

createServer(startStockfish, PAGE, REVIEWS, connect(process.env)).listen(PORT, () =>
  console.log("Spar Coach is running"),
);
