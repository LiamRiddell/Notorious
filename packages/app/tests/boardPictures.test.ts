/**
 * @module
 * The pictures a board's images show (#176, ADR-0117): each picture read and decoded once however
 * many images show it, at most three read at a time, a picture not in the vault yet asked for again
 * later and less often, one that is no picture failed, the looks the same object while nothing
 * changes, and closing the board letting every picture go and stopping every read.
 */
// The image is the images plugin's kind (ADR-0388); a stand-in shows a picture as it does.
import "./imagesStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import type { ImageAsset } from "@notorious/model/blocks";
import {
  type DecodedPicture,
  MISSING_RETRIES,
  MISSING_RETRY_MS,
  PICTURE_READS,
  PictureDirectory,
  PictureRefresh,
  type PictureScene,
  showsPicture,
} from "../src/boardPictures.ts";
import { colorOf, copySize } from "../src/pictureDecode.ts";
import { base64ToBytes, bytesToBase64 } from "../src/base64.ts";
import { BridgeError } from "../src/bridge.ts";
import { FormatError } from "@notorious/validation/errors";

/**
 * A picture named by `seed`.
 */
function picture(seed: string, width = 400, height = 300): ImageAsset {
  return { asset: `${seed.repeat(64 / seed.length)}.png`, width, height };
}

/**
 * An image block `id` showing `image`.
 */
function image(id: string, shown: ImageAsset): SceneBlock {
  return {
    id,
    kind: "image",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    image: shown,
  };
}

/**
 * A directory whose reads wait until released, recording what it read, decoded, let go and how
 * often it told the board, with timers a test runs by hand.
 */
function directory() {
  const reads: string[] = [];
  const waiting = new Map<string, { resolve: (bytes: Uint8Array) => void; reject: () => void }>();
  const released: string[] = [];
  const timers: { ms: number; run: () => void; canceled: boolean }[] = [];
  let changes = 0;
  const told: string[] = [];
  // A read waits for the test; bytes starting 0 are no picture; a timer waits to be run.
  const pictures = new PictureDirectory({
    load: (shown) =>
      new Promise<Uint8Array>((resolve, reject) => {
        reads.push(shown.asset);
        waiting.set(shown.asset, { resolve, reject: () => reject(new BridgeError("missing")) });
      }),
    decode: async (bytes, shown): Promise<DecodedPicture> => {
      if (bytes[0] === 0) throw new FormatError({ message: "no picture" });
      const bitmap = await createImageBitmap(new ImageData(2, 2));
      return { bitmap, url: `blob:${shown.asset}`, color: 0x336699 };
    },
    release: (decoded) => released.push(decoded.url),
    changed: (asset) => {
      changes++;
      told.push(asset);
    },
    later: (run, ms) => {
      const timer = { ms, run, canceled: false };
      timers.push(timer);
      return () => (timer.canceled = true);
    },
  });
  return { pictures, reads, waiting, released, timers, told, changes: () => changes };
}

