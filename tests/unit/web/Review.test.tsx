import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Chess, type Color } from "chess.js";
import { expect, test, vi } from "vitest";
import type { FinishedGame } from "../../../src/core/backup";
import type { Mistake } from "../../../src/core/mistakeFinder";
import { Review } from "../../../src/web/Review";

/** A made-up game, with 10 seconds less on the player's clock before each of their moves. */
function gameOf(text: string, playerColor: Color = "w"): FinishedGame {
  const chess = new Chess();
  for (const move of text.split(" ")) chess.move(move);
  return {
    id: "00000000-0000-4000-8000-000000000001",
    endedAt: 0,
    playerColor,
    outcome: { kind: "win", winner: playerColor === "w" ? "b" : "w", reason: "resignation" },
    mode: "spar",
    playerRating: 1200,
    botRating: 1200,
    timeLeftAtEndMs: 5_000,
    moves: chess.history({ verbose: true }).map(({ color, san, lan }, ply) => ({
      color,
      san,
      uci: lan,
      ...(color === playerColor && { timeLeftMs: 900_000 - Math.floor(ply / 2) * 10_000 }),
    })),
  };
}

const GAME = gameOf("e4 e5 Qh5 Nc6 Qxe5+ Nxe5 d4 Ng6 Nf3 d5 h4 dxe4 Rh3 Bxh3");

const QUEEN: Mistake = {
  resultId: "A1",
  moveNumber: 3,
  played: { score: { centipawns: -790 }, moves: ["Qxe5+", "Nxe5", "d4", "Nc6", "Nf3"] },
  best: { score: { centipawns: 35 }, moves: ["Nf3", "g6"] },
  timeLeftMs: 880_000,
  position: "",
};
const ROOK: Mistake = {
  resultId: "A2",
  moveNumber: 7,
  played: { score: { mateIn: 1, winner: "b" }, moves: ["Rh3", "Bxh3"] },
  best: { score: { mateIn: 3, winner: "w" }, moves: ["Ng5"] },
  timeLeftMs: 52_000,
  position: "",
};

const show = (game = GAME, mistakes = [QUEEN, ROOK]) =>
  render(<Review game={game} mistakes={mistakes} />);

const square = (name: string) =>
  screen.getByRole("table", { name: "Chess board" }).querySelector(`[data-square="${name}"]`);
const arrows = () => document.querySelectorAll(".arrow").length;
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const caption = (text: string) => expect(screen.getByText(text)).toBeInTheDocument();
const clock = (time: string) =>
  expect(screen.getByText("Your clock").parentElement).toHaveTextContent(`Your clock ${time}`);

test("PAGE-07: the first mistake is open, with the position before the move and both arrows", () => {
  show();

  caption("Move 3: you played Qxe5+, Nf3 was better");
  // The queen hasn't taken the pawn yet.
  expect(square("h5")).toHaveAccessibleName("h5, white queen");
  expect(square("e5")).toHaveAccessibleName("e5, black pawn");
  expect(arrows()).toBe(2);
  clock("14:40");
});

test("PAGE-11: an open mistake has both moves, their scores and what could follow", () => {
  show();

  const [queen, rook] = within(screen.getByRole("list", { name: "Mistakes" })).getAllByRole(
    "listitem",
  );
  expect(queen).toHaveTextContent("Move 3: Nf3 was better");
  expect(queen).toHaveTextContent("You played Qxe5+ 14:40 left");
  // Only the next three moves, to keep it short.
  expect(queen).toHaveTextContent(/You played Qxe5\+ -7\.9 Then Nxe5 d4 Nc6 Better/);
  expect(queen).toHaveTextContent(/Better Nf3 \+0\.4 Then g6$/);
  // The rest are closed.
  expect(rook).toHaveTextContent(/^2 ?Move 7: Ng5 was better ?You played Rh3 0:52 left$/);
});

test("PAGE-07: choosing a mistake opens it, and shows it on the board", async () => {
  show();

  await click(/Move 7/);

  caption("Move 7: you played Rh3, Ng5 was better");
  expect(square("h1")).toHaveAccessibleName("h1, white rook");
  expect(arrows()).toBe(2);
  const rook = screen.getByRole("button", { name: /Move 7/ });
  expect(rook).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: /Move 3/ })).toHaveAttribute("aria-expanded", "false");
  expect(rook.closest("li")).toHaveTextContent("the bot mates in 1 Then Bxh3");
  expect(rook.closest("li")).toHaveTextContent("you mate in 3");
});

test("PAGE-08: the player can step through the game, with their clock as it stood", async () => {
  show();

  await click("Next move");
  caption("After 3. Qxe5+");
  expect(square("e5")).toHaveAccessibleName("e5, white queen");
  expect(arrows()).toBe(0);
  clock("14:30");

  await click("Previous move");
  caption("Move 3: you played Qxe5+, Nf3 was better");
  expect(arrows()).toBe(2);

  await click("End");
  caption("After 7… Bxh3");
  clock("0:05");

  await click("Start");
  caption("Start of the game");
  clock("15:00");
});

