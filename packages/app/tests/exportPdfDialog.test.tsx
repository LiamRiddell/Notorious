/**
 * @module
 * The export dialog's PDF document (#236, ADR-0206): offered only where a window paints the board,
 * one `.pdf` file chosen in the Save dialog, its pages of the whole board or of the selection.
 * Hostile: a frame name that would climb out of its folder or name a device.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  canvasFileName,
  DEFAULT_PICTURE_CHOICES,
  ExportDialog,
  exportPlace,
  fileExtension,
  painted,
  pictureInput,
} from "../src/exportDialog.tsx";

Deno.test("export dialog: a PDF is one painted file, named .pdf", () => {
  assertEquals(fileExtension("pdf", true), "pdf");
  assertEquals(fileExtension("pdf", false), "pdf");
  assert(painted("pdf") && painted("png"));
  assertFalse(painted("canvas") || painted("markdown") || painted("csv"));
  assertEquals(exportPlace("C:\\Out\\Trip", true, "pdf"), {
    folder: "C:\\Out",
    fileName: "Trip.pdf",
  });
  assertEquals(exportPlace("C:\\Out\\Trip.PDF", true, "pdf").fileName, "Trip.PDF");
  assertEquals(canvasFileName("Week one", "pdf"), "Week one.pdf");
  assertEquals(canvasFileName("..", "pdf"), "Untitled.pdf");
  assertEquals(canvasFileName("nul", "pdf"), "_nul.pdf");
});

Deno.test("export dialog: a picture's look becomes the command's scale, theme and background", () => {
  assertEquals(pictureInput(DEFAULT_PICTURE_CHOICES), { scale: 2 });
  assertEquals(pictureInput({ scale: 4, theme: "dark", background: "transparent" }), {
    scale: 4,
    theme: "dark",
    background: "transparent",
  });
  assertEquals(pictureInput({ scale: 1, theme: "screen", background: "board" }), { scale: 1 });
});

Deno.test("export dialog: PDF is offered only where the board is painted", () => {
  const nothing = () => {};
  const onExport = () => Promise.resolve({ folder: "C:\\", written: [] });
  const painting = renderToStaticMarkup(
    <ExportDialog
      name="Trip"
      folder="C:\\"
      oneFile
      picture={{ selected: 2 }}
      initialFormat="pdf"
      onExport={onExport}
      onDone={nothing}
      onClose={nothing}
    />,
  );
  assertStringIncludes(painting, ">PDF<");
  assertStringIncludes(painting, "Area");
  // A painted format offers its scale, theme and background.
  for (const words of ["Scale", "4x", "As on screen", "Dark", "Transparent"]) {
    assertStringIncludes(painting, words);
  }
  const listed = renderToStaticMarkup(
    <ExportDialog
      name="Trip"
      folder="C:\\"
      onExport={onExport}
      onDone={nothing}
      onClose={nothing}
    />,
  );
  assertFalse(listed.includes(">PDF<"), "a board in the vault's list has no window");
  assertFalse(listed.includes("Transparent"), "JSON Canvas has no look to choose");
});
