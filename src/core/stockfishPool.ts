import type { Stockfish } from "./stockfish";

type Waiting = { resolve: (copy: Stockfish) => void; reject: (error: Error) => void };

/** How many copies share the work. */
export const COPIES = 4;

/**
 * Several copies of Stockfish, used as if they were one. Searches run side by
 * side, one on each copy, and the rest wait their turn in order.
 */
export function createStockfishPool(start: () => Stockfish, copies = COPIES): Stockfish {
  const all: Stockfish[] = [];
  try {
    while (all.length < copies) all.push(start());
  } catch (error) {
    all.forEach((copy) => copy.quit());
    throw error;
  }
  const free = [...all];
  const waiting: Waiting[] = [];
  let quit: Error | undefined;

  async function share<Result>(search: (copy: Stockfish) => Promise<Result>): Promise<Result> {
    if (quit) throw quit;
    let copy =
      free.pop() ??
      (await new Promise<Stockfish>((resolve, reject) => waiting.push({ resolve, reject })));
    if (quit) throw quit; // It may have been quit while this search waited.
    try {
      if (!copy.isRunning()) copy = replace(copy);
      return await search(copy);
    } finally {
      // Even one that couldn't be replaced, so that the next search tries again.
      release(copy);
    }
  }

  /** Starts a new copy in place of one that has stopped working. */
  function replace(stopped: Stockfish): Stockfish {
    const copy = start();
    all[all.indexOf(stopped)] = copy;
    return copy;
  }

  function release(copy: Stockfish) {
    const next = waiting.shift();
    if (next) next.resolve(copy);
    else free.push(copy);
  }

  return {
    bestLines: (moves, options) => share((copy) => copy.bestLines(moves, options)),
    scoreMove: (moves, move, options) => share((copy) => copy.scoreMove(moves, move, options)),
    isRunning: () => !quit,
    quit() {
      const error = new Error("Stockfish was quit");
      quit = error;
      all.forEach((copy) => copy.quit());
      waiting.splice(0).forEach(({ reject }) => reject(error));
    },
  };
}
