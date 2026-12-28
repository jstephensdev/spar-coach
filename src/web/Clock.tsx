import type { FinishedGame } from "../core/backup";
import { describeTime } from "../core/words";

type ClockProps = {
  game: FinishedGame;
  /** How many moves have been played in the position shown. */
  at: number;
  /** Which moves are mistakes, by how many came before them. */
  mistakes: readonly number[];
};

const WIDTH = 300;
const HEIGHT = 32;

/** The player's time in the position shown, and a line of how it ran down over the game. */
export function Clock({ game, at, mistakes }: ClockProps) {
  const { moves } = game;
  // Only the player has a clock, so on the bot's turn it's what they have for their next move.
  const timeAt = (place: number) =>
    moves.slice(place).find((move) => move.timeLeftMs !== undefined)?.timeLeftMs ??
    game.timeLeftAtEndMs;
  // At least 1, so that nothing is divided by zero.
  const most = Math.max(1, timeAt(0));
  const x = (place: number) => (place / Math.max(1, moves.length)) * WIDTH;
  const y = (place: number) => (1 - timeAt(place) / most) * HEIGHT;
  const places = Array.from({ length: moves.length + 1 }, (_, place) => place);

  return (
    <div className="clock">
      <p>
        <span>Your clock</span> <strong>{describeTime(timeAt(at))}</strong>
      </p>
      <svg viewBox={`-6 -6 ${WIDTH + 12} ${HEIGHT + 12}`} aria-hidden="true">
        <path className="zero" d={`M0 ${HEIGHT}H${WIDTH}`} />
        <polyline points={places.map((place) => `${x(place)},${y(place)}`).join(" ")} />
        {mistakes.map((place) => (
          <circle key={place} cx={x(place)} cy={y(place)} r="5" />
        ))}
      </svg>
    </div>
  );
}
