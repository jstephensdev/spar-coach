import type { Color } from "chess.js";
import type { Mistake } from "./mistakeFinder";
import type { Results } from "./results";
import type { Line, Score } from "./stockfish";

/**
 * What the model is told about how to write its answer. The example has no real-looking ID or move,
 * as small models copy them.
 */
export const answerFormat = (
  mistakeCount: number,
) => `Answer with only this JSON, with ${describeCount(mistakeCount)}:
{
  "moments": [
    {
      "move_number": 0,
      "result_id": "The ID of the result.",
      "better_move": "The better move.",
      "why_mistake": "What went wrong.",
      "why_better": "Why the better move works.",
      "how_to_improve": "One thing to check before moving that would have caught this mistake."
    }
  ]
}
move_number is one of the mistakes. better_move is one of the best moves that Stockfish listed for the position before it, and result_id is the ID of that result.`;

/** One of the key mistakes, explained (ANSWER-02). The model writes only the last three parts. */
export type Moment = {
  moveNumber: number;
  /** The move played, and the better move, each with its score and the moves that follow. */
  played: Line;
  better: Line;
  /** The player's time before the move. */
  timeLeftMs: number;
  whyMistake: string;
  whyBetter: string;
  howToImprove: string;
};

export type CheckedAnswer = {
  /** The moments that passed, in the order they were played. */
  moments: Moment[];
  /** How many didn't pass (CHECK-05). A repeat of one that did isn't counted. */
  leftOut: number;
  /** What's wrong, in words for the model, so that it can fix its answer (CHECK-04). */
  problems: string[];
};

const FEWEST = 2;
export const MOST = 3;

/** How many moments an answer needs, which is fewer if fewer mistakes were found (ANSWER-01). */
function describeCount(mistakeCount: number): string {
  if (mistakeCount < FEWEST) return "one moment";
  return mistakeCount < MOST ? "two moments" : "two or three moments";
}

/**
 * Checks the model's answer against the mistakes found and Stockfish's results. The moves
 * and scores in what passes come from Stockfish, never from the model's text (CHECK-03).
 * What the model wrote to explain them can't be checked here.
 */
export function checkAnswer(
  text: string,
  mistakes: readonly Mistake[],
  results: Results,
  player: Color,
): CheckedAnswer {
  const given = readMoments(text);
  if (!given) {
    const problem = 'The answer must be JSON in the format given, with a list called "moments".';
    return { moments: [], leftOut: 0, problems: [problem] };
  }

  const problems: string[] = [];
  const passed = new Map<number, Moment>();
  let leftOut = 0;
  given.forEach((value, index) => {
    const checked = checkMoment(value, mistakes, results, player);
    if (!Array.isArray(checked)) {
      if (!passed.has(checked.moveNumber)) return void passed.set(checked.moveNumber, checked);
      problems.push(`Moment ${index + 1}: move ${checked.moveNumber} already has a moment.`);
    } else {
      leftOut++;
      problems.push(...checked.map((problem) => `Moment ${index + 1}: ${problem}`));
    }
  });

  // Fewer are enough if fewer mistakes were found (ANSWER-01).
  if (given.length < Math.min(FEWEST, mistakes.length) || given.length > MOST) {
    problems.push(`Give ${describeCount(mistakes.length)}, not ${given.length}.`);
  }
  return {
    moments: [...passed.values()].slice(0, MOST).sort((a, b) => a.moveNumber - b.moveNumber),
    leftOut,
    problems,
  };
}

/**
 * The list of moments, or nothing if there isn't one. Anything written around the answer is
 * ignored. If there's more than one answer, such as a draft first, the last one counts.
 */
const readMoments = (text: string) => readLast(text, momentsIn);

/** The last JSON object in the text that `read` can use, as `read` gives it. */
export function readLast<Found>(
  text: string,
  read: (json: string) => Found | undefined,
): Found | undefined {
  let found: Found | undefined;
  let start = text.indexOf("{");
  while (start >= 0) {
    const json = objectAt(text, start);
    const value = json ? read(json) : undefined;
    if (value !== undefined) found = value;
    // An answer is skipped as a whole. Anything else may still have one inside or after it.
    start = text.indexOf("{", json && value !== undefined ? start + json.length : start + 1);
  }
  return found;
}

