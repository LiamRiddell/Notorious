/**
 * @module
 * The page's start guard (ADR-0319, #1863): a module that fails as the page loads, as Loro did
 * when it asked for a WebAssembly file nothing serves, draws the start crash screen with Reload
 * and tells the host the page failed, never a blank window. Fault injection throws and rejects
 * at the guard over and over; hostile values (prototype names, script-shaped text, oversized
 * stacks, a host that throws) end on the same calm screen. The page's entry loads the guard first.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  guardStart,
  START_FAILURE_WORDS,
  startFailureMarkup,
  startFailureWire,
  type StartFailureWords,
  type StartGuardPorts,
} from "../src/startGuard.ts";

/**
 * A guard over a scope of its own, with what it drew, reloaded and sent kept.
 */
function harness(send?: StartGuardPorts["send"]) {
  const scope = new EventTarget();
  const drawn: StartFailureWords[] = [];
  const sent: object[] = [];
  let reloads = 0;
  let reloadOf: (() => void) | undefined;
  const guard = guardStart({
    scope,
    draw: (words, reload) => {
      drawn.push(words);
      reloadOf = reload;
    },
    reload: () => void reloads++,
    send: send ?? ((message) => void sent.push(message)),
  });
  return { scope, guard, drawn, sent, reloads: () => reloads, reload: () => reloadOf?.() };
}

/**
 * An error event carrying `thrown`, as a module that fails as it loads raises one.
 */
function errorEvent(thrown: unknown): Event {
  const event = new Event("error");
  Object.defineProperty(event, "error", { value: thrown });
  return event;
}

/**
 * A rejection nothing handled, carrying `reason`.
 */
function rejectionEvent(reason: unknown): Event {
  const event = new Event("unhandledrejection");
  Object.defineProperty(event, "reason", { value: reason });
  return event;
}

/**
 * Lets the host's report go out.
 */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const LORO = new Error(
  "Failed to load loro-crdt WASM from http://127.0.0.1:47410/loro_wasm_bg.wasm: 404 Not Found",
);

Deno.test("start guard: fault injection: a module that fails as the page loads draws the crash screen with Reload", async () => {
  const run = harness();
  run.scope.dispatchEvent(errorEvent(LORO));
  await settled();
  assertEquals(run.drawn, [START_FAILURE_WORDS]);
  assert(run.guard.failed());
  run.reload();
  assertEquals(run.reloads(), 1);
  // The host's watchdog is told the page failed, so the crash log keeps it.
  assertEquals(run.sent.length, 1);
  const error = Reflect.get(run.sent[0] ?? {}, "error");
  assertEquals(Reflect.get(error, "code"), "page.failed");
  assertStringIncludes(String(Reflect.get(error, "message")), "loro_wasm_bg.wasm");
});

Deno.test("start guard: fault injection: a rejection nothing handled stops the start the same way, and only once", async () => {
  const run = harness();
  for (let time = 0; time < 50; time++) {
    run.scope.dispatchEvent(rejectionEvent(LORO));
    run.scope.dispatchEvent(errorEvent(LORO));
  }
  await settled();
  assertEquals(run.drawn.length, 1);
  assertEquals(run.sent.length, 1);
});

Deno.test("start guard: once the page started, the guard stands down and its watchdog answers", async () => {
  const run = harness();
  run.guard.standDown();
  run.scope.dispatchEvent(errorEvent(LORO));
  run.scope.dispatchEvent(rejectionEvent(LORO));
  await settled();
  assertEquals(run.drawn, []);
  assertEquals(run.sent, []);
  assertFalse(run.guard.failed());
});

Deno.test("start guard: hostile: a host that throws or rejects leaves the screen drawn and nothing unhandled", async () => {
  for (
    const send of [() => {
      throw LORO;
    }, () => Promise.reject(LORO)]
  ) {
    const run = harness(send);
    run.scope.dispatchEvent(errorEvent(LORO));
    await settled();
    assertEquals(run.drawn.length, 1);
  }
});

Deno.test("start guard: hostile: whatever is thrown, the wire form is a page failure with its text cut short", () => {
  const thrown: unknown[] = [
    undefined,
    null,
    42,
    "a plain string",
    {},
    Object.create(null),
    { name: 7, message: { toString: () => "never read" } },
    { message: "x".repeat(100_000), stack: "y".repeat(100_000) },
    ...PROTOTYPE_WORDS.map((word) => ({ name: word, message: word })),
  ];
  for (const value of thrown) {
    const wire = startFailureWire(value);
    assertEquals(Reflect.get(wire, "code"), "page.failed");
    assertEquals(Reflect.get(wire, "part"), "page");
    assert(String(Reflect.get(wire, "message")).length <= 2_000);
    assert(String(Reflect.get(wire, "stack") ?? "").length <= 8_000);
  }
  assertEquals(Reflect.get(startFailureWire("boom"), "message"), "boom");
  assertEquals(Reflect.get(startFailureWire(null), "message"), "Error was thrown");
});

Deno.test("start guard: the screen says the work is saved and offers Reload, and script-shaped words stay text", () => {
  const markup = startFailureMarkup(START_FAILURE_WORDS);
  assertStringIncludes(markup, "Notorious crashed");
  assertStringIncludes(markup, "Your work is saved.");
  assertStringIncludes(markup, ">Reload<");
  const hostile = startFailureMarkup({
    title: "<script>alert(1)</script>",
    saved: '" onclick="x',
    reload: "<img src=x onerror=y>",
  });
  assertFalse(hostile.includes("<script>"));
  assertFalse(hostile.includes("<img"));
  assertFalse(hostile.includes('" onclick'));
});

Deno.test("start guard: the page's entry loads the guard before any other module", async () => {
  const entry = await Deno.readTextFile(
    new URL("../../../apps/desktop/plugins/pageEntry.ts", import.meta.url),
  );
  const imports = [...entry.matchAll(/^import\s.*?["']([^"']+)["'];$/gm)].map((match) => match[1]);
  assertEquals(imports[0], "@notorious/app/startGuard");
});
