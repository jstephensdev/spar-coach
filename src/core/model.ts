/** Where the model is, and how much it should think first, from `.env` (MODEL-01, MODEL-04). */
export type ModelSettings = { url: string; name: string; key?: string; reasoning?: string };

/** A tool the model can use. `parameters` is a JSON Schema. */
export type Tool = { name: string; description: string; parameters: object };

/** One use of a tool. The model writes `arguments`, so it may not be the JSON it should be. */
export type ToolCall = { id: string; name: string; arguments: string };

export type Reply = {
  content: string;
  toolCalls: ToolCall[];
  /** Why the model stopped, as its service put it. Missing if it didn't say. */
  finishReason?: string;
};

export type Message =
  | { role: "system" | "user"; content: string }
  | ({ role: "assistant" } & Pick<Reply, "content"> & Partial<Reply>)
  | { role: "tool"; toolCallId: string; content: string; failedBy?: FailedBy };

/** What made a tool call fail. The model is told in words, so this isn't sent to it. */
export type FailedBy = "model" | "stockfish";

export type Model = {
  /**
   * The model's next message. If `signal` stops it, the error is the signal's reason. When it
   * can't use tools any more, keep `tools` and set `canUseTools` to false. Leaving them out would
   * change the start of the prompt, which many services keep so they don't have to read it again.
   */
  chat: (
    messages: readonly Message[],
    options?: { tools?: readonly Tool[]; canUseTools?: boolean; signal?: AbortSignal },
  ) => Promise<Reply>;
};

/** The model's service can't be used just now, whatever it's asked. The evals tell this apart. */
export class UnavailableError extends Error {}

/** A key that's refused, a missing address, too many requests, or a service that's down. */
const UNAVAILABLE = [401, 403, 404, 429, 502, 503, 504];

/** Talks to a model through an OpenAI-style API. */
export function createModel({ url, name, key, reasoning }: ModelSettings): Model {
  const address = addressOf(url, "chat/completions");
  const headers = { "Content-Type": "application/json", ...authorization(key) };

  return {
    async chat(messages, { tools, canUseTools = true, signal } = {}) {
      const body = JSON.stringify({
        model: name,
        messages: messages.map(toWire),
        tools: tools?.map((tool) => ({ type: "function", function: tool })),
        ...(!canUseTools && { tool_choice: "none" }),
        // Only if it's set, as some services refuse it.
        ...(reasoning && { reasoning_effort: reasoning }),
      });
      // The errors below never include the original one, or what the service said, as
      // either can repeat the key (MODEL-03).
      let response: Response;
      try {
        // Following a redirect would send the game to an address that isn't in the settings.
        const options: RequestInit = { method: "POST", headers, body, redirect: "error" };
        response = await fetch(address, { ...options, signal });
      } catch {
        signal?.throwIfAborted();
        throw new UnavailableError("The AI model couldn't be reached");
      }
      if (!response.ok) {
        const problem = `The AI model's service gave an error (${response.status})`;
        throw UNAVAILABLE.includes(response.status)
          ? new UnavailableError(problem)
          : new Error(problem);
      }
      let reply: Reply | undefined;
      try {
        reply = readReply(await response.json());
      } catch {
        signal?.throwIfAborted();
      }
      if (!reply) throw new Error("The AI model's reply couldn't be read");
      return reply;
    },
  };
}

/** The names of the service's models, or nothing if it doesn't give them. */
export async function listModels(
  { url, key }: ModelSettings,
  signal: AbortSignal,
): Promise<unknown[] | undefined> {
  const options: RequestInit = { headers: authorization(key), redirect: "error", signal };
  const response = await fetch(addressOf(url, "models"), options);
  const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
  if (!response.ok || !Array.isArray(body?.data)) return undefined;
  return body.data.map((model: { id?: unknown } | null) => model?.id);
}

const addressOf = (url: string, path: string) => `${url.replace(/\/+$/, "")}/${path}`;

const authorization = (key?: string): Record<string, string> =>
  key?.trim() ? { Authorization: `Bearer ${key.trim()}` } : {};

/** A message the way the API writes it. */
function toWire(message: Message) {
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role !== "assistant" || !message.toolCalls?.length) {
    return { role: message.role, content: message.content };
  }
  const calls = message.toolCalls.map(({ id, name, arguments: args }) => ({
    id,
    type: "function",
    function: { name, arguments: isJsonObject(args) ? args : "{}" },
  }));
  return { role: "assistant", content: message.content, tool_calls: calls };
}

/** A service may refuse the whole conversation if a call's arguments aren't one (AGENT-03). */
function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** The parts of the API's reply that are used, before they've been checked. */
type Unchecked = {
  choices?: {
    message?: { content?: unknown; tool_calls?: unknown };
    finish_reason?: unknown;
  }[];
} | null;

/** The model's message, or nothing if the reply isn't in the API's format. */
function readReply(body: Unchecked): Reply | undefined {
  const choice = body?.choices?.[0];
  const message = choice?.message;
  if (!message) return undefined;
  const content = message.content ?? "";
  const calls = message.tool_calls ?? [];
  if (typeof content !== "string" || !Array.isArray(calls)) return undefined;
  const toolCalls = calls.map(readCall);
  if (!toolCalls.every((call) => call !== undefined)) return undefined;
  const reason = choice.finish_reason;
  const finishReason = typeof reason === "string" ? reason : undefined;
  return { content, toolCalls, finishReason };
}

function readCall(call: {
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
}): ToolCall | undefined {
  const id = call?.id;
  const name = call?.function?.name;
  // Some services leave out the arguments when there aren't any.
  const args = call?.function?.arguments ?? "{}";
  if (typeof id !== "string" || typeof name !== "string" || typeof args !== "string") {
    return undefined;
  }
  return { id, name, arguments: args };
}
