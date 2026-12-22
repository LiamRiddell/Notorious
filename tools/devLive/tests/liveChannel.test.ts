import { assert, assertEquals } from "@std/assert";
import { BuildOutput, combineReadings } from "../buildOutput.ts";
import { plainMessage, readBuildStatus } from "../events.ts";
import { LiveChannel, MAX_CONNECTIONS, MAX_QUEUED_MESSAGES } from "../liveChannel.ts";
import { stylesOf } from "../watchUpdates.ts";
import { LIVE_CLIENT } from "../liveClient.ts";
import { STYLE_SWAP_AFTER_EVENT, STYLE_SWAP_BEFORE_EVENT } from "../styleSwapEvents.ts";

/**
 * Reads what is waiting on a stream without waiting for more.
 */
async function drain(response: Response, count: number): Promise<string[]> {
  const reader = response.body?.getReader();
  assert(reader !== undefined);
  const decoder = new TextDecoder();
  let text = "";
  const found: string[] = [];
  while (found.length < count) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value);
    for (const part of text.split("\n\n").slice(0, -1)) {
      for (const line of part.split("\n")) {
        if (line.startsWith("data: ")) found.push(line.slice(6));
      }
    }
    text = text.slice(text.lastIndexOf("\n\n") + 2);
  }
  reader.releaseLock();
  return found;
}

