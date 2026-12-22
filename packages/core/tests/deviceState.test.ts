/**
 * @module
 * The device's chrome state, kept by the core across a restart (ADR-0289): a value kept comes back
 * from a new core on the same app state; the rail's choices, Recent and the shortcuts used merge
 * so a second window loses nothing; and a corrupt, foreign, oversized, prototype-shaped or
 * misnamed value is refused or left out, never a crash or another name's value changed. A full disk
 * loses only the change.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { DEVICE_BOARD_KEYS, DEVICE_KEYS } from "@notorious/protocol";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  checkedDeviceValue,
  DEVICE_SHAPE_NAMES,
  DEVICE_STATE_VERSION,
  deviceSetting,
  DeviceState,
  deviceStateOf,
  DRAFT_BOARDS_SETTING,
  MAX_DRAFT_BOARDS,
  mergedDeviceValue,
} from "../src/deviceState.ts";

const LAYOUT = JSON.stringify({ version: 1, pinned: ["select", "note", "sticky"] });

/**
 * A board id made from a number.
 */
function boardId(index: number): string {
  return `01JB8Q${index.toString().padStart(20, "0")}`;
}

/**
 * The anchor of a draft: a point on the board.
 */
const ANCHOR = { type: "board", x: 1, y: 2 };

/**
 * Drafts holding one thread.
 */
function drafts(text: string): string {
  return JSON.stringify({ threads: [{ id: "d1", anchor: ANCHOR, text }], replies: {} });
}

Deno.test("device state: a kept value comes back from a new keeper on the same app state", async () => {
  const state = new MemoryAppState();
  const first = new DeviceState(state);
  assertEquals(await first.keep("rail.layout", null, LAYOUT), true);
  assertEquals(await first.keep("comments.view", null, '{"shown":false}'), true);
  const second = new DeviceState(state);
  assertEquals(await second.read(null), {
    values: { "rail.layout": LAYOUT, "comments.view": '{"shown":false}' },
  });
});

Deno.test("device state: setting names carry the version and the name", () => {
  assertEquals(deviceSetting("rail.layout"), `device.v${DEVICE_STATE_VERSION}.railLayout`);
  assertEquals(
    deviceSetting("comments.drafts", "01JB8Q00000000000000000NNE"),
    "device.v1.commentsDrafts.b01jb8q00000000000000000nne",
  );
});

Deno.test("device state: the last write wins for the layout and the view", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  await keeper.keep("rail.layout", null, JSON.stringify({ version: 1, pinned: ["select", "a"] }));
  await keeper.keep("rail.layout", null, JSON.stringify({ version: 1, pinned: ["select", "b"] }));
  assertEquals(JSON.parse((await keeper.read(null)).values["rail.layout"] ?? "null"), {
    version: 1,
    pinned: ["select", "b"],
  });
});

Deno.test("device state: choices, Recent and shortcuts used merge, so a second window loses nothing", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  await keeper.keep("rail.choices", null, '{"shapes":"circle"}');
  await keeper.keep("rail.choices", null, '{"frame":"phone"}');
  await keeper.keep("rail.choices", null, '{"shapes":"star"}');
  assertEquals(JSON.parse((await keeper.read(null)).values["rail.choices"] ?? "null"), {
    shapes: "star",
    frame: "phone",
  });
  await keeper.keep("rail.recent", null, '{"shapes":["a"]}');
  await keeper.keep("rail.recent", null, '{"frame":["b"]}');
  assertEquals(JSON.parse((await keeper.read(null)).values["rail.recent"] ?? "null"), {
    shapes: ["a"],
    frame: ["b"],
  });
  await keeper.keep("shortcuts.used", null, '["x","y"]');
  await keeper.keep("shortcuts.used", null, '["y","z"]');
  assertEquals(JSON.parse((await keeper.read(null)).values["shortcuts.used"] ?? "null"), [
    "x",
    "y",
    "z",
  ]);
});

