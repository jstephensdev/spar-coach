/** Where the model is, from `.env` (MODEL-01). */
export type ModelSettings = { url: string; name: string; key?: string };

/** A tool the model can use. `parameters` is a JSON Schema. */
export type Tool = { name: string; description: string; parameters: object };

/** One use of a tool. The model writes `arguments`, so it may not be the JSON it should be. */
export type ToolCall = { id: string; name: string; arguments: string };

export type Reply = { content: string; toolCalls: ToolCall[] };

export type Message =
  | { role: "system" | "user"; content: string }
  | ({ role: "assistant" } & Pick<Reply, "content"> & Partial<Reply>)
  | { role: "tool"; toolCallId: string; content: string };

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

/** Talks to a model through an OpenAI-style API. */
export function createModel({ url, name, key }: ModelSettings): Model {
  const token = key?.trim();
  const address = `${url.replace(/\/+$/, "")}/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    ...(token && { Authorization: `Bearer ${token}` }),
  };

  return {
    async chat(messages, { tools, canUseTools = true, signal } = {}) {
      const body = JSON.stringify({
        model: name,
        messages: messages.map(toWire),
        tools: tools?.map((tool) => ({ type: "function", function: tool })),
        ...(!canUseTools && { tool_choice: "none" }),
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
        throw new Error("The AI model couldn't be reached");
      }
      if (!response.ok) {
        throw new Error(`The AI model's service gave an error (${response.status})`);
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
  choices?: { message?: { content?: unknown; tool_calls?: unknown } }[];
} | null;

/** The model's message, or nothing if the reply isn't in the API's format. */
function readReply(body: Unchecked): Reply | undefined {
  const message = body?.choices?.[0]?.message;
  if (!message) return undefined;
  const content = message.content ?? "";
  const calls = message.tool_calls ?? [];
  if (typeof content !== "string" || !Array.isArray(calls)) return undefined;
  const toolCalls = calls.map(readCall);
  return toolCalls.every((call) => call !== undefined) ? { content, toolCalls } : undefined;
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
