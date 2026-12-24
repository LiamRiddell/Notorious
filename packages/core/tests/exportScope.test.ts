/**
 * Exporting a project or the whole vault through the core: every board in a folder of its
 * project's, written by the export worker into a new folder, with the refusals said plainly.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { EXPORT_PROGRESS, named, writeFailure } from "../src/exportThread.ts";
import { check } from "@notorious/validation";

/**
 * A core with a vault holding Japan (two boards, and Kyoto inside it with one) and a board
 * in no project, and a folder outside the vault to export into.
 */
async function withVault(run: (core: AppCore, out: string, japan: string) => Promise<void>) {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-export-scope-" }));
  const out = join(root, "Exports");
  await Deno.mkdir(out);
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const japan = present((await core.createProject("Japan", null)).created, "Japan");
    const kyoto = present((await core.createProject("Kyoto", japan)).created, "Kyoto");
    await core.createBoard("Planning", japan);
    await core.createBoard("Budget", japan);
    await core.createBoard("Temples", kyoto);
    await boardInProject(core, "Loose");
    await run(core, out, japan);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("export: a project's boards, and its projects', go into a folder named after it", async () => {
  await withVault(async (core, out, japan) => {
    const result = await core.exportProject(japan, "canvas", out);
    assertEquals(result.written.toSorted(), [
      "Japan/Budget.canvas",
      "Japan/Kyoto/Temples.canvas",
      "Japan/Planning.canvas",
    ]);
    const text = await Deno.readTextFile(join(out, "Japan", "Kyoto", "Temples.canvas"));
    assertEquals(JSON.parse(text), { nodes: [], edges: [] });
  });
});

Deno.test("export: the whole vault, and a second export beside the first", async () => {
  await withVault(async (core, out) => {
    const first = await core.exportVault("markdown", out);
    assertEquals(first.written, [], "empty boards have no notes to write");
    const canvas = await core.exportVault("canvas", out);
    assert(canvas.written.includes("My vault/Tests/Loose.canvas"), canvas.written.join(", "));
    assert(canvas.written.includes("My vault/Japan/Kyoto/Temples.canvas"));
    // A second export never mixes into the first: it gets a folder of its own.
    const again = await core.exportVault("canvas", out);
    assert(
      again.written.every((name) => name.startsWith("My vault (2)/")),
      again.written.join(", "),
    );
  });
});

Deno.test("export: a folder inside the vault, one that is not there, or an unknown project is refused", async () => {
  await withVault(async (core, out, japan) => {
    const vault = present((await core.snapshot()).vault, "the open vault").path;
    await assertRejects(() => core.exportVault("canvas", vault), Error, "outside the vault");
    await assertRejects(
      () => core.exportProject(japan, "canvas", join(out, "gone")),
      Error,
      "Can't find",
    );
    await assertRejects(() => core.exportProject("99@99", "canvas", out), Error, "no project");
    await assertRejects(
      () =>
        core.runCommand("app.project.export", { project: "../x", format: "canvas", folder: out }),
    );
  });
});

Deno.test("writeFailure: a full disk is said plainly; anything else as it was", () => {
  for (
    const message of [
      "No space left on device (os error 28)",
      "There is not enough space on the disk. (os error 112)",
    ]
  ) {
    assert(writeFailure(message).startsWith("There isn't enough space on that drive"));
  }
  assertEquals(writeFailure("Access is denied. (os error 5)"), "Access is denied. (os error 5)");
});

Deno.test("export: one board as JSON Canvas goes into the file the Save dialog named", async () => {
  await withVault(async (core, out) => {
    const board = core.boards().find((entry) => entry.name === "Loose")?.id ?? "";
    const input = { board, format: "canvas", folder: out, fileName: "Trip budget, final.canvas" };
    const result = await core.runCommand("app.board.export", input);
    assertEquals(result, { folder: out, written: ["Trip budget, final.canvas"] });
    // The same name again is never replaced: the second file takes the next free name.
    const again = await core.runCommand("app.board.export", input);
    assertEquals(again, { folder: out, written: ["Trip budget, final (2).canvas"] });
    // Markdown is a folder of notes, so a file name is not used for it.
    const markdown = await core.runCommand("app.board.export", { ...input, format: "markdown" });
    assertEquals(markdown, { folder: out, written: [] });
  });
});

Deno.test("export: cards selected inside a frame are written with the frame's name", async () => {
  await withVault(async (core, out) => {
    const board = core.boards().find((entry) => entry.name === "Loose")?.id ?? "";
    const add = (block: Record<string, unknown>) => ({
      command: "board.block.add",
      input: { block },
    });
    const card = { kind: "note", y: 100, w: 200, h: 200, parent: "inner" };
    const added = await core.run(board, [
      add({ id: "outer", kind: "frame", title: "Pricing", x: 0, y: 0, w: 1200, h: 900 }),
      add({
        id: "inner",
        kind: "frame",
        title: "Small teams",
        x: 20,
        y: 60,
        w: 900,
        h: 700,
        parent: "outer",
      }),
      add({ ...card, id: "s1", text: "Too many steps", x: 40 }),
      add({ ...card, id: "s2", text: "Not chosen", x: 300 }),
    ], null);
    assert(added.ok);
    // The core's own view of the board takes the change a moment after the board made it.
    await until(async () => (await core.openBoard(board)).blocks.length === 4);
    const input = { board, format: "markdown", folder: out, blocks: ["s1"] };
    const result = await core.runCommand("app.board.export", input);
    assertEquals(result, { folder: out, written: ["Too many steps.md"] });
    assertEquals(
      await Deno.readTextFile(join(out, "Too many steps.md")),
      '---\nframe: "Pricing / Small teams"\n---\n\nToo many steps\n',
    );
  });
});

/**
 * Waits until `ready` holds, or fails after `ms`.
 */
async function until(ready: () => Promise<boolean>, ms = 5_000): Promise<void> {
  const started = Date.now();
  while (!(await ready())) {
    if (Date.now() - started > ms) throw new Error("timed out");
    await new Promise((done) => setTimeout(done, 25));
  }
}

Deno.test("export: hostile file names are refused before anything is written", async () => {
  await withVault(async (core, out) => {
    const board = core.boards().find((entry) => entry.name === "Loose")?.id ?? "";
    const hostile = [
      "../escape.canvas",
      "sub/dir.canvas",
      "no-extension",
      "trailing .canvas",
      ".canvas",
      "x".repeat(300) + ".canvas",
      `bell${String.fromCodePoint(7)}.canvas`,
      "aux.txt",
    ];
    for (const fileName of hostile) {
      await assertRejects(
        () =>
          core.runCommand("app.board.export", { board, format: "canvas", folder: out, fileName }),
        Error,
        undefined,
        fileName.slice(0, 40),
      );
    }
    assertEquals([...Deno.readDirSync(out)], [], "nothing was written");
  });
});

Deno.test("named: only one JSON Canvas file takes the chosen name", () => {
  const files = [{ name: "Loose.canvas", text: "{}" }];
  assertEquals(named(files, "canvas", "Chosen.canvas"), [{ name: "Chosen.canvas", text: "{}" }]);
  assertEquals(named(files, "canvas", null), files);
  assertEquals(named(files, "markdown", "Chosen.canvas"), files);
  const two = [...files, { name: "Other.canvas", text: "{}" }];
  assertEquals(named(two, "canvas", "Chosen.canvas"), two);
});

Deno.test("export: the page hears how far an export has got, ending with every file written", async () => {
  await withVault(async (core, out) => {
    const heard: { written: number; total: number }[] = [];
    const stop = core.listen((event) => {
      if (event.type === "export.progress") {
        heard.push({ written: event.written, total: event.total });
      }
    });
    const result = await core.exportVault("canvas", out);
    stop();
    assertEquals(heard.at(-1), { written: result.written.length, total: result.written.length });
  });
});

Deno.test("EXPORT_PROGRESS: a report that is not two whole counts is ignored", () => {
  const read = (value: unknown) => check(EXPORT_PROGRESS, value, "export.progress").ok;
  assert(read({ type: "export.progress", written: 3, total: 9 }));
  for (
    const value of [
      { type: "export.progress", written: -1, total: 9 },
      { type: "export.progress", written: 1.5, total: 9 },
      { type: "export.progress", written: "3", total: 9 },
      { type: "export.reply", written: 3, total: 9 },
      { type: "export.progress", written: 3, total: 9, extra: 1 },
      null,
      "export.progress",
    ]
  ) {
    assert(!read(value), JSON.stringify(value));
  }
});
