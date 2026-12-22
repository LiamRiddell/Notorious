/**
 * @module
 * The page's two scripts built by esbuild's incremental context instead of a new `deno bundle`
 * each time (docs/architecture/dev-feedback.md, Live updates). Deno's plugin for esbuild resolves
 * and loads modules; `cachedPlugin` remembers its answers, so a rebuild after a one file change
 * reads that one file and takes about half a second where a fresh bundle of the 4580 modules took
 * 4 to 17. The first script gets the same swaps `deno task bundle` gives it (the page's stand-ins
 * for CodeMirror's view, the JSON Schema writer, the layout engines and Loro); the second is a
 * plain script that asks for the shared packages with `require`, as `wrapSecondScript` expects.
 * Output is not minified: this is for the development page only.
 */
import { dirname, fromFileUrl } from "@std/path";
import * as esbuild from "esbuild";
import { denoPlugin } from "@deno/esbuild-plugin";
import {
  BUNDLE_PATH,
  ENTRY,
  FIRST_BUNDLE_SWAPS,
  onDisk,
  SECOND_BUNDLE_PATH,
  SHARED_PACKAGE,
  SHARED_SCREEN_PACKAGES,
  wrapSecondScript,
} from "../bundlePage.ts";
import { type BuildReading } from "./buildOutput.ts";
import { MAX_ERROR_CHARACTERS } from "./events.ts";
import { cachedPlugin, newPluginCache } from "./cachedPlugin.ts";
import { anchoredOptions, anchorPlugin } from "./anchorPlugin.ts";
import { DEV_BUNDLE_MARKER } from "./devBundleMarker.ts";
import { hotApplyEnabled, hotPlugin } from "./hotPlugin.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const SECOND_ENTRY = new URL("../../apps/desktop/plugins/secondScript.ts", import.meta.url);

/**
 * A path as one comparable spelling: forward slashes, lower case.
 */
export function samePath(path: string): string {
  return path.replaceAll("\\", "/").toLowerCase();
}

/**
 * The plugin that gives the first script its stand-ins: a file the swaps name loads the stand-in's
 * text instead, from the stand-in's own folder, and Loro's bare name goes to its stand-in.
 */
export function swapPlugin(
  swaps: readonly (readonly [URL, URL])[],
  loroStandIn: string,
): esbuild.Plugin {
  const byFile = new Map(swaps.map(([from, to]) => [samePath(onDisk(from)), onDisk(to)]));
  return {
    name: "page-swaps",
    setup(build) {
      build.onResolve({ filter: /^loro-crdt$/ }, () => ({ path: loroStandIn }));
      build.onLoad({ filter: /\.(ts|tsx)$/ }, async (args) => {
        const replacement = byFile.get(samePath(args.path));
        if (replacement === undefined) return null;
        return {
          contents: await Deno.readTextFile(replacement),
          loader: replacement.endsWith("x") ? "tsx" : "ts",
          ["resolveDir"]: dirname(replacement),
        };
      });
    },
  };
}

/**
 * A reading of the build's problems: the first few, each with its place, in plain lines.
 */
export function readingOfErrors(errors: readonly esbuild.Message[]): BuildReading {
  const lines = errors.slice(0, 6).map((error) => {
    const where = error.location === null
      ? ""
      : `${error.location.file}:${error.location.line}:${error.location.column}\n${error.location.lineText.trim()}\n`;
    return `error: ${error.text}\n${where}`;
  });
  return { state: "error", message: lines.join("\n").slice(0, MAX_ERROR_CHARACTERS) };
}

/**
 * One incremental build the page watcher can run again and again.
 */
export interface IncrementalBuild {
  rebuild(): Promise<BuildReading>;
  dispose(): Promise<void>;
}

/**
 * Starts the first script's context. With `anchors` on (the dev feedback tool is on) every host
 * element of the repository's code carries `data-nv-src` (see `anchorPlugin`); off, the build is
 * the plain one.
 */
export async function startFirstBuild(anchors = false): Promise<IncrementalBuild> {
  const loro = onDisk(new URL("../../packages/model/src/pageLoro.ts", import.meta.url));
  const cache = newPluginCache();
  const context = await esbuild.context({
    plugins: [
      swapPlugin(FIRST_BUNDLE_SWAPS, loro),
      ...(anchors ? [anchorPlugin()] : []),
      // Component files tell the page what they hold, so an edit can be swapped in place.
      ...(hotApplyEnabled() ? [hotPlugin(ROOT, onDisk(ENTRY))] : []),
      cachedPlugin(denoPlugin({ configPath: `${ROOT}deno.json`, preserveJsx: anchors }), cache),
    ],
    entryPoints: [onDisk(ENTRY)],
    bundle: true,
    format: "esm",
    platform: "browser",
    outfile: BUNDLE_PATH,
    ...(anchors ? anchoredOptions(ROOT) : { jsx: "automatic", jsxImportSource: "react" }),
    // The bundle is shared with the desktop app, which refuses it by this first line.
    banner: { js: DEV_BUNDLE_MARKER },
    logLevel: "silent",
  });
  return wrap(context, () => Promise.resolve());
}

/**
 * Starts the second script's context: an IIFE with the shared packages left external, wrapped
 * after each build so its `require` answers them.
 */
export async function startSecondBuild(): Promise<IncrementalBuild> {
  const raw = `${SECOND_BUNDLE_PATH}.raw`;
  const cache = newPluginCache();
  const context = await esbuild.context({
    plugins: [cachedPlugin(denoPlugin({ configPath: `${ROOT}deno.json` }), cache)],
    entryPoints: [onDisk(SECOND_ENTRY)],
    bundle: true,
    format: "iife",
    platform: "browser",
    external: [SHARED_PACKAGE, ...SHARED_SCREEN_PACKAGES],
    outfile: raw,
    jsx: "automatic",
    jsxImportSource: "react",
    logLevel: "silent",
  });
  return wrap(context, async () => {
    await Deno.writeTextFile(SECOND_BUNDLE_PATH, wrapSecondScript(await Deno.readTextFile(raw)));
  });
}

function wrap(context: esbuild.BuildContext, finish: () => Promise<void>): IncrementalBuild {
  return {
    async rebuild() {
      try {
        const result = await context.rebuild();
        await finish();
        return result.errors.length > 0
          ? readingOfErrors(result.errors)
          : { state: "ok", message: "" };
      } catch (error) {
        // esbuild rejects with the build's errors when a module does not parse or resolve.
        const errors = Reflect.get(Object(error), "errors");
        if (Array.isArray(errors)) return readingOfErrors(errors);
        throw error;
      }
    },
    dispose: () => context.dispose(),
  };
}

/**
 * Stops the esbuild service that the contexts share.
 */
export function stopBuilds(): Promise<void> {
  return esbuild.stop();
}
