/**
 * @module
 * Builds the page's Tailwind 4 style sheet, `apps/desktop/ui/generated/page.css`, from the
 * classes used in `@notorious/ui` and `@notorious/app`. Tailwind's theme is mapped onto the
 * kit's tokens (every color token becomes a Tailwind color, so `bg-card` is `var(--card)`), so
 * changing a token changes every component (docs/architecture/ui.md). `deno task bundle` runs
 * it with the script bundle, and puts the kit's own style sheet and typefaces before it
 * (tools/kitStyles.ts).
 */
import { fromFileUrl } from "@std/path";
import { COLOR_TOKENS, RADIUS_TOKENS, SHADOW_TOKENS } from "@notorious/ui";
import { PAGE_LAYER_ORDER } from "./kitPatches.ts";
import { kitStyleSheet } from "./kitStyles.ts";
import { printError } from "./terminal.ts";

/**
 * Where the style sheet is written, and where Tailwind's input goes beside it.
 */
export const STYLES_PATH = fromFileUrl(
  new URL("../apps/desktop/ui/generated/page.css", import.meta.url),
);
const INPUT_PATH = fromFileUrl(
  new URL("../apps/desktop/ui/generated/tailwind.input.css", import.meta.url),
);

/**
 * The folders whose classes Tailwind keeps: the kit, the app, and every plugin package's code
 * (ADR-0364), which draws over the board with the same classes.
 */
const SOURCES: readonly string[] = [
  "../packages/ui/src/",
  "../packages/app/src/",
  "../packages/plugin-*/src/",
].map((folder) => fromFileUrl(new URL(folder, import.meta.url)).replaceAll("\\", "/"));

/**
 * The scales of Tailwind's default theme that the kit owns, cleared before the kit's own values
 * go in (#1180). Tailwind's defaults are fixed values that do not change with the theme (its
 * shadows are a black that vanishes on a dark popover), so a class that names one, such as
 * `shadow-md`, `rounded` or `text-sm`, produces no rule at all and the scale check in
 * `tools/tailwindDefaults.ts` names it. Type is set with the kit's own classes (`text-body`,
 * `text-mono`), which the page's token sheet carries, so Tailwind's text sizes stay empty.
 */
export const KIT_OWNED_SCALES: readonly string[] = [
  "--color-*",
  "--shadow-*",
  "--inset-shadow-*",
  "--drop-shadow-*",
  "--text-shadow-*",
  "--radius-*",
  "--text-*",
];

/**
 * The two colors kept from outside the kit: the CSS keywords `white` and `black`, which are the
 * same in both themes and are used only on a surface the code has already colored (a peer's
 * chip, a scrim).
 */
const KEYWORD_COLORS: readonly string[] = ["white", "black"];

/**
 * The theme lines that put the kit's tokens in Tailwind's scales: each color token as a color,
 * and each radius and shadow under its own name, so `rounded-xl` is `var(--radius-xl)` and
 * `shadow-float` is `var(--shadow-float)` in either theme.
 */
function kitThemeLines(): string[] {
  const colors = Object.keys(COLOR_TOKENS).map((name) => `  --color-${name}: var(--${name});`);
  const keywords = KEYWORD_COLORS.map((name) => `  --color-${name}: ${name};`);
  // The kit's radius and shadow tokens are already named `radius-*` and `shadow-*`.
  const named = [...Object.keys(RADIUS_TOKENS), ...Object.keys(SHADOW_TOKENS)].map((name) =>
    `  --${name}: var(--${name});`
  );
  return [...colors, ...keywords, ...named];
}

/**
 * Tailwind's reduced motion variants, read from the motion policy's mark on the root rather than
 * from the system (design specification 5.4, ADR-0412): `motion-reduce:` applies while the root
 * carries `data-reduced-motion`, and `motion-safe:` while it does not, so the app's Reduce motion
 * setting reaches them as it reaches the kit.
 */
