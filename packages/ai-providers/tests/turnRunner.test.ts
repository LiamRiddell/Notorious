/**
 * @module
 * One turn over a model (agent-chat.md 14.3): words stream, calls run through the gateway
 * callback one by one, and every ending, a failure and Stop included, is an `end` event and never
 * a throw. The model is a scripted SDK language model, so the SDK's own loop (`streamText`) runs
 * for real: what is proven here is what the SDK does with our tools, our cap and our signal.
 */
import { assert, assertEquals } from "@std/assert";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { isNotoriousError } from "@notorious/validation/errors";
import { ModelStalledError } from "../src/modelErrors.ts";
import type { CapabilityNotice, ProviderToolCall } from "../src/providerTypes.ts";
import type { CapableModel } from "../src/sdkAdapter.ts";
import {
  FAILED_CALL_SENTENCE,
  REFUSED_CALL_SENTENCE,
  runTurn,
  sentenceOfOutcome,
  type TurnEvent,
  type TurnOptions,
} from "../src/turnRunner.ts";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";
import { MOVE_TOOL_REQUEST, providerFor, toolCallStream } from "./support.ts";

const CALL: ProviderToolCall = { id: "c1", name: "board_block_move", input: { id: "b1", x: 1 } };

/**
 * What a scripted step plays: words, a call, the finish, a notice for the model to give, or an
 * error to throw.
 */
type Played =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "call"; readonly call: ProviderToolCall }
  | {
    readonly type: "finish";
    readonly reason: "stop" | "length" | "content-filter" | "tool-calls";
  }
  | { readonly type: "notice"; readonly notice: CapabilityNotice }
  | Error;

const STOP: Played = { type: "finish", reason: "stop" };
const CALLS: Played = { type: "finish", reason: "tool-calls" };

/**
 * One scripted step as the parts of an SDK stream.
 */
function partsOf(step: readonly Played[]): LanguageModelV4StreamPart[] {
  const parts: LanguageModelV4StreamPart[] = [{ type: "stream-start", warnings: [] }];
  for (const played of step) {
    if (!(played instanceof Error)) parts.push(...partsOfPlayed(played));
  }
  return parts;
}

/**
 * The SDK stream parts of one thing a step plays.
 */
function partsOfPlayed(played: Exclude<Played, Error>): LanguageModelV4StreamPart[] {
  // Words are one block, a call is one part with its input as text, the finish carries token counts.
  if (played.type === "text") {
    return [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: played.text },
      { type: "text-end", id: "t" },
    ];
  }
  if (played.type === "call") {
    return [{
      type: "tool-call",
      toolCallId: played.call.id,
      toolName: played.call.name,
      input: JSON.stringify(played.call.input),
    }];
  }
  if (played.type === "notice") return [];
  return [{
    type: "finish",
    finishReason: { unified: played.reason, raw: played.reason },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  }];
}

/**
 * A model that plays one list per request (the last list again when the requests outnumber them)
 * and keeps the call options it was given.
 */
function scripted(steps: ReadonlyArray<ReadonlyArray<Played>>) {
  const requests: LanguageModelV4CallOptions[] = [];
  let pending: CapabilityNotice[] = [];
  const language: LanguageModelV4 = {
    specificationVersion: "v4",
    provider: "scripted",
    modelId: "m",
    supportedUrls: {},
    doGenerate: () => Promise.reject(new RangeError("the script streams")),
    doStream: (options) => {
      requests.push(options);
      const step = steps[Math.min(requests.length - 1, steps.length - 1)] ?? [];
      pending = step.flatMap((played) =>
        !(played instanceof Error) && played.type === "notice" ? [played.notice] : []
      );
      const failure = step.find((played) => played instanceof Error);
      const parts = partsOf(step);
      // The parts come out first and the failure after them, as a connection that drops does.
      const stream = ReadableStream.from(
        (async function* () {
          yield* parts;
          if (failure !== undefined) throw failure;
        })(),
      );
      return Promise.resolve({ stream });
    },
  };
  const model: CapableModel = {
    model: language,
    takeNotices: () => {
      const taken = pending;
      pending = [];
      return taken;
    },
  };
  return { model, requests };
}

