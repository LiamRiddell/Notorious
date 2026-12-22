/**
 * @module
 * The export dialog's Mermaid formats (#1263, ADR-0334): SVG and the Mermaid source offered only
 * when the board on screen holds a diagram, each written as a file per diagram into a folder, of
 * the whole board or of the selection; SVG takes the theme it is drawn in. A board in the vault's
 * list, or one with no diagram, offers neither.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { diagrammed, ExportDialog, fileExtension, scoped } from "../src/exportDialog.tsx";

/**
 * The dialog for a board with `diagrams` Mermaid diagrams, opened on `format`.
 */
function dialog(diagrams: number | undefined, format?: "svg" | "mmd"): string {
  const nothing = () => {};
  return renderToStaticMarkup(
    <ExportDialog
      name="Launch"
      folder="C:\\"
      oneFile
      picture={{ selected: 1 }}
      {...(diagrams === undefined ? {} : { diagrams })}
      {...(format === undefined ? {} : { initialFormat: format })}
      onExport={() => Promise.resolve({ folder: "C:\\", written: [] })}
      onDone={nothing}
      onClose={nothing}
    />,
  );
}

Deno.test("export dialog: a diagram's drawing and source are written a file each, to a folder", () => {
  assert(diagrammed("svg") && diagrammed("mmd"));
  assertFalse(diagrammed("png") || diagrammed("canvas"));
  assert(scoped("svg") && scoped("mmd") && scoped("png") && scoped("pdf"));
  assert(scoped("markdown") && scoped("csv"), "the text files are of the board or the selection");
  assertFalse(scoped("canvas"));
  assertEquals([fileExtension("svg", true), fileExtension("mmd", true)], [null, null]);
});

Deno.test("export dialog: SVG and the source are offered only with a diagram on the board", () => {
  const svg = dialog(2, "svg");
  for (
    const words of ["Diagrams", "Drawings (SVG)", "Mermaid source", "Whole board", "Selection"]
  ) {
    assertStringIncludes(svg, words);
  }
  // SVG is drawn in a theme; the source has no look.
  assertStringIncludes(svg, "As on screen");
  const source = dialog(2, "mmd");
  assertStringIncludes(source, "Mermaid source");
  assertFalse(source.includes("As on screen"));
  for (const none of [dialog(0), dialog(undefined)]) {
    assertFalse(none.includes("Mermaid source"), "no diagram, no source to write");
    assertFalse(none.includes("Drawings (SVG)"), "no diagram, no drawing to write");
  }
});
