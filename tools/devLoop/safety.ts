/**
 * @module
 * What the dev agent may not do, because it edits the owner's own checkout in place. This is a
 * guard against mistakes, not a sandbox: a determined program with the owner's permissions could
 * find a way round any rule written here. It keeps an agent that misreads a request, or follows a
 * hostile comment, from doing the obvious damage. Two layers apply to every tool call: a deny list
 * in the settings file passed with `--settings`, and a `PreToolUse` hook that runs `guard.ts`
 * first and blocks by exit code 2. The hook is an allowlist: a tool it does not name is refused.
 *
 * - Files: Edit, Write, MultiEdit and NotebookEdit only inside the repository, never in `.git` or
 *   `.claude`, never a secrets file. Read, Grep and Glob only inside the repository too, and not
 *   `.git`, local settings or secrets.
 * - Shell: only a few commands, each with its words checked. A command with any shell
 *   metacharacter (redirection, a pipe, `;`, `&`, backticks, `$`, brackets or a line break) is
 *   refused whole, so there is no redirection, no chaining and no substitution. The commands are
 *   read-only git (`status`, `diff`, `log`, `show`, `blame`, `ls-files`, `rev-parse`) and
 *   `deno fmt`, `deno lint` and `deno check` on named files. No interpreter, no `deno eval`,
 *   `deno run` or `deno test`, no delete, no network tool.
 * - Other tools: the planning tools and the code search server only; the web tools and every
 *   other server are refused.
 * - Symbolic links inside the repository that lead outside it are followed to their target before
 *   the path is judged.
 */
import { isAbsolute, normalize, relative, resolve } from "@std/path";
import { ownField } from "@notorious/validation";
import { EDIT_TOOLS } from "./editTools.ts";

/**
 * The tools that read a path, with the field naming it; a search with no path searches the
 * repository, where the tool runs.
 */
const READ_FIELDS: Readonly<Record<string, string>> = {
  Read: "file_path",
  Grep: "path",
  Glob: "path",
};

/**
 * Tools that only plan or look things up inside the session, and so need no path check. The
 * subagent tools (`Agent`, `Task`) and `Skill` are not here: a subagent can run outside the hook
 * (`isolation: "remote"`) or write into `.git/worktrees`, and a skill loads instructions nobody
 * reviewed, so a thread run refuses them whatever their input.
 */
const PLANNING_TOOLS: ReadonlySet<string> = new Set([
  "TodoWrite",
  "ExitPlanMode",
  "ToolSearch",
]);

/**
 * The one tool server the agent may use: the read-only code search.
 */
const ALLOWED_SERVER = /^mcp__codegraph__[a-z_]+$/;

/**
 * File names that hold secrets: never read and never written.
 */
export const SECRET_NAME =
  /(^|[\\/])(\.env(\..*)?|.*\.env|\.envrc|.*\.(pem|key|p12|pfx|p8|keystore|jks|kdbx)|id_(rsa|dsa|ed25519|ecdsa)|credentials(\.json)?|secrets?(\.json)?|\.npmrc|\.netrc|\.htpasswd|\.git-credentials|\.credentials\.json|settings\.local\.json)$|(^|[\\/])\.(aws|ssh|gnupg)([\\/]|$)/i;

/**
 * Any shell metacharacter: redirection, pipes, chaining, substitution, grouping, globbing that
 * expands to unseen names, escapes and line breaks. A command that has one is refused whole.
 */
