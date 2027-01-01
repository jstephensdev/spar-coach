import { Chess, type Color, type Move, type PieceSymbol } from "chess.js";
import { countPieces, PIECES } from "./words";

/** How many of the moves that follow the model is shown, so that results stay short. */
export const MOVES_SHOWN = 7;

/**
 * What happens in a line of play, in plain words, for the model: what each side captures, any
 * promotion or checkmate, and what the player wins and loses in all (FACT-06).
 */
export function describeMoves(chess: Chess, moves: readonly string[], player: Color): string {
  const board = new Chess(chess.fen());
  const events: string[] = [];
  const won: PieceSymbol[] = [];
  const lost: PieceSymbol[] = [];
  let isMidTrade = false;
  let isPromoted = false;

  for (const [index, san] of moves.entries()) {
    const isShown = index <= MOVES_SHOWN;
    // Stopping halfway through a trade would count a piece as won that's about to be paid for.
    if (!isShown && !isMidTrade) break;
    const move = board.move(san);
    isMidTrade = move.captured !== undefined;
    if (!isShown && !isMidTrade) break;

    if (move.captured) (move.color === player ? won : lost).push(move.captured);
    if (move.promotion) isPromoted = true;
    const isMate = board.isCheckmate();
    if (move.captured || move.promotion || isMate) events.push(describeMove(move, player));
    if (isMate) events.push(`that's checkmate, and you ${move.color === player ? "win" : "lose"}`);
  }

  if (!events.length) return "What happens: nothing is captured.";
  const isOver = board.isCheckmate();
  if (!isOver && !isMidTrade && (won.length || lost.length)) {
    // A new queen changes what each side has, even when the captures are equal.
    const isEven = !isPromoted && isEvenTrade(won, lost);
    events.push(isEven ? describeEvenTrade(won, lost) : describeTotal(won, lost));
  }
  const [first, ...rest] = events;
  return `What happens: ${[first, ...rest.map(capitalize)].join(". ")}.`;
}

/** Such as "your pawn takes the bot's rook on a8 and becomes a queen". */
function describeMove(move: Move, player: Color): string {
  const isPlayers = move.color === player;
  const mover = `${isPlayers ? "your" : "the bot's"} ${nameOf(move.piece)}`;
  const becomes = move.promotion ? ` and becomes a ${nameOf(move.promotion)}` : "";
  if (!move.captured) return `${mover} moves to ${move.to}${becomes}`;

  const taken = `${isPlayers ? "the bot's" : "your"} ${nameOf(move.captured)}`;
  if (move.isEnPassant()) {
    // The pawn taken is beside the one that takes it, not where that one lands.
    const square = `${move.to[0]}${move.from[1]}`;
    return `${mover} takes ${taken} on ${square} in passing`;
  }
  return `${mover} takes ${taken} on ${move.to}${becomes}`;
}

/** Whether both sides lose the same, counting a bishop and a knight as equal. */
function isEvenTrade(won: readonly PieceSymbol[], lost: readonly PieceSymbol[]): boolean {
  const toComparable = (pieces: readonly PieceSymbol[]) =>
    pieces
      .map((piece) => (piece === "b" ? "n" : piece))
      .sort()
      .join();
  return toComparable(won) === toComparable(lost);
}

/** Such as "in all, it's an even trade: you lose a knight, and the bot loses a bishop". */
function describeEvenTrade(won: readonly PieceSymbol[], lost: readonly PieceSymbol[]): string {
  // "Win" is left out, as the model repeats it as if the player came out ahead.
  return `in all, it's an even trade: you lose ${joinWords(countPieces(lost))}, and the bot loses ${joinWords(countPieces(won))}`;
}

/** Such as "in all, you lose a queen, and win a pawn". */
function describeTotal(won: readonly PieceSymbol[], lost: readonly PieceSymbol[]): string {
  const parts = [
    ...(lost.length ? [`lose ${joinWords(countPieces(lost))}`] : []),
    ...(won.length ? [`win ${joinWords(countPieces(won))}`] : []),
  ];
  return `in all, you ${parts.join(", and ")}`;
}

/** Such as "a queen, a rook and 2 pawns". */
function joinWords(words: readonly string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const nameOf = (piece: PieceSymbol) => new Map(PIECES).get(piece)!;
const capitalize = (text: string) => text[0]!.toUpperCase() + text.slice(1);
