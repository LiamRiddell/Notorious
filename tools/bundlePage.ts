/**
 * @module
 * Bundles the page in two scripts (ADR-0167). `apps/desktop/plugins/pageEntry.ts`, which starts
 * the page with the plugin packages the app composes (ADR-0364), and everything it imports (React, the kit on shadcn/ui and Radix, the canvas with PixiJS, CodeMirror's state)
 * make the first script, `apps/desktop/ui/generated/page.js`. CodeMirror's view and commands
 * make the second, `apps/desktop/ui/generated/page.second.js`, which the core hands the page the
 * first time an edit needs it. The first bundle is built with `source.ts` replaced by
 * `scriptedSource.ts`, so it holds none of the libraries the second carries; the second is built
 * with `@codemirror/state` left out and takes the first script's copy at run time, and with React,
 * its JSX runtime and the kit left out too, for the screens it carries (`screenParts.ts`, #1282).
 *
 * The page's Tailwind style sheet is written beside them (tools/tailwindPage.ts). The desktop
 * app inlines the first script and the sheet into its page and serves the second by hash. Run
 * with `deno task bundle`; `deno task dev` and the builds run it first (ADR-0016). Once all are
 * written it writes the time it finished to `page.ready`, which a running app in development
 * watches to pick up the new bundle whole (ADR-0047).
 */
import { dirname, fromFileUrl, join, toFileUrl } from "@std/path";
import { FormatError } from "@notorious/validation/errors";
import { pageSizeLine } from "./pageSize.ts";
import { printLine } from "./terminal.ts";

/**
 * Where the bundle is written.
 */
export const BUNDLE_PATH = fromFileUrl(
  new URL("../apps/desktop/ui/generated/page.js", import.meta.url),
);

/**
 * Where the second script is written.
 */
export const SECOND_BUNDLE_PATH = fromFileUrl(
  new URL("../apps/desktop/ui/generated/page.second.js", import.meta.url),
);

/**
 * Where the time the bundle finished is written, last.
 */
export const READY_PATH = fromFileUrl(
  new URL("../apps/desktop/ui/generated/page.ready", import.meta.url),
);

/**
 * The page's entry: the app's, which lists the plugin packages the page is composed with.
 */
export const ENTRY = new URL("../apps/desktop/plugins/pageEntry.ts", import.meta.url);

/**
 * The second script's entry: the app's, which hands over the words of the plugin packages the app
 * composes (ADR-0401).
 */
const SECOND_ENTRY = new URL("../apps/desktop/plugins/secondScript.ts", import.meta.url);

/**
 * The path of `file` as the disk spells it. On Windows a folder can be reached by a spelling
 * whose letters differ in case from the disk's (`c:\users\...` for `C:\Users\...`), and this
 * script's own address keeps the spelling it was run by, while `deno bundle` names the modules
 * it reads as the disk does. An import map keyed by the first spelling then matches nothing,
 * and the page's first script silently carries CodeMirror's view again (#1174). Both the map
 * and the entries are therefore spelled as the disk spells them.
 */
export function onDisk(file: URL): string {
  return Deno.realPathSync(file);
}

/**
 * The address of `file` as the disk spells it, for the import map (see {@link onDisk}).
 */
export function onDiskHref(file: URL): string {
  return toFileUrl(onDisk(file)).href;
}

/**
 * The file the first bundle replaces, and the file it is replaced with: the direct import of
 * CodeMirror's libraries, and the loader of the second script.
 */
const DIRECT_SOURCE = new URL("../packages/app/src/codemirror/source.ts", import.meta.url);
const SCRIPTED_SOURCE = new URL(
  "../packages/app/src/codemirror/scriptedSource.ts",
  import.meta.url,
);

/**
 * The same swap for the English messages of the screens that are rarely open (ADR-0275): the
 * direct source imports every slice, the scripted one asks the second script for them.
 */
const DIRECT_LAZY_SOURCE = new URL("../packages/app/src/messages/lazySource.ts", import.meta.url);
const SCRIPTED_LAZY_SOURCE = new URL(
  "../packages/app/src/messages/scriptedLazySource.ts",
  import.meta.url,
);

/**
 * The same swap for the JSON Schema writer: the core writes JSON Schema for the MCP tool list and
 * the Core API document, and the page never reads it, so the page's bundle carries a stand-in
 * that refuses instead of `@valibot/to-json-schema`.
 */
