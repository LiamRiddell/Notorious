import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { COLOR_TOKENS, RADIUS_TOKENS, SHADOW_TOKENS } from "@notorious/ui";
import {
  DARK_VARIANT,
  KIT_OWNED_SCALES,
  MOTION_VARIANTS,
  PRESSED_VARIANT,
  tailwindInput,
  tailwindPathRefusal,
} from "../tailwindPage.ts";
import { printError } from "../terminal.ts";
import { PAGE_LAYER_ORDER } from "../kitPatches.ts";

import { removeWithRetry } from "#test-kit";
/**
 * Why Tailwind's command line cannot run from this repository's folder, or null when it can: a
 * test that needs it is skipped with this said, not failed (#1372).
 */
const REFUSAL = tailwindPathRefusal(fromFileUrl(new URL("../../", import.meta.url)));
if (REFUSAL !== null) printError(`tailwind page: the probe tests are skipped. ${REFUSAL}`);

Deno.test("tailwind page: a path holding a # is refused in plain words, and no other is", () => {
  assertEquals(tailwindPathRefusal("C:/Source/Notorious"), null);
  assertEquals(tailwindPathRefusal("/home/a b/notorious-�"), null);
  const refused = tailwindPathRefusal("C:/Source/#1364/Notorious");
  assert(refused !== null && refused.includes("#") && refused.includes("C:/Source/#1364"));
  assert(tailwindPathRefusal("#")?.includes("path without one"));
  assert(!/null byte|ERR_INVALID_ARG_VALUE/.test(refused));
});

/**
 * The lines of the theme block in Tailwind's input.
 */
function themeLines(): string[] {
  const input = tailwindInput();
  const start = input.indexOf("@theme reference inline {");
  const end = input.indexOf("}", start);
  assert(start !== -1 && end !== -1, "the input has one theme block");
  return input.slice(start, end).split("\n").slice(1).map((line) => line.trim()).filter((line) =>
    line.length > 0
  );
}

Deno.test("tailwind page: the scales the kit owns are cleared before any kit value goes in", () => {
  const lines = themeLines();
  assertEquals(KIT_OWNED_SCALES, [
    "--color-*",
    "--shadow-*",
    "--inset-shadow-*",
    "--drop-shadow-*",
    "--text-shadow-*",
    "--radius-*",
    "--text-*",
  ]);
  assertEquals(lines.slice(0, KIT_OWNED_SCALES.length), [
    "--color-*: initial;",
    "--shadow-*: initial;",
    "--inset-shadow-*: initial;",
    "--drop-shadow-*: initial;",
    "--text-shadow-*: initial;",
    "--radius-*: initial;",
    "--text-*: initial;",
  ]);
  // Nothing after the resets sets a scale back to one of Tailwind's own values.
  for (const line of lines.slice(KIT_OWNED_SCALES.length)) {
    assert(!line.includes("initial"), line);
    assert(!/^--text-/.test(line), `a text size comes back: ${line}`);
  }
});

Deno.test("tailwind page: every color, radius and shadow token is mapped onto the kit's variable", () => {
  const lines = new Set(themeLines());
  for (const name of Object.keys(COLOR_TOKENS)) {
    assert(lines.has(`--color-${name}: var(--${name});`), name);
  }
  for (const name of [...Object.keys(RADIUS_TOKENS), ...Object.keys(SHADOW_TOKENS)]) {
    assert(lines.has(`--${name}: var(--${name});`), name);
  }
  // White and black are the CSS keywords, the same in both themes; no other palette color.
  assert(lines.has("--color-white: white;"));
  assert(lines.has("--color-black: black;"));
  assert(![...lines].some((line) => /--color-(?:red|gray|slate|blue)-/.test(line)));
});

Deno.test("tailwind page: the theme is reference and inline, so Tailwind declares no token of its own", () => {
  const input = tailwindInput();
  assertStringIncludes(input, "@theme reference inline {");
  assertEquals(input.match(/@theme/g)?.length, 1);
  // A token line names a variable and never a literal that would freeze one theme's value.
  for (const line of themeLines().slice(KIT_OWNED_SCALES.length)) {
    if (line === "--color-white: white;" || line === "--color-black: black;") continue;
    assert(/^--[a-z0-9-]+: var\(--[a-z0-9-]+\);$/.test(line), line);
  }
});

/**
 * Runs Tailwind's CLI on the page's theme over one probe of classes and answers the sheet.
 */
