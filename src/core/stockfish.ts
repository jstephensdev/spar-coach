// Adapted from Spar's src/engine/stockfish.ts.
import type { Color } from "chess.js";

/** One running engine, which talks in lines of text. Tests stand one in. */
export type EngineProcess = {
  send: (command: string) => void;
  kill: () => void;
  onLine: ((line: string) => void) | null;
  /** Called if the engine stops without being killed. */
  onExit: (() => void) | null;
};

/** Plus is good for the player. A forced mate is never a number of pawns (FACT-02). */
export type Score = { centipawns: number } | { mateIn: number; winner: Color };

/** A move, the moves likely to follow it, and how good that is. Moves are like "g1f3". */
export type Line = { score: Score; moves: string[] };

export type SearchOptions = {
  /** How many moves ahead to look, counting each side's. */
  depth: number;
  /** Whose side the scores are from. */
  player: Color;
};

export type Stockfish = {
  /** The best few moves after these ones, best first, or all if there are fewer (FACT-01). */
  bestLines: (
    moves: readonly string[],
    options: SearchOptions & { count: number },
  ) => Promise<Line[]>;
  /** One chosen move after these ones, starting its line, however good it is (FACT-04). */
  scoreMove: (moves: readonly string[], move: string, options: SearchOptions) => Promise<Line>;
  /** Whether it can still be used. */
  isRunning: () => boolean;
  quit: () => void;
};

/** How long a search can take before the engine counts as failed. */
const TIMEOUT_MS = 30_000;

type Search = {
  resolve: () => void;
  reject: (error: Error) => void;
  /** Given the engine's progress lines. */
  info: (line: string) => void;
};

/** Talks to one copy of Stockfish, in its text protocol (UCI). It does one search at a time. */
export function createStockfish(engine: EngineProcess): Stockfish {
  let search: Search | undefined;
  // UCI has the engine say it's ready before its first search.
  let ready = false;
  // A search asked for before then.
  let waiting: (() => void) | undefined;
  // Set once the engine can't be used any more.
  let stopped: Error | undefined;

  function finish(settle: (current: Search) => void) {
    const current = search;
    search = undefined;
    if (current) settle(current);
  }

  function stop(reason: string) {
    const error = new Error(reason);
    stopped ??= error;
    engine.kill();
    finish((current) => current.reject(error));
  }

  engine.onLine = (line) => {
    if (line === "uciok") engine.send("isready");
    if (line === "readyok") {
      ready = true;
      waiting?.();
      waiting = undefined;
    }
    // The answer looks like "bestmove e2e4 ponder e7e5". Other lines are progress.
    const [word, move] = line.split(" ");
    if (word === "info") search?.info(line);
    if (word !== "bestmove") return;
    finish(({ resolve, reject }) => {
      if (move === "(none)") reject(new Error("Stockfish has no move here"));
      else resolve();
    });
  };
  engine.onExit = () => stop("Stockfish failed");
  engine.send("uci");

  /** Searches the position after these moves, and gives the lines found, best first. */
  async function run(
    moves: readonly string[],
    { depth, count, player, only }: SearchOptions & { count: number; only?: string },
  ): Promise<Line[]> {
    if (stopped) throw stopped;
    if (search) throw new Error("Stockfish is already thinking");

    // Every game starts from the normal position, so White moves after an even number.
    const toMove = moves.length % 2 === 0 ? "w" : "b";
    // The moves so far, rather than the position, so that the engine sees repetitions coming.
    const position = ["position startpos", ...(moves.length ? ["moves", ...moves] : [])].join(" ");
    const commands = [
      `setoption name MultiPV value ${count}`,
      position,
      `go depth ${depth}${only ? ` searchmoves ${only}` : ""}`,
    ];

    // The latest, and so deepest, line for each place in the ranking.
    const ranked: Line[] = [];
    const timeout = setTimeout(() => stop("Stockfish didn't answer"), TIMEOUT_MS);
    try {
      await new Promise<void>((resolve, reject) => {
        const info = (line: string) => {
          const found = parseLine(line, toMove, player);
          if (found) ranked[found.rank - 1] = found.line;
        };
        search = { resolve, reject, info };
        const start = () => commands.forEach((command) => engine.send(command));
        if (ready) start();
        else waiting = start;
      });
    } finally {
      clearTimeout(timeout);
    }
    return ranked;
  }

  return {
    bestLines: run,

    async scoreMove(moves, move, options) {
      const [line] = await run(moves, { ...options, count: 1, only: move });
      // Given a move that isn't legal, Stockfish scores another one without saying so.
      if (line?.moves[0] !== move) throw new Error(`Stockfish can't play ${move} here`);
      return line;
    },

    isRunning: () => !stopped,
    quit: () => stop("Stockfish was quit"),
  };
}

const other = (color: Color): Color => (color === "w" ? "b" : "w");

/** A line such as "info depth 8 multipv 2 score cp -20 nodes 90 pv d2d4 d7d5". */
function parseLine(text: string, toMove: Color, player: Color) {
  // A bound is only part of an answer.
  if (text.includes("bound")) return undefined;
  const match = text.match(/ multipv (\d+) .*?score (cp|mate) (-?\d+) (?:.*? )?pv (.+)/);
  if (!match) return undefined;
  const [, rank, kind, value, moves] = match;
  // Stockfish scores for the side to move: plus is good for them, or they give mate.
  const amount = Number(value);
  const score: Score =
    kind === "mate"
      ? { mateIn: Math.abs(amount), winner: amount > 0 ? toMove : other(toMove) }
      : { centipawns: toMove === player ? amount : 0 - amount };
  return { rank: Number(rank), line: { score, moves: moves!.trim().split(" ") } };
}
