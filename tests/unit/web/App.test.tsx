import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { Moment } from "../../../src/core/answer";
import type { FinishedGame } from "../../../src/core/backup";
import type { Mistake } from "../../../src/core/mistakeFinder";
import type { SavedReview } from "../../../src/server/reviews";
import type { CoachStatus } from "../../../src/server/server";
import { App } from "../../../src/web/App";

/** Made-up games. */
const LOST: FinishedGame = {
  id: "00000000-0000-4000-8000-000000000001",
  endedAt: Date.UTC(2026, 11, 20, 12),
  playerColor: "w",
  outcome: { kind: "win", winner: "b", reason: "checkmate" },
  mode: "spar",
  playerRating: 1184.4,
  botRating: 1250.6,
  timeLeftAtEndMs: 880_000,
  moves: [
    { color: "w", san: "f3", uci: "f2f3", timeLeftMs: 900_000 },
    { color: "b", san: "e5", uci: "e7e5" },
    { color: "w", san: "g4", uci: "g2g4", timeLeftMs: 890_000 },
    { color: "b", san: "Qh4#", uci: "d8h4" },
  ],
};
const DRAWN: FinishedGame = {
  ...LOST,
  id: "00000000-0000-4000-8000-000000000002",
  endedAt: Date.UTC(2026, 11, 13, 12),
  playerColor: "b",
  outcome: { kind: "draw", reason: "threefold" },
  mode: "warmup",
  moves: LOST.moves.slice(0, 1),
};

const mistake = (moveNumber: number, changes: Partial<Mistake> = {}): Mistake => ({
  resultId: "A1",
  moveNumber,
  played: { score: { centipawns: -120 }, moves: ["g4", "Qh4#"] },
  best: { score: { centipawns: 35 }, moves: ["e4", "d5"] },
  timeLeftMs: 900_000,
  position: "Your pieces (White): king e1.",
  ...changes,
});

const NOT_CONNECTED =
  "The AI coach isn't connected yet. These are the mistakes Stockfish found, with a better move for each.";

const reply = (status: number, body: object) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const never = () => new Promise<Response>(() => {});

/** What the server says about the model, asked for apart from the rest. No model is set at first. */
const aboutCoach = vi.fn<() => Promise<Response>>();
beforeEach(() => {
  aboutCoach.mockReset().mockImplementation(async () => Response.json({}));
});
const coachIs = (status: CoachStatus) =>
  aboutCoach.mockImplementation(async () => Response.json(status));

/** Stands in for the server, which gives these answers in order. */
function serverGives(...answers: (() => Promise<Response>)[]) {
  const server = vi.fn<typeof fetch>();
  for (const answer of answers) server.mockImplementationOnce(answer);
  vi.stubGlobal("fetch", (...request: Parameters<typeof fetch>) =>
    request[0] === "/api/coach" ? aboutCoach() : server(...request),
  );
  return server;
}

const FILE = new File(["{}"], "spar-backup-2026-12-20.json", { type: "application/json" });
const PICKER = /^(Choose a backup|Choose another file|Load a different backup)$/;
const choose = () => userEvent.upload(screen.getAllByLabelText(PICKER)[0]!, FILE);
const games = reply(200, { games: [LOST, DRAWN], reviews: [] });

/** A made-up review of the first game. */
const review = (...mistakes: Mistake[]): SavedReview => ({
  gameId: LOST.id,
  reviewedAt: Date.UTC(2026, 11, 21, 12),
  mistakes,
});
const reviewed = (...mistakes: Mistake[]) =>
  reply(200, { review: review(...mistakes), isSaved: true });

/** Loads both games, then asks about the first one. */
async function runFirstGame() {
  render(<App />);
  await choose();
  await userEvent.click((await screen.findAllByRole("button", { name: "Coach me" }))[0]!);
}

const heading = (name: string) => screen.findByRole("heading", { name });

