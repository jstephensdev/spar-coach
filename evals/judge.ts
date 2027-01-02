import type { Model } from "../src/core/model";

/** The name of the judge's score, so that it can be told from the rest. */
export const OUTPUT_QUALITY = "Output quality";

/** What the judge thinks of an answer, from 1 to 10. */
export type Verdict = { score: number; reason: string };

const JUDGE_MS = 60_000;

const INSTRUCTIONS = `You are an evaluation judge. Score the agent's response on a scale of 1-10.

Scoring criteria:
- 10: Response fully addresses the task using tool results correctly
- 7-9: Response is mostly correct with minor issues
- 4-6: Response partially addresses the task
- 1-3: Response is mostly incorrect or irrelevant

Answer with only this JSON:
{"reason": "Brief explanation for the score", "score": 1}`;

/** Has a model judge an answer. It's an error if it fails or gives no score. */
export async function judgeAnswer(
  work: { task: string; toolsCalled: string[]; toolResults: string[]; answer: string },
  judge: Model,
): Promise<Verdict> {
  const { content } = await judge.chat(
    [
      { role: "system", content: INSTRUCTIONS },
      {
        role: "user",
        content: `Task: Explain the player's biggest mistakes in this game.
${work.task}

Tools called: ${JSON.stringify(work.toolsCalled)}
Tool results provided:
${work.toolResults.join("\n\n")}

Agent's final response:
${work.answer}

Evaluate if this response correctly uses the tool results to answer the task.`,
      },
    ],
    { signal: AbortSignal.timeout(JUDGE_MS) },
  );
  // Some models write a draft first, or write around the JSON.
  const verdict = readLast(content, readVerdict);
  if (!verdict) throw new Error("The judge gave no score from 1 to 10");
  return verdict;
}

/** The last JSON object in the text that `read` can use, as `read` gives it. */
function readLast<Found>(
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

function readVerdict(json: string): Verdict | undefined {
  let written: Record<string, unknown>;
  try {
    written = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const { score, reason } = written;
  if (typeof score !== "number" || score < 1 || score > 10) return undefined;
  return { score, reason: typeof reason === "string" ? reason : "" };
}
