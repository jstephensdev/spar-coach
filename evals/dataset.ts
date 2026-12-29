import { Chess, type Color } from "chess.js";
import { outcomeOf, type FinishedGame } from "../src/core/backup";
import games from "./data/games.json";
import turns from "./data/turns.json";

/** A made-up game to coach. If one changes, give it a new ID, as scores are compared by ID. */
export type GameCase = {
  id: string;
  about: string;
  game: FinishedGame;
  /** The player's moves that any good answer would explain. Never more than two. */
  keyMoves: number[];
};

/** One turn, and what the model should do with it. */
export type TurnCase = {
  id: string;
  about: string;
  /** The ID of the game it's about. */
  game: string;
  /** Added after the coach's own first message, which never asks for a tool. */
  ask?: string;
  canUseTools?: boolean;
  expected: "answer" | ExpectedCall;
};

export type ExpectedCall = { tool: string; moveNumber?: number; moves?: string[] };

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

export const GAMES: GameCase[] = (games as Written[]).map((written) => ({
  id: written.id,
  about: written.about,
  game: readGame(written),
  keyMoves: written.keyMoves,
}));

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
