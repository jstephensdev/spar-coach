import { Chess, type Color } from "chess.js";
import { expect, test } from "vitest";
import { describeMoves, movesToShow } from "../../../src/core/describeMoves";

/** What happens in `line`, after the moves in `before`. Both are as people write them. */
function describe(before: string, line: string, player: Color = "w"): string {
  const chess = new Chess();
  for (const move of before.split(" ")) chess.move(move);
  return describeMoves(chess, line.split(" "), player);
}

test("FACT-06: says what each side takes", () => {
  expect(describe("e4 e5 Qh5 Nc6", "Qxe5+ Nxe5 d4 Ng6")).toBe(
    "What happens: your queen takes the bot's pawn on e5. The bot's knight takes your queen on e5.",
  );
});

test("FACT-06: it's told from the player's side, as Black too", () => {
  expect(describe("e4 e5 Qh5 Nc6", "Qxe5+ Nxe5 d4", "b")).toBe(
    "What happens: the bot's queen takes your pawn on e5. Your knight takes the bot's queen on e5.",
  );
});

test("FACT-06: says when nothing is captured", () => {
  expect(describe("e4 e5", "Nf3 Nc6 Bb5")).toBe("What happens: nothing is captured.");
});

test("FACT-06: says who is checkmated", () => {
  expect(describe("e4 e5 Bc4 Nc6 Qh5 Nf6", "Qxf7#")).toBe(
    "What happens: your queen takes the bot's pawn on f7. That's checkmate, and you win.",
  );
  expect(describe("f3 e5", "g4 Qh4#")).toBe(
    "What happens: the bot's queen moves to h4. That's checkmate, and you lose.",
  );
});

test("FACT-06: says when a move ends the game in a draw", () => {
  const before = "e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6";
  expect(describe(before, "Qe6")).toBe(
    "What happens: your queen moves to e6. That ends the game in a draw by stalemate.",
  );
  expect(describe("Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1", "Ng8")).toBe(
    "What happens: the bot's knight moves to g8. That ends the game in a draw by repetition.",
  );
});

test("FACT-06: covers only the moves shown, which are the move and the seven after it", () => {
  const eightMoves = "Nf3 Nc6 Bb5 a6 O-O h6 h3 axb5";

  expect(describe("e4 e5", `${eightMoves} Nxe5 Nxe5`)).toBe(
    "What happens: the bot's pawn takes your bishop on b5.",
  );
});

test("FACT-01, FACT-06: a trade on one square is shown to its end", () => {
  const cutMidTrade = "f3 e5 e4 d5 d4 dxe4 dxe5 Qxd1+".split(" ");

  expect(movesToShow([...cutMidTrade, "Kxd1", "Nc6"])).toEqual([...cutMidTrade, "Kxd1"]);
  expect(describeMoves(new Chess(), [...cutMidTrade, "Kxd1", "Nc6"], "w")).toContain(
    "The bot's queen takes your queen on d1. Your king takes the bot's queen on d1.",
  );
});

test("FACT-06: a pawn that's promoted says what it becomes", () => {
  expect(describe("a4 b5 axb5 a6 bxa6 Bb7 axb7 Nc6", "bxa8=Q Nf6")).toBe(
    "What happens: your pawn takes the bot's rook on a8 and becomes a queen.",
  );
});

test("FACT-06: a pawn taken in passing is on its own square", () => {
  expect(describe("e4 a6 e5 d5", "exd6 a5")).toBe(
    "What happens: your pawn takes the bot's pawn on d5 in passing.",
  );
});

test("FACT-06: the position is left as it was", () => {
  const chess = new Chess();
  const before = chess.fen();

  describeMoves(chess, ["e4", "d5", "exd5"], "w");

  expect(chess.fen()).toBe(before);
  expect(chess.history()).toEqual([]);
});