Deno.test("device state: two windows' cores on one app state share one ordered keeper", async () => {
  const state = new MemoryAppState();
  assertEquals(deviceStateOf(state), deviceStateOf(state));
  const keeper = deviceStateOf(state);
  const writes = await Promise.all(
    Array.from(
      { length: 20 },
      (_, index) => keeper.keep("rail.choices", null, JSON.stringify({ [`slot${index}`]: "v" })),
    ),
  );
  assertEquals(writes.every(Boolean), true);
  const kept = JSON.parse((await keeper.read(null)).values["rail.choices"] ?? "{}");
  assertEquals(Object.keys(kept).length, 20, "every quick write kept");
});

Deno.test("hostile: a name this build does not keep, or a board name without a board, is refused", async () => {
  await expectPrototypeUntouched(async () => {
    const state = new MemoryAppState();
    const keeper = new DeviceState(state);
    for (
      const name of [...PROTOTYPE_WORDS, "", "rail", "rail.layout.extra", "RAIL.LAYOUT", "../x"]
    ) {
      assertEquals(await keeper.keep(name, null, "{}"), false, name);
    }
    // A per-board name needs a board, and a device name takes none.
    assertEquals(await keeper.keep("comments.drafts", null, drafts("hi")), false);
    assertEquals(await keeper.keep("rail.layout", boardId(1), LAYOUT), false);
    assertEquals(await keeper.read(null), { values: {} });
  });
});

Deno.test("hostile: a value of the wrong shape, past its size or not JSON is refused", async () => {
  // Each pair is a name and a value of the wrong shape, over its size or not JSON.
  const keeper = new DeviceState(new MemoryAppState());
  const refused: [string, string][] = [
    ["rail.layout", "{"],
    ["rail.layout", "[]"],
    ["rail.layout", '{"version":1,"pinned":"select"}'],
    ["rail.layout", '{"version":1,"pinned":[],"extra":1}'],
    ["rail.layout", JSON.stringify({ version: 1, pinned: Array(201).fill("a") })],
    ["rail.choices", '{"__proto__":"x"}'],
    ["rail.choices", '{"constructor":"x"}'],
    ["rail.choices", '{"Shapes":"x"}'],
    ["rail.choices", '{"shapes":5}'],
    ["rail.choices", "x".repeat(8_001)],
    ["rail.recent", '{"shapes":["a","a","a","a","a","a","a","a","a","a","a","a","a"]}'],
    ["shortcuts.used", JSON.stringify(Array(501).fill("a"))],
    ["shortcuts.used", JSON.stringify(["x".repeat(201)])],
    ["comments.view", '{"shown":"yes"}'],
    ["comments.view", '{"unknown":true}'],
    ["comments.view", " ".repeat(300)],
  ];
  for (const [name, value] of refused) {
    assertEquals(await keeper.keep(name, null, value), false, `${name} ${value.slice(0, 40)}`);
  }
  assertEquals(await keeper.read(null), { values: {} }, "nothing refused was kept");
  for (const edge of TEXT_EDGES) {
    assertEquals(typeof await keeper.keep("rail.rejected", null, edge), "boolean");
  }
});

Deno.test("hostile: the app state file holds 64 KiB a value, counted in bytes, so a wide text is refused", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  // 30,000 characters but 90,000 bytes: past the limit though under it in characters.
  const wide = JSON.stringify({
    threads: [1, 2, 3].map((id) => ({
      id: `d${id}`,
      anchor: ANCHOR,
      text: "€".repeat(10_000),
    })),
    replies: {},
  });
  assertEquals(wide.length < 60_000, true);
  assertEquals(await keeper.keep("comments.drafts", boardId(1), wide), false);
  // One such draft fits.
  assertEquals(await keeper.keep("comments.drafts", boardId(1), drafts("€".repeat(10_000))), true);
  // A value of exactly the limit is kept; one byte more is not.
  const room = (size: number) => JSON.stringify({ version: 1, pinned: ["a".repeat(size)] });
  assertEquals(checkedDeviceValue("rail.rejected", "a".repeat(4_000)), "a".repeat(4_000));
  assertEquals(checkedDeviceValue("rail.layout", room(70)) === null, true, "past the layout's own");
});

