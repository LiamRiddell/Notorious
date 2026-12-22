/// <reference lib="dom" />
/**
 * @module
 * The Storybook configuration, harness and scripts read what they are handed by checking it,
 * never by claiming a shape: Vite's options, a loaded package, a build's story index, a file's
 * extension, a published harness, a block to add, the pixels of a picture, a run of frame
 * times, a budget and a PNG's rows. Each is tried
 * with ordinary, boundary and hostile values.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { optionsObject, withAliases } from "../configuration/viteOptions.ts";
import { applyCommand, type CommandDraft } from "../harness/fakeBoard/commandDraft.ts";
import { HARNESS_MARKER, HARNESS_PROPERTY, readHarness } from "../harness/harnessState.ts";
import { budgetOf, frameStatistics, percentile } from "../scripts/frameStatistics.ts";
import { compareImages } from "../scripts/imageComparison.ts";
import {
  isPlaywrightProvider,
  isStorybookVitestPlugin,
  isVitestNode,
} from "../scripts/interactionTests.ts";
import { ownBuffer, PngError, unfilterRow } from "../scripts/pngDecoder.ts";
import { contentTypeOf } from "../scripts/staticServer.ts";
import { isStoryId, storyIds } from "../scripts/storyPages.ts";
import {
  fallbackWhenTimedOut,
  hasFunctions,
  isPlaywrightModule,
  isPlaywrightTimeout,
  StorybookPackageError,
} from "../scripts/storybookPackages.ts";

const ALIAS = {
  find: /^react$/,
  replacement: "/repository/node_modules/react",
};

Deno.test("vite options: ours come first, whichever alias shape Storybook used", () => {
  const listed = withAliases({
    alias: [{ find: "a", replacement: "b" }],
    dedupe: ["react"],
  }, [
    ALIAS,
  ]);
  assertEquals(listed, {
    alias: [ALIAS, { find: "a", replacement: "b" }],
    dedupe: ["react"],
  });
  const named = withAliases({ alias: { "@": "/src" } }, [ALIAS]);
  assertEquals(named, { alias: [ALIAS, { find: "@", replacement: "/src" }] });
  assertEquals(withAliases(undefined, [ALIAS]), { alias: [ALIAS] });
  assertEquals(withAliases({}, []), { alias: [] });
});

Deno.test("vite options: hostile: anything that is not options is no options", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      const options = optionsObject(value);
      assert(typeof options === "object" && options !== null, typeof value);
      if (typeof value !== "object" || value === null) {
        assertEquals(Object.keys(options), []);
      }
      // An alias field that is neither shape adds nothing of Storybook's.
      assertEquals(withAliases({ alias: value }, [ALIAS])["alias"], [
        ALIAS,
        ...(Array.isArray(value) ? value : []),
        ...(typeof value === "object" && value !== null && !Array.isArray(value)
          ? Object.entries(value).map(([find, replacement]) => ({
            find,
            replacement,
          }))
          : []),
      ]);
    }
    for (const word of PROTOTYPE_WORDS) {
      const resolve = JSON.parse(`{"${word}": {"alias": "x"}, "alias": []}`);
      const merged = withAliases(resolve, [ALIAS]);
      assertEquals(merged["alias"], [ALIAS], word);
      assert(Object.hasOwn(merged, word), word);
    }
  });
});

Deno.test("packages: a module is used only when it exports the functions the scripts call", () => {
  assert(isPlaywrightModule({ chromium: { launch: () => {} } }));
  assertFalse(isPlaywrightModule({ chromium: { launch: "edge" } }));
  assertFalse(isPlaywrightModule({ chromium: null }));
  assertFalse(isPlaywrightModule({ launch: () => {} }));
  assert(isVitestNode({ startVitest: () => {} }));
  assertFalse(isVitestNode({ startVitest: 1 }));
  assert(isStorybookVitestPlugin({ storybookTest: () => Promise.resolve([]) }));
  assertFalse(isStorybookVitestPlugin({}));
  assert(isPlaywrightProvider({ playwright: () => ({}) }));
  assertFalse(isPlaywrightProvider({ default: { playwright: () => ({}) } }));
  assert(hasFunctions({}, []), "nothing asked for is always there");
  const error = new StorybookPackageError("playwright");
  assertEquals(
    error.message,
    "playwright does not export the functions the Storybook scripts use",
  );
  assertEquals(error.name, "StorybookPackageError");
});

Deno.test("packages: hostile: a value that is not a module, or throws, has no functions", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      assertFalse(isPlaywrightModule(value), typeof value);
      assertFalse(isVitestNode(value), typeof value);
    }
    // Inherited names are not exports a script calls, even though every object has them.
    for (const word of PROTOTYPE_WORDS) {
      assertFalse(hasFunctions({}, [`${word}.launch`]), word);
    }
    const throwing = new Proxy({}, {
      get: () => {
        throw new Error("no");
      },
    });
    assertFalse(hasFunctions(throwing, ["startVitest"]));
    assertFalse(hasFunctions({ chromium: throwing }, ["chromium.launch"]));
    assertFalse(hasFunctions({ a: { b: {} } }, ["a.b.c.d"]));
    // A function's own fields count, as a host binding or a callable export carries them.
    const callable = Object.assign(() => {}, { launch: () => {} });
    assert(hasFunctions({ chromium: callable }, ["chromium.launch"]));
    assert(hasFunctions(callable, ["launch"]));
  });
});

/**
 * An error shaped as Playwright's: an Error with the name its timeouts carry.
 */
