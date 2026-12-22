/**
 * @module
 * The input of `app.view.connector_preview_style` (#515): a style read field by field, no style
 * at all, and the input an agent might send that is not one (a field that is not a style field,
 * a wrong kind of value, prototype words, script-shaped text, a list for the style). Each is
 * read or refused by name, never thrown as a raw error, and `Object.prototype` is unchanged.
 */
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { CONNECTOR_PREVIEW_STYLE_INPUT, CONNECTORS_COMMANDS } from "../commands.ts";

Deno.test("preview style command: is a registered view command an agent can call", () => {
  const command = CONNECTORS_COMMANDS.commands.find((each) =>
    each.name === "app.view.connector_preview_style"
  );
  assertEquals(command?.input, CONNECTOR_PREVIEW_STYLE_INPUT);
});

Deno.test("preview style command: a style, no style and an empty input are read", () => {
  const read = (input: unknown) => CONNECTOR_PREVIEW_STYLE_INPUT.read(input, "input");
  assertEquals(read({ style: { width: 6, stroke: "dashed" } }).style, {
    width: 6,
    stroke: "dashed",
  });
  assertEquals(read({}).style, undefined);
  assertEquals(read({ style: {} }).style, {});
});

Deno.test("preview style command: input that is not a style is refused by name", () => {
  const refused: unknown[] = [
    { style: [] },
    { style: "red" },
    { style: null },
    { style: { width: "wide" } },
    { style: { width: 1e9 } },
    { style: { width: -1 } },
    { style: { opacity: Number.NaN } },
    { style: { stroke: "<script>alert(1)</script>" } },
    { style: { color: "‮ff0000" } },
    { style: { startCap: "constructor" } },
    { style: { unknownField: 1 } },
    null,
    [],
    "style",
  ];
  for (const input of refused) {
    assertThrows(() => CONNECTOR_PREVIEW_STYLE_INPUT.read(input, "input"), InputError);
  }
});

Deno.test("preview style command: prototype words as fields or values never reach a lookup", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      for (const input of [{ style: { [word]: 1 } }, { style: { stroke: word } }, { [word]: 1 }]) {
        try {
          CONNECTOR_PREVIEW_STYLE_INPUT.read(JSON.parse(JSON.stringify(input)), "input");
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
        }
      }
    }
  });
});
