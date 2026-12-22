/**
 * @module
 * What Home does with the Export dialog's request (homeExport.ts, #1735): the text formats are
 * written by the core, and a picture, a PDF, the diagrams and a backup of the vault, which only a
 * board on screen makes, are refused in plain words.
 */
import { assertEquals, assertRejects } from "@std/assert";
import type { ExportFormat } from "@notorious/protocol";
import { NotSupportedError } from "@notorious/validation/errors";
import type { ExportRequest } from "../src/exportDialog.tsx";
import { homeExport, ONLY_FROM_THE_BOARD } from "../src/homeExport.ts";
import type { ExportScope } from "../src/vaultHome/homeHelpers.ts";

const SCOPE: ExportScope = { kind: "vault" };

/**
 * A request for `format`.
 */
function request(format: ExportRequest["format"]): ExportRequest {
  return {
    kind: "canvas",
    format,
    folder: "D:\\Out",
    fileName: "Trip.canvas",
    area: "board",
    frame: null,
    drawn: null,
    look: null,
    comments: false,
    keepColors: false,
  };
}

Deno.test("the text formats are written through the scope's writer, with the folder and the file name", async () => {
  const written: unknown[] = [];
  const write = (
    scope: ExportScope,
    format: ExportFormat,
    folder: string,
    fileName: string | null,
  ) => {
    written.push([scope.kind, format, folder, fileName]);
    return Promise.resolve({ folder, written: [] });
  };
  for (const format of ["canvas", "markdown", "csv"] as const) {
    await homeExport(SCOPE, request(format), write);
  }
  assertEquals(written.map((entry) => Reflect.get(Object(entry), 1)), [
    "canvas",
    "markdown",
    "csv",
  ]);
});

Deno.test("a picture, a PDF, the diagrams or a vault backup are refused: only a board on screen makes them", async () => {
  let called = 0;
  const write = () => {
    called++;
    return Promise.resolve({ folder: "D:\\Out", written: [] });
  };
  for (const format of ["png", "jpg", "pdf", "boardsvg", "svg", "mmd", null] as const) {
    const refused = await assertRejects(
      () => homeExport(SCOPE, request(format), write),
      NotSupportedError,
    );
    assertEquals(refused.message, ONLY_FROM_THE_BOARD);
  }
  assertEquals(called, 0, "nothing was written");
});
