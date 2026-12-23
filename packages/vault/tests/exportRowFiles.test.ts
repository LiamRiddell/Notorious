/**
 * @module
 * A table row's files leaving the vault (#1411): a board's export writes them in `files/` beside
 * its file, kept when a copy is already there, as its pictures in `images/` are; one file saved
 * where the person chose is written like text, a taken name numbered and nothing replaced; and
 * the export worker refuses a message holding a file two ways.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { readExportFiles, writeExport } from "../module.ts";
import { handleExportMessage } from "../src/exportWriter.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Runs `test` with a new empty folder, removed after.
 */
async function inFolder(test: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-row-files-" });
  try {
    await test(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

/**
 * The names in `folder`, sorted.
 */
async function namesIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) names.push(entry.name);
  return names.sort();
}

const PAPER = `${"b".repeat(64)}.pdf`;
const BYTES = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");

Deno.test("export row files: files/ beside a board's file, a copy already there kept", async () => {
  await inFolder(async (folder) => {
    const files = [
      { name: "Kit.md", text: "| Name | Files |" },
      { name: `files/${PAPER}`, bytes: BYTES },
    ];
    assertEquals(await writeExport(folder, files), ["Kit.md", `files/${PAPER}`]);
    // A second export beside the first keeps the folder and the copy, so the links still lead.
    assertEquals(await writeExport(folder, files), ["Kit (2).md", `files/${PAPER}`]);
    assertEquals(await namesIn(folder), ["Kit (2).md", "Kit.md", "files"]);
    assertEquals(await namesIn(join(folder, "files")), [PAPER]);
  });
});

Deno.test("export row files: a file saved where the person chose never replaces one", async () => {
  await inFolder(async (folder) => {
    await Deno.writeTextFile(join(folder, "Plan.pdf"), "someone else's");
    assertEquals(await writeExport(folder, [{ name: "Plan.pdf", saved: BYTES }]), [
      "Plan (2).pdf",
    ]);
    assertEquals(await Deno.readTextFile(join(folder, "Plan.pdf")), "someone else's");
    assertEquals(await Deno.readFile(join(folder, "Plan (2).pdf")), BYTES);
  });
});

Deno.test("hostile: the export worker refuses a file held two ways, or saved past a folder", () => {
  for (
    const files of [
      [{ name: "Plan.pdf", saved: BYTES, text: "x" }],
      [{ name: "Plan.pdf", saved: BYTES, bytes: BYTES }],
      [{ name: "../Plan.pdf", saved: BYTES }],
      [{ name: "CON.pdf", saved: BYTES }],
      [{ name: "Plan.pdf", saved: "not bytes" }],
    ]
  ) {
    const replies: unknown[] = [];
    handleExportMessage(
      { type: "export.write", id: 1, folder: "C:/x", files, free: null },
      (reply) => replies.push(reply),
    );
    const [reply] = replies;
    assertEquals(Reflect.get(Object(reply), "code"), "invalid_message", JSON.stringify(files));
    assert(String(Reflect.get(Object(reply), "message")).length > 0);
  }
});

Deno.test("export row files: a row's file past 30 MB leaves, a picture past it never does", () => {
  const large = new Uint8Array(30 * 1024 * 1024 + 1);
  assert(Array.isArray(readExportFiles([{ name: `files/${PAPER}`, bytes: large }])));
  assert(Array.isArray(readExportFiles([{ name: "Plan.pdf", saved: large }])));
  const picture = `${"c".repeat(64)}.png`;
  assertEquals(
    readExportFiles([{ name: `images/${picture}`, bytes: large }]),
    "files[0]: must hold a picture of at most 30 MB",
  );
});
