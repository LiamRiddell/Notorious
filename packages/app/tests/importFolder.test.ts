/**
 * Importing a folder an export wrote (#1663): the way boards come across from a vault an earlier
 * version made. The fixture `fixtures/export016/Owner vault` is a real export: two boards of a
 * project written by the export writers of commit f35e00112 (the build just before vault format 3,
 * the 0.16.0 line), with the picture and the row file copied beside them as that build's vault
 * export copies them (`images/<sha256>.png`, `files/<sha256>.txt`). Every board comes in with its
 * frame, sticky, note, shape, connector, image and table; the picture and the row file are stored
 * in this vault and the blocks pointed at the new copies. Everything in a folder is untrusted:
 * hostile paths, names that reach outside it, oversized files and hostile canvases are refused
 * whole or left out by name, never read past the folder or crashed on.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { NEW_BLOCK } from "@notorious/commands";
import { importJsonCanvas } from "@notorious/model/import";
import type { ImageAsset, RowFile } from "@notorious/protocol";
import { check, ownField } from "@notorious/validation";
import { importCalls } from "../src/importBoard.ts";
import {
  assetsNeeded,
  boardNameOf,
  exportedBoards,
  exportedCopy,
  type FolderFile,
  foreignPictures,
  isFolderPath,
  MAX_FOLDER_BOARDS,
  MAX_FOLDER_FILES,
  storeAssets,
  withForeignPictures,
  withStoredAssets,
} from "../src/importFolder.ts";

const FOLDER = new URL("./fixtures/export016/Owner vault/", import.meta.url);

/**
 * Every file of `folder` on disk as the folder dialog hands it over: its path inside, `/` between
 * its parts.
 */
async function folderFiles(folder: string, prefix = ""): Promise<FolderFile[]> {
  const files: FolderFile[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const full = join(folder, entry.name);
    if (entry.isDirectory) files.push(...await folderFiles(full, path));
    else {
      const size = (await Deno.stat(full)).size;
      files.push({ path, size, read: () => Deno.readFile(full) });
    }
  }
  return files;
}

/**
 * A file of `size` bytes at `path`, read as zeros.
 */
function fake(path: string, size = 10, bytes = new Uint8Array(size)): FolderFile {
  return { path, size, read: () => Promise.resolve(bytes) };
}

/**
 * A stand-in for this vault's stores: a picture stored becomes a new blob name, a file a new row
 * file, and each call is counted.
 */
function vaultStores() {
  const stored: string[] = [];
  return {
    stored,
    store: {
      picture: (bytes: Uint8Array): Promise<ImageAsset | null> => {
        stored.push(`picture ${bytes.length}`);
        return Promise.resolve({ asset: `${"a".repeat(64)}.png`, width: 2, height: 2 });
      },
      rowFile: (bytes: Uint8Array, name: string): Promise<RowFile | null> => {
        stored.push(`file ${name} ${bytes.length}`);
        return Promise.resolve({ asset: `${"b".repeat(64)}.txt`, name, bytes: bytes.length });
      },
    },
  };
}

