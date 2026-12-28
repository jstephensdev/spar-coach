import { readdirSync, readFileSync } from "node:fs";
import * as http from "node:http";
import { extname, join, relative } from "node:path";
import { BackupError, MAX_BACKUP_BYTES, readBackup, type FinishedGame } from "../core/backup";
import { findMistakes } from "../core/mistakeFinder";
import { createResults } from "../core/results";
import type { Stockfish } from "../core/stockfish";
import { createReviews, type SavedReview } from "./reviews";

const NOT_LOADED = "That game isn't loaded any more. Load your backup again.";
const STOCKFISH_FAILED = "Stockfish stopped working before it finished looking at your game.";

/**
 * Gives the browser the page, and connects it to the core library. The last backup
 * loaded is kept in memory only. Reviews are saved in `reviewFolder`.
 *
 * - `GET` gives the page's files, from `pageFolder`.
 * - `POST /api/backup`, with the file as the body, gives `{ games, reviews }`: the games
 *   newest first, and any saved reviews of them.
 * - `POST /api/games/<id>/review` finds the game's mistakes and gives `{ review, isSaved }`.
 *
 * Anything that goes wrong gives `{ error }`, in words for the player.
 */
export function createServer(
  startStockfish: () => Stockfish,
  pageFolder: string,
  reviewFolder: string,
): http.Server {
  const page = readPage(pageFolder);
  const reviews = createReviews(reviewFolder);
  let games: FinishedGame[] = [];

  async function loadBackup(request: http.IncomingMessage, response: http.ServerResponse) {
    try {
      games = readBackup(await readBody(request));
    } catch (error) {
      if (!(error instanceof BackupError)) throw error;
      return send(response, 400, { error: error.message });
    }
    const saved = games.map(({ id }) => reviews.find(id)).filter((review) => review !== undefined);
    send(response, 200, { games, reviews: saved });
  }

  async function coach(id: string, response: http.ServerResponse) {
    const game = games.find((loaded) => loaded.id === id);
    if (!game) return send(response, 404, { error: NOT_LOADED });
    try {
      const stockfish = startStockfish();
      // When the answer has been sent, or if the page is closed first.
      response.on("close", stockfish.quit);
      const mistakes = await findMistakes(game, stockfish, createResults());
      const inOrder = mistakes.toSorted((a, b) => a.moveNumber - b.moveNumber);
      const review: SavedReview = { gameId: id, reviewedAt: Date.now(), mistakes: inOrder };
      send(response, 200, { review, isSaved: reviews.save(review) });
    } catch (error) {
      if (response.destroyed) return; // The page was closed, so nobody's waiting.
      console.error(error);
      send(response, 500, { error: STOCKFISH_FAILED });
    }
  }

  async function answer(request: http.IncomingMessage, response: http.ServerResponse) {
    if (!isFromThisApp(request)) return send(response, 403, { error: "Not allowed." });
    if (request.method === "GET" || request.method === "HEAD") {
      const file = page.get(request.url ?? "");
      if (file) return response.writeHead(200, { "Content-Type": file.type }).end(file.content);
    }
    const route = `${request.method} ${request.url}`;
    if (route === "POST /api/backup") return loadBackup(request, response);
    const id = route.match(/^POST \/api\/games\/([^/]+)\/review$/)?.[1];
    if (id) return coach(id, response);
    send(response, 404, { error: "Not found." });
  }

  return http.createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      if (response.destroyed) return;
      console.error(error);
      send(response, 500, { error: "Something went wrong in the coach. Try again." });
    });
  });
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * The page's files, by their address. They're all read at the start, so an address can only
 * ever match one of them, and never another file on the computer.
 */
function readPage(folder: string) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name));
  return new Map(
    files.map((file) => {
      const address = `/${relative(folder, file)}`;
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      return [address === "/index.html" ? "/" : address, { type, content: readFileSync(file) }];
    }),
  );
}

/**
 * Refuses requests from other websites, so that only the coach's own page can use this
 * server (PRIVATE-05). Browsers can let other websites contact programs on the same
 * computer, so the server has to check who's asking:
 *
 * - The host is the address that was asked for. It must be this computer, not a website's
 *   name that has been pointed here.
 * - The origin is the page that sent the request. It must be the coach's own.
 */
function isFromThisApp({ headers: { host, origin } }: http.IncomingMessage): boolean {
  if (!host || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return false;
  // Browsers name the origin of every POST. Without one, it isn't from a website.
  return origin === undefined || origin === `http://${host}`;
}

/** The body as text. Past the size limit the rest isn't kept, and `readBackup` refuses it. */
async function readBody(request: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    if (size <= MAX_BACKUP_BYTES) chunks.push(chunk);
    size += chunk.length;
  }
  return Buffer.concat(chunks).toString();
}

function send(response: http.ServerResponse, status: number, body: object) {
  response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}
