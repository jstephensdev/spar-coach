import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { MAX_BACKUP_BYTES, type FinishedGame } from "../../../src/core/backup";
import { startEngine } from "../../../src/core/engineProcess";
import type { Mistake } from "../../../src/core/mistakeFinder";
import { createStockfish, type Stockfish } from "../../../src/core/stockfish";
import { createStockfishPool } from "../../../src/core/stockfishPool";
import { createServer } from "../../../src/server/server";

const NOON = Date.UTC(2026, 11, 19, 12);

/** A made-up game ID, in the format Spar creates. */
const id = (last: number) => `00000000-0000-4000-8000-00000000000${last}`;

/** A made-up finished game, as Spar saves it. White gives away a queen, then a rook. */
const GAME = {
  id: id(1),
  startedAt: NOON - 60_000,
  playerColor: "w",
  timeControl: { initialMs: 900_000, incrementMs: 0 },
  pgn: "1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Nxe5 4. d4 Ng6 5. Nf3 d5 6. h4 dxe4 7. Rh3 Bxh3 0-1",
  clockLeftMs: 800_000,
  mode: "spar",
  playerRatingBefore: 1200,
  playerRdBefore: 90,
  botTargetRating: 1200,
  botRating: 1200,
  botRd: 50,
  botPolicyId: "multipv-softmax@1",
  seed: 7,
  status: "finished",
  endedAt: NOON,
  outcome: { kind: "win", winner: "b", reason: "resignation" },
};

const PROFILE = { rating: 1200, rd: 90, volatility: 0.06, gamesPlayed: 12 };

const backup = (...games: object[]) =>
  JSON.stringify({ app: "spar", version: 2, profile: PROFILE, games });

/** Stands in for Stockfish. Before each of White's moves, White is ahead by `scores`, then level. */
function fakeStockfish(scores: Record<number, number> = {}) {
  const quit = vi.fn();
  const stockfish: Stockfish = {
    bestLines: async (moves) => [
      { score: { centipawns: scores[moves.length] ?? 0 }, moves: [moves.length ? "a2a3" : "a2a4"] },
    ],
    scoreMove: async (_, move) => ({ score: { centipawns: 0 }, moves: [move] }),
    isRunning: () => true,
    quit,
  };
  return { stockfish, quit };
}

/** Stands in for the built page, with a file beside it that isn't part of it. */
const folder = mkdtempSync(join(tmpdir(), "coach-"));
const PAGE = join(folder, "web");
mkdirSync(join(PAGE, "assets"), { recursive: true });
writeFileSync(join(PAGE, "index.html"), "<title>The page</title>");
writeFileSync(join(PAGE, "assets", "index-1.js"), "// The script");
writeFileSync(join(PAGE, "assets", "index-1.css"), "/* The style */");
writeFileSync(join(PAGE, "icon.svg"), "<svg />");
writeFileSync(join(PAGE, "license.txt"), "A license");
writeFileSync(join(folder, "secret.html"), "Not for the page");
afterAll(() => rmSync(folder, { recursive: true }));

const closers: (() => void)[] = [];
afterEach(() => {
  closers.splice(0).forEach((close) => close());
  vi.restoreAllMocks();
});

/** Starts the server on a free port, and gives its address. */
async function start(startStockfish: () => Stockfish = () => fakeStockfish().stockfish) {
  const server = createServer(startStockfish, PAGE);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  closers.push(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (url: string, body?: string) => fetch(url, { method: "POST", body });
const load = (address: string, ...games: object[]) =>
  post(`${address}/api/backup`, backup(...games));
const findMistakes = (address: string, game: string) =>
  post(`${address}/api/games/${game}/mistakes`);

test("BACKUP-01: loading a backup gives its finished games, newest first", async () => {
  const address = await start();

  const response = await load(address, GAME, { ...GAME, id: id(2), endedAt: NOON + 1 });

  expect(response.status).toBe(200);
  const { games } = (await response.json()) as { games: FinishedGame[] };
  expect(games.map((game) => game.id)).toEqual([id(2), id(1)]);
  expect(games[1]).toMatchObject({ playerColor: "w", outcome: GAME.outcome, mode: "spar" });
});

test("BACKUP-05: a backup with no finished games gives an empty list", async () => {
  const response = await load(await start());

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ games: [] });
});