Deno.test("hostile: what the state file holds is checked again when read", async () => {
  await expectPrototypeUntouched(async () => {
    const state = new MemoryAppState();
    await state.setSetting(deviceSetting("rail.layout"), "not json");
    await state.setSetting(deviceSetting("rail.choices"), '{"__proto__":"x"}');
    await state.setSetting(deviceSetting("rail.recent"), 7);
    await state.setSetting(deviceSetting("shortcuts.used"), "x".repeat(70_000));
    await state.setSetting(deviceSetting("comments.view"), '{"shown":true}');
    assertEquals(await new DeviceState(state).read(null), {
      values: { "comments.view": '{"shown":true}' },
    });
  });
});

Deno.test("device state: a full disk loses the change and answers false, then recovers", async () => {
  class Full extends MemoryAppState {
    full = true;
    override setSetting(key: string, value: string | number | boolean | null): Promise<void> {
      return this.full ? Promise.reject(new Error("disk full")) : super.setSetting(key, value);
    }
  }
  const state = new Full();
  const keeper = new DeviceState(state);
  assertEquals(await keeper.keep("rail.layout", null, LAYOUT), false);
  assertEquals(await keeper.read(null), { values: {} });
  state.full = false;
  assertEquals(await keeper.keep("rail.layout", null, LAYOUT), true);
});

Deno.test("device state: a state file that cannot be read reads as nothing", async () => {
  class Unreadable extends MemoryAppState {
    override getSetting(): Promise<unknown> {
      return Promise.reject(new Error("locked"));
    }
  }
  const keeper = new DeviceState(new Unreadable());
  assertEquals(await keeper.read(boardId(1)), { values: {} });
});

Deno.test("device state: drafts are kept per board, newest 30 boards, and an empty set goes", async () => {
  const state = new MemoryAppState();
  const keeper = new DeviceState(state);
  assertEquals(await keeper.keep("comments.drafts", boardId(1), drafts("one")), true);
  assertEquals(
    (await keeper.read(boardId(1))).values["comments.drafts"],
    drafts("one"),
  );
  assertEquals((await keeper.read(boardId(2))).values["comments.drafts"], undefined);
  assertEquals((await keeper.read(null)).values["comments.drafts"], undefined);
  // Thirty-one boards: the oldest is dropped.
  for (let index = 2; index <= MAX_DRAFT_BOARDS + 1; index++) {
    await keeper.keep("comments.drafts", boardId(index), drafts(`b${index}`));
  }
  assertEquals((await keeper.read(boardId(1))).values["comments.drafts"], undefined);
  assertEquals((await keeper.read(boardId(2))).values["comments.drafts"], drafts("b2"));
  const listed = JSON.parse(String(await state.getSetting(DRAFT_BOARDS_SETTING)));
  assertEquals(listed.length, MAX_DRAFT_BOARDS);
  // Sending the last draft empties the set: nothing is kept for the board.
  assertEquals(
    await keeper.keep("comments.drafts", boardId(2), '{"threads":[],"replies":{}}'),
    true,
  );
  assertEquals((await keeper.read(boardId(2))).values["comments.drafts"], undefined);
  assertEquals(
    JSON.parse(String(await state.getSetting(DRAFT_BOARDS_SETTING))).includes(boardId(2)),
    false,
  );
});

