/**
 * @module
 * The one disabled treatment and the one dimmed opacity (design specification 2.1.7, #1696): no
 * opacity written as a number in the app's or a plugin's shipped code, as a Tailwind class
 * (`opacity-50`), a style (`opacity: 0.45`) or a constant, other than 0 and 1. A control's disabled
 * look reads `opacity-disabled`, content shown but not live `opacity-dimmed`, and secondary text in
 * a block's own ink `opacity-secondary`. Fill alphas the canvas paints with belong to the token
 * lint of section 6.1.
 */
import { assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * Every TypeScript file under `folder`, as paths from the repository's root.
 */
async function sourcesUnder(folder: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(`${ROOT}${folder}`)) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory && entry.name !== "tests" && entry.name !== "stories") {
      files.push(...await sourcesUnder(path));
    } else if (entry.isFile && /\.tsx?$/.test(entry.name)) files.push(path);
  }
  return files;
}

/**
 * The shipped source files of the app and of every plugin.
 */
async function shippedSources(): Promise<string[]> {
  const files = await sourcesUnder("packages/app/src");
  for await (const entry of Deno.readDir(`${ROOT}packages`)) {
    if (entry.isDirectory && entry.name.startsWith("plugin-")) {
      files.push(...await sourcesUnder(`packages/${entry.name}/src`));
    }
  }
  return files;
}

/**
 * The opacities written as a number in `text`: a Tailwind class other than `opacity-0` and
 * `opacity-100`, or a style or constant whose value is a number between 0 and 1.
 */
export function literalOpacities(text: string): string[] {
  const classes = [...text.matchAll(/\bopacity-(\d+)\b/g)]
    .filter((match) => match[1] !== "0" && match[1] !== "100").map((match) => match[0]);
  const styles = [...text.matchAll(/\b\w*(?:opacity|OPACITY)\s*[:=]\s*(0?\.\d+)/g)].map((match) =>
    match[0]
  );
  return [...classes, ...styles];
}

Deno.test("opacity tokens: finds a number written as an opacity, and passes tokens, 0 and 1", () => {
  assertEquals(literalOpacities(`className="opacity-50 opacity-0 opacity-100"`), ["opacity-50"]);
  assertEquals(literalOpacities(`style={{ opacity: 0.45 }}`), ["opacity: 0.45"]);
  assertEquals(literalOpacities(`const AUTHOR_OPACITY = 0.7;`), ["AUTHOR_OPACITY = 0.7"]);
  assertEquals(literalOpacities(`opacity: "var(--opacity-dimmed)", opacity: 1, opacity: 0`), []);
  assertEquals(
    literalOpacities(
      `opacity-[var(--opacity-disabled)] data-[idle]:opacity-[var(--opacity-dimmed)]`,
    ),
    [],
  );
});

Deno.test("opacity tokens: no opacity literal in the app or a plugin", async () => {
  const found: string[] = [];
  for (const path of await shippedSources()) {
    const text = await Deno.readTextFile(`${ROOT}${path}`);
    for (const literal of literalOpacities(text)) found.push(`${path}: ${literal}`);
  }
  assertEquals(found, []);
});
