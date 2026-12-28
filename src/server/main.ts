import { startEngine } from "../core/engineProcess";
import { createStockfish } from "../core/stockfish";
import { createStockfishPool } from "../core/stockfishPool";
import { createServer } from "./server";

/** The port inside Docker. compose.yaml makes it 8090 on this computer. */
const PORT = 8080;

createServer(() => createStockfishPool(() => createStockfish(startEngine()))).listen(PORT, () =>
  console.log("Spar Coach is running"),
);
