/**
 * @module
 * Pictures through the core (#176, ADR-0117): the page and agents store a picture file sent as
 * base64 in the open vault once by its content, the page reads it back by its blob name, and
 * `board.image.add` places an image of it centered on a point, sized from the picture. A file that
 * is no picture Notorious shows is refused by name before the vault is touched, and so is base64
 * that is not.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The search, vault and board workers start from the app's entries, so the search worker reads
// the images plugin's kind as the app's does.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * A PNG's signature and header for a picture `width` by `height`.
 */
function png(width: number, height: number): Uint8Array {
  const side = (
    value: number,
  ) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...side(width),
    ...side(height),
    ...[8, 6, 0, 0, 0, 1],
  ]);
}

/**
 * A core with a new vault open in a temporary folder, both removed after `run`.
 */
async function withVault(run: (core: AppCore, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-pictures-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      // The image's edits and kind are the images plugin's (ADR-0388), composed as the app does.
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Trip", location: root });
    await run(core, root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("core images: a picture is stored once by its content and read back as base64", async () => {
  await withVault(async (core) => {
    const bytes = png(1600, 1200);
    const stored = await core.runCommand("vault.image.store", { data: encodeBase64(bytes) });
    // An asset record answers `asset` too, so the stored picture is told apart by its size.
    assert("width" in stored, JSON.stringify(stored));
    assertEquals([stored.width, stored.height], [1600, 1200]);
    assert(/^[0-9A-HJKMNP-TV-Z]{26}\.png$/.test(stored.asset), stored.asset);
    assertEquals(await core.storeImage(encodeBase64(bytes)), stored, "the same file, one asset");
    assertEquals(await core.readImage(stored.asset), { data: encodeBase64(bytes) });
  });
});

Deno.test("core images: board.image.add places the picture centered, its size from the picture", async () => {
  await withVault(async (core) => {
    await runBoardCommand(core, { name: "Plan" });
    const board = (await core.snapshot()).entries.find((entry) => entry.name === "Plan")
      ?.documentId ?? "";
    const image = await core.storeImage(encodeBase64(png(4000, 3000)));
    const added = await core.run(
      board,
      [{
        command: "board.image.add",
        input: { id: "photo", image, x: 0, y: 0, text: "The team", title: "June" },
      }],
      null,
      null,
    );
    assertEquals(added.ok, true, JSON.stringify(added));
    // The person's replica takes the change in a moment after the board worker answers.
    let photo = undefined;
    for (let tries = 0; tries < 100 && photo === undefined; tries++) {
      photo = (await core.openBoard(board)).blocks.find((block) => block.id === "photo");
      if (photo === undefined) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assertEquals(
      [photo?.x, photo?.y, photo?.w, photo?.h, photo?.text, photo?.title],
      [-500, -375, 1000, 750, "The team", "June"],
    );
    assertEquals(photo?.image, image);
  });
});

Deno.test("hostile: a file that is no picture, or text that is no base64, is refused by name", async () => {
  await withVault(async (core) => {
    const program = encodeBase64(new TextEncoder().encode("MZ this program cannot be run"));
    await assertRejects(
      () => core.runCommand("vault.image.store", { data: program }),
      Error,
      "PNG, JPEG, GIF, WebP, BMP or SVG",
    );
    for (const data of ["not base64!", "abc", "", "====", "x".repeat(5)]) {
      await assertRejects(() => core.runCommand("vault.image.store", { data }), Error);
    }
    await assertRejects(() => core.readImage(`../${"0".repeat(64)}.png`), Error);
    await assertRejects(() => core.readImage(`${"0".repeat(64)}.png`), Error);
  });
});

Deno.test("core images: with no vault open, nothing is stored or read", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-no-vault-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await assertRejects(() => core.storeImage(encodeBase64(png(1, 1))), Error, "no vault");
    await assertRejects(() => core.readImage(`${"0".repeat(64)}.png`), Error, "no vault");
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("core images: a board's export copies each picture beside its Markdown link", async () => {
  await withVault(async (core, root) => {
    await runBoardCommand(core, { name: "Plan" });
    const board = (await core.snapshot()).entries.find((entry) => entry.name === "Plan")
      ?.documentId ?? "";
    const bytes = png(640, 480);
    const image = await core.storeImage(encodeBase64(bytes));
    await core.run(
      board,
      [{
        command: "board.image.add",
        input: { id: "photo", image, x: 0, y: 0, text: "The team" },
      }],
      null,
      null,
    );
    // The person's replica takes the change in a moment after the board worker answers.
    for (let tries = 0; tries < 100; tries++) {
      if ((await core.openBoard(board)).blocks.some((block) => block.id === "photo")) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const out = await Deno.makeTempDir({ dir: root, prefix: "export-" });
    const outside = await Deno.makeTempDir({ prefix: "notorious-export-out-" });
    try {
      const result = await core.exportBoard(board, "markdown", outside);
      assert(result.written.includes(`images/${image.asset}`), JSON.stringify(result.written));
      const markdown = await Deno.readTextFile(`${outside}/Images.md`);
      assert(markdown.includes(`![The team](images/${image.asset})`), markdown);
      assertEquals(await Deno.readFile(`${outside}/images/${image.asset}`), bytes);
    } finally {
      await Deno.remove(outside, { recursive: true });
      await Deno.remove(out, { recursive: true });
    }
  });
});

Deno.test("core images: a picture dropped twice is one asset that both blocks name, and the registry lists both (#1985)", async () => {
  await withVault(async (core) => {
    await runBoardCommand(core, { name: "Plan" });
    const board = (await core.snapshot()).entries.find((entry) => entry.name === "Plan")
      ?.documentId ?? "";
    const bytes = encodeBase64(png(320, 200));
    const first = await core.storeImage(bytes);
    const second = await core.storeImage(bytes);
    assertEquals(second, first, "the same file, the same asset");
    const place = (id: string, x: number) => ({
      command: "board.image.add",
      input: { id, image: first, x, y: 0 },
    });
    const added = await core.run(board, [place("one", 0), place("two", 400)], null, null);
    assert(added.ok, JSON.stringify(added));
    // The index reads each block; both name the one asset, the registry's id before the dot.
    const id = first.asset.slice(0, 26);
    let last = "";
    for (let tries = 0; tries < 200; tries++) {
      await core.searchIdle();
      const read = await core.runCommand("vault.asset.read", { asset: id });
      last = JSON.stringify(read);
      const blocks = "blocks" in read && Array.isArray(read.blocks) ? read.blocks : [];
      if (blocks.length === 2) {
        const names = blocks.map((each) => Reflect.get(each, "block")).sort();
        assertEquals(names, ["one", "two"]);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`the registry never listed both blocks: ${last}`);
  });
});

Deno.test("core images: a picture is placed only when the vault holds it, and a made-up, trashed or wrong-type asset is refused in one sentence (#1985)", async () => {
  await withVault(async (core) => {
    await runBoardCommand(core, { name: "Plan" });
    const board = (await core.snapshot()).entries.find((entry) => entry.name === "Plan")
      ?.documentId ?? "";
    const stored = await core.storeImage(encodeBase64(png(100, 50)));
    const place = (asset: string, id: string) =>
      core.run(
        board,
        [{
          command: "board.image.add",
          input: { id, image: { ...stored, asset }, x: 0, y: 0 },
        }],
        null,
        null,
      );
    const fake = await place("01JB8Q6Z3V4K5M6N7P8Q9R0S9Z.png", "a");
    // A file of the vault that is no picture cannot be an image's, whatever its name says.
    const pdf = await core.runCommand("vault.asset.store", {
      data: encodeBase64(new TextEncoder().encode("%PDF-1.4\n%%EOF\n")),
      name: "Plan.pdf",
    });
    const pdfId = "asset" in pdf ? Reflect.get(Object(pdf.asset), "id") : "";
    const wrong = await place(`${pdfId}.png`, "b");
    const id = stored.asset.slice(0, 26);
    await core.runCommand("vault.asset.trash", { assets: [id] });
    const trashed = await place(stored.asset, "c");
    const refusals = [fake, wrong, trashed].map((refused) =>
      refused.ok ? "allowed" : `${refused.code}: ${refused.message}`
    );
    assertEquals(new Set(refusals).size, 1, JSON.stringify(refusals));
    assert(refusals[0]?.startsWith("not_allowed: "), refusals[0]);
    await core.runCommand("vault.asset.restore", { assets: [id] });
    assert((await place(stored.asset, "d")).ok);
  });
});