const SHELL_METACHARACTER = /[<>|&;`$(){}\[\]*?!#~\\\n\r\0"']/;

/**
 * The git subcommands the agent may run: all read-only.
 */
const GIT_READ = new Set(["status", "diff", "log", "show", "blame", "ls-files", "rev-parse"]);

/**
 * The deno subcommands the agent may run, with the flags each accepts.
 */
const DENO_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  fmt: ["--check", "--quiet", "-q"],
  lint: ["--quiet", "-q"],
  check: ["--quiet", "-q"],
};

/**
 * The flags each git subcommand accepts, as whole-word patterns. A flag not listed is refused, and
 * the only flags that carry a value carry a number or a fixed word, never a path, so a glued path
 * (`--contents=../x`, `--exclude-from=../x`, `--ignore-revs-file=../x`) cannot get through.
 */
const GIT_FLAGS: Readonly<Record<string, RegExp>> = {
  status: /^(-s|--short|-b|--branch|-sb|-bs|--porcelain|--no-color)$/,
  diff:
    /^(--stat|--name-only|--name-status|--numstat|--shortstat|--cached|--staged|--no-color|--check|-w|--ignore-all-space|--unified=\d{1,3}|-U\d{1,3}|--)$/,
  log:
    /^(--oneline|--graph|--stat|--name-only|--name-status|--no-color|--decorate|-n\d{1,4}|-\d{1,4}|--max-count=\d{1,4}|--pretty=(oneline|short|medium)|--)$/,
  show:
    /^(--stat|--name-only|--name-status|--no-color|-s|--oneline|--pretty=(oneline|short|medium)|--)$/,
  blame: /^(-w|-L\d{1,6}(,\d{1,6})?|--)$/,
  "ls-files": /^(--cached|-c|--others|-o|--modified|-m|--deleted|-d|--exclude-standard|--)$/,
  "rev-parse": /^(--short|--short=\d{1,2}|--abbrev-ref|--verify|--is-inside-work-tree|--)$/,
};

/**
 * What the guard answers: allowed, or refused with the reason in plain words.
 */
export type GuardDecision = { readonly allowed: true } | {
  readonly allowed: false;
  readonly reason: string;
};

const ALLOWED: GuardDecision = { allowed: true };

function refuse(reason: string): GuardDecision {
  return { allowed: false, reason };
}

/**
 * Finds the real path of the nearest part of `path` that exists, so a symbolic link inside the
 * repository that leads out is seen for what it is.
 */
export type RealPath = (path: string) => string;

/**
 * True when `path`, resolved against `root`, is inside `root`, also after links are followed.
 */
export function isInside(root: string, path: string, realPath?: RealPath): boolean {
  const lexical = (base: string, target: string) => {
    const from = relative(resolve(base), target);
    return from !== ".." && !from.startsWith("..\\") && !from.startsWith("../") &&
      !isAbsolute(from);
  };
  const target = resolve(root, normalize(path));
  if (!lexical(root, target)) return false;
  if (realPath === undefined) return true;
  return lexical(realPath(root), realPath(target));
}

/**
 * The parts of a path as the file system will read them: Windows ignores case and drops trailing
 * dots and spaces, so `.GIT`, `.git.` and `.git ` are all `.git`. A part with a stream marker
 * (`::$DATA`, `:name`) or an 8.3 short name (`GIT~1`) names something this guard cannot judge, so
 * `null` is returned and the path is refused.
 */
export function pathParts(inside: string): string[] | null {
  const parts: string[] = [];
  for (const raw of inside.split("/")) {
    if (raw === "" || raw === ".") continue;
    if (raw.includes(":") || /~\d/.test(raw)) return null;
    const folded = raw.replace(/[. ]+$/, "").toLowerCase();
    // A part that was only dots or spaces folds to nothing and names the folder itself.
    parts.push(folded === "" ? "." : folded);
  }
  return parts;
}

/**
 * Files the agent may never write because they decide what the checks run: every file that sets
 * how Deno or the package manager resolves and runs code. The guard and its settings are refused
 * by folder.
 */
const FENCE_FILES: ReadonlySet<string> = new Set([
  "deno.json",
  "deno.jsonc",
  "deno.lock",
  "package.json",
  "package-lock.json",
  ".npmrc",
]);

/**
 * Whether a path is one the agent may write.
 */
function writeProblem(root: string, path: string, realPath?: RealPath): string | null {
  if (path.includes("\0") || path.length > MAX_PATH_LENGTH) return "the path is not valid";
  if (!isInside(root, path, realPath)) return "that path is outside the repository";
  const inside = relative(resolve(root), resolve(root, path)).replaceAll("\\", "/");
  const lexical = fenceProblem(inside);
  if (lexical !== null) return lexical;
  // A link or junction inside the repository can lead into a fenced folder: the real place is
  // judged by the same fence.
  if (realPath !== undefined) {
    const real = relative(realPath(resolve(root)), realPath(resolve(root, path))).replaceAll(
      "\\",
      "/",
    );
    return fenceProblem(real);
  }
  return null;
}

/**
 * The longest path and the most path parts the guard judges; longer is refused at once, so a
 * hostile path cannot make the checks slow.
 */
const MAX_PATH_LENGTH = 1024;
const MAX_PATH_PARTS = 64;

/**
 * Folders and files under `tools/` that carry the checks, the gates or the fence itself.
 */
const FENCE_TOOLS: ReadonlySet<string> = new Set(["devloop", "lint", "style", "uicheck"]);

/**
 * Whether the path, relative to the repository, is in the write fence.
 */
function fenceProblem(inside: string): string | null {
  const parts = pathParts(inside);
  if (parts === null || parts.length > MAX_PATH_PARTS) {
    return "that path is written in a way the guard cannot judge";
  }
  if (
    parts.some((part) =>
      part === ".git" || part === ".claude" || part === ".feedback" || part === ".vscode"
    ) || parts[0] === ".github"
  ) {
    return "that folder is not for the agent to change";
  }
  if (parts[0] === "tools" && (FENCE_TOOLS.has(parts[1] ?? "") || parts[1] === "verify.ts")) {
    return "the checks and the agent's own fence are not for the agent to change";
  }
  if (FENCE_FILES.has(parts.at(-1) ?? "")) return "that file decides what the checks run";
  if (SECRET_NAME.test(parts.join("/"))) return "that file may hold a secret";
  return null;
}

/**
 * Whether a path is one the agent may read or search.
 */
function readProblem(root: string, path: string, realPath?: RealPath): string | null {
  if (path.includes("\0") || path.length > MAX_PATH_LENGTH) return "the path is not valid";
  if (!isInside(root, path, realPath)) return "that path is outside the repository";
  const inside = relative(resolve(root), resolve(root, path)).replaceAll("\\", "/");
  const parts = pathParts(inside);
  if (parts === null || parts.length > MAX_PATH_PARTS) {
    return "that path is written in a way the guard cannot judge";
  }
  if (parts.includes(".git")) return "the repository's own data is not for the agent to read";
  if (parts.includes(".feedback")) return "the tool's own data is not for the agent to read";
  if (SECRET_NAME.test(parts.join("/"))) return "that file may hold a secret";
  return null;
}

/**
 * Judges the words of a shell command against the allowlist.
 */
function commandProblem(root: string, command: string, realPath?: RealPath): string | null {
  if (SHELL_METACHARACTER.test(command)) {
    return "a command may not hold redirection, chaining, substitution or quotes";
  }
  const words = command.trim().split(/\s+/);
  const program = words[0];
  const verb = words[1];
  if (program === undefined || verb === undefined) {
    return "that command is not one the agent may run";
  }
  const rest = words.slice(2);
  if (program === "git") {
    if (!GIT_READ.has(verb)) return "git changes are the owner's to make";
    const allowedFlag = GIT_FLAGS[verb];
    if (allowedFlag === undefined) return "that git command is not one the agent may run";
    return wordsProblem(root, rest, (flag) => allowedFlag.test(flag), null, realPath, false);
  }
  const flags = program === "deno" && Object.hasOwn(DENO_COMMANDS, verb)
    ? DENO_COMMANDS[verb]
    : undefined;
  if (flags === undefined) return "that command is not one the agent may run";
  const named = rest.filter((word) => !word.startsWith("-"));
  // Each word is a file with an extension: a folder would reach files the fence never sees.
  const isFile = (word: string): boolean => /^[^\\/]*([\\/][^\\/]+)*\.[A-Za-z0-9]+$/.test(word);
  if (named.length === 0 || !named.every(isFile)) {
    return "name the files to check; a folder or the whole repository is not for the agent";
  }
  // A colon makes a word an address (`https://`, `npm:`, `jsr:`) or a stream, not a file here.
  if (named.some((word) => word.includes(":"))) return "only files of this repository may be named";
  // `deno fmt` rewrites the files it is given, so every named file is judged as a write.
  return wordsProblem(root, rest, (flag) => flags.includes(flag), null, realPath, true);
}