test("PAGE-08: a mistake stays open while stepping on, and the next one opens when it's reached", async () => {
  show();
  const isOpen = (name: RegExp) =>
    screen.getByRole("button", { name }).getAttribute("aria-expanded") === "true";

  await click("Next move");
  expect(isOpen(/Move 3/)).toBe(true);

  await click("6… dxe4");
  expect(isOpen(/Move 7/)).toBe(true);
  expect(arrows()).toBe(2);
});

test("PAGE-08, A11Y-02: at either end, the buttons that lead nowhere do nothing but keep focus", async () => {
  show();

  await click("Start");
  await click("Previous move");

  const previous = screen.getByRole("button", { name: "Previous move" });
  expect(previous).toHaveAttribute("aria-disabled", "true");
  expect(previous).toHaveFocus();
  caption("Start of the game");
});

test("PAGE-08: any move can be jumped to, and mistakes are marked in the list", async () => {
  show();
  const moves = within(screen.getByRole("list", { name: "Moves" }));
  expect(moves.getAllByRole("listitem").map((item) => item.textContent)).toContain("7. Rh3 Bxh3");
  expect(moves.getByRole("button", { name: "3. Qxe5+, a mistake" })).toBeInTheDocument();

  await click("2… Nc6");
  expect(screen.getByRole("button", { name: "2… Nc6" })).toHaveAttribute("aria-current", "step");
  // The position before the queen was given away.
  caption("Move 3: you played Qxe5+, Nf3 was better");

  await click("1. e4");
  caption("After 1. e4");
  expect(square("e4")).toHaveAccessibleName("e4, white pawn");
});

test("PAGE-07, PAGE-08: as Black, the board is turned and Black's moves are the player's", async () => {
  const game = gameOf("e4 f6 d4 g5 Qh5#", "b");
  const mistake: Mistake = {
    ...QUEEN,
    moveNumber: 2,
    played: { score: { mateIn: 1, winner: "w" }, moves: ["g5", "Qh5#"] },
    best: { score: { centipawns: -90 }, moves: ["e6"] },
  };
  show(game, [mistake]);

  caption("Move 2: you played g5, e6 was better");
  expect(screen.getAllByRole("cell")[0]).toHaveAccessibleName("h1, white rook");
  expect(square("g7")).toHaveAccessibleName("g7, black pawn");
  clock("14:50");
  expect(screen.getByRole("button", { name: "2… g5, a mistake" })).toBeInTheDocument();
});

test("PAGE-08: after the player's last move, the clock shows what was left at the end", async () => {
  show(gameOf("e4 e5 Qh5 Nc6 Qxe5+"), [QUEEN]);

  await click("End");

  clock("0:05");
});

test("PAGE-11: one mistake is a mistake, not mistakes", () => {
  show(GAME, [QUEEN]);

  expect(screen.getByRole("heading", { name: "Your biggest mistake" })).toBeInTheDocument();
});

test("PAGE-08: the move that was just made is marked, but not under a mistake's arrows", async () => {
  show();
  const marked = () =>
    [...document.querySelectorAll<HTMLElement>("[data-last-move]")].map(
      (cell) => cell.dataset.square,
    );
  // The first mistake is shown, with its arrows.
  expect(marked()).toEqual([]);

  await click("Next move");
  // 3. Qxe5+, from h5.
  expect(marked()).toEqual(["e5", "h5"]);

  await click("Start");
  expect(marked()).toEqual([]);
});

test("PAGE-07, PAGE-08, A11Y-02: the board is brought into view, then what was chosen", async () => {
  show();
  const scrolled = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts;
  const board = screen.getByRole("table", { name: "Chess board" }).parentElement;

  await click(/Move 7/);
  // The whole card, with the details that have just opened.
  const rook = screen.getByRole("button", { name: /Move 7/ });
  expect(scrolled()).toEqual([board, rook.closest("li"), rook]);

  await click("1. e4");
  const e4 = screen.getByRole("button", { name: "1. e4" });
  expect(scrolled().slice(3)).toEqual([board, e4.closest("li"), e4]);
});

const WHY = {
  whyMistake: "The knight takes your queen.",
  whyBetter: "It brings out a piece.",
  howToImprove: "Check what guards a pawn before taking it.",
};

test("PAGE-07, ANSWER-02: an explanation is added to what Stockfish found", () => {
  show(GAME, [{ ...QUEEN, ...WHY }, ROOK]);

  const [queen, rook] = within(screen.getByRole("list", { name: "Mistakes" })).getAllByRole(
    "listitem",
  );
  expect(queen).toHaveTextContent("Move 3: Nf3 was better");
  expect(queen).toHaveTextContent(/You played Qxe5\+ -7\.9 .* Better Nf3 \+0\.4/);
  expect(queen).toHaveTextContent("The knight takes your queen. It brings out a piece.");
  expect(queen).toHaveTextContent("Practice this Check what guards a pawn before taking it.");
  expect(rook).not.toHaveTextContent("Practice this");
});

test("PAGE-07: the first mistake that's explained is open, and marked", () => {
  show(GAME, [QUEEN, { ...ROOK, ...WHY }]);

  caption("Move 7: you played Rh3, Ng5 was better");
  const rook = screen.getByRole("button", { name: /Move 7.*Explained/ });
  expect(rook).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: /Move 3/ })).not.toHaveAccessibleName(/Explained/);
});