async function run(options: Partial<TurnOptions> & { model: CapableModel }): Promise<TurnEvent[]> {
  const events: TurnEvent[] = [];
  for await (
    const event of runTurn({
      messages: MOVE_TOOL_REQUEST.messages,
      tools: MOVE_TOOL_REQUEST.tools,
      executeTool: () => Promise.resolve({ ok: true, text: "moved" }),
      signal: new AbortController().signal,
      ...options,
    })
  ) events.push(event);
  return events;
}

/**
 * Every start has its end, no end is twice, and no event carries an id past what the history keeps.
 */
function assertWellFormed(events: readonly TurnEvent[]): void {
  const open = new Set<string>();
  for (const event of events) {
    if (event.type === "step.start") open.add(event.callId);
    if (event.type === "step.end") open.delete(event.callId);
    if (event.type === "step.start" || event.type === "step.end") {
      assert(event.callId.length <= 128, "an id past 128 characters reached the host");
    }
  }
  assertEquals([...open], [], "a start was never closed");
}

/**
 * The messages a request carried, as roles, for the checks on what goes back to the model.
 */
function rolesOf(request: LanguageModelV4CallOptions | undefined): string[] {
  return (request?.prompt ?? []).map((message) => message.role);
}

Deno.test("a turn that only answers streams its words and ends answered", async () => {
  const { model } = scripted([[
    { type: "text", text: "Hi there" },
    STOP,
  ]]);
  assertEquals(await run({ model }), [
    { type: "text", text: "Hi there" },
    { type: "end", outcome: "answered" },
  ]);
});

Deno.test("a call runs through the gateway, its result goes back, and the model answers", async () => {
  // Two requests: the first asks for the call, the second carries its result and gets the words.
  const { model, requests } = scripted([
    [{ type: "call", call: CALL }, CALLS],
    [{ type: "text", text: "Done." }, STOP],
  ]);
  const ran: string[] = [];
  const events = await run({
    model,
    executeTool: (call) => {
      ran.push(call.name);
      return Promise.resolve({ ok: true, text: "moved b1" });
    },
  });
  assertEquals(events.map((event) => event.type), ["step.start", "step.end", "text", "end"]);
  assertEquals(events[0], { type: "step.start", callId: "c1", name: "board_block_move", count: 1 });
  assertEquals(ran, ["board_block_move"]);
  const second = requests[1]?.prompt ?? [];
  const result = second.at(-1);
  assertEquals(result?.role, "tool");
  assertEquals(
    JSON.stringify(result?.content),
    '[{"type":"tool-result","toolCallId":"c1","toolName":"board_block_move",' +
      '"output":{"type":"text","value":"moved b1"}}]',
  );
  assertEquals(second.at(-2)?.role, "assistant");
});

Deno.test("a call the gateway refuses is told to the model as the sentence it was given", async () => {
  const { model, requests } = scripted([[{ type: "call", call: CALL }, CALLS], [{
    type: "text",
    text: "ok",
  }, STOP]]);
  const events = await run({
    model,
    executeTool: () => Promise.resolve({ ok: false, text: "The person did not allow that." }),
  });
  assertEquals(events.find((event) => event.type === "step.end"), {
    type: "step.end",
    callId: "c1",
    outcome: "refused",
    sentence: "The person did not allow that.",
  });
  assertEquals(JSON.stringify(requests[1]?.prompt.at(-1)).includes("did not allow"), true);
});

Deno.test("sentenceOfOutcome: the core's fence and cut note are not the person's words, and a plain sentence is left alone", () => {
  assertEquals(
    sentenceOfOutcome(
      "RESULT call_tool\nRefused: the person did not allow this change.\nEND RESULT",
    ),
    "Refused: the person did not allow this change.",
  );
  assertEquals(
    sentenceOfOutcome("RESULT x\nline one\nline two\n(cut)\nEND RESULT"),
    "line one line two",
  );
  assertEquals(sentenceOfOutcome("That call was refused."), "That call was refused.");
  assertEquals(sentenceOfOutcome(""), "");
  assertEquals(sentenceOfOutcome("RESULT\nEND RESULT"), "");
  // A result that is only an END marker or only whitespace never loops and never throws.
  assertEquals(sentenceOfOutcome("END RESULT"), "");
  assertEquals(sentenceOfOutcome("  \n \n"), "");
  // Text of a block that mentions the markers in the middle is kept.
  assertEquals(
    sentenceOfOutcome("RESULT a\nsee END RESULT here\nEND RESULT"),
    "see END RESULT here",
  );
});

