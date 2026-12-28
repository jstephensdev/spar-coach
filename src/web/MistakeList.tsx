import type { Color } from "chess.js";
import type { ReactNode } from "react";
import type { Moment } from "../core/answer";
import type { Mistake } from "../core/mistakeFinder";
import type { Line } from "../core/stockfish";
import { describeScore, describeTime } from "../core/words";
import { Robot } from "./Robot";

/** How many of the moves that follow are shown. */
const MOVES_SHOWN = 3;

/** With less time than this, it's marked. */
const LOW_TIME_MS = 60_000;

const COUNTS = ["", "", "two ", "three ", "four ", "five "];

/** One of the player's mistakes, with the model's explanation if it has one. */
export type ShownMistake = Pick<Mistake, "moveNumber" | "played" | "best" | "timeLeftMs"> &
  Partial<Pick<Moment, "whyMistake" | "whyBetter" | "howToImprove">>;

type MistakeListProps = {
  mistakes: ShownMistake[];
  player: Color;
  /** Which one shows its details. */
  open: number;
  /** Given the button too, to scroll to. */
  onOpen: (index: number, button: Element) => void;
  /** Goes under the title. */
  children: ReactNode;
};

/** The mistakes Stockfish found, in the order they were played, with any explanations (PAGE-07). */
export function MistakeList(props: MistakeListProps) {
  const { mistakes, player, open, onOpen, children } = props;
  return (
    <section className="mistakes">
      <div className="title">
        <Robot />
        <h2>
          Your {COUNTS[mistakes.length]}biggest {mistakes.length === 1 ? "mistake" : "mistakes"}
        </h2>
      </div>
      {children}
      <ol aria-label="Mistakes">
        {mistakes.map(({ moveNumber, played, best, timeLeftMs, ...why }, index) => (
          <li className="card" key={moveNumber}>
            <h3>
              <button
                aria-expanded={index === open}
                onClick={(event) => onOpen(index, event.currentTarget)}
              >
                <span className="number" aria-hidden="true">
                  {index + 1}
                </span>{" "}
                <span>
                  Move {moveNumber}: {best.moves[0]} was better{" "}
                  <span className="soft">
                    You played <strong>{played.moves[0]}</strong>{" "}
                    <span className={timeLeftMs < LOW_TIME_MS ? "low" : undefined}>
                      {describeTime(timeLeftMs)} left
                    </span>{" "}
                    {why.whyMistake && (
                      <span className="reviewed">
                        <span aria-hidden="true">✓</span> Explained
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </h3>
            {index === open && (
              <div className="lines">
                {" "}
                <Move title="You played" line={played} player={player} />{" "}
                <Move title="Better" line={best} player={player} />
              </div>
            )}
            {index === open && why.whyMistake && (
              <div className="why">
                {" "}
                <p>{why.whyMistake}</p> <p>{why.whyBetter}</p>{" "}
                <p className="practice">
                  <strong>Practice this</strong> {why.howToImprove}
                </p>
              </div>
            )}
          </li>
        ))}
      </ol>
      <p className="soft">
        Moves and scores come from Stockfish. Scores are in pawns, and plus is good for you.
        {mistakes.some((mistake) => mistake.whyMistake) &&
          " The explanations are written by an AI model and can be wrong."}
      </p>
    </section>
  );
}

type MoveProps = { title: "You played" | "Better"; line: Line; player: Color };

function Move({ title, line, player }: MoveProps) {
  const [move, ...rest] = line.moves;
  // The spaces keep the words apart when it's read as one sentence.
  return (
    <div className={title === "Better" ? "better" : "played"}>
      <strong className="which">{title}</strong> <strong className="move">{move}</strong>{" "}
      <span className="score">{describeScore(line.score, player, 1)}</span>
      {rest.length > 0 && (
        <span className="then"> Then {rest.slice(0, MOVES_SHOWN).join(" ")}</span>
      )}
    </div>
  );
}
