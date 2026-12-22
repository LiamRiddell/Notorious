/**
 * The board preview cache (#160, ADR-0264): the file format reads back what it wrote and refuses
 * everything else, the store keeps to its limits, and the core's two commands keep a picture per
 * board and look, never for a board the vault does not hold, never from a hostile or damaged
 * file.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import type { BoardPreviewView, PreviewLook } from "@notorious/protocol";
import { AppCore } from "../src/appCore.ts";
import {
  BoardPreviews,
  checkedPicture,
  decodePreview,
  encodePreview,
  FolderPreviewStore,
  MAX_FILE_BYTES,
  MemoryPreviewStore,
  type PreviewFile,
  previewLook,
  type PreviewStore,
} from "../src/boardPreview.ts";
import { runBoardCommand } from "./projectKit.ts";

const VAULT = "01JB8Q00000000000000000V1T";
const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";
const AREA = { x: -100, y: -50, w: 800, h: 400 };

/**
 * The bytes of a PNG of `width` by `height`: its signature and header, which is all the core reads,
 * and `extra` filler bytes after them.
 */
function pngOf(width: number, height: number, extra = 16): Uint8Array {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

/**
 * A preview file of `width` by `height` at change counter `seq`.
 */
function fileOf(seq = 5, look: PreviewLook = "light", width = 64, height = 32): PreviewFile {
  return { look, seq, area: AREA, width, height, png: pngOf(width, height) };
}

/**
 * A preview as `app.board.preview.save` carries it.
 */
function viewOf(seq = 5, look: PreviewLook = "light", width = 64, height = 32): BoardPreviewView {
  return { look, seq, area: AREA, width, height, data: encodeBase64(pngOf(width, height)) };
}

/**
 * File bytes whose header text is `header`, as written; the picture is the good file's.
 */
function withRawHeader(header: string): Uint8Array {
  const picture = pngOf(64, 32);
  const text = new TextEncoder().encode(header);
  const out = new Uint8Array(7 + text.length + picture.length);
  out.set(encodePreview(BOARD, fileOf()).subarray(0, 5), 0);
  out[5] = text.length >> 8;
  out[6] = text.length & 0xff;
  out.set(text, 7);
  out.set(picture, 7 + text.length);
  return out;
}

/**
 * File bytes whose header is the good file's with the fields of `change` replaced.
 */
function withHeader(change: Record<string, unknown>): Uint8Array {
  const good = encodePreview(BOARD, fileOf());
  const length = ((good[5] ?? 0) << 8) | (good[6] ?? 0);
  const header: unknown = JSON.parse(new TextDecoder().decode(good.subarray(7, 7 + length)));
  return withRawHeader(JSON.stringify({ ...Object(header), ...change }));
}

Deno.test("preview file: what is encoded reads back, for its board and look alone", () => {
  const file = fileOf(9, "dark", 120, 80);
  const bytes = encodePreview(BOARD, file);
  const back = decodePreview(BOARD, "dark", bytes);
  assertEquals(back, file);
  // Another board's file, or the other look's, is not this one's.
  assertEquals(decodePreview(OTHER, "dark", bytes), null);
  assertEquals(decodePreview(BOARD, "light", bytes), null);
});

Deno.test("preview file: damaged, foreign and hostile files read as none", () => {
  const good = encodePreview(BOARD, fileOf());
  const wrongMagic = good.slice();
  wrongMagic[0] = 0x00;
  const wrongVersion = good.slice();
  wrongVersion[4] = 2;
  const zeroHeader = good.slice();
  zeroHeader[5] = 0;
  zeroHeader[6] = 0;
  const hugeHeader = good.slice();
  hugeHeader[5] = 0xff;
  hugeHeader[6] = 0xff;
  const badUtf8 = good.slice();
  badUtf8[7] = 0xff;
  const cases: Record<string, Uint8Array> = {
    empty: new Uint8Array(0),
    "the prefix alone": good.slice(0, 7),
    "cut short": good.slice(0, good.length - 5),
    "extra bytes": new Uint8Array([...good, 1, 2, 3]),
    "wrong magic": wrongMagic,
    "wrong version": wrongVersion,
    "a zero header length": zeroHeader,
    "a header length past the limit": hugeHeader,
    "a header that is not text": badUtf8,
    "a header that is an array": withRawHeader("[1,2,3]"),
    "a header that is null": withRawHeader("null"),
    "a header that is not JSON": withRawHeader("{board:"),
    "a PNG in a JPEG's place": encodePreview(BOARD, {
      ...fileOf(),
      png: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]),
    }),
    "a size that is not the picture's": withHeader({ width: 65 }),
    "a length that is not the picture's": withHeader({ length: 1 }),
    "a board that is not this one": withHeader({ board: OTHER }),
    "a look that is not a look": withHeader({ look: "constructor" }),
    "a negative change counter": withHeader({ seq: -1 }),
    "a fractional change counter": withHeader({ seq: 1.5 }),
    "an area with no width": withHeader({ area: { x: 0, y: 0, w: 0, h: 5 } }),
    "an area that is not numbers": withHeader({ area: "wide" }),
    "a picture over 1,024 pixels": withHeader({ width: 2_000 }),
    "a header with nothing but a prototype key": withRawHeader('{"__proto__":{"board":"x"}}'),
  };
  for (const [name, bytes] of Object.entries(cases)) {
    assertEquals(decodePreview(BOARD, "light", bytes), null, name);
  }
  // A file past the largest a preview file can be is not even looked into.
  assertEquals(decodePreview(BOARD, "light", new Uint8Array(MAX_FILE_BYTES + 1)), null);
});

