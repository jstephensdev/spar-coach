import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { MAX_BACKUP_BYTES, type FinishedGame } from "../../../src/core/backup";
import { startEngine } from "../../../src/core/engineProcess";
import type { Model, Reply } from "../../../src/core/model";
import { createStockfish, type Stockfish } from "../../../src/core/stockfish";
import { createStockfishPool } from "../../../src/core/stockfishPool";
import type { Connection } from "../../../src/server/connection";
import type { SavedReview } from "../../../src/server/reviews";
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

/** A new folder for reviews, which isn't there until one is saved. */
let folders = 0;
const newFolder = () => join(folder, `reviews-${++folders}`);

/** Starts the server on a free port, and gives its address. */
const COACH = {
  name: "some/model",
  findProblem: async (): Promise<string | undefined> => undefined,
};

async function start(
  startStockfish: () => Stockfish = () => fakeStockfish().stockfish,
  reviews = newFolder(),
  model?: Model,
  connection: Connection = model ? { coach: { ...COACH, model } } : {},
) {
  const server = createServer(startStockfish, PAGE, reviews, connection);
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
const review = (address: string, game: string) => post(`${address}/api/games/${game}/review`);
type Reviewed = { review: SavedReview; isSaved: boolean };
/** The saved reviews that are given with a backup. */
const savedFor = async (address: string, ...games: object[]) =>
  ((await (await load(address, ...games)).json()) as { reviews: SavedReview[] }).reviews;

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
  expect(await response.json()).toEqual({ games: [], reviews: [] });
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

  expect((await review(address, id(1))).status).toBe(200);
});

test("PAGE-11: a chosen game's mistakes are given in the order they were played", async () => {
  // The second mistake is the biggest, so the mistake finder lists it first.
  const { stockfish, quit } = fakeStockfish({ 4: 300, 12: 500 });
  const address = await start(() => stockfish);
  await load(address, GAME);

  const response = await review(address, id(1));

  expect(response.status).toBe(200);
  const { review: given } = (await response.json()) as Reviewed;
  expect(given.mistakes).toMatchObject([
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

  const response = await review(address, id(1));

  expect(response.status).toBe(200);
  expect(((await response.json()) as Reviewed).review.mistakes).toEqual([]);
});

test("PAGE-10: a game that isn't loaded, such as after a restart, says what to do", async () => {
  const address = await start();
  await load(address, GAME);
  // Loading another backup replaces the first.
  await load(address, { ...GAME, id: id(2) });

  const response = await review(address, id(1));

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

  const response = await review(address, id(1));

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

  const failed = await review(address, id(1));

  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual(STOCKFISH_FAILED);
  expect((await review(address, id(1))).status).toBe(200);
});

test("PAGE-10: closing the page during a run stops Stockfish", async () => {
  const { stockfish, quit } = fakeStockfish();
  const bestLines = vi.fn(() => new Promise<never>(() => {}));
  const address = await start(() => ({ ...stockfish, bestLines }));
  await load(address, GAME);
  const page = new AbortController();

  const run = fetch(`${address}/api/games/${id(1)}/review`, {
    method: "POST",
    signal: page.signal,
  });
  await vi.waitFor(() => expect(bestLines).toHaveBeenCalled());
  expect(quit).not.toHaveBeenCalled();
  page.abort();

  await expect(run).rejects.toThrow();
  await vi.waitFor(() => expect(quit).toHaveBeenCalled());
});

test("SAVE-01: a review is saved under the game's ID, and found again after a restart, in a newer backup", async () => {
  const reviews = newFolder();
  const { stockfish } = fakeStockfish({ 4: 300 });
  const first = await start(() => stockfish, reviews);
  expect(await savedFor(first, GAME)).toEqual([]);
  const before = Date.now();

  const given = (await (await review(first, id(1))).json()) as Reviewed;

  expect(given.isSaved).toBe(true);
  expect(given.review).toMatchObject({ gameId: id(1), mistakes: [{ moveNumber: 3 }] });
  expect(given.review.reviewedAt).toBeGreaterThanOrEqual(before);
  expect(readdirSync(reviews)).toEqual([`${id(1)}.json`]);
  const restarted = await start(undefined, reviews);
  expect(await savedFor(restarted, { ...GAME, id: id(2) }, GAME)).toEqual([given.review]);
});

test("SAVE-01: a review of a game that isn't in the backup isn't given", async () => {
  const address = await start();
  await load(address, GAME);
  await review(address, id(1));

  expect(await savedFor(address, { ...GAME, id: id(2) })).toEqual([]);
});

test("SAVE-04: reviewing again replaces the saved review", async () => {
  const scores: Record<number, number> = {};
  const address = await start(() => fakeStockfish(scores).stockfish);
  await load(address, GAME);
  await review(address, id(1));

  scores[4] = 300;
  await review(address, id(1));

  expect(await savedFor(address, GAME)).toMatchObject([{ mistakes: [{ moveNumber: 3 }] }]);
});

test("SAVE-05: a run that fails isn't saved, and the earlier review is kept", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let fails = true;
  const address = await start(() => {
    if (fails) throw new Error("Stockfish couldn't be started");
    return fakeStockfish({ 4: 300 }).stockfish;
  });
  await load(address, GAME);

  await review(address, id(1));
  expect(await savedFor(address, GAME)).toEqual([]);

  fails = false;
  const { review: earlier } = (await (await review(address, id(1))).json()) as Reviewed;
  fails = true;
  expect((await review(address, id(1))).status).toBe(500);
  expect(await savedFor(address, GAME)).toEqual([earlier]);
});

test("SAVE-01: a review that can't be saved is still given, saying that it isn't saved", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const { stockfish } = fakeStockfish({ 4: 300 });
  // A file is where the folder should be.
  const address = await start(() => stockfish, join(folder, "secret.html"));
  await load(address, GAME);

  const response = await review(address, id(1));

  expect(response.status).toBe(200);
  const given = (await response.json()) as Reviewed;
  expect(given).toMatchObject({ isSaved: false, review: { mistakes: [{ moveNumber: 3 }] } });
  expect(logged).toHaveBeenCalled();
});