/**
 * Judges each word after a command's name: flags by `flagAllowed` and by the refused pattern,
 * anything else as a path that must be inside the repository and not secret.
 */
function wordsProblem(
  root: string,
  words: readonly string[],
  flagAllowed: (flag: string) => boolean,
  refusedFlag: RegExp | null,
  realPath: RealPath | undefined,
  asWrite: boolean,
): string | null {
  for (const word of words) {
    if (word.startsWith("-")) {
      if (!flagAllowed(word) || refusedFlag?.test(word) === true) return "that flag is not allowed";
      continue;
    }
    // `HEAD:.env` is a revision and a path: each side of a colon is judged on its own.
    for (const part of word.split(":")) {
      const problem = asWrite
        ? writeProblem(root, part, realPath)
        : readProblem(root, part, realPath);
      // A word that is not a path (a revision, a count) is fine; a path outside is not.
      // A word made only of dots is a folder (`..` makes git compare the parent folder).
      if (/^\.+$/.test(part)) return "that is a folder, not a file the agent may name";
      if (problem !== null && /[\\/]|\.\w+$/.test(part)) return problem;
      if (SECRET_NAME.test(part)) return "that file may hold a secret";
    }
  }
  return null;
}

/**
 * The file a tool call writes, when it is one of the edit tools: its path as the agent gave it, or
 * null for every other call and for an edit that names no file.
 */
