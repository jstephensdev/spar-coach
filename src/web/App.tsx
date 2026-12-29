import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FinishedGame } from "../core/backup";
import { describeOutcome } from "../core/words";
import type { SavedReview } from "../server/reviews";
import type { CoachStatus } from "../server/server";
import { CoachLine } from "./CoachLine";
import { GameList, type Filters } from "./GameList";
import type { ShownMistake } from "./MistakeList";
import { describeDate, shortName, summarize } from "./gameWords";
import { Review } from "./Review";
import { Robot } from "./Robot";
import { checkCoach, loadBackup, reviewGame } from "./server";
import { useFileDrop } from "./useFileDrop";

/** The last backup that was loaded. */
type Loaded = {
  fileName: string;
  games: FinishedGame[];
  /** The saved reviews, by the game's ID. */
  reviews: Map<string, SavedReview>;
};

/** What the page is showing. */
type View =
  | { at: "start" }
  | { at: "loading" }
  | { at: "refused"; why: string }
  | { at: "games" }
  | { at: "running"; game: FinishedGame }
  | { at: "review"; game: FinishedGame; review: SavedReview; isSaved: boolean }
  | { at: "failed"; game: FinishedGame; why: string };

/** Each screen's name, for the browser's tab and screen readers (A11Y-08). */
const NAMES: Record<View["at"], string> = {
  start: "Start",
  loading: "Loading your backup",
  refused: "Backup not loaded",
  games: "Your games",
  running: "Looking through your game",
  review: "Your biggest mistakes",
  failed: "Game not finished",
};