test("PAGE-01: the player chooses a file, which is sent to the server", async () => {
  const server = serverGives(games);
  render(<App />);
  expect(await heading("See where your game turned")).toBeInTheDocument();

  await choose();

  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
  expect(screen.getByText("spar-backup-2026-12-20.json")).toBeInTheDocument();
  expect(server).toHaveBeenCalledExactlyOnceWith("/api/backup", { method: "POST", body: FILE });
});

test("PAGE-01: while a backup loads, the page says so, and another can't be chosen", async () => {
  serverGives(never);
  render(<App />);

  await choose();

  expect(screen.getByRole("status")).toHaveTextContent("Loading your backup");
  expect(screen.queryByLabelText(PICKER)).not.toBeInTheDocument();
});

test("BACKUP-01, PAGE-03: finished games are listed in the order given, with their details", async () => {
  serverGives(games);
  render(<App />);

  await choose();

  const december = await screen.findByRole("list", { name: "December 2026" });
  const [first, second] = within(december).getAllByRole("listitem");
  expect(first).toHaveTextContent("Lost by checkmate Dec 20, 2026");
  expect(first).toHaveTextContent("Spar · You 1184, bot 1251 · as White · 2 moves");
  expect(second).toHaveTextContent("Draw by repetition Dec 13, 2026");
  expect(second).toHaveTextContent("Warm-up · You 1184, bot 1251 · as Black · 1 move");
  expect(screen.getByText(/^2 games in/)).toBeInTheDocument();
});

test("PAGE-03: games are grouped by the month they ended in", async () => {
  const older = { ...LOST, id: "older", endedAt: Date.UTC(2026, 10, 29, 12) };
  serverGives(reply(200, { games: [LOST, older], reviews: [] }));
  render(<App />);

  await choose();

  await heading("December 2026");
  const lists = screen.getAllByRole("list").map((list) => list.getAttribute("aria-labelledby"));
  expect(lists).toHaveLength(2);
  expect(screen.getByRole("list", { name: "November 2026" })).toHaveTextContent("Nov 29, 2026");
});