Deno.test("preview picture: only a small PNG of the size said is a preview", () => {
  assertEquals(checkedPicture(pngOf(64, 32), 64, 32), { ok: true });
  assertEquals(checkedPicture(pngOf(1_024, 1_024), 1_024, 1_024), { ok: true });
  assertEquals(checkedPicture(pngOf(1_025, 10), 1_025, 10).ok, false);
  assertEquals(checkedPicture(pngOf(64, 32), 64, 33).ok, false);
  assertEquals(checkedPicture(new Uint8Array(0), 1, 1).ok, false);
  assertEquals(checkedPicture(pngOf(8, 8, 600 * 1024), 8, 8).ok, false);
  assertEquals(
    checkedPicture(new TextEncoder().encode("<svg width='1' height='1'/>"), 1, 1).ok,
    false,
  );
  // A zero size in the header is damage, not a picture.
  assertEquals(checkedPicture(pngOf(0, 10), 0, 10).ok, false);
});

Deno.test("preview look: only light and dark are looks, prototype words are not", () => {
  assertEquals(previewLook("light"), "light");
  assertEquals(previewLook("dark"), "dark");
  for (const word of ["", "Light", "constructor", "__proto__", "toString", "light "]) {
    assertThrows(() => previewLook(word));
  }
  for (const word of PROTOTYPE_WORDS) assertThrows(() => previewLook(String(word)));
});

Deno.test("previews: a saved one reads back, a newer replaces it, an older is refused", async () => {
  const previews = new BoardPreviews(new MemoryPreviewStore());
  assertEquals(await previews.view(VAULT, BOARD, "light"), null);
  assert(await previews.save(VAULT, BOARD, viewOf(5)));
  assertEquals(await previews.view(VAULT, BOARD, "light"), viewOf(5));
  // The other look is another file.
  assertEquals(await previews.view(VAULT, BOARD, "dark"), null);
  assert(await previews.save(VAULT, BOARD, viewOf(5, "dark")));
  // Older than the one kept: refused, the kept one stays.
  assertEquals(await previews.save(VAULT, BOARD, viewOf(4, "light", 10, 10)), false);
  assertEquals((await previews.view(VAULT, BOARD, "light"))?.seq, 5);
  assert(await previews.save(VAULT, BOARD, viewOf(6, "light", 10, 10)));
  assertEquals((await previews.view(VAULT, BOARD, "light"))?.width, 10);
  // Another board or vault has its own.
  assertEquals(await previews.view(VAULT, OTHER, "light"), null);
  assertEquals(await previews.view(OTHER, BOARD, "light"), null);
});