test("BACKUP-02: a file that's refused says why", async () => {
  const response = await post(`${await start()}/api/backup`, "1. e4 e5");

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "That file isn't a Spar backup." });
});

test("BACKUP-02: a file over 50 MB is refused, saying why", async () => {
  const response = await post(`${await start()}/api/backup`, "x".repeat(MAX_BACKUP_BYTES + 1));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "That file is too big to be a Spar backup." });
});

test("BACKUP-02: a refused file leaves the last backup loaded", async () => {
  const address = await start();
  await load(address, GAME);

  await post(`${address}/api/backup`, "1. e4 e5");

  expect((await findMistakes(address, id(1))).status).toBe(200);
});

test("PAGE-11: a chosen game's mistakes are given in the order they were played", async () => {
  // The second mistake is the biggest, so the mistake finder lists it first.
  const { stockfish, quit } = fakeStockfish({ 4: 300, 12: 500 });
  const address = await start(() => stockfish);
  await load(address, GAME);

  const response = await findMistakes(address, id(1));

  expect(response.status).toBe(200);
  const { mistakes } = (await response.json()) as { mistakes: Mistake[] };
  expect(mistakes).toMatchObject([
    {
      moveNumber: 3,
      played: { score: { centipawns: 0 }, moves: ["Qxe5+"] },
      best: { score: { centipawns: 300 }, moves: ["a3"] },
    },
    {
      moveNumber: 7,
      played: { score: { centipawns: 0 }, moves: ["Rh3"] },
      best: { score: { centipawns: 500 }, moves: ["a3"] },
    },
  ]);
  await vi.waitFor(() => expect(quit).toHaveBeenCalled());
});

test("FIND-07: a game with no mistakes gives an empty list", async () => {
  const address = await start();
  await load(address, GAME);

  const response = await findMistakes(address, id(1));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ mistakes: [] });
});

test("PAGE-10: a game that isn't loaded, such as after a restart, says what to do", async () => {
  const address = await start();
  await load(address, GAME);
  // Loading another backup replaces the first.
  await load(address, { ...GAME, id: id(2) });

  const response = await findMistakes(address, id(1));

  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({
    error: "That game isn't loaded any more. Load your backup again.",
  });
});

const STOCKFISH_FAILED = {
  error: "Stockfish stopped working before it finished looking at your game.",
};

test("FIND-10, PAGE-10: a search that fails twice ends the run, saying why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { stockfish, quit } = fakeStockfish();
  const bestLines = () => Promise.reject(new Error("Stockfish failed"));
  const address = await start(() => ({ ...stockfish, bestLines }));
  await load(address, GAME);

  const response = await findMistakes(address, id(1));

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(STOCKFISH_FAILED);
  await vi.waitFor(() => expect(quit).toHaveBeenCalled());
});

test("PAGE-10: Stockfish failing to start is explained, and the server keeps going", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const starts = vi.fn(() => fakeStockfish().stockfish);
  starts.mockImplementationOnce(() => {
    throw new Error("Stockfish couldn't be started");
  });
  const address = await start(starts);
  await load(address, GAME);

  const failed = await findMistakes(address, id(1));

  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual(STOCKFISH_FAILED);
  expect((await findMistakes(address, id(1))).status).toBe(200);
});

test("PAGE-10: closing the page during a run stops Stockfish", async () => {
  const { stockfish, quit } = fakeStockfish();
  const bestLines = vi.fn(() => new Promise<never>(() => {}));
  const address = await start(() => ({ ...stockfish, bestLines }));
  await load(address, GAME);
  const page = new AbortController();

  const run = fetch(`${address}/api/games/${id(1)}/mistakes`, {
    method: "POST",
    signal: page.signal,
  });
  await vi.waitFor(() => expect(bestLines).toHaveBeenCalled());
  expect(quit).not.toHaveBeenCalled();
  page.abort();

  await expect(run).rejects.toThrow();
  await vi.waitFor(() => expect(quit).toHaveBeenCalled());
});

