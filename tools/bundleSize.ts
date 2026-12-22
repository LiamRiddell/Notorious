/**
 * @module
 * `deno task bundle:size`, a gate of `deno task verify` (ADR-0167): bundles the page and holds
 * the two scripts to what the split promised. CodeMirror's view and commands live in the second
 * script and none of them in the first, and both scripts are written. The first script has no
 * size budget (ADR-0327): its size and the second's are reported, for information. The typeface
 * files the build carries keep their budgets. The built
 * second script is also run, as the page runs it, with the first script's state package handed
 * through the slot with React, its JSX runtime and the kit, and must hand back the editor view, the
 * history extension, the editor parts and the screens it carries (#1282):
 * a script that bundles but does not run is caught here, not by a person opening an edit. When
 * anything of the second script reaches the first, the gate names the import chain that brought
 * it (`tools/firstScriptGraph.ts`, #1174).
 */
import { missedBudgets, readBudgetsFile } from "../benchmarks/budgetCheck.ts";
import * as state from "@codemirror/state";
import * as react from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as kit from "@notorious/ui/kit";
import {
  type Handoff,
  HANDOFF_KEY,
  isCodemirrorHost,
  readHost,
} from "../packages/app/src/codemirror/secondScriptLoader.ts";
import { LAZY_MESSAGES } from "../packages/app/src/messages/lazy.ts";
import { readSlices } from "../packages/app/src/messages/lazyHost.ts";
import { PLUGIN_WORDS } from "../apps/desktop/plugins/words.ts";
import { CJK_SCRIPTS, fontSliceFile, readFontManifest, SLICED_SCRIPTS } from "@notorious/protocol";
import { CJK_FONTS_FOLDER } from "./cjkFonts.ts";
import { type FontFile, KIT_FONTS, PAGE_FONTS } from "./kitStyles.ts";
import { BUNDLE_PATH, bundlePage, SECOND_BUNDLE_PATH } from "./bundlePage.ts";
import { firstScriptChains } from "./firstScriptGraph.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The sizes of the two built scripts, in bytes.
 */
export interface ScriptSizes {
  readonly first: number;
  readonly second: number;
}

/**
 * The problem when a script has no size, which means the bundle did not write it; none when both
 * were written. The sizes are otherwise information, never a budget (ADR-0327).
 */
export function writtenProblems(sizes: ScriptSizes): string[] {
  const written = [sizes.first, sizes.second].every((size) => Number.isFinite(size) && size > 0);
  return written ? [] : ["a script has no size: the bundle did not write it"];
}

/**
 * Strings that only CodeMirror's view writes: the class name of its editor and the words of the
 * error its update throws for a transaction from another state. A minified bundle keeps no module
 * names, but it keeps these, so they show which script holds the view. A theme of our own may
 * style the view's parts by their class names (the Mermaid source's `.cm-gutters`, #1412), so a
 * class name a theme styles is no marker.
 */
export const VIEW_MARKERS: readonly string[] = [
  "cm-editor",
  "doesn't start from the previous state",
];

/**
 * Whether CodeMirror's view is in the scripts where it belongs: in the second, and not in the
 * first. This is what the sizes stand for, and it holds however much else grows or shrinks
 * around it.
 */
export function contentProblems(scripts: { first: string; second: string }): string[] {
  const problems: string[] = [];
  for (const marker of VIEW_MARKERS) {
    if (!scripts.second.includes(marker)) {
      problems.push(`the second script lacks "${marker}": CodeMirror's view is not in it`);
    }
    if (scripts.first.includes(marker)) {
      problems.push(`the first script holds "${marker}": CodeMirror's view got back into it`);
    }
  }
  return problems;
}

/**
 * The WebAssembly files a script asks for by name, each once. The page is served from one page
 * and nothing else: the app's Content Security Policy lets nothing load or compile, and the
 * development server (`tools/pageDev.ts`) serves no `.wasm` file, so a page that asks for one
 * stops before it draws (#1863: Loro's `loro_wasm_bg.wasm` came back into the first script).
 */