Deno.test("previews: a picture that is not what its fields say is not kept", async () => {
  const previews = new BoardPreviews(new MemoryPreviewStore());
  const bad: BoardPreviewView[] = [
    { ...viewOf(), data: "!!!!" },
    { ...viewOf(), data: "AAAA" },
    { ...viewOf(), width: 65 },
    { ...viewOf(), data: encodeBase64(new TextEncoder().encode("<svg onload=alert(1)/>")) },
    viewOf(1, "light", 1_025, 10),
    { ...viewOf(), data: encodeBase64(pngOf(64, 32, 600 * 1024)) },
  ];
  for (const preview of bad) assertEquals(await previews.save(VAULT, BOARD, preview), false);
  assertEquals(await previews.view(VAULT, BOARD, "light"), null);
});

Deno.test("previews: a full disk keeps the old file and says it was not kept", async () => {
  const memory = new MemoryPreviewStore();
  let full = false;
  const store: PreviewStore = {
    read: (vault, board, look) => memory.read(vault, board, look),
    write: (vault, board, look, bytes) =>
      full ? Promise.reject(new Error("no space left on device")) : memory.write(
        vault,
        board,
        look,
        bytes,
      ),
    sweep: (limit) => memory.sweep(limit),
  };
  const previews = new BoardPreviews(store);
  assert(await previews.save(VAULT, BOARD, viewOf(1)));
  full = true;
  assertEquals(await previews.save(VAULT, BOARD, viewOf(2)), false);
  assertEquals((await previews.view(VAULT, BOARD, "light"))?.seq, 1);
});

Deno.test("previews: a store that cannot be read gives no preview, and a bad file is replaced", async () => {
  const broken: PreviewStore = {
    read: () => Promise.reject(new Error("access denied")),
    write: () => Promise.resolve(),
    sweep: () => Promise.resolve(0),
  };
  assertEquals(await new BoardPreviews(broken).view(VAULT, BOARD, "light"), null);
  const memory = new MemoryPreviewStore();
  await memory.write(VAULT, BOARD, "light", new TextEncoder().encode("not a preview at all"));
  const previews = new BoardPreviews(memory);
  assertEquals(await previews.view(VAULT, BOARD, "light"), null);
  // The unreadable file does not hold a newer counter, so a save replaces it.
  assert(await previews.save(VAULT, BOARD, viewOf(1)));
  assertEquals((await previews.view(VAULT, BOARD, "light"))?.seq, 1);
});

Deno.test("previews: the cache stays within its limit, the least recently used going first", async () => {
  const one = encodePreview(BOARD, fileOf()).length;
  const store = new MemoryPreviewStore();
  const previews = new BoardPreviews(store, one * 4);
  const boards = ["01JB8Q00000000000000000B01", "01JB8Q00000000000000000B02"];
  for (let index = 0; index < 8; index += 1) {
    const board = `01JB8Q00000000000000000C${String(index).padStart(2, "0")}`;
    boards.push(board);
    await previews.save(VAULT, board, viewOf());
  }
  // The first write sweeps; later ones wait for the eighth. Sweep by hand to bring it in.
  await store.sweep(one * 4);
  assert(store.size <= 4, `kept ${store.size}`);
  // The most recent are the ones kept.
  assert((await previews.view(VAULT, boards.at(-1) ?? "", "light")) !== null);
});

