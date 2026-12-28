import type { Line } from "./stockfish";

/** What Stockfish found in one position. Moves are as people write them, such as "Nf3". */
export type Analysis = {
  /** The moves that lead to the position. */
  after: string[];
  /** The best three moves, or all if there are fewer, best first. */
  lines: Line[];
};

/** The run's Stockfish results, each with its own ID, such as "A3" (FACT-03). */
export type Results = {
  save: (analysis: Analysis) => string;
  get: (id: string) => Analysis | undefined;
};

export function createResults(): Results {
  const saved = new Map<string, Analysis>();
  return {
    save(analysis) {
      const id = `A${saved.size + 1}`;
      saved.set(id, analysis);
      return id;
    },
    get: (id) => saved.get(id),
  };
}