export function writtenFile(call: unknown): string | null {
  const name = ownField(call, "tool_name");
  if (typeof name !== "string" || !Object.hasOwn(EDIT_TOOLS, name)) return null;
  const path = ownField(ownField(call, "tool_input"), EDIT_TOOLS[name] ?? "");
  return typeof path === "string" ? path : null;
}

/**
 * The files a shell command rewrites: those named by `deno fmt` without `--check`, as the command
 * was written. Every other command, and any other word, names none. The guard judged the command
 * already, so its words are plain file names.
 */
export function formatTargets(command: string): string[] {
  const words = command.trim().split(/\s+/);
  if (words[0] !== "deno" || words[1] !== "fmt") return [];
  const rest = words.slice(2);
  if (rest.includes("--check")) return [];
  return rest.filter((word) => !word.startsWith("-") && word !== "");
}

/**
 * Every file a tool call writes: the edit tools' file, and the files a `deno fmt` command rewrites.
 */
export function writtenFiles(call: unknown): string[] {
  const file = writtenFile(call);
  if (file !== null) return [file];
  if (ownField(call, "tool_name") !== "Bash") return [];
  const command = ownField(ownField(call, "tool_input"), "command");
  return typeof command === "string" ? formatTargets(command) : [];
}

/**
 * The vendored kit: its bundle and declarations come from the kit sync and are overwritten by it,
 * so an edit there is lost.
 */
export const KIT_FOLDER = "packages/ui/src/kit";

/**
 * The words an agent reads when a design pick tries to write into the kit.
 */
export const KIT_FENCE_WORDS =
  "the kit under packages/ui/src/kit is synced from the design system and overwritten, so a pick " +
  "never edits it; express the look at the use site with kit props and tokens, or change nothing " +
  "and say the change belongs in the kit";

/**
 * The kit's CSS bundle: 11,000 lines of one file that the agent searched and read for 33 to 52
 * seconds on a comment such as "same blue as the rail's active tool" (round 10). Its tokens, parts
 * and states are in the generated kit index, which a search or a read is sent to instead.
 */
export const KIT_BUNDLE_PATH = "packages/ui/src/kit/bundle.css";

/**
 * The words an agent reads when it tries to open the kit's CSS bundle.
 */
export const KIT_BUNDLE_WORDS =
  "the kit's CSS bundle is too long to search; its tokens, parts and states are in " +
  "tools/devLoop/kitIndex.md, so read or search that file instead";

/**
 * Whether a read or search path, or a search glob, names the kit's CSS bundle: its own path, or a
 * glob that ends in the bundle or in the kit folder's stylesheets.
 */
export function namesKitBundle(root: string, text: string, isGlob: boolean): boolean {
  const flat = text.replaceAll("\\", "/").toLowerCase();
  if (isGlob) return /(^|\/)kit\/(bundle|\*)\.css$/.test(flat) || flat.endsWith("/bundle.css");
  // A backslash is read as a separator on every system: where it is only a letter of a name, the
  // refusal costs nothing, and where it is a separator (Windows) it must not slip by.
  const inside = relative(resolve(root), resolve(root, flat)).replaceAll("\\", "/").toLowerCase();
  return inside === KIT_BUNDLE_PATH;
}

/**
 * Judges a write by a design pick: refuses a file inside the vendored kit, by its path as written
 * and by where a link leads. Answers the reason, or null when the call is not such a write.
 */
