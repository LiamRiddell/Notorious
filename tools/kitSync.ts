/**
 * @module
 * Brings the Notorious UI kit's build into `packages/ui/src/kit/` exactly as the design system
 * publishes it: `bundle.js` (the components), `bundle.css` (their styles) and `index.d.ts`
 * (their props). Read the three files from the design system artifact into a folder, then run
 * `deno task kit:sync <folder> <version>`. Nothing in `src/kit/` is edited by hand, so the app
 * always looks as the kit is designed and an update is one command. The changes recorded in
 * `kitPatches.ts`, pending upstream to the design system, are applied after the copy, so a sync
 * never drops them (ADR-0420).
 */
import { join } from "@std/path";
import { applyKitPatches } from "./kitPatches.ts";
import { printError } from "./terminal.ts";

/**
 * The files the kit's build is made of.
 */
export const KIT_FILES = ["bundle.js", "bundle.css", "index.d.ts"] as const;

/**
 * Where the kit's build lives in the repository.
 */
const KIT = new URL("../packages/ui/src/kit/", import.meta.url);

/**
 * The note kept beside the build saying where and when it came from.
 */
export function sourceNote(version: string, now: Date): string {
  return [
    "# The Notorious UI kit's build",
    "",
    "Copied from the design system,",
    `version ${version}, on ${now.toISOString().slice(0, 10)}, by \`deno task kit:sync\`.`,
    "Do not edit these files; change the kit and sync again. The patches in tools/kitPatches.ts,",
    "pending upstream to the design system, are applied after each copy (ADR-0420).",
    "",
  ].join("\n");
}

if (import.meta.main) {
  const [source, version] = Deno.args;
  if (source === undefined || version === undefined) {
    printError("usage: deno task kit:sync <folder holding the build> <design system version>");
    Deno.exit(2);
  }
  await Deno.mkdir(KIT, { recursive: true });
  for (const file of KIT_FILES) await Deno.copyFile(join(source, file), new URL(file, KIT));
  for (const file of ["bundle.js", "bundle.css", "index.d.ts"] as const) {
    const bundle = new URL(file, KIT);
    await Deno.writeTextFile(bundle, applyKitPatches(file, await Deno.readTextFile(bundle)));
  }
  await Deno.writeTextFile(new URL("SOURCE.md", KIT), sourceNote(version, new Date()));
}
