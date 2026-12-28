import { Chess } from "chess.js";
import { expect, test } from "vitest";
import { describePosition } from "../../../src/core/describePosition";

/** The game after these moves, as people write them. */
function after(moves: string): Chess {
  const chess = new Chess();
  for (const move of moves.split(" ").filter(Boolean)) chess.move(move);
  return chess;
}

test("FACT-05: says where each piece is, what's been captured, and what's attacked and undefended", () => {
  // Black's knight on e4 is attacked by the one on c3, and nothing defends it.
  const chess = after("e4 e5 Nf3 Nf6 Nc3 Nxe4");

  expect(describePosition(chess, "w")).toBe(
    [
      "Your pieces (White): king e1; queen d1; rooks a1, h1; bishops c1, f1; knights c3, f3; pawns a2, b2, c2, d2, f2, g2, h2.",
      "The bot's pieces (Black): king e8; queen d8; rooks a8, h8; bishops c8, f8; knights b8, e4; pawns a7, b7, c7, d7, e5, f7, g7, h7.",
      "Captured from you: a pawn. Captured from the bot: nothing.",
      "Your pieces that are attacked and undefended: none.",
      "The bot's pieces that are attacked and undefended: knight e4, pawn e5.",
    ].join("\n"),
  );
});

test("FACT-05: it's told from the player's side, as Black too", () => {
  const text = describePosition(after("e4 e5 Nf3 Nf6 Nc3 Nxe4"), "b");

  expect(text).toContain("Your pieces (Black): king e8;");
  expect(text).toContain("The bot's pieces (White): king e1;");
  expect(text).toContain("Captured from you: nothing. Captured from the bot: a pawn.");
  expect(text).toContain("Your pieces that are attacked and undefended: knight e4, pawn e5.");
});

test("FACT-05: captured pieces are counted, strongest first", () => {
  const text = describePosition(after("e4 d5 exd5 Qxd5 Nc3 Qxg2 Bxg2 h5 Bxb7 Bxb7"), "w");

  expect(text).toContain("Captured from you: a bishop, 2 pawns.");
  expect(text).toContain("Captured from the bot: a queen, 2 pawns.");
});

test("FACT-05: a pawn that became a queen isn't counted as captured", () => {
  const text = describePosition(after("a4 b5 axb5 a6 bxa6 Bb7 axb7 Nc6 bxa8=Q"), "w");

  expect(text).toContain("queens a8, d1;");
  expect(text).toContain("Captured from you: nothing.");
  expect(text).toContain("Captured from the bot: a rook, a bishop, 2 pawns.");
});

test("FACT-05: a king in check isn't listed as an undefended piece", () => {
  const text = describePosition(after("e4 f6 d4 g5 Qh5#"), "w");

  expect(text).toContain("The bot's pieces that are attacked and undefended: none.");
});