const DIRECT_JSON_SCHEMA = new URL("../packages/validation/src/jsonSchema.ts", import.meta.url);
const PAGE_JSON_SCHEMA = new URL("../packages/validation/src/pageJsonSchema.ts", import.meta.url);

/**
 * The same swap for the layout engines (#1264, the addendum to ADR-0130): `board.block.layout` is
 * planned by the collaboration server, so the page carries a stand-in that refuses instead of
 * the layered, force, tree and mind map layouts.
 */
const DIRECT_LAYOUT_RUN = new URL("../packages/model/src/blocks/layoutRun.ts", import.meta.url);
const PAGE_LAYOUT_RUN = new URL("../packages/model/src/blocks/pageLayoutRun.ts", import.meta.url);

/**
 * The same swap for Loro (ADR-0493, ADR-0507): the Deno processes start Loro from a raw import of
 * its WebAssembly bytes, which a browser bundle cannot take, and the page's content security
 * policy lets no WebAssembly compile, which the inline build does when it loads. The page holds
 * no document, so it carries a stand-in that refuses.
 */
const DIRECT_LORO = new URL("../packages/model/src/loroWasm.ts", import.meta.url);
const PAGE_LORO = new URL("../packages/model/src/pageLoro.ts", import.meta.url);

/**
 * The bare name of Loro for the first bundle. The bundle's own import map replaces the
 * workspace's, so `loro-crdt` would otherwise reach the library's bundler build, which asks for
 * `loro_wasm_bg.wasm` as a file the page's content security policy refuses and nothing serves
 * (#1863). It goes to the page's stand-in, the file the swap above names.
 */
const PAGE_LORO_NAMES: Readonly<Record<string, string>> = {
  "loro-crdt": onDiskHref(PAGE_LORO),
};

/**
 * Each file the first bundle replaces, with the file that replaces it: the direct source of
 * CodeMirror's view and commands, of the lazy messages, the JSON Schema writer, the layout
 * engines and Loro.
 */
export const FIRST_BUNDLE_SWAPS: readonly (readonly [URL, URL])[] = [
  [DIRECT_SOURCE, SCRIPTED_SOURCE],
  [DIRECT_LAZY_SOURCE, SCRIPTED_LAZY_SOURCE],
  [DIRECT_JSON_SCHEMA, PAGE_JSON_SCHEMA],
  [DIRECT_LAYOUT_RUN, PAGE_LAYOUT_RUN],
  [DIRECT_LORO, PAGE_LORO],
];

/**
 * The import map that builds the first bundle without CodeMirror's view and commands, and
 * without the lazy messages (both come from the second script), and without the JSON Schema
 * writer or the layout engines (the page does not use them).
 */
export function firstBundleImportMap(): string {
  return JSON.stringify({
    imports: {
      ...Object.fromEntries(
        FIRST_BUNDLE_SWAPS.map(([from, to]) => [onDiskHref(from), onDiskHref(to)]),
      ),
      ...PAGE_LORO_NAMES,
    },
  });
}

/**
 * The state package, which the second script takes from the first.
 */
export const SHARED_PACKAGE = "@codemirror/state";

/**
 * The other packages the second script takes from the first, by these names: React, its JSX
 * runtime and the kit, so the screens it carries draw with the page's one copy of each (#1282).
 */
export const SHARED_SCREEN_PACKAGES: readonly string[] = [
  "react",
  "react/jsx-runtime",
  "@notorious/ui/kit",
];

/**
 * Wraps the second script's bundle (an IIFE built with the shared packages external, which it
 * asks for with `require`) so that `require` answers the state package and the shared packages
 * the first script hands over, each only by its own name, and nothing else. The first script
 * opens the slot before it runs the text and closes it after.
 */
export function wrapSecondScript(bundle: string): string {
  if (/^\s*(import|export)\b/m.test(bundle)) {
    throw new FormatError({
      message: "the second script must be a plain script, with no import or export",
    });
  }
  const key = JSON.stringify(SHARED_PACKAGE);
  const names = JSON.stringify(SHARED_SCREEN_PACKAGES);
  return `(function(require){${bundle}\n})(function(name){` +
    `var handoff=globalThis[Symbol.for("notorious.codemirror.handoff")];` +
    `if(name===${key}&&handoff&&handoff.state)return handoff.state;` +
    `var shared=handoff&&handoff.shared;` +
    `if(${names}.indexOf(name)>=0&&shared&&Object.prototype.hasOwnProperty.call(shared,name))` +
    `return shared[name];` +
    `throw new Error("the second script asked for "+name)});\n`;
}

