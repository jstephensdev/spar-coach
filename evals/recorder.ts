import { ANSWER_NOW } from "../src/core/agent";
import { UnavailableError, type FailedBy, type Model, type Reply } from "../src/core/model";
import { messageOf } from "./errors";

/** What a tool gave back. `failedBy` is missing if it worked. */
export type Told = { text: string; failedBy?: FailedBy };

/** One response from the model, or its failure to give one. */
export type Response = {
  ms: number;
  canUseTools: boolean;
  /** Whether it was asked to fix its answer (CHECK-04). */
  isFix: boolean;
  /** What the tools it had just used gave back. */
  toolResults: Told[];
  /** Missing if the model failed or ran out of time. */
  reply?: Reply;
  /** Why there's no reply, unless it ran out of time. */
  failure?: string;
  /**
   * Whether that's because the service couldn't be used, which isn't the model's doing. Any other
   * error can be, such as being sent more than it can read.
   */
  isOutage?: boolean;
};

/** The same model, with what it's told and its responses, which grow as it's used. */
export function record(model: Model) {
  const responses: Response[] = [];
  /** The facts it was given: the coach's message for each question, and what its tools found. */
  const facts: string[] = [];
  const recorder: Model = {
    async chat(messages, options) {
      const lastReply = messages.findLastIndex(({ role }) => role === "assistant");
      const response: Response = {
        ms: 0,
        canUseTools: options?.canUseTools ?? true,
        // The coach writes twice at most about each question: to ask it, and to have a fix made.
        isFix: lastReply >= 0 && messages.at(-1)!.role === "user",
        toolResults: messages
          .slice(lastReply + 1)
          .filter((message) => message.role === "tool")
          .map(({ content, failedBy }) => ({ text: content, failedBy })),
      };
      if (lastReply < 0) facts.push(messages.at(-1)!.content);
      facts.push(
        ...response.toolResults
          .filter(({ failedBy }) => !failedBy)
          // The coach adds this to the last result. It isn't a fact, and the judge would obey it.
          .map(({ text }) => text.replace(ANSWER_NOW, "").trimEnd()),
      );
      responses.push(response);
      const start = performance.now();
      try {
        response.reply = await model.chat(messages, options);
        return response.reply;
      } catch (error) {
        if (!options?.signal?.aborted) {
          response.failure = messageOf(error);
          response.isOutage = error instanceof UnavailableError;
        }
        throw error;
      } finally {
        response.ms = Math.round(performance.now() - start);
      }
    },
  };
  return { model: recorder, responses, facts };
}
