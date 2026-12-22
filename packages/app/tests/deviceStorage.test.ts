/**
 * @module
 * The device state the page keeps with the core (ADR-0289): read once before the first draw,
 * written through at once and sent in the background (the latest value of each name), an old
 * page-storage value brought across once, a core that refuses or does not answer costing only the
 * change, and the stores that read it at module load filled when it arrives. Hostile: oversized
 * values, a core that throws, storage that throws, names that are prototype words.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { DEVICE_KEYS } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { applyDevice, startDevice } from "../src/deviceStart.ts";
import {
  type DeviceBridge,
  deviceStorage,
  DRAFTS_PREFIX,
  installDevice,
  KeptDevice,
  splitName,
} from "../src/deviceStorage.ts";
import { useUsedShortcuts } from "../src/keyboard/usedShortcuts.ts";
import { legacyKey, type LegacyStorage } from "../src/legacyPageStorage.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { BridgeError } from "../src/bridge.ts";

interface Sent {
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/**
 * A core that holds `values` for a read and records each keep, refusing or failing when asked.
 */
function fakeCore(
  values: Record<string, string> = {},
  mode: "ok" | "throws" | "hangs" | "faults" = "ok",
): DeviceBridge & { readonly sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    command: (name, input, answer) => {
      sent.push({ name, input });
      if (mode === "throws") {
        return Promise.reject(new BridgeError("core out of reach", undefined, { cause: null }));
      }
      if (mode === "faults") return Promise.reject(new TypeError("a fault of the page"));
      if (mode === "hangs") return new Promise(() => {});
      return readAs(answer, name === "app.device.read" ? { values } : { kept: true });
    },
  };
}

/**
 * What the bridge does with an answer: reads it through the schema, rejecting what does not fit.
 */
function readAs<Answer>(schema: Schema<Answer>, raw: unknown): Promise<Answer> {
  const read = check(schema, raw);
  return read.ok
    ? Promise.resolve(read.value)
    : Promise.reject(new BridgeError(read.problem.message));
}

/**
 * An old local storage holding `items`, which records what is removed.
 */
function oldStorage(items: Record<string, string>, throws: boolean | "fault" = false) {
  const removed: string[] = [];
  const storage: LegacyStorage = {
    getItem: (key) => {
      if (throws === "fault") throw new TypeError("a fault of the page");
      if (throws) throw new DOMException("denied", "SecurityError");
      return Object.hasOwn(items, key) ? items[key] ?? null : null;
    },
    removeItem: (key) => void removed.push(key),
  };
  return { storage, removed };
}

Deno.test("device storage: values the core holds are read before anything draws", async () => {
  const device = new KeptDevice(fakeCore({ "rail.layout": "L", "comments.view": "V" }), null);
  assertEquals(device.getItem("rail.layout"), null, "nothing before the read");
  await device.load();
  assertEquals(device.getItem("rail.layout"), "L");
  assertEquals(device.getItem("comments.view"), "V");
  assertEquals(device.getItem("rail.choices"), null);
});

Deno.test("device storage: a change is held at once and sent, the latest value of a name", async () => {
  const core = fakeCore();
  const device = new KeptDevice(core, null);
  for (let at = 0; at < 5; at++) device.setItem("rail.choices", `{"a":"${at}"}`);
  device.setItem("comments.view", "{}");
  assertEquals(device.getItem("rail.choices"), '{"a":"4"}', "read back at once");
  await device.settled();
  const keeps = core.sent.filter((one) => one.name === "app.device.keep");
  assert(keeps.length <= 3, `five quick changes were sent as ${keeps.length}`);
  assertEquals(keeps.at(-1)?.input, { key: "comments.view", value: "{}" });
  assertEquals(
    keeps.filter((one) => one.input["key"] === "rail.choices").at(-1)?.input["value"],
    '{"a":"4"}',
  );
  // A later change is sent too.
  device.setItem("rail.layout", "L2");
  await device.settled();
  assertEquals(core.sent.at(-1)?.input, { key: "rail.layout", value: "L2" });
});

