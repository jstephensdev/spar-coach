import { inspect } from "node:util";
import { afterEach, expect, test, vi } from "vitest";
import { createModel, UnavailableError, type Message, type Tool } from "../../../src/core/model";

const SETTINGS = { url: "http://model.test/v1", name: "some/model" };
const HELLO: Message[] = [{ role: "user", content: "Hello" }];

/** Has the service give this reply, and returns what it was sent. */
function serviceSays(body: unknown, status = 200) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(text, { status }));
  vi.stubGlobal("fetch", fetch);
  return {
    url: () => fetch.mock.calls[0]![0],
    options: () => fetch.mock.calls[0]![1]!,
    body: () => JSON.parse(String(fetch.mock.calls[0]![1]!.body)),
  };
}

const answer = (message: object) => ({ choices: [{ message: { role: "assistant", ...message } }] });

afterEach(() => vi.unstubAllGlobals());

test("MODEL-02: it asks the model in the settings, at the address in the settings", async () => {
  const sent = serviceSays(answer({ content: "Hi" }));

  const reply = await createModel(SETTINGS).chat(HELLO);

  expect(reply).toEqual({ content: "Hi", toolCalls: [] });
  expect(sent.url()).toBe("http://model.test/v1/chat/completions");
  expect(sent.options().method).toBe("POST");
  expect(sent.body()).toEqual({ model: "some/model", messages: HELLO });
});

test("MODEL-02: an address that ends with a slash works too", async () => {
  const sent = serviceSays(answer({ content: "Hi" }));

  await createModel({ ...SETTINGS, url: "http://model.test/v1/" }).chat(HELLO);

  expect(sent.url()).toBe("http://model.test/v1/chat/completions");
});

test("MODEL-02: why the model stopped is kept the way the service wrote it", async () => {
  serviceSays({ choices: [{ message: { content: "Hi" }, finish_reason: "length" }] });

  const reply = await createModel(SETTINGS).chat(HELLO);

  expect(reply).toEqual({ content: "Hi", toolCalls: [], finishReason: "length" });
});

test("MODEL-02: a reply that doesn't say why the model stopped is still read", async () => {
  serviceSays({ choices: [{ message: { content: "Hi" }, finish_reason: null }] });

  const reply = await createModel(SETTINGS).chat(HELLO);

  expect(reply).toEqual({ content: "Hi", toolCalls: [] });
});

test("MODEL-04: how much to think is sent if it's set", async () => {
  const sent = serviceSays(answer({ content: "Hi" }));

  await createModel({ ...SETTINGS, reasoning: "none" }).chat(HELLO);

  expect(sent.body()).toEqual({
    model: "some/model",
    messages: HELLO,
    reasoning_effort: "none",
  });
});

test("AGENT-02: tools are offered, and the calls it makes are read", async () => {
  const tool: Tool = { name: "look", description: "Looks.", parameters: { type: "object" } };
  const call = { id: "c1", type: "function", function: { name: "look", arguments: '{"at":3}' } };
  const sent = serviceSays(answer({ content: null, tool_calls: [call] }));

  const reply = await createModel(SETTINGS).chat(HELLO, { tools: [tool] });

  expect(sent.body().tools).toEqual([{ type: "function", function: tool }]);
  expect(reply).toEqual({
    content: "",
    toolCalls: [{ id: "c1", name: "look", arguments: '{"at":3}' }],
  });
});

test("AGENT-05: tools can be offered but not used, which leaves the rest of the request the same", async () => {
  const tool: Tool = { name: "look", description: "Looks.", parameters: { type: "object" } };
  const sent = serviceSays(answer({ content: "Hi" }));

  await createModel(SETTINGS).chat(HELLO, { tools: [tool], canUseTools: false });

  expect(sent.body()).toEqual({
    model: "some/model",
    messages: HELLO,
    tools: [{ type: "function", function: tool }],
    tool_choice: "none",
  });
});

test("AGENT-03: a call without arguments is still read", async () => {
  serviceSays(answer({ tool_calls: [{ id: "c1", type: "function", function: { name: "look" } }] }));

  const reply = await createModel(SETTINGS).chat(HELLO);

  expect(reply.toolCalls).toEqual([{ id: "c1", name: "look", arguments: "{}" }]);
});

test("AGENT-03: a call and its result are sent back the way the service writes them", async () => {
  const sent = serviceSays(answer({ content: "Done" }));

  await createModel(SETTINGS).chat([
    ...HELLO,
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "look", arguments: "{}" }] },
    { role: "tool", toolCallId: "c1", content: "Nothing there", failedBy: "model" },
    { role: "assistant", content: "I see" },
  ]);

  expect(sent.body().messages.slice(1)).toEqual([
    {
      role: "assistant",
      content: "",
      tool_calls: [{ id: "c1", type: "function", function: { name: "look", arguments: "{}" } }],
    },
    { role: "tool", tool_call_id: "c1", content: "Nothing there" },
    { role: "assistant", content: "I see" },
  ]);
});

