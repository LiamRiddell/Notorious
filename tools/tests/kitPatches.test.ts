import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { applyKitPatches, KIT_PATCHES, layerKitCss, PAGE_LAYER_ORDER } from "../kitPatches.ts";
import { kitStyleSheet } from "../kitStyles.ts";

const bundle = await Deno.readTextFile(
  new URL("../../packages/ui/src/kit/bundle.js", import.meta.url),
);

/**
 * The kit's types, which a patch may amend too (a flyout section's columns, #1800).
 */
const types = await Deno.readTextFile(
  new URL("../../packages/ui/src/kit/index.d.ts", import.meta.url),
);

/**
 * The patches to the bundle's code, which the tests below undo and apply again.
 */
const CODE_PATCHES = KIT_PATCHES.filter((patch) => patch.file === "bundle.js");

Deno.test("kit patches: the synced bundle carries every recorded patch, once", () => {
  for (const patch of CODE_PATCHES) {
    assertEquals(bundle.split(patch.replace).length - 1, 1, patch.name);
  }
  for (
    const patch of KIT_PATCHES.filter((each) => each.file === "index.d.ts")
  ) {
    assertEquals(types.split(patch.replace).length - 1, 1, patch.name);
  }
  // The read a later sync must never lose (ADR-0420).
  assertStringIncludes(bundle, "window.NuiIconSet");
  assertStringIncludes(bundle, "nuiIconViewBox(props.name, px)");
  assertStringIncludes(bundle, "px = Math.round(px);");
  assert(!bundle.includes("viewBox: d ? '0 -960 960 960' : '0 0 24 24',"));
});

Deno.test("kit patches: applying them to a patched bundle changes nothing", () => {
  assertEquals(applyKitPatches("bundle.js", bundle), bundle);
});

Deno.test("kit patches: a freshly synced bundle is patched, and patched once", () => {
  // Undo each patch, as a new build from the design system would arrive.
  let fresh = bundle;
  for (const patch of [...CODE_PATCHES].reverse()) {
    fresh = fresh.replace(patch.replace, () => patch.find);
  }
  assert(!fresh.includes("window.NuiIconSet"));
  const patched = applyKitPatches("bundle.js", fresh);
  assertEquals(patched, bundle);
  assertEquals(applyKitPatches("bundle.js", patched), bundle);
});

Deno.test("kit patches: hostile: a build that moved the code fails the sync by name", () => {
  // A build where a passage is gone, or appears twice, is refused rather than shipped unpatched.
  let fresh = bundle;
  for (const patch of [...CODE_PATCHES].reverse()) {
    fresh = fresh.replace(patch.replace, () => patch.find);
  }
  const first = CODE_PATCHES[0];
  assert(first !== undefined, "a patch is recorded");
  assertThrows(
    () => applyKitPatches("bundle.js", fresh.replace(first.find, "")),
    Error,
    `kit patch "${first.name}" found its passage 0 times`,
  );
  assertThrows(
    () => applyKitPatches("bundle.js", fresh + first.find),
    Error,
    "found its passage 2 times",
  );
  assertThrows(() => applyKitPatches("bundle.js", ""), Error);
});

const sheet = await Deno.readTextFile(
  new URL("../../packages/ui/src/kit/bundle.css", import.meta.url),
);

Deno.test("kit patches: the kit's sheet sits in @layer kit, with its imports and registrations above it (#2026)", () => {
  const lines = sheet.split("\n");
  const open = lines.indexOf("@layer kit {");
  assert(open > 0, "the sheet opens its layer");
  for (const line of lines.slice(0, open)) {
    assert(/^@(import|property)\b/.test(line), line);
  }
  assert(sheet.endsWith("\n}\n"), "the layer closes at the end of the sheet");
  assertEquals(lines.filter((line) => line === "@layer kit {").length, 1);
  assertEquals(applyKitPatches("bundle.css", sheet), sheet);
});

Deno.test("kit patches: layerKitCss wraps a sheet once and keeps what must stay at the top", () => {
  const raw = '@import url("a.css");\n.a { color: red; }\n@property --b { syntax: "<length>"; }\n';
  const layered = layerKitCss(raw);
  assertEquals(
    layered,
    '@import url("a.css");\n@property --b { syntax: "<length>"; }\n@layer kit {\n.a { color: red; }\n}\n',
  );
  assertEquals(layerKitCss(layered), layered);
  assertEquals(layerKitCss(""), "@layer kit {\n\n}\n");
  // A rule that merely names the layer in its text is not taken for the layer's opening line.
  assertStringIncludes(
    layerKitCss("/* @layer kit { */\n.a {}\n"),
    "@layer kit {\n/* @layer kit { */",
  );
});

Deno.test("kit patches: hostile: an @property over several lines is refused, never split", () => {
  assertThrows(
    () => layerKitCss('@property --b {\n  syntax: "<length>";\n}\n.a {}\n'),
    Error,
    "@property over several lines",
  );
});

Deno.test("kit patches: the page's layers put the kit between Tailwind's reset and its utilities", async () => {
  const order = PAGE_LAYER_ORDER.replace(/^@layer |;$/g, "").split(", ");
  assertEquals(order, [
    "properties",
    "theme",
    "base",
    "kit",
    "components",
    "utilities",
  ]);
  // Every sheet the page carries starts with the order, so no layer is ever met before it.
  const styles = await kitStyleSheet([]);
  assert(styles.startsWith(`${PAGE_LAYER_ORDER}\n`));
  assert(!styles.includes("@import"), "the web font import is taken out");
});

Deno.test("kit patches: the sidebar's sliding ground observes the content node that is there now", () => {
  // A group whose list empties and fills again draws a new content node; the observers follow it
  // through state, so the ground is measured again when that node is resized (a change of text
  // size or of the base spacing step), never left at the size of the first node.
  const patch = KIT_PATCHES.find((candidate) =>
    candidate.name === "the sidebar group's sliding ground, measured"
  );
  assert(patch !== undefined);
  assertStringIncludes(patch.replace, "var node = holder[0];");
  assertStringIncludes(patch.replace, "}, [measure, holder[0]]);");
  assertStringIncludes(patch.replace, "return { root: attach, box: box };");
  assert(
    !patch.replace.includes(
      "var node = root.current;\n      if (!node || typeof ResizeObserver",
    ),
  );
});
