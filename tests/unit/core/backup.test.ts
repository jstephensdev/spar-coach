import { Chess } from "chess.js";
import { expect, test } from "vitest";
import { BackupError, MAX_BACKUP_BYTES, readBackup } from "../../../src/core/backup";

const NOON = Date.UTC(2026, 11, 19, 12);
const FIFTEEN_MINUTES = 15 * 60_000;

/** A made-up game ID, in the format Spar creates. */
const id = (last: number) => `00000000-0000-4000-8000-00000000000${last}`;

/** A made-up finished game, as Spar saves it: 1. e4 e5 2. Nf3, then resigned. */
const GAME = {
  id: id(1),
  startedAt: NOON - 60_000,
  playerColor: "w",
  timeControl: { initialMs: FIFTEEN_MINUTES, incrementMs: 0 },
  pgn: '[Result "0-1"]\n\n1. e4 {[%clk 0:15:00]} e5 2. Nf3 {[%clk 0:14:33]} 0-1',
  clockLeftMs: 872_400,
  mode: "spar",
  playerRatingBefore: 1184.4,
  playerRdBefore: 90,
  botTargetRating: 1259,
  botRating: 1259,
  botRd: 50,
  botPolicyId: "multipv-softmax@1",
  seed: 7,
  status: "finished",
  endedAt: NOON,
  outcome: { kind: "win", winner: "b", reason: "resignation" },
  playerRatingAfter: 1175.2,
};

const PROFILE = {
  rating: 1175.2,
  rd: 90,
  volatility: 0.06,
  gamesPlayed: 12,
  mode: "spar",
  lastPlayedAt: NOON,
};

/** A backup file holding one game, with these parts changed. */
const file = (changes: object = {}) =>
  JSON.stringify({ app: "spar", version: 2, profile: PROFILE, games: [GAME], ...changes });
const fileWith = (changes: object) => file({ games: [{ ...GAME, ...changes }] });

test("BACKUP-01: a finished game is read with what the coach needs", () => {
  expect(readBackup(file())).toEqual([
    {
      id: id(1),
      endedAt: NOON,
      playerColor: "w",
      outcome: { kind: "win", winner: "b", reason: "resignation" },
      mode: "spar",
      playerRating: 1184.4,
      botRating: 1259,
      timeLeftAtEndMs: 872_400,
      moves: [
        { color: "w", san: "e4", uci: "e2e4", timeLeftMs: FIFTEEN_MINUTES },
        { color: "b", san: "e5", uci: "e7e5" },
        { color: "w", san: "Nf3", uci: "g1f3", timeLeftMs: FIFTEEN_MINUTES },
      ],
    },
  ]);
});

test("BACKUP-01: games are listed newest first, by when they ended", () => {
  const games = [
    { ...GAME, id: id(1), endedAt: NOON },
    // Started last, but finished first.
    { ...GAME, id: id(2), startedAt: NOON + 5, endedAt: NOON - 1 },
    { ...GAME, id: id(3), endedAt: NOON + 1 },
  ];

  const ids = readBackup(file({ games })).map((game) => game.id);

  expect(ids).toEqual([id(3), id(1), id(2)]);
});

/** The time left before each of the player's moves, in seconds. */
const timesLeft = (changes: object) =>
  readBackup(fileWith(changes))[0]!
    .moves.filter((move) => move.timeLeftMs !== undefined)
    .map((move) => [move.san, move.timeLeftMs! / 1000]);

test("BACKUP-01, FIND-04: time left is the time before the move, as recorded after the last one", () => {
  const pgn =
    "1. e4 {[%clk 1:30:00]} e5 2. Nf3 {[%clk 1:02:03]} Nc6 3. Bb5 {[%clk 0:09:05]} a6 4. Ba4 {[%clk 0:00:48]} 0-1";
  const timeControl = { initialMs: 90 * 60_000, incrementMs: 0 };

  expect(timesLeft({ pgn, timeControl })).toEqual([
    ["e4", 5400],
    ["Nf3", 5400],
    ["Bb5", 3723],
    ["Ba4", 545],
  ]);
});

