/**
 * @module
 * The device state's names (#2664): a name the page writes must be one the protocol lists, or the
 * core refuses it. The wheel's one-time banner kept its answer under `wheel.asked`, which the core
 * knew and the protocol did not list, so every write was refused, the refusal was ignored and the
 * banner came back on every board. Now the name is listed, a refused write goes to the page's
 * watchdog instead of being ignored, and a banner answered once stays answered across a reload.
 */
import { assertEquals } from "@std/assert";
import { DEVICE_STATE_KEY } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { type DeviceBridge, KeptDevice } from "../src/deviceStorage.ts";
import { BridgeError } from "../src/bridge.ts";
import { markWheelAsked, wheelAsked } from "../src/wheelChoiceBanner.tsx";

/**
 * A core that keeps what it is given under the names the protocol lists and refuses any other, as
 * the real one does (the keep command's `key` is a `DEVICE_STATE_KEY`).
 */
function strictCore(kept: Map<string, string>): DeviceBridge {
  return {
    command: (name, input, answer) => {
      if (name === "app.device.read") {
        return Promise.resolve(readAnswer(answer, { values: Object.fromEntries(kept) }));
      }
      const key = input["key"];
      const value = input["value"];
      if (!check(DEVICE_STATE_KEY, key).ok || typeof value !== "string") {
        return Promise.reject(new BridgeError("that name is not kept"));
      }
      kept.set(String(key), value);
      return Promise.resolve(readAnswer(answer, { kept: true }));
    },
  };
}

/**
 * An answer read through its schema, as the bridge reads one.
 */
function readAnswer<Answer>(schema: Schema<Answer>, raw: unknown): Answer {
  const read = check(schema, raw);
  if (!read.ok) throw new BridgeError(read.problem.message);
  return read.value;
}

/**
 * What the page's watchdog hears while `run` goes: each error reported, with the default (an
 * uncaught error that fails the process) put off.
 */
async function reportedDuring(run: () => Promise<void>): Promise<unknown[]> {
  const heard: unknown[] = [];
  const hear = (event: Event) => {
    event.preventDefault();
    heard.push(Reflect.get(event, "error"));
  };
  globalThis.addEventListener("error", hear);
  try {
    await run();
  } finally {
    globalThis.removeEventListener("error", hear);
  }
  return heard;
}

Deno.test("wheel banner: answered once, it stays answered across a reload", async () => {
  const kept = new Map<string, string>();
  const first = new KeptDevice(strictCore(kept), null);
  await first.load();
  assertEquals(wheelAsked(first), false, "a new device asks");
  const heard = await reportedDuring(async () => {
    markWheelAsked(first);
    await first.settled();
  });
  assertEquals(heard, [], "the core took the name");
  // A reload is a new page over the same core: the answer is read back before anything draws.
  const reloaded = new KeptDevice(strictCore(kept), null);
  await reloaded.load();
  assertEquals(wheelAsked(reloaded), true, "the banner does not come back");
});

Deno.test("device storage: a refused write goes to the watchdog, and a core out of reach does not", async () => {
  const kept = new Map<string, string>();
  const device = new KeptDevice(strictCore(kept), null);
  await device.load();
  const heard = await reportedDuring(async () => {
    device.setItem("not.a.listed.name", "x");
    await device.settled();
  });
  assertEquals(heard.length, 1, "a name the core refuses is reported");
  assertEquals(heard[0] instanceof BridgeError, true);
  assertEquals(device.getItem("not.a.listed.name"), "x", "the value still holds for the session");
  // A core that never answered is not a report: it is restarting or the page is leaving.
  const gone = new KeptDevice({
    command: () => Promise.reject(new BridgeError("out of reach", undefined, { cause: null })),
  }, null);
  const quiet = await reportedDuring(async () => {
    gone.setItem("wheel.asked", "{}");
    await gone.settled();
  });
  assertEquals(quiet, []);
});
