import type { Color } from "chess.js";
import type { Mistake } from "../core/mistakeFinder";
import type { Line } from "../core/stockfish";
import { describeScore, describeTime } from "../core/words";
import { Robot } from "./Robot";

/** How many of the moves that follow are shown. */
const MOVES_SHOWN = 3;

const COUNTS = ["", "", "two ", "three ", "four ", "five "];

/** The mistakes Stockfish found, in the order they were played (PAGE-11). */
export function MistakeList({ mistakes, player }: { mistakes: Mistake[]; player: Color }) {
  return (
    <section className="mistakes">
      <div className="title">
        <Robot />
        <h2>
          Your {COUNTS[mistakes.length]}biggest {mistakes.length === 1 ? "mistake" : "mistakes"}
        </h2>
      </div>
      {/* Shown whenever no AI model is connected. */}
      <p className="notice">
        The AI coach isn&apos;t connected yet. These are the mistakes Stockfish found, with a better
        move for each.
      </p>
      <ol>
        {mistakes.map(({ moveNumber, played, best, timeLeftMs }, index) => (
          <li className="card" key={moveNumber}>
            <span className="number" aria-hidden="true">
              {index + 1}
            </span>
            <h3>
              Move {moveNumber}: {best.moves[0]} was better
            </h3>
            <p className="soft">{describeTime(timeLeftMs)} left</p>
            <div className="moves">
              <Move title="You played" line={played} player={player} />{" "}
              <Move title="Better" line={best} player={player} />
            </div>
          </li>
        ))}
      </ol>
      <p className="soft">
        Moves and scores come from Stockfish. Scores are in pawns, and plus is good for you.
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
