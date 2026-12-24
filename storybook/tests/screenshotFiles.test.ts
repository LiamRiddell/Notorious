import { assert, assertEquals } from "@std/assert";
import { storyAnswer } from "./storyAnswer.ts";
import { PATH_ESCAPES, present, PROTOTYPE_WORDS, removeWithRetry, TEXT_EDGES } from "#test-kit";
import {
  expectedPictureNames,
  folderFileNames,
  parsePictureName,
  prunePictures,
  runOptions,
  selectStories,
  sortPictures,
  writesBaseline,
} from "../scripts/screenshotFiles.ts";
import {
  captureEach,
  captureWithRetries,
  countLine,
  keepPicture,
  pictureFailed,
  reportLine,
  retriesPicture,
  runFailed,
  type RunResult,
  SCREENSHOT_RENDERER,
  SHOT_RETRIES,
  type ShotReport,
  summaryLines,
  UNSTEADY_TAG,
} from "../scripts/screenshots.ts";
import { storyUrl } from "../scripts/storyPages.ts";
import { ownBuffer } from "../scripts/pngDecoder.ts";

/**
 * The CRC-32 a PNG chunk ends with.
 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * One PNG chunk: its length, type, data and checksum.
 */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * A 2 by 2 opaque gray PNG whose every channel is `value`, as a story's picture stands in.
 */
async function grayPicture(value: number): Promise<Uint8Array> {
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, 2);
  new DataView(header.buffer).setUint32(4, 2);
  header.set([8, 6, 0, 0, 0], 8);
  // Two rows, each its filter byte (none) and two RGBA pixels.
  const row = [0, value, value, value, 255, value, value, value, 255];
  const raw = new Uint8Array([...row, ...row]);
  const stream = new Blob([ownBuffer(raw)]).stream().pipeThrough(
    new CompressionStream("deflate"),
  );
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(await new Response(stream).arrayBuffer())),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * A fresh folder for one test, as a URL that ends in a slash, removed when `use` is done.
 */
async function withFolder(use: (folder: URL) => Promise<void>): Promise<void> {
  const path = await Deno.makeTempDir({ prefix: "notorious-screenshots-" });
  try {
    const folder = new URL(
      `file:///${path.replaceAll("\\", "/").replace(/^\/+/, "")}/`,
    );
    await use(folder);
  } finally {
    await removeWithRetry(path);
  }
}

Deno.test("screenshot files: a picture's name is read back to its story, theme and colors", () => {
  assertEquals(parsePictureName("canvas-selection--single.light.png"), {
    id: "canvas-selection--single",
    theme: "light",
    forced: false,
  });
  assertEquals(parsePictureName("kit-parts--button.dark.forced.png"), {
    id: "kit-parts--button",
    theme: "dark",
    forced: true,
  });
  // Another theme, case, extension or order is not a name the screenshots write.
  for (
    const name of [
      "a--one.sepia.png",
      "a--one.Light.png",
      "a--one.light.PNG",
      "A--one.light.png",
      "a--one.light.jpg",
      "a--one.forced.light.png",
      "a--one.light.png.txt",
      ".light.png",
      "a--one.light.forced.forced.png",
    ]
  ) {
    assertEquals(parsePictureName(name), undefined, name);
  }
});

Deno.test("screenshot files: hostile names are never read as a story's picture", () => {
  for (const escape of PATH_ESCAPES) {
    assertEquals(parsePictureName(`${escape}.light.png`), undefined, escape);
  }
  for (const text of TEXT_EDGES) {
    assertEquals(
      parsePictureName(`${text}.dark.png`),
      undefined,
      JSON.stringify(text.slice(0, 20)),
    );
  }
  // Prototype words are plain names: only the lowercase ones are story ids at all.
  assertEquals(parsePictureName("__proto__.light.png"), undefined);
  assertEquals(parsePictureName("constructor.light.png")?.id, "constructor");
  // A look-alike Cyrillic letter is not a story id's letter.
  assertEquals(parsePictureName("а--one.light.png"), undefined);
  // An oversized name is refused before it is matched.
  assertEquals(parsePictureName(`${"a".repeat(400)}.light.png`), undefined);
});