async function compileProbe(classes: string): Promise<string> {
  const generated = new URL("../../apps/desktop/ui/generated/", import.meta.url);
  await Deno.mkdir(generated, { recursive: true });
  const folder = await Deno.makeTempDir({ dir: fromFileUrl(generated), prefix: "probe" });
  try {
    await Deno.writeTextFile(`${folder}/probe.html`, `<div class="${classes}"></div>`);
    // The page's input, reading only the probe.
    const input = tailwindInput()
      .replace(`@import "tailwindcss";`, `@import "tailwindcss" source(none);`)
      .replace(/^@source .*$/gm, "") + `@source "./probe.html";\n`;
    await Deno.writeTextFile(`${folder}/input.css`, input);
    const output = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "npm:@tailwindcss/cli@4.3.3", "-i", "input.css", "-o", "output.css"],
      cwd: folder,
      stdout: "null",
      stderr: "piped",
    }).output();
    assert(output.success, new TextDecoder().decode(output.stderr));
    return await Deno.readTextFile(`${folder}/output.css`);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test({
  name:
    "tailwind page: a default shadow, radius or text size draws nothing, and the kit's names draw its tokens",
  ignore: REFUSAL !== null,
  fn: async () => {
    const css = await compileProbe(
      "shadow shadow-md shadow-lg rounded rounded-3xl text-sm text-xs text-base bg-red-500 " +
        "drop-shadow-md inset-shadow-sm text-shadow-md " +
        "shadow-float shadow-[var(--shadow-card)] rounded-xl rounded-full text-white bg-card",
    );
    const utilities = css.slice(css.indexOf("@layer utilities"));
    for (
      const empty of ["shadow-md", "shadow-lg", "rounded-3xl", "text-sm", "text-xs", "bg-red-500"]
    ) {
      assert(!utilities.includes(`.${empty} {`), `${empty} still draws`);
    }
    for (const empty of ["drop-shadow-md", "inset-shadow-sm", "text-shadow-md"]) {
      assert(!utilities.includes(`.${empty} {`), `${empty} still draws`);
    }
    assert(!/\.shadow \{|\.rounded \{/.test(utilities), "a bare default still draws");
    // No fixed black shadow is left anywhere in the sheet's utilities.
    assert(!utilities.includes("#0000001a") && !utilities.includes("rgb(0 0 0 / 0.1)"));
    assertStringIncludes(utilities, "--tw-shadow: var(--shadow-float);");
    assertStringIncludes(utilities, "--tw-shadow: var(--shadow-card);");
    assertStringIncludes(utilities, "border-radius: var(--radius-xl);");
    assertStringIncludes(utilities, "background-color: var(--card);");
    assertStringIncludes(utilities, "color: white;");
    // Tailwind declares none of the kit's variables, so the kit's sheet sets them in both themes.
    assert(!/--radius-xl:|--shadow-float:|--color-card:/.test(css), "Tailwind declares a token");
  },
});

Deno.test({
  name:
    "tailwind page: dark: follows the root's theme mark, and the system only while no theme is marked (#3702)",
  ignore: REFUSAL !== null,
  fn: async () => {
    assert(tailwindInput().includes(DARK_VARIANT));
    const css = await compileProbe("dark:bg-card dark:hover:bg-destructive");
    const utilities = css.slice(css.indexOf("@layer utilities"));
    // A theme the person chose wins over the system: the mark on the root picks dark.
    assertStringIncludes(utilities, `:root[data-theme="dark"]`);
    // The system decides only while the root names no theme.
    assertStringIncludes(utilities, "@media (prefers-color-scheme: dark)");
    assertStringIncludes(utilities, ":root:not([data-theme])");
    // Every rule inside the media query names the unmarked root, so a light theme on a dark
    // system draws light.
    for (const block of utilities.split("@media (prefers-color-scheme: dark)").slice(1)) {
      assert(block.includes(":root:not([data-theme])"), "a system dark rule ignores the theme");
    }
  },
});

Deno.test("tailwind page: reduced motion follows the policy's mark, and pressed is held or marked", () => {
  const input = tailwindInput();
  // motion-reduce and motion-safe read the root's data-reduced-motion, never the system's query.
  for (const variant of MOTION_VARIANTS) assert(input.includes(variant), variant);
  assert(!input.includes("prefers-reduced-motion"), "only the motion policy reads the system");
  assert(input.includes(PRESSED_VARIANT));
  assert(PRESSED_VARIANT.includes(':is(:active, [data-key-press="true"])'));
});

Deno.test("tailwind page: the entry declares the page's layer order before Tailwind's own (#2026)", () => {
  assert(tailwindInput().startsWith(`${PAGE_LAYER_ORDER}\n@import "tailwindcss";`));
});

Deno.test("tailwind page: the built page.css declares the layer order first, then the kit's layer (#2026)", async () => {
  const built = await Deno.readTextFile(
    new URL("../../apps/desktop/ui/generated/page.css", import.meta.url),
  ).catch(() => "");
  // The generated sheet exists only where `deno task bundle` has run.
  if (built === "") return;
  assert(built.startsWith(`${PAGE_LAYER_ORDER}\n`), "the order is the sheet's first rule");
  const kit = built.indexOf("@layer kit {");
  const utilities = built.indexOf("@layer utilities");
  assert(kit > 0 && utilities > kit, "the kit's layer, then Tailwind's utilities");
});

Deno.test("tailwind page: the built page.css names every layer it has in the declared order (#2026)", async () => {
  const built = await Deno.readTextFile(
    new URL("../../apps/desktop/ui/generated/page.css", import.meta.url),
  ).catch(() => "");
  if (built === "") return;
  // A layer the first statement leaves out would rank above utilities, Tailwind's included.
  const named = new Set(PAGE_LAYER_ORDER.replace(/^@layer |;$/g, "").split(", "));
  const used = [...built.matchAll(/@layer ([a-z-]+(?:, ?[a-z-]+)*)\s*[{;]/g)]
    .flatMap((match) => (match[1] ?? "").split(/, ?/));
  for (const layer of used) assert(named.has(layer), `${layer} is not in the page's order`);
});