/** The text from this brace to the one that closes it, or nothing if none does. */
function objectAt(text: string, start: number): string | undefined {
  // Whole strings are matched too, so that braces inside them don't count.
  const parts = /"(?:\\.|[^"\\])*"|[{}]/g;
  parts.lastIndex = start;
  let depth = 0;
  for (let part = parts.exec(text); part; part = parts.exec(text)) {
    if (part[0] === "{") depth++;
    else if (part[0] === "}") depth--;
    if (depth === 0) return text.slice(start, parts.lastIndex);
  }
  return undefined;
}

function momentsIn(json: string): unknown[] | undefined {
  try {
    const { moments } = JSON.parse(json) as { moments?: unknown };
    return Array.isArray(moments) ? moments : undefined;
  } catch {
    return undefined;
  }
}

/** The moment, or what's wrong with it. */
function checkMoment(
  value: unknown,
  mistakes: readonly Mistake[],
  results: Results,
  player: Color,
): Moment | string[] {
  if (typeof value !== "object" || value === null) return ["it isn't in the format given."];
  const given = value as Record<string, unknown>;
  const problems: string[] = [];
  const textOf = (part: string): string => {
    const written = given[part];
    if (typeof written === "string" && written.trim()) return written.trim();
    problems.push(`${part} must be text, and can't be empty.`);
    return "";
  };

  // The facts say "Result A1", so the model often copies both words.
  const id = textOf("result_id").replace(/^result\s+/i, "");
  const move = textOf("better_move");
  const whyMistake = textOf("why_mistake");
  const whyBetter = textOf("why_better");
  const howToImprove = textOf("how_to_improve");
  const mistake = mistakes.find(({ moveNumber }) => moveNumber === given.move_number);
  if (!mistake) {
    const numbers = mistakes.map(({ moveNumber }) => moveNumber).sort((a, b) => a - b);
    problems.push(`move_number must be one of the mistakes: ${numbers.join(", ")}.`);
    return problems;
  }
  if (!id || !move) return problems;

  const better = findBetterMove(mistake, id, move, results, player);
  if (typeof better === "string") problems.push(better);
  if (problems.length || typeof better === "string") return problems;
  const { moveNumber, played, timeLeftMs } = mistake;
  return { moveNumber, played, better, timeLeftMs, whyMistake, whyBetter, howToImprove };
}

/** The better move's line in the result with this ID, or why it can't be used. */
function findBetterMove(
  { moveNumber, resultId, played }: Mistake,
  id: string,
  move: string,
  results: Results,
  player: Color,
): Line | string {
  const theirs = `The result for move ${moveNumber} is ${resultId}.`;
  const result = results.get(id);
  if (!result) return `there's no result ${id}. ${theirs}`;
  // The mistake's own result is for the position the player faced, and others can be too.
  if (result.after.join(" ") !== results.get(resultId)?.after.join(" ")) {
    return `result ${id} isn't for the position before move ${moveNumber}. ${theirs}`;
  }
  const playedMove = played.moves[0]!;
  if (isSameMove(move, playedMove)) {
    return `${playedMove} is the move that was played, so it can't be better.`;
  }
  const better = result.lines.find(({ moves }) => isSameMove(move, moves[0]!));
  if (!better) {
    const listed = result.lines.map(({ moves }) => moves[0]).join(", ");
    return `result ${id} doesn't list ${move}. It lists ${listed}.`;
  }
  if (compareScores(better.score, played.score, player) <= 0) {
    return `${better.moves[0]} doesn't score higher than ${playedMove}, the move that was played.`;
  }
  return better;
}

/** Whether two moves are the same apart from marks at the end, such as "+", "#" or "!". */
const isSameMove = (a: string, b: string) => withoutMarks(a) === withoutMarks(b);
const withoutMarks = (move: string) => move.replace(/[+#!?]+$/, "");

/** Above zero if the first score is better for the player. Unlike in FIND-06, none are capped. */
function compareScores(a: Score, b: Score, player: Color): number {
  // For either side, a mate counts for more than any number of pawns, and more if it's sooner.
  const rank = (score: Score) => {
    if (!("mateIn" in score)) return score.centipawns;
    const worth = 1_000_000 - score.mateIn;
    return score.winner === player ? worth : -worth;
  };
  return rank(a) - rank(b);
}
