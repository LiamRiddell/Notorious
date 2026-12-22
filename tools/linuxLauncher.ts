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
 * Each launcher also checks, before it starts the program, that the system's libraries can load
 * it, and says in plain words which package to install when WebKitGTK or GTK is missing
 * (`libraryCheckLines`).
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
 * What a launcher says when the C library or the C++ library is older than the build needs. The
 * build needs glibc 2.34 and `GLIBCXX_3.4.30` (GCC 12), so Ubuntu 22.04 and Debian 12 are the
 * oldest systems that carry them.
 */
const TOO_OLD_MESSAGE = [
  "Notorious cannot start because this system is too old.",
  "It needs the C library 2.34 and the C++ library of GCC 12, which come with Ubuntu 22.04",
  "and Debian 12 or newer. Your vaults and boards are not changed.",
].join("\n");

/**
 * What a launcher says when some other library is missing.
 */
const OTHER_MESSAGE = [
  "Notorious cannot start because a library it needs is missing.",
  "Run ldd on the notorious program in a terminal to see which one, install it with your",
  "package manager, and start Notorious again. Your vaults and boards are not changed.",
].join("\n");

/**
 * What a launcher says when WebKitGTK or GTK is missing: the library, and the package for apt and
 * dnf. The arguments are fixed words in this file; they never come from the system.
 */
function libraryMessage(library: string, aptPackage: string, dnfPackage: string): string {
  return [
    `Notorious cannot start because ${library} is not installed.`,
    "Install it, then start Notorious again.",
    `  Debian, Ubuntu: sudo apt install ${aptPackage}`,
    `  Fedora: sudo dnf install ${dnfPackage}`,
    "Your vaults and boards are not changed.",
  ].join("\n");
}

/**
 * The lines every launcher runs before it starts the program: a check that the system's libraries
 * can load it. `ldd` names what is missing without running the program. A missing WebKitGTK or GTK
 * gets a plain message that names the package for apt and dnf, and a C library too old for the
 * build says which systems are new enough. The message goes to the terminal and, when the launcher
 * was not started from one (a menu entry), to a small dialog through `zenity`, `kdialog` or
 * `notify-send`, whichever exists. A system without `ldd` skips the check and the loader speaks.
 * Only fixed words are printed; nothing in a message comes from the system.
 */
function libraryCheckLines(program: string): string[] {
  const webkit = libraryMessage("WebKitGTK 4.1", "libwebkit2gtk-4.1-0", "webkit2gtk4.1");
  const gtk = libraryMessage("GTK 3", "libgtk-3-0", "gtk3");
  // First how a message is said: in the terminal, and in a dialog when there is no terminal.
  return [
    `notorious_program="${program}"`,
    "notorious_say() {",
    "  printf '%s\\n' \"$1\" >&2",
    '  if [ ! -t 2 ] && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then',
    "    if command -v zenity > /dev/null 2>&1; then",
    '      zenity --error --title=Notorious --text="$1" > /dev/null 2>&1 || true',
    "    elif command -v kdialog > /dev/null 2>&1; then",
    '      kdialog --title Notorious --error "$1" > /dev/null 2>&1 || true',
    "    elif command -v notify-send > /dev/null 2>&1; then",
    '      notify-send --urgency=critical Notorious "$1" > /dev/null 2>&1 || true',
    "    fi",
    "  fi",
    "}",
    // Then the check itself: what ldd cannot find picks the message, and nothing starts.
    "if command -v ldd > /dev/null 2>&1; then",
    "  notorious_missing=$(ldd \"$notorious_program\" 2>&1 | grep 'not found' || true)",
    '  if [ -n "$notorious_missing" ]; then',
    '    case "$notorious_missing" in',
    "      *GLIBC* | *CXXABI*)",
    `        notorious_say '${TOO_OLD_MESSAGE}' ;;`,
    "      *libwebkit2gtk* | *libjavascriptcoregtk*)",
    `        notorious_say '${webkit}' ;;`,
    "      *libgtk-3* | *libgdk-3*)",
    `        notorious_say '${gtk}' ;;`,
    "      *)",
    `        notorious_say '${OTHER_MESSAGE}' ;;`,
    "    esac",
    "    exit 1",
    "  fi",
    "fi",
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
    ...libraryCheckLines(`$here/${relativeProgram}`),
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
  return [
    "#!/bin/sh",
    ...allocatorLines(),
    ...libraryCheckLines("/opt/notorious/notorious"),
    'exec /opt/notorious/notorious "$@"',
    "",
  ].join("\n");
}

/**
 * Reads the arena limit a launcher script or a task command line sets, or null when it sets none.
 * Reads `: "${MALLOC_ARENA_MAX:=2}"` from a launcher and `MALLOC_ARENA_MAX=2 deno ...` from a task.
 */
export function arenaLimitIn(text: string): number | null {
  const found = /MALLOC_ARENA_MAX(?::=|=)(\d{1,3})\b/.exec(text);
  return found === null ? null : Number(found[1]);
}