/** Saves the model's explanation of one mistake. */
const save = (move_number: number) => ({
  id: `move-${move_number}`,
  name: "save_explanation",
  arguments: JSON.stringify({
    move_number,
    why_mistake: `Why ${move_number} was a mistake.`,
    why_better: "Why it's better.",
    how_to_improve: "What to do next time.",
  }),
});
const SAVES_BOTH: Reply = { content: "", toolCalls: [save(7), save(3)] };
const FINISHES: Reply = { content: "I'm done.", toolCalls: [] };
/** Explains both of `GAME`'s mistakes, and finishes once it's told that they're saved. */
const EXPLAINS: Model = {
  chat: async (messages) => (messages.at(-1)!.role === "tool" ? FINISHES : SAVES_BOTH),
};
const FAILS: Model = { chat: () => Promise.reject(new Error("It stopped")) };
const twoMistakes = () => fakeStockfish({ 4: 300, 12: 500 }).stockfish;

const reviewed = async (address: string) =>
  (await (await review(address, id(1))).json()) as Reviewed;

test("PAGE-06, PAGE-07: with a model, the mistakes and the explanations come together", async () => {
  const address = await start(twoMistakes, undefined, EXPLAINS);
  await load(address, GAME);

  expect(await reviewed(address)).toMatchObject({
    isSaved: true,
    review: {
      mistakes: [{ moveNumber: 3 }, { moveNumber: 7 }],
      explained: {
        model: "some/model",
        leftOut: 0,
        moments: [{ moveNumber: 3, whyMistake: "Why 3 was a mistake." }, { moveNumber: 7 }],
      },
    },
  });
});

test("SAVE-01, SAVE-03: explanations are saved with the model's name, and found again", async () => {
  const reviews = newFolder();
  const address = await start(twoMistakes, reviews, EXPLAINS);
  await load(address, GAME);

  const last = await reviewed(address);

  expect(last.review.explained?.moments).toHaveLength(2);
  expect(await savedFor(await start(undefined, reviews), GAME)).toEqual([last.review]);
});

test("PAGE-11, PAGE-12, SAVE-01: if the model fails, the mistakes are given and saved with the reason", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const address = await start(twoMistakes, undefined, FAILS);
  await load(address, GAME);

  const last = await reviewed(address);

  expect(last).toMatchObject({
    isSaved: true,
    review: {
      mistakes: [{ moveNumber: 3 }, { moveNumber: 7 }],
      problem: expect.stringContaining("The AI model stopped before it finished."),
    },
  });
  expect(last.review).not.toHaveProperty("explained");
  expect(await savedFor(address, GAME)).toEqual([last.review]);
});

