/**
 * @module
 * Checks that every relative link in the repository's Markdown points at a file that
 * exists, so the plan in `docs/` never sends a reader (or an agent) to a missing page.
 */
import { dirname, join, relative, SEPARATOR } from "@std/path";
import { printError, printLine } from "./terminal.ts";
import { isExpected } from "@notorious/validation/errors";

/**
 * One broken link.
 */
export interface BrokenLink {
  readonly file: string;
  readonly line: number;
  readonly target: string;
}

const LINK = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/**
 * Finds the relative link targets in Markdown text, skipping code fences and URLs.
 */
export function linkTargets(markdown: string): { line: number; target: string }[] {
  const found: { line: number; target: string }[] = [];
  let fenced = false;
  markdown.split(/\r?\n/).forEach((text, index) => {
    if (/^\s*(```|~~~)/.test(text)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    for (const match of text.replaceAll(/`[^`]*`/g, "").matchAll(LINK)) {
      const raw = match[1] ?? "";
      // A fact placeholder (`{{link.site}}`) is filled in when a post is made, so it is not a path.
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#") || raw.startsWith("{{")) continue;
      const target = raw.split("#")[0] ?? "";
      if (target !== "") found.push({ line: index + 1, target: decodeURI(target) });
    }
  });
  return found;
}

async function* markdownFiles(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) {
      if (
        entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "fixtures"
      ) continue;
      yield* markdownFiles(path);
    } else if (entry.isFile && entry.name.endsWith(".md")) yield path;
  }
}

/**
 * Whether a failed `Deno.stat` says the path is not there: missing, under a file, a name with a
 * NUL in it, or a name the disk cannot hold. Windows reports a reserved character or a name too
 * long as a plain error whose code is `ENOENT`, and Linux one too long as `ENAMETOOLONG`.
 */
export function isUnreachable(error: unknown): boolean {
  if (isExpected(error, [Deno.errors.NotFound, Deno.errors.NotADirectory, TypeError])) {
    return true;
  }
  const code = error instanceof Error ? Reflect.get(error, "code") : undefined;
  return code === "ENOENT" || code === "ENOTDIR" || code === "ENAMETOOLONG";
}

/**
 * Checks every Markdown file under `root`.
 */
export async function checkLinks(root: string): Promise<BrokenLink[]> {
  const broken: BrokenLink[] = [];
  for await (const file of markdownFiles(root)) {
    for (const { line, target } of linkTargets(await Deno.readTextFile(file))) {
      const path = join(dirname(file), target);
      try {
        await Deno.stat(path);
      } catch (error) {
        // A target that cannot be found, missing or a name the disk cannot hold, is the broken
        // link this check reports; any other failure stops the check.
        if (!isUnreachable(error)) throw error;
        broken.push({ file: relative(root, file).split(SEPARATOR).join("/"), line, target });
      }
    }
  }
  return broken;
}

if (import.meta.main) {
  const broken = await checkLinks(Deno.args[0] ?? Deno.cwd());
  if (broken.length > 0) {
    printError(
      `Doc links: ${broken.length} broken\n${
        broken.map((link) => `${link.file}:${link.line}: ${link.target}`).join("\n")
      }`,
    );
    Deno.exit(1);
  }
  printLine("Doc links: every relative link resolves.");
}