Deno.test("preview store on disk: written whole, read back, damaged files read as none", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-previews-" });
  try {
    const store = new FolderPreviewStore(folder);
    const previews = new BoardPreviews(store);
    assert(await previews.save(VAULT, BOARD, viewOf(3)));
    assertEquals(await previews.view(VAULT, BOARD, "light"), viewOf(3));
    // No temporary file is left behind.
    const names = [...Deno.readDirSync(join(folder, VAULT))].map((entry) => entry.name);
    assertEquals(names, [`${BOARD}.light.preview`]);
    // A file another program wrote over it, a file cut short and a file too large all read as none.
    const path = join(folder, VAULT, `${BOARD}.light.preview`);
    await Deno.writeFile(path, new TextEncoder().encode("MZ\u0090 not a preview"));
    assertEquals(await previews.view(VAULT, BOARD, "light"), null);
    const good = encodePreview(BOARD, fileOf());
    await Deno.writeFile(path, good.slice(0, good.length - 3));
    assertEquals(await previews.view(VAULT, BOARD, "light"), null);
    await Deno.writeFile(path, new Uint8Array(MAX_FILE_BYTES + 10));
    assertEquals(await store.read(VAULT, BOARD, "light"), null);
    // The next save replaces the damaged file.
    assert(await previews.save(VAULT, BOARD, viewOf(1)));
    assertEquals((await previews.view(VAULT, BOARD, "light"))?.seq, 1);
    // A folder where the file belongs is not read.
    await Deno.remove(path);
    await Deno.mkdir(path);
    assertEquals(await store.read(VAULT, BOARD, "light"), null);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("preview store on disk: names that escape the folder are refused", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-previews-" });
  try {
    const store = new FolderPreviewStore(folder);
    const names = ["..", "../x", "..\\x", "a/b", "", "01JB8Q00000000000000000BRD́", "x".repeat(27)];
    for (const name of names) {
      await assertRejects(() => store.read(VAULT, name, "light"), ArgumentError);
      await assertRejects(() => store.read(name, BOARD, "light"), ArgumentError);
      await assertRejects(
        () => store.write(name, BOARD, "light", new Uint8Array(1)),
        ArgumentError,
      );
    }
    assertEquals([...Deno.readDirSync(folder)].length, 0);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("preview store on disk: a sweep lets the oldest go and clears stale temporary files", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-previews-" });
  try {
    const store = new FolderPreviewStore(folder);
    const bytes = encodePreview(BOARD, fileOf());
    const ids = [
      "01JB8Q00000000000000000S01",
      "01JB8Q00000000000000000S02",
      "01JB8Q00000000000000000S03",
    ];
    for (const [index, id] of ids.entries()) {
      await store.write(VAULT, id, "light", bytes);
      const when = new Date(Date.now() - (3 - index) * 60_000);
      await Deno.utime(join(folder, VAULT, `${id}.light.preview`), when, when);
    }
    const stale = join(folder, VAULT, `${BOARD}.light.preview.abc.tmp`);
    const fresh = join(folder, VAULT, `${OTHER}.light.preview.def.tmp`);
    await Deno.writeFile(stale, new Uint8Array(4));
    await Deno.writeFile(fresh, new Uint8Array(4));
    const old = new Date(Date.now() - 3_600_000);
    await Deno.utime(stale, old, old);
    // Within the limit, only the stale temporary file goes.
    assertEquals(await store.sweep(bytes.length * 3), 1);
    // Over it, the oldest go until 80% of the limit is held.
    assertEquals(await store.sweep(bytes.length * 2), 2);
    const left = [...Deno.readDirSync(join(folder, VAULT))].map((entry) => entry.name).sort();
    assertEquals(left, [`${OTHER}.light.preview.def.tmp`, `${ids[2]}.light.preview`].sort());
    // A folder that is not there sweeps nothing.
    assertEquals(await new FolderPreviewStore(join(folder, "none")).sweep(1), 0);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

/**
 * A core with the vault in `root` open, closed after `run`.
 */
async function withVault(
  run: (core: AppCore, board: string, root: string) => Promise<void>,
  previewFolder?: string,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-preview-core-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      ...(previewFolder === undefined ? {} : { previewFolder }),
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Trip", location: root });
    await runBoardCommand(core, { name: "Plan" });
    const entry = (await core.snapshot()).entries.find((item) => item.name === "Plan");
    await run(core, entry?.documentId ?? "", root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("board preview commands: saved, read back for its look, and kept on disk", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-previews-" });
  try {
    await withVault(async (core, board) => {
      const preview = viewOf(7);
      assertEquals(await core.runCommand("app.board.preview.read", { board, look: "light" }), {
        preview: null,
      });
      assertEquals(
        await core.runCommand("app.board.preview.save", { board, ...preview }),
        { saved: true },
      );
      assertEquals(await core.runCommand("app.board.preview.read", { board, look: "light" }), {
        preview,
      });
      assertEquals(await core.runCommand("app.board.preview.read", { board, look: "dark" }), {
        preview: null,
      });
      // An older preview is refused and the kept one stays.
      assertEquals(
        await core.runCommand("app.board.preview.save", { board, ...viewOf(6) }),
        { saved: false },
      );
      assertEquals(
        await core.runCommand("app.board.preview.read", { board, look: "light" }),
        { preview },
      );
    }, folder);
    // The file is in the previews folder under the vault, not in the vault.
    const vaults = [...Deno.readDirSync(folder)];
    assertEquals(vaults.length, 1);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("board preview commands: a board the vault does not hold keeps nothing", async () => {
  await withVault(async (core) => {
    const stranger = "01JB8Q00000000000000000NNE";
    assertEquals(
      await core.runCommand("app.board.preview.save", { board: stranger, ...viewOf() }),
      { saved: false },
    );
    assertEquals(
      await core.runCommand("app.board.preview.read", { board: stranger, look: "dark" }),
      {
        preview: null,
      },
    );
  });
});

Deno.test("board preview commands: hostile input is refused before anything is kept", async () => {
  await withVault(async (core, board) => {
    const good = viewOf();
    const bad: Record<string, unknown>[] = [
      { ...good, look: "constructor" },
      { ...good, seq: -1 },
      { ...good, seq: 1.5 },
      { ...good, seq: Number.NaN },
      { ...good, width: 0 },
      { ...good, width: 1_025 },
      { ...good, height: Number.POSITIVE_INFINITY },
      { ...good, area: { x: 0, y: 0, w: 0, h: 1 } },
      { ...good, area: { x: 1e308, y: 0, w: 1, h: 1 } },
      { ...good, area: { x: Number.NaN, y: 0, w: 1, h: 1 } },
      { ...good, area: null },
      { ...good, data: "" },
      { ...good, data: "<script>alert(1)</script>" },
      { ...good, data: "A".repeat(700 * 1024) },
      { ...good, data: 42 },
    ];
    for (const input of bad) {
      await assertRejects(() => core.runCommand("app.board.preview.save", { board, ...input }));
    }
    const boards: unknown[] = ["", "plan", "x".repeat(27), 3, ...PROTOTYPE_WORDS];
    for (const hostile of boards) {
      await expectPrototypeUntouched(() =>
        assertRejects(() => core.runCommand("app.board.preview.save", { board: hostile, ...good }))
      );
      await expectPrototypeUntouched(() =>
        assertRejects(() =>
          core.runCommand("app.board.preview.read", { board: hostile, look: "light" })
        )
      );
    }
    for (const look of ["", "Light", "constructor", "__proto__", 1, null]) {
      await assertRejects(() => core.runCommand("app.board.preview.read", { board, look }));
    }
    assertEquals(await core.runCommand("app.board.preview.read", { board, look: "light" }), {
      preview: null,
    });
    // A picture that is not what its fields say passes the schema and is still not kept.
    assertEquals(
      await core.runCommand("app.board.preview.save", { board, ...good, width: 65 }),
      { saved: false },
    );
  });
});

Deno.test("board preview commands: another vault's preview file is not this vault's", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-previews-" });
  try {
    await withVault(async (core, board) => {
      await core.runCommand("app.board.preview.save", { board, ...viewOf(2) });
      // The file copied into a folder of another vault id, as a moved or copied cache folder.
      const [vault] = [...Deno.readDirSync(folder)];
      const copy = join(folder, VAULT);
      await Deno.mkdir(copy);
      await Deno.copyFile(
        join(folder, vault?.name ?? "", `${board}.light.preview`),
        join(copy, `${OTHER}.light.preview`),
      );
      const bytes = await Deno.readFile(join(copy, `${OTHER}.light.preview`));
      // Read for the board it names, it is the board's; read as OTHER, its header names `board`.
      assertEquals(decodePreview(OTHER, "light", bytes), null);
    }, folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