export function wasmRequests(script: string): string[] {
  return [...new Set(script.match(/[\w.-]+\.wasm\b/g) ?? [])];
}

/**
 * The ways a script starts WebAssembly from bytes it holds, each once. A page whose Content
 * Security Policy has no `wasm-unsafe-eval` stops at the first of them, with a `CompileError`, and
 * the packaged app shows its crash screen (ADR-0507); no unit test or Storybook has that policy,
 * so the bundle and the policy are held together here.
 */
export function wasmCompiles(script: string): string[] {
  const found = script.match(/WebAssembly\s*\.\s*(?:compile|instantiate|Module)(?:Streaming)?\b/g);
  return [...new Set((found ?? []).map((text) => text.replace(/\s+/g, "")))];
}

/**
 * The problems of running `script` under the policy `csp`: a start of WebAssembly the policy does
 * not allow, or a policy that allows `unsafe-eval` at all.
 */
export function compileProblems(script: string, csp: string): string[] {
  const problems: string[] = [];
  const sources = csp.split(/[\s;]+/);
  if (sources.includes("'unsafe-eval'")) problems.push("the policy allows 'unsafe-eval'");
  if (sources.includes("'wasm-unsafe-eval'")) return problems;
  for (const call of wasmCompiles(script)) {
    problems.push(`the script calls ${call} and the policy has no 'wasm-unsafe-eval'`);
  }
  return problems;
}

/**
 * What a person is told when the first script holds CodeMirror's view and no import reaches it:
 * the bundle did not apply the import map that swaps the direct source out, as when the map's
 * addresses and the bundle's are spelled differently (#1174).
 */
export const UNSWAPPED =
  "the first script holds CodeMirror's view, yet no import reaches it: the bundle did not apply " +
  "the import map in tools/bundlePage.ts (its addresses must be spelled as the bundle names the files)";

/**
 * The content problems with the import chains that explain them: each chain by which the first
 * script reaches a module of the second (`tools/firstScriptGraph.ts`), and, when the first script
 * holds the view but no chain reaches it, why that can be.
 */
export function chainProblems(content: readonly string[], chains: readonly string[]): string[] {
  const viewInFirst = content.some((problem) => problem.startsWith("the first script holds"));
  return [...content, ...chains, ...(viewInFirst && chains.length === 0 ? [UNSWAPPED] : [])];
}

/**
 * The budget misses for the typeface files the build carries, in megabytes (1,000,000 bytes).
 * The page's scripts have no size budget (ADR-0327).
 */
export function budgetProblems(
  file: unknown,
  fonts?: number,
  cjk?: CjkFontSizes,
  inline?: number,
  scripts?: CjkFontSizes,
): string[] {
  return missedBudgets(file, [
    ...(fonts === undefined ? [] : [{ id: "app.fonts.size", value: fonts / 1_000_000 }]),
    ...(inline === undefined ? [] : [{ id: "app.fonts.inline.size", value: inline / 1_000_000 }]),
    ...(cjk === undefined ? [] : [
      { id: "app.fonts.cjk.size", value: cjk.total / 1_000_000 },
      { id: "app.fonts.cjk.slice.size", value: cjk.largest / 1_000_000 },
    ]),
    ...(scripts === undefined ? [] : [
      { id: "app.fonts.scripts.size", value: scripts.total / 1_000_000 },
      { id: "app.fonts.scripts.slice.size", value: scripts.largest / 1_000_000 },
    ]),
  ]);
}

/**
 * The sizes of the CJK font files the build carries (ADR-0261), in bytes: all of them, which
 * the installer holds but the page never does, and the largest single slice, which is the most a
 * first CJK text costs one request. Neither is in the page's scripts.
 */