Deno.test("import folder: a 0.16.0 export's boards come across whole, pictures and files stored here", async () => {
  const files = await folderFiles(fromFileUrl(FOLDER));
  const plan = exportedBoards(files);
  assert(plan.ok, plan.ok ? "" : plan.problem);
  assertEquals(plan.canvases.map((canvas) => canvas.path), [
    "Trip/Notes.canvas",
    "Trip/Plan.canvas",
  ]);
  assertEquals(plan.canvases.map((canvas) => boardNameOf(canvas.path)), ["Notes", "Plan"]);
  const plan016 = plan.canvases[1];
  assert(plan016 !== undefined);
  const read = importJsonCanvas(new TextDecoder().decode(await plan016.read()));
  assert(read.ok, read.ok ? "" : read.reason);
  assertEquals(read.blocks.map((block) => block.kind).sort(), [
    "frame",
    "image",
    "note",
    "shape",
    "sticky",
    "table",
  ]);
  assertEquals(read.connectors.length, 1);
  const table = read.blocks.find((block) => block.kind === "table")?.table;
  assertEquals(table?.rows.map((row) => row.cells["name"]), ["Kyoto", "Osaka"]);
  // The picture and the row file are read from the export's copies and stored in this vault.
  const needed = assetsNeeded(read.blocks);
  assertEquals([needed.pictures.length, needed.rowFiles.length], [1, 1]);
  const byPath = new Map(files.map((file) => [file.path, file]));
  const { stored, store } = vaultStores();
  const kept = await storeAssets(
    needed,
    (asset) => exportedCopy(byPath, plan016.path, asset),
    store,
    { spent: 0 },
  );
  assertEquals(stored, ["picture 79", "file booking.txt 15"]);
  const pointed = withStoredAssets(read, kept);
  assertEquals(pointed.missing, 0);
  const image = pointed.result.blocks.find((block) => block.kind === "image")?.image;
  assertEquals(image?.asset, `${"a".repeat(64)}.png`, "pointed at this vault's copy");
  const file = pointed.result.blocks.find((block) => block.kind === "table")?.table?.rows[0]
    ?.files?.[0];
  assertEquals([file?.asset, file?.name], [`${"b".repeat(64)}.txt`, "booking.txt"]);
  // Every add the board gets is one the command takes, the picture and the table's data with it.
  let next = 0;
  const ids = () => `b${String(next++).padStart(12, "0")}`;
  const calls = importCalls(pointed.result, { x: 0, y: 0 }, ids, ids).calls;
  const adds = calls.filter((call) => call.command === "board.block.add");
  assertEquals(adds.length, 6);
  for (const add of adds) {
    const block = check(NEW_BLOCK, ownField(add.input, "block"));
    assert(block.ok, JSON.stringify(add.input).slice(0, 200));
  }
  const addedImage = adds.find((call) => JSON.stringify(call.input).includes('"kind":"image"'));
  assert(JSON.stringify(addedImage?.input).includes("a".repeat(64)));
  const addedTable = adds.find((call) => JSON.stringify(call.input).includes('"kind":"table"'));
  assert(JSON.stringify(addedTable?.input).includes("Kyoto"));
});

Deno.test("import folder: a picture or file not in the export is said, its image a note, nothing pointing nowhere", async () => {
  const text = await Deno.readTextFile(new URL("Trip/Plan.canvas", FOLDER));
  const read = importJsonCanvas(text);
  assert(read.ok);
  // Only the canvas was chosen: none of its copies are there.
  const files = new Map([["Trip/Plan.canvas", fake("Trip/Plan.canvas", text.length)]]);
  const { stored, store } = vaultStores();
  const kept = await storeAssets(
    assetsNeeded(read.blocks),
    (asset) => exportedCopy(files, "Trip/Plan.canvas", asset),
    store,
    { spent: 0 },
  );
  assertEquals(stored, []);
  const pointed = withStoredAssets(read, kept);
  assertEquals(pointed.missing, 2);
  assertFalse(pointed.result.blocks.some((block) => block.image !== undefined));
  const lost = pointed.result.blocks.find((block) => block.title === "Map");
  assertEquals(lost?.kind, "note");
  // The note's words come from the catalog, never a raw key or an empty text.
  assert(lost?.text !== undefined && lost.text !== "" && !lost.text.startsWith("importFolder."));
  assertEquals(
    pointed.result.blocks.find((block) => block.kind === "table")?.table?.rows[0]?.files,
    [],
  );
});

Deno.test("import folder: hostile: paths that leave the folder, streams, drives and control characters are passed over", () => {
  for (
    const path of ["../x.canvas", "a/../b.canvas", "/abs.canvas", "C:/x.canvas", "a\\b.canvas"]
  ) {
    assertFalse(isFolderPath(path), path);
  }
  for (const path of ["a.canvas:stream", "a/./b.canvas", "", "a//b.canvas", "a\u0000.canvas"]) {
    assertFalse(isFolderPath(path), JSON.stringify(path));
  }
  assert(isFolderPath("Trip/Plan.canvas"));
  const plan = exportedBoards([fake("../escape.canvas"), fake("ok.canvas"), fake("a\\b.canvas")]);
  assert(plan.ok);
  assertEquals(plan.canvases.map((canvas) => canvas.path), ["ok.canvas"]);
});

Deno.test("import folder: hostile: a blob name that is no blob name is never looked up", () => {
  const files = new Map([
    ["Trip/images/../../secret.png", fake("Trip/images/../../secret.png")],
    ["secret.png", fake("secret.png")],
  ]);
  for (const asset of ["../../secret.png", "../secret.png", "secret.png", "", ...PROTOTYPE_WORDS]) {
    assertEquals(exportedCopy(files, "Trip/Plan.canvas", asset), undefined, asset);
  }
});

