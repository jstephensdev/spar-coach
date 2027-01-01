import { FEWEST, type Moment } from "./answer";
import type { FinishedGame } from "./backup";
import { createFallback, type Fallback } from "./fallback";
import { findMistakes, inOrder, type Mistake } from "./mistakeFinder";
import type { Message, Model } from "./model";
import { createResults } from "./results";
import type { Stockfish } from "./stockfish";
import { createTools, describeFirstMove, type Tools } from "./tools";
import { describeOutcome, describeTime } from "./words";

/** How a run ended. */
export type Coaching =
  /** The key mistakes, explained, and how many were left out (CHECK-05). */
  | { kind: "explained"; mistakes: Mistake[]; moments: Moment[]; leftOut: number }
  /** Only what Stockfish found (PAGE-11). */
  | ({ kind: "unexplained" } & Fallback)
  | { kind: "no-mistakes" };

/** These only stop a run that has gone wrong. A good one ends by itself (AGENT-04, AGENT-10). */
const MAX_TURNS = 20;
const MAX_FAILURES_IN_A_ROW = 3;
/** From the start, including finding the mistakes (AGENT-06). */
export const TIME_MS = 60_000;

/** What to explain, as small models make up more if they're asked for more than there are. */
function describeChoice(mistakeCount: number): string {
  if (mistakeCount < 2) return "There's only one mistake, so explain that one.";
  if (mistakeCount === 2) return "There are two mistakes, so explain both.";
  return "Choose the two or three with the most useful lessons, not just the biggest.";
}

/** What the model is told to do, for a game with this many mistakes on the list. */
export const instructions = (mistakeCount: number) =>
  `You are a kind and knowledgeable chess coach. You want to help the player understand their game and improve.

You will get a list of the player's biggest mistakes in one finished game. ${describeChoice(mistakeCount)} In everything you're given, "you" is the player.

The list doesn't show why a move was a mistake, so use your tools to find out. Work on one mistake at a time:
- First look at what went wrong.
- Then look at why the better move works.
- Then save your explanation.

Try a different move only if the player would wonder about it.

In your explanations, speak to the player as "you". Be warm, honest and specific. Use plain words, and explain any chess term you use. Keep each part to two or three sentences. Use only moves and facts that your tools gave you. Mention time only if being short of it mattered.

When you've saved all your explanations, you're finished. Reply with one short sentence, and don't use a tool.`;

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
    const mistakes = await findMistakes(game, stockfish, createResults());
    pageClosed?.throwIfAborted();
    if (!mistakes.length) return { kind: "no-mistakes" }; // FIND-07

    const tools = createTools(game, stockfish, mistakes);
    const fewest = Math.min(FEWEST, mistakes.length);
    try {
      const messages = firstMessages(game, mistakes);
      await time.limit(useToolsUntilFinished(messages, tools, model, fewest, time.signal));
    } catch (error) {
      pageClosed?.throwIfAborted();
      if (!time.signal.aborted) console.error(error);
    }

    // However it ended, what it saved is kept (AGENT-06).
    const { moments, leftOut } = tools.saved();
    if (moments.length) {
      return { kind: "explained", mistakes: inOrder(mistakes), moments, leftOut };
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
 * The agent's loop. The model chooses what to do each turn, and gets the results of any tools it
 * used. It's finished when it replies without using one (AGENT-10).
 */
async function useToolsUntilFinished(
  messages: Message[],
  tools: Tools,
  model: Model,
  fewest: number,
  signal: AbortSignal,
): Promise<void> {
  let failuresInARow = 0;
  let isReminded = false;

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const reply = await model.chat(messages, { tools: tools.list, signal });

    if (!reply.toolCalls.length) {
      const savedCount = tools.saved().moments.length;
      if (savedCount >= fewest || isReminded) return;
      isReminded = true;
      messages.push(
        // Some services refuse an empty message.
        { role: "assistant", content: reply.content || "(No answer)" },
        { role: "user", content: remindToSave(savedCount, fewest) },
      );
      continue;
    }

    messages.push({ role: "assistant", ...reply });
    for (const call of reply.toolCalls) {
      signal.throwIfAborted();
      const { text, failedBy } = await tools.run(call);
      messages.push({ role: "tool", toolCallId: call.id, content: text, failedBy });
      failuresInARow = failedBy ? failuresInARow + 1 : 0;
      if (failuresInARow === MAX_FAILURES_IN_A_ROW) return;
    }
  }
}

/** Said once if it finishes too soon (AGENT-11). */
const remindToSave = (savedCount: number, fewest: number) =>
  `The player only sees explanations saved with save_explanation. You've saved ${savedCount}, and the player needs at least ${fewest}. Carry on using your tools until you've saved enough.`;

/** What the model is sent first (AGENT-01). The evals use it too, so that they test the same words. */
export function firstMessages(game: FinishedGame, mistakes: readonly Mistake[]): Message[] {
  const { playerColor: player, outcome } = game;
  const list = mistakes.map(
    ({ moveNumber, played, best, timeLeftMs }) =>
      `- Move ${moveNumber}, with ${describeTime(timeLeftMs)} left. You played ${describeFirstMove(played, player)}. Better: ${describeFirstMove(best, player)}.`,
  );
  const content = [
    `You played ${player === "w" ? "White" : "Black"}. ${describeOutcome(outcome, player)} Your biggest mistakes, with scores in pawns, where plus is good for you:`,
    ...list,
  ].join("\n");
  return [
    { role: "system", content: instructions(mistakes.length) },
    { role: "user", content },
  ];
}
