/**
 * @module
 * The app's own chrome is laid out with logical properties, so it mirrors when the page is
 * written right to left (ADR-0312, #1057): a start or end offset, margin, padding, border or text
 * alignment, never a physical left or right. Centering with `left-1/2` and a negative half
 * translation is symmetric and stays. The files below place things by canvas coordinates or draw a
 * shape that points at a physical side; the canvas keeps its own coordinates, so they stay
 * physical, and the guard fails for any other file that writes a physical side. A plugin package's
 * views are the app's chrome too (ADR-0364), so its sources are read with the app's, named from
 * the app's source folder (`../../plugin-comments/src/...`).
 */
import { assertEquals } from "@std/assert";

const SOURCE = new URL("../src/", import.meta.url);

/**
 * Files that may write a physical side, and why.
 */
const PHYSICAL_ALLOWED: Readonly<Record<string, string>> = {
  "../../plugin-comments/src/commentLayer.tsx":
    "pins sit at canvas points; their badges and tails are drawn on a physical corner",
  "edgeChips.tsx": "the arrow points at a physical edge of the screen at a computed angle",
  "kitCards/kitCard.tsx": "cards are moved to canvas points from the top left corner",
  "kitCards/kitCards.tsx": "cards are moved to canvas points from the top left corner",
  "peekCard.tsx": "the preview is moved to a canvas point from the top left corner",
  "peerCursors.tsx": "cursors sit at canvas points",
};

/**
 * Tailwind utilities that name a physical side. `left-1/2` (centering) is allowed.
 */
const PHYSICAL =
  /(?<![\w-])(?:[a-z-]+:)*-?(?:(?:ml|mr|pl|pr|scroll-ml|scroll-mr)-[\w.[\]]+|(?:left|right)-(?!1\/2(?![\w/]))[\w.[\]/]+|border-[lr](?:-[\w[\]]+)?|rounded-(?:l|r|tl|tr|bl|br)(?:-[\w[\]]+)?|text-left|text-right|float-left|float-right)(?![\w-])/g;

/**
 * Words that look like a physical class and are not one.
 */
const NOT_CLASSES = /right-click|left-aligned|right-angled|right-to-left|left-to-right/;

async function sources(folder: URL, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) {
      out.push(...await sources(new URL(`${entry.name}/`, folder), `${prefix}${entry.name}/`));
    } else if (/\.tsx$/.test(entry.name)) out.push(`${prefix}${entry.name}`);
  }
  return out.sort();
}

/**
 * The physical classes a source writes.
 */
export function physicalClasses(source: string): string[] {
  return [...source.matchAll(PHYSICAL)].map((found) => found[0]).filter((text) =>
    !NOT_CLASSES.test(text)
  );
}

Deno.test("logical properties: the guard sees a physical side and passes a logical one", () => {
  assertEquals(physicalClasses(`className="ml-2 pr-1 text-left"`), ["ml-2", "pr-1", "text-left"]);
  assertEquals(physicalClasses(`className="absolute left-0 hover:right-3"`), [
    "left-0",
    "hover:right-3",
  ]);
  assertEquals(physicalClasses(`className="ms-2 pe-1 text-start start-0 end-3 inset-x-0"`), []);
  assertEquals(physicalClasses(`className="left-1/2 -translate-x-1/2"`), []);
  assertEquals(physicalClasses(`"Press right-click"`), []);
});

/**
 * The sources of every plugin package, named from the app's source folder.
 */
async function pluginSources(): Promise<string[]> {
  const packages = new URL("../../", SOURCE);
  const out: string[] = [];
  for await (const entry of Deno.readDir(packages)) {
    if (!entry.isDirectory || !entry.name.startsWith("plugin-")) continue;
    const folder = new URL(`${entry.name}/src/`, packages);
    out.push(...await sources(folder, `../../${entry.name}/src/`));
  }
  return out.sort();
}

Deno.test("logical properties: the app's chrome writes no physical side", async () => {
  const found: string[] = [];
  for (const file of [...await sources(SOURCE), ...await pluginSources()]) {
    if (Object.hasOwn(PHYSICAL_ALLOWED, file)) continue;
    const physical = physicalClasses(await Deno.readTextFile(new URL(file, SOURCE)));
    if (physical.length > 0) found.push(`${file}: ${[...new Set(physical)].join(" ")}`);
  }
  assertEquals(found, []);
});

Deno.test("logical properties: every allowed file still writes a physical side", async () => {
  for (const file of Object.keys(PHYSICAL_ALLOWED)) {
    const text = await Deno.readTextFile(new URL(file, SOURCE));
    assertEquals(physicalClasses(text).length > 0, true, `${file} no longer needs its entry`);
  }
});