function playwrightTimeout(): Error {
  const error = new Error("page.waitForFunction: Timeout 5000ms exceeded.");
  error.name = "TimeoutError";
  return error;
}

Deno.test("packages: a Playwright timeout answers the fallback; any other failure is thrown on", () => {
  assert(isPlaywrightTimeout(playwrightTimeout()));
  assertEquals(fallbackWhenTimedOut(playwrightTimeout(), "timed out"), "timed out");
  assertEquals(fallbackWhenTimedOut(playwrightTimeout(), undefined), undefined);
  // A page that crashed or a browser that went away is not a wait that ran out.
  const crashed = new Error("page.goto: Target crashed");
  assertFalse(isPlaywrightTimeout(crashed));
  assertThrows(() => fallbackWhenTimedOut(crashed, false), Error, "Target crashed");
  // Hostile: a thrown value that only names itself a timeout, without being an Error, is not one.
  for (const value of [...VALUE_EDGES, { name: "TimeoutError" }, "TimeoutError"]) {
    assertFalse(isPlaywrightTimeout(value), typeof value);
  }
});

Deno.test("story pages: hostile: an index's entries are read only when they are stories", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      assertEquals(storyIds(value), [], typeof value);
      assertEquals(storyIds({ entries: value }), [], typeof value);
      // Text that is a story id ("text" is one) is kept; nothing else is.
      const expected = isStoryId(value) ? [value] : [];
      const entries = { one: { type: "story", id: value } };
      assertEquals(storyIds({ entries }), expected);
    }
    for (const word of PROTOTYPE_WORDS) {
      const index = JSON.parse(
        `{"entries": {"${word}": {"type": "story", "id": "a--b"}}}`,
      );
      assertEquals(storyIds(index), ["a--b"], word);
      // A word that names an inherited field is read as text, kept only when it is an id.
      const named = storyIds({ entries: { one: { type: "story", id: word } } });
      assertEquals(named, isStoryId(word) ? [word] : [], word);
    }
  });
});

Deno.test("static server: hostile: an extension an object inherits is not a known type", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(contentTypeOf("index.HTML"), "text/html; charset=utf-8");
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(
        contentTypeOf(`file.${word}`),
        "application/octet-stream",
        word,
      );
      assertEquals(contentTypeOf(word), "application/octet-stream", word);
    }
    assertEquals(contentTypeOf(""), "application/octet-stream");
    assertEquals(contentTypeOf("."), "application/octet-stream");
  });
});

Deno.test("harness state: hostile: only a value with the marker is read as a harness", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const value of [...VALUE_EDGES, { marker: "other" }, {
        marker: undefined,
      }]
    ) {
      const target = { [HARNESS_PROPERTY]: value };
      assertEquals(readHarness(target), undefined, typeof value);
    }
    const marked = { marker: HARNESS_MARKER };
    assertEquals(readHarness({ [HARNESS_PROPERTY]: marked }), marked);
    // A harness the target only inherits was never published on it.
    const inherited = Object.create({ [HARNESS_PROPERTY]: marked });
    assertEquals(readHarness(inherited), undefined);
  });
});

/**
 * An empty draft for one command at a time.
 */
function emptyDraft(): CommandDraft {
  return {
    blocks: new Map(),
    connectors: new Map(),
    changedBlocks: new Set(),
    changedConnectors: new Set(),
  };
}

Deno.test("fake board: hostile: a block to add is read field by field", async () => {
  await expectPrototypeUntouched(() => {
    const block = {
      id: "01JB8Q00000000000000000NTE",
      kind: "note",
      x: 0,
      y: 0,
      w: 240,
      h: 160,
    };
    const add = (value: unknown, draft = emptyDraft()) =>
      applyCommand(draft, {
        command: "board.block.add",
        input: { block: value },
      });
    assertEquals(add(block), undefined);
    const notFields = VALUE_EDGES.filter((value) =>
      typeof value !== "number" && typeof value !== "string"
    );
    for (const name of ["id", "kind", "x", "y", "w", "h"]) {
      for (const value of notFields) {
        assert(
          add({ ...block, [name]: value }) !== undefined,
          `${name}: ${typeof value}`,
        );
      }
    }
    // A parent that is not a block's id is no parent; a title that is not text is no title.
    const draft = emptyDraft();
    assertEquals(
      add({ ...block, parent: 7, title: { toString: () => "x" } }, draft),
      undefined,
    );
    const made = draft.blocks.get(block.id);
    assertEquals([made?.parent, made?.title], [null, ""]);
    for (const word of PROTOTYPE_WORDS) {
      assert(add({ ...block, parent: word }) !== undefined, word);
    }
  });
});

