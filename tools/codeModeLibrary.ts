/**
 * @module
 * Writes TypeScript's ES2022 standard library declarations into Code Mode's checker as a generated
 * module (ADR-0413): `packages/mcp-code-mode/src/checker/generated/esLibrary.ts`, each library file
 * by name. The checker type-checks a script against them in a worker with no permissions, so it
 * reads no file to get them. Run with `deno task code-mode:library` after changing the pinned
 * `typescript`; a test fails when the module differs from the pinned package's files.
 */
import { printLine } from "./terminal.ts";

/**
 * The pinned TypeScript's library folder, as `deno install` lays it out.
 */
export const LIBRARY_SOURCE = "node_modules/typescript/lib/";

/**
 * Where the generated module is written, from the repository root.
 */
export const LIBRARY_MODULE = "packages/mcp-code-mode/src/checker/generated/esLibrary.ts";

/**
 * The library a script is checked against; every file it references comes with it.
 */
export const ROOT_LIBRARY = "lib.es2022.d.ts";

/**
 * The library files `root` needs, by name, read with `read`, in the order they are first reached.
 */
export function libraryFiles(root: string, read: (name: string) => string): Map<string, string> {
  const files = new Map<string, string>();
  const visit = (name: string) => {
    if (files.has(name)) return;
    const text = read(name);
    files.set(name, text);
    for (const match of text.matchAll(/<reference lib="([a-z0-9.]+)"/g)) {
      visit(`lib.${match[1]}.d.ts`);
    }
  };
  visit(root);
  return files;
}

/**
 * The generated module's text for `files`.
 */
export function renderLibraryModule(files: ReadonlyMap<string, string>): string {
  const entries = [...files].map(([name, text]) =>
    `  ${JSON.stringify(name)}: ${JSON.stringify(text)},`
  );
  return "/**\n * @module\n * TypeScript's ES2022 library declarations for Code Mode's checker, written by\n" +
    " * `deno task code-mode:library` from the pinned `typescript` (Apache-2.0). Generated; do not edit.\n */\n\n" +
    "/**\n * The root library file a script is checked against.\n */\n" +
    `export const ROOT_LIBRARY = ${JSON.stringify(ROOT_LIBRARY)};\n\n` +
    "/**\n * Each library file's text, by name.\n */\n" +
    `export const ES_LIBRARY: Readonly<Record<string, string>> = {\n${entries.join("\n")}\n};\n`;
}

if (import.meta.main) {
  const files = libraryFiles(
    ROOT_LIBRARY,
    (name) => Deno.readTextFileSync(`${LIBRARY_SOURCE}${name}`),
  );
  await Deno.writeTextFile(LIBRARY_MODULE, renderLibraryModule(files));
  printLine(`wrote ${LIBRARY_MODULE} (${files.size} library files)`);
}
