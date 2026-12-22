/**
 * @module
 * The board's background (#222, ADR-0254): one of eleven names, or null for the theme's own. It
 * rides as the `background` edit and in a board's snapshot and patches. Boundary: each name reads,
 * null reads, nothing else does. Hostile: wrong case, look-alike letters, zero-width characters,
 * CSS-shaped text, prototype words, other types, and a name an edit leaves out.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  BOARD_BACKGROUND,
  BOARD_BACKGROUND_NAMES,
  BOARD_PATCH,
  COLLABORATION_PROTOCOL_VERSION,
  readBoardOperation,
} from "../module.ts";

Deno.test("background: eleven names, each unique, in lower case with underscores", () => {
  assertEquals(BOARD_BACKGROUND_NAMES.length, 11);
  assertEquals(new Set(BOARD_BACKGROUND_NAMES).size, 11);
  for (const name of BOARD_BACKGROUND_NAMES) assert(/^[a-z]+(_[a-z]+)?$/.test(name), name);
});

Deno.test("background: each name and null read, nothing else does", () => {
  // Every name and null read.
  for (const name of [...BOARD_BACKGROUND_NAMES, null]) {
    assert(check(BOARD_BACKGROUND, name).ok, String(name));
  }
  // Then the values that must not: wrong case, look-alikes, CSS, other types, prototype words.
  const bad: unknown[] = [
    undefined,
    "",
    "Black",
    "BLACK",
    "dark-gray",
    "dark gray",
    " black",
    "black\n",
    "blаck",
    "black​",
    "#000",
    "#000000",
    "rgb(0, 0, 0)",
    "black; background: url(x)",
    "<script>alert(1)</script>",
    "x".repeat(70_000),
    0,
    1,
    true,
    [],
    ["black"],
    { name: "black" },
    ...PROTOTYPE_WORDS,
  ];
  for (const value of bad) assert(!check(BOARD_BACKGROUND, value).ok, String(value).slice(0, 30));
});

Deno.test("background: the edit names a background or null, and nothing more", () => {
  assertEquals(readBoardOperation({ action: "background", name: "gray" }), {
    action: "background",
    name: "gray",
  });
  assertEquals(readBoardOperation({ action: "background", name: null }), {
    action: "background",
    name: null,
  });
  const bad: unknown[] = [
    { action: "background" },
    { action: "background", name: "mauve" },
    { action: "background", name: "gray", color: "#ff0000" },
    { action: "background", name: "__proto__" },
    { action: "background", name: ["gray"] },
  ];
  for (const edit of bad) assertThrows(() => readBoardOperation(edit), Error, undefined);
});

Deno.test("background: a patch carries it, or leaves it out, and refuses a name it does not know", () => {
  const patch = {
    board: "01JB8Q00000000000000000BRD",
    seq: 2,
    blocks: [],
    removed: [],
    connectors: [],
    disconnected: [],
  };
  assert(check(BOARD_PATCH, patch).ok);
  assert(check(BOARD_PATCH, { ...patch, background: "black" }).ok);
  assert(check(BOARD_PATCH, { ...patch, background: null }).ok);
  assert(!check(BOARD_PATCH, { ...patch, background: "mauve" }).ok);
  assert(!check(BOARD_PATCH, { ...patch, background: 3 }).ok);
});

Deno.test("background: the protocol version that brought it is current or later", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 49);
});
