/**
 * @module
 * Exporting a picture of a board as a PNG file (exportPicture.ts, #563, ADR-0179): the pieces
 * (which blocks, which file name, which bytes) and the whole path through the core: the window
 * following the board paints, the export worker writes into the folder, and every refusal is
 * said by name with nothing cut short left behind.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { IMAGE_REQUEST, MAX_EXPORT_PICTURE } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  exportPictureToFolder,
  pictureBlocks,
  pictureBytes,
  pictureFileName,
  pictureLook,
  PictureRefusal,
  pictureScale,
  pictureSelection,
  scaledNote,
} from "../src/exportPicture.ts";
import { EXPORT_IMAGE_COMMAND } from "../src/imageRequests.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { cursorNow, follow, nextEvent } from "../testing.ts";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);
const PICTURE = {
  data: encodeBase64(PNG_BYTES),
  width: 400,
  height: 240,
  scale: 2,
  scaledDown: false,
};

/**
 * The PictureRefusal `run` throws.
 */
function refusalOf(run: () => unknown): PictureRefusal {
  try {
    run();
  } catch (thrown) {
    assertInstanceOf(thrown, PictureRefusal);
    return thrown;
  }
  throw new Error("expected a refusal");
}

Deno.test("pictureBlocks: every block, or only the top level ones past what a picture takes", () => {
  const block = (id: string, parent: string | null = null) => ({ id, parent });
  assertEquals(pictureBlocks([]), []);
  assertEquals(pictureBlocks([block("a"), block("b", "a")]), ["a", "b"]);
  const big = [
    block("frame"),
    ...Array.from({ length: 10_000 }, (_, i) => block(`n${i}`, "frame")),
  ];
  assertEquals(pictureBlocks(big), ["frame"]);
  // A flat board past a selection's 1,000 is still one picture, up to 10,000 blocks.
  const wide = Array.from({ length: 1_001 }, (_, i) => block(`n${i}`));
  assertEquals(pictureBlocks(wide).length, 1_001);
  const flat = Array.from({ length: 10_001 }, (_, i) => block(`n${i}`));
  assertEquals(refusalOf(() => pictureBlocks(flat)).reason, "invalid");
});

