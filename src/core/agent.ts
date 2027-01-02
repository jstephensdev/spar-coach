import type { FinishedGame } from "./backup";
import { createFallback, type Fallback } from "./fallback";
import { findMistakes, inOrder, type Mistake } from "./mistakeFinder";
import type { Message, Model } from "./model";
import { createResults } from "./results";
import type { Stockfish } from "./stockfish";
import { createTools, type Tools } from "./tools";
import { describeOutcome, describeTime } from "./words";

/** How a run ended. */
export type Coaching =
  /** What Stockfish found, and the model's answer (ANSWER-01). */
  | { kind: "explained"; mistakes: Mistake[]; answer: string }
  /** Only what Stockfish found (PAGE-11). */
  | ({ kind: "unexplained" } & Fallback)
  | { kind: "no-mistakes" };

/** These only stop a run that has gone wrong. A good one ends by itself (AGENT-04, AGENT-10). */
const MAX_TURNS = 20;
const MAX_FAILURES_IN_A_ROW = 3;
/** From the start, including finding the mistakes (AGENT-06). */
export const TIME_MS = 120_000;

/** What to explain, as small models make up more if they're asked for more than there are. */
function describeChoice(mistakeCount: number): string {
  if (mistakeCount < 2) return "There's only one mistake, so explain that one.";
  if (mistakeCount === 2) return "There are two mistakes, so explain both.";
  return "Choose the two or three with the most useful lessons, not just the biggest.";
}

/** What the model is told to do, for a game with this many mistakes on the list. */
export const instructions = (mistakeCount: number) =>
  `You are a kind and knowledgeable chess coach. You help the player understand the mistakes in one finished game and improve. In everything you're given, "you" is the player.

${describeChoice(mistakeCount)}

Guidelines:
- Use your tools to look at each mistake and its better move before you explain it
- Name each move you explain, such as "Move 12", and say what went wrong and how to improve
- Use only moves and facts that your tools gave you
- Be warm, direct and specific, in plain words and plain text
- Mention time only if being short of it mattered`;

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
  /** The evals give these, so that every run is told the same. */
  savedMistakes?: Mistake[],
): Promise<Coaching> {
  const time = startTimer(pageClosed);
  try {
    const mistakes = savedMistakes ?? (await findMistakes(game, stockfish, createResults()));
    pageClosed?.throwIfAborted();
    if (!mistakes.length) return { kind: "no-mistakes" }; // FIND-07

    const tools = createTools(game, stockfish, mistakes);
    try {
      const messages = firstMessages(game, mistakes);
      const answer = await time.limit(useToolsUntilAnswer(messages, tools, model, time.signal));
      if (answer) return { kind: "explained", mistakes: inOrder(mistakes), answer };
    } catch (error) {
      pageClosed?.throwIfAborted();
      if (!time.signal.aborted) console.error(error);
    }

    const reason = time.signal.aborted ? "out-of-time" : "stopped";
    return { kind: "unexplained", ...createFallback(mistakes, reason) };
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

/**
 * The agent's loop, which ends when it replies without a tool (AGENT-10). Gives all the text it
 * wrote (ANSWER-01), or nothing if it reached a limit first (AGENT-04).
 */
async function useToolsUntilAnswer(
  messages: Message[],
  tools: Tools,
  model: Model,
  signal: AbortSignal,
): Promise<string | undefined> {
  let answer = "";
  let failuresInARow = 0;

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const reply = await model.chat(messages, { tools: tools.list, signal });
    answer = `${answer}\n\n${reply.content.trim()}`.trim();
    if (!reply.toolCalls.length) return answer;

    messages.push({ role: "assistant", ...reply });
    for (const call of reply.toolCalls) {
      signal.throwIfAborted();
      const { text, failedBy } = await tools.run(call);
      messages.push({ role: "tool", toolCallId: call.id, content: text, failedBy });
      failuresInARow = failedBy ? failuresInARow + 1 : 0;
      if (failuresInARow === MAX_FAILURES_IN_A_ROW) return undefined;
    }
  }
  return undefined;
}

/** What the model is sent first (AGENT-01). The evals use it too, so that they test the same words. */
export function firstMessages(game: FinishedGame, mistakes: readonly Mistake[]): Message[] {
  const { playerColor: player, outcome } = game;
  const list = mistakes.map(
    ({ moveNumber, played, timeLeftMs }) =>
      `- Move ${moveNumber}, with ${describeTime(timeLeftMs)} left. You played ${played.moves[0]}.`,
  );
  const content = [
    `You played ${player === "w" ? "White" : "Black"}. ${describeOutcome(outcome, player)} Scores are in pawns, and plus is good for you. Your biggest mistakes, biggest first:`,
    ...list,
  ].join("\n");
  return [
    { role: "system", content: instructions(mistakes.length) },
    { role: "user", content },
  ];
}
