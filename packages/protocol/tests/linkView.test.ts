/**
 * @module
 * A link card's view in the protocol (#182, ADR-0270): `linkView` is a style field of exactly two
 * values, `card` and `embed`, in a block's style and in a style patch (where null resets it); a
 * value in another case, another script, a name from the prototype, or of the wrong type is
 * refused; and protocol 50 brought it.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BLOCK_STYLE,
  COLLABORATION_PROTOCOL_VERSION,
  isStyleField,
  LINK_VIEWS,
  parseClientMessage,
  STYLE_FIELD_VALUES,
  STYLE_FIELDS,
  STYLE_PATCH,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000KCK";

Deno.test("link view: two values, a style field, brought by protocol 50", () => {
  assertEquals([...LINK_VIEWS], ["card", "embed"]);
  assert(STYLE_FIELDS.includes("linkView"));
  assert(isStyleField("linkView"));
  assert(COLLABORATION_PROTOCOL_VERSION >= 50);
  for (const view of LINK_VIEWS) {
    assert(check(STYLE_FIELD_VALUES.linkView, view, "view").ok, view);
    assert(check(BLOCK_STYLE, { linkView: view }, "style").ok, view);
    assert(check(STYLE_PATCH, { linkView: view }, "patch").ok, view);
  }
  // A patch resets it with null; a block's style holds no null.
  assert(check(STYLE_PATCH, { linkView: null }, "patch").ok);
  assert(!check(BLOCK_STYLE, { linkView: null }, "style").ok);
});

Deno.test("hostile: a view that is no view is refused in a style and in a patch", async () => {
  // Every shape of wrong: case, space, look-alikes, size, types and the prototype's names.
  const refused: unknown[] = [
    "",
    "Card",
    "EMBED",
    " embed",
    "embed ",
    "embеd",
    "embed​",
    "player",
    "x".repeat(100_000),
    0,
    1,
    true,
    false,
    [],
    ["embed"],
    { value: "embed" },
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES.filter((text) => text !== "card" && text !== "embed"),
  ];
  for (const value of refused) {
    assert(
      !check(BLOCK_STYLE, { linkView: value }, "style").ok,
      JSON.stringify(value)?.slice(0, 40),
    );
    assert(
      !check(STYLE_PATCH, { linkView: value }, "patch").ok,
      JSON.stringify(value)?.slice(0, 40),
    );
  }
  await expectPrototypeUntouched(() => check(STYLE_PATCH, { linkView: "__proto__" }, "patch"));
});

Deno.test("link view: a style edit and an add carry it, a raw command is read or refused by name", () => {
  // A raw command carrying one operation, as a client sends it.
  const edit = (operation: unknown) =>
    parseClientMessage({
      type: "command",
      id: 1,
      board: BOARD,
      operations: [operation],
      note: null,
    }).ok;
  // A style edit sets or resets the view and takes nothing else beside it.
  assert(edit({ action: "style", id: "b1", style: { linkView: "embed" } }));
  assert(edit({ action: "style", id: "b1", style: { linkView: null } }));
  assert(!edit({ action: "style", id: "b1", style: { linkView: "Embed" } }));
  assert(!edit({ action: "style", id: "b1", style: { linkView: "embed", extra: 1 } }));
  assert(
    edit({
      action: "add",
      block: {
        id: "b2",
        kind: "linkCard",
        x: 0,
        y: 0,
        w: 320,
        h: 180,
        href: "https://youtu.be/dQw4w9WgXcQ",
        style: { linkView: "embed" },
      },
    }),
  );
});