Deno.test("screenshot files: a build expects each story in both themes, and its forced ones", () => {
  const expected = expectedPictureNames(["a--one", "b--two"], ["b--two"]);
  assertEquals([...expected].sort(), [
    "a--one.dark.png",
    "a--one.light.png",
    "b--two.dark.forced.png",
    "b--two.dark.png",
    "b--two.light.forced.png",
    "b--two.light.png",
  ]);
  assertEquals(expectedPictureNames([], []).size, 0);
  // Anything that is not a story id names no picture.
  assertEquals(
    expectedPictureNames([...PATH_ESCAPES, ...PROTOTYPE_WORDS.slice(0, 1)], [])
      .size,
    0,
  );
});

Deno.test("screenshot files: pictures of stories that are gone are stale, others are left alone", () => {
  const expected = expectedPictureNames(
    ["canvas-selection--per-kind-note"],
    [],
  );
  const sort = sortPictures([
    "canvas-selection--per-kind-note.light.png",
    // The story that was split in two (#1323), in both themes.
    "canvas-selection--per-kind.light.png",
    "canvas-selection--per-kind.dark.png",
    // A story that is no longer tagged forced-colors keeps no forced picture.
    "canvas-selection--per-kind-note.light.forced.png",
    // Files that are not PNGs are not the run's to judge.
    "README.md",
    ".gitkeep",
    "notes.txt",
    // PNGs not named as a picture are listed and kept.
    "Holiday Photo.png",
    "UPPER.LIGHT.PNG",
    "a--one.sepia.png",
  ], expected);
  assertEquals(sort.stale, [
    "canvas-selection--per-kind-note.light.forced.png",
    "canvas-selection--per-kind.dark.png",
    "canvas-selection--per-kind.light.png",
  ]);
  assertEquals(sort.foreign, [
    "Holiday Photo.png",
    "UPPER.LIGHT.PNG",
    "a--one.sepia.png",
  ]);
  // An empty folder has nothing to prune, and a folder of current pictures neither.
  assertEquals(sortPictures([], expected), { stale: [], foreign: [] });
  assertEquals(sortPictures([...expected], expected), {
    stale: [],
    foreign: [],
  });
  // Every picture is stale against a build that expects none.
  assertEquals(sortPictures(["a--one.light.png"], new Set()).stale, [
    "a--one.light.png",
  ]);
});

Deno.test("screenshot files: filters are the start of a story id, typed as it is", () => {
  const ids = [
    "canvas-selection--single",
    "board-chrome--canvas-controls-on-board",
    "kit-parts--button",
  ];
  assertEquals(selectStories(ids, []), ids);
  assertEquals(selectStories(ids, [""]), ids);
  assertEquals(selectStories(ids, ["canvas-"]), ["canvas-selection--single"]);
  assertEquals(selectStories(ids, ["canvas-", "board-"]), ids.slice(0, 2));
  assertEquals(selectStories(ids, ["kit-parts--button"]), [
    "kit-parts--button",
  ]);
  // No change of case, and no match in the middle of an id.
  assertEquals(selectStories(ids, ["Canvas-"]), []);
  assertEquals(selectStories(ids, ["controls"]), []);
  for (const word of [...PROTOTYPE_WORDS, ...PATH_ESCAPES]) {
    assertEquals(selectStories(ids, [word]), [], word);
  }
  assertEquals(selectStories([], ["canvas-"]), []);
});

Deno.test("screenshot files: the command line takes filters, --update and --headed, and refuses typos", () => {
  assertEquals(runOptions([]), {
    filters: [],
    update: false,
    headed: false,
    chunk: null,
    checkBuild: false,
    timeLimit: null,
    includeHeld: false,
    affected: null,
  });
  assertEquals(runOptions(["canvas-", "--update", "board-", "--headed"]), {
    filters: ["canvas-", "board-"],
    update: true,
    headed: true,
    chunk: null,
    checkBuild: false,
    timeLimit: null,
    includeHeld: false,
    affected: null,
  });
  assertEquals(runOptions(["--chunk=2/8", "--check-build"]), {
    filters: [],
    update: false,
    headed: false,
    chunk: { index: 2, count: 8 },
    checkBuild: true,
    timeLimit: null,
    includeHeld: false,
    affected: null,
  });
  assertEquals(typeof runOptions(["--chunk=9/8"]), "string");
  assertEquals(typeof runOptions(["--chunk=0/8"]), "string");
  assertEquals(typeof runOptions(["--chunk="]), "string");
  assertEquals(
    runOptions(["--chunk=1/2", "--update"]),
    "--chunk compares only; it cannot be used with --update",
  );
  assertEquals(runOptions(["--updat"]), 'unknown option "--updat"');
  assertEquals(
    runOptions(["canvas-", "--UPDATE"]),
    'unknown option "--UPDATE"',
  );
  // An oversized option is named only in part.
  const long = runOptions([`--${"x".repeat(10_000)}`]);
  assert(typeof long === "string" && long.length < 120);
});