Deno.test("device storage: a core that throws costs the change, not the session or the next change", async () => {
  const core = fakeCore({}, "throws");
  const device = new KeptDevice(core, null);
  await device.load();
  device.setItem("rail.layout", "L");
  await device.settled();
  assertEquals(device.getItem("rail.layout"), "L", "held for this session");
  device.setItem("rail.layout", "L2");
  await device.settled();
  assertEquals(core.sent.filter((one) => one.name === "app.device.keep").length, 2);
});

Deno.test("device storage: a value past the core's limit is not held or sent", async () => {
  const core = fakeCore();
  const device = new KeptDevice(core, null);
  device.setItem("shortcuts.used", "x".repeat(60_001));
  await device.settled();
  assertEquals(device.getItem("shortcuts.used"), null);
  assertEquals(core.sent, []);
});

Deno.test("device storage: a board's drafts are a name per board, sent with the board", async () => {
  assertEquals(splitName("rail.layout"), { key: "rail.layout" });
  assertEquals(splitName(`${DRAFTS_PREFIX}B1`), { key: "comments.drafts", board: "B1" });
  assertEquals(`${DRAFTS_PREFIX}B1`, `${DRAFTS_PREFIX}B1`);
  const core = fakeCore({ "comments.drafts": "D" });
  const device = new KeptDevice(core, null);
  await device.loadBoard("B1");
  assertEquals(core.sent[0]?.input, { board: "B1" });
  assertEquals(device.getItem(`${DRAFTS_PREFIX}B1`), "D");
  assertEquals(device.getItem(`${DRAFTS_PREFIX}B2`), null, "another board has none");
  device.setItem(`${DRAFTS_PREFIX}B1`, "D2");
  await device.settled();
  assertEquals(core.sent.at(-1)?.input, { key: "comments.drafts", board: "B1", value: "D2" });
});

Deno.test("device storage: a draft typed before the core answers is not replaced by the old one", async () => {
  const device = new KeptDevice(fakeCore({ "comments.drafts": "OLD" }), null);
  const loading = device.loadBoard("B1");
  device.setItem(`${DRAFTS_PREFIX}B1`, "NEW");
  await loading;
  assertEquals(device.getItem(`${DRAFTS_PREFIX}B1`), "NEW");
});

Deno.test("device storage: an old page-storage value fills a gap once, and is taken out", async () => {
  const old = oldStorage({
    [legacyKey("rail.layout")]: "OLD LAYOUT",
    [legacyKey("rail.choices")]: "OLD CHOICES",
    [legacyKey("rail.rejected")]: "OLD REJECTED",
  });
  const core = fakeCore({ "rail.choices": "KEPT" });
  const device = new KeptDevice(core, old.storage);
  await device.load();
  await device.settled();
  assertEquals(device.getItem("rail.layout"), "OLD LAYOUT", "the core had none: the old one");
  assertEquals(device.getItem("rail.choices"), "KEPT", "the core's value wins");
  assertEquals(device.getItem("rail.rejected"), "OLD REJECTED");
  assertEquals(old.removed.toSorted(), [
    "notorious.rail.choices",
    "notorious.rail.layout",
    "notorious.rail.layout.rejected",
  ]);
  const sent = core.sent.filter((one) => one.name === "app.device.keep").map((one) =>
    one.input["key"]
  );
  assertEquals(sent.toSorted(), ["rail.layout", "rail.rejected"]);
});

Deno.test("device storage: old drafts come across when their board opens", async () => {
  const old = oldStorage({ "notorious.comments.drafts.B1": "OLD DRAFTS" });
  const device = new KeptDevice(fakeCore(), old.storage);
  await device.loadBoard("B1");
  assertEquals(device.getItem(`${DRAFTS_PREFIX}B1`), "OLD DRAFTS");
  assertEquals(old.removed, ["notorious.comments.drafts.B1"]);
});

