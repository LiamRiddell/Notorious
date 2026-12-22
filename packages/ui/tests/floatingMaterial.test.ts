/**
 * @module
 * One material for every floating surface (design specification 2.1.4 and 6.3, ADR-0410, issue
 * 1749): one fill, one backdrop, one ring and one radius, at two elevations, so a surface that
 * floats over the board cannot be a third glass. The check reads the stylesheet the kit draws
 * (`MATERIAL_CSS`) and the lists of surfaces it applies to, and fails when a floating part the
 * specification names is on neither list, when a surface gets a recipe of its own, when a value in
 * the recipe is a number and not a token, and when the app, a plugin or the canvas writes a
 * backdrop of its own. It is a function, tried on fixtures that must fail and then on the kit. The
 * computed style of the three surfaces a story can draw together is checked in a browser by the
 * `FloatingMaterial` story (`packages/ui/stories/kitStates.stories.tsx`).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { MATERIAL_CSS, RAISED_SURFACES, RESTING_SURFACES } from "../src/kitMaterial.ts";

/**
 * The floating parts the specification names (section 2.1.4), by the kit class that draws each,
 * and the elevation it takes.
 */
const NAMED_PARTS: readonly (readonly [string, string, "resting" | "raised"])[] = [
  ["the rail and the zoom card", ".nui-toolbar", "resting"],
  ["the minimap", ".nui-minimap", "resting"],
  ["the find bar", ".nui-find-bar", "resting"],
  ["a banner over the board", ".nui-banner", "resting"],
  ["the Ask bar", ".nui-ask-bar", "resting"],
  ["a menu", ".nui-menu", "raised"],
  ["a popover", ".nui-popover", "raised"],
  ["a tool flyout", ".nui-tool-flyout", "raised"],
  ["the context toolbar", ".nui-context-toolbar__bar", "raised"],
  ["the style popover", ".nui-style-popover", "raised"],
  ["a toast", ".nui-toast", "raised"],
];

/**
 * What is wrong with a material stylesheet over two lists of surfaces, or nothing.
 */
function materialProblems(
  css: string,
  resting: readonly string[],
  raised: readonly string[],
): string[] {
  const problems: string[] = [];
  const both = resting.filter((selector) => raised.includes(selector));
  for (const selector of both) problems.push(`${selector} is on both lists`);
  const recipe = css.slice(0, css.indexOf("}") + 1);
  for (
    const [what, token] of [
      ["fill", "var(--material-float-fill)"],
      ["blur", "blur(var(--material-float-blur))"],
      ["saturation", "saturate(var(--material-float-saturate))"],
      ["radius", "var(--radius-island)"],
    ] as const
  ) {
    if (!recipe.includes(token)) {
      problems.push(`the recipe's ${what} is not ${token}`);
    }
  }
  for (const selector of [...resting, ...raised]) {
    if (!css.includes(`:root ${selector}`)) {
      problems.push(`${selector} gets no recipe`);
    }
  }
  // A shadow, a blur or a radius written as a number in the recipe is a surface's own look.
  if (/blur\(\s*\d/.test(recipe) || /border-radius:\s*\d/.test(recipe)) {
    problems.push("the recipe holds a number where a token belongs");
  }
  if (
    !css.includes("var(--shadow-float);") ||
    !css.includes("var(--shadow-float-raised);")
  ) {
    problems.push("an elevation has no shadow token");
  }
  return problems;
}

Deno.test("floating material: a surface on both lists, a literal recipe or a missing surface fails", () => {
  // A recipe with every part right, then one copy of it broken in each way that must be caught.
  const css = `:root .a {
  background: var(--material-float-fill);
  backdrop-filter: blur(var(--material-float-blur)) saturate(var(--material-float-saturate));
  border-radius: var(--radius-island);
}
:root .a { box-shadow: var(--shadow-float); }
:root .b { box-shadow: var(--shadow-float-raised); }`;
  assertEquals(materialProblems(css, [".a"], [".b"]), []);
  assertStringIncludes(
    materialProblems(css, [".a"], [".a"]).join("\n"),
    ".a is on both lists",
  );
  assertStringIncludes(
    materialProblems(css, [".a"], [".c"]).join("\n"),
    ".c gets no recipe",
  );
  const literal = css.replace("blur(var(--material-float-blur))", "blur(18px)");
  assertStringIncludes(
    materialProblems(literal, [".a"], [".b"]).join("\n"),
    "blur is not",
  );
  const pixels = css.replace("var(--radius-island)", "14px");
  assertStringIncludes(
    materialProblems(pixels, [".a"], [".b"]).join("\n"),
    "radius is not",
  );
  const bare = css.replace("var(--shadow-float-raised);", "0 1px 2px black;");
  assertStringIncludes(
    materialProblems(bare, [".a"], [".b"]).join("\n"),
    "has no shadow token",
  );
});

Deno.test("floating material: the kit's surfaces share one recipe in two elevations", () => {
  assertEquals(
    materialProblems(MATERIAL_CSS, RESTING_SURFACES, RAISED_SURFACES),
    [],
  );
});

Deno.test("floating material: every floating part the specification names is on a list", () => {
  for (const [what, selector, elevation] of NAMED_PARTS) {
    const list = elevation === "resting" ? RESTING_SURFACES : RAISED_SURFACES;
    assert(
      list.some((entry) => entry === selector || entry.startsWith(selector)),
      `${what} (${selector}) is not on the ${elevation} list`,
    );
  }
});

Deno.test("floating material: the app, the plugins and the canvas write no backdrop of their own", async () => {
  const root = new URL("../../", import.meta.url);
  const found: string[] = [];
  for await (const entry of Deno.readDir(root)) {
    const shipped = entry.isDirectory &&
      (entry.name === "app" || entry.name === "canvas" ||
        entry.name.startsWith("plugin-"));
    if (shipped) await scan(new URL(`${entry.name}/src/`, root), found);
  }
  assertEquals(found, []);
});

/**
 * Adds to `found` each source file under `folder` that writes a backdrop filter or Tailwind's
 * `backdrop-blur`, which a surface takes from the material and never from itself.
 */
async function scan(folder: URL, found: string[]): Promise<void> {
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) {
      await scan(new URL(`${entry.name}/`, folder), found);
    } else if (/\.tsx?$/.test(entry.name)) {
      const text = await Deno.readTextFile(new URL(entry.name, folder));
      if (/backdrop-(?:blur|filter|saturate)/.test(text)) {
        found.push(fromFileUrl(new URL(entry.name, folder)));
      }
    }
  }
}