export function kitFenceProblem(root: string, call: unknown, realPath?: RealPath): string | null {
  const name = ownField(call, "tool_name");
  if (typeof name !== "string" || !Object.hasOwn(EDIT_TOOLS, name)) return null;
  const field = EDIT_TOOLS[name];
  const path = field === undefined ? undefined : ownField(ownField(call, "tool_input"), field);
  if (typeof path !== "string") return null;
  const inside = (base: string, target: string) => {
    const flat = target.replaceAll("\\", "/");
    const from = relative(resolve(base), resolve(base, flat)).replaceAll("\\", "/").toLowerCase();
    return from === KIT_FOLDER || from.startsWith(`${KIT_FOLDER}/`);
  };
  if (inside(root, path)) return KIT_FENCE_WORDS;
  if (realPath !== undefined && inside(realPath(resolve(root)), realPath(resolve(root, path)))) {
    return KIT_FENCE_WORDS;
  }
  return null;
}

/**
 * The folder of a thread's pictures and the files in it that are pictures.
 */
const PICTURE_FILE = /^[A-Za-z0-9_-]{1,80}\.(png|jpe?g|webp)$/;
const THREAD_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Whether `path` is one picture of thread `thread`, as the prompt names it
 * (`.feedback/images/<thread>/<picture>.png`): the one place under the tool's own data that the agent
 * may read, so it can see what the owner saw. The path must name exactly that shape, with no
 * climbing out, in the thread the hook was started for; a link that leads out is caught by the real
 * path check the caller makes next.
 */
export function isThreadPicture(root: string, path: string, thread: string | undefined): boolean {
  if (thread === undefined || !THREAD_ID.test(thread) || path.includes("\0")) return false;
  const inside = relative(resolve(root), resolve(root, path)).replaceAll("\\", "/");
  const parts = pathParts(inside);
  return parts !== null && parts.length === 4 && parts[0] === ".feedback" &&
    parts[1] === "images" && parts[2] === thread && PICTURE_FILE.test(parts[3] ?? "");
}

/**
 * Decides one tool call. `call` is the hook's input: the tool's name and its input. `thread` is the
 * thread the agent works for, which names the one folder of pictures it may open.
 */
export function decide(
  root: string,
  call: unknown,
  realPath?: RealPath,
  thread?: string,
): GuardDecision {
  const name = ownField(call, "tool_name");
  const input = ownField(call, "tool_input");
  if (typeof name !== "string") return refuse("the tool call has no name");
  const writeField = Object.hasOwn(EDIT_TOOLS, name) ? EDIT_TOOLS[name] : undefined;
  if (writeField !== undefined) {
    const path = ownField(input, writeField);
    if (typeof path !== "string") return refuse("the edit names no file");
    const problem = writeProblem(root, path, realPath);
    return problem === null ? ALLOWED : refuse(problem);
  }
  const readField = Object.hasOwn(READ_FIELDS, name) ? READ_FIELDS[name] : undefined;
  if (readField !== undefined) return decideRead(root, name, input, readField, realPath, thread);
  if (name === "Bash") {
    const command = ownField(input, "command");
    if (typeof command !== "string") return refuse("the command is empty");
    const problem = commandProblem(root, command, realPath);
    return problem === null ? ALLOWED : refuse(problem);
  }
  if (PLANNING_TOOLS.has(name) || ALLOWED_SERVER.test(name)) return ALLOWED;
  return refuse("that tool is not one the agent may use");
}

/**
 * The file extensions a search glob may end in: source and text, never data that holds settings or
 * secrets. A search that could match a secrets file is refused, because the path check only sees
 * the folder a search starts in, not the files it opens.
 */
export const SEARCH_EXTENSION_LIST: readonly string[] = [
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "css",
  "html",
  "md",
  "rs",
];

const SEARCH_EXTENSIONS = SEARCH_EXTENSION_LIST.join("|");

/**
 * The only globs a search may use: folders of plain names or `**`, then a file name that is `*` or
 * a plain name, then one extension from a fixed list of source and text types. No braces, no
 * brackets, no `?`, no dot-names, so a glob can never spell `.env`, a key or the local settings.
 */
const SEARCH_GLOB = new RegExp(
  `^(?:(?:\\*\\*|[A-Za-z0-9_-][A-Za-z0-9_.-]*)/)*(?:\\*|[A-Za-z0-9_-]+)\\.(?:${SEARCH_EXTENSIONS})$`,
);

/**
 * The file types a Grep may name: source and text, never json, yaml or other data that holds
 * settings and secrets.
 */
export const SEARCH_TYPES: ReadonlySet<string> = new Set([
  "ts",
  "js",
  "css",
  "html",
  "md",
  "rust",
]);

