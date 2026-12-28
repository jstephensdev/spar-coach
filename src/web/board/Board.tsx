// Adapted from Spar's src/board/Board.tsx, without its input.
import { Chess, type Color, type Square } from "chess.js";
import type { Ref } from "react";
import { Piece, pieceName } from "./Piece";
import "./Board.css";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const RANKS = [8, 7, 6, 5, 4, 3, 2, 1] as const;

export type Arrow = { kind: "played" | "better"; from: Square; to: Square };

type BoardProps = {
  /** The position to show, as FEN. */
  position: string;
  /** The player's color, whose side is at the bottom. */
  orientation: Color;
  arrows: readonly Arrow[];
  /** The move that led to this position, to mark. */
  lastMove?: { from: Square; to: Square };
  ref?: Ref<HTMLDivElement>;
};

/** A board to look at. Moves can't be made on it. */
export function Board({ position, orientation, arrows, lastMove, ref }: BoardProps) {
  const chess = new Chess(position);
  const ranks = orientation === "w" ? RANKS : [...RANKS].reverse();
  const files = orientation === "w" ? FILES : [...FILES].reverse();

  return (
    <div className="board" ref={ref}>
      <div role="table" aria-label="Chess board">
        {ranks.map((rank, row) => (
          <div className="board-row" role="row" key={rank}>
            {files.map((file, column) => {
              const square = `${file}${rank}` as const;
              const piece = chess.get(square);
              return (
                <div
                  className="board-square"
                  role="cell"
                  key={file}
                  aria-label={`${square}, ${piece ? pieceName(piece) : "empty"}`}
                  data-square={square}
                  data-last-move={square === lastMove?.from || square === lastMove?.to || undefined}
                  // The top left square is light from either side.
                  data-shade={(row + column) % 2 === 0 ? "light" : "dark"}
                >
                  {piece && <Piece {...piece} />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {/* The words under the board say the same as the arrows. */}
      <svg className="arrows" viewBox="0 0 8 8" aria-hidden="true">
        {arrows.map((arrow) => (
          <ArrowShape
            key={arrow.kind}
            {...arrow}
            orientation={orientation}
            besideAnother={arrows.some((other) => other !== arrow && onOneLine(arrow, other))}
          />
        ))}
      </svg>
    </div>
  );
}

/** How long an arrow's head is. Squares are 1 wide. */
const HEAD = 0.45;

/** How far each of two arrows on one line is moved to its side, so that neither is hidden. */
const ASIDE = 0.22;

/** Whether two arrows leave one square in the same direction, such as e3 and e4 from e2. */
function onOneLine(one: Arrow, other: Arrow): boolean {
  const angle = ({ from, to }: Arrow) => {
    const [start, end] = [middleOf(from, "w"), middleOf(to, "w")];
    return Math.atan2(end.y - start.y, end.x - start.x);
  };
  return one.from === other.from && angle(one) === angle(other);
}

type ArrowShapeProps = Arrow & { orientation: Color; besideAnother: boolean };

/** Drawn pointing right from the middle of its square, then turned to point at the other. */
function ArrowShape({ kind, from, to, orientation, besideAnother }: ArrowShapeProps) {
  const start = middleOf(from, orientation);
  const end = middleOf(to, orientation);
  const [across, down] = [end.x - start.x, end.y - start.y];
  const length = Math.hypot(across, down);
  const angle = (Math.atan2(down, across) * 180) / Math.PI;
  const aside = besideAnother ? ` translate(0 ${kind === "played" ? -ASIDE : ASIDE})` : "";
  const line = `M0 0H${length - HEAD}`;
  const head = `M${length - HEAD} -0.25L${length} 0L${length - HEAD} 0.25Z`;
  return (
    <g
      className={`arrow ${kind}`}
      transform={`translate(${start.x} ${start.y}) rotate(${angle})${aside}`}
    >
      {/* A white edge, so that it stands out from the squares and pieces. */}
      <path className="edge" d={`${line}${head}`} />
      <path className="line" d={line} />
      <path className="head" d={head} />
    </g>
  );
}

function middleOf(square: Square, orientation: Color) {
  const column = square.charCodeAt(0) - "a".charCodeAt(0);
  const row = 8 - Number(square[1]);
  return orientation === "w"
    ? { x: column + 0.5, y: row + 0.5 }
    : { x: 7 - column + 0.5, y: 7 - row + 0.5 };
}