Deno.test("import folder: a folder past the limits is refused whole before anything is read", () => {
  assertEquals(exportedBoards([]), { ok: false, problem: "no_canvas" });
  assertEquals(exportedBoards([fake("notes.txt")]), { ok: false, problem: "no_canvas" });
  const many = Array.from({ length: MAX_FOLDER_FILES + 1 }, (_, index) => fake(`f${index}.txt`));
  assertEquals(exportedBoards(many), { ok: false, problem: "too_many_files" });
  const boards = Array.from(
    { length: MAX_FOLDER_BOARDS + 1 },
    (_, index) => fake(`b${index}.canvas`),
  );
  assertEquals(exportedBoards(boards), { ok: false, problem: "too_many_boards" });
  // A gigabyte canvas is refused by its size, never read.
  let read = false;
  const huge: FolderFile = {
    path: "huge.canvas",
    size: 1024 * 1024 * 1024,
    read: () => {
      read = true;
      return Promise.resolve(new Uint8Array());
    },
  };
  assertEquals(exportedBoards([huge]), { ok: false, problem: "too_large" });
  assertFalse(read);
});

Deno.test("import folder: an oversized picture is left out, and the folder's assets keep to their budget", async () => {
  const name = `${"c".repeat(64)}.png`;
  const big = fake(`images/${name}`, 31 * 1024 * 1024);
  assertEquals(exportedCopy(new Map([[big.path, big]]), "Plan.canvas", name), undefined);
  // Past the folder's budget, a copy is left out without being read.
  const small = fake(`images/${name}`, 10);
  const { stored, store } = vaultStores();
  const kept = await storeAssets(
    { pictures: [name], rowFiles: [] },
    (asset) => exportedCopy(new Map([[small.path, small]]), "Plan.canvas", asset),
    store,
    { spent: 1024 * 1024 * 1024 },
  );
  assertEquals([stored, kept.pictures.size], [[], 0]);
});

/**
 * A text node of no size at the origin, number `index`.
 */
function tinyNode(_: unknown, index: number): Record<string, unknown> {
  return { id: `n${index}`, type: "text", text: "", x: 0, y: 0, width: 1, height: 1 };
}

/**
 * A node standing for a table whose data is no table, named after an inherited property.
 */
const HOSTILE_TABLE = {
  id: "__proto__",
  type: "text",
  text: "| a |",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  notorious: { kind: "table", table: { columns: "<script>", rows: [{ __proto__: 1 }] } },
};

/**
 * A node standing for a picture whose name climbs out of the folder.
 */
const HOSTILE_PICTURE = {
  id: "i",
  type: "file",
  file: "images/../../etc/passwd",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  notorious: { kind: "image", image: { asset: "../../etc/passwd", width: 2, height: 2 } },
};

Deno.test("import folder: hostile canvases are refused or read as notes, never crash, the prototype untouched", async () => {
  await expectPrototypeUntouched(() => {
    // A million nodes is past what one board takes, and is refused by name.
    const million = JSON.stringify({ nodes: Array.from({ length: 1_000_000 }, tinyNode) });
    assertFalse(importJsonCanvas(million).ok);
    // A table whose data does not read comes in as its Markdown, a note; a picture of no form as
    // a node of its own, and a node named after an inherited property is just a node.
    const hostile = JSON.stringify({ nodes: [HOSTILE_TABLE, HOSTILE_PICTURE] });
    const read = importJsonCanvas(hostile);
    assert(read.ok);
    assertEquals(read.blocks.map((block) => block.kind).includes("table"), false);
    assertEquals(read.blocks.some((block) => block.image !== undefined), false);
    assertEquals(assetsNeeded(read.blocks), { pictures: [], rowFiles: [] });
  });
});

Deno.test("import folder: hostile: a truncated canvas, one that is no JSON and one with no cards are refused by name", () => {
  const whole = JSON.stringify({
    nodes: [{ id: "a", type: "text", text: "Plan", x: 0, y: 0, width: 200, height: 100 }],
  });
  assert(importJsonCanvas(whole).ok);
  // Cut at every length, a file never reads as a board made of what was left, and never throws.
  for (let cut = 0; cut < whole.length; cut += 7) {
    assertFalse(importJsonCanvas(whole.slice(0, cut)).ok);
  }
  for (
    const text of ["", "{", "[]", "null", "not json", "\u0000", '{"nodes": 7}', '{"nodes": []}']
  ) {
    assertFalse(importJsonCanvas(text).ok, JSON.stringify(text));
  }
});

