import { Chess, DEFAULT_POSITION, type Color } from "chess.js";
import { useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { FinishedGame } from "../core/backup";
import { Board, type Arrow } from "./board/Board";
import { Clock } from "./Clock";
import { MistakeList, type ShownMistake } from "./MistakeList";
import { MoveList, moveName } from "./MoveList";
import "./Review.css";

/** How many moves came before one of the player's, counting both sides'. */
const movesBefore = (moveNumber: number, player: Color) =>
  (moveNumber - 1) * 2 + (player === "w" ? 0 : 1);

type ReviewProps = {
  game: FinishedGame;
  mistakes: ShownMistake[];
  /** Goes under the title. */
  children?: ReactNode;
};

/** A game's mistakes beside the board and moves (PAGE-07, PAGE-08). */
export function Review({ game, mistakes, children }: ReviewProps) {
  const { moves, playerColor: player } = game;
  const [history] = useState(() => historyOf(game));
  const places = mistakes.map((mistake) => movesBefore(mistake.moveNumber, player));
  // The first that's explained, or else the first of them all.
  const first = Math.max(
    0,
    mistakes.findIndex((mistake) => mistake.whyMistake),
  );
  // How many moves have been played in the position shown.
  const [at, setAt] = useState(places[first] ?? 0);
  // Which mistake is open. It stays open while the player steps on from it.
  const [open, setOpen] = useState(first);
  const board = useRef<HTMLDivElement>(null);
  const end = moves.length;
  const shown = mistakes[places.indexOf(at)];
  const lastMove = history[at - 1];
  const position = lastMove?.after ?? DEFAULT_POSITION;

  function goTo(next: number) {
    if (next < 0 || next > end) return;
    setAt(next);
    if (places.includes(next)) setOpen(places.indexOf(next));
  }

  /** Goes to what was chosen in a list, which may be too far down the page to see the board. */
  function choose(next: number, button: Element) {
    // At once, as a card has to open before it can be scrolled to.
    flushSync(() => goTo(next));
    // The button is last, so that it's in sight even if there isn't room for them all (A11Y-02).
    for (const element of [board.current, button.closest("li"), button]) {
      element?.scrollIntoView({ block: "nearest" });
    }
  }

  const step = (label: string, next: number) => (
    <button
      // Not `disabled`, which would drop focus at either end of the game.
      aria-disabled={next < 0 || next > end || next === at || undefined}
      onClick={() => goTo(next)}
    >
      {label}
    </button>
  );

  return (
    <div className="review">
      <div className="board-area">
        <Board
          ref={board}
          position={position}
          orientation={player}
          arrows={shown ? arrowsFor(shown, position) : []}
          // Not under a mistake's arrows, where it would be one mark too many.
          lastMove={shown ? undefined : lastMove}
        />
        {/* Read out at each step (A11Y-03). */}
        <p className="caption" aria-live="polite">
          {shown
            ? `Move ${shown.moveNumber}: you played ${shown.played.moves[0]}, ${shown.best.moves[0]} was better`
            : at
              ? `After ${moveName(moves, at - 1)}`
              : "Start of the game"}
        </p>
        <div className="steps">
          {step("Start", 0)}
          {step("Previous move", at - 1)}
          {step("Next move", at + 1)}
          {step("End", end)}
        </div>
      </div>
      <MistakeList
        mistakes={mistakes}
        player={player}
        open={open}
        onOpen={(index, button) => choose(places[index]!, button)}
      >
        {children}
      </MistakeList>
      <section className="card game-moves" aria-label="Clock and moves">
        <Clock game={game} at={at} mistakes={places} />
        <MoveList moves={moves} at={at} mistakes={places} onChoose={choose} />
      </section>
    </div>
  );
}

/** Every move in the game, with its squares and the position after it. */
function historyOf({ moves }: FinishedGame) {
  const chess = new Chess();
  for (const { san } of moves) chess.move(san);
  return chess.history({ verbose: true });
}

function arrowsFor({ played, best }: ShownMistake, position: string): Arrow[] {
  const arrow = (kind: Arrow["kind"], san: string): Arrow => {
    const { from, to } = new Chess(position).move(san);
    return { kind, from, to };
  };
  return [arrow("played", played.moves[0]!), arrow("better", best.moves[0]!)];
}
