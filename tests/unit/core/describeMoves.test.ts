import { Chess, type Color } from "chess.js";
import { expect, test } from "vitest";
import { describeMoves } from "../../../src/core/describeMoves";

/** What happens in `line`, after the moves in `before`. Both are as people write them. */
function describe(before: string, line: string, player: Color = "w"): string {
  const chess = new Chess();
  for (const move of before.split(" ")) chess.move(move);
  return describeMoves(chess, line.split(" "), player);
}

test("FACT-06: says what each side takes, and what's won and lost in all", () => {
  expect(describe("e4 e5 Qh5 Nc6", "Qxe5+ Nxe5 d4 Ng6")).toBe(
    "What happens: your queen takes the bot's pawn on e5. The bot's knight takes your queen on e5. In all, you lose a queen, and win a pawn.",
  );
});

test("FACT-06: it's told from the player's side, as Black too", () => {
  expect(describe("e4 e5 Qh5 Nc6", "Qxe5+ Nxe5 d4", "b")).toBe(
    "What happens: the bot's queen takes your pawn on e5. Your knight takes the bot's queen on e5. In all, you lose a pawn, and win a queen.",
  );
});

test("FACT-06: says when something is only won, or only lost", () => {
  const before = "e4 d5 Nc3 dxe4 d3";

  expect(describe(before, "exd3 Nf3", "b")).toMatch(/In all, you win a pawn\.$/);
  expect(describe(before, "exd3 Nf3", "w")).toMatch(/In all, you lose a pawn\.$/);
});

test("FACT-06: pieces of the same kind are counted, strongest first", () => {
  expect(describe("e4 d5 exd5", "Qxd5 Nc3 Qxg2 Bxg2 h5 Bxb7 Bxb7 h3")).toMatch(
    /In all, you lose a bishop and 2 pawns, and win a queen and a pawn\.$/,
  );
});

test("FACT-06: says when a trade is even", () => {
  expect(describe("e4 d5", "exd5 Qxd5 Nc3")).toMatch(
    /In all, it's an even trade: you lose a pawn, and the bot loses a pawn\.$/,
  );
});

test("FACT-06: a bishop for a knight is an even trade", () => {
  expect(describe("e4 e5 Nf3 Nc6 Bb5 a6", "Bxc6 dxc6 d3")).toMatch(
    /In all, it's an even trade: you lose a bishop, and the bot loses a knight\.$/,
  );
});

test("FACT-06: a trade isn't even if a pawn is promoted", () => {
  const before = "a4 b5 axb5 a6 bxa6 Bb7 axb7 Nc6 h3 g6 h4 Bg7";

  expect(describe(before, "bxa8=Q Bxb2 h5 Bxa1 hxg6 Nf6 d3")).toMatch(
    /In all, you lose a rook and a pawn, and win a rook and a pawn\.$/,
  );
});

test("FACT-06: says when nothing is captured", () => {
  expect(describe("e4 e5", "Nf3 Nc6 Bb5")).toBe("What happens: nothing is captured.");
});

test("FACT-06: says who is checkmated, without a total", () => {
  expect(describe("e4 e5 Bc4 Nc6 Qh5 Nf6", "Qxf7#")).toBe(
    "What happens: your queen takes the bot's pawn on f7. That's checkmate, and you win.",
  );
  expect(describe("f3 e5", "g4 Qh4#")).toBe(
    "What happens: the bot's queen moves to h4. That's checkmate, and you lose.",
  );
});

test("FACT-06: covers the move and the seven after it", () => {
  const quiet = "Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6";

  expect(describe("e4 e5", `${quiet} Bxf7+ Kxf7`)).toBe("What happens: nothing is captured.");
});

/** The eighth move, the last one shown, takes a bishop. */
const ENDS_WITH_CAPTURE = "Nf3 Nc6 Bb5 a6 O-O h6 h3 axb5";

test("FACT-06: a trade at the end is followed until it's over", () => {
  expect(describe("e4 e5", `${ENDS_WITH_CAPTURE} Nxe5 Nxe5 d4`)).toBe(
    "What happens: the bot's pawn takes your bishop on b5. Your knight takes the bot's pawn on e5. The bot's knight takes your knight on e5. In all, you lose a bishop and a knight, and win a pawn.",
  );
});

test("FACT-06: a line that stops during a trade has no total", () => {
  expect(describe("e4 e5", `${ENDS_WITH_CAPTURE} Nxe5`)).toBe(
    "What happens: the bot's pawn takes your bishop on b5. Your knight takes the bot's pawn on e5.",
  );
});

test("FACT-06: a pawn that's promoted says what it becomes", () => {
  expect(describe("a4 b5 axb5 a6 bxa6 Bb7 axb7 Nc6", "bxa8=Q Nf6")).toBe(
    "What happens: your pawn takes the bot's rook on a8 and becomes a queen. In all, you win a rook.",
  );
});

test("FACT-06: a pawn taken in passing is on its own square", () => {
  expect(describe("e4 a6 e5 d5", "exd6 a5")).toBe(
    "What happens: your pawn takes the bot's pawn on d5 in passing. In all, you win a pawn.",
  );
});

test("FACT-06: the position is left as it was", () => {
  const chess = new Chess();
  const before = chess.fen();

  describeMoves(chess, ["e4", "d5", "exd5"], "w");

  expect(chess.fen()).toBe(before);
  expect(chess.history()).toEqual([]);
});
