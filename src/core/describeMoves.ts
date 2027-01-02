import { Chess, type Color, type Move, type PieceSymbol } from "chess.js";
import { outcomeOf } from "./backup";
import { ENDINGS, PIECES } from "./words";

/** How many of the moves that follow the model is shown, so that results stay short. */
const MOVES_SHOWN = 7;

/** The first move and those that follow. A trade isn't cut short, as it would look like a loss. */
export function movesToShow(moves: readonly string[]): readonly string[] {
  let count = MOVES_SHOWN + 1;
  while (isTakenBack(moves[count - 1], moves[count])) count++;
  return moves.slice(0, count);
}

/** Whether both moves are captures on the same square. */
function isTakenBack(move = "", next = ""): boolean {
  const areCaptures = move.includes("x") && next.includes("x");
  return areCaptures && squareOf(move) === squareOf(next);
}

/** Where a move lands, such as "d1" for "Qxd1+". */
const squareOf = (san: string) => san.replace(/=.|[+#]/g, "").slice(-2);

/**
 * What happens in the moves shown, in plain words, for the model: each capture, promotion,
 * checkmate or draw (FACT-06).
 */
export function describeMoves(chess: Chess, moves: readonly string[], player: Color): string {
  // With the moves so far, as a draw by repetition depends on them.
  const board = new Chess();
  board.loadPgn(chess.pgn());
  const events: string[] = [];

  for (const san of movesToShow(moves)) {
    const move = board.move(san);
    const outcome = outcomeOf(board);
    if (move.captured || move.promotion || outcome) events.push(describeMove(move, player));
    if (outcome) {
      events.push(
        outcome.kind === "draw"
          ? `that ends the game in a draw ${ENDINGS[outcome.reason]}`
          : `that's checkmate, and you ${move.color === player ? "win" : "lose"}`,
      );
      break;
    }
  }

  if (!events.length) return "What happens: nothing is captured.";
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

const nameOf = (piece: PieceSymbol) => new Map(PIECES).get(piece)!;
const capitalize = (text: string) => text[0]!.toUpperCase() + text.slice(1);