/**
 * A search as the agent's tool call holds it.
 */
export interface SearchExample {
  readonly tool: "Grep" | "Glob";
  readonly input: Readonly<Record<string, string>>;
}

/**
 * Example searches the guard allows, as the tool's own input: the prompt of a design round shows
 * them, and a test runs each through the guard, so the prompt cannot teach a form it refuses.
 */
export const SEARCH_EXAMPLES: readonly SearchExample[] = [
  { tool: "Grep", input: { pattern: "ButtonProps", type: "ts" } },
  { tool: "Grep", input: { pattern: "variant", glob: "packages/ui/src/kit/*.tsx" } },
  { tool: "Grep", input: { pattern: "space-4", glob: "**/*.css" } },
  { tool: "Glob", input: { pattern: "packages/app/src/**/*.tsx" } },
];

/**
 * The lines that tell an agent which searches the guard lets through, written from the guard's own
 * file types and extensions, so what the agent is told and what the guard allows are one list.
 */
export function searchGuidance(): string[] {
  const types = [...SEARCH_TYPES].join(", ");
  const extensions = SEARCH_EXTENSION_LIST.map((extension) => `.${extension}`).join(", ");
  return [
    "Searches must say which kind of file to look in, or the guard refuses them. These are the only",
    "forms that work, so use one the first time:",
    `- Grep with \`type\` set to one of: ${types}.`,
    "- Grep with `glob` made of plain folder names or **, then a file name or *, ending in one of",
    `  ${extensions}. No braces, brackets, ? or names that start with a dot.`,
    "- Glob with a `pattern` of that same shape.",
    "Examples that work:",
    ...SEARCH_EXAMPLES.map((example) => `- ${example.tool} ${JSON.stringify(example.input)}`),
  ];
}

/**
 * A Grep or Glob must say what kind of file it looks in: a file type or a glob with an extension,
 * and the glob must not reach a secrets file. A search of everything would open `.env` files.
 */
function searchScopeProblem(name: string, input: unknown): string | null {
  const glob = ownField(input, name === "Glob" ? "pattern" : "glob");
  const type = ownField(input, "type");
  if (glob !== undefined && typeof glob !== "string") return "the glob is not text";
  if (type !== undefined && (typeof type !== "string" || !SEARCH_TYPES.has(type))) {
    return "that file type is not one the agent may search";
  }
  if (typeof glob === "string" && !SEARCH_GLOB.test(glob)) {
    return "that glob is not one the agent may search with";
  }
  if (type === undefined && glob === undefined) {
    return "say which kind of file to search, with a type or a glob";
  }
  return null;
}

/**
 * Judges a Read, Grep or Glob: its path, and for a search the pattern's own reach.
 */
function decideRead(
  root: string,
  name: string,
  input: unknown,
  field: string,
  realPath?: RealPath,
  thread?: string,
): GuardDecision {
  const path = ownField(input, field);
  if (path !== undefined && typeof path !== "string") return refuse("the path is not text");
  // The thread's own pictures are the one part of the tool's data a Read may open, and only inside
  // the repository by the real path too.
  if (name === "Read" && typeof path === "string" && isThreadPicture(root, path, thread)) {
    return isInside(root, path, realPath) ? ALLOWED : refuse("that path is outside the repository");
  }
  if (path !== undefined) {
    const problem = readProblem(root, path, realPath);
    if (problem !== null) return refuse(problem);
    if (namesKitBundle(root, path, false)) return refuse(KIT_BUNDLE_WORDS);
    // A search opens every file under its path, and `.claude` holds the local settings.
    if (name !== "Read" && pathParts(path.replaceAll("\\", "/"))?.includes(".claude")) {
      return refuse("a search may not look inside .claude");
    }
  } else if (name === "Read") {
    return refuse("the read names no file");
  }
  const scope = name === "Read" ? null : searchScopeProblem(name, input);
  if (scope !== null) return refuse(scope);
  // A Glob pattern or a Grep glob that climbs out or starts at a drive or root reaches outside.
  for (const pattern of [ownField(input, "pattern"), ownField(input, "glob")]) {
    if (typeof pattern !== "string" || name === "Read") continue;
    // The bundle is named by a Glob's pattern or a Grep's glob; a Grep's pattern is a regex.
    const shown = name === "Glob" ? ownField(input, "pattern") : ownField(input, "glob");
    if (pattern === shown && namesKitBundle(root, pattern, true)) return refuse(KIT_BUNDLE_WORDS);
    if (name === "Glob" && /(^|[\\/])\.\.([\\/]|$)|^([A-Za-z]:|[\\/]|~)/.test(pattern)) {
      return refuse("the pattern reaches outside the repository");
    }
  }
  return ALLOWED;
}

