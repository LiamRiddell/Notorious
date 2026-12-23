/**
 * @module
 * A table row's files through the core (#1411, ADR-0331): the page and agents store a file sent
 * as base64 in the open vault once by its content, a kind the vault does not keep refused by name
 * before the vault is touched; one of a row's files is saved outside the vault under the name
 * the save dialog gave, never replacing a file, refused for a name that is not its kind or is a
 * device, a file the row no longer holds and one still on its way; and an export carries a row's
 * files beside its table. The rows' commands are the tables plugin's (ADR-0389), so the core here
 * is the app's composition: the plugin packages' commands and the app's board worker.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A small PDF's bytes.
 */
const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");

/**
 * A core with a vault open in a temporary folder holding board Plan with table t, and an empty
 * folder outside the vault to save into, all removed after `run`.
 */
async function withTable(
  run: (core: AppCore, board: string, row: string, out: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-row-files-" }));
  const out = join(root, "Downloads");
  await Deno.mkdir(out);
  // A core whose default place is the temporary folder, so Downloads counts as chosen.
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
      // The developer switch: this plugin is held back from the public alpha (ADR-0403).
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    // A vault, a board in a project, and table t on it, seen by the person's replica.
    await core.runCommand("app.vault.create", { name: "Trip", location: root });
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    await core.createBoard("Plan", project, null);
    const board = core.boards().find((entry) => entry.name === "Plan")?.id ?? "";
    const added = await core.run(
      board,
      [{ command: "board.table.add", input: { id: "t", x: 0, y: 0, title: "Kit" } }],
      null,
      null,
    );
    assert(added.ok, JSON.stringify(added));
    const row = await settledRow(core, board);
    await run(core, board, row, out);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The first row of table t once the person's replica holds it.
 */
async function settledRow(core: AppCore, board: string): Promise<string> {
  for (let tries = 0; tries < 100; tries++) {
    const table = (await core.openBoard(board)).blocks.find((block) => block.id === "t")?.table;
    const row = table?.rows[0]?.id;
    if (row !== undefined) return row;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("the table never reached the replica");
}

/**
 * The files row `row` of table t holds once the person's replica holds `count` of them.
 */
async function filesOf(core: AppCore, board: string, row: string, count: number) {
  for (let tries = 0; tries < 100; tries++) {
    const table = (await core.openBoard(board)).blocks.find((block) => block.id === "t")?.table;
    const files = table?.rows.find((each) => each.id === row)?.files ?? [];
    if (files.length === count) return files;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`the row never held ${count} files`);
}

Deno.test("core row files: a file is stored once by its content and answered as a row names it", async () => {
  await withTable(async (core) => {
    const stored = await core.runCommand("vault.file.store", {
      data: encodeBase64(PDF),
      name: "D:\\Trips\\Plan.pdf",
    });
    assert("file" in stored, JSON.stringify(stored));
    assertEquals(stored.file.name, "Plan.pdf");
    assertEquals(stored.file.bytes, PDF.length);
    assert(/^[0-9A-HJKMNP-TV-Z]{26}\.pdf$/.test(stored.file.asset), stored.file.asset);
    assertEquals(await core.storeRowFile(encodeBase64(PDF), "again.pdf"), {
      ...stored.file,
      name: "again.pdf",
    });
  });
});

Deno.test("hostile: a kind the vault does not keep, or text that is no base64, is refused by name", async () => {
  await withTable(async (core) => {
    const program = encodeBase64(new TextEncoder().encode("MZ this program cannot be run"));
    await assertRejects(
      () => core.runCommand("vault.file.store", { data: program, name: "setup.exe" }),
      Error,
      "not .exe files",
    );
    await assertRejects(
      () => core.runCommand("vault.file.store", { data: program, name: "report.pdf" }),
      Error,
      "not the PDF its name says",
    );
    for (const data of ["not base64!", "abc", "===="]) {
      await assertRejects(() => core.runCommand("vault.file.store", { data, name: "a.txt" }));
    }
  });
});

Deno.test("core row files: saved outside the vault as the dialog named it, never replacing one", async () => {
  await withTable(async (core, board, row, out) => {
    const file = await core.storeRowFile(encodeBase64(PDF), "Plan.pdf");
    const attached = await core.run(
      board,
      [{ command: "board.table.row.attach", input: { id: "t", row, files: [file] } }],
      null,
      null,
    );
    assert(attached.ok, JSON.stringify(attached));
    await filesOf(core, board, row, 1);
    const input = { board, table: "t", row, asset: file.asset, folder: out, fileName: "Plan.pdf" };
    assertEquals(await core.runCommand("app.table.file.save", input), {
      folder: out,
      written: ["Plan.pdf"],
    });
    assertEquals(await Deno.readFile(join(out, "Plan.pdf")), PDF);
    // A name taken already is written as the next free one.
    const again = await core.runCommand("app.table.file.save", input);
    assert("written" in again);
    assertEquals(again.written, ["Plan (2).pdf"]);
    // An export carries the file beside the table, in files/.
    const exported = await core.exportBoard(board, "markdown", out);
    assert(
      exported.written.some((name) => name.endsWith(`files/${file.asset}`)),
      exported.written.join(),
    );
  });
});

Deno.test("hostile: a wrong kind, a device name, a file gone and one still syncing are not saved", async () => {
  await withTable(async (core, board, row, out) => {
    const file = await core.storeRowFile(encodeBase64(PDF), "Plan.pdf");
    // A file the vault has not received (a collaborator's, still syncing) attached by an agent.
    const syncing = { asset: `${"0".repeat(64)}.pdf`, name: "Theirs.pdf", bytes: 10 };
    await core.run(
      board,
      [{ command: "board.table.row.attach", input: { id: "t", row, files: [file, syncing] } }],
      null,
      null,
    );
    await filesOf(core, board, row, 2);
    const base = { board, table: "t", row, asset: file.asset, folder: out };
    await assertRejects(
      () => core.runCommand("app.table.file.save", { ...base, fileName: "Plan.exe" }),
      Error,
      "must end in .pdf",
    );
    await assertRejects(
      () => core.runCommand("app.table.file.save", { ...base, fileName: "CON.pdf" }),
      Error,
      "device",
    );
    await assertRejects(
      () =>
        core.runCommand("app.table.file.save", {
          ...base,
          asset: `${"9".repeat(64)}.pdf`,
          fileName: "x.pdf",
        }),
      Error,
      "no longer holds",
    );
    await assertRejects(
      () =>
        core.runCommand("app.table.file.save", {
          ...base,
          asset: syncing.asset,
          fileName: "Theirs.pdf",
        }),
      Error,
      "hasn't reached this vault",
    );
    const names: string[] = [];
    for await (const entry of Deno.readDir(out)) names.push(entry.name);
    assertEquals(names, []);
  });
});

/**
 * Whether code point `code` is a control, zero-width or bidirectional character that can hide
 * what a name says.
 */
function hides(code: number): boolean {
  const ranges = [[0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069]];
  return code === 0xfeff || ranges.some(([first = 0, last = 0]) => code >= first && code <= last);
}

Deno.test("hostile: a dropped file's name that climbs, hides characters or is shaped like a script is kept as plain text, inside the vault", async () => {
  await withTable(async (core, _board, _row, out) => {
    const given = [
      "..\\..\\..\\evil.pdf",
      "../../../evil.pdf",
      "C:\\Windows\\System32\\evil.pdf",
      "Plan\u202efdp.exe.pdf",
      "Pl\u0430n\u200b.pdf",
      "<script>alert(1)</script>.pdf",
      `${"x".repeat(1_000)}.pdf`,
    ];
    for (const name of given) {
      const file = await core.storeRowFile(encodeBase64(PDF), name);
      // Only the file's own name is kept, never a folder it names or a character that hides.
      assert(!/[\\/]/.test(file.name), file.name);
      for (const character of file.name) assert(!hides(character.codePointAt(0) ?? 0), name);
      assert(file.name.endsWith(".pdf"), file.name);
      assert(/^[0-9A-HJKMNP-TV-Z]{26}\.pdf$/.test(file.asset), file.asset);
      assertEquals(file.bytes, PDF.length);
    }
    // Nothing was written outside the vault, whatever a name said.
    const parent = join(out, "..");
    for await (const entry of Deno.readDir(parent)) assert(entry.name !== "evil.pdf", entry.name);
    for await (const entry of Deno.readDir(out)) assert(false, `written outside: ${entry.name}`);
    // A script-shaped kind and a program renamed as a picture are refused before the vault.
    await assertRejects(
      () => core.storeRowFile(encodeBase64(PDF), "<script>.js"),
      Error,
      "not .js files",
    );
    await assertRejects(
      () =>
        core.storeRowFile(
          encodeBase64(new TextEncoder().encode("MZ this program cannot be run")),
          "photo.png",
        ),
      Error,
    );
  });
});

Deno.test("core row files: a file is attached only when the vault holds it, and a made-up or trashed one is refused in the same words (#1985)", async () => {
  await withTable(async (core, board, row) => {
    const file = await core.storeRowFile(encodeBase64(PDF), "Plan.pdf");
    const attach = (asset: string) =>
      core.run(
        board,
        [{
          command: "board.table.row.attach",
          input: { id: "t", row, files: [{ ...file, asset }] },
        }],
        null,
        null,
      );
    // An id nothing in the vault holds, and one that is trashed.
    const nowhere = await attach(`01JB8Q6Z3V4K5M6N7P8Q9R0S9Z.pdf`);
    const id = file.asset.slice(0, 26);
    await core.runCommand("vault.asset.trash", { assets: [id] });
    const trashed = await attach(file.asset);
    const refusals = [nowhere, trashed].map((refused) =>
      refused.ok ? "allowed" : `${refused.code}: ${refused.message}`
    );
    assertEquals(refusals[0], refusals[1]);
    assert(refusals[0]?.startsWith("not_allowed: "), refusals[0]);
    // Restored, it is held again and attaches.
    await core.runCommand("vault.asset.restore", { assets: [id] });
    const restored = await attach(file.asset);
    assert(restored.ok, JSON.stringify(restored));
    await filesOf(core, board, row, 1);
  });
});