test("BACKUP-01, FIND-04: as Black, the times are on Black's moves", () => {
  const pgn =
    "1. e4 e5 {[%clk 0:15:00]} 2. Nf3 Nc6 {[%clk 0:14:10]} 3. Bb5 a6 {[%clk 0:13:00]} 1-0";

  const outcome = { ...GAME.outcome, winner: "w" };

  expect(timesLeft({ pgn, playerColor: "b", outcome })).toEqual([
    ["e5", 900],
    ["Nc6", 900],
    ["a6", 850],
  ]);
});

test("BACKUP-01: a promotion keeps the piece chosen", () => {
  const pgn = "1. a4 b5 2. axb5 a6 3. bxa6 Bb7 4. axb7 Nc6 5. bxa8=N 0-1";

  expect(readBackup(fileWith({ pgn }))[0]!.moves.at(-1)).toMatchObject({
    san: "bxa8=N",
    uci: "b7a8n",
  });
});

test("BACKUP-01: a game resigned before any move is read", () => {
  expect(readBackup(fileWith({ pgn: '[Result "0-1"]\n\n0-1' }))[0]!.moves).toEqual([]);
});

test("BACKUP-05: a backup with no finished games is read as an empty list", () => {
  expect(readBackup(file({ games: [] }))).toEqual([]);
});

const NOT_OURS = "That file isn't a Spar backup.";
const DAMAGED = "That backup is damaged, so nothing was loaded.";

test.each([
  ["that isn't JSON", "1. e4 e5", NOT_OURS],
  ["that's only null", "null", NOT_OURS],
  ["from another app", JSON.stringify({ games: [] }), NOT_OURS],
  [
    "from an older version",
    file({ version: 1, profile: undefined }),
    "That backup is from an older version of Spar. Save a new one in Spar's Settings.",
  ],
  [
    "from a newer version",
    file({ version: 3 }),
    "That backup is from a newer version of Spar. The coach can't read it yet.",
  ],
  ["with no version", file({ version: undefined }), DAMAGED],
  ["without its list of games", file({ games: "none" }), DAMAGED],
  ["with more games than Spar keeps", file({ games: Array(1001).fill(GAME) }), DAMAGED],
  ["without a profile", file({ profile: undefined }), DAMAGED],
  ["with a rating that isn't a number", file({ profile: { ...PROFILE, rating: "high" } }), DAMAGED],
  ["with an unknown difficulty", file({ profile: { ...PROFILE, mode: "easy" } }), DAMAGED],
])("BACKUP-02: a file %s is refused, saying why", (_, text, message) => {
  expect(() => readBackup(text)).toThrow(new BackupError(message));
});

test.each([
  ["with no moves record", { pgn: undefined }],
  ["with no bot rating", { botRating: undefined }],
  ["with no end time", { endedAt: null }],
  ["with no time control", { timeControl: undefined }],
  ["with an unknown difficulty", { mode: "easy" }],
  ["with an unknown color", { playerColor: "white" }],
  ["that's unfinished", { status: "in-progress" }],
  ["with no outcome", { outcome: null }],
  ["with an unknown kind of outcome", { outcome: { kind: "constructor", reason: "checkmate" } }],
  [
    "with a reason that doesn't fit",
    { outcome: { kind: "win", winner: "w", reason: "stalemate" } },
  ],
  ["won by nobody", { outcome: { kind: "win", reason: "checkmate" } }],
])("BACKUP-02: one game %s refuses the whole file", (_, changes) => {
  const games = [GAME, { ...GAME, id: id(2), ...changes }];

  expect(() => readBackup(file({ games }))).toThrow(new BackupError(DAMAGED));
});

test("BACKUP-03: a move that can't be made refuses the whole file", () => {
  const games = [GAME, { ...GAME, id: id(2), pgn: "1. e4 e5 2. Ke3 0-1" }];

  expect(() => readBackup(file({ games }))).toThrow(new BackupError(DAMAGED));
});

test.each([
  ["before", `../../${id(2)}`],
  ["after", `${id(2)}/../../x`],
])("BACKUP-06: a game with a file path %s its ID is refused", (_, badId) => {
  expect(() => readBackup(fileWith({ id: badId }))).toThrow(new BackupError(DAMAGED));
});

test("BACKUP-06: a game that doesn't begin from the normal starting position is refused", () => {
  const pgn = '[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n[Result "0-1"]\n\n1. e4 0-1';

  expect(() => readBackup(fileWith({ pgn }))).toThrow(new BackupError(DAMAGED));
});

