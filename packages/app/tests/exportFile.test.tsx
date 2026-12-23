/**
 * One board exported as one JSON Canvas file (#279): the name it starts with, the path split
 * into its folder and file, the Save dialog behind Browse, and the command the export sends.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  canvasFileName,
  ExportDialog,
  exportPlace,
  exportSummary,
  fileExtension,
} from "../src/exportDialog.tsx";
import { joinPath, SaveChooserContext, splitPath } from "../src/folderField.tsx";
import { exportCall } from "../src/vaultHome/homeHelpers.ts";
import { readExportProgress } from "../src/store/appStore.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * The folder the export dialog in these tests starts in.
 */
const EXPORTS = "D:\\Exports";

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip budget",
  parent: null,
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};

Deno.test("canvasFileName: the board's name made a file name, with .canvas", () => {
  assertEquals(canvasFileName("Trip budget"), "Trip budget.canvas");
  assertEquals(canvasFileName("Q3: plan / review?"), "Q3 plan review.canvas");
  assertEquals(canvasFileName("Ends with dots..."), "Ends with dots.canvas");
  assertEquals(canvasFileName("   "), "Untitled.canvas");
  assertEquals(canvasFileName("CON"), "_CON.canvas");
  assertEquals(canvasFileName(`bell${String.fromCodePoint(7)}ring`), "bellring.canvas");
  assertEquals(canvasFileName("x".repeat(500)).length, 180 + ".canvas".length);
});

