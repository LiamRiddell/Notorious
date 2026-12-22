/**
 * @module
 * The page's bridge and the host's watchdog (#1273): the words in an events answer reach
 * `onRecovery` in order, a core that is back makes every topic followed again from the last event
 * it heard, and a word the protocol does not know is refused with the whole answer, never heard.
 */
import { assert, assertEquals } from "@std/assert";
import { Bridge } from "../src/bridge.ts";

/**
 * Bindings that answer each events call with the next scripted answer, then wait, and answer
 * every request with an empty reply; the requests sent are kept.
 */
function scripted(answers: unknown[]) {
  const sent: Record<string, unknown>[] = [];
  let stop = () => {};
  const waiting = new Promise<unknown>((resolve) => stop = () => resolve(undefined));
  return {
    sent,
    stop,
    bindings: {
      notoriousRequest: (message: unknown) => {
        const record = typeof message === "object" && message !== null ? message : {};
        sent.push({ ...record });
        return Promise.resolve({
          type: "reply",
          id: Reflect.get(record, "id"),
          ok: true,
          value: null,
        });
      },
      notoriousEvents: () => answers.length > 0 ? Promise.resolve(answers.shift()) : waiting,
    },
  };
}

/**
 * Lets the bridge's loop take every answer it has.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await new Promise((done) => setTimeout(done, 0));
}

Deno.test("bridge recovery: the watchdog's words are heard, and a core that is back is followed again", async () => {
  const events = { type: "event", topic: "app", seq: 4, name: "app.changed", data: {} };
  const core = scripted([
    { cursor: 3, events: [], restart: true },
    { cursor: 4, events: [events], restart: false },
    { cursor: 4, events: [], restart: false, core: "restarting" },
    { cursor: 0, events: [], restart: true, core: "recovered" },
  ]);
  const bridge = new Bridge(core.bindings, { firstId: 1, answerMs: 1_000 });
  const heard: string[] = [];
  bridge.onRecovery((word) => heard.push(word));
  const names: string[] = [];
  await bridge.subscribe("app", (event) => names.push(event.name));
  await settle();
  assertEquals(heard, ["restarting", "recovered"]);
  assertEquals(names, ["app.changed"]);
  const follows = core.sent.filter((message) => message["type"] === "subscribe");
  assertEquals(follows.length, 2, "followed again once the core was back");
  assertEquals(follows[1]?.["after"], 4, "from the last event it heard");
  bridge.stop();
  core.stop();
});

Deno.test("bridge recovery: hostile, a word the protocol does not know is never heard", async () => {
  const core = scripted([
    { cursor: 0, events: [], restart: true },
    { cursor: 0, events: [], restart: false, core: "exploded" },
    { cursor: 0, events: [], restart: false, core: "__proto__" },
    { cursor: 0, events: [], restart: false, core: { toString: () => "stopped" } },
    { cursor: 0, events: [], restart: false, core: "stopped" },
  ]);
  const bridge = new Bridge(core.bindings, { firstId: 1, answerMs: 1_000 });
  const heard: string[] = [];
  const stopHearing = bridge.onRecovery((word) => heard.push(word));
  bridge.start();
  // Each refused answer waits RETRY_MS before the next call.
  for (let wait = 0; wait < 40 && heard.length === 0; wait++) {
    await new Promise((done) => setTimeout(done, 100));
  }
  assertEquals(heard, ["stopped"], "only the word the protocol knows");
  assert(bridge.connected, "the last answer was read");
  stopHearing();
  bridge.stop();
  core.stop();
  assertEquals(Reflect.get({}, "core"), undefined);
});