export interface CjkFontSizes {
  readonly total: number;
  readonly largest: number;
}

/**
 * The sizes of the slice files the manifest lists for `scripts` (the CJK ones unless named), or
 * NaN for both where the manifest cannot be read or a file is missing.
 */
export async function cjkFontBytes(
  folder: URL = CJK_FONTS_FOLDER,
  scripts: readonly string[] = CJK_SCRIPTS,
): Promise<CjkFontSizes> {
  const none = { total: Number.NaN, largest: Number.NaN };
  const wanted = new Set(scripts);
  try {
    const read = readFontManifest(await Deno.readTextFile(new URL("manifest.json", folder)));
    if (!read.ok) return none;
    const listed = read.manifest.scripts.filter((script) => wanted.has(script.id));
    const sizes = await Promise.all(
      listed.flatMap((script) => script.slices).map(async (slice) =>
        (await Deno.stat(new URL(fontSliceFile(slice.id), folder))).size
      ),
    );
    return { total: sizes.reduce((sum, size) => sum + size, 0), largest: Math.max(0, ...sizes) };
  } catch (error) {
    // A build without the CJK fonts, or a slice not there, carries none.
    if (error instanceof Deno.errors.NotFound) return none;
    throw error;
  }
}

/**
 * The sizes of the canvas faces' and the script faces' slice files (ADR-0415): all of them, which
 * the installer holds and the core hands the page a slice at a time, and the largest, the most one
 * request hands over. NaN for both where the manifest cannot be read or a file is missing.
 */
export function scriptFontBytes(folder: URL = CJK_FONTS_FOLDER): Promise<CjkFontSizes> {
  const cjk = new Set<string>(CJK_SCRIPTS);
  return cjkFontBytes(folder, SLICED_SCRIPTS.filter((script) => !cjk.has(script)));
}

/**
 * The bytes of some typeface files, or NaN where a file cannot be read.
 */
async function bytesOf(fonts: readonly FontFile[]): Promise<number> {
  const folder = new URL("../packages/ui/fonts/", import.meta.url);
  try {
    const sizes = await Promise.all(
      fonts.map(async (font) => (await Deno.stat(new URL(font.file, folder))).size),
    );
    return sizes.reduce((sum, size) => sum + size, 0);
  } catch (error) {
    // A typeface file that is not there has no size to count.
    if (error instanceof Deno.errors.NotFound) return Number.NaN;
    throw error;
  }
}

/**
 * The bytes of all the typeface files the build carries (ADR-0252, ADR-0263): the kit's two,
 * written into the page, and the block faces the core hands over. NaN where a file cannot be read.
 */
export function fontBytes(): Promise<number> {
  return bytesOf(KIT_FONTS);
}

/**
 * The bytes of the typeface files written into the page itself (ADR-0263), before base64: the
 * kit's two. NaN where a file cannot be read.
 */
export function inlineFontBytes(): Promise<number> {
  return bytesOf(PAGE_FONTS);
}

/**
 * Runs the built second script as the page runs it, with `stateModule` handed through the slot
 * on `scope`, and answers whether it handed back the libraries. The slot is closed after.
 */
export function runSecondScript(text: string, scope: object, stateModule: typeof state): boolean {
  return isCodemirrorHost(runForResult(text, scope, stateModule));
}

/**
 * The packages the page hands the second script besides the state package, by the names it asks
 * for them (`SHARED_SCREEN_PACKAGES`).
 */
const SHARED_MODULES: Readonly<Record<string, unknown>> = Object.freeze({
  react,
  "react/jsx-runtime": jsxRuntime,
  "@notorious/ui/kit": kit,
});

/**
 * Runs the built second script as the page runs it and answers what it handed back.
 */
function runForResult(text: string, scope: object, stateModule: typeof state): unknown {
  const handoff: Handoff = { state: stateModule, shared: SHARED_MODULES };
  Reflect.set(scope, HANDOFF_KEY, handoff);
  try {
    new Function(text)();
    return handoff.result;
  } finally {
    Reflect.deleteProperty(scope, HANDOFF_KEY);
  }
}