Deno.test("hostile: storage that refuses to be read, or no storage, brings nothing across", async () => {
  for (const storage of [oldStorage({ "notorious.rail.layout": "x" }, true).storage, null]) {
    const device = new KeptDevice(fakeCore(), storage);
    await device.load();
    for (const name of DEVICE_KEYS) assertEquals(device.getItem(name), null);
  }
});

Deno.test("hostile: prototype words and odd names are only names", async () => {
  await expectPrototypeUntouched(async () => {
    const device = new KeptDevice(fakeCore(), null);
    await device.load();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(device.getItem(word), null, word);
      device.setItem(word, "{}");
      assertEquals(device.getItem(word), "{}");
    }
    await device.settled();
  });
});

Deno.test("hostile: a core that answers something unreadable leaves the defaults", async () => {
  const bridge: DeviceBridge = {
    command: (_name, _input, answer) => readAs(answer, { values: { "rail.layout": 5 }, extra: 1 }),
  };
  const device = new KeptDevice(bridge, null);
  await device.load();
  assertEquals(device.getItem("rail.layout"), null);
});

Deno.test("device start: the stores that read at module load get what the core holds, and it is installed", async () => {
  const before = deviceStorage();
  try {
    useBoardStore.setState({ commentsShown: true, commentsResolvedShown: false });
    useUsedShortcuts.setState({ used: new Set() });
    const device = await startDevice(
      fakeCore({
        "comments.view": '{"shown":false,"resolved":true}',
        "shortcuts.used": '["a","b"]',
      }),
    );
    assertEquals(deviceStorage(), device);
    assertEquals(useBoardStore.getState().commentsShown, false);
    assertEquals(useBoardStore.getState().commentsResolvedShown, true);
    assertEquals([...useUsedShortcuts.getState().used], ["a", "b"]);
  } finally {
    installDevice(before);
    useBoardStore.setState({ commentsShown: true, commentsResolvedShown: false });
    useUsedShortcuts.setState({ used: new Set() });
  }
});

Deno.test("device start: a core that does not answer in time leaves the defaults, and a change is still held", async () => {
  const before = deviceStorage();
  try {
    const started = performance.now();
    const device = await startDevice(fakeCore({}, "hangs"), 30);
    assertFasterThan(performance.now() - started, 1_000, "the time limit");
    assertEquals(useBoardStore.getState().commentsShown, true);
    device.setItem("comments.view", '{"shown":false}');
    assertEquals(device.getItem("comments.view"), '{"shown":false}');
  } finally {
    installDevice(before);
  }
});

Deno.test("device start: values that are corrupt, foreign or hostile apply as the defaults", () => {
  const device = new KeptDevice(fakeCore(), null);
  device.setItem("comments.view", '{"shown":"yes","extra":1}');
  device.setItem("shortcuts.used", '{"__proto__":1}');
  useBoardStore.setState({ commentsShown: true, commentsResolvedShown: false });
  useUsedShortcuts.setState({ used: new Set() });
  applyDevice(device);
  assertEquals(useBoardStore.getState().commentsShown, true);
  assertEquals(useUsedShortcuts.getState().used.size, 0);
});

Deno.test("device storage: a failure that is not the core's is thrown on, not taken as defaults", async () => {
  const device = new KeptDevice(fakeCore({}, "faults"), null);
  await assertRejects(() => device.load(), TypeError, "a fault of the page");
  await assertRejects(() => device.loadBoard("board-1"), TypeError, "a fault of the page");
});

Deno.test("device storage: a keep that fails for a fault of the page is thrown on to whoever waits", async () => {
  const core = fakeCore({}, "faults");
  const device = new KeptDevice(core, null);
  device.setItem("rail.layout", "L");
  assertEquals(device.getItem("rail.layout"), "L", "held at once");
  await assertRejects(() => device.settled(), TypeError, "a fault of the page");
});

Deno.test("hostile: old storage that fails for anything but a refusal is thrown on", async () => {
  const device = new KeptDevice(
    fakeCore(),
    oldStorage({ "notorious.rail.layout": "x" }, "fault").storage,
  );
  await assertRejects(() => device.load(), TypeError, "a fault of the page");
});