export function App() {
  const [loaded, setLoaded] = useState<Loaded>();
  // Kept here so that they're still set after looking at a game.
  const [filters, setFilters] = useState<Filters>({});
  const [view, setView] = useState<View>({ at: "start" });
  const [coach, setCoach] = useState<CoachStatus>({});
  /** What was dropped in place of a file, if anything. The screen stays as it was. */
  const [notAFile, setNotAFile] = useState<"folder" | "link">();
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = view.at === "start" ? "Spar Coach" : `${NAMES[view.at]} · Spar Coach`;
    if (view.at === "start") return;
    // What had focus is gone, so Tab carries on from the top of the new screen (A11Y-02).
    main.current?.focus({ preventScroll: true });
  }, [view.at]);

  async function load(file: File) {
    setNotAFile(undefined);
    setView({ at: "loading" });
    try {
      const { games, reviews } = await loadBackup(file);
      // Before the games are shown, so the player knows if one will be sent (PRIVATE-04). Not at the
      // same time as the backup, as reading that can keep the server too busy to check.
      setCoach(await checkCoach());
      const byGame = new Map(reviews.map((review) => [review.gameId, review]));
      setLoaded({ fileName: file.name, games, reviews: byGame });
      setFilters({});
      setView({ at: "games" });
    } catch (error) {
      setView({ at: "refused", why: (error as Error).message });
    }
  }

  async function run(game: FinishedGame) {
    setNotAFile(undefined);
    setView({ at: "running", game });
    try {
      const { review, isSaved } = await reviewGame(game);
      if (isSaved) {
        setLoaded(
          (last) => last && { ...last, reviews: new Map(last.reviews).set(game.id, review) },
        );
      }
      setView({ at: "review", game, review, isSaved });
    } catch (error) {
      setView({ at: "failed", game, why: (error as Error).message });
    }
  }

  /** Opens the game's saved review at once, or else runs the coach (SAVE-02). */
  function open(game: FinishedGame) {
    setNotAFile(undefined);
    const review = loaded?.reviews.get(game.id);
    if (review) setView({ at: "review", game, review, isSaved: true });
    else void run(game);
  }

  const aboutReview = view.at === "review" && (
    <AboutReview
      {...view}
      hasEarlier={!!loaded?.reviews.has(view.game.id)}
      onReviewAgain={() => run(view.game)}
    />
  );
  function showGames() {
    setNotAFile(undefined);
    setView({ at: "games" });
    // It may have been started or stopped since. If this fails, what's shown stays.
    checkCoach().then(setCoach, () => {});
  }
  // Not while it's working, as there's no way to stop that yet.
  const isWorking = view.at === "loading" || view.at === "running";
  /** Whether there are games to go back to. */
  const canLeave = !isWorking && loaded && loaded.games.length > 0;
  const isFileOver = useFileDrop((dropped) => {
    if (isWorking) return;
    if (typeof dropped === "string") setNotAFile(dropped);
    else void load(dropped);
  });

  return (
    <>
      <header>
        <img src="/icon.svg" alt="" />
        <h1>Spar Coach</h1>
        {"game" in view && <p>{summarize(view.game)}</p>}
        <nav aria-label="Main">
          {canLeave && (
            <>
              <button
                className="link"
                aria-current={view.at === "games" ? "page" : undefined}
                onClick={showGames}
              >
                Your games
              </button>
              <FilePicker className="link" text="Load a different backup" onChoose={load} />
            </>
          )}
          {/* A new tab, so that the loaded games aren't lost. */}
          <a className="button link" href="/credits.html" target="_blank" rel="noopener">
            Credits and licenses <span className="visually-hidden">(opens in a new tab)</span>
          </a>
        </nav>
      </header>
      {notAFile && (
        <NotAFile
          dropped={notAFile}
          onClose={() => {
            setNotAFile(undefined);
            // The button that had focus is gone (A11Y-02).
            main.current?.focus({ preventScroll: true });
          }}
        />
      )}
      <main ref={main} tabIndex={-1} aria-label={NAMES[view.at]}>
        {/* Always here, so that a screen reader notices when it changes. */}
        <div role="status">
          {view.at === "loading" && <Progress title="Loading your backup" />}
          {view.at === "running" && (
            <Progress
              title="Looking through your game"
              step={`Finding${coach.name ? " and explaining" : ""} your biggest mistakes`}
            >
              {coach.name ? "This can take up to a minute." : "This takes up to 10 seconds."}
            </Progress>
          )}
        </div>
        {view.at === "start" && <Start isFileOver={isFileOver} onChoose={load} />}
        {view.at === "refused" && (
          <Problem
            why={view.why}
            advice="Nothing was loaded. In Spar, open Settings, save a backup, then choose that file here. The PGN download won't work."
          >
            <FilePicker className="primary" text="Choose another file" onChoose={load} />
          </Problem>
        )}
        {view.at === "games" &&
          loaded &&
          (loaded.games.length ? (
            <GameList {...loaded} filters={filters} onFilter={setFilters} onChoose={open}>
              <CoachLine {...coach} />
            </GameList>
          ) : (
            <Message title="No finished games in this backup">
              <p>
                The coach looks at finished games only. Finish a game in Spar, save a new backup,
                then load it here.
              </p>
              <FilePicker className="primary" text="Load a different backup" onChoose={load} />
            </Message>
          ))}
        {view.at === "review" &&
          (view.review.mistakes.length ? (
            <Review game={view.game} mistakes={withExplanations(view.review)}>
              {aboutReview}
              <Notice review={view.review} hasCoach={!!coach.name} />
            </Review>
          ) : (
            <Message title="Stockfish found no mistakes in this game">
              <p>{describeOutcome(view.game.outcome, view.game.playerColor)}</p>
              {aboutReview}
              <button className="primary" onClick={showGames}>
                Choose another game
              </button>
            </Message>
          ))}
        {view.at === "failed" && (
          <Problem why={view.why}>
            <button className="primary" onClick={() => run(view.game)}>
              Try again
            </button>
            <button onClick={showGames}>Choose another game</button>
          </Problem>
        )}
      </main>
    </>
  );
}

/** Every mistake, with the model's explanation added to the ones it chose. */
const withExplanations = ({ mistakes, explained }: SavedReview): ShownMistake[] =>
  mistakes.map((mistake) => {
    const moment = explained?.moments.find(({ moveNumber }) => moveNumber === mistake.moveNumber);
    // The model can choose any of Stockfish's best moves, and its reasons are about that one.
    return moment ? { ...moment, best: moment.better } : mistake;
  });

type NoticeProps = { review: SavedReview; hasCoach: boolean };

