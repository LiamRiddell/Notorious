/**
 * @module
 * The esbuild plugin that anchors the development page's host elements to their source
 * (docs/architecture/dev-feedback.md, Element anchoring). It does one thing: it answers the
 * `jsxImportSource` that esbuild's `jsxDev` mode imports with `anchorRuntime.ts`, so every JSX
 * element of the repository's own code carries `data-nv-src`. `anchoredOptions` are the build
 * options that turn it on; a build that does not use them is the plain one.
 */
import { fromFileUrl } from "@std/path";
import type * as esbuild from "esbuild";

/**
 * The import source the anchored build asks for. It names no package: only the plugin answers it.
 */
export const ANCHOR_IMPORT_SOURCE = "notorious-dev-anchor";

const RUNTIME = fromFileUrl(new URL("./anchorRuntime.ts", import.meta.url));

/**
 * The plugin: it resolves the anchored build's JSX runtime to `anchorRuntime.ts`.
 */
export function anchorPlugin(): esbuild.Plugin {
  return {
    name: "dev-anchor",
    setup(build) {
      build.onResolve(
        { filter: /^notorious-dev-anchor\/jsx-dev-runtime$/ },
        () => ({ path: RUNTIME }),
      );
    },
  };
}

/**
 * The JSX options of an anchored build: the development form of the automatic runtime, imported
 * from the plugin's source, with file names relative to `workingDirectory`.
 */
export function anchoredOptions(workingDirectory: string): esbuild.BuildOptions {
  return {
    jsx: "automatic",
    jsxDev: true,
    jsxImportSource: ANCHOR_IMPORT_SOURCE,
    ["absWorkingDir"]: workingDirectory,
  };
}