Deno.test("canvasFileName: hostile names stay plain file names", () => {
  for (const name of ["..\\..\\Windows\\win", "../../etc/passwd", "<script>alert(1)</script>"]) {
    const file = canvasFileName(name);
    assert(!/[<>:"/\\|?*]/.test(file), file);
    assert(file.endsWith(".canvas"));
  }
  assertEquals(canvasFileName("__proto__"), "__proto__.canvas");
});

Deno.test("splitPath and joinPath: a path's folder and file, either separator", () => {
  assertEquals(splitPath("D:\\Exports\\Trip budget.canvas"), {
    folder: "D:\\Exports",
    fileName: "Trip budget.canvas",
  });
  assertEquals(splitPath("C:\\Trip.canvas"), { folder: "C:\\", fileName: "Trip.canvas" });
  assertEquals(splitPath("/home/me/Trip.canvas"), { folder: "/home/me", fileName: "Trip.canvas" });
  assertEquals(splitPath("Trip.canvas"), { folder: "", fileName: "Trip.canvas" });
  assertEquals(splitPath("D:\\Exports\\"), { folder: "D:\\Exports", fileName: "" });
  assertEquals(joinPath("D:\\Exports", "Trip.canvas"), "D:\\Exports\\Trip.canvas");
  assertEquals(joinPath("D:\\Exports\\", "Trip.canvas"), "D:\\Exports\\Trip.canvas");
  assertEquals(joinPath("/home/me", "Trip.canvas"), "/home/me/Trip.canvas");
  assertEquals(joinPath("", "Trip.canvas"), "Trip.canvas");
});

Deno.test("exportPlace: one file is its folder and name, .canvas added; a folder stays a folder", () => {
  assertEquals(exportPlace("D:\\Exports\\Trip", true), {
    folder: "D:\\Exports",
    fileName: "Trip.canvas",
  });
  assertEquals(exportPlace("D:\\Exports\\Trip.CANVAS", true), {
    folder: "D:\\Exports",
    fileName: "Trip.CANVAS",
  });
  assertEquals(exportPlace("D:\\Exports\\", true), { folder: "D:\\Exports", fileName: null });
  assertEquals(exportPlace("  D:\\Exports  ", false), { folder: "D:\\Exports", fileName: null });
});

Deno.test("exportCall: a board's chosen file name rides along; nothing else gets one", () => {
  assertEquals(exportCall({ kind: "board", entry: BOARD }, "canvas", "D:\\x", "Trip.canvas"), {
    command: "app.board.export",
    input: {
      board: "01JB8Q00000000000000000BRD",
      format: "canvas",
      folder: "D:\\x",
      fileName: "Trip.canvas",
    },
  });
  assertEquals(
    exportCall({ kind: "board", entry: BOARD }, "markdown", "D:\\x")?.input["fileName"],
    undefined,
  );
  const project = { ...BOARD, kind: "project" as const, documentId: null };
  assertEquals(
    exportCall({ kind: "project", entry: project }, "canvas", "D:\\x", "Trip.canvas")?.input,
    { project: "2@1", format: "canvas", folder: "D:\\x" },
  );
});

Deno.test("ExportDialog: one board as JSON Canvas asks for a file, with Browse where it can", () => {
  const dialog = (oneFile: boolean) => (
    <ExportDialog
      name="Trip budget"
      folder={EXPORTS}
      oneFile={oneFile}
      onExport={() => Promise.resolve({ folder: "D:\\Exports", written: [] })}
      onDone={() => {}}
      onClose={() => {}}
    />
  );
  const asFile = renderToStaticMarkup(
    <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
      {dialog(true)}
    </SaveChooserContext.Provider>,
  );
  assertStringIncludes(asFile, "D:\\Exports\\Trip budget.canvas");
  assertStringIncludes(asFile, ">File<");
  assertStringIncludes(asFile, "Browse");
  // A project or the vault, or no save dialog: a folder, and no Browse without the dialog.
  const asFolder = renderToStaticMarkup(dialog(false));
  assertStringIncludes(asFolder, ">Folder<");
  assert(!asFolder.includes("Trip budget.canvas"));
});

Deno.test("ExportDialog: a picture offers Include comments, off unless ticked; other formats do not (#208)", () => {
  const dialog = (format: "png" | "canvas") =>
    renderToStaticMarkup(
      <ExportDialog
        name="Trip budget"
        folder={EXPORTS}
        oneFile
        picture={{ selected: 0 }}
        initialFormat={format}
        onExport={() => Promise.resolve({ folder: "D:\Exports", written: [] })}
        onDone={() => {}}
        onClose={() => {}}
      />,
    );
  const picture = dialog("png");
  assertStringIncludes(picture, "Include comments");
  assert(!/aria-checked="true"[^>]*>[^<]*<[^>]*>Include comments/.test(picture), "off at first");
  assert(!dialog("canvas").includes("Include comments"));
});

Deno.test("readExportProgress: two whole counts, no more written than there are", () => {
  assertEquals(readExportProgress(40, 120), { written: 40, total: 120 });
  assertEquals(readExportProgress(0, 0), { written: 0, total: 0 });
  for (
    const [written, total] of [[121, 120], [-1, 5], [1.5, 5], ["3", 5], [3, null], [NaN, 5]]
  ) {
    assertEquals(readExportProgress(written, total), null, `${written} of ${total}`);
  }
});

Deno.test("canvasFileName and exportPlace: a picture's file ends in .png and stays a plain name (#563)", () => {
  assertEquals(canvasFileName("Trip budget", "png"), "Trip budget.png");
  assertEquals(canvasFileName("CON", "png"), "_CON.png");
  assert(!/[/\\]/.test(canvasFileName("../../x", "png")));
  assertEquals(exportPlace("D:\\Exports\\Trip", true, "png"), {
    folder: "D:\\Exports",
    fileName: "Trip.png",
  });
  assertEquals(exportPlace("D:\\Exports\\Trip.PNG", true, "png").fileName, "Trip.PNG");
  // A name typed with the ending of another file the dialog writes gets this one in its place
  // (#4116), so the file written is the one the row shows.
  assertEquals(exportPlace("D:\\Exports\\Trip.canvas", true, "png").fileName, "Trip.png");
  // The report of #4116: the file written is the typed name with the chosen ending, in either order.
  assertEquals(
    exportPlace("D:\\Exports\\Checkout service.svg", true, "png").fileName,
    "Checkout service.png",
  );
  assertEquals(
    exportPlace("D:\\Exports\\Checkout service.svg", true, "svg").fileName,
    "Checkout service.svg",
  );
  assertEquals(exportPlace("D:\\Exports\\v1.2 plan", true, "png").fileName, "v1.2 plan.png");
  assertEquals(exportPlace("D:\\Exports\\Trip.svg.png", true, "svg").fileName, "Trip.svg");
  assertEquals(exportPlace("D:\\Exports\\.svg", true, "png", "Trip budget"), {
    folder: "D:\\Exports",
    fileName: "Trip budget.png",
  });
  assertEquals(exportPlace("D:\\Exports\\", true, "png", "Trip budget").fileName, null);
  // A folder export is never given a file name.
  assertEquals(exportPlace("D:\\Exports\\Trip.svg", false, "png").fileName, null);
  assertEquals(fileExtension("png", false), "png");
  assertEquals(fileExtension("png", true), "png");
  assertEquals(fileExtension("canvas", true), "canvas");
  assertEquals(fileExtension("canvas", false), null);
  assertEquals(fileExtension("markdown", true), null);
});

Deno.test("exportSummary: a picture scaled down to fit says so after its file", () => {
  assertEquals(
    exportSummary("Trip", {
      folder: "D:\\x",
      written: ["Trip.png"],
      note: "Scaled down to 8192 by 90",
    }),
    "Exported Trip.png to D:\\x. Scaled down to 8192 by 90",
  );
  assertEquals(
    exportSummary("Trip", { folder: "D:\\x", written: ["Trip.png"] }),
    "Exported Trip.png to D:\\x",
  );
});

Deno.test("ExportDialog: PNG picture is offered for the board on screen, with the selection when there is one (#563)", () => {
  const dialog = (picture: { selected: number } | undefined) =>
    renderToStaticMarkup(
      <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
        <ExportDialog
          name="Trip budget"
          folder={EXPORTS}
          oneFile
          {...(picture === undefined ? {} : { picture, initialFormat: "png" as const })}
          onExport={() => Promise.resolve({ folder: "D:\\Exports", written: [] })}
          onDone={() => {}}
          onClose={() => {}}
        />
      </SaveChooserContext.Provider>,
    );
  const withSelection = dialog({ selected: 2 });
  // The picture's file types sit under the Format control, and the area names the selection.
  for (const words of ["Picture", "PNG", "JPG", "SVG", "Whole board", "Selection", "Scale"]) {
    assertStringIncludes(withSelection, words);
  }
  assertStringIncludes(withSelection, "D:\\Exports\\Trip budget.png");
  assertStringIncludes(dialog({ selected: 1 }), "Selection");
  const nothing = dialog({ selected: 0 });
  // Nothing to choose between: no Area control, and no Selection.
  assert(!nothing.includes('title="Whole board"') && !nothing.includes(">Selection<"));
  // A board in the vault's list has no window to paint it: no picture format.
  const listed = dialog(undefined);
  assert(!listed.includes(">Picture<") && !listed.includes(">PNG<"));
});