Deno.test("pictureFileName: the typed name, else the board's name made safe", () => {
  assertEquals(pictureFileName("Trip budget", null), "Trip budget.png");
  assertEquals(pictureFileName("Trip budget", "Mine.PNG"), "Mine.PNG");
  assertEquals(pictureFileName("Trip budget", "Mine.canvas"), "Trip budget.png");
  assertEquals(pictureFileName("", null), "Untitled.png");
  assertEquals(pictureFileName("CON", null), "_CON.png");
  // Names that climb, carry markup, hide characters or are inherited property names.
  for (
    const name of [
      "..\\..\\Windows\\x",
      "../../etc/passwd",
      "<script>alert(1)</script>",
      "a​b‮c",
      "...",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const file = pictureFileName(name, null);
    assert(file.endsWith(".png"), file);
    assert(
      ![...file].some((char) =>
        /[<>:"/\\|?*]/.test(char) || (char.codePointAt(0) ?? 0) < 0x20 || char === "\u200b" ||
        char === "\u202e"
      ),
      file,
    );
    assert(!file.startsWith("."), file);
  }
});

Deno.test("pictureBytes: a window's picture decoded, a cut or oversize one refused by name", () => {
  assertEquals(pictureBytes(PICTURE), PNG_BYTES);
  const refusal = (data: string) => refusalOf(() => pictureBytes({ ...PICTURE, data }));
  assertEquals(refusal("!!!!").reason, "invalid");
  const big = encodeBase64(new Uint8Array(MAX_EXPORT_PICTURE + 1));
  assertEquals(refusal(big).reason, "too_large");
  assertEquals(
    pictureBytes({ ...PICTURE, data: encodeBase64(new Uint8Array(MAX_EXPORT_PICTURE)) })
      .byteLength,
    MAX_EXPORT_PICTURE,
  );
});

Deno.test("pictureSelection and pictureScale: odd values mean the whole board and 2x", () => {
  assertEquals(pictureSelection(["a", "b"]), ["a", "b"]);
  for (const value of [undefined, null, [], "a", { length: 1 }, [1, 2], 7]) {
    assertEquals(pictureSelection(value), null);
  }
  assertEquals([1, 2, 3, 4].map(pictureScale), [1, 2, 3, 4]);
  for (const value of [0, 5, 1.5, "2", null, undefined, NaN, -1, 2 ** 53]) {
    assertEquals(pictureScale(value), 2);
  }
});

Deno.test("pictureLook: a theme and a background the protocol lists, else left out (#236)", () => {
  assertEquals(pictureLook({ theme: "dark", background: "transparent" }), {
    theme: "dark",
    background: "transparent",
  });
  assertEquals(pictureLook({ theme: "light" }), { theme: "light" });
  for (const input of [{}, null, "x", { theme: "Dark", background: "none" }, { theme: 1 }]) {
    assertEquals(pictureLook(input), {}, JSON.stringify(input));
  }
});

Deno.test("scaledNote: only a picture scaled down says so", () => {
  assertEquals(scaledNote({ scaledDown: false, width: 10, height: 10 }), undefined);
  assertEquals(
    scaledNote({ scaledDown: true, width: 8192, height: 100 }),
    "Scaled down to 8192 by 100 pixels to fit 8,192",
  );
});

/**
 * A core with a vault holding `Board 0`, a bridge, and a folder outside the vault to export into.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string, out: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-picture-" }));
  const out = join(root, "Exports");
  await Deno.mkdir(out);
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Pictures", join(root, "Documents"));
    const created = await boardInProject(core, "Board 0");
    assert(created.board !== null);
    await run(core, bridge, created.board, out);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Answers the next picture request on `board` as the window would, with `answer`.
 */
async function windowAnswers(
  bridge: PageBridge,
  board: string,
  answer: { image: unknown; refusal: unknown },
  beforeAnswer: () => Promise<void> = () => Promise.resolve(),
): Promise<{ blocks: readonly string[]; scale: number }> {
  const cursor = await cursorNow(bridge);
  const event = await nextEvent(bridge, cursor, "board.image.request");
  const request = IMAGE_REQUEST.read(event.data, "request");
  assertEquals(request.board, board);
  await beforeAnswer();
  const reply = await bridge.call("board.image.answer", { request: request.request, ...answer });
  assert(reply.ok);
  return { blocks: request.blocks, scale: request.scale };
}

Deno.test("export picture: the window paints the selection and the file is written, then numbered", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    for (const expected of ["Board 0.png", "Board 0 (2).png"]) {
      const painted = windowAnswers(bridge, board, { image: PICTURE, refusal: null });
      const result = await core.exportBoardPicture(board, out, null, ["n1", "n2"], 3);
      assertEquals(await painted, { blocks: ["n1", "n2"], scale: 3 });
      assertEquals(result.written, [expected]);
      assertEquals(await Deno.readFile(join(out, expected)), PNG_BYTES);
    }
  });
});

Deno.test("export picture: a typed file name is kept, and a scaled down picture says so", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    const scaled = { ...PICTURE, scaledDown: true, width: 8192, height: 300 };
    const painted = windowAnswers(bridge, board, { image: scaled, refusal: null });
    const result = await core.exportBoardPicture(board, out, "Mine.png", ["n1"], 2);
    await painted;
    assertEquals(result.written, ["Mine.png"]);
    assertEquals(result.note, "Scaled down to 8192 by 300 pixels to fit 8,192");
  });
});