Deno.test("live channel: a tab hears hello first, then each message as it is sent", async () => {
  const channel = new LiveChannel("build-1");
  const response = channel.connect();
  assertEquals(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  channel.publish({ kind: "css", css: "a{}" });
  const heard = await drain(response, 2);
  assertEquals(JSON.parse(heard[0] ?? ""), { kind: "hello", build: "build-1" });
  assertEquals(JSON.parse(heard[1] ?? ""), { kind: "css", css: "a{}" });
  channel.close();
});

Deno.test("live channel: a tab that reconnects is told the new build and the error showing", async () => {
  const channel = new LiveChannel("build-1");
  channel.publish({ kind: "reload", build: "build-2" });
  channel.publish({ kind: "error", message: "error: SyntaxError" });
  const [hello] = await drain(channel.connect(), 1);
  assertEquals(JSON.parse(hello ?? ""), {
    kind: "hello",
    build: "build-2",
    message: "error: SyntaxError",
  });
  // A build that fails and then succeeds clears the error for the next tab.
  channel.publish({ kind: "clear" });
  const [again] = await drain(channel.connect(), 1);
  assertEquals(JSON.parse(again ?? ""), { kind: "hello", build: "build-2" });
  channel.close();
});

Deno.test("live channel: a tab that goes away is forgotten, and a flood never grows a slow tab's queue", async () => {
  const channel = new LiveChannel("b");
  const gone = channel.connect();
  await gone.body?.cancel();
  assertEquals(channel.size, 0);
  const slow = channel.connect();
  assertEquals(channel.size, 1);
  // The slow tab reads nothing while far more messages than its queue holds are sent.
  for (let index = 0; index < MAX_QUEUED_MESSAGES * 20; index++) {
    channel.publish({ kind: "css", css: `a${index}{}` });
  }
  assertEquals(channel.size, 0);
  await slow.body?.cancel();
  channel.close();
});

Deno.test("live channel: connections are capped and a hostile message is refused", () => {
  const channel = new LiveChannel("b");
  for (let index = 0; index < MAX_CONNECTIONS + 5; index++) channel.connect();
  assertEquals(channel.size, MAX_CONNECTIONS);
  // A message past its schema's size is refused and logged, never sent.
  channel.publish({ kind: "error", message: "x".repeat(10_000) });
  assertEquals(channel.error, null);
  channel.close();
});

Deno.test("build output: a build starts, fails with its own lines, then succeeds", () => {
  const output = new BuildOutput();
  assertEquals(output.push("Watcher Restarting! File change detected: x")?.state, "building");
  const failed = output.push("error: SyntaxError: Expression expected");
  assertEquals(failed?.state, "error");
  const more = output.push("1 | export const x = ;");
  assert(more?.message.includes("export const x"));
  // Following lines of the error are part of it until the build says otherwise.
  assert(output.push("unrelated line")?.message.endsWith("unrelated line"));
  assertEquals(output.push("Bundled 2 modules in 4ms")?.state, "ok");
  // Text after success is not an error.
  assertEquals(output.push("  page.js 30B"), null);
});

Deno.test("build output: color codes are removed, an error flood is capped and the combination follows the worst", () => {
  const output = new BuildOutput();
  output.push("error: bad");
  let last = output.push("x");
  for (let index = 0; index < 200; index++) {
    last = output.push(`\u001b[31mline ${index}\u001b[0m`) ?? last;
  }
  assert((last?.message.split("\n").length ?? 99) <= 24);
  assert(!(last?.message ?? "").includes("\u001b"));
  const ok = { state: "ok", message: "" } as const;
  const building = { state: "building", message: "" } as const;
  assertEquals(combineReadings([ok, ok]).state, "ok");
  assertEquals(combineReadings([ok, building]).state, "building");
  assertEquals(combineReadings([building, { state: "error", message: "m" }]).state, "error");
  assertEquals(plainMessage("\u001b[1mhi\u001b[0m"), "hi");
});

Deno.test("status file: a good status reads, half a file and hostile shapes do not", () => {
  const good = JSON.stringify({ version: 1, state: "ok", message: "", at: 5 });
  assertEquals(readBuildStatus(good)?.state, "ok");
  for (
    const bad of [
      "",
      "{",
      "null",
      "[]",
      JSON.stringify({ version: 2, state: "ok", message: "", at: 5 }),
      JSON.stringify({ version: 1, state: "weird", message: "", at: 5 }),
      JSON.stringify({ version: 1, state: "ok", message: "", at: 5, extra: 1 }),
      JSON.stringify({ version: 1, state: "ok", message: "x".repeat(5_000), at: 5 }),
      '{"__proto__":{"state":"ok"}}',
    ]
  ) assertEquals(readBuildStatus(bad), null);
});

Deno.test("styles of a page: the style element's text, and nothing for a page without one", () => {
  assertEquals(stylesOf("<head><style>\nbody{}\n</style></head>"), "body{}");
  assertEquals(stylesOf("<head></head>"), null);
  assertEquals(stylesOf("<style>\nopen"), null);
});

Deno.test("live client: a reload, a style swap and an error panel act on a fake page; junk is ignored", () => {
  // A fake page and a fake EventSource stand in for the browser; the script text runs as is.
  const listeners: { onmessage: ((message: { data: string }) => void) | null } = {
    onmessage: null,
  };
  const reloads: number[] = [];
  const stored: string[] = [];
  const reported: string[] = [];
  const appended: string[] = [];
  const events: string[] = [];
  const sheet = { textContent: "old" };
  const fakeDocument = {
    querySelector: () => ({ getAttribute: () => "build-1" }),
    head: { querySelector: () => sheet },
    body: {
      querySelectorAll: () => [],
      append: (element: { textContent?: string }) => appended.push(String(element.textContent)),
    },
    activeElement: null,
    documentElement: {},
    createElement: () => {
      const element = {
        style: { cssText: "" },
        textContent: "",
        lastChild: { textContent: "" },
        isConnected: false,
        setAttribute: () => {},
        append: () => {},
        remove: () => {},
      };
      return element;
    },
  };
  class FakeSource {
    set onmessage(handler: (message: { data: string }) => void) {
      listeners.onmessage = handler;
    }
  }
  const scope = {
    EventSource: FakeSource,
    document: fakeDocument,
    window: { dispatchEvent: (event: Event) => events.push(`${event.type}:${sheet.textContent}`) },
    location: { reload: () => reloads.push(1) },
    sessionStorage: {
      setItem: (key: string, value: string) => stored.push(`${key}=${value}`),
      getItem: () => null,
      removeItem: () => {},
    },
    encodeURIComponent,
    notoriousTab: Promise.resolve("tab-1234567"),
    notoriousReport: (error: unknown) => reported.push(String(error)),
  };
  new Function(...Object.keys(scope), LIVE_CLIENT)(...Object.values(scope));
  return Promise.resolve().then(() => Promise.resolve()).then(() => {
    const send = (data: string) => listeners.onmessage?.({ data });
    send("{not json");
    // A message that is not JSON is handed to the page's report, not swallowed.
    assertEquals(reported.length, 1);
    send('"text"');
    send('{"kind":5}');
    send('{"kind":"hello","build":"build-1"}');
    assertEquals(reloads.length, 0);
    send('{"kind":"css","css":"new{}"}');
    assertEquals(sheet.textContent, "new{}");
    // The overlay is told just before the swap (the old text still there) and just after it.
    assertEquals(events, [
      `${STYLE_SWAP_BEFORE_EVENT}:old`,
      `${STYLE_SWAP_AFTER_EVENT}:new{}`,
    ]);
    // The same text again is no swap, so nothing is dispatched.
    send('{"kind":"css","css":"new{}"}');
    assertEquals(events.length, 2);
    send('{"kind":"reload","build":"build-1"}');
    assertEquals(reloads.length, 0);
    send('{"kind":"reload","build":"build-2"}');
    assertEquals(reloads.length, 1);
    send('{"kind":"hello","build":"build-3"}');
    assertEquals(reloads.length, 2);
    // Before each reload the view state is kept in session storage.
    assertEquals(stored.filter((entry) => entry.startsWith("notorious.devLive.state=")).length, 2);
  });
});
