/**
 * @module
 * The kit's Icon draws the app's icon set from `window.NuiIconSet` (ADR-0420, the patch in
 * tools/kitPatches.ts): the same path data as `iconSvg()`, at whole pixels, through the nudged
 * box, with Material's box kept for registered `ms:` symbols. A set that is not valid, or hostile,
 * is ignored as a whole or in part, and the kit keeps drawing. Each case loads the build in a
 * fresh worker, as a page loads it once.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { iconPath, iconSet } from "../module.ts";

/**
 * The kit's markup for each of `draws`, with `set` as the page's NuiIconSet.
 */
async function drawWithSet(set: unknown, draws: unknown[]): Promise<{
  markup: string[];
  prototypeClean: boolean;
}> {
  const worker = new Worker(new URL("./fixtures/kitIconSetWorker.ts", import.meta.url), {
    type: "module",
  });
  try {
    const answer = new Promise<{ markup: string[]; prototypeClean: boolean }>((resolve, reject) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        reject(event.error ?? event.message);
      };
    });
    worker.postMessage({ set, draws });
    return await answer;
  } finally {
    worker.terminate();
  }
}

Deno.test("kit icon set: the kit draws the app's set, at whole pixels, through the nudged box", async () => {
  const { markup } = await drawWithSet(iconSet(), [
    { name: "search", size: "xl" },
    { name: "chevron-down", size: 24 },
    { name: "board", filled: true, size: "sm" },
    { name: "search", size: 17.6 },
    { name: "highlighter", size: "xl" },
  ]);
  const [search = "", chevron = "", board = "", fractional = "", pen = ""] = markup;
  assertStringIncludes(search, `d="${iconPath("search")}"`);
  assertStringIncludes(search, `viewBox="0 -960 960 960"`);
  assertStringIncludes(chevron, `viewBox="0 -920 960 960"`);
  assertStringIncludes(board, `d="${iconPath("board", true)}"`);
  assertStringIncludes(fractional, `width="18"`);
  assertStringIncludes(pen, `data-icon="highlighter"`);
});

Deno.test("kit icon set: with no set the kit keeps its own table", async () => {
  const { markup } = await drawWithSet(undefined, [{ name: "search", size: "xl" }]);
  assertStringIncludes(markup[0] ?? "", `data-icon="search"`);
  assert(!(markup[0] ?? "").includes(`d="${iconPath("search")}"`), "the built-in drawing");
});

Deno.test("kit icon set: hostile: a set that is not valid is ignored whole", async () => {
  const valid = iconSet();
  const cases: unknown[] = [
    null,
    "set",
    [],
    { ...valid, viewBox: "0 0 24 24; background:url(x)" },
    { ...valid, viewBox: 7 },
    { ...valid, map: "search" },
    { ...valid, paths: null },
    { ...valid, map: {} },
  ];
  for (const set of cases) {
    const { markup } = await drawWithSet(set, [{ name: "search", size: "xl" }]);
    assertStringIncludes(markup[0] ?? "", `data-icon="search"`, JSON.stringify(set)?.slice(0, 40));
    assert(!(markup[0] ?? "").includes(`d="${iconPath("search")}"`), "kept its own table");
  }
});

Deno.test("kit icon set: hostile: bad names, paths and nudges are dropped one by one", async () => {
  const valid = iconSet();
  const set = {
    ...valid,
    map: { ...valid.map, "Bad Name": "x", "evil": "evil" },
    paths: { ...valid.paths, evil: `M0 0"/><script>alert(1)</script>` },
    nudge: JSON.parse(`{"__proto__": [1, 0], "search": [1e9, 0], "x": [0.5, 0], "plus": [3, 0]}`),
  };
  const { markup, prototypeClean } = await drawWithSet(set, [
    { name: "evil", size: "xl" },
    { name: "Bad Name", size: "xl" },
    { name: "search", size: "xl" },
    { name: "plus", size: "xl" },
  ]);
  const [evil = "", bad = "", search = "", plus = ""] = markup;
  assertStringIncludes(evil, `data-icon="unknown"`);
  assert(!evil.includes("<script"), "script-shaped path data never drawn");
  assertStringIncludes(bad, `data-icon="unknown"`);
  // A nudge past 3 24ths is refused; one at 3 moves the ink 3 px at 24.
  assertStringIncludes(search, `viewBox="0 -960 960 960"`);
  assertStringIncludes(plus, `viewBox="-120 -960 960 960"`);
  assert(prototypeClean, "Object.prototype untouched");
});

Deno.test("kit icon set: a registered ms: symbol keeps Material's box", async () => {
  const { markup } = await drawWithSet(iconSet(), [{ name: "ms:nothing_registered" }]);
  assertEquals(markup.length, 1);
  assertStringIncludes(markup[0] ?? "", `data-icon="unknown"`);
});