Deno.test("screenshot files: --update writes only what changed, and adds new baselines only when named", () => {
  // A picture that matches is never rewritten; one that differs is, in any run.
  assertEquals(writesBaseline(true, "matches", false), false);
  assertEquals(writesBaseline(true, "matches", true), false);
  assertEquals(writesBaseline(true, "differs", false), true);
  assertEquals(writesBaseline(true, "differs", true), true);
  // A story with no baseline gets one only in a run limited by filters.
  assertEquals(writesBaseline(true, "missing", true), true);
  assertEquals(writesBaseline(true, "missing", false), false);
  // A story that failed never gives a baseline.
  for (const comparison of ["matches", "differs", "missing"] as const) {
    assertEquals(writesBaseline(false, comparison, true), false);
    assertEquals(writesBaseline(false, comparison, false), false);
  }
});

Deno.test("screenshot files: pruning deletes stale pictures only, in a folder that may be empty or missing", async () => {
  await withFolder(async (folder) => {
    // A folder that does not exist has no files and nothing to prune.
    const missing = new URL("missing/", folder);
    assertEquals(await folderFileNames(missing), []);
    assertEquals(await prunePictures(missing, new Set()), {
      stale: [],
      foreign: [],
    });
    // An empty folder is left as it is.
    assertEquals(await prunePictures(folder, new Set()), {
      stale: [],
      foreign: [],
    });
    const picture = await grayPicture(10);
    for (
      const name of [
        "a--one.light.png",
        "gone--story.dark.png",
        "Photo.png",
        "notes.txt",
      ]
    ) {
      await Deno.writeFile(new URL(name, folder), picture);
    }
    // A folder named like a picture is not a file, and is never removed.
    await Deno.mkdir(new URL("old--story.light.png/", folder));
    const sort = await prunePictures(
      folder,
      expectedPictureNames(["a--one"], []),
    );
    assertEquals(sort, {
      stale: ["gone--story.dark.png"],
      foreign: ["Photo.png"],
    });
    assertEquals(await folderFileNames(folder), [
      "Photo.png",
      "a--one.light.png",
      "notes.txt",
    ]);
    assert(
      (await Deno.stat(new URL("old--story.light.png/", folder))).isDirectory,
    );
  });
});

