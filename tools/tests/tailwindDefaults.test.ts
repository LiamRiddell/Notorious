import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import { defaultScaleClasses, isDefaultScaleClass, withoutVariants } from "../tailwindDefaults.ts";

Deno.test("tailwind defaults: a variant is taken off, and brackets keep their colons", () => {
  assertEquals(withoutVariants("shadow-md"), "shadow-md");
  assertEquals(withoutVariants("focus:shadow"), "shadow");
  assertEquals(withoutVariants("dark:hover:text-sm"), "text-sm");
  assertEquals(withoutVariants("group-data-[state=active]:shadow-sm"), "shadow-sm");
  assertEquals(withoutVariants("[&_a:hover]:rounded"), "rounded");
  assertEquals(withoutVariants("!text-xs"), "text-xs");
  assertEquals(withoutVariants("text-xs!"), "text-xs");
  assertEquals(
    withoutVariants("text-[length:var(--text-body-size)]"),
    "text-[length:var(--text-body-size)]",
  );
});

Deno.test("tailwind defaults: Tailwind's shadows, radii, text sizes and palette are named", () => {
  // Each is a Tailwind default the page's theme clears, with or without a variant.
  for (
    const name of [
      "shadow-sm",
      "shadow-md",
      "shadow-lg",
      "shadow-xl",
      "shadow-2xl",
      "shadow-2xs",
      "drop-shadow",
      "drop-shadow-md",
      "inset-shadow-sm",
      "text-shadow-lg",
      "rounded-3xl",
      "rounded-t-4xl",
      "rounded-t",
      "text-xs",
      "text-sm",
      "text-base",
      "text-lg",
      "text-2xl",
      "text-9xl",
      "bg-red-500",
      "border-slate-200/50",
      "hover:text-blue-600",
      "focus:shadow-md",
    ]
  ) {
    assert(isDefaultScaleClass(name, false), name);
  }
});

Deno.test("tailwind defaults: the kit's own names and arbitrary values pass", () => {
  // The kit's radius and shadow names, its type classes, its colors and arbitrary values.
  for (
    const name of [
      "shadow-xs",
      "shadow-card",
      "shadow-float",
      "shadow-overlay",
      "shadow-none",
      "shadow-[var(--shadow-float)]",
      "shadow-[inset_0_0_0_1px_var(--border),var(--shadow-float)]",
      "rounded-xs",
      "rounded-md",
      "rounded-xl",
      "rounded-2xl",
      "rounded-full",
      "rounded-none",
      "rounded-bl-none",
      "rounded-[var(--radius-xl)]",
      "rounded-[inherit]",
      "text-body",
      "text-mono",
      "text-caption",
      "text-small",
      "text-[10px]",
      "text-[length:var(--text-caption-size)]",
      "text-white",
      "bg-black/30",
      "text-foreground",
      "bg-palette-red",
      "text-tone-red-fg",
    ]
  ) {
    assert(!isDefaultScaleClass(name, true), name);
  }
});

Deno.test("tailwind defaults: a bare shadow or rounded counts only among other classes", () => {
  assert(isDefaultScaleClass("shadow", true));
  assert(isDefaultScaleClass("rounded", true));
  assert(isDefaultScaleClass("focus:shadow", true));
  // Alone, the word is a keyword or prose, which Tailwind turns into nothing now.
  assert(!isDefaultScaleClass("shadow", false));
  assert(!isDefaultScaleClass("rounded", false));
});

Deno.test("tailwind defaults: hostile and odd input is refused quietly", () => {
  assert(!isDefaultScaleClass("", true));
  assert(!isDefaultScaleClass("text-sm".repeat(100), true));
  assert(!isDefaultScaleClass("__proto__", true));
  assert(!isDefaultScaleClass("constructor", true));
  assert(!isDefaultScaleClass("text-ѕm", true), "a look-alike letter is not Tailwind's size");
  assert(!isDefaultScaleClass("<script>text-sm</script>", true));
  assertEquals(Reflect.apply(isDefaultScaleClass, undefined, [42, true]), false);
  assertEquals(Reflect.apply(defaultScaleClasses, undefined, [null]), []);
  assertEquals(defaultScaleClasses(""), []);
  // An unclosed bracket or quote never throws.
  assertEquals(withoutVariants("[a:b"), "[a:b");
  assertEquals(defaultScaleClasses(`const a = "text-sm shadow-md`), []);
});

Deno.test("tailwind defaults: classes are found in strings and templates, with their lines", () => {
  const source = [
    `/**`,
    ` * Whole seconds rounded up, with a shadow-md in prose.`,
    ` */`,
    `// rounded text-sm in a line comment`,
    `const keywords = ["rounded", "round", "box"];`,
    `const look = "rounded border px-2 text-sm";`,
    'const card = `flex ${open ? "shadow-md" : ""} rounded-[var(--radius-xl)] text-xs`;',
    `<p className="font-mono text-body focus:shadow">`,
  ].join("\r\n");
  assertEquals(defaultScaleClasses(source), [
    { name: "rounded", line: 6 },
    { name: "text-sm", line: 6 },
    { name: "shadow-md", line: 7 },
    { name: "text-xs", line: 7 },
    { name: "focus:shadow", line: 8 },
  ]);
});

/**
 * The source folder of every plugin package (`src/` in each `packages/plugin-` folder,
 * ADR-0364), which Tailwind reads by a glob.
 */
function pluginSourceFolders(): string[] {
  const packages = fromFileUrl(new URL("../../packages/", import.meta.url));
  return [...Deno.readDirSync(packages)]
    .filter((entry) => entry.isDirectory && entry.name.startsWith("plugin-"))
    .map((entry) => `../../packages/${entry.name}/src/`)
    .sort();
}

/**
 * The folders Tailwind reads (tools/tailwindPage.ts), less the shadcn base, which is kept as
 * the shadcn CLI writes it and styled by the wrappers in `src/react/` (docs/architecture/ui.md),
 * and the kit's bundled build.
 */
const SCANNED = [
  "../../packages/ui/src/",
  "../../packages/app/src/",
  ...pluginSourceFolders(),
];
const SKIPPED = [/[\\/]src[\\/]base[\\/]/, /[\\/]src[\\/]kit[\\/]/];

/**
 * Every TypeScript file under a folder, at any depth.
 */
function sourceFiles(folder: string): string[] {
  const files: string[] = [];
  for (const entry of Deno.readDirSync(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) files.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name)) files.push(path);
  }
  return files;
}

Deno.test("tailwind defaults: no class in the app or the kit's wrappers names a cleared default", async () => {
  const root = fromFileUrl(new URL("../../", import.meta.url));
  const found: string[] = [];
  for (const folder of SCANNED) {
    for (const path of sourceFiles(fromFileUrl(new URL(folder, import.meta.url)))) {
      if (SKIPPED.some((pattern) => pattern.test(path))) continue;
      for (const hit of defaultScaleClasses(await Deno.readTextFile(path))) {
        found.push(`${relative(root, path)}:${hit.line} ${hit.name}`);
      }
    }
  }
  assertEquals(found, [], "use the kit's token: shadow-[var(--shadow-float)], text-body, ...");
});
