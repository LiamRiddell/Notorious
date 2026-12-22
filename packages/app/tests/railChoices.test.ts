/**
 * The rail's flyout choices kept on this device across restarts (#145): kept as they are made,
 * read back on start, and anything unreadable, oversized, prototype-shaped, from a newer build or
 * for a slot taken away read as no choice, never a crash.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import type { DeviceStorage } from "../src/deviceStorage.ts";
import {
  followRailChoices,
  keepRailChoices,
  RAIL_CHOICES_KEY,
  readRailChoices,
} from "../src/railChoices.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

/**
 * A storage that keeps what it is given, or refuses every write.
 */
function memoryStorage(refuse = false): DeviceStorage & { kept: Map<string, string> } {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      if (refuse) throw new DOMException("full", "QuotaExceededError");
      kept.set(key, value);
    },
  };
}

/**
 * A storage holding `raw` under the choices' key.
 */
function holding(raw: string): DeviceStorage {
  const storage = memoryStorage();
  storage.kept.set(RAIL_CHOICES_KEY, raw);
  return storage;
}

/**
 * Puts the board store's rail choices back to none.
 */
function clearChoices(): void {
  useBoardStore.setState({ railChoices: {} });
}

Deno.test("rail choices: kept and read back, only a choice its slot offers", () => {
  const storage = memoryStorage();
  assertEquals(readRailChoices(RAIL_SLOTS, storage), {});
  keepRailChoices({ frame: "a4" }, storage);
  assertEquals(readRailChoices(RAIL_SLOTS, storage), { frame: "a4" });
  // A choice from a newer build, or a slot since taken away (the shape's and the pen's slots are
  // their plugins'), is left out; the rest stay.
  keepRailChoices({ shape: "circle", frame: "letter", gone: "x", select: "hand" }, storage);
  assertEquals(readRailChoices(RAIL_SLOTS, storage), { frame: "letter" });
  // A slot's choice is read through its own list, so another slot's choice is no choice.
  keepRailChoices({ frame: "highlighter" }, storage);
  assertEquals(readRailChoices(RAIL_SLOTS, storage), {});
});

Deno.test("rail choices: anything unreadable is read as none", () => {
  for (const raw of ["", "{", "null", "[]", '"frame"', "1", '{"frame":1}', '{"frame":null}']) {
    assertEquals(readRailChoices(RAIL_SLOTS, holding(raw)), {}, raw);
  }
  for (const value of VALUE_EDGES) {
    // A value JSON cannot hold (a big integer) cannot be in storage either.
    if (typeof value === "bigint") continue;
    const raw = JSON.stringify({ frame: value }) ?? "undefined";
    assertEquals(readRailChoices(RAIL_SLOTS, holding(raw)), {}, raw);
  }
  // Oversized: a long choice, a long slot name, or more slots than the rail could hold.
  assertEquals(readRailChoices(RAIL_SLOTS, holding(JSON.stringify({ frame: "c".repeat(65) }))), {});
  assertEquals(readRailChoices(RAIL_SLOTS, holding(JSON.stringify({ ["s".repeat(65)]: "a" }))), {});
  const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`slot${i}`, "x"]));
  assertEquals(
    readRailChoices(RAIL_SLOTS, holding(JSON.stringify({ ...many, frame: "a4" }))),
    {},
  );
  // No storage, or one that throws on reading.
  assertEquals(readRailChoices(RAIL_SLOTS, null), {});
  const throwing: DeviceStorage = {
    getItem: () => {
      throw new DOMException("blocked", "SecurityError");
    },
    setItem: () => {},
  };
  assertEquals(readRailChoices(RAIL_SLOTS, throwing), {});
});

