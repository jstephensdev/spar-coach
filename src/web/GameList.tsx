// Adapted from Spar's src/replay/PastGames.tsx.
import { useRef, type ReactNode } from "react";
import type { FinishedGame } from "../core/backup";
import { DIFFICULTIES } from "../core/words";
import type { SavedReview } from "../server/reviews";
import { describeGame, type Result } from "./gameWords";

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });

const SYMBOLS: Record<Result, string> = { Won: "✓", Lost: "✕", Draw: "=" };

type FilterName = "Result" | "Difficulty" | "Color";

/** What each filter is set to. One that isn't set shows every game. */
export type Filters = Partial<Record<FilterName, string>>;

/** Each filter's choices, and which of them a game is (PAGE-03). */
const FILTERS: Record<FilterName, { choices: string[]; of: (game: FinishedGame) => string }> = {
  Result: { choices: ["Won", "Lost", "Draw"], of: (game) => describeGame(game).result },
  Difficulty: { choices: Object.values(DIFFICULTIES), of: (game) => DIFFICULTIES[game.mode] },
  Color: {
    choices: ["White", "Black"],
    of: (game) => (game.playerColor === "w" ? "White" : "Black"),
  },
};

const FILTER_NAMES = Object.keys(FILTERS) as FilterName[];

type GameListProps = {
  fileName: string;
  games: FinishedGame[];
  /** By the game's ID. */
  reviews: Map<string, SavedReview>;
  filters: Filters;
  onFilter: (filters: Filters) => void;
  onChoose: (game: FinishedGame) => void;
  /** Goes under the title. */
  children?: ReactNode;
};

/** The games, in the order given, under a heading for each month. */
export function GameList(props: GameListProps) {
  const { fileName, games, reviews, filters, onFilter, onChoose, children } = props;
  const firstFilter = useRef<HTMLSelectElement>(null);
  const shown = games.filter((game) =>
    FILTER_NAMES.every((name) => !filters[name] || FILTERS[name].of(game) === filters[name]),
  );
  const isFiltering = FILTER_NAMES.some((name) => filters[name]);
  const total = `${games.length} ${games.length === 1 ? "game" : "games"}`;
  const months = new Map<string, FinishedGame[]>();
  for (const game of shown) {
    const month = MONTH.format(game.endedAt);
    months.set(month, [...(months.get(month) ?? []), game]);
  }
  return (
    <section className="card games">
      <h2>Which game do you want to look at?</h2>
      {children}
      <div className="filters">
        {FILTER_NAMES.map((name, index) => (
          <label key={name}>
            {name}
            <select
              ref={index === 0 ? firstFilter : undefined}
              value={filters[name] ?? ""}
              onChange={(event) => onFilter({ ...filters, [name]: event.target.value })}
            >
              <option value="">All</option>
              {FILTERS[name].choices.map((choice) => (
                <option key={choice}>{choice}</option>
              ))}
            </select>
          </label>
        ))}
        {isFiltering && (
          <button
            onClick={() => {
              onFilter({});
              // This button goes, so focus moves to where the filters start.
              firstFilter.current?.focus();
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <p className="soft" aria-live="polite">
        {shown.length ? (
          <>
            {isFiltering && `${shown.length} of `}
            {total} in <span>{fileName}</span>
          </>
        ) : (
          "No games match these filters."
        )}
      </p>
      {[...months].map(([month, inMonth]) => {
        const id = month.replace(" ", "-");
        return (
          <div key={month}>
            <h3 id={id}>{month}</h3>
            <ul aria-labelledby={id}>
              {inMonth.map((game) => (
                <li key={game.id}>
                  <Details game={game} isReviewed={reviews.has(game.id)} />
                  <button aria-describedby={game.id} onClick={() => onChoose(game)}>
                    {reviews.has(game.id) ? "See review" : "Coach me"}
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

function Details({ game, isReviewed }: { game: FinishedGame; isReviewed: boolean }) {
  const { result, how, date, difficulty, ratings, color, moves } = describeGame(game);
  // The spaces keep the words apart when it's read as one sentence.
  return (
    <div className="details" id={game.id}>
      <span className={`result ${result.toLowerCase()}`}>
        <span aria-hidden="true">{SYMBOLS[result]}</span> <span>{result}</span>
      </span>{" "}
      <span>
        <strong>{how}</strong> <span className="date">{date}</span>{" "}
        {isReviewed && (
          <span className="reviewed">
            <span aria-hidden="true">✓</span> Reviewed
          </span>
        )}{" "}
        <span className="soft">{[difficulty, ratings, color, moves].join(" · ")}</span>
      </span>
    </div>
  );
}