export const MOTION_VARIANTS: readonly string[] = Object.freeze([
  "@custom-variant motion-reduce (&:where(:root[data-reduced-motion] *));",
  "@custom-variant motion-safe (&:where(:root:not([data-reduced-motion]) *));",
]);

/**
 * Tailwind's `dark:` variant, read from the theme's mark on the root rather than from the system
 * alone (#3702): `dark:` applies while the root carries `data-theme="dark"`, and while the root
 * names no theme and the system is dark, as the token sheet decides the colors (`theme.ts`). Tailwind's
 * own `dark:` is the system's query alone, so a dark system with the app set to light drew the
 * dark utilities on a light page (the base button's 60 percent destructive fill, 3:1 on its text),
 * and a light system with the app set to dark drew none.
 */
export const DARK_VARIANT = [
  "@custom-variant dark {",
  '  &:where(:root[data-theme="dark"] *) {',
  "    @slot;",
  "  }",
  "  @media (prefers-color-scheme: dark) {",
  "    &:where(:root:not([data-theme]) *) {",
  "      @slot;",
  "    }",
  "  }",
  "}",
].join("\n");

/**
 * Tailwind's `pressed:` variant (design specification 2.1.12): a control held down by the pointer
 * (`:active`), or by Enter or Space (`data-key-press="true"`, which `markKeyPresses` sets, #1808),
 * the same two the kit's parts read in `KIT_AMENDMENTS_CSS`; a story sets the mark to show a press.
 */
export const PRESSED_VARIANT = '@custom-variant pressed (&:is(:active, [data-key-press="true"]));';

/**
 * Tailwind's input: the framework, the folders to scan, the reduced motion variants, the default
 * scales the kit owns cleared, and the kit's tokens in their place. The theme is `reference`, so
 * Tailwind writes none of its variables (the kit's token sheet declares them), and `inline`, so
 * each utility reads the kit's variable directly.
 */
export function tailwindInput(): string {
  return [
    PAGE_LAYER_ORDER,
    `@import "tailwindcss";`,
    ...SOURCES.map((source) => `@source "${source}";`),
    ...MOTION_VARIANTS,
    PRESSED_VARIANT,
    DARK_VARIANT,
    "@theme reference inline {",
    ...KIT_OWNED_SCALES.map((scale) => `  ${scale}: initial;`),
    ...kitThemeLines(),
    "}",
    "",
  ].join("\n");
}

/**
 * Why Tailwind's command line cannot run from `path`, in a sentence, or null when it can. It reads
 * a `#` in a path as the start of a URL fragment and fails with an error about a null byte in its
 * own stylesheet's path, which reads as a fault in our code (#1372), so the build and its tests
 * say plainly that such a folder is not supported.
 */
export function tailwindPathRefusal(path: string): string | null {
  if (!path.includes("#")) return null;
  return `Tailwind's command line cannot run from a folder whose path holds a #: ${path}. ` +
    "Clone the repository to a path without one.";
}

if (import.meta.main) {
  const refusal = tailwindPathRefusal(fromFileUrl(new URL("../", import.meta.url)));
  if (refusal !== null) {
    printError(refusal);
    Deno.exit(1);
  }
  await Deno.mkdir(fromFileUrl(new URL("../apps/desktop/ui/generated/", import.meta.url)), {
    recursive: true,
  });
  await Deno.writeTextFile(INPUT_PATH, tailwindInput());
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "-A",
      "npm:@tailwindcss/cli@4.3.3",
      "--minify",
      "-i",
      INPUT_PATH,
      "-o",
      STYLES_PATH,
    ],
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!output.success) Deno.exit(output.code);
  // The layer order, then the kit's typefaces and its rules in `@layer kit`, go first: the kit
  // keeps its look over Tailwind's reset, and a utility on a kit part wins over the kit (#2026).
  const tailwind = await Deno.readTextFile(STYLES_PATH);
  await Deno.writeTextFile(STYLES_PATH, [await kitStyleSheet(), tailwind].join("\n"));
}
