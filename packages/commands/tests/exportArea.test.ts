/**
 * @module
 * The Export dialog's choices as commands an agent calls too (#1735, ADR-0513): an `area` of the
 * board and a `width` in pixels on the picture and the PDF, a JPG, and the board's own SVG, each
 * read through the command's schema, and each hostile size refused by name with a plain reason
 * before any window is asked.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import { APP_COMMANDS, EXPORT_IMAGE_INPUT, EXPORT_PDF_INPUT, EXPORT_SVG_INPUT } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const AREA = { x: -120.5, y: 40, w: 800, h: 450 };

Deno.test("board.export.image reads an area, a width and a file type", () => {
  for (
    const input of [
      {},
      { area: AREA },
      { area: AREA, width: 1_920 },
      { width: 1 },
      { width: 8_192, type: "jpg", background: "board" },
      { scale: 3, type: "png", background: "transparent" },
      { blocks: ["f1"], area: { x: 0, y: 0, w: 1, h: 1 } },
    ]
  ) {
    const read = check(EXPORT_IMAGE_INPUT, input);
    assert(read.ok, JSON.stringify(input));
    assertEquals<unknown>(read.value, input);
  }
});

Deno.test("board.export.pdf takes an area but no width or file type; board.export.svg takes neither scale nor width", () => {
  assert(check(EXPORT_PDF_INPUT, { area: AREA, scale: 4 }).ok);
  assertFalse(check(EXPORT_PDF_INPUT, { width: 100 }).ok);
  assertFalse(check(EXPORT_PDF_INPUT, { type: "jpg" }).ok);
  assert(check(EXPORT_SVG_INPUT, { area: AREA, theme: "dark", background: "transparent" }).ok);
  assertFalse(check(EXPORT_SVG_INPUT, { scale: 2 }).ok);
  assertFalse(check(EXPORT_SVG_INPUT, { width: 100 }).ok);
});

Deno.test("hostile: an area, a width or a file type out of shape is refused with a plain reason", async () => {
  await expectPrototypeUntouched(() => {
    const refused: unknown[] = [
      { area: { x: 0, y: 0, w: 0, h: 10 } },
      { area: { x: 0, y: 0, w: -5, h: 10 } },
      { area: { x: 0, y: 0, w: 10, h: 1e6 + 1 } },
      { area: { x: 1e9 + 1, y: 0, w: 10, h: 10 } },
      { area: { x: Number.NaN, y: 0, w: 10, h: 10 } },
      { area: { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 } },
      { area: { x: 0, y: 0, w: 10 } },
      { area: { x: "0", y: 0, w: 10, h: 10 } },
      { area: [0, 0, 10, 10] },
      { area: { x: 0, y: 0, w: 10, h: 10, extra: 1 } },
      { area: null },
      { width: 0 },
      { width: -1 },
      { width: 8_193 },
      { width: 1.5 },
      { width: Number.NaN },
      { width: "100" },
      { type: "gif" },
      { type: "JPG" },
      { type: "svg" },
      { scale: 0 },
      { scale: 5 },
      ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
    ];
    for (const input of refused) {
      assertFalse(check(EXPORT_IMAGE_INPUT, input).ok, JSON.stringify(input)?.slice(0, 80));
    }
    // The reason is plain words naming the field and its range, never a stack or a type name.
    const width = check(EXPORT_IMAGE_INPUT, { width: 100_000 });
    assert(!width.ok);
    assertStringIncludes(width.problem.path, "width");
    assertStringIncludes(width.problem.message, "from 1 to 8192");
    const area = check(EXPORT_IMAGE_INPUT, { area: { x: 0, y: 0, w: 0, h: 5 } });
    assert(!area.ok);
    assertStringIncludes(area.problem.path, "area");
  });
});

Deno.test("app.board.export reads a JPG, the board's SVG, an area and a width", () => {
  const schema = APP_COMMANDS.find((known) => known.name === "app.board.export")?.input;
  // The forms the dialog sends, then the file names and sizes the schema refuses.
  assert(schema !== undefined);
  for (
    const input of [
      { board: BOARD, format: "jpg", folder: "D:\\x", fileName: "Trip.jpg", width: 1_024 },
      { board: BOARD, format: "boardsvg", folder: "D:\\x", fileName: "Trip.svg", area: AREA },
      { board: BOARD, format: "png", folder: "D:\\x", area: AREA, scale: 4 },
      { board: BOARD, format: "pdf", folder: "D:\\x", area: AREA },
    ]
  ) {
    const read = check(schema, input);
    assert(read.ok, JSON.stringify(input));
    assertEquals<unknown>(read.value, input);
  }
  const base = { board: BOARD, format: "jpg", folder: "D:\\x" };
  for (
    const input of [
      { ...base, fileName: "../Trip.jpg" },
      { ...base, fileName: "Trip.jpg." },
      { ...base, fileName: "Trip.JPEG" },
      { ...base, width: 0 },
      { ...base, width: 8_193 },
      { ...base, area: { x: 0, y: 0, w: -1, h: 1 } },
      { ...base, format: "jpeg" },
      { ...base, format: "boardSvg" },
    ]
  ) {
    assertFalse(check(schema, input).ok, JSON.stringify(input));
  }
});

Deno.test("app.export.cancel takes nothing, and refuses anything handed to it", () => {
  const cancel = APP_COMMANDS.find((known) => known.name === "app.export.cancel");
  assert(cancel !== undefined);
  assertEquals(cancel.effect, "write");
  assert(check(cancel.input, {}).ok);
  assertFalse(check(cancel.input, { board: BOARD }).ok);
  assertFalse(check(cancel.input, null).ok);
});
