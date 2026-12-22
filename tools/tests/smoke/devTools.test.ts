/**
 * @module
 * Tests for the everyday run's DevTools connection (#1379): the port file is read strictly, the
 * app's page is the one served from this computer, a session answers each request once by its
 * number, passes over events, garbage and replies to nothing, and refuses what DevTools refuses,
 * a reply that never comes and any request after it is closed.
 */
import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { InvalidOperationError, IOError, TimeoutError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { fakeTransport } from "./fakeDevTools.ts";
import {
  activePort,
  appPage,
  DevToolsSession,
  MAX_ACTIVE_PORT_FILE,
  type Target,
} from "../../smoke/devTools.ts";

Deno.test("devtools: the port file's first line is the port", () => {
  assertEquals(activePort("54194\n/devtools/browser/02a586cb"), 54194);
  assertEquals(activePort("9222\r\n/devtools/browser/x"), 9222);
  assertEquals(activePort("1"), 1);
  assertEquals(activePort("65535\n"), 65535);
});

Deno.test("devtools: a port file that holds no port is refused", () => {
  const refused = ["", "0", "65536", "-1", " 9222", "9222 ", "92a2", "1e4", "+80", "080000"];
  for (const text of [...refused, ...TEXT_EDGES]) assertEquals(activePort(text), null, text);
  assertEquals(activePort(`9222\n${"x".repeat(MAX_ACTIVE_PORT_FILE)}`), null, "too long");
  assertEquals(Reflect.apply(activePort, null, [9222]), null);
});

/**
 * A target as `/json` lists it.
 */
function target(
  url: string,
  socket = "ws://127.0.0.1:9222/devtools/page/A",
  type = "page",
): Target {
  return { type, url, webSocketDebuggerUrl: socket };
}

Deno.test("devtools: the app's page is the page served from this computer", () => {
  const page = target("http://127.0.0.1:62749/df1713c1ae24c10879ae26b06a8fb1e4");
  assertEquals(appPage([target("about:blank"), page]), page);
  assertEquals(appPage([target("http://127.0.0.1:62749/")])?.url, "http://127.0.0.1:62749/");
});

Deno.test("devtools: a page served from elsewhere, or reached elsewhere, is not the app's", () => {
  const others = [
    target("https://example.com/"),
    target("http://127.0.0.1.example.com:80/"),
    target("http://localhost:62749/"),
    target("http://127.0.0.1:62749/page?x=1"),
    target("http://127.0.0.1:62749/", "ws://example.com/devtools/page/A"),
    target("http://127.0.0.1:62749/", "ws://127.0.0.1.evil:9222/"),
    target("http://127.0.0.1:62749/", "ws://127.0.0.1:9222/", "service_worker"),
    { type: "page", url: "http://127.0.0.1:62749/" },
  ];
  for (const other of others) assertEquals(appPage([other]), null, JSON.stringify(other));
  assertEquals(appPage([]), null);
});

Deno.test("devtools: a request is answered by the reply with its number", async () => {
  const fake = fakeTransport((request) => [
    JSON.stringify({ method: "Page.loadEventFired", params: {} }),
    "not json",
    JSON.stringify({ id: request.id + 100, result: { wrong: true } }),
    JSON.stringify({ id: request.id, result: { value: request.method } }),
  ]);
  const session = new DevToolsSession(fake.transport, 1_000);
  assertEquals(await session.call("Runtime.evaluate"), { value: "Runtime.evaluate" });
  assertEquals(await session.call("Input.insertText", { text: "x" }), {
    value: "Input.insertText",
  });
  assertEquals(fake.sent.map((message) => JSON.parse(message).id), [1, 2]);
  session.close();
  assertEquals(fake.closed(), true);
});

Deno.test("devtools: a refusal from DevTools is an IOError naming it", async () => {
  const fake = fakeTransport((request) => [
    JSON.stringify({ id: request.id, error: { code: -32000, message: "No node with given id" } }),
  ]);
  const session = new DevToolsSession(fake.transport, 1_000);
  const error = await assertRejects(() => session.call("DOM.focus"), IOError);
  assertStringIncludes(error.message, "No node with given id");
  session.close();
});

Deno.test("devtools: a reply that never comes is a TimeoutError naming the request", async () => {
  const session = new DevToolsSession(fakeTransport(() => []).transport, 20);
  const error = await assertRejects(() => session.call("Runtime.evaluate"), TimeoutError);
  assertStringIncludes(error.message, "Runtime.evaluate");
  session.close();
});

Deno.test("devtools: closing refuses what waits and every later request", async () => {
  const session = new DevToolsSession(fakeTransport(() => []).transport, 5_000);
  const waiting = session.call("Runtime.evaluate");
  session.close();
  await assertRejects(() => waiting, InvalidOperationError);
  await assertRejects(() => session.call("Runtime.evaluate"), InvalidOperationError);
  session.close();
});

Deno.test("devtools: hostile replies are passed over and touch no prototype", async () => {
  const hostile = [
    ...PROTOTYPE_WORDS.map((word) => `{"id":"${word}","result":{}}`),
    '{"__proto__":{"polluted":true},"id":999}',
    '{"id":1.5,"result":{}}',
    '{"id":-1,"result":{}}',
    '{"id":1,"error":{"message":42}}',
    "[1]",
    "null",
  ];
  const fake = fakeTransport((request) => [
    ...hostile,
    JSON.stringify({ id: request.id, result: "answered" }),
  ]);
  const session = new DevToolsSession(fake.transport, 1_000);
  assertEquals(await session.call("Runtime.evaluate"), "answered");
  assertEquals(Reflect.get({}, "polluted"), undefined);
  session.close();
});