test.each([
  ["/", "text/html; charset=utf-8", "<title>The page</title>"],
  ["/assets/index-1.js", "text/javascript; charset=utf-8", "// The script"],
  ["/assets/index-1.css", "text/css; charset=utf-8", "/* The style */"],
  ["/icon.svg", "image/svg+xml", "<svg />"],
  ["/license.txt", "text/plain; charset=utf-8", "A license"],
])("PAGE-01: the browser is given the page's file %s", async (path, type, content) => {
  const response = await fetch(`${await start()}${path}`);

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe(type);
  expect(await response.text()).toBe(content);
});

test("PAGE-01: Docker's health check, which asks for no content, is answered", async () => {
  const response = await fetch(await start(), { method: "HEAD" });

  expect(response.status).toBe(200);
});

test.each(["/../secret.html", "/%2e%2e/secret.html", "/assets", "/missing.js"])(
  "PRIVATE-03: %s isn't part of the page, so it isn't found",
  async (path) => {
    // `fetch` would tidy the path first.
    const sent = request({ port: new URL(await start()).port, host: "127.0.0.1", path });
    sent.end();
    const [response] = await once(sent, "response");
    response.resume();

    expect(response.statusCode).toBe(404);
  },
);

/** Loads a backup with these headers, which `fetch` doesn't allow to be set. Gives the status. */
async function loadWith(address: string, headers: Record<string, string>) {
  const sent = request(`${address}/api/backup`, { method: "POST", headers });
  sent.end(backup(GAME));
  const [response] = await once(sent, "response");
  response.resume();
  return response.statusCode as number;
}

test.each([
  ["localhost, from the coach's page", "localhost:8090", "http://localhost:8090"],
  ["127.0.0.1, from the coach's page", "127.0.0.1:8090", "http://127.0.0.1:8090"],
  ["another port, from the coach's page", "localhost:9000", "http://localhost:9000"],
  ["localhost, not from a page", "localhost:8090", undefined],
])("PRIVATE-05: a request to %s is answered", async (_, host, origin) => {
  const headers = { Host: host, ...(origin && { Origin: origin }) };

  expect(await loadWith(await start(), headers)).toBe(200);
});

test.each([
  ["to another name for this computer", "bad-site.example:8090", "http://bad-site.example:8090"],
  ["to a name that starts like this one", "localhost.bad-site.example", undefined],
  ["sent by another website", "localhost:8090", "https://bad-site.example"],
  ["sent by another app on this computer", "localhost:8090", "http://localhost:3000"],
  ["sent by a page that hides its address", "localhost:8090", "null"],
])("PRIVATE-05: a request %s is refused, and does nothing", async (_, host, origin) => {
  const address = await start();
  const headers = { Host: host, ...(origin && { Origin: origin }) };

  expect(await loadWith(address, headers)).toBe(403);
  expect((await findMistakes(address, id(1))).status).toBe(404);
});

test("PRIVATE-02: anything else isn't found", async () => {
  const address = await start();

  expect((await fetch(`${address}/api/backup`)).status).toBe(404);
  expect((await post(`${address}/private/x`)).status).toBe(404);
});

test("FIND-04: with the real Stockfish, moves are given as people write them", async () => {
  const address = await start(() => createStockfishPool(() => createStockfish(startEngine())));
  await load(address, GAME);

  const response = await findMistakes(address, id(1));

  const { mistakes } = (await response.json()) as { mistakes: Mistake[] };
  expect(mistakes.map((mistake) => mistake.played.moves[0])).toContain("Qxe5+");
  const moves = mistakes.flatMap(({ played, best }) => [...played.moves, ...best.moves]);
  // Such as "g1f3" or "e7e8q", which only Stockfish uses.
  expect(moves.filter((move) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))).toEqual([]);
}, 20_000);
