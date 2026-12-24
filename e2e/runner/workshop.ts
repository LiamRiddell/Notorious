/**
 * @module
 * The place a builder works in, for the scenarios about building the app itself (#4171): a small
 * checkout of this repository in the scenario's own folder. It holds the UI package, the tools and
 * the story checks whole, and of every other package only what those read. A builder's step writes
 * files in it and runs the repository's own commands there, so nothing in the real checkout is
 * ever touched and a broken rule shows as it would to the builder.
 */
import { dirname, join } from "@std/path";
import { ROOT } from "./load.ts";

/**
 * The folders the builder's commands read whole.
 */
const WHOLE_FOLDERS = [
  "packages/common",
  "packages/ui",
  "packages/validation",
  "storybook/harness",
  "storybook/scripts",
  "storybook/tests",
  "tools",
] as const;

/**
 * The lists of the style check that name files: a listed file that is gone fails it.
 */
const STYLE_LISTS = [
  "tools/style/handMadeParts.json",
  "tools/style/oversizedFiles.json",
] as const;

/**
 * The longest one command may take, on a slow machine under load.
 */
const COMMAND_MS = 240_000;

/**
 * How a command ended, with everything it printed.
 */
export interface CommandEnd {
  readonly passed: boolean;
  readonly said: string;
}

/**
 * The names a JSON object text holds, or none when it is not an object.
 */
export function namesIn(json: string): string[] {
  const value: unknown = JSON.parse(json);
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.keys(value)
    : [];
}

/**
 * Copies the folder `from` with all it holds to the new folder `to`. Installed packages are left
 * out: the checkout links the real ones.
 */
export async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.name === "node_modules") continue;
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory) await copyFolder(source, target);
    else if (entry.isFile) await Deno.copyFile(source, target);
  }
}

/**
 * The packages that draw interface: the app and every plugin, by folder name.
 */
async function drawingPackages(): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(join(ROOT, "packages"))) {
    if (entry.isDirectory && (entry.name === "app" || entry.name.startsWith("plugin-"))) {
      names.push(entry.name);
    }
  }
  return names.sort();
}

/**
 * A builder's checkout.
 */
export class Workshop {
  /**
   * The checkout's folder.
   */
  readonly folder: string;
  /**
   * The app and every plugin, by the name of their folder in `packages/`.
   */
  readonly drawing: readonly string[];

  private constructor(folder: string, drawing: readonly string[]) {
    this.folder = folder;
    this.drawing = drawing;
  }

  /**
   * Makes a checkout in the new folder `folder`, with the files at the paths `also` beside what
   * every checkout holds.
   */
  static async open(folder: string, also: readonly string[] = []): Promise<Workshop> {
    const drawing = await drawingPackages();
    const listed = await Promise.all(
      STYLE_LISTS.map(async (list) => namesIn(await Deno.readTextFile(join(ROOT, list)))),
    );
    const single = new Set([
      "deno.json",
      "deno.lock",
      ...drawing.map((name) => `packages/${name}/deno.json`),
      ...listed.flat(),
      ...also,
    ]);
    for (const path of WHOLE_FOLDERS) {
      await copyFolder(join(ROOT, path), join(folder, path));
    }
    for (const path of single) {
      await Deno.mkdir(dirname(join(folder, path)), { recursive: true });
      await Deno.copyFile(join(ROOT, path), join(folder, path));
    }
    // A junction is the link Windows lets anyone make; elsewhere the word means nothing.
    await Deno.symlink(join(ROOT, "node_modules"), join(folder, "node_modules"), {
      type: "junction",
    });
    const workshop = new Workshop(folder, drawing);
    await workshop.#keepsOwnMembers();
    return workshop;
  }

  /**
   * Leaves in the checkout's `deno.json` only the workspace members it holds.
   */
  async #keepsOwnMembers(): Promise<void> {
    const config: Record<string, unknown> = JSON.parse(await this.reads("deno.json"));
    const members: unknown = config["workspace"];
    const held: unknown[] = [];
    for (const member of Array.isArray(members) ? members : []) {
      if (await this.holds(`${member}/deno.json`)) held.push(member);
    }
    await this.writes("deno.json", JSON.stringify({ ...config, workspace: held }, null, 2));
  }

  /**
   * Whether the checkout has the file `path`.
   */
  async holds(path: string): Promise<boolean> {
    try {
      return (await Deno.stat(join(this.folder, path))).isFile;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw error;
    }
  }

  /**
   * The text of the file `path`.
   */
  reads(path: string): Promise<string> {
    return Deno.readTextFile(join(this.folder, path));
  }

  /**
   * Writes `text` to the file `path`, making its folder when there is none.
   */
  async writes(path: string, text: string): Promise<void> {
    await Deno.mkdir(dirname(join(this.folder, path)), { recursive: true });
    await Deno.writeTextFile(join(this.folder, path), text);
  }

  /**
   * Takes the file `path` away.
   */
  removes(path: string): Promise<void> {
    return Deno.remove(join(this.folder, path));
  }

  /**
   * Runs `deno` with `args` in the checkout, as the builder does at a terminal.
   */
  async runs(...args: readonly string[]): Promise<CommandEnd> {
    const { success, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [...args],
      cwd: this.folder,
      env: { NO_COLOR: "1" },
      stdin: "null",
      signal: AbortSignal.timeout(COMMAND_MS),
    }).output();
    const decoder = new TextDecoder();
    return { passed: success, said: `${decoder.decode(stdout)}\n${decoder.decode(stderr)}` };
  }
}