/**
 * Lets the reads and decodes settle.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("board pictures: each picture is read and decoded once, however many images show it", async () => {
  const { pictures, reads, waiting } = directory();
  const shared = picture("a1");
  const blocks = [image("one", shared), image("two", shared), image("three", picture("b2"))];
  const decorated = pictures.decorate(blocks);
  assertEquals(decorated.map((block) => block.picture?.state), ["loading", "loading", "loading"]);
  assertEquals(reads, [shared.asset, picture("b2").asset]);
  waiting.get(shared.asset)?.resolve(new Uint8Array([1]));
  await settle();
  const again = pictures.repictured(decorated);
  assertEquals(again.map((block) => block.id), ["one", "two"]);
  assertEquals(again[0]?.picture?.state, "ready");
  assertEquals(again[0]?.picture?.url, `blob:${shared.asset}`);
  assert(again[0]?.picture === again[1]?.picture, "one look for one picture");
  assertEquals(pictures.repictured(again), [], "nothing changed since");
  assertEquals(reads.length, 2, "never read twice");
});

Deno.test("board pictures: at most three are read at a time", async () => {
  const { pictures, reads, waiting } = directory();
  const shown = ["a1", "b2", "c3", "d4", "e5"].map((seed) => picture(seed));
  pictures.decorate(shown.map((each, index) => image(`i${index}`, each)));
  assertEquals(reads.length, PICTURE_READS);
  waiting.get(shown[0]?.asset ?? "")?.resolve(new Uint8Array([1]));
  await settle();
  assertEquals(reads.length, PICTURE_READS + 1);
});

Deno.test("board pictures: a picture that loads finds only the images showing it (#1108)", async () => {
  const { pictures, waiting, told } = directory();
  const shared = picture("a1");
  const board = new Map<string, SceneBlock>();
  const blocks = [image("one", shared), image("two", shared), image("three", picture("b2"))];
  for (let at = 0; at < 2_000; at++) blocks.push({ ...image(`note${at}`, shared), kind: "note" });
  for (const block of pictures.decorate(blocks)) board.set(block.id, block);
  waiting.get(shared.asset)?.resolve(new Uint8Array([1]));
  await settle();
  assertEquals(told, [shared.asset]);
  const visited: string[] = [];
  const changed = pictures.repicturedFor(told, (id) => {
    visited.push(id);
    return board.get(id);
  });
  assertEquals(changed.map((block) => block.id), ["one", "two"]);
  assertEquals(visited, ["one", "two"], "no other block was looked at");
  assertEquals(changed[0]?.picture?.state, "ready");
  // Drawn as the board has them now, nothing is left to change.
  for (const block of changed) board.set(block.id, block);
  assertEquals(pictures.repicturedFor(told, (id) => board.get(id)), []);
});

Deno.test("board pictures: a block removed or changed while its picture loads is dropped", async () => {
  const { pictures, waiting } = directory();
  const first = picture("a1");
  const second = picture("b2");
  const board = new Map<string, SceneBlock>();
  for (const block of pictures.decorate([image("gone", first), image("moved", first)])) {
    board.set(block.id, block);
  }
  board.delete("gone");
  board.set("moved", image("moved", second));
  waiting.get(first.asset)?.resolve(new Uint8Array([1]));
  await settle();
  assertEquals(pictures.repicturedFor([first.asset], (id) => board.get(id)), []);
  // Both ids were forgotten, so the picture's next change visits nothing.
  const visited: string[] = [];
  pictures.repicturedFor([first.asset], (id) => {
    visited.push(id);
    return undefined;
  });
  assertEquals(visited, []);
  // Hostile: a picture nobody shows, and names like inherited properties.
  assertEquals(pictures.repicturedFor(["nobody.png", ...PROTOTYPE_WORDS], () => undefined), []);
});

Deno.test("board pictures: a picture that failed and is asked for again finds its images each time", async () => {
  const { pictures, waiting, timers } = directory();
  const late = picture("d4");
  const board = new Map<string, SceneBlock>();
  for (const block of pictures.decorate([image("one", late), image("two", late)])) {
    board.set(block.id, block);
  }
  waiting.get(late.asset)?.reject();
  await settle();
  const missing = pictures.repicturedFor([late.asset], (id) => board.get(id));
  assertEquals(missing.map((block) => block.picture?.state), ["missing", "missing"]);
  for (const block of missing) board.set(block.id, block);
  timers[0]?.run();
  waiting.get(late.asset)?.resolve(new Uint8Array([1]));
  await settle();
  const ready = pictures.repicturedFor([late.asset], (id) => board.get(id));
  assertEquals(ready.map((block) => block.picture?.state), ["ready", "ready"]);
});

/**
 * A scene of `count` image blocks among `others` notes that records how it was asked.
 */
function sceneOf(count: number, others: number) {
  const blocks = new Map<string, SceneBlock>();
  const asked: string[] = [];
  const refreshed: SceneBlock[][] = [];
  const made = directory();
  const shown = Array.from({ length: count }, (_, at) => image(`i${at}`, picture(`p${at}`)));
  const notes = Array.from({ length: others }, (_, at) => ({
    ...image(`n${at}`, picture("z9")),
    kind: "note",
  }));
  for (const block of made.pictures.decorate([...shown, ...notes])) blocks.set(block.id, block);
  const scene: PictureScene = {
    block: (id) => {
      asked.push(id);
      return blocks.get(id);
    },
    refreshBlocks: (changed) => {
      refreshed.push([...changed]);
      for (const block of changed) blocks.set(block.id, block);
    },
  };
  return { ...made, scene, asked, refreshed, shown };
}

