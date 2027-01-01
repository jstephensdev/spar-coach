import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "../../../src/server/connection";

const NAME = "google/gemma-4-e4b";
const LOCAL = { MODEL_URL: "http://host.docker.internal:1234/v1", MODEL_NAME: NAME };
const KEY = "made-up-key";

/** Has the model's service give this answer. No real one is ever asked. */
function serviceGives(answer: () => Promise<Response>) {
  const service = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", service);
  return service;
}
const json =
  (body: unknown, status = 200) =>
  async () =>
    Response.json(body, { status });
const lists = (...ids: string[]) => json({ data: ids.map((id) => ({ id })) });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test.each([
  ["nothing", {}],
  ["blanks", { MODEL_URL: "", MODEL_NAME: " ", MODEL_KEY: "" }],
])("MODEL-01: with %s set, there's no coach and nothing is wrong", (_, env) => {
  expect(connect(env)).toEqual({});
});

test.each([
  ["MODEL_NAME", { MODEL_URL: LOCAL.MODEL_URL }],
  ["MODEL_URL", { MODEL_URL: "  ", MODEL_NAME: NAME }],
])("MODEL-01: if only %s is missing, it says so", (missing, env) => {
  expect(connect(env)).toEqual({ problem: `${missing} is missing from .env.` });
});

test.each(["localhost:1234/v1", "not an address", "file:///etc/hosts"])(
  "MODEL-01: %s isn't an address that can be used",
  (MODEL_URL) => {
    const problem = "MODEL_URL in .env must be an address that starts with http:// or https://.";
    expect(connect({ ...LOCAL, MODEL_URL })).toEqual({ problem });
  },
);

test.each([
  ["http://host.docker.internal:1234/v1", undefined],
  ["http://localhost:1234/v1", undefined],
  ["http://127.0.0.1:1234/v1", undefined],
  ["http://[::1]:1234/v1", undefined],
  ["http://192.168.1.20:1234/v1", "192.168.1.20"],
  ["https://someone:secret@api.model.test/v1?key=secret", "api.model.test"],
  ["https://localhost.model.test/v1", "localhost.model.test"],
])("PRIVATE-04: with a model at %s, games are sent to %s", (MODEL_URL, sentTo) => {
  expect(connect({ ...LOCAL, MODEL_URL }).coach?.sentTo).toBe(sentTo);
});

test("PAGE-02: a model that its service lists is connected", async () => {
  const service = serviceGives(lists("another/model", NAME));
  const { coach } = connect({ ...LOCAL, MODEL_KEY: KEY });

  expect(coach!.name).toBe(NAME);
  expect(await coach!.findProblem()).toBeUndefined();
  const [address, options] = service.mock.calls[0]!;
  expect(address).toBe("http://host.docker.internal:1234/v1/models");
  expect(options).toMatchObject({
    headers: { Authorization: `Bearer ${KEY}` },
    redirect: "error",
  });
});

test.each([
  ["set", "none", "none"],
  ["set, with spaces around it", " none ", "none"],
  ["blank", " ", undefined],
  ["missing", undefined, undefined],
])("MODEL-04: with MODEL_REASONING %s, %j is sent as %j", async (_, MODEL_REASONING, expected) => {
  const service = serviceGives(json({ choices: [{ message: { content: "Hi" } }] }));

  await connect({ ...LOCAL, MODEL_REASONING }).coach!.model.chat([
    { role: "user", content: "Hello" },
  ]);

  const sent = JSON.parse(String(service.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  expect(sent.reasoning_effort).toBe(expected);
  expect("reasoning_effort" in sent).toBe(expected !== undefined);
});

const NOT_REACHED = /^It can't be reached\. Check that LM Studio, or whatever runs it, is on/;
const NO_LIST = /^Its service didn't give a list of models\. Check MODEL_URL/;

test.each([
  ["can't be reached", () => Promise.reject(new TypeError(`failed ${KEY}`)), NOT_REACHED],
  ["refuses the key", json({ error: KEY }, 401), NO_LIST],
  ["answers with something else", json({ error: "Unexpected endpoint" }), NO_LIST],
  ["answers with a web page", async () => new Response("<html>"), NO_LIST],
  ["answers with nothing", json(null), NO_LIST],
  ["doesn't list the model", lists("another/model"), /^Its service doesn't list that model\./],
  ["lists something odd", json({ data: [null, 3] }), /^Its service doesn't list that model\./],
])("PAGE-02, MODEL-03: if the service %s, it says what to do", async (_, answer, problem) => {
  const failed = vi.spyOn(console, "error").mockImplementation(() => {});
  serviceGives(answer);

  const found = await connect({ ...LOCAL, MODEL_KEY: KEY }).coach!.findProblem();

  expect(found).toMatch(problem);
  expect(found).not.toContain(KEY);
  expect(JSON.stringify([logged.mock.calls, failed.mock.calls])).not.toContain(KEY);
});

test("PAGE-02: if the address is localhost, it says how to write it for Docker", async () => {
  serviceGives(() => Promise.reject(new TypeError("failed")));

  const { coach } = connect({ ...LOCAL, MODEL_URL: "http://localhost:1234/v1" });

  expect(await coach!.findProblem()).toContain("host.docker.internal, not localhost");
});

test("PAGE-02: a service that never answers counts as one that can't be reached", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  const service = vi.fn<typeof fetch>(async (_, options) => {
    options!.signal!.throwIfAborted();
    return Response.json({});
  });
  vi.stubGlobal("fetch", service);

  expect(await connect(LOCAL).coach!.findProblem()).toMatch(NOT_REACHED);
  expect(timeout).toHaveBeenCalledWith(3_000);
});

test("AGENT-06, MODEL-03: each response's time is logged, and nothing else about it", async () => {
  vi.useFakeTimers();
  serviceGives(async () => {
    vi.advanceTimersByTime(4_240);
    return Response.json({ choices: [{ message: { content: "Private words" } }] });
  });
  const { model } = connect({ ...LOCAL, MODEL_KEY: KEY }).coach!;

  expect(await model.chat([{ role: "user", content: "Hello" }])).toMatchObject({
    content: "Private words",
  });

  expect(logged.mock.calls).toEqual([["The AI model took 4.2 seconds to respond"]]);
});

test("AGENT-06: a response that fails is timed too", async () => {
  vi.useFakeTimers();
  serviceGives(async () => {
    vi.advanceTimersByTime(1_000);
    return new Response("", { status: 500 });
  });

  const chat = connect(LOCAL).coach!.model.chat([{ role: "user", content: "Hello" }]);

  await expect(chat).rejects.toThrow("The AI model's service gave an error (500)");
  expect(logged.mock.calls).toEqual([["The AI model failed after 1.0 seconds"]]);
});
