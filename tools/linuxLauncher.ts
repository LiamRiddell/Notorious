/**
 * @module
 * The one place that says how every Linux package starts Notorious (ADR-0662). glibc keeps a
 * malloc arena of freed memory for each thread, and the core runs a worker per board and per
 * vault, so on Linux the app's resident memory with fifty boards loaded read 1,473 to 1,543 MB
 * against its 1,500 MB budget on a hosted runner. Limiting the arenas to two cuts that, and the
 * limit has to be in the environment before the process starts, so each launcher sets it:
 *
 * - the AppImage's `AppRun` (`appRunScript`),
 * - the `.deb`'s `/usr/bin/notorious` (`debLauncherScript`), which the menu entry runs by name,
 * - the archive's `notorious` (`apps/desktop/linux/notorious`, which `archiveLauncherScript`
 *   must equal), which the person runs directly and `install.sh` points the menu entry at.
 *
 * A value the person already set wins, so someone who tunes the allocator keeps their setting.
 * The core benchmark's task in `deno.json` sets the same value, so the reading is of what people
 * run; `tools/tests/linuxLauncher.test.ts` fails when the launchers and the task disagree.
 *
 * ```mermaid
 * flowchart LR
 *   Constant[LINUX_MALLOC_ARENA_MAX] --> AppRun[AppImage AppRun]
 *   Constant --> Deb[usr/bin/notorious in the .deb]
 *   Constant --> Archive[notorious in the archive]
 *   Constant --> Task[deno task benchmark:core]
 *   AppRun --> Program[the program, started with the limit set]
 *   Deb --> Program
 *   Archive --> Program
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";

/**
 * How many malloc arenas glibc may keep. Two lets the main thread and one busy thread allocate
 * without waiting on each other; the rest share them, which is what stops a freed arena per worker
 * thread from staying resident.
 */
export const LINUX_MALLOC_ARENA_MAX = 2;

/**
 * The lines every launcher begins with: the limit, unless the person set one already.
 */
function allocatorLines(): string[] {
  return [
    `# glibc keeps a freed arena per thread; ${LINUX_MALLOC_ARENA_MAX} arenas keep memory down (ADR-0662).`,
    "# A value set before this runs wins.",
    `: "\${MALLOC_ARENA_MAX:=${LINUX_MALLOC_ARENA_MAX}}"`,
    "export MALLOC_ARENA_MAX",
  ];
}

/**
 * A launcher that finds its own folder through any link, then starts the program at
 * `relativeProgram` under it with the arguments it was given. The path is checked: it holds only
 * letters, digits and the characters `/ . _ -`, so it cannot change the script.
 */
export function folderLauncherScript(relativeProgram: string): string {
  const plain = /^[A-Za-z0-9._/-]+$/.test(relativeProgram) && !relativeProgram.startsWith("/");
  if (!plain || relativeProgram.split("/").includes("..")) {
    throw new ArgumentError({ message: "the program path is not a plain relative path" });
  }
  return [
    "#!/bin/sh",
    ...allocatorLines(),
    'here=$(dirname "$(readlink -f "$0")")',
    `exec "$here/${relativeProgram}" "$@"`,
    "",
  ].join("\n");
}

/**
 * The AppImage's `AppRun`.
 */
export function appRunScript(): string {
  return folderLauncherScript("usr/lib/notorious/notorious");
}

/**
 * The archive's `notorious`, which sits beside the folder `lib` that holds the program.
 */
export function archiveLauncherScript(): string {
  return folderLauncherScript("lib/notorious");
}

/**
 * The `.deb`'s `/usr/bin/notorious`: sets the limit and starts the program in `/opt/notorious`.
 */
export function debLauncherScript(): string {
  return ["#!/bin/sh", ...allocatorLines(), 'exec /opt/notorious/notorious "$@"', ""].join("\n");
}

/**
 * Reads the arena limit a launcher script or a task command line sets, or null when it sets none.
 * Reads `: "${MALLOC_ARENA_MAX:=2}"` from a launcher and `MALLOC_ARENA_MAX=2 deno ...` from a task.
 */
export function arenaLimitIn(text: string): number | null {
  const found = /MALLOC_ARENA_MAX(?::=|=)(\d{1,3})\b/.exec(text);
  return found === null ? null : Number(found[1]);
}
