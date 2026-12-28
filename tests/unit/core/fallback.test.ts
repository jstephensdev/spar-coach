import { expect, test } from "vitest";
import { createFallback, type FallbackReason } from "../../../src/core/fallback";
import type { Mistake } from "../../../src/core/mistakeFinder";

/** A made-up mistake, with everything the mistake finder gives. */
const mistakeAt = (moveNumber: number, lostPawns: number): Mistake => ({
  resultId: `A${moveNumber}`,
  moveNumber,
  played: { score: { centipawns: -100 * lostPawns }, moves: ["Qh5", "Nf6"] },
  best: { score: { centipawns: 0 }, moves: ["Nf3", "Nc6"] },
  timeLeftMs: 60_000,
  position: "Your pieces (White): king e1.",
});

test.each<[FallbackReason, string]>([
  ["stopped", "The AI model stopped before it finished."],
  ["out-of-time", "The AI model ran out of time."],
  ["failed-checks", "The AI model's answer didn't match Stockfish's results."],
])(
  "PAGE-11, PAGE-12: %s is explained, and the explanations are said to be missing",
  (reason, why) => {
    expect(createFallback([mistakeAt(3, 2)], reason).message).toBe(
      `${why} The explanations are missing, but Stockfish still found your biggest mistakes and a better move for each.`,
    );
  },
);

test("PAGE-11: each mistake has the move played, the better move and both scores", () => {
  const mistake: Mistake = {
    ...mistakeAt(3, 2),
    played: { score: { mateIn: 1, winner: "b" }, moves: ["g4", "Qh4#"] },
    best: { score: { centipawns: 35 }, moves: ["Nf3"] },
  };

  const { mistakes } = createFallback([mistake], "stopped");

  expect(mistakes).toHaveLength(1);
  expect(mistakes[0]).toMatchObject({
    moveNumber: 3,
    played: { score: { mateIn: 1, winner: "b" }, moves: ["g4", "Qh4#"] },
    best: { score: { centipawns: 35 }, moves: ["Nf3"] },
  });
});

test("PAGE-11: every mistake is listed, in the order played, and the finder's list is left as it was", () => {
  // The mistake finder gives the biggest first.
  const found = [
    mistakeAt(21, 9),
    mistakeAt(4, 5),
    mistakeAt(13, 3),
    mistakeAt(5, 2),
    mistakeAt(30, 1),
  ];

  const { mistakes } = createFallback(found, "out-of-time");

  expect(mistakes.map((mistake) => mistake.moveNumber)).toEqual([4, 5, 13, 21, 30]);
  expect(found.map((mistake) => mistake.moveNumber)).toEqual([21, 4, 13, 5, 30]);
});
