import { Chess } from "chess.js";
import { answerFormat, checkAnswer, MOST, type Moment } from "./answer";
import type { FinishedGame } from "./backup";
import { describeMoves } from "./describeMoves";
import { createFallback, type Fallback } from "./fallback";
import { findMistakes, inOrder, type Mistake } from "./mistakeFinder";
import type { Message, Model, Reply } from "./model";
import { createResults, type Results } from "./results";
import type { Stockfish } from "./stockfish";
import { createTools, describeLine, MAX_POSITIONS, type Tools } from "./tools";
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

/** The coach's instructions, for a game with this many mistakes on the list. */
export const instructionsFor = (
  mistakeCount: number,
) => `You are a kind and knowledgeable chess coach. You want to help the player understand their game and improve.

You will get up to five mistakes from one finished game. Each has a description of the position, the move played, better moves, Stockfish's scores, the moves that could follow, what happens in those moves, and the player's time left. In all of it, "you" is the player.

${describeChoice(mistakeCount)}

For each one, explain:
- what went wrong, using the moves that could follow
- why the better move works
- one thing to check before moving that would have caught this mistake

Speak to the player as "you". Be warm, honest and specific. Use plain words, and explain any chess term you use. Keep each part to two or three sentences. Mention time only if being short of it mattered.

Use only moves and facts you were given or got from Stockfish. If you want to test an idea, ask Stockfish. If you're not sure, don't guess. You can use tools in ${MAX_TURNS} turns at most, and ask about ${MAX_POSITIONS} positions in all, so ask everything you need together.

${answerFormat(mistakeCount)}`;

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
 * The model's answer, checked, after one chance to fix it (CHECK-04). If the fix fails or runs
 * out of time, what passed the first time is kept (CHECK-05).
 */
async function explain(game: FinishedGame, mistakes: Mistake[], run: Run) {
  const { stockfish, model, results, time } = run;
  const messages = firstMessages(game, mistakes, results);
  const check = ({ content }: Reply) => checkAnswer(content, mistakes, results, game.playerColor);

  const tools = createTools(game, stockfish, results);
  const answer = await time.limit(askUntilAnswered(messages, tools, model, time.signal));
  const first = check(answer);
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
    const second = check(await time.limit(model.chat(messages, options)));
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
    { role: "system", content: instructionsFor(mistakes.length) },
    { role: "user", content: describeMistakes(game, mistakes, results) },
  ];
}

/** The mistake finder's list, biggest first, with the facts about each (AGENT-01). */
function describeMistakes(game: FinishedGame, mistakes: Mistake[], results: Results): string {
  const { playerColor: player, outcome } = game;
  return [
    `You played ${player === "w" ? "White" : "Black"}. ${describeOutcome(outcome, player)} Your biggest mistakes, with scores in pawns, where plus is good for you:`,
    ...mistakes.map(({ moveNumber, resultId, played, timeLeftMs, position }) => {
      const { after, lines } = results.get(resultId)!;
      const chess = new Chess();
      for (const move of after) chess.move(move);
      return [
        `Move ${moveNumber}, with ${describeTime(timeLeftMs)} left. You played ${describeLine(played, player)}.`,
        describeMoves(chess, played.moves, player),
        "The position before it:",
        position,
        `Result ${resultId}. Stockfish's best moves there:`,
        ...lines.flatMap((line, index) => [
          `${index + 1}. ${describeLine(line, player)}`,
          describeMoves(chess, line.moves, player),
        ]),
      ].join("\n");
    }),
  ].join("\n\n");
}
