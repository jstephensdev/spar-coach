import { Chess } from "chess.js";
import {
  betterMoveFormat,
  checkBetterMoves,
  checkMistakes,
  mistakeFormat,
  MOST,
  type CheckedAnswer,
  type Moment,
} from "./answer";
import type { FinishedGame } from "./backup";
import { describeMoves } from "./describeMoves";
import { createFallback, type Fallback } from "./fallback";
import { findMistakes, inOrder, type Mistake } from "./mistakeFinder";
import type { Message, Model, Reply } from "./model";
import { createResults, type Results } from "./results";
import type { Stockfish } from "./stockfish";
import { createTools, describeFirstMove, describeLine, MAX_POSITIONS, type Tools } from "./tools";
import { describeOutcome, describeTime } from "./words";

/** How a run ended. */
export type Coaching =
  /**
   * The key mistakes, explained, and how many were left out (CHECK-05). `problems` is what was
   * still wrong with the answer they came from, which only the evals use.
   */
  | {
      kind: "explained";
      mistakes: Mistake[];
      moments: Moment[];
      leftOut: number;
      problems: string[];
    }
  /** Only what Stockfish found (PAGE-11). */
  | ({ kind: "unexplained" } & Fallback)
  | { kind: "no-mistakes" };

/** Kept low so that a review is quick (AGENT-04). */
const MAX_TURNS = 2;
/** From the start, including finding the mistakes (AGENT-06). */
export const TIME_MS = 60_000;

/** What to explain, as small models make up more if they're asked for more than there are. */
function describeChoice(mistakeCount: number): string {
  if (mistakeCount < 2) return "There's only one mistake, so explain that one.";
  if (mistakeCount === 2) return "There are two mistakes, so explain both.";
  return "Choose the two or three with the most useful lessons, not just the biggest.";
}

const ROLE =
  "You are a kind and knowledgeable chess coach. You want to help the player understand their game and improve.";
const TONE =
  'Speak to the player as "you". Be warm, honest and specific. Use plain words, and explain any chess term you use. Keep each part to two or three sentences.';

/** For the first question: what went wrong, in a game with this many mistakes on the list. */
export const mistakeInstructions = (mistakeCount: number) => `${ROLE}

You will get up to five mistakes from one finished game. Each has a description of the position, the move played, better moves, Stockfish's scores, the moves that could follow, what happens in those moves, and the player's time left. In all of it, "you" is the player.

${describeChoice(mistakeCount)}

For each one, explain:
- what went wrong, using the moves that could follow
- one thing to check before moving that would have caught this mistake

${TONE} Mention time only if being short of it mattered.

Use only moves and facts you were given or got from Stockfish. If you want to test an idea, ask Stockfish. If you're not sure, don't guess. You can use tools in ${MAX_TURNS} turns at most, and ask about ${MAX_POSITIONS} positions in all, so ask everything you need together.

${mistakeFormat(mistakeCount)}`;

/** For the second question: why the better moves work, for the mistakes that were chosen. */
export const betterMoveInstructions = (chosenCount: number) => `${ROLE}

You will get ${chosenCount === 1 ? "one mistake" : `${chosenCount} mistakes`} from one finished game. Each has a description of the position, the move played, better moves, Stockfish's scores, the moves that could follow each better move, and what happens in those moves. In all of it, "you" is the player.

For each one, explain why the better move works, using the moves that could follow.

${TONE}

Use only moves and facts you were given. If you're not sure, don't guess.

${betterMoveFormat(chosenCount)}`;

export const ANSWER_NOW =
  "You can't use any more tools. Write your answer now, from what you have.";

/**
 * Finds a game's biggest mistakes, and has the model explain the ones with the most useful
 * lessons. Whatever goes wrong with the model, the mistakes are still given. If they can't
 * be found, the run ends with an error (FIND-10). If `pageClosed` goes off,
 * the model is stopped and the run ends with its reason. Stopping Stockfish is left to the caller.
 */
