/**
 * @module
 * The app's chrome takes its widths, heights and layers from the kit's tokens (density.md
 * section 1 rule 1, #1181, #1348). The refusal of a number written where a token belongs, a size,
 * a layer, a breakpoint or a grid track, moved to the `token-scale` style rule (#1748, ADR-0506),
 * which also refuses the rest of Tailwind's scale. What stays here is what a lint cannot say: a
 * token a class names must be one the kit declares, the layers keep their order, and the places
 * of the window's edges, the link field and the choice grid follow the tokens. A plugin package's
 * views are the app's chrome too (ADR-0364), so its sources are read with the app's.
 */
import { assert, assertEquals } from "@std/assert";
import { TITLE_BAR_CSS, Z_TOKENS } from "@notorious/ui";
import { fieldPlace } from "../src/linkField.tsx";
import { gridColumns } from "../src/choiceGrid.tsx";
import { EDGES } from "../src/titleBar.tsx";

const SOURCE = new URL("../src/", import.meta.url);
const TOKENS_CSS = new URL("../../ui/tokens/tokens.css", import.meta.url);
/**
 * The kit's own sheet, which declares each type style's size and line height
 * (`--text-small-line`) from the kit's tokens.
 */
const KIT_CSS = new URL("../../ui/src/kit/bundle.css", import.meta.url);

/**
 * A size or layer class that reads a variable: `w-[var(--menu-width)]`,
 * `z-[calc(var(--z-popover)+1)]`. The first group is the variable's name.
 */
const TOKEN_CLASS =
  /(?<![\w@-])(?:(?:min-|max-)?(?:w|h|size|basis)|z)-\[(?:calc\()?var\(--([a-z0-9]+(?:-[a-z0-9]+)*)\)/g;

/**
 * The tokens a source's size and layer classes read, each once, in order.
 */
export function tokensRead(source: string): string[] {
  return [...new Set([...source.matchAll(TOKEN_CLASS)].map((found) => found[1] ?? ""))];
}

async function sources(folder: URL, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) {
      out.push(...await sources(new URL(`${entry.name}/`, folder), `${prefix}${entry.name}/`));
    } else if (/\.tsx?$/.test(entry.name)) out.push(`${prefix}${entry.name}`);
  }
  return out.sort();
}

/**
 * The app's sources and every plugin package's, named from the app's source folder.
 */
async function chromeSources(): Promise<string[]> {
  const packages = new URL("../../", SOURCE);
  const out = await sources(SOURCE);
  for await (const entry of Deno.readDir(packages)) {
    if (!entry.isDirectory || !entry.name.startsWith("plugin-")) continue;
    out.push(...await sources(new URL(`${entry.name}/src/`, packages), `../../${entry.name}/src/`));
  }
  return out.sort();
}

Deno.test("layout tokens: the guard reads the token a class names", () => {
  assertEquals(
    tokensRead(
      `"w-[var(--menu-width)] max-h-[var(--comment-card-max-height)] z-[calc(var(--z-canvas)+1)]"`,
    ),
    ["menu-width", "comment-card-max-height", "z-canvas"],
  );
  // A class inside a longer word, a color, a radius and a padding are not sizes or layers.
  assertEquals(tokensRead(`"tw-[var(--a)] bg-[var(--card)] rounded-[var(--radius-xl)]"`), []);
  assertEquals(tokensRead(`"p-[var(--space-2)] w-[calc(100%-2*var(--space-2))]"`), []);
  // A name that is not a plain token name is not read as one.
  assertEquals(tokensRead(`"w-[var(--__proto__)] w-[var(--Menu-Width)] w-[var(--)]"`), []);
});

Deno.test("layout tokens: every size and layer token a class names is one the kit declares", async () => {
  // A misspelled token draws nothing at all, so a panel with a typo in its width would collapse.
  // The tokens are the token sheet's and the kit sheet's, both of which the page loads.
  const sheets = await Promise.all([TOKENS_CSS, KIT_CSS].map((url) => Deno.readTextFile(url)));
  const declared = new Set(
    sheets.flatMap((sheet) =>
      [...sheet.matchAll(/^\s*--([a-z0-9-]+):/gm)].map((found) => found[1])
    ),
  );
  const unknown: string[] = [];
  for (const file of await chromeSources()) {
    const names = tokensRead(await Deno.readTextFile(new URL(file, SOURCE)));
    const missing = names.filter((name) => !declared.has(name));
    if (missing.length > 0) unknown.push(`${file}: ${missing.join(" ")}`);
  }
  assertEquals(unknown, []);
  assert(declared.has("z-raised") && declared.has("z-window-edge"));
  assert(declared.has("text-small-line"), "the kit's type lines are read");
  assert(!declared.has("text-smal-line"), "a misspelled one is still unknown");
});