Deno.test("hostile: drafts with script-shaped text, an unknown anchor or too much text are handled", async () => {
  const keeper = new DeviceState(new MemoryAppState());
  const script = "<script>alert(1)</script>";
  assertEquals(await keeper.keep("comments.drafts", boardId(1), drafts(script)), true);
  assertEquals((await keeper.read(boardId(1))).values["comments.drafts"], drafts(script));
  const bad = JSON.stringify({
    threads: [{ id: "d", anchor: { type: "nope" }, text: "x" }],
    replies: {},
  });
  assertEquals(await keeper.keep("comments.drafts", boardId(1), bad), false);
  assertEquals(await keeper.keep("comments.drafts", boardId(1), drafts("x".repeat(10_001))), false);
  assertEquals(
    await keeper.keep("comments.drafts", boardId(1), '{"threads":[],"replies":{"__proto__":"x"}}'),
    false,
  );
  assertEquals(await keeper.keep("comments.drafts", boardId(1), "x".repeat(70_000)), false);
});

Deno.test("device state: merging never exceeds the slot bound and ignores unreadable kept text", () => {
  const many = Object.fromEntries(Array.from({ length: 64 }, (_, at) => [`s${at}`, "v"]));
  const merged = JSON.parse(
    mergedDeviceValue("rail.choices", JSON.stringify(many), '{"extra":"v"}'),
  );
  assertEquals(Object.keys(merged).length, 64);
  assertEquals(merged["extra"], "v");
  assertEquals(mergedDeviceValue("rail.choices", "not json", '{"a":"b"}'), '{"a":"b"}');
  assertEquals(mergedDeviceValue("rail.choices", "[1]", '{"a":"b"}'), '{"a":"b"}');
  assertEquals(mergedDeviceValue("shortcuts.used", '{"a":1}', '["a"]'), '["a"]');
  assertEquals(mergedDeviceValue("rail.layout", LAYOUT, "{}"), "{}");
  const used = mergedDeviceValue(
    "shortcuts.used",
    JSON.stringify(Array.from({ length: 500 }, (_, at) => `k${at}`)),
    '["fresh"]',
  );
  assertEquals(JSON.parse(used).length, 500);
});

Deno.test("device state: checkedDeviceValue answers the text or null", () => {
  assertEquals(checkedDeviceValue("rail.layout", LAYOUT), LAYOUT);
  assertEquals(checkedDeviceValue("rail.layout", 5), null);
  assertEquals(checkedDeviceValue("toString", "{}"), null);
  assertEquals(checkedDeviceValue("rail.rejected", "any text at all"), "any text at all");
  assertEquals(checkedDeviceValue("rail.rejected", "x".repeat(4_001)), null);
});

Deno.test("device commands: through the core, a value survives a new core, and a stranger board is refused", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-device-" }));
  try {
    const state = new MemoryAppState();
    const start = () =>
      AppCore.start({ appState: state, person: "Sam", defaultLocation: root }, () => newId());
    const first = await start();
    try {
      assertEquals(
        await first.runCommand("app.device.keep", { key: "rail.layout", value: LAYOUT }),
        { kept: true },
      );
      // No vault is open, so no board is held.
      assertEquals(
        await first.runCommand("app.device.keep", {
          key: "comments.drafts",
          board: boardId(1),
          value: drafts("x"),
        }),
        { kept: false },
      );
      // The schema refuses a name that is not on the list, before the core reads it.
      await assertRejects(() =>
        first.runCommand("app.device.keep", { key: "../../x", value: "{}" })
      );
      await assertRejects(() =>
        first.runCommand("app.device.keep", { key: "rail.layout", value: "x", extra: 1 })
      );
    } finally {
      await first.close();
    }
    const second = await start();
    try {
      assertEquals(await second.runCommand("app.device.read", {}), {
        values: { "rail.layout": LAYOUT },
      });
      assertEquals(await second.runCommand("app.device.read", { board: boardId(1) }), {
        values: { "rail.layout": LAYOUT },
      });
    } finally {
      await second.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("device state: every name the core keeps is one the protocol lists, and no other", () => {
  // A name the protocol does not list is refused when the page writes it, however the core would
  // have kept it: the wheel's banner answer was lost that way (#2664).
  assertEquals(
    [...DEVICE_SHAPE_NAMES].sort(),
    [...DEVICE_KEYS, ...DEVICE_BOARD_KEYS].sort(),
  );
});
