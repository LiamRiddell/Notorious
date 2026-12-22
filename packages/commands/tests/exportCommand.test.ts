/**
 * `app.board.export` with the PNG format (#563, ADR-0179): the format, the selection and the scale
 * it reads, the file name it takes for each format, and the formats a project or the vault export
 * still take.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import { APP_COMMANDS } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const command = (name: string) => APP_COMMANDS.find((known) => known.name === name);

Deno.test("app.board.export: PNG reads with a selection, a scale and a .png file name", () => {
  const schema = command("app.board.export")?.input;
  assert(schema !== undefined);
  // Each form the dialog and an agent send: with and without a name, a selection and a scale.
  for (
    const input of [
      { board: BOARD, format: "png", folder: "D:\\x" },
      { board: BOARD, format: "png", folder: "D:\\x", fileName: "Trip.png" },
      { board: BOARD, format: "png", folder: "D:\\x", blocks: ["n1", "n2"], scale: 3 },
      { board: BOARD, format: "canvas", folder: "D:\\x", fileName: "Trip.canvas" },
    ]
  ) {
    assertEquals(check(schema, input), { ok: true, value: input });
  }
});

Deno.test("app.board.export: PDF reads with a selection, a scale and a .pdf file name (#236)", () => {
  const schema = command("app.board.export")?.input;
  assert(schema !== undefined);
  for (
    const input of [
      { board: BOARD, format: "pdf", folder: "D:\\x" },
      { board: BOARD, format: "pdf", folder: "D:\\x", fileName: "Trip.pdf" },
      { board: BOARD, format: "pdf", folder: "D:\\x", blocks: ["f1", "f2"], scale: 1 },
      { board: BOARD, format: "pdf", folder: "D:\\x", scale: 4, theme: "dark" },
      { board: BOARD, format: "png", folder: "D:\\x", theme: "light", background: "transparent" },
    ]
  ) {
    assertEquals(check(schema, input), { ok: true, value: input });
  }
});

Deno.test("hostile: app.board.export refuses file names with a folder in them, or the wrong extension, and a bad selection", async () => {
  const schema = command("app.board.export")?.input;
  assert(schema !== undefined);
  const base = { board: BOARD, format: "png", folder: "D:\\x" };
  await expectPrototypeUntouched(() => {
    // Names that climb or carry a drive, the wrong extension, then selections and scales off the
    // schema, then formats and fields that are not described.
    const inputs: unknown[] = [
      { ...base, fileName: "../Trip.png" },
      { ...base, fileName: "..\\Trip.png" },
      { ...base, fileName: "C:Trip.png" },
      { ...base, fileName: "Trip.png." },
      { ...base, fileName: "Trip.jpeg" },
      { ...base, fileName: ".png" },
      { ...base, fileName: "Tr\u0000ip.png" },
      { ...base, fileName: "a".repeat(250) + ".png" },
      { ...base, blocks: [] },
      { ...base, blocks: "n1" },
      { ...base, blocks: ["n1", "n1"] },
      { ...base, blocks: Array.from({ length: 10_001 }, (_, i) => `n${i}`) },
      { ...base, blocks: ["../n1"] },
      { ...base, scale: 0 },
      { ...base, scale: 5 },
      { ...base, theme: "Dark" },
      { ...base, theme: "sepia" },
      { ...base, background: "none" },
      { ...base, background: "__proto__" },
      { ...base, scale: 1.5 },
      { ...base, format: "PDF" },
      { ...base, format: "pdf", fileName: "Trip.png.pdf/" },
      { ...base, format: "pdf", fileName: "../Trip.pdf" },
      { ...base, format: "pdf", fileName: "Trip.pdf." },
      { ...base, format: "__proto__" },
      ...PROTOTYPE_WORDS.map((word) => ({ ...base, [word]: 1 })),
    ];
    for (const input of inputs) {
      assert(!check(schema, input).ok, JSON.stringify(input)?.slice(0, 80));
    }
  });
});

Deno.test("app.project.export and app.vault.export still take the text formats alone", () => {
  for (const name of ["app.project.export", "app.vault.export"]) {
    const schema = command(name)?.input;
    assert(schema !== undefined);
    const base = name === "app.project.export" ? { project: "2@1", folder: "D:\\x" } : {
      folder: "D:\\x",
    };
    assert(check(schema, { ...base, format: "csv" }).ok, name);
    assert(!check(schema, { ...base, format: "png" }).ok, name);
  }
});