Deno.test("import folder: hostile: edges that loop, point at themselves or at nothing, and groups that contain each other come in without a hang", () => {
  const node = (id: string, x: number) => ({
    id,
    type: "text",
    text: id,
    x,
    y: 0,
    width: 100,
    height: 100,
  });
  const canvas = JSON.stringify({
    nodes: [
      node("a", 0),
      node("b", 200),
      { id: "g1", type: "group", label: "One", x: -50, y: -50, width: 600, height: 300 },
      { id: "g2", type: "group", label: "Two", x: -50, y: -50, width: 600, height: 300 },
    ],
    edges: [
      { id: "e1", fromNode: "a", toNode: "b" },
      { id: "e2", fromNode: "b", toNode: "a" },
      { id: "e3", fromNode: "a", toNode: "a" },
      { id: "e4", fromNode: "a", toNode: "nobody" },
      { id: "e5", fromNode: "__proto__", toNode: "constructor" },
    ],
  });
  const read = importJsonCanvas(canvas);
  assert(read.ok);
  assertEquals(read.blocks.filter((block) => block.kind !== "frame").length, 2);
  // No connector points at a card the file does not hold.
  const keys = new Set(read.blocks.map((block) => block.key));
  for (const connector of read.connectors) {
    for (const end of [connector.from, connector.to]) {
      assert(typeof end !== "string" || keys.has(end));
    }
  }
});

Deno.test("import folder: hostile: script-shaped and look-alike text comes in as plain text, and look-alike names find no file", () => {
  const text = "<script>alert(1)</script> ‮evil ​zeroа `rm -rf` {{x}} [a](javascript:alert(1))";
  const read = importJsonCanvas(JSON.stringify({
    nodes: [{ id: "a", type: "text", text, x: 0, y: 0, width: 200, height: 100 }],
  }));
  assert(read.ok);
  // The text is a card's text, not markup that runs; it is drawn as text wherever it is shown.
  assertEquals(read.blocks.map((block) => block.kind), ["note"]);
  // A blob name that only looks like one (Cyrillic or full-width letters, a trailing space or
  // dot, the wrong case) is no blob name and is never looked up.
  const real = `${"a".repeat(64)}.png`;
  const files = new Map([[`Trip/images/${real}`, fake(`Trip/images/${real}`)]]);
  assert(exportedCopy(files, "Trip/Plan.canvas", real) !== undefined);
  for (
    const lookAlike of [
      `${"а".repeat(64)}.png`,
      `${"ａ".repeat(64)}.png`,
      `${"A".repeat(64)}.png`,
      `${real} `,
      `${real}.`,
      `${"a".repeat(63)}.png`,
      `${real}\u0000`,
    ]
  ) {
    assertEquals(exportedCopy(files, "Trip/Plan.canvas", lookAlike), undefined, lookAlike);
  }
  // A canvas whose folder name is a look-alike of the real one finds no copy beside it.
  assertEquals(exportedCopy(files, "Trіp/Plan.canvas", real), undefined);
  // A huge file is refused by the plan before it is read.
  const big = exportedBoards([fake("big.canvas", 101 * 1024 * 1024)]);
  assertEquals(big, { ok: false, problem: "too_large" });
});

/**
 * A JSON Canvas another tool wrote: a file node for each path in `files`, a text node besides.
 */
function foreignCanvas(...files: string[]): string {
  const nodes = files.map((file, at) => ({
    id: `f${at}`,
    type: "file",
    file,
    x: at * 300,
    y: 0,
    width: 400,
    height: 200,
  }));
  return JSON.stringify({
    nodes: [...nodes, {
      id: "t",
      type: "text",
      text: "Hello",
      x: 0,
      y: 400,
      width: 200,
      height: 80,
    }],
    edges: [],
  });
}