export async function coachGame(
  game: FinishedGame,
  stockfish: Stockfish,
  model: Model,
  pageClosed?: AbortSignal,
): Promise<Coaching> {
  const time = startTimer(pageClosed);
  try {
    const results = createResults();
    const mistakes = await findMistakes(game, stockfish, results);
    pageClosed?.throwIfAborted();
    if (!mistakes.length) return { kind: "no-mistakes" }; // FIND-07
    const played = inOrder(mistakes);
    try {
      const run = { stockfish, model, results, time };
      const { moments, leftOut, problems } = await explain(game, mistakes, run);
      pageClosed?.throwIfAborted();
      if (moments.length) {
        return { kind: "explained", mistakes: played, moments, leftOut, problems };
      }
      return { kind: "unexplained", ...createFallback(mistakes, "failed-checks") };
    } catch (error) {
      pageClosed?.throwIfAborted();
      if (!time.signal.aborted) console.error(error);
      const reason = time.signal.aborted ? "out-of-time" : "stopped";
      return { kind: "unexplained", ...createFallback(mistakes, reason) };
    }
  } finally {
    time.stop();
  }
}

type Timer = {
  signal: AbortSignal;
  limit<T>(work: Promise<T>): Promise<T>;
  stop(): void;
};

/** When the time is up or the page is closed, `signal` stops the model, and `limit` fails. */
function startTimer(pageClosed?: AbortSignal): Timer {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new Error("The run is out of time")), TIME_MS);
  const isUp = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });
  pageClosed?.addEventListener("abort", () => controller.abort(pageClosed.reason));
  isUp.catch(() => {}); // It may be up while nothing is waiting for it.
  return {
    signal,
    limit: (work) => Promise.race([work, isUp]),
    stop: () => clearTimeout(timer),
  };
}

type Run = { stockfish: Stockfish; model: Model; results: Results; time: Timer };

/**
 * Asks what went wrong, then why the better moves work, and joins the two answers. They're asked
 * separately, as the model mixes up what followed the move played and what would follow a better
 * one if it sees both (AGENT-09).
 */
async function explain(game: FinishedGame, mistakes: Mistake[], run: Run) {
  const { stockfish, model, results, time } = run;
  const tools = createTools(game, stockfish, results, mistakes);

  const aboutMistakes = firstMessages(game, mistakes, results);
  const wrong = await fixOnce(
    aboutMistakes,
    await time.limit(askUntilAnswered(aboutMistakes, tools, model, time.signal)),
    (text) => checkMistakes(text, mistakes),
    tools,
    run,
  );
  const chosen = mistakes.filter((mistake) =>
    wrong.moments.some(({ moveNumber }) => moveNumber === mistake.moveNumber),
  );
  if (!chosen.length) return { ...wrong, moments: [] };

  time.signal.throwIfAborted();
  const aboutBetterMoves = secondMessages(game, chosen, results);
  const options = { tools: tools.list, canUseTools: false, signal: time.signal };
  const better = await fixOnce(
    aboutBetterMoves,
    await time.limit(model.chat(aboutBetterMoves, options)),
    (text) => checkBetterMoves(text, chosen, results, game.playerColor),
    tools,
    run,
  );
  const moments: Moment[] = better.moments.map((betterMove) => ({
    ...wrong.moments.find(({ moveNumber }) => moveNumber === betterMove.moveNumber)!,
    ...betterMove,
  }));
  return {
    moments,
    leftOut: wrong.leftOut + chosen.length - moments.length,
    problems: [...wrong.problems, ...better.problems],
  };
}

/**
 * The model's answer, checked, after one chance to fix it (CHECK-04). If the fix fails or runs
 * out of time, what passed the first time is kept (CHECK-05).
 */
async function fixOnce<Part>(
  messages: Message[],
  answer: Reply,
  check: (text: string) => CheckedAnswer<Part>,
  tools: Tools,
  { model, time }: Run,
): Promise<CheckedAnswer<Part>> {
  const first = check(answer.content);
  if (!first.problems.length) return first;

  messages.push(
    // Without any tools it asked for, as they weren't run. Some services refuse an empty message.
    { role: "assistant", content: answer.content || "(No answer)" },
    {
      role: "user",
      content: [
        "Some of that can't be used:",
        ...first.problems.map((problem) => `- ${problem}`),
        "Write the whole answer again with this fixed, in the same format. Keep what was right. You can't use any more tools.",
      ].join("\n"),
    },
  );
  try {
    const options = { tools: tools.list, canUseTools: false, signal: time.signal };
    const second = check((await time.limit(model.chat(messages, options))).content);
    if (second.moments.length < first.moments.length) return first;
    // It may have fixed its answer by dropping what failed, which still counts as left out.
    const tried = Math.min(first.moments.length + first.leftOut, MOST);
    return { ...second, leftOut: Math.max(second.leftOut, tried - second.moments.length) };
  } catch (error) {
    if (!first.moments.length) throw error;
    if (!time.signal.aborted) console.error(error);
    return first;
  }
}

