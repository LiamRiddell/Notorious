/**
 * @module
 * The part of hot apply that runs inside the development page (ADR-0641, docs/architecture/
 * dev-feedback.md, Hot apply). It is the first module of the page's own build, so React Refresh's
 * hook is in place before React DOM starts. Each component file registers what it holds
 * (`notoriousHot.register`, appended by the build); a patch of one file is loaded as a module,
 * checked, and swapped in with React Refresh, which re-renders the components of the swapped
 * families and keeps their state when their hooks are the same.
 *
 * Nothing here throws to its caller: `applyPatch` answers an outcome, and an outcome that is not
 * `applied` leaves the page as it was (a failed swap is undone) for the live client to reload.
 */
/// <reference path="./reactRefresh.d.ts" />
import * as Refresh from "react-refresh/runtime";
import { ArgumentError } from "@notorious/validation/errors";
import { HOT_SWAP_AFTER_EVENT, HOT_SWAP_BEFORE_EVENT } from "./hotEvents.ts";

/**
 * What the page keeps of one registered file.
 */
interface RegisteredFile {
  exports: Record<string, unknown>;
  components: Record<string, unknown>;
  readonly dependencies: Record<string, unknown>;
}

/**
 * What a patch module hands the page beside its own exports.
 */
interface PatchModule {
  readonly __notoriousHotModule?: {
    readonly components: Record<string, unknown>;
    readonly signatures: Record<string, string>;
  };
  readonly [name: string]: unknown;
}

/**
 * The answer to a patch: it was applied, or the page was left as it was and the reason is in
 * plain words.
 */
export type HotOutcome =
  | { readonly state: "applied"; readonly names: readonly string[] }
  | {
    readonly state: "refused";
    readonly reason: string;
    /**
     * True when the swap was undone but the page's own error boundary had already drawn its
     * failure, which an undo cannot take back: the page should reload at once.
     */
    readonly damaged?: true;
  };

const files = new Map<string, RegisteredFile>();

/**
 * Whether `value` can be a component: a function, or a memo or forward ref object.
 */
function isComponentValue(value: unknown): boolean {
  if (typeof value === "function") return true;
  return typeof value === "object" && value !== null && "$$typeof" in value;
}

/**
 * Records the signature of a component: the hook calls it makes, so Refresh keeps its state while
 * they are the same and resets it when they change.
 */
function sign(value: unknown, signature: string | undefined): void {
  if (signature !== undefined && isComponentValue(value)) {
    Refresh.setSignature(value, signature);
  }
}

/**
 * Puts a component under its family, `key#Name`, so a later registration under the same name is
 * an update of it.
 */
function family(value: unknown, key: string, name: string): void {
  if (isComponentValue(value)) Refresh.register(value, `${key}#${name}`);
}

/**
 * Called by each component file's build epilogue when the file first runs.
 */
function register(
  key: string,
  exports: Record<string, unknown>,
  components: Record<string, unknown>,
  signatures: Record<string, string>,
  dependencies: Record<string, unknown>,
): void {
  files.set(key, { exports, components: { ...components }, dependencies });
  for (const [name, value] of Object.entries(components)) {
    family(value, key, name);
    sign(value, signatures[name]);
  }
}

/**
 * The module a patched file imports `specifier` as, which is the instance the page already runs.
 */
function dependency(key: string, specifier: string): unknown {
  const file = files.get(key);
  const found = file?.dependencies[specifier];
  if (found === undefined) {
    throw new ArgumentError({ message: `the page holds no module ${specifier} for ${key}` });
  }
  return found;
}

/**
 * The deepest an export is searched for a function, and the most values looked at.
 */
const MAX_SEARCH_DEPTH = 8;
const MAX_SEARCHED_VALUES = 5_000;

/**
 * Whether `value` is, or holds at any depth, a function. JSON leaves a function out, so two tables
 * that differ only in their functions would read as equal; such a table is not plain data. A
 * table too deep or too large to search is taken to hold one.
 */
function holdsFunction(value: unknown): boolean {
  const seen = new Set<unknown>();
  const look = (item: unknown, depth: number): boolean => {
    if (typeof item === "function") return true;
    if (typeof item !== "object" || item === null) return false;
    if (seen.has(item)) return false;
    if (depth >= MAX_SEARCH_DEPTH || seen.size >= MAX_SEARCHED_VALUES) return true;
    seen.add(item);
    return Object.values(item).some((inner) => look(inner, depth + 1));
  };
  return look(value, 0);
}

/**
 * Whether two exports are plain data with the same content (a table of names, a list of steps), so
 * a patch that holds a fresh copy of it changes nothing for the modules that hold the old one.
 */
function sameData(was: unknown, next: unknown): boolean {
  if (typeof was !== "object" || typeof next !== "object" || was === null || next === null) {
    return false;
  }
  if ("$$typeof" in was || "$$typeof" in next) return false;
  if (holdsFunction(was) || holdsFunction(next)) return false;
  try {
    return JSON.stringify(was) === JSON.stringify(next);
  } catch (error) {
    // Data that cannot be written as JSON (a cycle, a BigInt) is not compared; it is refused.
    if (error instanceof TypeError) return false;
    throw error;
  }
}

/**
 * The reason `next` may not take the place of the file's export `name`, or null when it may. A
 * component is swapped. A function that is not a component is not compared here: the server
 * refused the patch unless every such declaration of the file was the same text as the page runs
 * (`plainValueRefusal`), so a changed function export never reaches this check; the page's copy came
 * out of the bundler and a patch out of a transform, so their text cannot be compared in the page.
 * Any other export stays the page's old value in every module that imported it, so it is allowed to
 * differ only when it is the same value or plain data (no function in it, at any depth) with the
 * same content.
 */