Deno.test("rail choices: hostile slot names and choices never reach the rail", async () => {
  for (const word of PROTOTYPE_WORDS) {
    await expectPrototypeUntouched(() => {
      const raw = `{"${word}":{"polluted":true},"frame":"a4"}`;
      assertEquals(readRailChoices(RAIL_SLOTS, holding(raw)), {}, word);
      assertEquals(
        readRailChoices(RAIL_SLOTS, holding(JSON.stringify({ frame: word }))),
        {},
        `${word} as a choice`,
      );
    });
  }
  // Look-alike, script-shaped and other edge texts are not a choice any slot offers.
  for (const edge of TEXT_EDGES) {
    assertEquals(readRailChoices(RAIL_SLOTS, holding(JSON.stringify({ frame: edge }))), {}, edge);
  }
  assertEquals(readRailChoices(RAIL_SLOTS, holding('{"frame":"а4"}')), {}, "Cyrillic а");
  assertEquals(readRailChoices(RAIL_SLOTS, holding('{"Frame":"a4"}')), {}, "capital slot");
});

Deno.test("rail choices: a full or refusing storage keeps them for this session only", () => {
  const full = memoryStorage(true);
  keepRailChoices({ frame: "a4" }, full);
  assertEquals(full.kept.size, 0);
  keepRailChoices({ frame: "a4" }, null);
});

Deno.test("rail choices: followed from the store, kept on start without overriding this session", () => {
  clearChoices();
  const storage = memoryStorage();
  keepRailChoices({ frame: "a4" }, storage);
  // A choice made this session before the rail was followed stays.
  useBoardStore.getState().chooseVariant("frame", "mobile");
  const stop = followRailChoices(RAIL_SLOTS, storage);
  try {
    assertEquals(useBoardStore.getState().railChoices, { frame: "mobile" });
    useBoardStore.getState().chooseVariant("frame", "letter");
    assertEquals(readRailChoices(RAIL_SLOTS, storage), { frame: "letter" });
    // Closing a board keeps them, and so does starting again.
    useBoardStore.getState().reset();
    assertEquals(readRailChoices(RAIL_SLOTS, storage), { frame: "letter" });
    clearChoices();
  } finally {
    stop();
  }
  // Once stopped, nothing more is written.
  useBoardStore.getState().chooseVariant("frame", "a4");
  assertEquals(readRailChoices(RAIL_SLOTS, storage)["frame"], undefined);
  const restarted = followRailChoices(RAIL_SLOTS, storage);
  restarted();
  assertEquals(useBoardStore.getState().railChoices["frame"], "a4", "this session's own wins");
  clearChoices();
  const fresh = followRailChoices(RAIL_SLOTS, holding('{"frame":"tablet"}'));
  fresh();
  assertEquals(useBoardStore.getState().railChoices, { frame: "tablet" });
  clearChoices();
});

Deno.test("hostile: rail choices throw on a storage fault that is not a refusal", () => {
  const faulty: DeviceStorage = {
    getItem: () => {
      throw new TypeError("a fault of the page");
    },
    setItem: () => {
      throw new TypeError("a fault of the page");
    },
  };
  assertThrows(() => readRailChoices(RAIL_SLOTS, faulty), TypeError, "a fault of the page");
  assertThrows(() => keepRailChoices({}, faulty), TypeError, "a fault of the page");
});

Deno.test("rail choices: a fresh device or profile starts the sticky tool on light yellow (ADR-0461)", () => {
  const sticky = RAIL_SLOTS.find((slot) => slot.id === "sticky");
  assertEquals(sticky !== undefined, true);
  // Nothing kept, as on a new install: no choice, so the tool uses its default, light yellow.
  assertEquals(readRailChoices(RAIL_SLOTS, memoryStorage()), {});
  assertEquals(Object.hasOwn(readRailChoices(RAIL_SLOTS, memoryStorage()), "sticky"), false);
  // Unreadable, hostile or foreign kept text is read as no choice too.
  for (
    const raw of [
      "",
      "{",
      "null",
      "[]",
      '{"sticky":"nonsense"}',
      '{"sticky":7}',
      '{"__proto__":"x"}',
    ]
  ) {
    assertEquals(Object.hasOwn(readRailChoices(RAIL_SLOTS, holding(raw)), "sticky"), false, raw);
  }
  // A color the person chose is kept and read back, so green is green until another is chosen.
  const kept = readRailChoices(RAIL_SLOTS, holding('{"sticky":"green-s"}'));
  assertEquals(kept["sticky"], "green-s");
});