/** Why explanations are missing, if any are (PAGE-12, PAGE-13, CHECK-05). */
function Notice({ review: { explained, problem }, hasCoach }: NoticeProps) {
  let text = problem;
  if (!explained) {
    text ??= hasCoach
      ? 'This review was made without the AI coach. Choose "Review again" to get explanations.'
      : "The AI coach isn't connected yet. These are the mistakes Stockfish found, with a better move for each.";
  } else if (explained.leftOut === 1) {
    text = "One explanation was left out, because it didn't pass the checks.";
  } else if (explained.leftOut) {
    text = `${explained.leftOut} explanations were left out, because they didn't pass the checks.`;
  }
  return text && <p className="notice">{text}</p>;
}

type AboutReviewProps = {
  review: SavedReview;
  isSaved: boolean;
  /** Whether there's a saved review of the same game. */
  hasEarlier: boolean;
  onReviewAgain: () => void;
};

/** When a review was made and by what (SAVE-03), with a button to replace it (SAVE-04). */
function AboutReview({ review, isSaved, hasEarlier, onReviewAgain }: AboutReviewProps) {
  const madeBy = review.explained ? shortName(review.explained.model) : "Stockfish";
  return (
    <div className="about">
      <p className="soft">
        Reviewed {describeDate(review.reviewedAt)} with {madeBy}
        {!isSaved &&
          (hasEarlier
            ? ". This one isn't saved, and your earlier review is kept."
            : ". This review couldn't be saved, so it's gone when you leave this screen.")}
      </p>
      <button onClick={onReviewAgain}>Review again</button>
    </div>
  );
}

/** A small message over the page, for a folder or link dropped in place of a file (PAGE-01). */
function NotAFile(props: { dropped: "folder" | "link"; onClose: () => void }) {
  const { dropped, onClose } = props;
  return (
    <div role="alert" className="popup">
      <div className="card">
        {dropped === "folder" ? (
          <p>
            <strong>That's a folder, not a Spar backup.</strong> Open it and drag the backup file
            itself, or choose it here.
          </p>
        ) : (
          <p>
            <strong>That's a link, not the file itself.</strong> Some apps, such as VS Code, give
            the browser only a link when you drag a file, and it isn't allowed to open it. Drag the
            file from Finder or File Explorer, or choose it here.
          </p>
        )}
        <button className="link" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

type StartProps = { isFileOver: boolean; onChoose: (file: File) => void };

function Start({ isFileOver, onChoose }: StartProps) {
  return (
    <>
      <Message title="See where your game turned">
        <p>
          Load a backup from Spar and choose a finished game. Stockfish finds your biggest mistakes,
          and shows you a better move for each.
        </p>
        <div className="drop" data-over={isFileOver || undefined}>
          <strong>Drop your backup here</strong>
          <FilePicker className="primary" text="Choose a backup" onChoose={onChoose} />
          <p className="soft">A file named like spar-backup-2026-12-20.json</p>
        </div>
        <p className="soft">No backup yet? In Spar, open Settings and save one.</p>
      </Message>
      <p className="promise">
        <span aria-hidden="true">✓</span>
        <span>
          <strong>Your games stay on this computer</strong>, unless you connect an AI model that
          runs somewhere else. The coach only reads the backup and never changes it.
        </span>
      </p>
    </>
  );
}

/** A button that asks for a file. */
function FilePicker(props: { text: string; className?: string; onChoose: (file: File) => void }) {
  const { text, className = "", onChoose } = props;
  return (
    <label className={`button ${className}`}>
      {text}
      <input
        className="visually-hidden"
        type="file"
        accept=".json"
        onChange={({ target }) => {
          const file = target.files?.[0];
          target.value = ""; // So that the same file can be chosen again.
          if (file) onChoose(file);
        }}
      />
    </label>
  );
}

/** A card with the robot beside its title. */
function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card message">
      <div className="title">
        <Robot />
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** What went wrong. The first sentence is the title, and the rest, or else `advice`, is under it. */
function Problem(props: { why: string; advice?: string; children: ReactNode }) {
  const { why, advice, children } = props;
  const [title = why, ...rest] = why.replace(/\.$/, "").split(". ");
  const more = rest.length ? `${rest.join(". ")}.` : advice;
  return (
    <div role="alert">
      <Message title={title}>
        {more && <p>{more}</p>}
        <div className="actions">{children}</div>
      </Message>
    </div>
  );
}

function Progress(props: { title: string; step?: string; children?: ReactNode }) {
  const { title, step, children } = props;
  return (
    <section className="card progress">
      <Robot />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {step && <p className="step">{step}</p>}
    </section>
  );
}