const win = (winner: string, reason: string) => ({ kind: "win", winner, reason });
const draw = (reason: string) => ({ kind: "draw", reason });

const MATE = "1. f3 e5 2. g4 Qh4#";
const STALEMATE =
  "1. e3 a5 2. Qh5 Ra6 3. Qxa5 h5 4. h4 Rah6 5. Qxc7 f6 6. Qxd7+ Kf7 7. Qxb7 Qd3 8. Qxb8 Qh7 9. Qxc8 Kg6 10. Qe6";
// Ends with a king and bishop against a king.
const TOO_FEW_PIECES =
  "1. Nh3 e5 2. g3 b5 3. c3 Bc5 4. e4 Bxf2+ 5. Kxf2 Nc6 6. Bxb5 Nf6 7. Bxc6 Nxe4+ 8. Bxe4 c6 9. Kf3 h5 10. Bxc6 dxc6 11. Qe1 Qxd2 12. Qxe5+ Kd8 13. Qxh5 Qxb2 14. Qxf7 Qxh2 15. Qxa7 Qxg3+ 16. Kxg3 Rxa7 17. Ng1 Rxh1 18. Nd2 Rxg1+ 19. Kf4 Rxa2 20. Rxa2 Rxc1 21. Nb3 Rxc3 22. Ra7 Rxb3 23. Rxg7 Bh3 24. Rg6 Re3 25. Rxc6 Be6 26. Rc8+ Bxc8 27. Kxe3";
const THREEFOLD = "1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8";

/** Fifty moves each with no capture, pawn move or check, and no position repeated. */
function fiftyMoves(): string {
  const chess = new Chess();
  const seen = new Set<string>();
  const position = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
  while (!chess.isDrawByFiftyMoves()) {
    const quiet = chess
      .moves({ verbose: true })
      .find((move) => !/^[a-h]|[x+#]/.test(move.san) && !seen.has(position(move.after)));
    chess.move(quiet!);
    seen.add(position(chess.fen()));
  }
  return chess.history().join(" ");
}

test.each([
  ["checkmate", `${MATE} 0-1`, win("b", "checkmate")],
  ["stalemate", `${STALEMATE} 1/2-1/2`, draw("stalemate")],
  ["repetition", `${THREEFOLD} 1/2-1/2`, draw("threefold")],
  ["the fifty-move rule", `${fiftyMoves()} 1/2-1/2`, draw("fifty-move")],
  ["insufficient material", `${TOO_FEW_PIECES} 1/2-1/2`, draw("insufficient-material")],
  ["time", "1. e4 e5 0-1", win("b", "timeout")],
])("BACKUP-01: a game that ended by %s is read", (_, pgn, outcome) => {
  expect(readBackup(fileWith({ pgn, outcome }))[0]!.outcome).toEqual(outcome);
});

test.each([
  ["a checkmate recorded as a resignation", `${MATE} 0-1`, win("b", "resignation")],
  ["a checkmate won by the wrong side", `${MATE} 1-0`, win("w", "checkmate")],
  ["a repetition that isn't on the board", "1. e4 1/2-1/2", draw("threefold")],
  ["the bot losing on time", "1. e4 1-0", win("w", "timeout")],
  ["a result that differs from its moves record", "1. e4 1-0", win("b", "resignation")],
  ["moves cut off before the result", '[Result "0-1"]\n\n1. e4 e5', win("b", "resignation")],
])("BACKUP-06: a game with %s is refused", (_, pgn, outcome) => {
  expect(() => readBackup(fileWith({ pgn, outcome }))).toThrow(new BackupError(DAMAGED));
});

test("BACKUP-02: a file over 50 MB is refused, saying why", () => {
  const tooBig = new BackupError("That file is too big to be a Spar backup.");

  expect(MAX_BACKUP_BYTES).toBe(50 * 1024 * 1024);
  expect(() => readBackup(file({ padding: "x".repeat(MAX_BACKUP_BYTES) }))).toThrow(tooBig);
  // "é" takes two bytes, so this is over the limit with fewer characters.
  expect(() => readBackup(file({ padding: "é".repeat(MAX_BACKUP_BYTES / 2) }))).toThrow(tooBig);
});