Deno.test("a refused step says the core's sentence, not the fence the model reads", async () => {
  // The model asks for a tool, the core refuses it, and the step shows the refusal's own words.
  const server = startFixtureServer(() => ({
    contentType: "text/event-stream",
    body: toolCallStream("board_block_move", `{"id":"b1"}`),
  }));
  try {
    const { provider } = providerFor(server.address);
    const events: TurnEvent[] = [];
    for await (
      const event of runTurn({
        model: provider,
        messages: MOVE_TOOL_REQUEST.messages,
        tools: MOVE_TOOL_REQUEST.tools,
        maxSteps: 1,
        signal: new AbortController().signal,
        executeTool: () =>
          Promise.resolve({
            ok: false,
            text: "RESULT call_tool\nRefused: the person did not allow this change.\nEND RESULT",
          }),
      })
    ) events.push(event);
    const ended = events.find((event) => event.type === "step.end");
    assertEquals(
      ended?.type === "step.end" ? ended.sentence : null,
      "Refused: the person did not allow this change.",
    );
  } finally {
    await server.close();
  }
});

Deno.test("a call to a tool that was not offered is refused and never executed", async () => {
  // The SDK answers the unknown tool itself; the gateway callback must not run.
  const { model } = scripted([
    [{ type: "call", call: { ...CALL, name: "app_keys_unlock" } }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  let executed = 0;
  const events = await run({
    model,
    executeTool: () => {
      executed += 1;
      return Promise.resolve({ ok: true, text: "" });
    },
  });
  assertEquals(executed, 0);
  assertEquals(events.find((event) => event.type === "step.end"), {
    type: "step.end",
    callId: "c1",
    outcome: "refused",
    sentence: REFUSED_CALL_SENTENCE,
  });
  assertEquals(
    events.find((event) => event.type === "step.end" && event.outcome === "refused")?.type,
    "step.end",
  );
  assertEquals(events.at(-1), { type: "end", outcome: "answered" });
});

Deno.test("a call with a prototype name is a refused step, and the turn goes on", async () => {
  const { model, requests } = scripted([
    [{ type: "call", call: { ...CALL, name: "__proto__" } }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  const events = await run({ model });
  assertEquals(
    events.some((event) => event.type === "step.end" && event.outcome === "refused"),
    true,
  );
  assertEquals(requests.length, 2, "the model is asked again");
  assertEquals(events.at(-1), { type: "end", outcome: "answered" });
});

Deno.test("a gateway callback that throws fails the step, not the turn", async () => {
  const { model } = scripted([[{ type: "call", call: CALL }, CALLS], [{
    type: "text",
    text: "sorry",
  }, STOP]]);
  const events = await run({
    model,
    executeTool: () => Promise.reject(new TypeError("boom with sk-secret")),
  });
  assertEquals(events.find((event) => event.type === "step.end"), {
    type: "step.end",
    callId: "c1",
    outcome: "failed",
    sentence: FAILED_CALL_SENTENCE,
  });
  assertEquals(JSON.stringify(events).includes("sk-secret"), false);
  assertEquals(events.at(-1), { type: "end", outcome: "answered" });
});

/**
 * A model that asks for one new call on every request, finishing each request with the given word.
 */
function asking(finish: Played, counter: { asked: number }): CapableModel {
  const { model } = scripted([[STOP]]);
  return {
    takeNotices: () => [],
    model: {
      ...model.model,
      doStream: () => {
        counter.asked += 1;
        const id = `n${counter.asked}`;
        const parts = partsOf([{ type: "call", call: { ...CALL, id } }, finish]);
        return Promise.resolve({
          stream: ReadableStream.from(parts),
        });
      },
    },
  };
}

Deno.test("a model that never stops asking is held to the cap of requests", async () => {
  const counter = { asked: 0 };
  let executed = 0;
  const executeTool = () => {
    executed += 1;
    return Promise.resolve({ ok: true, text: "x" });
  };
  const events = await run({ model: asking(CALLS, counter), executeTool });
  assertEquals(counter.asked, 16);
  assertEquals(executed, 16);
  assertEquals(events.at(-1), { type: "end", outcome: "step-limit" });
  assertWellFormed(events);
  assertEquals((await run({ model: asking(CALLS, counter), executeTool, maxSteps: 3 })).at(-1), {
    type: "end",
    outcome: "step-limit",
  });
});

Deno.test("a server that finishes its last step with stop while carrying a call still hits the step limit", async () => {
  // Ollama's habit: the calls are there, the finish word says stop.
  const counter = { asked: 0 };
  const events = await run({ model: asking(STOP, counter), maxSteps: 4 });
  assertEquals(counter.asked, 4);
  assertEquals(events.at(-1), { type: "end", outcome: "step-limit" });
});

Deno.test("a call in a reply cut at its length is never started, so no step is left open", async () => {
  const { model } = scripted([[
    { type: "text", text: "Moving" },
    { type: "call", call: CALL },
    { type: "finish", reason: "length" },
  ]]);
  let executed = 0;
  const events = await run({
    model,
    executeTool: () => {
      executed += 1;
      return Promise.resolve({ ok: true, text: "x" });
    },
  });
  assertEquals(executed, 0);
  assertEquals(events.map((event) => event.type), ["text", "end"]);
  assertEquals(events.at(-1), { type: "end", outcome: "answered", truncated: "length" });
});

Deno.test("a call with an id past what the history keeps is refused with no start and no long id", async () => {
  const { model } = scripted([
    [{ type: "call", call: { ...CALL, id: "x".repeat(200) } }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  const events = await run({ model });
  assertEquals(events.filter((event) => event.type === "step.start"), []);
  assertEquals(events.filter((event) => event.type === "step.end").length, 1);
  assertWellFormed(events);
});

Deno.test("a model that fails mid-stream ends the turn failed with its typed error, words kept", async () => {
  const { model } = scripted([[
    { type: "text", text: "Part" },
    new ModelStalledError(10, false),
  ]]);
  const events = await run({ model });
  assertEquals(events[0], { type: "text", text: "Part" });
  const end = events.at(-1);
  assert(
    end?.type === "end" && end.outcome === "failed" && isNotoriousError(end.error, "model.stalled"),
  );
});

Deno.test("a model that throws a plain Error ends the turn failed as an unexpected error, never a throw", async () => {
  const { model } = scripted([[new RangeError("bug")]]);
  const events = await run({ model });
  const end = events.at(-1);
  assert(
    end?.type === "end" && end.outcome === "failed" && isNotoriousError(end.error, "unexpected"),
  );
});

Deno.test("Stop ends the turn stopped, and a call waiting for approval is let go", async () => {
  const stop = new AbortController();
  const { model } = scripted([[{ type: "call", call: CALL }, CALLS]]);
  const turn = run({
    model,
    signal: stop.signal,
    executeTool: (_call, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("held")), { once: true })
      ),
  });
  setTimeout(() => stop.abort(), 20);
  // The call began and was let go; no refusal is told for it, and the turn ends stopped.
  assertEquals(await turn, [
    { type: "step.start", callId: "c1", name: "board_block_move", count: 1 },
    { type: "end", outcome: "stopped" },
  ]);
});

Deno.test("Stop before the first request ends stopped and asks for nothing", async () => {
  const stop = new AbortController();
  stop.abort();
  const { model, requests } = scripted([[STOP]]);
  assertEquals(await run({ model, signal: stop.signal }), [{ type: "end", outcome: "stopped" }]);
  assertEquals(requests.length, 0);
});

const SECOND_CALL: ProviderToolCall = { id: "c2", name: "board_block_move", input: { id: "b2" } };

Deno.test("Stop between two calls: the second is never posted to the gateway, and the turn ends stopped", async () => {
  const stop = new AbortController();
  const { model, requests } = scripted([[
    { type: "call", call: CALL },
    { type: "call", call: SECOND_CALL },
    CALLS,
  ]]);
  const ran: string[] = [];
  const events = await run({
    model,
    signal: stop.signal,
    executeTool: (call) => {
      ran.push(call.id);
      stop.abort();
      return Promise.resolve({ ok: true, text: "moved" });
    },
  });
  assertEquals(ran, ["c1"]);
  assertEquals(events, [
    { type: "step.start", callId: "c1", name: "board_block_move", count: 1 },
    { type: "step.end", callId: "c1", outcome: "done", sentence: "" },
    { type: "end", outcome: "stopped" },
  ]);
  assertEquals(requests.length, 1, "no request is made after Stop");
});

/**
 * A turn read the way the core reads it: each event is handled, slowly if asked, before the next is
 * asked for, and the tool callback records what the reader had heard when the call reached it.
 */
async function readSlowly(
  model: CapableModel,
  heardAtCall: string[][],
  delayMilliseconds: number,
): Promise<TurnEvent[]> {
  const events: TurnEvent[] = [];
  const heard: string[] = [];
  const turn = runTurn({
    messages: MOVE_TOOL_REQUEST.messages,
    tools: MOVE_TOOL_REQUEST.tools,
    executeTool: () => {
      heardAtCall.push([...heard]);
      return Promise.resolve({ ok: true, text: "moved" });
    },
    signal: new AbortController().signal,
    model,
  });
  for await (const event of turn) {
    if (event.type === "step.start") {
      // The consumer is slow to handle the start; the call must not have gone ahead of it.
      await new Promise((resolve) => setTimeout(resolve, delayMilliseconds));
      heard.push(event.callId);
    }
    events.push(event);
  }
  return events;
}

Deno.test("a call reaches the gateway only after its start was heard, however slow the reader", async () => {
  for (const delay of [0, 15]) {
    const { model } = scripted([
      [{ type: "call", call: CALL }, { type: "call", call: SECOND_CALL }, CALLS],
      [{ type: "text", text: "ok" }, STOP],
    ]);
    const heardAtCall: string[][] = [];
    const events = await readSlowly(model, heardAtCall, delay);
    // The first call saw its own start; the second saw both starts.
    assertEquals(heardAtCall, [["c1"], ["c1", "c2"]], `delay ${delay}`);
    assertWellFormed(events);
  }
});

Deno.test("a reader that stops listening leaves the waiting call unsent and the turn ends", async () => {
  const { model } = scripted([[{ type: "call", call: CALL }, CALLS]]);
  const ran: string[] = [];
  const turn = runTurn({
    messages: MOVE_TOOL_REQUEST.messages,
    tools: MOVE_TOOL_REQUEST.tools,
    executeTool: (call) => {
      ran.push(call.id);
      return Promise.resolve({ ok: true, text: "moved" });
    },
    signal: new AbortController().signal,
    model,
  });
  // Take the start and stop reading: the generator is closed with the call still waiting on it.
  const first = await turn.next();
  assertEquals(first.value, {
    type: "step.start",
    callId: "c1",
    name: "board_block_move",
    count: 1,
  });
  await turn.return(undefined);
  assertEquals(ran, [], "a call whose start was never heard must not run");
});

Deno.test("a refused call has no start to wait for and does not hold the turn", async () => {
  const { model } = scripted([
    [{ type: "call", call: { ...CALL, id: "bad id" } }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  const events = await run({ model });
  assertEquals(events.map((event) => event.type), ["step.end", "text", "end"]);
});

Deno.test("two calls of one step run one after the other, never together", async () => {
  const { model } = scripted([
    [{ type: "call", call: CALL }, { type: "call", call: SECOND_CALL }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  let running = 0;
  let most = 0;
  await run({
    model,
    executeTool: async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running -= 1;
      return { ok: true, text: "x" };
    },
  });
  assertEquals(most, 1);
});

Deno.test("more than sixteen calls in one step: the rest are refused and never run", async () => {
  // Eighteen calls with distinct ids in one reply; the gate runs the first sixteen.
  const calls: Played[] = Array.from({ length: 18 }, (_, index) => ({
    type: "call" as const,
    call: { ...CALL, id: `k${index}` },
  }));
  const { model } = scripted([[...calls, CALLS], [{ type: "text", text: "ok" }, STOP]]);
  let executed = 0;
  const events = await run({
    model,
    executeTool: () => {
      executed += 1;
      return Promise.resolve({ ok: true, text: "x" });
    },
  });
  assertEquals(executed, 16);
  assertEquals(
    events.filter((event) => event.type === "step.end" && event.outcome === "refused").length,
    2,
  );
  assertEquals(
    events.filter((event) => event.type === "step.start").length,
    16,
    "refused calls get no start",
  );
  assertWellFormed(events);
});

Deno.test("a call id used twice in a turn is refused the second time", async () => {
  const { model } = scripted([
    [{ type: "call", call: CALL }, CALLS],
    [{ type: "call", call: CALL }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  let executed = 0;
  await run({
    model,
    executeTool: () => {
      executed += 1;
      return Promise.resolve({ ok: true, text: "x" });
    },
  });
  assertEquals(executed, 1);
});

Deno.test("a reply cut at its length, or withheld, ends answered but marked truncated", async () => {
  for (
    const [reason, marked] of [["length", "length"], ["content-filter", "filtered"]] as const
  ) {
    const { model } = scripted([[{ type: "text", text: "Half a" }, { type: "finish", reason }]]);
    assertEquals((await run({ model })).at(-1), {
      type: "end",
      outcome: "answered",
      truncated: marked,
    });
  }
  const { model } = scripted([[{ type: "text", text: "Whole." }, STOP]]);
  assertEquals((await run({ model })).at(-1), { type: "end", outcome: "answered" });
});

Deno.test("a step of only refused calls and no words adds no empty assistant message", async () => {
  const { model, requests } = scripted([
    [{ type: "call", call: { ...CALL, name: "__proto__" } }, CALLS],
    [{ type: "text", text: "ok" }, STOP],
  ]);
  await run({ model });
  const empty = (requests[1]?.prompt ?? []).filter((message) =>
    message.role === "assistant" && message.content.length === 0
  );
  assertEquals(empty, []);
  assertEquals(rolesOf(requests[1]).includes("user"), true);
});

Deno.test("a slow first word gives one calm waiting event, then the words", async () => {
  const { model } = scripted([[{ type: "text", text: "Loaded." }, STOP]]);
  const language = model.model;
  const slow: CapableModel = {
    takeNotices: () => [],
    model: {
      ...language,
      doStream: async (options) => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        return await language.doStream(options);
      },
    },
  };
  const events = await run({ model: slow, waitingAfterMilliseconds: 20 });
  assertEquals(events.map((event) => event.type), ["waiting", "text", "end"]);
});

Deno.test("capability notices pass through to the turn", async () => {
  const { model } = scripted([[{ type: "notice", notice: "no-tools" }, {
    type: "text",
    text: "a",
  }, STOP]]);
  assertEquals((await run({ model }))[0], { type: "notice", notice: "no-tools" });
});

Deno.test("end to end over an Ollama-shaped server: a call, its result, then words", async () => {
  // The first request answers with a call and the second with words, as a real turn does.
  const server = startFixtureServer((_request, number) =>
    number === 1 ? fixtureAnswer("ollamaToolCall.sse") : fixtureAnswer("ollamaText.sse")
  );
  try {
    const { provider } = providerFor(server.address);
    const calls: ProviderToolCall[] = [];
    const events = await run({
      model: provider,
      executeTool: (call) => {
        calls.push(call);
        return Promise.resolve({ ok: true, text: "moved" });
      },
    });
    assertEquals(calls.map((call) => call.input), [{ id: "b1", x: 120 }]);
    assertEquals(
      events.filter((event) => event.type === "text").map((event) => event.text).join(""),
      "Three notes.",
    );
    assertEquals(events.at(-1), { type: "end", outcome: "answered" });
    assert(
      server.requests[1]?.body.includes('"tool_call_id"'),
      "the second request carried the result",
    );
  } finally {
    await server.close();
  }
});