Deno.test("layout tokens: the layers keep their order, and the window's edges are the top one", () => {
  const layers = [
    Z_TOKENS["z-canvas"],
    Z_TOKENS["z-float"],
    Z_TOKENS["z-panel"],
    Z_TOKENS["z-raised"],
    Z_TOKENS["z-popover"],
    Z_TOKENS["z-overlay"],
    Z_TOKENS["z-toast"],
  ];
  // z-raised sits between the panels and the menus, where the board's raised chrome was at 30.
  assertEquals(layers, [0, 10, 20, 30, 40, 50, 60]);
  // The resize edges sit over every other layer, at the highest a browser stacks.
  assertEquals(Z_TOKENS["z-window-edge"], 2_147_483_647);
  for (const [name, value] of Object.entries(Z_TOKENS)) {
    if (name !== "z-window-edge") assert(value < Z_TOKENS["z-window-edge"], name);
  }
  // The static title bar's edges, drawn before the page's own, read the same token.
  assert(TITLE_BAR_CSS.includes("z-index: var(--z-window-edge)"));
  assert(!/z-index:\s*\d/.test(TITLE_BAR_CSS));
});

Deno.test("layout tokens: the Link to field sits space-2 above the toolbar, inside the window", () => {
  // control-sm (32) inside space-2 (8) padding is 48 high, and it sits 8 above the toolbar.
  assertEquals(fieldPlace({ left: 200, top: 500 }), { left: 200, top: 444 });
  // At the window's start and top edges it stops space-2 inside them.
  assertEquals(fieldPlace({ left: -40, top: 20 }), { left: 8, top: 8 });
  assertEquals(fieldPlace({ left: 8, top: 64 }), { left: 8, top: 8 });
  // With no toolbar on screen, or a box that is not on screen at all, it goes to the board's top.
  assertEquals(fieldPlace(undefined), { left: 96, top: 64 });
  assertEquals(fieldPlace({ left: Number.NaN, top: 10 }), { left: 96, top: 64 });
  assertEquals(fieldPlace({ left: 10, top: Number.POSITIVE_INFINITY }), { left: 96, top: 64 });
  assertEquals(fieldPlace({ left: 1e9, top: 1e9 }), { left: 1e9, top: 1e9 - 56 });
});

Deno.test("layout tokens: the choice grid draws control-lg tiles in a sane number of columns", () => {
  assertEquals(gridColumns(4), "repeat(4, var(--control-lg))");
  assertEquals(gridColumns(6), "repeat(6, var(--control-lg))");
  assertEquals(gridColumns(1), "repeat(1, var(--control-lg))");
  assertEquals(gridColumns(12), "repeat(12, var(--control-lg))");
  for (const hostile of [0, -1, 13, 2.5, Number.NaN, Number.POSITIVE_INFINITY, 1e9]) {
    assertEquals(gridColumns(hostile), "repeat(4, var(--control-lg))", String(hostile));
  }
});

Deno.test("layout tokens: the window's resize edges read the spacing tokens", () => {
  assertEquals(EDGES.length, 8);
  for (const edge of EDGES) {
    for (const value of Object.values(edge.style)) {
      assertEquals(
        value === 0 || value === "var(--space-1-5)" || value === "var(--space-2)",
        true,
        `${edge.action} writes ${String(value)}`,
      );
    }
  }
  const top = EDGES.find((edge) => edge.action === "resizeTop");
  assertEquals(top?.style, {
    top: 0,
    left: "var(--space-2)",
    right: "var(--space-2)",
    height: "var(--space-1-5)",
  });
});

Deno.test("layout tokens: the empty board's card sits under the rail column and its panels", async () => {
  const layer = (source: string, marker: string): number => {
    const line = source.split("\n").find((text) => text.includes(marker)) ?? "";
    const token = /z-\[var\(--(z-[a-z-]+)\)\]/.exec(line)?.[1] ?? "";
    return Object.getOwnPropertyDescriptor(Z_TOKENS, token)?.value ?? -1;
  };
  const prompt = await Deno.readTextFile(new URL("../src/boardPrompt.tsx", import.meta.url));
  const rail = await Deno.readTextFile(new URL("../src/railColumn.tsx", import.meta.url));
  const card = layer(prompt, "pointer-events-none absolute inset-0");
  const column = layer(rail, "pointer-events-none absolute top-[var(--chrome-inset)]");
  assert(card > Z_TOKENS["z-canvas"], "the card is above the canvas");
  assert(card < column, "the Tools list opens over the card, never under it");
});