Deno.test("image comparison: pictures of different lengths never compare pixel by pixel", () => {
  const four = { width: 1, height: 1, pixels: new Uint8Array([1, 2, 3, 4]) };
  assertEquals(compareImages(four, four).matches, true);
  const short = { width: 1, height: 1, pixels: new Uint8Array([1, 2, 3]) };
  assertEquals(compareImages(short, short).sameSize, false);
  const brighter = {
    width: 1,
    height: 1,
    pixels: new Uint8Array([255, 2, 3, 4]),
  };
  assertEquals(compareImages(four, brighter).differentPixels, 1);
});

Deno.test("frames: a run's ends and intervals are read where they are, never claimed", () => {
  assertEquals(percentile([4], 0.95), 4);
  assertEquals(percentile([1, 2, 3], -0), 1);
  assertEquals(percentile([1, 2, 3], Number.POSITIVE_INFINITY), 0);
  const two = frameStatistics([0, 20]);
  assertEquals([two?.frames, two?.durationMs, two?.longestFrameMs], [
    2,
    20,
    20,
  ]);
  assertEquals(two?.meanFps, 50);
  // A sparse list's holes are not times, and are skipped like any value that is not one.
  const sparse: unknown[] = [];
  sparse[0] = 0;
  sparse[5] = 10;
  sparse[9] = 20;
  assertEquals(frameStatistics(sparse)?.frames, 3);
  assertEquals(frameStatistics([5]), undefined);
  assertEquals(frameStatistics([]), undefined);
});

Deno.test("frames: hostile: budgets are read only from entries with the right fields", async () => {
  await expectPrototypeUntouched(() => {
    // A well-formed entry is read as it is.
    const budget = { id: "canvas.fps", limit: 60, kind: "min", unit: "fps" };
    assertEquals(budgetOf({ budgets: [budget] }, "canvas.fps"), {
      limit: 60,
      kind: "min",
      unit: "fps",
    });
    // Odd values, as the file or as an entry or its limit, give nothing or a finite limit only.
    for (const value of VALUE_EDGES) {
      assertEquals(budgetOf(value, "canvas.fps"), undefined, typeof value);
      assertEquals(
        budgetOf({ budgets: [value] }, "canvas.fps"),
        undefined,
        typeof value,
      );
      const odd = { ...budget, limit: value };
      const expected = typeof value === "number" && Number.isFinite(value) ? value : undefined;
      assertEquals(budgetOf({ budgets: [odd] }, "canvas.fps")?.limit, expected);
    }
    // Prototype names are not ids, and a key by that name in the file is not read.
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(budgetOf({ budgets: [budget] }, word), undefined, word);
      assertEquals(
        budgetOf(JSON.parse(`{"${word}": []}`), word),
        undefined,
        word,
      );
    }
  });
});

Deno.test("png: bytes reach a Blob over their own buffer, copied only from shared memory", () => {
  const whole = new Uint8Array([1, 2, 3, 4, 5]);
  const middle = whole.subarray(1, 4);
  const view = ownBuffer(middle);
  assertEquals([...view], [2, 3, 4]);
  assert(view.buffer === whole.buffer, "an ordinary buffer is not copied");
  const shared = new Uint8Array(new SharedArrayBuffer(3));
  shared.set([7, 8, 9]);
  const copied = ownBuffer(shared);
  assertEquals([...copied], [7, 8, 9]);
  assert(copied.buffer instanceof ArrayBuffer);
  assertEquals(ownBuffer(new Uint8Array()).length, 0);
});

Deno.test("png: hostile: a row above that is short reads as zeros, never as a hole", () => {
  for (const kind of [1, 2, 3, 4]) {
    const row = new Uint8Array([10, 20, 30, 40]);
    unfilterRow(kind, row, new Uint8Array(1), 1);
    assert(
      row.every((value) => Number.isInteger(value) && value >= 0 && value < 256),
      `${kind}`,
    );
  }
  // A step longer than the row has no left neighbor anywhere.
  const row = new Uint8Array([5, 6]);
  unfilterRow(1, row, new Uint8Array(2), 9);
  assertEquals([...row], [5, 6]);
  for (const kind of [5, -1, 255, Number.NaN]) {
    assertThrows(
      () => unfilterRow(kind, new Uint8Array([1]), new Uint8Array(1), 1),
      PngError,
    );
  }
  // An empty row has nothing to refuse.
  unfilterRow(9, new Uint8Array(), new Uint8Array(), 1);
});