Deno.test("screenshot files: a picture becomes its baseline only when asked and only when it changed", async () => {
  await withFolder(async (root) => {
    const folders = {
      screenshots: new URL("shots/", root),
      baselines: new URL("baselines/", root),
    };
    await Deno.mkdir(folders.screenshots);
    const dark = await grayPicture(10);
    const light = await grayPicture(240);
    const none = new Set<string>();
    const full = { update: true, filtered: false, unsteady: none };
    const limited = { update: true, filtered: true, unsteady: none };
    // A full run gives no story a first baseline, and never makes the folder.
    const first = await keepPicture(
      "a--one.light.png",
      dark,
      "finished",
      full,
      folders,
    );
    assertEquals(first.written, undefined);
    assertEquals(await folderFileNames(folders.baselines), []);
    // A failed story gives none even when named.
    const failed = await keepPicture(
      "a--one.light.png",
      dark,
      "errored",
      limited,
      folders,
    );
    assertEquals(pictureFailed(failed), true);
    assertEquals(await folderFileNames(folders.baselines), []);
    // Naming it does.
    const named = await keepPicture(
      "a--one.light.png",
      dark,
      "finished",
      limited,
      folders,
    );
    assertEquals(named.written, true);
    assertEquals(
      reportLine(named),
      "a--one.light.png: no baseline, written as its baseline",
    );
    // The same picture again matches and leaves the file as it was.
    const before = (await Deno.stat(new URL("a--one.light.png", folders.baselines))).mtime;
    const same = await keepPicture(
      "a--one.light.png",
      dark,
      "finished",
      full,
      folders,
    );
    assertEquals(same.written, undefined);
    assertEquals(
      same.comparison !== undefined && same.comparison !== "unreadable" &&
        same.comparison.matches,
      true,
    );
    assertEquals(
      (await Deno.stat(new URL("a--one.light.png", folders.baselines))).mtime,
      before,
    );
    // A changed look fails without --update and replaces the baseline with it.
    const plain = await keepPicture("a--one.light.png", light, "finished", {
      update: false,
      filtered: false,
      unsteady: none,
    }, folders);
    assertEquals(pictureFailed(plain), true);
    const refreshed = await keepPicture(
      "a--one.light.png",
      light,
      "finished",
      full,
      folders,
    );
    assertEquals(pictureFailed(refreshed), false);
    assertEquals(
      await Deno.readFile(new URL("a--one.light.png", folders.baselines)),
      light,
    );
    // A baseline that is not a PNG is replaced too.
    await Deno.writeTextFile(
      new URL("b--two.dark.png", folders.baselines),
      "<script>alert(1)</script>",
    );
    const unreadable = await keepPicture(
      "b--two.dark.png",
      dark,
      "finished",
      full,
      folders,
    );
    assertEquals(unreadable.comparison, "unreadable");
    assertEquals(unreadable.written, true);
    assertEquals(
      await Deno.readFile(new URL("b--two.dark.png", folders.baselines)),
      dark,
    );
  });
});

Deno.test("screenshot files: an unsteady story's picture is written, never compared and never a baseline", async () => {
  await withFolder(async (root) => {
    const folders = {
      screenshots: new URL("shots/", root),
      baselines: new URL("baselines/", root),
    };
    await Deno.mkdir(folders.screenshots);
    await Deno.mkdir(folders.baselines);
    const picture = await grayPicture(10);
    // Even a baseline that would differ is not read for it.
    await Deno.writeFile(new URL("a--one.dark.png", folders.baselines), await grayPicture(200));
    const options = { update: true, filtered: true, unsteady: new Set(["a--one"]) };
    for (const name of ["a--one.dark.png", "a--one.light.forced.png"]) {
      const report = await keepPicture(name, picture, "finished", options, folders);
      assertEquals(report, { name, phase: "finished", comparison: undefined, unsteady: true });
      assertEquals(pictureFailed(report), false);
      assertEquals(reportLine(report), `${name}: not compared, tagged ${UNSTEADY_TAG}`);
      assertEquals(await Deno.readFile(new URL(name, folders.screenshots)), picture);
    }
    assertEquals(await folderFileNames(folders.baselines), ["a--one.dark.png"]);
    // A story that failed still fails the run, tagged or not.
    const failed = await keepPicture("a--one.dark.png", picture, "errored", options, folders);
    assertEquals(pictureFailed(failed), true);
    // A name that is not a picture's is compared as before, never matched to a tag.
    const odd = await keepPicture("a--one.png", picture, "finished", options, folders);
    assertEquals(odd.unsteady, undefined);
  });
});

/**
 * A run's result with the given reports and folder sorts.
 */
function result(
  reports: readonly ShotReport[],
  baselines: RunResult["baselines"],
  update = false,
): RunResult {
  return {
    reports,
    screenshots: baselines === undefined
      ? undefined
      : { stale: ["gone--x.light.png"], foreign: [] },
    baselines,
    update,
  };
}

