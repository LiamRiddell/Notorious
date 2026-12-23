/**
 * @module
 * A file nobody added on this device leaves an export with the mark of the internet (#1676): on
 * Windows its `Zone.Identifier` stream says `ZoneId=3`, so Windows warns before it opens or runs;
 * a file without the mark has no stream; a drive that refuses the mark keeps the file, logs why,
 * and the export goes on.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { DENO_DISK, type ExportDisk, writeExport, ZONE_MARK } from "../module.ts";
import { handleExportMessage } from "../src/exportWriter.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Runs `work` in a new folder that is removed after.
 */
async function inFolder(work: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-zone-" });
  try {
    await work(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("export zone: a file from elsewhere is marked, one added here is not", async () => {
  await inFolder(async (folder) => {
    const written = await writeExport(folder, [
      { name: "files/page.html.txt", text: "<script>alert(1)</script>", zone: true },
      { name: "files/photo.png", saved: new Uint8Array([137, 80, 78, 71]) },
    ]);
    assertEquals(written.length, 2);
    const [page, photo] = written.map((name) => join(folder, ...name.split("/")));
    assertEquals(await Deno.readTextFile(page ?? ""), "<script>alert(1)</script>");
    if (Deno.build.os !== "windows") return;
    assertEquals(await Deno.readTextFile(`${page}:Zone.Identifier`), ZONE_MARK);
    const unmarked = await Deno.readTextFile(`${photo}:Zone.Identifier`).then(
      () => true,
      (error: unknown) => {
        assert(error instanceof Deno.errors.NotFound, String(error));
        return false;
      },
    );
    assertEquals(unmarked, false);
  });
});

Deno.test("export zone: a drive that refuses the mark keeps the file and logs why", async () => {
  await inFolder(async (folder) => {
    // A drive that keeps no streams refuses every mark.
    const refusing: ExportDisk = {
      ...DENO_DISK,
      markZone: () => Promise.reject(new Error("The parameter is incorrect. (os error 87)")),
    };
    const lines: string[] = [];
    const unroute = routeErrorLog((line) => lines.push(line));
    try {
      const written = await writeExport(
        folder,
        [
          { name: "a.bin", saved: new Uint8Array([77, 90]), zone: true },
          { name: "b.txt", text: "next", zone: true },
        ],
        () => {},
        { disk: refusing },
      );
      assertEquals(written, ["a.bin", "b.txt"]);
    } finally {
      unroute();
    }
    // Both files are written, and each refused mark is one line in the log.
    assertEquals(lines.length, 2);
    assertEquals(await Deno.readTextFile(join(folder, "b.txt")), "next");
  });
});

Deno.test("export zone: a mark that is not true or false refuses the message", () => {
  for (const zone of ["yes", 1, null, { ZoneId: 3 }]) {
    const replies: unknown[] = [];
    const handled = handleExportMessage({
      type: "export.write",
      id: 1,
      folder: "C:/nowhere",
      files: [{ name: "a.txt", text: "x", zone }],
      free: null,
    }, (reply) => replies.push(reply));
    assert(handled);
    assertEquals(JSON.stringify(replies).includes("invalid_message"), true, String(zone));
  }
});