test.each(["{bad", "", "null", "[1]"])(
  "AGENT-03: arguments that a service couldn't read, such as %j, are sent back empty",
  async (args) => {
    const sent = serviceSays(answer({ content: "Sorry" }));

    await createModel(SETTINGS).chat([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "look", arguments: args }] },
      { role: "tool", toolCallId: "c1", content: "Error: the arguments aren't valid JSON." },
    ]);

    expect(sent.body().messages[0].tool_calls[0].function).toEqual({
      name: "look",
      arguments: "{}",
    });
  },
);

test.each([
  ["set", "abc", "Bearer abc"],
  ["set, with spaces around it", " abc ", "Bearer abc"],
  ["blank", "", null],
  ["only spaces", " ", null],
  ["missing", undefined, null],
])("MODEL-01: with the key %s, it's sent only if there is one", async (_, key, expected) => {
  const sent = serviceSays(answer({ content: "Hi" }));

  await createModel({ ...SETTINGS, key }).chat(HELLO);

  expect(new Headers(sent.options().headers).get("authorization")).toBe(expected);
});

test("PRIVATE-01: it doesn't follow the service to another address", async () => {
  const sent = serviceSays(answer({ content: "Hi" }));

  await createModel(SETTINGS).chat(HELLO);

  expect(sent.options().redirect).toBe("error");
});

test("AGENT-06: a call can be stopped, and says why it was", async () => {
  vi.stubGlobal("fetch", (_: string, { signal }: RequestInit) => {
    return new Promise((_, reject) =>
      signal!.addEventListener("abort", () => reject(signal!.reason)),
    );
  });
  const stop = new AbortController();
  const reason = new Error("Out of time");

  const reply = createModel(SETTINGS).chat(HELLO, { signal: stop.signal });
  stop.abort(reason);

  await expect(reply).rejects.toBe(reason);
});

test.each([
  ["isn't JSON", "<html>"],
  ["has no choices", {}],
  ["has an empty list of choices", { choices: [] }],
  ["has no message", { choices: [{}] }],
  ["has content that isn't text", answer({ content: 5 })],
  ["has calls that aren't a list", answer({ tool_calls: {} })],
  ["has a call without an ID", answer({ tool_calls: [{ function: { name: "look" } }] })],
  ["has a call without a name", answer({ tool_calls: [{ id: "c1", function: {} }] })],
])("PAGE-11: a reply that %s is an error", async (_, body) => {
  serviceSays(body);

  await expect(createModel(SETTINGS).chat(HELLO)).rejects.toThrow(
    "The AI model's reply couldn't be read",
  );
});

test("PAGE-11: an error from the service gives its number", async () => {
  serviceSays("Not found", 404);

  await expect(createModel(SETTINGS).chat(HELLO)).rejects.toThrow(
    "The AI model's service gave an error (404)",
  );
});

test("PAGE-11: a service that isn't there is an error", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));

  await expect(createModel(SETTINGS).chat(HELLO)).rejects.toThrow(
    "The AI model couldn't be reached",
  );
});

/** Everything that printing or logging this error could show. */
const everythingIn = (error: unknown) => inspect(error, { depth: null, showHidden: true });

test.each([
  [401, true],
  [429, true],
  [503, true],
  [400, false],
  [500, false],
])("error %i means the service can't be used: %s", async (status, isUnavailable) => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status }));
  const model = createModel({ url: "http://model.test/v1", name: "some/model" });

  const error: unknown = await model.chat([]).catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(Error);
  expect(error instanceof UnavailableError).toBe(isUnavailable);
});

test("MODEL-03: the key isn't in the error when a service repeats it", async () => {
  serviceSays({ error: "Incorrect API key: top-secret" }, 401);

  const error = await createModel({ ...SETTINGS, key: "top-secret" })
    .chat(HELLO)
    .catch((error: unknown) => error);

  expect(error).toBeInstanceOf(Error);
  expect(everythingIn(error)).not.toContain("top-secret");
});

test("MODEL-03: the key isn't in the error when it can't be sent, nor in the model", async () => {
  // The real fetch refuses this key, and quotes it, before it connects to anything.
  const model = createModel({
    url: "http://127.0.0.1:9/v1",
    name: "some/model",
    key: "top\nsecret",
  });

  const error = await model.chat(HELLO).catch((error: unknown) => error);

  expect(error).toBeInstanceOf(Error);
  expect(everythingIn(error)).not.toContain("secret");
  expect(everythingIn(model)).not.toContain("secret");
});