test("FIND-07: with a model, a game with no mistakes still gives an empty list", async () => {
  const chat = vi.fn(EXPLAINS.chat);
  const address = await start(undefined, undefined, { chat });
  await load(address, GAME);

  const only = await reviewed(address);

  expect(only).toMatchObject({ isSaved: true, review: { mistakes: [] } });
  expect(only).not.toHaveProperty("review.problem");
  expect(chat).not.toHaveBeenCalled();
});

test("FIND-10, PAGE-10: with a model, Stockfish failing still ends the run, saying why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const bestLines = () => Promise.reject(new Error("Stockfish failed"));
  const address = await start(() => ({ ...twoMistakes(), bestLines }), undefined, EXPLAINS);
  await load(address, GAME);

  const response = await review(address, id(1));

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(STOCKFISH_FAILED);
});

test("SAVE-04: a review without explanations doesn't replace one that has them", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const chat = vi.fn(EXPLAINS.chat);
  const address = await start(twoMistakes, undefined, { chat });
  await load(address, GAME);
  const earlier = await reviewed(address);

  chat.mockRejectedValueOnce(new Error("It stopped"));
  const failed = await reviewed(address);
  expect(failed).toMatchObject({ isSaved: false, review: { problem: expect.any(String) } });
  expect(await savedFor(address, GAME)).toEqual([earlier.review]);

  const again = await reviewed(address);
  expect(again).toMatchObject({ isSaved: true });
});

test("SAVE-05: closing the page stops the model and Stockfish, and saves nothing", async () => {
  const { stockfish, quit } = fakeStockfish({ 4: 300, 12: 500 });
  let signal: AbortSignal | undefined;
  const chat: Model["chat"] = (_, options) => {
    signal = options?.signal;
    return new Promise(() => {});
  };
  const address = await start(() => stockfish, undefined, { chat });
  await load(address, GAME);
  const page = new AbortController();

  const run = fetch(`${address}/api/games/${id(1)}/review`, {
    method: "POST",
    signal: page.signal,
  });
  await vi.waitFor(() => expect(signal).toBeDefined());
  expect(signal!.aborted).toBe(false);
  page.abort();

  await expect(run).rejects.toThrow();
  await vi.waitFor(() => expect(signal!.aborted).toBe(true));
  expect(quit).toHaveBeenCalled();
  expect(await savedFor(address, GAME)).toEqual([]);
});

test("PAGE-02, MODEL-03, PRIVATE-04: the page is told about the model, checked each time", async () => {
  const findProblem = vi.fn(COACH.findProblem).mockResolvedValueOnce("It can't be reached.");
  const coach = { ...COACH, model: EXPLAINS, sentTo: "api.model.test", findProblem };
  const address = await start(undefined, undefined, undefined, { coach });
  const ask = async () => (await post(`${address}/api/coach`)).json();

  const about = { name: "some/model", sentTo: "api.model.test" };
  expect(await ask()).toEqual({ ...about, problem: "It can't be reached." });
  expect(await ask()).toEqual(about);
});

test("PRIVATE-05: another website can't have the model checked", async () => {
  const findProblem = vi.fn(COACH.findProblem);
  const coach = { ...COACH, model: EXPLAINS, findProblem };
  const address = await start(undefined, undefined, undefined, { coach });

  // As an image or a link would ask. Browsers don't name the website that a GET is from.
  const got = await fetch(`${address}/api/coach`);
  const posted = await fetch(`${address}/api/coach`, {
    method: "POST",
    headers: { Origin: "https://website.test" },
  });

  expect([got.status, posted.status]).toEqual([404, 403]);
  expect(findProblem).not.toHaveBeenCalled();
});

test.each([
  ["no model is set", {}],
  ["a setting is missing", { problem: "MODEL_NAME is missing from .env." }],
])("MODEL-01: if %s, the page is told, and games can still be reviewed", async (_, connection) => {
  const address = await start(twoMistakes, undefined, undefined, connection);
  await load(address, GAME);

  expect(await (await post(`${address}/api/coach`)).json()).toEqual(connection);
  expect((await reviewed(address)).review.mistakes).toHaveLength(2);
});

