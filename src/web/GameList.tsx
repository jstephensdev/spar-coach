// Adapted from Spar's src/replay/PastGames.tsx.
import type { FinishedGame } from "../core/backup";
import { describeGame, type Result } from "./gameWords";

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });

const SYMBOLS: Record<Result, string> = { Won: "✓", Lost: "✕", Draw: "=" };

type GameListProps = {
  fileName: string;
  games: FinishedGame[];
  onChoose: (game: FinishedGame) => void;
};

/** The games, in the order given, under a heading for each month. */
export function GameList({ fileName, games, onChoose }: GameListProps) {
  const months = new Map<string, FinishedGame[]>();
  for (const game of games) {
    const month = MONTH.format(game.endedAt);
    months.set(month, [...(months.get(month) ?? []), game]);
  }
  return (
    <section className="card games">
      <h2>Which game do you want to look at?</h2>
      <p className="soft">
        {games.length} {games.length === 1 ? "game" : "games"} in <span>{fileName}</span>
      </p>
      {[...months].map(([month, inMonth]) => {
        const id = month.replace(" ", "-");
        return (
          <div key={month}>
            <h3 id={id}>{month}</h3>
            <ul aria-labelledby={id}>
              {inMonth.map((game) => (
                <li key={game.id}>
                  <Details game={game} />
                  <button aria-describedby={game.id} onClick={() => onChoose(game)}>
                    Coach me
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Details({ game }: { game: FinishedGame }) {
  const { result, how, date, difficulty, ratings, color, moves } = describeGame(game);
  // The spaces keep the words apart when it's read as one sentence.
  return (
    <div className="details" id={game.id}>
      <span className={`result ${result.toLowerCase()}`}>
        <span aria-hidden="true">{SYMBOLS[result]}</span> <span>{result}</span>
      </span>{" "}
      <span>
        <strong>{how}</strong> <span className="date">{date}</span>{" "}
        <span className="soft">{[difficulty, ratings, color, moves].join(" · ")}</span>
      </span>
    </div>
  );
}