Deno.test("board pictures: 1,000 pictures that load in one task refresh the board once", async () => {
  const { pictures, waiting, told, scene, asked, refreshed } = sceneOf(1_000, 9_000);
  const tasks: (() => void)[] = [];
  const refresh = new PictureRefresh(pictures, () => scene, (run) => {
    tasks.push(run);
    return () => tasks.splice(tasks.indexOf(run), 1);
  });
  // Three are read at a time, so the reads are let go in rounds until every picture is in.
  while (told.length < 1_000) {
    for (const [asset, read] of [...waiting]) {
      waiting.delete(asset);
      read.resolve(new Uint8Array([1]));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assertEquals(told.length, 1_000, "the directory told the board once for each picture");
  for (const asset of told) refresh.note(asset);
  assertEquals(tasks.length, 1, "one task is waiting, not one for each picture");
  tasks[0]?.();
  assertEquals(refreshed.length, 1);
  assertEquals(refreshed[0]?.length, 1_000);
  assert(asked.length <= 1_000, `${asked.length} blocks asked of a 10,000-block board`);
});

Deno.test("board pictures: the refresh stops when the board closes or has no scene", () => {
  const { pictures, scene, refreshed } = sceneOf(2, 0);
  const tasks: (() => void)[] = [];
  let canceled = 0;
  let open: PictureScene | null = null;
  const refresh = new PictureRefresh(pictures, () => open, (run) => {
    tasks.push(run);
    return () => canceled++;
  });
  refresh.note("p0");
  tasks[0]?.();
  assertEquals(refreshed.length, 0, "no scene yet: nothing drawn, nothing thrown");
  open = scene;
  refresh.note("p1");
  refresh.close();
  assertEquals(canceled, 1);
  refresh.flush();
  assertEquals(refreshed.length, 0, "closed with a picture noted: it was forgotten");
});

Deno.test("board pictures: one not in the vault is asked for again, less often, then left", async () => {
  const { pictures, reads, waiting, timers } = directory();
  const late = picture("d4");
  const [block] = pictures.decorate([image("i", late)]);
  for (let tries = 0; tries <= MISSING_RETRIES; tries++) {
    waiting.get(late.asset)?.reject();
    await settle();
    assertEquals(pictures.look(late).state, "missing");
    const timer = timers[tries];
    if (tries === MISSING_RETRIES) {
      assertEquals(timer, undefined, "no more tries");
      break;
    }
    assertEquals(timer?.ms, MISSING_RETRY_MS * 2 ** tries);
    timer?.run();
    await settle();
  }
  assertEquals(reads.length, MISSING_RETRIES + 1);
  assertEquals(pictures.repictured([block ?? image("i", late)])[0]?.picture?.state, "missing");
});

Deno.test("board pictures: bytes that are no picture fail; closing lets every picture go", async () => {
  const { pictures, waiting, released, timers } = directory();
  const broken = picture("e5");
  const good = picture("a1");
  const late = picture("d4");
  pictures.decorate([image("b", broken), image("g", good), image("l", late)]);
  waiting.get(broken.asset)?.resolve(new Uint8Array([0]));
  waiting.get(good.asset)?.resolve(new Uint8Array([1]));
  waiting.get(late.asset)?.reject();
  await settle();
  assertEquals(pictures.look(broken).state, "failed");
  assertEquals(pictures.look(good).state, "ready");
  pictures.close();
  assertEquals(released, [`blob:${good.asset}`]);
  assert(timers.every((timer) => timer.canceled), "no read waits after the board closed");
});

Deno.test("board pictures: a read that ends after the board closed keeps nothing", async () => {
  const { pictures, waiting, released } = directory();
  const shown = picture("a1");
  pictures.decorate([image("i", shown)]);
  pictures.close();
  waiting.get(shown.asset)?.resolve(new Uint8Array([1]));
  await settle();
  assertEquals(released, [`blob:${shown.asset}`]);
});

Deno.test("hostile: only an image of a kind that shows a picture is read", () => {
  const { pictures, reads } = directory();
  const note = { ...image("n", picture("a1")), kind: "note" };
  const blocks = [
    note,
    ...PROTOTYPE_WORDS.map((word) => ({ ...image(word, picture("b2")), kind: word })),
  ];
  assertEquals(pictures.decorate(blocks), blocks, "the same list back");
  assertEquals(reads, []);
  assertEquals(showsPicture(note), false);
  const { image: _shown, ...bare } = image("bare", picture("c3"));
  assertEquals(showsPicture(bare), false);
});

Deno.test("picture decode: the canvas's copy is at most 512 long; a color is 0xRRGGBB", () => {
  assertEquals(copySize({ width: 4000, height: 3000 }), { width: 512, height: 384 });
  assertEquals(copySize({ width: 100, height: 20_000 }), { width: 3, height: 512 });
  assertEquals(copySize({ width: 1, height: 1 }), { width: 1, height: 1 });
  assertEquals(colorOf(255, 128, 0), 0xff8000);
  assertEquals(colorOf(-5, 300, Number.NaN), 0x00ff00);
  assertEquals(colorOf(Infinity, -Infinity, 12.4), 0x00000c);
});

Deno.test("base64: bytes go to text and back exactly, in blocks, and text that is not is refused", () => {
  const bytes = new Uint8Array(100_000).map((_, index) => (index * 7) % 256);
  const text = bytesToBase64(bytes);
  assertEquals(base64ToBytes(text), bytes);
  assertEquals(bytesToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), "iVBORw==");
  assertEquals(base64ToBytes(""), new Uint8Array());
  for (const bad of ["@@@@", "abcde", "a=bc"]) assertEquals(base64ToBytes(bad), null, bad);
});