Deno.test("screenshot files: a full run fails on a baseline of a story that is gone, unless it updates", () => {
  const matching = {
    matches: true,
    sameSize: true,
    differentPixels: 0,
    differentShare: 0,
  };
  const reports: ShotReport[] = [
    { name: "a--one.light.png", phase: "finished", comparison: matching },
    { name: "b--two.light.png", phase: "finished", comparison: undefined },
    {
      name: "c--three.light.png",
      phase: "finished",
      comparison: undefined,
      written: true,
    },
  ];
  const stale = { stale: ["gone--x.dark.png"], foreign: ["Photo.png"] };
  assertEquals(runFailed(result(reports, stale)), true);
  assertEquals(runFailed(result(reports, stale, true)), false);
  // A limited run sorts no folder, so nothing outside it can fail it.
  assertEquals(runFailed(result(reports, undefined)), false);
  assertEquals(summaryLines(result(reports, stale)), [
    "gone--x.light.png: deleted, its story is no longer in the build",
    "baselines/gone--x.dark.png: STALE, its story is no longer in the build (delete it, or run with --update)",
    "Photo.png: left alone, not named as a picture",
    "3 pictures in storybook/screenshots/: 1 match, 1 written as their baseline, 0 not compared, 1 have no baseline, 0 failed or differ",
  ]);
  assertEquals(
    summaryLines(result(reports, stale, true))[1],
    "baselines/gone--x.dark.png: deleted, its story is no longer in the build",
  );
  assertEquals(summaryLines(result([], undefined)), [
    "0 pictures in storybook/screenshots/: 0 match, 0 written as their baseline, 0 not compared, 0 have no baseline, 0 failed or differ",
  ]);
  // Each picture is counted once, a failure first.
  assertEquals(
    countLine([
      { name: "a.light.png", phase: "finished", comparison: undefined, unsteady: true },
      { name: "b.light.png", phase: "errored", comparison: undefined, unsteady: true },
      { name: "c.light.png", phase: "finished", comparison: { ...matching, matches: false } },
      { name: "d.light.png", phase: "finished", comparison: "unreadable", written: true },
    ]),
    "4 pictures in storybook/screenshots/: 0 match, 1 written as their baseline, 1 not compared, 0 have no baseline, 2 failed or differ",
  );
});

Deno.test("screenshot files: a story whose page died loses its old picture, so none is left from an earlier run", async () => {
  const lost: string[] = [];
  // A page whose every call works, until the story b--two kills it.
  const page = {
    goto: (url: string) =>
      url.includes("id=b--two&") ? Promise.reject(new Error("Target crashed")) : Promise.resolve(),
    waitForFunction: () => Promise.resolve(),
    evaluate: <Result>(script: string) => Promise.resolve<Result>(JSON.parse(storyAnswer(script))),
    screenshot: () => Promise.resolve(new Uint8Array([1])),
    mouse: {
      move: () => Promise.resolve(),
      down: () => Promise.resolve(),
      up: () => Promise.resolve(),
      wheel: () => Promise.resolve(),
    },
    keyboard: { down: () => Promise.resolve(), up: () => Promise.resolve() },
    on: () => {},
    close: () => Promise.resolve(),
  };
  // Once b--two is opened the page is dead, and its picture can never be taken.
  let dead = false;
  const crashing = {
    ...page,
    goto: (url: string) => {
      if (url.includes("id=b--two&")) dead = true;
      return page.goto(url);
    },
    screenshot: () => dead ? Promise.reject(new Error("Target crashed")) : page.screenshot(),
  };
  // Every story that gives no picture is told to `lost`, which deletes the old one in a run.
  const reports = await captureEach(
    { newPage: () => Promise.resolve(crashing) },
    ["a--one", "b--two"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, phase) => Promise.resolve({ name, phase, comparison: undefined }),
    (name) => {
      lost.push(name);
      return Promise.resolve();
    },
  );
  assertEquals(lost, ["b--two.light.png"]);
  assertEquals(reports.map(pictureFailed), [false, true]);
});

Deno.test("screenshot files: pictures are drawn by SwiftShader, the same on every machine", () => {
  assertEquals(SCREENSHOT_RENDERER, [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ]);
  assert(Object.isFrozen(SCREENSHOT_RENDERER));
});

/**
 * A context whose pages give, for each story, the next of the phases and comparisons scripted
 * for it, so a test can say how each try of each story ends.
 */
function triesContext(opened: string[]) {
  const page = {
    goto: (url: string) => {
      opened.push(new URL(url).searchParams.get("id") ?? "");
      return Promise.resolve();
    },
    waitForFunction: () => Promise.resolve(),
    evaluate: <Result>(script: string) => Promise.resolve<Result>(JSON.parse(storyAnswer(script))),
    screenshot: () => Promise.resolve(new Uint8Array([1])),
    mouse: {
      move: () => Promise.resolve(),
      down: () => Promise.resolve(),
      up: () => Promise.resolve(),
      wheel: () => Promise.resolve(),
    },
    keyboard: { down: () => Promise.resolve(), up: () => Promise.resolve() },
    on: () => {},
    close: () => Promise.resolve(),
  };
  return { newPage: () => Promise.resolve(page) };
}