/**
 * The bytes of the English messages the second script carries (ADR-0275), as the text they are
 * written in. They are in the second script so the first does not hold them, and are not part of
 * what the split moved, so the split's promise is measured on the second script without them.
 */
export function lazyMessagesBytes(): number {
  return new TextEncoder().encode(JSON.stringify(LAZY_MESSAGES)).length +
    new TextEncoder().encode(JSON.stringify(PLUGIN_WORDS.map((slice) => slice.english))).length;
}

/**
 * The names in `expected` whose messages `handed` lacks, whole or in part.
 */
function missingFrom(
  handed: Readonly<Record<string, Readonly<Record<string, string>>>>,
  expected: readonly (readonly [string, Readonly<Record<string, string>>])[],
): string[] {
  return expected.filter(([name, messages]) =>
    !Object.hasOwn(handed, name) ||
    Object.keys(messages).some((id) => !Object.hasOwn(handed[name] ?? {}, id))
  ).map(([name]) => name);
}

/**
 * The slices of English messages (ADR-0275) and the plugins' words (ADR-0401) the second script
 * failed to hand back whole: each slice the app has, and each composed plugin's words, must be
 * there with every message it has. A plugin's is named `plugin <id>`.
 */
function missingMessages(result: unknown): string[] {
  const host = isCodemirrorHost(result);
  const handed = readSlices(host ? Reflect.get(result, "messages") : {});
  const plugins = readSlices(host ? Reflect.get(result, "pluginWords") : {});
  return [
    ...missingFrom(handed, Object.entries(LAZY_MESSAGES)),
    ...missingFrom(plugins, PLUGIN_WORDS.map((slice) => [slice.plugin, slice.english]))
      .map((plugin) => `plugin ${plugin}`),
  ];
}

/**
 * Every problem with the second script when it is run: it throws, or hands back nothing usable,
 * or leaves out English messages that the first script no longer carries.
 */
export function runProblems(text: string, scope: object, stateModule: typeof state): string[] {
  try {
    const result = runForResult(text, scope, stateModule);
    if (!isCodemirrorHost(result)) {
      return [
        "the second script ran but handed back no editor view, history extension or editor parts",
      ];
    }
    if (readHost(result).screens === undefined) {
      return ["the second script ran but handed back no crash screen or crash Details"];
    }
    const missing = missingMessages(result);
    return missing.length === 0 ? [] : [
      `the second script handed back no messages for the slice(s) ${missing.join(", ")}`,
    ];
  } catch (thrown) {
    const reason = thrown instanceof Error ? thrown.message : String(thrown);
    return [`the second script threw when run: ${reason}`];
  }
}

if (import.meta.main) {
  await bundlePage();
  const first = (await Deno.stat(BUNDLE_PATH)).size;
  const secondText = await Deno.readTextFile(SECOND_BUNDLE_PATH);
  const second = new TextEncoder().encode(secondText).length;
  const problems = [
    ...chainProblems(
      contentProblems({ first: await Deno.readTextFile(BUNDLE_PATH), second: secondText }),
      await firstScriptChains(),
    ),
    ...writtenProblems({ first, second }),
    ...budgetProblems(
      await readBudgetsFile(),
      await fontBytes(),
      await cjkFontBytes(),
      await inlineFontBytes(),
      await scriptFontBytes(),
    ),
    ...runProblems(secondText, globalThis, state),
  ];
  if (problems.length > 0) {
    printError(`Bundle size: ${problems.length} problem(s)\n${problems.join("\n")}`);
    Deno.exit(1);
  }
  printLine(
    `Bundle size: first script ${first} bytes, second script ${second} bytes ` +
      `(${lazyMessagesBytes()} of them English messages), and it runs.`,
  );
}
