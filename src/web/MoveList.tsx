// Adapted from Spar's src/app/MoveList.tsx.
import type { GameMove } from "../core/backup";

/** A move with its number, such as "2. Nf3", or "1… e5" for Black's. */
export function moveName(moves: readonly GameMove[], index: number): string {
  return `${Math.floor(index / 2) + 1}${index % 2 ? "…" : "."} ${moves[index]!.san}`;
}

type MoveListProps = {
  moves: readonly GameMove[];
  /** How many moves have been played in the position shown. */
  at: number;
  /** Which moves are mistakes, by how many came before them. */
  mistakes: readonly number[];
  /** Given how many moves have been played after the chosen one, and its button to scroll to. */
  onChoose: (at: number, button: Element) => void;
};

/** The whole game, where any move can be jumped to (PAGE-08). */
export function MoveList({ moves, at, mistakes, onChoose }: MoveListProps) {
  const choice = (index: number) => {
    const isMistake = mistakes.includes(index);
    return (
      <button
        className={isMistake ? "mistake" : undefined}
        // With its number, as the same move can be made twice.
        aria-label={`${moveName(moves, index)}${isMistake ? ", a mistake" : ""}`}
        aria-current={index + 1 === at ? "step" : undefined}
        onClick={(event) => onChoose(index + 1, event.currentTarget)}
      >
        {moves[index]!.san}
      </button>
    );
  };
  return (
    <ol className="moves-list" aria-label="Moves">
      {Array.from({ length: Math.ceil(moves.length / 2) }, (_, row) => (
        <li key={row}>
          {row + 1}. {choice(row * 2)} {row * 2 + 1 < moves.length && choice(row * 2 + 1)}
        </li>
      ))}
    </ol>
  );
}
