/**
 * @module
 * The esbuild plugin that makes the page's own build ready for hot apply (ADR-0641,
 * docs/architecture/dev-feedback.md, Hot apply). It does two things and only in the development
 * build. The page entry gets the runtime as its first import, so React Refresh's hook is in place
 * before React DOM starts; and each component file the patch rules allow gets an epilogue that
 * registers its components and the modules it imports with the runtime.
 */
import { basename, dirname, fromFileUrl } from "@std/path";
import { type Plugin } from "esbuild";
import { BASELINES, hotKey, isHotFile, registrationEpilogue, unsafeReason } from "./hotSource.ts";

const RUNTIME = fromFileUrl(new URL("./hotRuntime.ts", import.meta.url));

/**
 * The variable that turns hot apply off (`off`), so the page reloads as it did before it, which is
 * how the before readings of ADR-0641 are taken.
 */
export const HOT_APPLY_VARIABLE = "NOTORIOUS_DEV_HOT";

/**
 * Whether hot apply is on: it is unless the variable says `off`.
 */
export function hotApplyEnabled(
  value: string | undefined = Deno.env.get(HOT_APPLY_VARIABLE),
): boolean {
  return value !== "off";
}

/**
 * The plugin, for the repository at `root` and the page entry at `entry`.
 */
export function hotPlugin(root: string, entry: string): Plugin {
  const entryPath = entry.replaceAll("\\", "/").toLowerCase();
  // A file's answer is kept until its size or modification time changes, as the load cache does,
  // so a rebuild after a one file change reads one file.
  const answers = new Map<string, { stamp: string; contents: string | null }>();
  const answer = async (path: string): Promise<string | null> => {
    const details = await Deno.stat(path);
    const stamp = `${details.mtime?.getTime() ?? 0}:${details.size}`;
    const kept = answers.get(path);
    if (kept?.stamp === stamp) return kept.contents;
    const text = await Deno.readTextFile(path);
    BASELINES.seed(hotKey(root, path), text);
    // A file a patch would refuse is left as it is: its edits reload the tab.
    const contents = unsafeReason(text) !== null
      ? null
      : `${text}${registrationEpilogue(hotKey(root, path), text, `./${basename(path)}`)}`;
    answers.set(path, { stamp, contents });
    return contents;
  };
  return {
    name: "hot-apply",
    setup(build) {
      build.onLoad({ filter: /\.(ts|tsx)$/ }, async (args) => {
        const path = args.path.replaceAll("\\", "/");
        if (path.toLowerCase() === entryPath) {
          const text = await Deno.readTextFile(args.path);
          return {
            contents: `import ${JSON.stringify(RUNTIME.replaceAll("\\", "/"))};\n${text}`,
            loader: path.endsWith("x") ? "tsx" : "ts",
            ["resolveDir"]: dirname(args.path),
          };
        }
        if (!isHotFile(root, path)) return null;
        const contents = await answer(args.path);
        if (contents === null) return null;
        return { contents, loader: "tsx", ["resolveDir"]: dirname(args.path) };
      });
    },
  };
}