/**
 * Runs the tools the model asks for, until it writes an answer. When its turns or positions
 * run out, it gets one last turn, when it can't use them (AGENT-05). Adds to `messages` as it goes.
 */
async function askUntilAnswered(
  messages: Message[],
  tools: Tools,
  model: Model,
  signal: AbortSignal,
): Promise<Reply> {
  for (let turn = 1; turn <= MAX_TURNS && tools.hasPositionsLeft(); turn++) {
    const reply = await model.chat(messages, { tools: tools.list, signal });
    if (!reply.toolCalls.length) return reply;

    messages.push({ role: "assistant", ...reply });
    for (const [index, call] of reply.toolCalls.entries()) {
      signal.throwIfAborted();
      const { text, failedBy } = await tools.run(call);
      let content = text;
      const isLast = index === reply.toolCalls.length - 1;
      const isOver = turn === MAX_TURNS || !tools.hasPositionsLeft();
      // Said with the last result, as some models can't be sent a message straight after one.
      if (isLast && isOver) content += `\n\n${ANSWER_NOW}`;
      messages.push({ role: "tool", toolCallId: call.id, content, failedBy });
    }
  }
  return model.chat(messages, { tools: tools.list, canUseTools: false, signal });
}

/** What the model is sent first. The evals use it too, so that they test the same words. */
export function firstMessages(
  game: FinishedGame,
  mistakes: Mistake[],
  results: Results,
): Message[] {
  return [
    { role: "system", content: mistakeInstructions(mistakes.length) },
    { role: "user", content: describeMistakes(game, mistakes, results, "played") },
  ];
}

/** What the model is sent for the second question, about the mistakes it chose. */
const secondMessages = (game: FinishedGame, chosen: Mistake[], results: Results): Message[] => [
  { role: "system", content: betterMoveInstructions(chosen.length) },
  { role: "user", content: describeMistakes(game, chosen, results, "better") },
];

/**
 * The mistakes, biggest first, with the facts about each (AGENT-01). What follows is given either
 * for the move played or for the better moves. The others get only a name and a score (AGENT-09).
 */
function describeMistakes(
  game: FinishedGame,
  mistakes: Mistake[],
  results: Results,
  followed: "played" | "better",
): string {
  const { playerColor: player, outcome } = game;
  return [
    `You played ${player === "w" ? "White" : "Black"}. ${describeOutcome(outcome, player)} Your biggest mistakes, with scores in pawns, where plus is good for you:`,
    ...mistakes.map(({ moveNumber, resultId, played, timeLeftMs, position }) => {
      const { after, lines } = results.get(resultId)!;
      const chess = new Chess();
      for (const move of after) chess.move(move);
      const time = describeTime(timeLeftMs);
      const playedFacts =
        followed === "played"
          ? [
              `Move ${moveNumber}, with ${time} left. You played ${describeLine(played, player)}.`,
              describeMoves(chess, played.moves, player),
            ]
          : [
              `Move ${moveNumber}, with ${time} left. You played ${describeFirstMove(played, player)}.`,
            ];
      // The move played can be one of the best moves too, and it still gets only a name and a score.
      const betterFacts = lines.flatMap((line, index) =>
        followed === "better" && line.moves[0] !== played.moves[0]
          ? [
              `${index + 1}. ${describeLine(line, player)}`,
              describeMoves(chess, line.moves, player),
            ]
          : [`${index + 1}. ${describeFirstMove(line, player)}`],
      );
      return [
        ...playedFacts,
        "The position before it:",
        position,
        `Result ${resultId}. Stockfish's best moves there:`,
        ...betterFacts,
      ].join("\n");
    }),
  ].join("\n\n");
}
