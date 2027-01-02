import { Chess, type Color } from "chess.js";
import { outcomeOf, type FinishedGame } from "../src/core/backup";
import type { Mistake } from "../src/core/mistakeFinder";
import games from "./data/games.json";
import mistakes from "./data/mistakes.json";
import turns from "./data/turns.json";

/** A made-up game to coach. If one changes, give it a new ID, as scores are compared by ID. */
export type GameCase = {
  id: string;
  about: string;
  game: FinishedGame;
  /**
   * What Stockfish found, biggest first. It's saved because its answers vary a little, and every
   * run should be the same test.
   */
  mistakes: Mistake[];
  /** The player's moves that any good answer would explain. Never more than two. */
  keyMoves: number[];
  /** Every mistake if there are only one or two, as the agent is told to explain them all. */
  movesToLookUp: number[];
};

/** One turn, at some point in a run, and what the model should do next. */
export type TurnCase = {
  id: string;
  about: string;
  /** The ID of the game it's about. */
  game: string;
  /** What it has already done in the run, in order. */
  before: { tool: string; input: object }[];
  /**
   * The calls that would be right. A golden case has one, a secondary case has several that are
   * all fair, and a negative case has none, as it should answer.
   */
  expected: ExpectedCall[];
};

export type ExpectedCall = { tool: string; moveNumber: number };

type Written = {
  id: string;
  about: string;
  playerColor: Color;
  moves: string;
  /** The player's time at the start and the end. It goes down evenly in between. */
  secondsLeft: number[];
  /** How the bot won, if the game didn't end on the board. */
  ended?: "resignation" | "timeout";
  keyMoves: number[];
};

export const GAMES: GameCase[] = (games as Written[]).map((written) => {
  const { id, about, keyMoves } = written;
  const found = (mistakes as Record<string, Mistake[]>)[id]!;
  const movesToLookUp = found.length <= 2 ? found.map(({ moveNumber }) => moveNumber) : keyMoves;
  return { id, about, game: readGame(written), mistakes: found, keyMoves, movesToLookUp };
});

export const TURNS = turns as TurnCase[];

function readGame({ id, playerColor, moves, secondsLeft, ended }: Written): FinishedGame {
  const chess = new Chess();
  for (const move of moves.split(" ")) chess.move(move);
  const winner = playerColor === "w" ? "b" : "w";
  const outcome = outcomeOf(chess) ?? (ended && { kind: "win" as const, winner, reason: ended });
  if (!outcome) throw new Error(`${id} has to say how it ended`);

  const [start = 0, end = 0] = secondsLeft;
  const history = chess.history({ verbose: true });
  const timeBefore = (ply: number) =>
    Math.round(start - ((start - end) * ply) / history.length) * 1000;
  return {
    id,
    endedAt: 0,
    playerColor,
    outcome,
    mode: "spar",
    playerRating: 1000,
    botRating: 1000,
    timeLeftAtEndMs: end * 1000,
    moves: history.map(({ color, san, lan }, ply) => ({
      color,
      san,
      uci: lan,
      ...(color === playerColor && { timeLeftMs: timeBefore(ply) }),
    })),
  };
}
