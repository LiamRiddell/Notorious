import { assert, assertEquals, assertFalse } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { denoPlugin } from "@deno/esbuild-plugin";
import * as esbuild from "esbuild";
import { ANCHOR_ATTRIBUTE, anchorOf } from "../anchorPlace.ts";
import { anchoredOptions, anchorPlugin } from "../anchorPlugin.ts";

const ROOT = fromFileUrl(new URL("../../../", import.meta.url));
const FIXTURE = join(ROOT, "tools", "devLive", "tests", "anchorFixture.tsx");

/**
 * Bundles the fixture, with the anchors or without, and returns the markup it renders.
 */
async function render(anchors: boolean): Promise<string> {
  // The same fixture is bundled the way the dev page is, then run so its markup can be read.
  const folder = await Deno.makeTempDir({ prefix: "devlive-anchor-" });
  try {
    const outfile = join(folder, "out.mjs");
    await esbuild.build({
      plugins: [
        ...(anchors ? [anchorPlugin()] : []),
        denoPlugin({ configPath: join(ROOT, "deno.json"), preserveJsx: anchors }),
      ],
      entryPoints: [FIXTURE],
      bundle: true,
      format: "esm",
      platform: "node",
      outfile,
      ...(anchors ? anchoredOptions(ROOT) : { jsx: "automatic", jsxImportSource: "react" }),
      logLevel: "silent",
    });
    const loaded: unknown = await import(`file:///${outfile.replaceAll("\\", "/")}`);
    const markup = Reflect.get(Object(loaded), "markup");
    assert(typeof markup === "string");
    return markup;
  } finally {
    await esbuild.stop();
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test("anchor build: host elements carry a repository-relative file, line and column; components none", async () => {
  const markup = await render(true);
  assertEquals(markup.match(/data-nv-src="/g)?.length, 2);
  assert(
    /<section data-nv-src="tools\/devLive\/tests\/anchorFixture\.tsx:\d+:\d+">/.test(markup),
    markup,
  );
  assert(
    /<button [^>]*data-nv-src="tools\/devLive\/tests\/anchorFixture\.tsx:\d+:\d+"/.test(markup),
  );
});

Deno.test("anchor build: the plain build, which every shipped build is, has no anchor at all", async () => {
  const markup = await render(false);
  assertFalse(markup.includes(ANCHOR_ATTRIBUTE));
  assertEquals(markup, '<section><button type="button">Go</button></section>');
});

Deno.test("anchorOf: only the repository's own files are anchored, hostile places are refused", () => {
  assertEquals(
    anchorOf({ fileName: "tools/a/b.tsx", lineNumber: 4, columnNumber: 7 }),
    "tools/a/b.tsx:4:7",
  );
  assertEquals(anchorOf({ fileName: "tools\\a\\b.tsx", lineNumber: 1 }), "tools/a/b.tsx:1:0");
  assertEquals(
    anchorOf({ fileName: "./apps/x.tsx", lineNumber: 2, columnNumber: 1 }),
    "apps/x.tsx:2:1",
  );
  assertEquals(anchorOf({ fileName: "node_modules/react/index.js", lineNumber: 1 }), null);
  assertEquals(anchorOf({ fileName: "packages/a/node_modules/b.js", lineNumber: 1 }), null);
  assertEquals(anchorOf({ fileName: "/etc/passwd", lineNumber: 1 }), null);
  assertEquals(anchorOf({ fileName: "../outside/x.tsx", lineNumber: 1 }), null);
  assertEquals(anchorOf({ fileName: `tools/${"a".repeat(400)}.tsx`, lineNumber: 1 }), null);
  assertEquals(anchorOf({ fileName: "tools/a.tsx", lineNumber: "1" }), null);
  // A line or a column that is not a whole number from zero up is refused.
  for (const number of [Number.NaN, -1, 1.5, Infinity, 100_000_000]) {
    assertEquals(anchorOf({ fileName: "tools/a.tsx", lineNumber: number, columnNumber: 1 }), null);
    assertEquals(anchorOf({ fileName: "tools/a.tsx", lineNumber: 1, columnNumber: number }), null);
  }
  // Look-alike characters, a current-folder step and an empty step are refused like a parent step.
  for (const file of ["tools/\uFF41.tsx", "tools/\u0430.tsx", "tools/./a.tsx", "tools//a.tsx"]) {
    assertEquals(anchorOf({ fileName: file, lineNumber: 1, columnNumber: 1 }), null, file);
  }
  assertEquals(anchorOf(null), null);
  assertEquals(anchorOf("tools/a.tsx"), null);
});

/**
 * Bundles the fixture with the anchors and answers the markup of each shape.
 */
async function shapesOf(): Promise<Record<string, string>> {
  // The fixture is bundled the way the dev page is, run, and each shape's markup is read back.
  const folder = await Deno.makeTempDir({ prefix: "devlive-anchor-shapes-" });
  try {
    const outfile = join(folder, "out.mjs");
    await esbuild.build({
      plugins: [
        anchorPlugin(),
        denoPlugin({ configPath: join(ROOT, "deno.json"), preserveJsx: true }),
      ],
      entryPoints: [FIXTURE],
      bundle: true,
      format: "esm",
      platform: "node",
      outfile,
      ...anchoredOptions(ROOT),
      logLevel: "silent",
    });
    const loaded: unknown = await import(`file:///${outfile.replaceAll("\\", "/")}`);
    const shapes = Reflect.get(Object(loaded), "shapes");
    assert(typeof shapes === "object" && shapes !== null);
    const answer: Record<string, string> = {};
    for (const [name, value] of Object.entries(shapes)) {
      assert(typeof value === "string");
      answer[name] = value;
    }
    return answer;
  } finally {
    await esbuild.stop();
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * The places written into a markup, in order.
 */
function placesOf(markup: string): string[] {
  return [...markup.matchAll(/data-nv-src="([^"]+)"/g)].map((found) => found[1] ?? "");
}

Deno.test("anchor build: fragments, spread props, memo and forwardRef, a reordered list and a component in another file", async () => {
  const shapes = await shapesOf();
  // A fragment draws no element, so only the spans carry a place, each its own.
  const fragment = placesOf(shapes["fragments"] ?? "");
  assertEquals(fragment.length, 2);
  assertEquals(new Set(fragment).size, 2);
  // Spread props: the place is added beside them, and a place the author wrote is kept.
  assertEquals(placesOf(shapes["spread"] ?? "").length, 1);
  assert((shapes["spread"] ?? "").includes('id="s"'));
  assertEquals(placesOf(shapes["spreadOwn"] ?? ""), ["tools/own.tsx:1:1"]);
  // memo and forwardRef wrap a component and add no element: the inner element anchors to where
  // it is written, inside the wrapped component.
  assertEquals(placesOf(shapes["wrapped"] ?? "").length, 1);
  assert(
    placesOf(shapes["wrapped"] ?? "")[0]?.startsWith("tools/devLive/tests/anchorFixture.tsx:"),
  );
  // A list names the JSX site, not the data item: every row has the same place whatever its
  // position, so a reorder moves the rows and leaves their places as they were.
  const forward = placesOf(shapes["listForward"] ?? "");
  const reordered = placesOf(shapes["listReordered"] ?? "");
  assertEquals(forward.length, 4);
  assertEquals(new Set(forward.slice(1)).size, 1);
  assertEquals(reordered, forward);
  assert(
    (shapes["listReordered"] ?? "").indexOf(">c<") < (shapes["listReordered"] ?? "").indexOf(">a<"),
  );
  // An element a component draws anchors to the component's own file, which for a kit component
  // is the kit file, not the file of the code that uses it.
  assertEquals(
    placesOf(shapes["kit"] ?? "")[0]?.split(":")[0],
    "tools/devLive/tests/anchorKit.tsx",
  );
});
