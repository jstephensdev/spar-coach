import type { Color } from "chess.js";
import type { Mistake } from "./mistakeFinder";
import type { Results } from "./results";
import type { Line, Score } from "./stockfish";

/** How the model is told to write what went wrong, for a game with this many mistakes. */
export const mistakeFormat = (
  mistakeCount: number,
) => `Answer with only this JSON, with ${describeCount(countNeeded(mistakeCount))}:
{
  "moments": [
    {
      "move_number": 0,
      "why_mistake": "What went wrong.",
      "how_to_improve": "One thing to check before moving that would have caught this mistake."
    }
  ]
}
move_number is one of the mistakes.`;

/**
 * How the model is told to write why the better moves work, for this many mistakes. The example has
 * no real-looking ID or move, as small models copy them.
 */
export const betterMoveFormat = (
  chosenCount: number,
) => `Answer with only this JSON, with ${describeCount({ fewest: chosenCount, most: chosenCount })}:
{
  "moments": [
    {
      "move_number": 0,
      "result_id": "The ID of the result.",
      "better_move": "The better move.",
      "why_better": "Why the better move works."
    }
  ]
}
move_number is one of the mistakes. better_move is one of the best moves that Stockfish listed for the position before it, and result_id is the ID of that result.`;

/** What went wrong in one of the key mistakes. The model writes only the last two parts. */
export type ExplainedMistake = {
  moveNumber: number;
  /** The move played, with its score and the moves that follow. */
  played: Line;
  /** The player's time before the move. */
  timeLeftMs: number;
  whyMistake: string;
  howToImprove: string;
};

/** The better move for one of the key mistakes. The model writes only the last part. */
export type ExplainedBetterMove = {
  moveNumber: number;
  /** The better move, with its score and the moves that follow. */
  better: Line;
  whyBetter: string;
};

/** One of the key mistakes, explained (ANSWER-02). */
export type Moment = ExplainedMistake & ExplainedBetterMove;

export type CheckedAnswer<Part> = {
  /** The moments that passed, in the order they were played. */
  moments: Part[];
  /** How many didn't pass (CHECK-05). A repeat of one that did isn't counted. */
  leftOut: number;
  /** What's wrong, in words for the model, so that it can fix its answer (CHECK-04). */
  problems: string[];
};

const FEWEST = 2;
export const MOST = 3;

type Count = { fewest: number; most: number };

/** How many moments an answer needs, which is fewer if fewer mistakes were found (ANSWER-01). */
const countNeeded = (mistakeCount: number): Count => ({
  fewest: Math.min(FEWEST, mistakeCount),
  most: Math.min(MOST, mistakeCount),
});

const NUMBERS = ["no", "one", "two", "three"];

function describeCount({ fewest, most }: Count): string {
  if (most === 1) return "one moment";
  const from = fewest < most ? `${NUMBERS[fewest]} or ` : "";
  return `${from}${NUMBERS[most]} moments`;
}

/**
 * Checks what the model wrote about what went wrong against the mistakes found. The moves and
 * scores in what passes come from Stockfish, never from the model's text (CHECK-03). What the model
 * wrote to explain them can't be checked here.
 */
export const checkMistakes = (
  text: string,
  mistakes: readonly Mistake[],
): CheckedAnswer<ExplainedMistake> =>
  checkAnswer(text, mistakes, countNeeded(mistakes.length), checkMistake);

/** Checks the better moves in the same way, with one needed for each mistake that was chosen. */
export const checkBetterMoves = (
  text: string,
  chosen: readonly Mistake[],
  results: Results,
  player: Color,
): CheckedAnswer<ExplainedBetterMove> =>
  checkAnswer(text, chosen, { fewest: chosen.length, most: chosen.length }, (given, mistake) =>
    checkBetterMove(given, mistake, results, player),
  );

/** What the model wrote about one mistake. */
type Given = Record<string, unknown>;
/** Gives what's used from a moment, or what's wrong with it. The mistake is missing if it isn't one. */
type CheckPart<Part> = (given: Given, mistake: Mistake | undefined) => Part | string[];

function checkAnswer<Part extends { moveNumber: number }>(
  text: string,
  mistakes: readonly Mistake[],
  count: Count,
  checkPart: CheckPart<Part>,
): CheckedAnswer<Part> {
  const given = readMoments(text);
  if (!given) {
    const problem = 'The answer must be JSON in the format given, with a list called "moments".';
    return { moments: [], leftOut: 0, problems: [problem] };
  }

  const problems: string[] = [];
  const passed = new Map<number, Part>();
  let leftOut = 0;
  given.forEach((value, index) => {
    const checked = checkMoment(value, mistakes, checkPart);
    if (!Array.isArray(checked)) {
      if (!passed.has(checked.moveNumber)) return void passed.set(checked.moveNumber, checked);
      problems.push(`Moment ${index + 1}: move ${checked.moveNumber} already has a moment.`);
    } else {
      leftOut++;
      problems.push(...checked.map((problem) => `Moment ${index + 1}: ${problem}`));
    }
  });

  if (given.length < count.fewest || given.length > count.most) {
    problems.push(`Give ${describeCount(count)}, not ${given.length}.`);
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

/** What's used from the moment, or what's wrong with it. */
function checkMoment<Part>(
  value: unknown,
  mistakes: readonly Mistake[],
  checkPart: CheckPart<Part>,
): Part | string[] {
  if (typeof value !== "object" || value === null) return ["it isn't in the format given."];
  const given = value as Given;
  const mistake = mistakes.find(({ moveNumber }) => moveNumber === given.move_number);
  const checked = checkPart(given, mistake);
  if (mistake) return checked;
  const numbers = mistakes.map(({ moveNumber }) => moveNumber).sort((a, b) => a - b);
  const problem = `move_number must be one of the mistakes: ${numbers.join(", ")}.`;
  return [...(Array.isArray(checked) ? checked : []), problem];
}

/** The text of one part, which is added to `problems` if it's missing. */
function readText(given: Given, part: string, problems: string[]): string {
  const written = given[part];
  if (typeof written === "string" && written.trim()) return written.trim();
  problems.push(`${part} must be text, and can't be empty.`);
  return "";
}

function checkMistake(given: Given, mistake: Mistake | undefined): ExplainedMistake | string[] {
  const problems: string[] = [];
  const whyMistake = readText(given, "why_mistake", problems);
  const howToImprove = readText(given, "how_to_improve", problems);
  if (!mistake || problems.length) return problems;
  const { moveNumber, played, timeLeftMs } = mistake;
  return { moveNumber, played, timeLeftMs, whyMistake, howToImprove };
}

function checkBetterMove(
  given: Given,
  mistake: Mistake | undefined,
  results: Results,
  player: Color,
): ExplainedBetterMove | string[] {
  const problems: string[] = [];
  // The facts say "Result A1", so the model often copies both words.
  const id = readText(given, "result_id", problems).replace(/^result\s+/i, "");
  const move = readText(given, "better_move", problems);
  const whyBetter = readText(given, "why_better", problems);
  if (!mistake || !id || !move) return problems;

  const better = findBetterMove(mistake, id, move, results, player);
  if (typeof better === "string") return [...problems, better];
  return problems.length ? problems : { moveNumber: mistake.moveNumber, better, whyBetter };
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