/** A made-up review of `GAME`, as it's saved. */
const LINE = { score: { centipawns: 0 }, moves: ["Rh3"] };
const MISTAKE = {
  resultId: "A1",
  moveNumber: 7,
  played: LINE,
  best: LINE,
  timeLeftMs: 1000,
  position: "",
};
const REVIEW = { gameId: id(1), reviewedAt: NOON, mistakes: [MISTAKE] };
const MOMENT = {
  moveNumber: 7,
  played: LINE,
  better: LINE,
  timeLeftMs: 1000,
  whyMistake: "a",
  whyBetter: "b",
  howToImprove: "c",
};
const EXPLAINED = { model: "some/model", moments: [MOMENT], leftOut: 0 };

test.each([
  ["half a file", '{"gameId":'],
  ["nothing in it", "null"],
  ["another game's ID", JSON.stringify({ ...REVIEW, gameId: id(2) })],
  ["no date", JSON.stringify({ ...REVIEW, reviewedAt: undefined })],
  ["no list of mistakes", JSON.stringify({ ...REVIEW, mistakes: undefined })],
  ["an empty mistake", JSON.stringify({ ...REVIEW, mistakes: [null] })],
  [
    "a mistake with no better move",
    JSON.stringify({ ...REVIEW, mistakes: [{ ...MISTAKE, best: { ...LINE, moves: [] } }] }),
  ],
  [
    "a mistake with no score",
    JSON.stringify({ ...REVIEW, mistakes: [{ ...MISTAKE, played: { moves: ["Rh3"] } }] }),
  ],
  ["a reason that isn't text", JSON.stringify({ ...REVIEW, problem: {} })],
  ["empty explanations", JSON.stringify({ ...REVIEW, explained: null })],
  [
    "explanations of nothing",
    JSON.stringify({ ...REVIEW, explained: { ...EXPLAINED, moments: [] } }),
  ],
  [
    "an explanation with a part missing",
    JSON.stringify({
      ...REVIEW,
      explained: { ...EXPLAINED, moments: [{ ...MOMENT, whyBetter: undefined }] },
    }),
  ],
])("SAVE-01: a damaged review, with %s, counts as none until it's replaced", async (_, content) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reviews = newFolder();
  mkdirSync(reviews);
  writeFileSync(join(reviews, `${id(1)}.json`), content);
  const address = await start(undefined, reviews);

  expect(await savedFor(address, GAME)).toEqual([]);

  await review(address, id(1));
  expect(await savedFor(address, GAME)).toHaveLength(1);
});

test.each([
  ["no explanations", REVIEW],
  ["explanations", { ...REVIEW, explained: EXPLAINED }],
  ["a reason for having none", { ...REVIEW, problem: "The AI model ran out of time." }],
])("SAVE-01: a review with %s that isn't damaged is given as it was saved", async (_, saved) => {
  const reviews = newFolder();
  mkdirSync(reviews);
  writeFileSync(join(reviews, `${id(1)}.json`), JSON.stringify(saved));

  expect(await savedFor(await start(undefined, reviews), GAME)).toEqual([saved]);
});

test("PRIVATE-03: a saved review can't be opened as one of the page's files", async () => {
  const reviews = newFolder();
  const address = await start(undefined, reviews);
  await load(address, GAME);
  await review(address, id(1));
  expect(readFileSync(join(reviews, `${id(1)}.json`), "utf8")).toContain(id(1));

  expect((await fetch(`${address}/private/reviews/${id(1)}.json`)).status).toBe(404);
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
  expect((await review(address, id(1))).status).toBe(404);
});

test("PRIVATE-02: anything else isn't found", async () => {
  const address = await start();

  expect((await fetch(`${address}/api/backup`)).status).toBe(404);
  expect((await post(`${address}/private/x`)).status).toBe(404);
});

test("FIND-04: with the real Stockfish, moves are given as people write them", async () => {
  const address = await start(() => createStockfishPool(() => createStockfish(startEngine())));
  await load(address, GAME);

  const response = await review(address, id(1));

  const { mistakes } = ((await response.json()) as Reviewed).review;
  expect(mistakes.map((mistake) => mistake.played.moves[0])).toContain("Qxe5+");
  const moves = mistakes.flatMap(({ played, best }) => [...played.moves, ...best.moves]);
  // Such as "g1f3" or "e7e8q", which only Stockfish uses.
  expect(moves.filter((move) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))).toEqual([]);
}, 20_000);