/**
 * The opening of the comment the bundler adds at the end of a script, gathering the license
 * comments of the packages in it.
 */
export const BUNDLED_LICENSES = "/*! Bundled license information:";

/**
 * A bundle without the bundler's gathered license comment at its end (#1201). Every build and
 * download carries `THIRD_PARTY_NOTICES.md`, which holds each package's license text and
 * copyright whole, so the partial copy at the end of the page's script is left out and its
 * bytes go to the page. Only a comment that closes the script is taken out; one anywhere
 * else, or a script without one, is left as it is.
 */
export function withoutBundledLicenses(bundle: string): string {
  const start = bundle.lastIndexOf(BUNDLED_LICENSES);
  if (start === -1) return bundle;
  const end = bundle.indexOf("*/", start);
  if (end === -1 || bundle.slice(end + 2).trim() !== "") return bundle;
  return `${bundle.slice(0, start).trimEnd()}\n`;
}

/**
 * The repository's root, where `deno bundle` runs.
 */
const ROOT = new URL("../", import.meta.url);

/**
 * Runs a Deno command in the repository's root as the disk spells it, stopping with its code when
 * it fails. Deno finds the workspace from the folder it runs in and names the workspace's packages
 * by that folder's spelling, so a bundle run from a folder spelled in other cases would name the
 * validation package one way and the files the entry imports another, and the import map would
 * miss the JSON Schema swap.
 */
async function run(args: string[]): Promise<void> {
  const output = await new Deno.Command(Deno.execPath(), {
    args,
    cwd: onDisk(ROOT),
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!output.success) Deno.exit(output.code);
}

/**
 * Makes the generated folder `folder` when it is missing, as in a fresh checkout or worktree, where
 * git keeps no empty folder; one already there is left as it is.
 */
export async function ensureFolder(folder: string): Promise<void> {
  await Deno.mkdir(folder, { recursive: true });
}

/**
 * Removes scratch file `path`, and does nothing when a failed step never wrote it.
 */
export async function removeScratch(path: string): Promise<void> {
  try {
    await Deno.remove(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

/**
 * Writes the first script to `firstPath` and the second to `secondPath`, each with a scratch file
 * beside it that is removed again. Nothing else is written, so a test can build the two into a
 * folder of its own and judge what it just built rather than what an earlier run left behind.
 */
export async function bundleScripts(firstPath: string, secondPath: string): Promise<void> {
  const map = `${firstPath}.map.json`;
  const second = `${secondPath}.raw`;
  try {
    await Deno.writeTextFile(map, firstBundleImportMap());
    // The first script, built with the import map that swaps in the scripted sources.
    await run([
      "bundle",
      "--platform",
      "browser",
      "--minify",
      "--import-map",
      map,
      "--output",
      firstPath,
      onDisk(ENTRY),
    ]);
    await Deno.writeTextFile(firstPath, withoutBundledLicenses(await Deno.readTextFile(firstPath)));
    // The second script, a plain script that takes the state package from the first at run time.
    await run([
      "bundle",
      "--platform",
      "browser",
      "--minify",
      "--format",
      "iife",
      ...[SHARED_PACKAGE, ...SHARED_SCREEN_PACKAGES].flatMap((name) => ["--external", name]),
      "--output",
      second,
      onDisk(SECOND_ENTRY),
    ]);
    await Deno.writeTextFile(secondPath, wrapSecondScript(await Deno.readTextFile(second)));
  } finally {
    await removeScratch(map);
    await removeScratch(second);
  }
}

/**
 * Writes the first and second scripts and the style sheet, then the ready marker.
 */
export async function bundlePage(): Promise<void> {
  // Scratch files stay in the generated folder, the one place the task may write.
  await ensureFolder(dirname(BUNDLE_PATH));
  await bundleScripts(BUNDLE_PATH, SECOND_BUNDLE_PATH);
  await run(["run", "-A", fromFileUrl(new URL("./tailwindPage.ts", import.meta.url))]);
  await Deno.writeTextFile(READY_PATH, new Date().toISOString());
  const size = async (path: string) => (await Deno.stat(path)).size;
  printLine(pageSizeLine({
    script: await size(BUNDLE_PATH),
    second: await size(SECOND_BUNDLE_PATH),
    styles: await size(join(dirname(BUNDLE_PATH), "page.css")),
  }));
}

if (import.meta.main) await bundlePage();
