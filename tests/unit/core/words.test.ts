import { expect, test } from "vitest";
import { describeScore } from "../../../src/core/words";

test("PAGE-11: a score can be shortened to one decimal place, and is never minus zero", () => {
  const short = (centipawns: number) => describeScore({ centipawns }, "w", 1);

  expect([148, -120, 4, 0, -4].map(short)).toEqual(["+1.5", "-1.2", "0.0", "0.0", "0.0"]);
  expect(describeScore({ centipawns: 148 }, "w")).toBe("+1.48");
});
