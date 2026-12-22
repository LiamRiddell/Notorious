/**
 * @module
 * A sticky's author in the protocol (#206, ADR-0185): no edit carries an author, so a client
 * cannot name one (an `add` naming one is refused, as is every other edit that tries); a block
 * read back carries `author`, a person or an agent with a name, or leaves it out; and the style
 * field `showAuthor` is true or false and nothing else.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BLOCK_AUTHOR,
  isStyleField,
  MAX_NAME,
  parseClientMessage,
  readServerMessage,
  STYLE_FIELDS,
  STYLE_PATCH,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000KCK";

/**
 * Whether a raw command carrying `operation` is read.
 */
function commandReads(operation: unknown): boolean {
  return parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [operation],
    note: null,
  }).ok;
}

/**
 * A block as a read returns it, with `fields` over its defaults.
 */
function blockView(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    id: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "V",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * Whether a read answer holding `block` is read.
 */
function viewReads(block: unknown): boolean {
  return readServerMessage({
    type: "blocks",
    id: 1,
    board: BOARD,
    seq: 0,
    blocks: [block],
    connectors: [],
  }).ok;
}

/**
 * A new sticky as an `add` edit carries it, with `fields` over its place.
 */
function addEdit(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    action: "add",
    block: { id: "s1", kind: "sticky", x: 0, y: 0, w: 220, h: 200, ...fields },
  };
}

Deno.test("block author protocol: an add or any edit that names an author is refused", () => {
  assert(commandReads(addEdit({})), "the add itself is read");
  const author = { kind: "person", name: "Ana" };
  assertEquals(commandReads(addEdit({ author })), false, "an add naming an author");
  assertEquals(commandReads(addEdit({ author: null })), false, "an add with a null author");
  assertEquals(commandReads(addEdit({ author: "Ana" })), false, "an add naming a string");
  const others: unknown[] = [
    { action: "style", id: "s1", style: { showAuthor: true }, author },
    { action: "title", id: "s1", title: "x", author },
    { action: "insert", id: "s1", at: 0, text: "x", author },
    { action: "delete", id: "s1", at: 0, length: 1, author },
    { action: "lock", id: "s1", locked: true, author },
    { action: "move", id: "s1", x: 0, y: 0, author },
    { action: "author", id: "s1", author },
  ];
  for (const operation of others) {
    assertEquals(commandReads(operation), false, JSON.stringify(operation));
  }
});

Deno.test("block author protocol: showAuthor in a style edit is true or false, nothing else", () => {
  assert(commandReads({ action: "style", id: "s1", style: { showAuthor: true } }));
  assert(commandReads({ action: "style", id: "s1", style: { showAuthor: false } }));
  assert(commandReads({ action: "style", id: "s1", style: { showAuthor: null } }), "reset");
  for (const value of ["true", "yes", 1, 0, [], {}, "", "false"]) {
    assertEquals(
      commandReads({ action: "style", id: "s1", style: { showAuthor: value } }),
      false,
      JSON.stringify(value),
    );
  }
  assert(STYLE_FIELDS.includes("showAuthor"));
  assert(isStyleField("showAuthor"));
  assertEquals(isStyleField("author"), false, "author is no style field");
  assert(check(STYLE_PATCH, { showAuthor: true }).ok);
  assertEquals(check(STYLE_PATCH, { showAuthor: "true" }).ok, false);
});

Deno.test("block author protocol: a block read back carries its author, or leaves it out", () => {
  assert(viewReads(blockView({})), "no author");
  assert(viewReads(blockView({ author: { kind: "person", name: "Ana" } })));
  assert(viewReads(blockView({ author: { kind: "agent", name: "Scout" } })));
  assert(viewReads(blockView({ author: { kind: "person", name: "x".repeat(MAX_NAME) } })));
  const refused: Record<string, unknown>[] = [
    { author: null },
    { author: "Ana" },
    { author: { kind: "robot", name: "Ana" } },
    { author: { kind: "person", name: "x".repeat(MAX_NAME + 1) } },
    { author: { kind: "person", name: "Ana", extra: 1 } },
    { author: { kind: "person" } },
    { author: { name: "Ana" } },
    { author: [] },
  ];
  for (const fields of refused) {
    assertEquals(viewReads(blockView(fields)), false, JSON.stringify(fields));
  }
});

Deno.test("block author protocol: an author's name is read as text, whatever it looks like", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const name of [
        ...PROTOTYPE_WORDS,
        ...TEXT_EDGES.filter((edge) => edge.length <= MAX_NAME && edge.isWellFormed()),
      ]
    ) {
      const read = check(BLOCK_AUTHOR, { kind: "agent", name });
      assert(read.ok, name);
      assertEquals(read.value.name, name);
    }
    // A prototype word as a kind is no kind.
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(check(BLOCK_AUTHOR, { kind: word, name: "Ana" }).ok, false, word);
    }
    // A look-alike of a kind is no kind.
    assertEquals(check(BLOCK_AUTHOR, { kind: "pеrson", name: "Ana" }).ok, false);
  });
});
