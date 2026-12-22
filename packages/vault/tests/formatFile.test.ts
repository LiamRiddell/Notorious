/**
 * @module
 *
 * Tests of reading a JSON file that carries a format number (a vault's manifest, a document's
 * doc.json): the format is read before the rest, a newer one is refused as newer whatever else
 * the file holds, and every other problem names the field at fault.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { fieldsOf, oneOf } from "@notorious/validation";
import { FORMAT, readFormatFile } from "../src/formatFile.ts";

const SHAPE = fieldsOf({ format: FORMAT, kind: oneOf(["board", "tree"]) });

/**
 * Reads `text` as `shape.json`, a file of SHAPE at format 2 at most.
 */
function readShape(text: string) {
  return readFormatFile(text, "shape.json", SHAPE, 2);
}

Deno.test("format file: a good file is read, and fields it does not name are left unread", () => {
  assertEquals(readShape('{"format":2,"kind":"tree","later":{"x":1}}'), {
    ok: true,
    value: { format: 2, kind: "tree" },
  });
});

Deno.test("format file: a newer format is refused as newer, even when the rest changed shape", () => {
  assertEquals(readShape('{"format":3,"kind":{"renamed":true}}'), {
    ok: false,
    problem: "newer_format",
    message: "made by a newer Notorious (format 3)",
    format: 3,
  });
});

Deno.test("format file: anything else is a bad manifest naming what is wrong", () => {
  const cases: [string, string][] = [
    ["{", "shape.json is not valid JSON"],
    ["", "shape.json is not valid JSON"],
    ["[]", "shape.json: must be a plain object"],
    ["null", "shape.json: must be an object"],
    ['{"kind":"tree"}', 'shape.json: missing field "format"'],
    ['{"format":"1","kind":"tree"}', "shape.json.format: must be a positive whole number"],
    ['{"format":1.5,"kind":"tree"}', "shape.json.format: must be a positive whole number"],
    ['{"format":1,"kind":"kanban"}', "shape.json.kind: must be one of board, tree"],
  ];
  for (const [text, message] of cases) {
    assertEquals(readShape(text), { ok: false, problem: "bad_manifest", message }, text);
  }
});

Deno.test("format file: edge: every number is a format from 1 to 2^53 - 1, or refused", () => {
  for (const edge of NUMERIC_EDGES) {
    const text = JSON.stringify({ format: edge, kind: "board" });
    const read = readShape(text);
    const whole = Number.isSafeInteger(edge) && edge >= 1;
    // JSON writes the non-finite numbers as null, which is no format.
    const expected = !whole ? "bad_manifest" : edge > 2 ? "newer_format" : "ok";
    assertEquals(read.ok ? "ok" : read.problem, expected, String(edge));
  }
  for (const edge of TEXT_EDGES) assertEquals(readShape(edge).ok, false);
});

Deno.test("format file: hostile: prototype words and smuggled fields are never read", async () => {
  await expectPrototypeUntouched(() => {
    const smuggled = readShape('{"__proto__":{"format":1,"kind":"board"}}');
    assertEquals(smuggled.ok ? "ok" : smuggled.message, 'shape.json: missing field "format"');
    for (const word of PROTOTYPE_WORDS) {
      const read = readShape(JSON.stringify({ format: 1, kind: word }));
      assertEquals(read.ok, false, word);
    }
    // A deep file is refused as a file, never thrown.
    const deep = `{"format":1,"kind":${"[".repeat(5_000)}${"]".repeat(5_000)}}`;
    assertEquals(readShape(deep).ok, false);
  });
});
