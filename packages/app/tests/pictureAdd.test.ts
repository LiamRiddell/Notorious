/**
 * @module
 * Adding pictures the person chose (#176, ADR-0117): each placed at its own size within half the
 * view, several in a grid of `ceil(sqrt(n))` columns 24 apart centered on the point, all in one
 * change and selected; a file that is no picture, past its limits or past the 50th refused by name
 * while the rest go on; and a name that is markup or a trick of direction shown as plain text.
 */
import { messageText } from "../src/boardMessage.ts";
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { ImageAsset } from "@notorious/model/blocks";
import { PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import {
  addItems,
  addPictures,
  fittedSize,
  gridCenters,
  MAX_PICTURE_NAME,
  MAX_PICTURES,
  type PictureAdding,
  type PictureFile,
  pictureName,
} from "../src/pictureAdd.ts";
import type { CommandCall } from "../src/edits.ts";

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
 * What adding records: the stores, the runs, the selection, what was said and what was primed,
 * with a 1600 by 900 view at 100% around the origin.
 */
function recorder(options: { readonly refuseRun?: boolean; readonly failStore?: string } = {}) {
  const stored: Uint8Array[] = [];
  const runs: (readonly CommandCall[])[] = [];
  const selected: (readonly string[])[] = [];
  const said: string[] = [];
  const primed: string[] = [];
  let next = 0;
  // A store answers the picture's width from its header, or fails as asked; a run is accepted
  // unless refused as asked.
  const adding: PictureAdding = {
    store: (bytes) => {
      stored.push(bytes);
      const width = (bytes[16] ?? 0) * 2 ** 24 + (bytes[17] ?? 0) * 2 ** 16 +
        (bytes[18] ?? 0) * 256 + (bytes[19] ?? 0);
      if (options.failStore !== undefined) return Promise.reject(new Error(options.failStore));
      const asset = `${String(stored.length).padStart(64, "0")}.png`;
      return Promise.resolve<ImageAsset>({ asset, width, height: 10 });
    },
    run: (calls) => {
      runs.push(calls);
      return Promise.resolve(options.refuseRun !== true);
    },
    view: () => ({ x: -800, y: -450, w: 1600, h: 900 }),
    newId: () => `b${next++}`,
    select: (ids) => selected.push(ids),
    say: (message) => said.push(messageText(message)),
    prime: (image) => primed.push(image.asset),
  };
  return { adding, stored, runs, selected, said, primed };
}

Deno.test("picture add: a 4000 by 3000 picture on a 1600 by 900 view at 100% is 600 by 450", () => {
  assertEquals(fittedSize({ width: 4000, height: 3000 }, { w: 1600, h: 900 }), { w: 600, h: 450 });
  // Never scaled up, never under 16, and a tall sliver fits by its height.
  assertEquals(fittedSize({ width: 200, height: 100 }, { w: 1600, h: 900 }), { w: 200, h: 100 });
  assertEquals(fittedSize({ width: 1, height: 1 }, { w: 1600, h: 900 }), { w: 16, h: 16 });
  assertEquals(fittedSize({ width: 100, height: 20_000 }, { w: 1600, h: 900 }), { w: 16, h: 450 });
  // Zoomed out to 50%, the view holds twice as much, so the picture may be twice as large.
  assertEquals(fittedSize({ width: 4000, height: 3000 }, { w: 3200, h: 1800 }), {
    w: 1200,
    h: 900,
  });
  // A view that is no size places the picture at its own size.
  assertEquals(fittedSize({ width: 640, height: 480 }, { w: Number.NaN, h: 0 }), {
    w: 640,
    h: 480,
  });
});

Deno.test("picture add: four pictures go in a 2 by 2 grid, 24 apart, centered on the point", () => {
  const size = { w: 100, h: 50 };
  assertEquals(gridCenters([size, size, size, size], { x: 0, y: 0 }), [
    { x: -62, y: -37 },
    { x: 62, y: -37 },
    { x: -62, y: 37 },
    { x: 62, y: 37 },
  ]);
  assertEquals(gridCenters([size], { x: 10, y: 20 }), [{ x: 10, y: 20 }]);
  // Five go in three columns, in the order chosen; each column as wide as its widest.
  const centers = gridCenters(
    [{ w: 10, h: 10 }, { w: 30, h: 10 }, { w: 10, h: 40 }, { w: 10, h: 10 }, { w: 10, h: 10 }],
    { x: 0, y: 0 },
  );
  assertEquals(centers.map((point) => point.x), [-44, 0, 44, -44, 0]);
  assertEquals(gridCenters([], { x: 0, y: 0 }), []);
});

Deno.test("picture add: the pictures are stored, added in one change at the middle and selected", async () => {
  const { adding, stored, runs, selected, said, primed } = recorder();
  const files: PictureFile[] = [
    { name: "gate.png", bytes: png(4000, 3000) },
    { name: "team.png", bytes: png(640, 480) },
  ];
  const result = await addPictures(files, null, adding);
  assertEquals(stored.length, 2);
  assertEquals(runs.length, 1, "one change, one undo step");
  assertEquals(runs[0]?.map((call) => call.command), ["board.image.add", "board.image.add"]);
  assertEquals(result.added, ["b0", "b1"]);
  assertEquals(selected, [["b0", "b1"]]);
  assertEquals(primed.length, 2, "each shown at once from the bytes at hand");
  assertEquals(said, []);
});

Deno.test("picture add: each image takes its file's name, and none for a name with nothing to keep (#1898)", async () => {
  const { adding, runs } = recorder();
  const files: PictureFile[] = [
    { name: "site plan.png", bytes: png(640, 480) },
    { name: "C:\\Users\\Ana\\Desktop\\floor.png", bytes: png(640, 480) },
    { name: "\u200b\u0007", bytes: png(640, 480) },
  ];
  await addPictures(files, null, adding);
  const titles = (runs[0] ?? []).map((call) => {
    const { input } = call;
    return typeof input === "object" && input !== null && "title" in input
      ? input["title"]
      : undefined;
  });
  assertEquals(titles, ["site plan.png", "floor.png", undefined]);
});

Deno.test("hostile: a file name is never a path, markup or longer than an image keeps (#1898)", () => {
  assertEquals(pictureName("a/b/c.png"), "c.png");
  assertEquals(pictureName("..\\..\\etc\\passwd"), "passwd");
  assertEquals(pictureName("trailing/"), "");
  assertEquals(pictureName(""), "");
  assertEquals(pictureName(42), "");
  assertEquals(pictureName(null), "");
  assertEquals(pictureName("  spaced.png  "), "spaced.png");
  assertEquals(pictureName("<img src=x onerror=alert(1)>.png"), "<img src=x onerror=alert(1)>.png");
  assertEquals(
    pictureName("</script>.png"),
    "script>.png",
    "a slash ends a folder, even in markup",
  );
  assert([...pictureName("x".repeat(10_000))].length <= MAX_PICTURE_NAME);
  assertEquals(pictureName("bad\u202egnp.exe").includes("\u202e"), false, "a direction trick");
  for (const word of PROTOTYPE_WORDS) assertEquals(pictureName(word), word);
  assertEquals(Object.hasOwn(Object.prototype, "title"), false);
});

Deno.test("hostile: files that are no picture, past the limits or past the 50th are refused by name", async () => {
  const { adding, stored, runs, said } = recorder();
  const bomb = new Uint8Array(20_000);
  bomb.set(png(100_000, 100_000));
  const files: PictureFile[] = [
    { name: "virus.png", bytes: new TextEncoder().encode("MZ this program") },
    { name: "bomb.png", bytes: bomb },
    { name: "‮gnp.exe", bytes: new Uint8Array() },
    ...Array.from(
      { length: MAX_PICTURES },
      (_, at) => ({ name: `p${at}.png`, bytes: png(10, 10) }),
    ),
  ];
  const result = await addPictures(files, { x: 5, y: 5 }, adding);
  assertEquals(stored.length, MAX_PICTURES - 3, "only the pictures among the first 50");
  assertEquals(runs[0]?.length, MAX_PICTURES - 3);
  const names = result.refused.map((refused) => refused.name);
  assert(names.includes("virus.png") && names.includes("bomb.png"), JSON.stringify(names));
  assert(!names.some((name) => name.includes("‮")), "direction tricks are not shown");
  assert(result.refused.some((refused) => refused.reason.includes("50 files")), "the 51st on");
  assert(said[0]?.startsWith("virus.png:") === true, said[0]);
  assert(said[0]?.includes("more"), said[0]);
});

Deno.test("hostile: a store that fails or a change refused adds nothing and says why", async () => {
  const full = recorder({ failStore: "No space left on device" });
  const none = await addPictures([{ name: "a.png", bytes: png(10, 10) }], null, full.adding);
  assertEquals([none.added, full.runs.length], [[], 0]);
  assert(full.said[0]?.includes("No space left on device"), full.said[0]);
  const refused = recorder({ refuseRun: true });
  const result = await addPictures([{ name: "a.png", bytes: png(10, 10) }], null, refused.adding);
  assertEquals([result.added, refused.selected], [[], []]);
  for (const word of PROTOTYPE_WORDS) {
    const named = recorder();
    const read = await addPictures(
      [{ name: word, bytes: new Uint8Array([1]) }],
      null,
      named.adding,
    );
    assertEquals(read.refused.length, 1, word);
  }
});

Deno.test("picture add: with the images plugin off each picture is refused by name, nothing is kept, and notes still come in", async () => {
  // Every plugin on but images (ADR-0388).
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, id !== "images"])),
    pinned: [],
  });
  try {
    const off = recorder();
    const files = [{ name: "a.png", bytes: png(10, 10) }, { name: "b.png", bytes: png(4, 4) }];
    const result = await addPictures(files, null, off.adding);
    assertEquals(off.stored.length, 0, "nothing is written to the vault");
    assertEquals([result.added, off.runs, off.primed], [[], [], []]);
    assertEquals(result.refused.map((each) => each.name), ["a.png", "b.png"]);
    const reason = "Images are turned off. Turn Images on in Labs to add pictures";
    assert(result.refused.every((each) => each.reason === reason));
    assertEquals(off.said, [`a.png: ${reason} (and 1 more)`]);
    // A note dropped with a picture is still added, alone, as one change.
    const mixed = recorder();
    const both = await addItems(
      [{ name: "c.png", bytes: png(10, 10) }, { name: "Plan", note: "Plan" }],
      { at: { x: 0, y: 0 }, parent: null },
      mixed.adding,
    );
    assertEquals(mixed.stored.length, 0);
    assertEquals(both.added.length, 1);
    assertEquals(mixed.runs.map((calls) => calls.map((call) => call.command)), [[
      "board.block.add",
    ]]);
  } finally {
    applyPagePlugins(undefined);
  }
});