Deno.test("export picture: no window showing the board is refused no_board, with nothing written", async () => {
  await withBoard(async (core, _bridge, board, out) => {
    const error = await assertRejects(() => core.exportBoardPicture(board, out, null, ["n1"], 2));
    assertInstanceOf(error, PictureRefusal);
    assertEquals(error.reason, "no_board");
    assertEquals([...Deno.readDirSync(out)], []);
  });
});

Deno.test("export picture: an empty board, and blocks the board does not hold, are refused by name", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    const empty = await assertRejects(() => core.exportBoardPicture(board, out, null, null, 2));
    assertInstanceOf(empty, PictureRefusal);
    assertEquals(empty.reason, "missing");
    // Removed or never-there blocks: the window answers that none is on the board.
    const painted = windowAnswers(bridge, board, {
      image: null,
      refusal: { code: "missing", message: "none of the blocks named is on the board" },
    });
    const gone = await assertRejects(() => core.exportBoardPicture(board, out, null, ["gone"], 2));
    await painted;
    assertInstanceOf(gone, PictureRefusal);
    assertEquals(gone.reason, "missing");
    assertEquals([...Deno.readDirSync(out)], []);
  });
});

Deno.test("export picture: a picture past 16 MB is refused too_large", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    const painted = windowAnswers(bridge, board, {
      image: null,
      refusal: { code: "too_large", message: "the picture is past 16 MB" },
    });
    const window = await assertRejects(() => core.exportBoardPicture(board, out, null, ["n1"], 3));
    await painted;
    assertInstanceOf(window, PictureRefusal);
    assertEquals(window.reason, "too_large");
    assertEquals([...Deno.readDirSync(out)], []);
  });
});

Deno.test("export picture: the folder moved while the window painted is an honest failure, nothing lost", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    const painted = windowAnswers(bridge, board, { image: PICTURE, refusal: null }, async () => {
      await Deno.remove(out, { recursive: true });
    });
    const error = await assertRejects(() => core.exportBoardPicture(board, out, null, ["n1"], 2));
    await painted;
    assertInstanceOf(error, Error);
    assert(error.message.length > 0 && !/TypeError|\[object/.test(error.message), error.message);
  });
});

Deno.test("export picture: a folder inside the vault is refused, so the vault never holds a copy of itself", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    const vault = join(out, "..", "Documents", "Pictures");
    await assertRejects(
      () => core.exportBoardPicture(board, vault, null, ["n1"], 2),
      Error,
      "outside the vault",
    );
  });
});

Deno.test("export picture: hostile: ids that are inherited properties are plain ids, markup and look-alikes are refused", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const painted = windowAnswers(bridge, board, { image: PICTURE, refusal: null });
        const result = await core.exportBoardPicture(board, out, null, [word], 2);
        assertEquals((await painted).blocks, [word]);
        assertEquals(result.written.length, 1);
      }
      // Nothing that is not an id reaches the window: it is refused before anyone is asked.
      for (
        const word of ["<img src=x onerror=alert(1)>", "a\u200Bb", "a\u202Eb", "..\\x", "\u0661"]
      ) {
        const refused = await assertRejects(() =>
          core.exportBoardPicture(board, out, null, [word], 2)
        );
        assertInstanceOf(refused, PictureRefusal);
        assertEquals(refused.reason, "invalid");
      }
    });
    for (const entry of Deno.readDirSync(out)) assert(entry.name.endsWith(".png"));
  });
});

Deno.test("board.export.image: an agent is refused with no window, and asked for the board when one shows it", async () => {
  await withBoard(async (core, bridge, board) => {
    const none = await core.agentRender(EXPORT_IMAGE_COMMAND, board, { blocks: ["n1"] }, null);
    assert(!none.ok && none.code === "no_board");
    await follow(bridge, `board/${board}`);
    // An empty board has nothing to paint.
    const empty = await core.agentRender(EXPORT_IMAGE_COMMAND, board, {}, null);
    assert(!empty.ok && empty.code === "missing");
    const painted = windowAnswers(bridge, board, { image: PICTURE, refusal: null });
    const asked = core.agentRender(EXPORT_IMAGE_COMMAND, board, { blocks: ["n1"], scale: 1 }, null);
    assertEquals(await painted, { blocks: ["n1"], scale: 1 });
    assertEquals(await asked, { ok: true, image: PICTURE });
  });
});