function exportRefusal(
  name: string,
  was: unknown,
  next: unknown,
  isComponent: boolean,
): string | null {
  if (isComponent && isComponentValue(next)) return null;
  if (typeof was === "function" && typeof next === "function") return null;
  if (Object.is(was, next) || sameData(was, next)) return null;
  return `the export ${name} is not a component and it changed`;
}

/**
 * Checks `module` against what the page holds for `key`; a reason, or null when it can be applied.
 */
function refusal(file: RegisteredFile, module: PatchModule): string | null {
  const hot = module.__notoriousHotModule;
  if (hot === undefined) return "the patch does not say what it holds";
  const componentValues = new Set(Object.values(hot.components));
  for (const name of Object.keys(file.exports)) {
    if (name === "__notoriousHotModule" || name === "__hotSelf") continue;
    if (!(name in module)) return `the export ${name} was removed`;
    const isComponent = componentValues.has(module[name]);
    const reason = exportRefusal(name, file.exports[name], module[name], isComponent);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Registers the patch's components under their families and signatures.
 */
function install(key: string, hot: NonNullable<PatchModule["__notoriousHotModule"]>): void {
  for (const [name, value] of Object.entries(hot.components)) {
    if (value === undefined) continue;
    family(value, key, name);
    sign(value, hot.signatures[name]);
  }
}

/**
 * Registers `before`'s components again, last, so Refresh runs the earlier versions: the undo of
 * a swap that failed.
 */
function restore(key: string, before: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(before)) {
    if (value !== undefined) family(value, key, name);
  }
}

/**
 * Loads the patch at `url`, checks it and swaps it in. The page's events around the swap let the
 * overlay see the old look and the new one.
 */
async function applyPatch(key: string, url: string): Promise<HotOutcome> {
  const file = files.get(key);
  if (file === undefined) {
    return { state: "refused", reason: "the page does not know this file yet" };
  }
  let module: PatchModule;
  try {
    module = await import(/* @vite-ignore */ url);
  } catch (error) {
    return { state: "refused", reason: `the new code failed when it ran: ${describe(error)}` };
  }
  const hot = module.__notoriousHotModule;
  const reason = refusal(file, module);
  if (reason !== null || hot === undefined) {
    return { state: "refused", reason: reason ?? "the patch does not say what it holds" };
  }
  return await swap(key, file, hot, module);
}

/**
 * Runs `work` and answers the errors the page reported while it ran and for a moment after, which
 * is when React draws the swapped components: a component that throws as it renders is reported
 * by React to the window, not thrown to this call.
 */
async function reportedDuring(work: () => void): Promise<unknown[]> {
  const reported: unknown[] = [];
  const hear = (event: Event) => reported.push(event instanceof ErrorEvent ? event.error : event);
  // An error an error boundary caught is not reported to the window; React logs it to the console
  // with the error itself as an argument, which is what is listened for.
  const sink = globalThis.console;
  const original = sink.error;
  sink.error = (...values: unknown[]) => {
    for (const value of values) if (value instanceof Error) reported.push(value);
    original.apply(sink, values);
  };
  globalThis.addEventListener("error", hear);
  try {
    work();
    // React Refresh schedules the re-render as a microtask; a timer after it sees its outcome.
    await new Promise<void>((done) => setTimeout(done, 0));
  } finally {
    globalThis.removeEventListener("error", hear);
    sink.error = original;
  }
  return reported;
}

/**
 * Swaps the checked patch in with React Refresh and keeps what the page now holds for the file. A
 * swap that threw, or whose components threw as they rendered, is undone and refused.
 */
async function swap(
  key: string,
  file: RegisteredFile,
  hot: NonNullable<PatchModule["__notoriousHotModule"]>,
  module: PatchModule,
): Promise<HotOutcome> {
  // Steps: tell the overlay the old look is showing, install and refresh while listening for
  // errors, undo and refuse on any, else keep the new components and tell the new look is showing.
  const before = file.components;
  globalThis.dispatchEvent(new Event(HOT_SWAP_BEFORE_EVENT));
  let reported: unknown[];
  try {
    reported = await reportedDuring(() => {
      install(key, hot);
      Refresh.performReactRefresh();
    });
  } catch (error) {
    undo(key, before);
    return { state: "refused", reason: `the swap failed: ${describe(error)}` };
  }
  if (reported.length > 0) {
    undo(key, before);
    return {
      state: "refused",
      reason: `the new code failed as it rendered: ${describe(reported[0])}`,
      damaged: true,
    };
  }
  file.components = { ...hot.components };
  file.exports = { ...module };
  globalThis.dispatchEvent(new Event(HOT_SWAP_AFTER_EVENT));
  return { state: "applied", names: Object.keys(hot.components) };
}

/**
 * Puts the earlier components back after a swap that threw; a failure of the undo itself is
 * heard by the page's watchdog, and the live client reloads the page next in any case.
 */
function undo(key: string, before: Record<string, unknown>): void {
  try {
    restore(key, before);
    Refresh.performReactRefresh();
  } catch (error) {
    reportError(error);
  }
}

/**
 * A thrown value as a short line, without a stack.
 */
function describe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replaceAll(/\s+/g, " ").slice(0, 200);
}

/**
 * What the live client and the build epilogues call.
 */
export interface NotoriousHot {
  readonly register: typeof register;
  readonly dependency: typeof dependency;
  readonly applyPatch: typeof applyPatch;
}

Refresh.injectIntoGlobalHook(globalThis);
Reflect.set(
  globalThis,
  "notoriousHot",
  { register, dependency, applyPatch } satisfies NotoriousHot,
);