Deno.test("screenshot files: a picture that differs is taken again, and passes when a later try matches", async () => {
  const matching = { matches: true, sameSize: true, differentPixels: 0, differentShare: 0 };
  const differing = { ...matching, matches: false, differentPixels: 2_000, differentShare: 0.2 };
  // a--one matches at once, b--two on its second try, c--three never, d--four's story fails.
  const script: Record<string, readonly boolean[]> = {
    "a--one": [true],
    "b--two": [false, true],
    "c--three": [false, false, false, false],
    "d--four": [false],
  };
  const opened: string[] = [];
  const lastTries: string[] = [];
  const reports = await captureWithRetries(
    triesContext(opened),
    Object.keys(script),
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, _phase, lastTry) => {
      const id = name.replace(".light.png", "");
      if (lastTry) lastTries.push(id);
      const tries = opened.filter((each) => each === id).length;
      const matches = script[id]?.[tries - 1] ?? false;
      return Promise.resolve({
        name,
        phase: id === "d--four" ? "errored" : "finished",
        comparison: matches ? matching : differing,
      });
    },
  );
  // Each story is reported once, in order, with the try it ended on.
  assertEquals(
    reports.map((report) => report.name),
    Object.keys(script).map((id) => `${id}.light.png`),
  );
  assertEquals(reports.map(pictureFailed), [false, false, true, true]);
  assertEquals(reports.map((report) => report.tries), [undefined, 2, SHOT_RETRIES + 1, undefined]);
  assertEquals(
    reportLine(present(reports[1])),
    "b--two.light.png: matches its baseline, on try 2",
  );
  // Only the story that differed every time reached its last try; a failed story is not retried.
  assertEquals(lastTries, ["c--three"]);
  assertEquals(opened.filter((id) => id === "c--three").length, SHOT_RETRIES + 1);
  assertEquals(opened.filter((id) => id === "d--four").length, 1);
});

Deno.test("screenshot files: only a passed story's readable difference is retried", () => {
  const differing = { matches: false, sameSize: true, differentPixels: 5, differentShare: 0.5 };
  assertEquals(retriesPicture({ name: "a", phase: "finished", comparison: differing }), true);
  assertEquals(retriesPicture({ name: "a", phase: "timed out", comparison: differing }), false);
  assertEquals(retriesPicture({ name: "a", phase: "finished", comparison: "unreadable" }), false);
  assertEquals(retriesPicture({ name: "a", phase: "finished", comparison: undefined }), false);
  assertEquals(
    retriesPicture({ name: "a", phase: "finished", comparison: differing, written: true }),
    false,
  );
  assertEquals(
    retriesPicture({ name: "a", phase: "finished", comparison: { ...differing, matches: true } }),
    false,
  );
});

Deno.test("screenshot files: --update writes a look that differs only on its last try", async () => {
  await withFolder(async (root) => {
    const folders = {
      screenshots: new URL("shots/", root),
      baselines: new URL("baselines/", root),
    };
    await Deno.mkdir(folders.screenshots);
    await Deno.mkdir(folders.baselines);
    await Deno.writeFile(new URL("a--one.light.png", folders.baselines), await grayPicture(10));
    const changed = await grayPicture(240);
    const options = { update: true, filtered: true, unsteady: new Set<string>() };
    const early = await keepPicture("a--one.light.png", changed, "finished", {
      ...options,
      lastTry: false,
    }, folders);
    assertEquals(early.written, undefined);
    assertEquals(retriesPicture(early), true);
    const last = await keepPicture("a--one.light.png", changed, "finished", {
      ...options,
      lastTry: true,
    }, folders);
    assertEquals(last.written, true);
    assertEquals(await Deno.readFile(new URL("a--one.light.png", folders.baselines)), changed);
    // A first baseline is written at once: there is nothing for a later try to match.
    const first = await keepPicture("b--two.light.png", changed, "finished", {
      ...options,
      lastTry: false,
    }, folders);
    assertEquals(first.written, true);
  });
});
