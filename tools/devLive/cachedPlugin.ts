/**
 * @module
 * Makes a bundler plugin cheap to run again. esbuild keeps its parsed modules between rebuilds but
 * calls a plugin's resolve and load steps for every module each time, and the Deno plugin spends
 * about 3 seconds on that for this app's 4580 modules. This wrapper remembers each answer: a
 * resolution is kept until the process ends, and a file's load is kept until the file's
 * modification time or size changes, so a one file change reloads one file.
 */
import { dirname, fromFileUrl } from "@std/path";
import {
  type OnLoadArgs,
  type OnLoadOptions,
  type OnLoadResult,
  type OnResolveArgs,
  type OnResolveOptions,
  type OnResolveResult,
  type Plugin,
} from "esbuild";

/**
 * A plugin's answers kept between builds.
 */
export interface PluginCache {
  readonly resolves: Map<string, OnResolveResult>;
  readonly loads: Map<string, { readonly stamp: string; readonly result: OnLoadResult }>;
}

/**
 * An empty cache.
 */
export function newPluginCache(): PluginCache {
  return { resolves: new Map(), loads: new Map() };
}

/**
 * Whether `path` is a file on this machine rather than a remote module.
 */
function isLocalFile(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("/") || path.startsWith("file:");
}

/**
 * The esbuild loader for a local source file's extension, or null for any other kind.
 */
function loaderOf(path: string): "ts" | "tsx" | "js" | "jsx" | "json" | null {
  const extension = /\.([A-Za-z]+)$/.exec(path)?.[1]?.toLowerCase();
  switch (extension) {
    case "ts":
    case "mts":
      return "ts";
    case "tsx":
      return "tsx";
    case "js":
    case "mjs":
      return "js";
    case "jsx":
      return "jsx";
    case "json":
      return "json";
    default:
      return null;
  }
}

/**
 * The file system path of a local module's name, which may be a `file:` address.
 */
function localPath(path: string): string {
  return path.startsWith("file:") ? fromFileUrl(path) : path;
}

/**
 * The size and modification time of a local file as one string, or "gone".
 */
async function stampOf(path: string): Promise<string> {
  try {
    const details = await Deno.stat(path);
    return `${details.mtime?.getTime() ?? 0}:${details.size}`;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return "gone";
    throw error;
  }
}

type Answer<Result> = Promise<Result | null | undefined> | Result | null | undefined;

/**
 * The resolve step with its answers kept: the same import from the same file resolves once.
 */
function keptResolve(
  cache: PluginCache,
  callback: (args: OnResolveArgs) => Answer<OnResolveResult>,
): (args: OnResolveArgs) => Promise<OnResolveResult | null | undefined> {
  return async (args) => {
    const key = `${args.importer}\0${args.path}\0${args.kind}\0${args.namespace}`;
    const hit = cache.resolves.get(key);
    if (hit !== undefined) return hit;
    const result = await callback(args);
    if (result) cache.resolves.set(key, result);
    return result;
  };
}

/**
 * The load step with its answers kept while a file's stamp is the same. The loader behind the Deno
 * plugin keeps the text of a file it read once, so an edit would never show: a local source file
 * is read from disk here instead, and the plugin is asked only for modules that are not local.
 */
function keptLoad(
  cache: PluginCache,
  callback: (args: OnLoadArgs) => Answer<OnLoadResult>,
): (args: OnLoadArgs) => Promise<OnLoadResult | null | undefined> {
  return async (args) => {
    const local = isLocalFile(args.path);
    // Remote modules never change; a local file is kept while its stamp is the same.
    const stamp = local ? await stampOf(localPath(args.path)) : "fixed";
    const key = `${args.namespace}\0${args.path}\0${JSON.stringify(args.with)}`;
    const hit = cache.loads.get(key);
    if (hit !== undefined && hit.stamp === stamp && stamp !== "gone") return hit.result;
    const loader = local ? loaderOf(args.path) : null;
    const path = localPath(args.path);
    const result = loader === null
      ? await callback(args)
      : { contents: await Deno.readTextFile(path), loader, ["resolveDir"]: dirname(path) };
    if (result) cache.loads.set(key, { stamp, result });
    return result;
  };
}

/**
 * `inner` with its resolve and load answers kept in `cache`.
 */
export function cachedPlugin(inner: Plugin, cache: PluginCache): Plugin {
  return {
    name: inner.name,
    setup(build) {
      const proxy = new Proxy(build, {
        get(target, property, receiver) {
          if (property === "onResolve") {
            return (
              options: OnResolveOptions,
              callback: (args: OnResolveArgs) => Answer<OnResolveResult>,
            ) => target.onResolve(options, keptResolve(cache, callback));
          }
          if (property === "onLoad") {
            return (options: OnLoadOptions, callback: (args: OnLoadArgs) => Answer<OnLoadResult>) =>
              target.onLoad(options, keptLoad(cache, callback));
          }
          return Reflect.get(target, property, receiver);
        },
      });
      return inner.setup(proxy);
    },
  };
}
