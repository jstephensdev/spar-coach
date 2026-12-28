import { render, screen, within } from "@testing-library/react";
import { DEFAULT_POSITION, type Color } from "chess.js";
import { expect, test } from "vitest";
import { Board, type Arrow } from "../../../src/web/board/Board";

function renderRows(orientation: Color, position = DEFAULT_POSITION, arrows: Arrow[] = []) {
  render(<Board position={position} orientation={orientation} arrows={arrows} />);
  const board = screen.getByRole("table", { name: "Chess board" });
  return within(board)
    .getAllByRole("row")
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.ariaLabel),
    );
}

test("PAGE-07, A11Y-03: the board names every square and piece, with White at the bottom for White", () => {
  const rows = renderRows("w");

  expect(rows).toHaveLength(8);
  expect(rows[0]![0]).toBe("a8, black rook");
  expect(rows[4]!.at(-1)).toBe("h4, empty");
  expect(rows[7]!.slice(3, 5)).toEqual(["d1, white queen", "e1, white king"]);
});

test("PAGE-07: the board is turned around for Black", () => {
  const rows = renderRows("b");

  expect(rows[0]![0]).toBe("h1, white rook");
  expect(rows[7]!.at(-1)).toBe("a8, black rook");
});

const arrow = (kind: string) => document.querySelector(`.arrow.${kind}`);

test("PAGE-07, A11Y-05: the move played and the better move have different arrows", () => {
  renderRows("w", DEFAULT_POSITION, [
    { kind: "played", from: "e2", to: "e4" },
    { kind: "better", from: "g1", to: "f3" },
  ]);

  // Squares are 1 wide, from the top left. Arrows start in the middle of one, and point right
  // before they're turned: up is -90 degrees.
  expect(arrow("played")).toHaveAttribute("transform", "translate(4.5 6.5) rotate(-90)");
  expect(arrow("better")!.getAttribute("transform")).toMatch(
    /^translate\(6\.5 7\.5\) rotate\(-116/,
  );
});

test("PAGE-07: arrows turn around with the board", () => {
  renderRows("b", DEFAULT_POSITION, [{ kind: "played", from: "e7", to: "e5" }]);

  expect(arrow("played")).toHaveAttribute("transform", "translate(3.5 6.5) rotate(-90)");
});

test.each([
  ["a shorter move", "e2", "e3", "e4"],
  ["the same squares, as when promoting to another piece", "e7", "e8", "e8"],
] as const)("PAGE-07: arrows on one line are drawn side by side: %s", (_, from, played, better) => {
  renderRows("w", DEFAULT_POSITION, [
    { kind: "played", from, to: played },
    { kind: "better", from, to: better },
  ]);

  expect(arrow("played")!.getAttribute("transform")).toMatch(/ translate\(0 -0\.22\)$/);
  expect(arrow("better")!.getAttribute("transform")).toMatch(/ translate\(0 0\.22\)$/);
});

test("PAGE-07: arrows that leave one square in different directions aren't moved", () => {
  renderRows("w", DEFAULT_POSITION, [
    { kind: "played", from: "d4", to: "d6" },
    { kind: "better", from: "d4", to: "d2" },
  ]);

  expect(arrow("played")).toHaveAttribute("transform", "translate(3.5 4.5) rotate(-90)");
  expect(arrow("better")).toHaveAttribute("transform", "translate(3.5 4.5) rotate(90)");
});