/**
 * The deny list of Claude Code permission rules: the net under the hook.
 */
export const DENY_RULES: readonly string[] = [
  "Bash(git push:*)",
  "Bash(git reset:*)",
  "Bash(git clean:*)",
  "Bash(git checkout:*)",
  "Bash(git restore:*)",
  "Bash(git stash:*)",
  "Bash(git rebase:*)",
  "Bash(git commit:*)",
  "Bash(git merge:*)",
  "Bash(rm:*)",
  "Bash(del:*)",
  "Bash(rmdir:*)",
  "Bash(curl:*)",
  "Bash(wget:*)",
  "Bash(python:*)",
  "Bash(python3:*)",
  "Bash(node:*)",
  "Bash(deno eval:*)",
  "Bash(deno run:*)",
  "Bash(tee:*)",
  "Bash(powershell:*)",
  "Bash(pwsh:*)",
  "Bash(cmd:*)",
  "Bash(git add:*)",
  "PowerShell",
  "WebFetch",
  "WebSearch",
  "Read(**/.env*)",
  "Read(**/*.pem)",
  "Read(**/*.key)",
  "Edit(**/.env*)",
  "Edit(**/*.pem)",
  "Edit(**/*.key)",
  "Edit(.git/**)",
  "Edit(.claude/**)",
];

/**
 * The tools a read only step is also denied: every way to change a file or run a program. The
 * variation step of design mode (ADR-0639) runs with these on top of the deny list and the hook.
 */
export const READ_ONLY_DENY_RULES: readonly string[] = [
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Bash",
  "Agent",
  "Task",
  "Skill",
];

/**
 * The settings file's content: the deny list and the hook that runs the guard for every tool.
 * `lease` names the thread and the lease file of a thread's own settings (ADR-0640); `more` adds
 * deny rules to the list, for a step that may do less than a thread run.
 */
export function guardSettings(
  root: string,
  lease?: { thread: string; file: string; designPick?: boolean },
  more: readonly string[] = [],
): string {
  // The hook runs through a shell that treats a backslash as an escape, and a trailing one would
  // swallow the closing quote, so both paths are given with forward slashes and no trailing slash.
  const folder = hookPath(root);
  const script = `${folder}/tools/devLoop/guard.ts`;
  // `|| exit 2` makes any failure of the hook itself (deno missing, the script not compiling, a
  // crash) block the call, because Claude Code lets a call through when a hook exits with 1.
  // A thread's settings also name the thread and the lease file, so the hook can hold a write back
  // until the thread has the file (ADR-0640); the hook may wait that long, so its timeout is longer.
  // A design pick's settings add a fourth word, `kit`, which makes the hook refuse writes to the kit.
  const leaseArguments = lease === undefined
    ? ""
    : ` "${lease.thread}" "${hookPath(lease.file)}"${lease.designPick === true ? " kit" : ""}`;
  const command = `deno run --allow-read "${script}" "${folder}"${leaseArguments} || exit 2`;
  const hook = { type: "command", command, ...(lease === undefined ? {} : { timeout: 600 }) };
  return JSON.stringify({
    permissions: {
      deny: [...DENY_RULES, ...(lease?.designPick === true ? KIT_DENY_RULES : []), ...more],
    },
    hooks: { PreToolUse: [{ matcher: "*", hooks: [hook] }] },
  });
}

/**
 * The deny rules of a design pick's thread: no write tool may name a file of the vendored kit.
 */
export const KIT_DENY_RULES: readonly string[] = ["Edit", "Write", "MultiEdit"].map((tool) =>
  `${tool}(${KIT_FOLDER}/**)`
);

/**
 * The settings file's content for a read only step: the guard's own and a deny of every tool that
 * writes or runs.
 */
export function readOnlySettings(root: string): string {
  return guardSettings(root, undefined, READ_ONLY_DENY_RULES);
}

/**
 * A folder path for a shell command: forward slashes, no trailing slash.
 */
export function hookPath(path: string): string {
  const plain = path.replaceAll("\\", "/");
  return plain.length > 1 ? plain.replace(/\/+$/, "") : plain;
}
