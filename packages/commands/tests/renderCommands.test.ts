/**
 * The render inputs (renderCommands.ts, #660, ADR-0142): a picture of blocks reads one or more
 * distinct block ids and an optional whole scale from 1 to 4, and nothing else; a Mermaid diagram's
 * export reads one block and a format. The commands that read them for an agent are the export
 * extras plugin's and the diagrams plugin's, tested in their packages.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import { MAX_PICTURE_BLOCKS } from "@notorious/protocol";
import {
  COPY_IMAGE_BLOCKS_INPUT,
  createRegistry,
  EXPORT_DIAGRAM_INPUT,
  EXPORT_IMAGE_INPUT,
  IMAGE_SCALES,
  InputError,
} from "../module.ts";

Deno.test("copy image: blocks and a scale read, the scale may be left out", () => {
  for (
    const input of [{ blocks: ["n1"] }, { blocks: ["n1", "n2"], scale: 1 }, {
      blocks: ["n1"],
      scale: 3,
    }]
  ) {
    assertEquals(check(COPY_IMAGE_BLOCKS_INPUT, input), { ok: true, value: input });
  }
  const most = Array.from({ length: MAX_PICTURE_BLOCKS }, (_, index) => `n${index}`);
  assert(check(COPY_IMAGE_BLOCKS_INPUT, { blocks: most }).ok);
  assertEquals(IMAGE_SCALES, { min: 1, max: 4, default: 2 });
  assert(Object.isFrozen(IMAGE_SCALES));
});

Deno.test("render commands: the shared packages declare none; the pictures and diagrams are plugins'", () => {
  const registry = createRegistry();
  assertEquals(registry.list().filter((command) => command.kind === "render"), []);
  // The export extras and diagrams plugins' packages declare these (ADR-0364, ADR-0391).
  const tools = [
    "board_clipboard_copy_image",
    "board_export_image",
    "board_export_pdf",
    "board_mermaid_export",
  ];
  for (const tool of tools) assertEquals(registry.fromTool(tool), undefined, tool);
});

Deno.test("mermaid export input: one diagram in svg, png or mmd, and nothing else (#1263)", () => {
  const input = EXPORT_DIAGRAM_INPUT;
  // Each of the three formats reads as given.
  for (const format of ["svg", "png", "mmd"] as const) {
    assertEquals(input.read({ block: "d1", format }, "input"), { block: "d1", format });
  }
  // No format, another format or spelling, more than one block, a path, an odd scale or theme,
  // a field not described, and prototype words as the format are each refused.
  const refused: unknown[] = [
    {},
    { block: "d1" },
    { block: "d1", format: "gif" },
    { block: "d1", format: "SVG" },
    { block: ["d1"], format: "svg" },
    { block: "../d1", format: "mmd" },
    { block: "d1", format: "png", scale: 9 },
    { block: "d1", format: "svg", theme: "sepia" },
    { block: "d1", format: "svg", extra: 1 },
    ...PROTOTYPE_WORDS.map((word) => ({ block: "d1", format: word })),
  ];
  for (const value of refused) {
    assertThrows(() => input.read(value, "input"), InputError, undefined, JSON.stringify(value));
  }
});

Deno.test("hostile: copy image input past its bounds, or with more in it, is refused", async () => {
  const most = Array.from({ length: MAX_PICTURE_BLOCKS + 1 }, (_, index) => `n${index}`);
  await expectPrototypeUntouched(() => {
    // Missing, empty, repeated or too many blocks; scales off the three; fields not described.
    const inputs: unknown[] = [
      {},
      { blocks: [] },
      { blocks: most },
      { blocks: ["n1", "n1"] },
      { blocks: "n1" },
      { blocks: ["n1"], scale: 0 },
      { blocks: ["n1"], scale: 5 },
      { blocks: ["n1"], scale: 2.5 },
      { blocks: ["n1"], scale: -0 },
      { blocks: ["n1"], scale: Number.POSITIVE_INFINITY },
      { blocks: ["n1"], scale: "2" },
      { blocks: ["n1"], extra: 1 },
      { blocks: ["../n1"] },
      { blocks: ["<img src=x onerror=alert(1)>"] },
      ...TEXT_EDGES.filter((edge) => !/^[A-Za-z0-9_-]+$/.test(edge)).map((edge) => ({
        blocks: [edge],
      })),
      ...PROTOTYPE_WORDS.map((word) => ({ blocks: ["n1"], [word]: 1 })),
      JSON.parse('{"blocks":["n1"],"__proto__":{"polluted":true}}'),
      null,
      [],
    ];
    // Each is refused, and none leaves anything on the prototype.
    for (const input of inputs) {
      assert(!check(COPY_IMAGE_BLOCKS_INPUT, input).ok, JSON.stringify(input)?.slice(0, 80));
    }
  });
});

Deno.test("export image (#563): the blocks are optional, the whole board when left out; the rest is refused", async () => {
  for (const input of [{}, { scale: 1 }, { blocks: ["n1"] }, { blocks: ["n1", "n2"], scale: 3 }]) {
    assertEquals(check(EXPORT_IMAGE_INPUT, input), { ok: true, value: input });
  }
  const most = Array.from({ length: MAX_PICTURE_BLOCKS + 1 }, (_, index) => `n${index}`);
  await expectPrototypeUntouched(() => {
    // Empty, repeated or too many blocks, scales off the three, and fields not described.
    const inputs: unknown[] = [
      { blocks: [] },
      { blocks: most },
      { blocks: ["n1", "n1"] },
      { blocks: "n1" },
      { scale: 5 },
      { scale: 2.5 },
      { board: "x" },
      { blocks: ["<img src=x onerror=alert(1)>"] },
      { blocks: ["a\u200Bb"] },
      ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
      JSON.parse('{"__proto__":{"polluted":true}}'),
      null,
      [],
    ];
    for (const input of inputs) {
      assert(!check(EXPORT_IMAGE_INPUT, input).ok, JSON.stringify(input)?.slice(0, 80));
    }
  });
});
