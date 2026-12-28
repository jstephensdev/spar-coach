import type { Chess, Color, PieceSymbol, Square } from "chess.js";

/** Strongest first. */
const PIECES: [type: PieceSymbol, name: string][] = [
  ["k", "king"],
  ["q", "queen"],
  ["r", "rook"],
  ["b", "bishop"],
  ["n", "knight"],
  ["p", "pawn"],
];

type Placed = { type: PieceSymbol; square: Square };

/**
 * A position in plain words, for the model: where each piece is, what has been
 * captured, and what is attacked and undefended (FACT-05).
 */
export function describePosition(chess: Chess, player: Color): string {
  const bot = player === "w" ? "b" : "w";
  const yours = "Your pieces";
  const bots = "The bot's pieces";
  return [
    `${yours} (${colorName(player)}): ${listPieces(piecesOf(chess, player))}.`,
    `${bots} (${colorName(bot)}): ${listPieces(piecesOf(chess, bot))}.`,
    `Captured from you: ${listCaptured(chess, player)}. Captured from the bot: ${listCaptured(chess, bot)}.`,
    `${yours} that are attacked and undefended: ${listHanging(chess, player, bot)}.`,
    `${bots} that are attacked and undefended: ${listHanging(chess, bot, player)}.`,
  ].join("\n");
}

const colorName = (color: Color) => (color === "w" ? "White" : "Black");

/** This side's pieces, strongest first, then by square. */
function piecesOf(chess: Chess, color: Color): Placed[] {
  return PIECES.flatMap(([type]) =>
    chess
      .findPiece({ type, color })
      .sort()
      .map((square) => ({ type, square })),
  );
}

/** Such as "king e1; rooks a1, h1". */
function listPieces(pieces: Placed[]): string {
  return PIECES.flatMap(([type, name]) => {
    const squares = pieces.filter((piece) => piece.type === type).map((piece) => piece.square);
    if (!squares.length) return [];
    return `${name}${squares.length > 1 ? "s" : ""} ${squares.join(", ")}`;
  }).join("; ");
}

/** Such as "a bishop, 2 pawns". Read from the moves, as a promoted pawn is gone but not captured. */
function listCaptured(chess: Chess, color: Color): string {
  const captured = chess
    .history({ verbose: true })
    .flatMap((move) => (move.captured && move.color !== color ? move.captured : []));
  const counts = PIECES.flatMap(([type, name]) => {
    const count = captured.filter((piece) => piece === type).length;
    if (!count) return [];
    return count > 1 ? `${count} ${name}s` : `a ${name}`;
  });
  return counts.join(", ") || "nothing";
}

/** Such as "knight e4, pawn e5". */
function listHanging(chess: Chess, color: Color, enemy: Color): string {
  const hanging = piecesOf(chess, color).filter(
    ({ type, square }) =>
      type !== "k" && chess.isAttacked(square, enemy) && !chess.isAttacked(square, color),
  );
  const nameOf = new Map(PIECES);
  return hanging.map(({ type, square }) => `${nameOf.get(type)} ${square}`).join(", ") || "none";
}