Deno.test("import folder: a file node from another tool that names a picture inside the folder becomes an image (#1896)", () => {
  const read = importJsonCanvas(foreignCanvas("Attachments/plan.PNG", "notes.md", "photo.jpeg"));
  assert(read.ok);
  // The nodes stay notes, the pictures' paths kept for the folder that holds them.
  assertEquals(read.blocks.map((block) => [block.kind, block.pictureFile]), [
    ["note", "Attachments/plan.PNG"],
    ["note", undefined],
    ["note", "photo.jpeg"],
    ["note", undefined],
  ]);
  const files = new Map([
    ["Attachments/plan.PNG", fake("Attachments/plan.PNG", 40)],
    ["Trip/photo.jpeg", fake("Trip/photo.jpeg", 50)],
  ]);
  const found = foreignPictures(read.blocks, "Trip/Plan.canvas", files);
  // A path is tried from the folder, then beside the canvas.
  assertEquals(found.found.map((each) => [each.key, each.file.path]), [
    ["n0", "Attachments/plan.PNG"],
    ["n2", "Trip/photo.jpeg"],
  ]);
  assertEquals([found.outside, found.missing], [0, 0]);
  const stored = new Map<string, ImageAsset>([
    ["n0", { asset: `${"a".repeat(64)}.png`, width: 400, height: 100 }],
  ]);
  const made = withForeignPictures(read, stored);
  const [first, second, third] = made.blocks;
  assertEquals([first?.kind, first?.title, first?.text, first?.pictureFile], [
    "image",
    "plan.PNG",
    "",
    undefined,
  ]);
  // Its height follows the picture at the width the node had: 400 wide, 4 to 1.
  assertEquals([first?.w, first?.h], [400, 100]);
  assertEquals(first?.image?.asset, `${"a".repeat(64)}.png`);
  // A node whose picture was not stored stays a note naming its file.
  assertEquals([second?.kind, third?.kind, third?.pictureFile], ["note", "note", "photo.jpeg"]);
  assertEquals(withForeignPictures(read, new Map()), read);
});

Deno.test("hostile: a file node naming a path outside the folder is refused by name and stays a note (#1896)", () => {
  const outside = [
    "../secret.png",
    "Attachments/../../secret.png",
    "/etc/passwd.png",
    "C:/Users/example/photo.png",
    "C:\\Users\\example\\photo.png",
    "\\\\server\\share\\photo.png",
    "photo.png:Zone.Identifier.png",
    "a//b.png",
    "./photo.png",
    "file:///C:/photo.png",
  ];
  const read = importJsonCanvas(foreignCanvas(...outside));
  assert(read.ok);
  const files = new Map([["secret.png", fake("secret.png", 10)], ["photo.png", fake("photo.png")]]);
  const found = foreignPictures(read.blocks, "Plan.canvas", files);
  assertEquals(found.found, []);
  assertEquals(found.outside, outside.length);
  assertEquals(found.missing, 0);
  // Nothing was looked up outside the folder's own files: every block is still a note.
  assertEquals(
    withForeignPictures(read, new Map()).blocks.every((block) => block.kind === "note"),
    true,
  );
});

Deno.test("hostile: file nodes with no file, a huge path, prototype words or script text read as notes", () => {
  const hostile = [
    "",
    `${"a".repeat(2_000)}.png`,
    "__proto__.png",
    "constructor.svg",
    "<script>alert(1)</script>.png",
    "photo.png .exe",
    "photo.exe",
    "photo",
  ];
  const read = importJsonCanvas(foreignCanvas(...hostile));
  assert(read.ok);
  const files = new Map<string, FolderFile>();
  const found = foreignPictures(read.blocks, "Plan.canvas", files);
  assertEquals(found.found, []);
  // Only a path a picture's extension ends and a sensible length is looked up at all.
  const named = read.blocks.map((block) => block.pictureFile).filter((path) => path !== undefined);
  for (const path of named) {
    assert(path.length <= 1_000 && /[.](png|jpe?g|gif|webp|bmp|svg)$/i.test(path));
  }
  assertEquals(found.missing + found.outside, named.length);
  for (const word of PROTOTYPE_WORDS) {
    const again = importJsonCanvas(foreignCanvas(`${word}.png`));
    assert(again.ok);
    assertEquals(foreignPictures(again.blocks, "Plan.canvas", files).missing, 1, word);
  }
});

Deno.test("import folder: a picture past the size limit is missing, never read (#1896)", () => {
  const read = importJsonCanvas(foreignCanvas("big.png"));
  assert(read.ok);
  const huge = fake("big.png", 31 * 1024 * 1024);
  const found = foreignPictures(read.blocks, "Plan.canvas", new Map([["big.png", huge]]));
  assertEquals([found.found.length, found.missing, found.outside], [0, 1, 0]);
});
