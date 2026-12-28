// Adapted from Spar's scripts/calibration/nodeEngine.ts.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import type { EngineProcess } from "./stockfish";

/** The lite, single-threaded build, which is the one Spar uses. */
const ENGINE = createRequire(import.meta.url).resolve("stockfish/bin/stockfish-19-lite-single.js");

/** Starts Stockfish as its own process. */
export function startEngine(): EngineProcess {
  const child = spawn(process.execPath, [ENGINE], { stdio: ["pipe", "pipe", "inherit"] });
  let over = false;
  const engine: EngineProcess = {
    onLine: null,
    onExit: null,
    send: (command) => child.stdin.write(`${command}\n`),
    kill: () => {
      over = true;
      child.kill();
    },
  };
  function exited() {
    if (over) return;
    over = true;
    engine.onExit?.();
  }
  // Before anything can fail, as an error that nobody hears would stop the coach.
  child.on("error", exited);
  // Out of file handles, Node gives a process with no streams.
  if (!child.stdin) throw new Error("Stockfish couldn't be started");
  createInterface({ input: child.stdout }).on("line", (line) => engine.onLine?.(line));
  child.on("exit", exited);
  // It stopped while being written to.
  child.stdin.on("error", exited);
  return engine;
}