Deno.test("board.export.image: hostile input is refused invalid, never read as a property", async () => {
  await withBoard(async (core, bridge, board) => {
    await follow(bridge, `board/${board}`);
    await expectPrototypeUntouched(async () => {
      for (
        const input of [
          { blocks: "n1" },
          { blocks: [] },
          { blocks: ["a", "a"] },
          { blocks: Array.from({ length: 10_001 }, (_, i) => `n${i}`) },
          { scale: 9 },
          { extra: 1 },
          null,
          [],
          JSON.parse('{"__proto__":{"blocks":["x"]}}'),
        ]
      ) {
        const outcome = await core.agentRender(EXPORT_IMAGE_COMMAND, board, input, null);
        assert(!outcome.ok && outcome.code === "invalid", JSON.stringify(input)?.slice(0, 60));
      }
    });
  });
});

Deno.test("export picture: a 10,000 block board plans its ids and writes a picture at the 12 MB limit whole", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-picture-big-" });
  try {
    const blocks = Array.from({ length: 10_000 }, (_, i) => ({ id: `n${i}`, parent: null }));
    const ids = pictureBlocks(blocks);
    assertEquals(ids.length, 10_000);
    const largest = new Uint8Array(MAX_EXPORT_PICTURE);
    largest.set(PNG_BYTES);
    let painted = 0;
    const result = await exportPictureToFolder({
      folder,
      boardName: "Big board",
      fileName: null,
      blocks: ids,
      scale: 2,
      paint: (requested) => {
        painted = requested.length;
        return Promise.resolve({
          ok: true,
          image: { ...PICTURE, data: encodeBase64(largest) },
        });
      },
    });
    assertEquals(painted, 10_000);
    assertEquals(result.written, ["Big board.png"]);
    const saved = await Deno.stat(join(folder, "Big board.png"));
    assertEquals(saved.size, MAX_EXPORT_PICTURE);
    // Nothing but the picture is left: no part file from the write.
    assertEquals([...Deno.readDirSync(folder)].map((entry) => entry.name), ["Big board.png"]);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export picture: one export at a time in a window, and Cancel stops exactly that one (#1735)", async () => {
  await withBoard(async (core, bridge, board, out) => {
    await follow(bridge, `board/${board}`);
    const input = { board, format: "png", folder: out, blocks: ["n1"] };
    // The first export waits for the window, which never answers; the second is refused in words.
    const cursor = await cursorNow(bridge);
    const first = core.runCommand("app.board.export", input);
    await nextEvent(bridge, cursor, "board.image.request");
    const second = await assertRejects(() => core.runCommand("app.board.export", input));
    assertInstanceOf(second, PictureRefusal);
    assertEquals(second.reason, "rate_limited");
    assert(second.message.includes("already running"), second.message);
    // Cancel stops the first, once; with none running it stops nothing and says 0.
    assertEquals(await core.runCommand("app.export.cancel", {}), { stopped: 1 });
    const stopped = await assertRejects(() => first);
    assertEquals(Reflect.get(Object(stopped), "code"), "operation.canceled");
    assertEquals(await core.runCommand("app.export.cancel", {}), { stopped: 0 });
    assertEquals([...Deno.readDirSync(out)], []);
    // The window is free again: the next export in it runs.
    const painted = windowAnswers(bridge, board, { image: PICTURE, refusal: null });
    const result = await core.runCommand("app.board.export", input);
    await painted;
    assertEquals(Reflect.get(Object(result), "written"), ["Board 0.png"]);
  });
});