test.each([
  [
    "That file isn't a Spar backup.",
    "That file isn't a Spar backup",
    "Nothing was loaded. In Spar, open Settings, save a backup, then choose that file here. The PGN download won't work.",
  ],
  [
    "That backup is from an older version of Spar. Save a new one in Spar's Settings.",
    "That backup is from an older version of Spar",
    "Save a new one in Spar's Settings.",
  ],
])("BACKUP-02: a refused backup says why: %s", async (error, title, advice) => {
  serverGives(reply(400, { error }), games);
  render(<App />);

  await choose();

  const alert = await screen.findByRole("alert");
  expect(within(alert).getByRole("heading", { name: title })).toBeInTheDocument();
  expect(alert).toHaveTextContent(advice);

  await choose();
  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("BACKUP-02: after a refused backup, the last one's games are still there", async () => {
  serverGives(games, reply(400, { error: "That file isn't a Spar backup." }));
  render(<App />);

  await choose();
  await heading("Which game do you want to look at?");
  await choose();
  await userEvent.click(await screen.findByRole("button", { name: "Your games" }));

  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

test("BACKUP-05: a backup with no finished games says so", async () => {
  serverGives(reply(200, { games: [], reviews: [] }));
  render(<App />);

  await choose();

  expect(await heading("No finished games in this backup")).toBeInTheDocument();
  expect(screen.getByLabelText("Load a different backup")).toBeInTheDocument();
});

test("PAGE-04, PAGE-05: a game's button starts the run, and the current step is shown", async () => {
  const server = serverGives(games, never);

  await runFirstGame();

  expect(server).toHaveBeenLastCalledWith(`/api/games/${LOST.id}/review`, { method: "POST" });
  expect(screen.getByRole("status")).toHaveTextContent("Finding your biggest mistakes");
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("PAGE-04: each game's button is described by its game", async () => {
  serverGives(games);
  render(<App />);

  await choose();

  const buttons = await screen.findAllByRole("button", { name: "Coach me" });
  expect(buttons[0]).toHaveAccessibleDescription(/Lost by checkmate/);
  expect(buttons[1]).toHaveAccessibleDescription(/Draw by repetition/);
});

test("PAGE-06, PAGE-13: the mistakes open by themselves, saying that no model is connected", async () => {
  serverGives(games, reviewed(mistake(2)));

  await runFirstGame();

  expect(await heading("Your biggest mistake")).toBeInTheDocument();
  expect(screen.getByRole("table", { name: "Chess board" })).toBeInTheDocument();
  expect(screen.getByText(NOT_CONNECTED)).toBeInTheDocument();
});

test("PAGE-12, PAGE-13: no model was asked, so nothing says that one failed", async () => {
  serverGives(games, reviewed(mistake(2)));

  await runFirstGame();

  await screen.findByText(NOT_CONNECTED);
  expect(document.body).not.toHaveTextContent("The AI model");
});

test("FIND-07: a game with no mistakes says so, and how it ended", async () => {
  serverGives(games, reviewed());

  await runFirstGame();

  expect(await heading("Stockfish found no mistakes in this game")).toBeInTheDocument();
  expect(screen.getByText("You lost by checkmate.")).toBeInTheDocument();
  expect(screen.queryByText(NOT_CONNECTED)).not.toBeInTheDocument();
});

test("PAGE-10: a failed run says why, and can be tried again", async () => {
  const why = "Stockfish stopped working before it finished looking at your game";
  const server = serverGives(games, reply(500, { error: `${why}.` }), reviewed(mistake(2)));

  await runFirstGame();
  expect(await screen.findByRole("alert")).toHaveTextContent(why);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText(NOT_CONNECTED)).toBeInTheDocument();
  expect(server).toHaveBeenLastCalledWith(`/api/games/${LOST.id}/review`, { method: "POST" });
});

test.each([
  ["a failed run", reply(500, { error: "Stockfish stopped working." })],
  ["one with no mistakes", reviewed()],
])("PAGE-10: after %s, another game can be chosen", async (_, answer) => {
  serverGives(games, answer);

  await runFirstGame();
  await userEvent.click(await screen.findByRole("button", { name: "Choose another game" }));

  expect(await screen.findAllByRole("listitem")).toHaveLength(2);
});

test("PAGE-10: when the coach has stopped, the page says so", async () => {
  serverGives(games, () => Promise.reject(new TypeError("Failed to fetch")));

  await runFirstGame();

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("The coach isn't answering");
  expect(alert).toHaveTextContent("Check that it's still running, then try again.");
});

test("PAGE-10: when the game isn't loaded any more, a backup can be loaded again", async () => {
  const error = "That game isn't loaded any more. Load your backup again.";
  serverGives(games, reply(404, { error }), games);

  await runFirstGame();
  await screen.findByRole("alert");
  await choose();

  expect(await screen.findAllByRole("button", { name: "Coach me" })).toHaveLength(2);
});

test.each([
  ["the mistakes", reviewed(mistake(2))],
  ["a game with no mistakes", reviewed()],
  ["a failed run", reply(500, { error: "Stockfish stopped working." })],
])("PAGE-04: from %s, the menu leads to the games and another backup", async (_, answer) => {
  serverGives(games, answer);

  await runFirstGame();

  const menu = within(await screen.findByRole("navigation"));
  expect(menu.getByLabelText("Load a different backup")).toBeInTheDocument();
  await userEvent.click(menu.getByRole("button", { name: "Your games" }));
  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
});

test("PAGE-04: the menu marks the list of games as the current screen", async () => {
  serverGives(games, reviewed(mistake(2)));

  await runFirstGame();
  const link = await screen.findByRole("button", { name: "Your games" });
  expect(link).not.toHaveAttribute("aria-current");
  await userEvent.click(link);

  expect(screen.getByRole("button", { name: "Your games" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("PAGE-05, PAGE-14: before a backup is loaded, and during a run, the menu has only the credits", async () => {
  serverGives(games, never);
  const onlyCredits = () => {
    const menu = within(screen.getByRole("navigation"));
    expect(menu.getByRole("link", { name: /^Credits and licenses/ })).toBeInTheDocument();
    expect(menu.queryByRole("button")).not.toBeInTheDocument();
    expect(menu.queryByLabelText("Load a different backup")).not.toBeInTheDocument();
  };
  render(<App />);
  onlyCredits();

  await choose();
  await userEvent.click((await screen.findAllByRole("button", { name: "Coach me" }))[0]!);

  expect(screen.getByRole("status")).toHaveTextContent("Finding your biggest mistakes");
  onlyCredits();
});

/** Read out when it changes. */
const count = () => document.querySelector(".games [aria-live=polite]");
const pick = (filter: string, choice: string) =>
  userEvent.selectOptions(screen.getByLabelText(filter), choice);

test.each([
  ["Result", "Lost", "Lost by checkmate"],
  ["Result", "Draw", "Draw by repetition"],
  ["Difficulty", "Warm-up", "Draw by repetition"],
  ["Color", "White", "Lost by checkmate"],
])("PAGE-03: games can be filtered by %s: %s", async (filter, choice, shown) => {
  serverGives(games);
  render(<App />);
  await choose();
  await heading("Which game do you want to look at?");

  await pick(filter, choice);

  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByRole("listitem")).toHaveTextContent(shown);
  expect(count()).toHaveTextContent("1 of 2 games in spar-backup-2026-12-20.json");
});

test("PAGE-03: filters work together, and can be cleared", async () => {
  serverGives(games);
  render(<App />);
  await choose();
  await heading("Which game do you want to look at?");
  expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();

  await pick("Result", "Lost");
  await pick("Color", "Black");
  expect(count()).toHaveTextContent("No games match these filters.");
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  // The button is gone, so focus goes to where the filters start (A11Y-02).
  expect(screen.getByLabelText("Result")).toHaveFocus();
});

test("PAGE-03: filters are kept while looking at a game, and cleared by a new backup", async () => {
  serverGives(games, reviewed(mistake(2)), games);
  render(<App />);
  await choose();
  await heading("Which game do you want to look at?");
  await pick("Result", "Lost");

  await userEvent.click(screen.getByRole("button", { name: "Coach me" }));
  await userEvent.click(await screen.findByRole("button", { name: "Your games" }));
  expect(screen.getByLabelText("Result")).toHaveValue("Lost");

  await choose();
  expect(await screen.findByLabelText("Result")).toHaveValue("");
});

/** Drags something over the page and drops it. Returns whether the page took it. */
function drop(files: File[], types = ["Files"], isDirectory = false) {
  const items = files.map(() => ({ kind: "file", webkitGetAsEntry: () => ({ isDirectory }) }));
  const dataTransfer = { files, types, items };
  fireEvent.dragOver(document.body, { dataTransfer });
  const event = createEvent.drop(document.body, { dataTransfer });
  fireEvent(document.body, event);
  return event.defaultPrevented;
}

test("PAGE-01: a backup can be dropped anywhere on the page", async () => {
  const server = serverGives(games);
  render(<App />);
  expect(screen.getByText("Drop your backup here")).toBeInTheDocument();

  expect(drop([FILE])).toBe(true);

  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
  expect(server).toHaveBeenCalledExactlyOnceWith("/api/backup", { method: "POST", body: FILE });
});

test("PAGE-01: a file dropped while it's working is ignored, and doesn't replace the page", async () => {
  const server = serverGives(games, never);
  await runFirstGame();

  // Taken, or else the browser would leave the page to open the file.
  expect(drop([FILE])).toBe(true);

  expect(server).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("status")).toHaveTextContent("Finding your biggest mistakes");
});

test("PAGE-01, BACKUP-02: a dropped folder is refused, and isn't sent to the server", async () => {
  const server = serverGives(games);
  render(<App />);
  await choose();
  await heading("Which game do you want to look at?");
  server.mockClear();

  drop([new File([], "backups")], ["Files"], true);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("That's a folder, not a Spar backup");
  expect(alert).toHaveTextContent("Open it and drag the backup file itself, or choose it here.");
  expect(server).not.toHaveBeenCalled();
  // The screen stays as it was.
  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
});

test("PAGE-01: a link dropped in place of a file isn't opened, and the page says why", async () => {
  const server = serverGives(games);
  render(<App />);

  expect(drop([], ["text/uri-list"])).toBe(true);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("That's a link, not the file itself");
  expect(alert).toHaveTextContent("Drag the file from Finder or File Explorer, or choose it here.");
  expect(server).not.toHaveBeenCalled();
  // The screen stays as it was.
  expect(screen.getByText("Drop your backup here")).toBeInTheDocument();
  expect(document.title).toBe("Spar Coach");

  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("main")).toHaveFocus();
});

test("PAGE-01: the message about a link goes away when a backup is loaded", async () => {
  serverGives(games);
  render(<App />);
  drop([], ["text/uri-list"]);
  expect(await screen.findByRole("alert")).toBeInTheDocument();

  drop([FILE]);

  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("PAGE-01: the message about a folder goes away on another screen", async () => {
  serverGives(games, reviewed(mistake(2)));
  render(<App />);
  await choose();
  await heading("Which game do you want to look at?");
  const dropFolder = async () => {
    drop([new File([], "backups")], ["Files"], true);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  };

  await dropFolder();
  await userEvent.click(screen.getAllByRole("button", { name: "Coach me" })[0]!);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  await screen.findByRole("button", { name: "Review again" });
  await dropFolder();
  await userEvent.click(screen.getByRole("button", { name: "Your games" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  await dropFolder();
  await userEvent.click(screen.getByRole("button", { name: "See review" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("PAGE-01: a link is still taken after something dragged has left the page", async () => {
  serverGives(games);
  render(<App />);

  // Its `dragend` isn't heard, as it's gone by then.
  fireEvent.dragStart(screen.getByText("Drop your backup here"));
  await choose();
  await heading("Which game do you want to look at?");

  expect(drop([], ["text/uri-list"])).toBe(true);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
});

test("PAGE-01: dragging one of the page's own links is left to the browser", () => {
  serverGives();
  render(<App />);
  const link = screen.getByRole("link", { name: /Credits/ });

  fireEvent.dragStart(link);
  expect(drop([], ["text/uri-list"])).toBe(false);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  fireEvent.dragEnd(link);
  expect(drop([], ["text/uri-list"])).toBe(true);
});

test("PAGE-01: dropping anything but a file or a link is left to the browser", () => {
  const server = serverGives();
  render(<App />);

  expect(drop([], ["text/plain"])).toBe(false);

  expect(server).not.toHaveBeenCalled();
});

test("PAGE-01: the page shows when a file is over it", () => {
  serverGives();
  render(<App />);
  const area = screen.getByText("Drop your backup here").parentElement;
  const dataTransfer = { files: [], types: ["Files"] };

  fireEvent.dragOver(document.body, { dataTransfer });
  expect(area).toHaveAttribute("data-over");

  // Between two parts of the page, and then out of the window.
  const leave = (relatedTarget: Element | null) =>
    // jsdom's drag events leave out where the pointer went.
    fireEvent(document.body, new MouseEvent("dragleave", { bubbles: true, relatedTarget }));
  leave(area);
  expect(area).toHaveAttribute("data-over");
  leave(null);
  expect(area).not.toHaveAttribute("data-over");
});

test("A11Y-08: each screen has its own page title", async () => {
  serverGives(
    reply(400, { error: "That file isn't a Spar backup." }),
    games,
    reply(500, { error: "Stockfish stopped working." }),
    reviewed(mistake(2)),
  );
  const title = (name: string) => waitFor(() => expect(document.title).toBe(name));
  render(<App />);
  await title("Spar Coach");
  await choose();
  await title("Backup not loaded · Spar Coach");
  await choose();
  await title("Your games · Spar Coach");
  await userEvent.click(screen.getAllByRole("button", { name: "Coach me" })[0]!);
  await title("Game not finished · Spar Coach");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await title("Your biggest mistakes · Spar Coach");
});

test("A11Y-02, A11Y-03: focus moves to each new screen, which a screen reader names", async () => {
  serverGives(games, reviewed(mistake(2)));
  render(<App />);
  expect(screen.getByRole("main")).not.toHaveFocus();

  await choose();
  await heading("Which game do you want to look at?");
  expect(screen.getByRole("main", { name: "Your games" })).toHaveFocus();

  await userEvent.click(screen.getAllByRole("button", { name: "Coach me" })[0]!);
  await heading("Your biggest mistake");
  expect(screen.getByRole("main", { name: "Your biggest mistakes" })).toHaveFocus();
});

test("PAGE-14: credits open in a new tab, so that the loaded games aren't lost", () => {
  render(<App />);

  const link = screen.getByRole("link", { name: "Credits and licenses (opens in a new tab)" });
  expect(link).toHaveAttribute("href", "/credits.html");
  expect(link).toHaveAttribute("target", "_blank");
});

const gamesWithReview = (...mistakes: Mistake[]) =>
  reply(200, { games: [LOST, DRAWN], reviews: [review(...mistakes)] });

test("SAVE-02: a game with a saved review is marked, and opens at once without a run", async () => {
  const server = serverGives(gamesWithReview(mistake(2)));
  render(<App />);
  await choose();

  await heading("Which game do you want to look at?");
  const [first, second] = screen.getAllByRole("listitem");
  expect(first).toHaveTextContent("Reviewed");
  expect(second).not.toHaveTextContent("Reviewed");
  expect(within(second!).getByRole("button", { name: "Coach me" })).toBeInTheDocument();
  await userEvent.click(within(first!).getByRole("button", { name: "See review" }));

  expect(await heading("Your biggest mistake")).toBeInTheDocument();
  expect(server).toHaveBeenCalledTimes(1);
});

test("SAVE-02: a game is marked as soon as it's been reviewed", async () => {
  serverGives(games, reviewed(mistake(2)));

  await runFirstGame();
  await userEvent.click(await screen.findByRole("button", { name: "Your games" }));
  await userEvent.click(screen.getByRole("button", { name: "See review" }));

  expect(await heading("Your biggest mistake")).toBeInTheDocument();
});

test.each([
  ["mistakes", [mistake(2)]],
  ["no mistakes", []],
])("SAVE-03: a review with %s shows its date and what found them", async (_, mistakes) => {
  serverGives(gamesWithReview(...mistakes));
  render(<App />);
  await choose();
  await userEvent.click(await screen.findByRole("button", { name: "See review" }));

  expect(screen.getByText("Reviewed Dec 21, 2026 with Stockfish")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review again" })).toBeInTheDocument();
});

test("SAVE-04: 'Review again' runs the coach again, and the new review replaces the old one", async () => {
  const server = serverGives(gamesWithReview(), reviewed(mistake(2)));
  render(<App />);
  await choose();
  await userEvent.click(await screen.findByRole("button", { name: "See review" }));
  await heading("Stockfish found no mistakes in this game");

  await userEvent.click(screen.getByRole("button", { name: "Review again" }));

  expect(await heading("Your biggest mistake")).toBeInTheDocument();
  expect(server).toHaveBeenLastCalledWith(`/api/games/${LOST.id}/review`, { method: "POST" });
  await userEvent.click(screen.getByRole("button", { name: "Your games" }));
  await userEvent.click(screen.getByRole("button", { name: "See review" }));
  expect(await heading("Your biggest mistake")).toBeInTheDocument();
});

test("SAVE-05: if reviewing again fails, the earlier review can still be opened", async () => {
  serverGives(gamesWithReview(mistake(2)), reply(500, { error: "Stockfish stopped working." }));
  render(<App />);
  await choose();
  await userEvent.click(await screen.findByRole("button", { name: "See review" }));
  await userEvent.click(screen.getByRole("button", { name: "Review again" }));

  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("button", { name: "Choose another game" }));
  await userEvent.click(screen.getByRole("button", { name: "See review" }));

  expect(await heading("Your biggest mistake")).toBeInTheDocument();
});

test("SAVE-01: a review that couldn't be saved says so, and its game isn't marked", async () => {
  serverGives(games, reply(200, { review: review(mistake(2)), isSaved: false }));

  await runFirstGame();

  expect(await screen.findByText(/This review couldn't be saved/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Your games" }));
  expect(screen.queryByText("Reviewed")).not.toBeInTheDocument();
});

/** The model's explanation of one mistake. */
const explain = (moveNumber: number): Moment => {
  const { played, best, timeLeftMs } = mistake(moveNumber);
  return {
    ...{ moveNumber, played, better: best, timeLeftMs },
    whyMistake: `Why ${moveNumber} was a mistake.`,
    whyBetter: "It opens the center.",
    howToImprove: "Look at the king first.",
  };
};
const EXPLAINED = {
  ...review(mistake(1), mistake(2)),
  explained: { model: "google/gemma-4-e4b", moments: [explain(2)], leftOut: 0 },
};
const PROBLEM =
  "The AI model ran out of time. The explanations are missing, but Stockfish still found your biggest mistakes and a better move for each.";

async function openSaved(saved: SavedReview) {
  const server = serverGives(reply(200, { games: [LOST, DRAWN], reviews: [saved] }));
  render(<App />);
  await choose();
  await userEvent.click(await screen.findByRole("button", { name: "See review" }));
  return server;
}

test("PAGE-06, PAGE-07, PAGE-09: with a model, the review opens with every mistake and the explanations", async () => {
  serverGives(games, reply(200, { review: EXPLAINED, isSaved: true }));

  await runFirstGame();

  expect(await heading("Your two biggest mistakes")).toBeInTheDocument();
  // The one that's explained is open, though it isn't the first mistake.
  expect(screen.getByText("Why 2 was a mistake.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Move 1:/ })).toBeInTheDocument();
  expect(document.body).toHaveTextContent(
    "The explanations are written by an AI model and can be wrong.",
  );
  expect(document.body).not.toHaveTextContent("isn't connected yet");
  expect(document.body).not.toHaveTextContent("left out");
});

test("SAVE-02, SAVE-03: a saved review opens with its explanations and the model's name", async () => {
  await openSaved(EXPLAINED);

  expect(screen.getByText("Why 2 was a mistake.")).toBeInTheDocument();
  expect(screen.getByText("Reviewed Dec 21, 2026 with gemma-4-e4b")).toBeInTheDocument();
});

test("PAGE-11, PAGE-12: without explanations, the mistakes are shown with the reason", async () => {
  await openSaved({ ...review(mistake(1), mistake(2)), problem: PROBLEM });

  expect(screen.getByText(PROBLEM)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Your two biggest mistakes" })).toBeInTheDocument();
  expect(screen.getByText("Reviewed Dec 21, 2026 with Stockfish")).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("isn't connected yet");
  expect(document.body).not.toHaveTextContent("can be wrong");
});

test.each([
  [1, "One explanation was left out, because it didn't pass the checks."],
  [2, "2 explanations were left out, because they didn't pass the checks."],
])("CHECK-05: the player is told that %i didn't pass", async (leftOut, text) => {
  await openSaved({ ...EXPLAINED, explained: { ...EXPLAINED.explained, leftOut } });

  expect(screen.getByText(text)).toBeInTheDocument();
});

test("SAVE-04: if a new review isn't saved, the page says that the earlier one is kept", async () => {
  const server = await openSaved(EXPLAINED);
  const worse = { ...review(mistake(1), mistake(2)), problem: PROBLEM };
  server.mockImplementationOnce(reply(200, { review: worse, isSaved: false }));

  await userEvent.click(screen.getByRole("button", { name: "Review again" }));

  expect(
    await screen.findByText(/isn't saved, and your earlier review is kept/),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Your games" }));
  await userEvent.click(screen.getByRole("button", { name: "See review" }));
  expect(await screen.findByText("Why 2 was a mistake.")).toBeInTheDocument();
});

const MODEL = "google/gemma-4-e4b";
async function openGames() {
  serverGives(games, never);
  render(<App />);
  await choose();
  await heading("Which game do you want to look at?");
}

test("PAGE-02: with no model set, the games don't mention one", async () => {
  await openGames();

  expect(document.body).not.toHaveTextContent("AI coach");
});

test("PAGE-02: a model that can be reached is named above the games", async () => {
  coachIs({ name: MODEL });
  await openGames();

  expect(screen.getByText("AI coach: gemma-4-e4b, connected")).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("will be sent");
});

test.each([
  [
    { name: MODEL, problem: "It can't be reached." },
    "gemma-4-e4b, not connected. It can't be reached.",
  ],
  [
    { problem: "MODEL_NAME is missing from .env." },
    "not connected. MODEL_NAME is missing from .env.",
  ],
])("PAGE-02, MODEL-01: if something is wrong, the page says what", async (status, text) => {
  coachIs(status);
  await openGames();

  expect(
    screen.getByText(`AI coach: ${text} You can still see the mistakes Stockfish finds.`),
  ).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Coach me" })).toHaveLength(2);
});

test("PAGE-02: the model is checked again on the way back to the games", async () => {
  coachIs({ name: MODEL, problem: "It can't be reached." });
  await openSaved(EXPLAINED);
  coachIs({ name: MODEL });

  await userEvent.click(screen.getByRole("button", { name: "Your games" }));

  expect(await screen.findByText("AI coach: gemma-4-e4b, connected")).toBeInTheDocument();
});

test("PAGE-02: if that check fails, the games are still shown", async () => {
  await openSaved(EXPLAINED);
  aboutCoach.mockRejectedValue(new TypeError("Failed to fetch"));

  await userEvent.click(screen.getByRole("button", { name: "Your games" }));

  expect(await heading("Which game do you want to look at?")).toBeInTheDocument();
});

test("PRIVATE-04: if the model is on another computer, the page says so before a game is chosen", async () => {
  coachIs({ name: MODEL, sentTo: "api.model.test" });
  await openGames();

  expect(
    screen.getByText(
      "The game you choose will be sent to api.model.test. Nothing else in your backup is sent.",
    ),
  ).toBeInTheDocument();
});

test("PRIVATE-04: the first screen doesn't promise more than it can", () => {
  serverGives();
  render(<App />);

  expect(document.body).toHaveTextContent(
    "Your games stay on this computer, unless you connect an AI model that runs somewhere else.",
  );
});

test("PAGE-05: with a model, the page says that it can take longer", async () => {
  coachIs({ name: MODEL });
  await openGames();

  await userEvent.click(screen.getAllByRole("button", { name: "Coach me" })[0]!);

  expect(screen.getByRole("status")).toHaveTextContent("This can take up to a minute.");
  expect(screen.getByRole("status")).toHaveTextContent(
    "Finding and explaining your biggest mistakes",
  );
});

test("PAGE-13: a review from before a model was connected says how to get explanations", async () => {
  coachIs({ name: MODEL });
  await openSaved(review(mistake(1), mistake(2)));

  expect(
    screen.getByText(
      'This review was made without the AI coach. Choose "Review again" to get explanations.',
    ),
  ).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("isn't connected yet");
});
