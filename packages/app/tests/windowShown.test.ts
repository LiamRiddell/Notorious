/**
 * @module
 * The page telling the core whether its window is on screen (../src/windowShown.ts, #1444): said
 * at start, on each change and never twice the same, said again when a core started again is
 * back, and a core that cannot answer changes nothing on the page.
 */
import { assertEquals } from "@std/assert";
import { Bridge } from "../src/bridge.ts";
import { reportWindowShown, type ShownScope } from "../src/windowShown.ts";

/**
 * A page's document whose visibility the test sets, firing `visibilitychange` as a browser does.
 */
class FakeDocument {
  visibilityState = "visible";
  readonly #listeners = new Set<() => void>();

  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.#listeners.add(listener);
  }

  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    this.#listeners.delete(listener);
  }

  set(state: string): void {
    this.visibilityState = state;
    for (const listener of [...this.#listeners]) listener();
  }

  get listening(): number {
    return this.#listeners.size;
  }
}

/**
 * Bindings that answer events calls from a script and every request with `reply`; the shown
 * values the page sent are kept in order.
 */
function scripted(answers: unknown[], reply: (id: unknown) => unknown) {
  const shown: unknown[] = [];
  let stop = () => {};
  const waiting = new Promise<unknown>((resolve) => stop = () => resolve(undefined));
  return {
    shown,
    stop,
    bindings: {
      notoriousRequest: (message: unknown) => {
        const method = Reflect.get(Object(message), "method");
        if (method === "app.window.shown") {
          shown.push(Reflect.get(Object(Reflect.get(Object(message), "params")), "shown"));
        }
        return Promise.resolve(reply(Reflect.get(Object(message), "id")));
      },
      notoriousEvents: () => answers.length > 0 ? Promise.resolve(answers.shift()) : waiting,
    },
  };
}

/**
 * Lets the page's calls and its events loop run.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await new Promise((done) => setTimeout(done, 0));
}

/**
 * An empty reply to request `id`.
 */
function answered(id: unknown) {
  return { type: "reply", id, ok: true, value: null };
}

Deno.test("window shown: said at start, on each change, once, and stopped when asked", async () => {
  const core = scripted([], answered);
  const bridge = new Bridge(core.bindings, { firstId: 1, answerMs: 1_000 });
  const document = new FakeDocument();
  const scope: ShownScope = { document };
  const stop = reportWindowShown(bridge, scope);
  await settle();
  document.set("hidden");
  document.set("hidden");
  document.set("visible");
  // A state the platform may add later reads as on screen: only "hidden" holds the board back.
  document.set("prerender");
  await settle();
  assertEquals(core.shown, [true, false, true]);
  stop();
  assertEquals(document.listening, 0);
  document.set("hidden");
  await settle();
  assertEquals(core.shown, [true, false, true]);
  core.stop();
});

Deno.test("window shown: said again once a core started again is back", async () => {
  const core = scripted([
    { cursor: 1, events: [], restart: true },
    { cursor: 1, events: [], restart: false, core: "restarting" },
    { cursor: 0, events: [], restart: true, core: "recovered" },
  ], answered);
  const bridge = new Bridge(core.bindings, { firstId: 1, answerMs: 1_000 });
  const document = new FakeDocument();
  document.visibilityState = "hidden";
  reportWindowShown(bridge, { document });
  // The events loop runs once the page follows something.
  await bridge.subscribe("app", () => {});
  await settle();
  assertEquals(core.shown, [false, false], "the new core is told the window is hidden");
  core.stop();
});

Deno.test("window shown: a core that refuses or does not answer changes nothing on the page", async () => {
  const refusing = scripted([], (id) => ({
    type: "reply",
    id,
    ok: false,
    error: { code: "unknown_method", message: "no method app.window.shown" },
  }));
  const document = new FakeDocument();
  reportWindowShown(new Bridge(refusing.bindings, { firstId: 1, answerMs: 1_000 }), { document });
  document.set("hidden");
  await settle();
  assertEquals(refusing.shown, [true, false]);
  refusing.stop();
  // A reply that does not read is a failed call too, and is dropped the same way.
  const garbled = scripted([], () => "__proto__");
  reportWindowShown(new Bridge(garbled.bindings, { firstId: 1, answerMs: 1_000 }), { document });
  await settle();
  assertEquals(garbled.shown, [false]);
  garbled.stop();
});
