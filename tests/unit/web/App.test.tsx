import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { FinishedGame } from "../../../src/core/backup";
import type { Mistake } from "../../../src/core/mistakeFinder";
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
  played: { score: { centipawns: -120 }, moves: ["f3", "e5"] },
  best: { score: { centipawns: 35 }, moves: ["Nf3", "d5"] },
  timeLeftMs: 900_000,
  position: "Your pieces (White): king e1.",
  ...changes,
});

const NOT_CONNECTED =
  "The AI coach isn't connected yet. These are the mistakes Stockfish found, with a better move for each.";

const reply = (status: number, body: object) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const never = () => new Promise<Response>(() => {});

/** Stands in for the server, which gives these answers in order. */
function serverGives(...answers: (() => Promise<Response>)[]) {
  const server = vi.fn<typeof fetch>();
  for (const answer of answers) server.mockImplementationOnce(answer);
  vi.stubGlobal("fetch", server);
  return server;
}

const FILE = new File(["{}"], "spar-backup-2026-12-20.json", { type: "application/json" });
const PICKER = /^(Choose a backup|Choose another file|Load a different backup)$/;
const choose = () => userEvent.upload(screen.getAllByLabelText(PICKER)[0]!, FILE);
const games = reply(200, { games: [LOST, DRAWN] });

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
  serverGives(reply(200, { games: [LOST, older] }));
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
  serverGives(reply(200, { games: [] }));
  render(<App />);

  await choose();

  expect(await heading("No finished games in this backup")).toBeInTheDocument();
  expect(screen.getByLabelText("Load a different backup")).toBeInTheDocument();
});

test("PAGE-04, PAGE-05: a game's button starts the run, and the current step is shown", async () => {
  const server = serverGives(games, never);

  await runFirstGame();

  expect(server).toHaveBeenLastCalledWith(`/api/games/${LOST.id}/mistakes`, { method: "POST" });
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

test("PAGE-06, PAGE-11, PAGE-13: the mistakes open by themselves, with both moves and scores", async () => {
  const mated = mistake(9, {
    played: { score: { mateIn: 1, winner: "b" }, moves: ["g4", "Qh4#"] },
    best: { score: { mateIn: 3, winner: "w" }, moves: ["Qh5", "a6", "Qe5", "a5", "Qe8#"] },
    timeLeftMs: 52_000,
  });
  serverGives(games, reply(200, { mistakes: [mistake(2), mated] }));

  await runFirstGame();

  await heading("Your two biggest mistakes");
  const items = screen.getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(within(items[0]!).getByRole("heading")).toHaveTextContent("Move 2: Nf3 was better");
  expect(items[0]).toHaveTextContent("15:00 left");
  expect(items[0]).toHaveTextContent("You played f3 -1.2 Then e5");
  expect(items[0]).toHaveTextContent("Better Nf3 +0.4 Then d5");
  expect(items[1]).toHaveTextContent("0:52 left");
  expect(items[1]).toHaveTextContent("You played g4 the bot mates in 1 Then Qh4#");
  // Only the next three moves, to keep it short.
  expect(items[1]).toHaveTextContent(/Better Qh5 you mate in 3 Then a6 Qe5 a5$/);
  expect(screen.getByText(NOT_CONNECTED)).toBeInTheDocument();
});

test("PAGE-11: one mistake is a mistake, not mistakes", async () => {
  serverGives(games, reply(200, { mistakes: [mistake(2)] }));

  await runFirstGame();

  expect(await heading("Your biggest mistake")).toBeInTheDocument();
});

test("PAGE-12, PAGE-13: no model was asked, so nothing says that one failed", async () => {
  serverGives(games, reply(200, { mistakes: [mistake(2)] }));

  await runFirstGame();

  await screen.findByText(NOT_CONNECTED);
  expect(document.body).not.toHaveTextContent("The AI model");
});

test("FIND-07: a game with no mistakes says so, and how it ended", async () => {
  serverGives(games, reply(200, { mistakes: [] }));

  await runFirstGame();

  expect(await heading("Stockfish found no mistakes in this game")).toBeInTheDocument();
  expect(screen.getByText("You lost by checkmate.")).toBeInTheDocument();
  expect(screen.queryByText(NOT_CONNECTED)).not.toBeInTheDocument();
});

test("PAGE-10: a failed run says why, and can be tried again", async () => {
  const why = "Stockfish stopped working before it finished looking at your game";
  const server = serverGives(
    games,
    reply(500, { error: `${why}.` }),
    reply(200, { mistakes: [mistake(2)] }),
  );

  await runFirstGame();
  expect(await screen.findByRole("alert")).toHaveTextContent(why);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText(NOT_CONNECTED)).toBeInTheDocument();
  expect(server).toHaveBeenLastCalledWith(`/api/games/${LOST.id}/mistakes`, { method: "POST" });
});

test.each([
  ["a failed run", reply(500, { error: "Stockfish stopped working." })],
  ["one with no mistakes", reply(200, { mistakes: [] })],
])("PAGE-10: after %s, another game can be chosen", async (_, answer) => {
  serverGives(games, answer);

  await runFirstGame();
  await userEvent.click(await screen.findByRole("button", { name: "Choose another game" }));

  expect(await screen.findAllByRole("button", { name: "Coach me" })).toHaveLength(2);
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
  ["the mistakes", reply(200, { mistakes: [mistake(2)] })],
  ["a game with no mistakes", reply(200, { mistakes: [] })],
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
  serverGives(games, reply(200, { mistakes: [mistake(2)] }));

  await runFirstGame();
  const link = await screen.findByRole("button", { name: "Your games" });
  expect(link).not.toHaveAttribute("aria-current");
  await userEvent.click(link);

  expect(screen.getByRole("button", { name: "Your games" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("PAGE-05: there's no menu before a backup is loaded, or during a run", async () => {
  serverGives(games, never);
  render(<App />);
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();

  await choose();
  await userEvent.click((await screen.findAllByRole("button", { name: "Coach me" }))[0]!);

  expect(screen.getByRole("status")).toHaveTextContent("Finding your biggest mistakes");
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
});
