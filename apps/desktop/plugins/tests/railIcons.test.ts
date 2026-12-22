/**
 * @module
 * No icon the composed page names draws the kit's dashed "unknown" square (#1836, ADR-0420):
 * every rail slot's face for every tool and every last choice, every flyout row, and every icon
 * name written in a package's source (toolbar cells, menu rows, tool variants), each resolved the
 * way the kit resolves it: a name in the icon set, a registered `ms:` symbol, or a `glyph:`
 * drawing the kit's flyout draws, which the rail's face turns into a kit icon.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { composePage } from "@notorious/app/page";
import { flyoutSections, railFaceIcon, type RailSlot, railSlots, railTools } from "@notorious/app";
import { hasIcon } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

/**
 * The drawings the kit's flyout draws itself for a `glyph:` name.
 */
const FLYOUT_GLYPHS =
  /^glyph:(line|arrow|elbow|block-arrow|rectangle|rounded|oval|rhombus|triangle|divider|frame-[a-z0-9-]+)$/;

/**
 * Values written as `icon: "..."` that are not icon names: the kit's SidebarItem sentinel for no
 * icon, and the base library's button size class.
 */
const NOT_ICONS: ReadonlySet<string> = new Set(["none", "size-9"]);

/**
 * True for a value written as `icon:` that is a color, not an icon name (a name label's ink).
 */
const isColorValue = (value: string): boolean => value.startsWith("var(");

/**
 * True when the kit draws `icon` as something other than its dashed square.
 */
function drawable(icon: string, inFlyout: boolean): boolean {
  if (inFlyout && FLYOUT_GLYPHS.test(icon)) return true;
  return Nui.Icon.has(icon);
}

composePage(PAGE_PLUGIN_PACKAGES);

/**
 * Each face a slot shows, for every tool it lights and every last choice, that the kit cannot
 * draw, named for the failure.
 */
function unknownFaces(slot: RailSlot): string[] {
  const unknown: string[] = [];
  const choices = [undefined, ...slot.variants.map((variant) => variant.id)];
  for (const tool of slot.tools) {
    for (const choice of choices) {
      const chosen: Record<string, string> = choice === undefined ? {} : { [slot.id]: choice };
      const face = railTools([slot], tool, chosen)[0];
      if (face !== undefined && !drawable(face.icon, false)) {
        unknown.push(`${slot.id}/${tool}/${choice ?? "-"}: ${face.icon}`);
      }
    }
  }
  return unknown;
}

Deno.test("rail icons: every slot's face, for every tool and every last choice, is a real glyph", () => {
  const slots = railSlots();
  assert(slots.length > 5, "the composed page has its slots");
  assertEquals(slots.flatMap(unknownFaces), []);
});

Deno.test("rail icons: every flyout row draws a glyph the kit knows", () => {
  const unknown: string[] = [];
  for (const slot of railSlots()) {
    for (const section of flyoutSections(slot)) {
      for (const item of section.items) {
        // A plain string is a rule between rows, which draws no icon.
        if (typeof item === "string") continue;
        // Bulk mode is the one row that names no icon: in the two column sticky flyout its label
        // needs the room an icon would take (#2315).
        if (slot.id === "sticky" && item.id === "bulk:open" && item.icon === undefined) continue;
        if (!drawable(item.icon ?? "", true)) unknown.push(`${slot.id}/${item.id}: ${item.icon}`);
      }
    }
  }
  assertEquals(unknown, []);
});

Deno.test("rail icons: the Shapes face on Rectangle and the Pen's rows are real (#1836)", () => {
  assertEquals(railFaceIcon("glyph:rectangle"), "rectangle");
  assertEquals(railFaceIcon("glyph:frame-a4"), "frame");
  assertEquals(railFaceIcon("glyph:unheard-of"), "square");
  assertEquals(railFaceIcon("pen-line"), "pen-line");
  for (
    const name of ["rectangle", "highlighter", "eraser", "eraser-part", "lasso", "wand-sparkles"]
  ) {
    assert(hasIcon(name), name);
  }
  const shape = railSlots().find((slot) => slot.id === "shape");
  assert(shape !== undefined, "the Shapes slot");
  const face = railTools([shape], "shape", { shape: "rectangle" })[0];
  assertEquals(face?.icon, "rectangle");
});

/**
 * Every icon name written as a string literal in a package's shipped source: `icon: "name"`.
 */
async function writtenIconNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for await (const file of sourceFiles(new URL("../../../../packages/", import.meta.url))) {
    const text = await Deno.readTextFile(file);
    for (const match of text.matchAll(/\bicon: "([^"]+)"/g)) {
      const name = match[1] ?? "";
      if (!names.has(name)) names.set(name, file.pathname.replace(/^.*\/packages\//, ""));
    }
  }
  return names;
}

/**
 * Every shipped TypeScript file under `folder`: tests, stories and the kit's build left out.
 */
async function* sourceFiles(folder: URL): AsyncGenerator<URL> {
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory && !["tests", "stories", "kit", "node_modules"].includes(entry.name)) {
      yield* sourceFiles(new URL(`${entry.name}/`, folder));
    } else if (entry.isFile && /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      yield new URL(entry.name, folder);
    }
  }
}

Deno.test("rail icons: every icon name written in a package's source is one the kit draws", async () => {
  const unknown: string[] = [];
  for (const [name, file] of await writtenIconNames()) {
    if (!NOT_ICONS.has(name) && !isColorValue(name) && !drawable(name, true)) {
      unknown.push(`${name} (${file})`);
    }
  }
  assertEquals(unknown, []);
});
