/**
 * @module
 * Holds what the project says about its fences to the code (#4108). A person decides whether to
 * trust the app from these pages, so each grant is read from the place that gives it: the flags the
 * app is built with, the core worker's permissions and every thread's own fence, and the places that
 * start a thread are found in the source. A thread added later, a grant that changes and a file the
 * app starts to keep each fail here by name until the tables in the security page say so.
 *
 * The other half reads the pages for claims that were never true: that the app can reach only its own
 * folders, when the shell host and the core can reach every file the person's account can, and that a
 * vault's worker reaches only the vault's folder, when it writes the vault's crash journal too. What
 * leaves the computer is held the same way: every thread with a network and every site a video plays
 * from has a row, the pages say that what the agent reads goes to its model and how far it reads, as
 * the chat and the core settle it, and no page says that nothing else is sent, or that boards stay on
 * the computer, which the text of a board does not once a hosted model is added.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  CONTENT_THREAD,
  defaultVaultLocation,
  EXPORT_THREAD,
  HISTORY_THREAD,
  THREAD_SPECIFICATIONS,
  threadPermissions,
  type ThreadSpecification,
} from "@notorious/core";
import { isFeatureUnreleased, pluginOf } from "@notorious/plugins";
import {
  EMBED_FRAME_ORIGINS,
  embedPreviewHosts,
  readEmbed,
  THREAD_ROLES,
} from "@notorious/protocol";
import { credentialAccess } from "@notorious/shell";
import { isWithin } from "@notorious/vault";
import { corePermissions } from "../../apps/desktop/corePermissions.ts";
import { CREDENTIAL_THREAD } from "../../apps/desktop/credentialThread.ts";
import { DIALOG_THREAD } from "../../apps/desktop/dialogThread.ts";
import { previewThread } from "../../apps/desktop/embedPreviewThread.ts";
import { linkPreviewThread } from "../../apps/desktop/linkPreviewThread.ts";
import { modelThread } from "../../apps/desktop/modelThread.ts";
import { RATES_THREAD } from "../../apps/desktop/ratesThread.ts";
import { storageProbeThread } from "../../apps/desktop/storageProbeThread.ts";
import { streamThread } from "../../apps/desktop/streamThread.ts";
import { syncThread } from "../../apps/desktop/syncThread.ts";
import { UPDATE_THREAD } from "../../apps/desktop/updateThread.ts";
import { FENCED_WORKER } from "../../packages/mcp-code-mode/src/runTypes.ts";
import { builtInScope } from "../../packages/core/src/builtInAgent.ts";
import {
  type ContextInput,
  deriveContext,
} from "../../packages/plugin-ai-agent/src/chatContext.ts";
import {
  type ContextState,
  INITIAL_CONTEXT,
  removeChip,
} from "../../packages/plugin-ai-agent/src/chatContextState.ts";
import { compactionPermissions } from "../../packages/vault/src/compactionSupervisor.ts";
import { DESKTOP_PLATFORMS, desktopPermissions } from "../desktopApp.ts";
import { innoScript } from "../installerWindows.ts";
import { readOptionalText } from "../optionalPage.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * The security page, or null in the public tree, which leaves the plan out.
 */
const SECURITY_PAGE = await readOptionalText(join(ROOT, "docs/architecture/security.md"));

/**
 * What the launch posts say of the film and the pictures, or null in the public tree.
 */
const LAUNCH_FACTS = await readOptionalText(join(ROOT, "docs/launch/content/facts.json"));

/**
 * The pages the public tree gets from a template and not from the page of that name here. The
 * public tree has the pages and not the templates.
 */
const PUBLIC_TEMPLATES: readonly string[] = [
  "agents",
  "contributing",
  "docsReadme",
  "projectStatus",
];

/**
 * The app's own source and the pages a person reads, each read once for every test below.
 */
const [APP_SOURCE, PAGES] = await Promise.all([appSource(), pagesPeopleRead()]);

/**
 * The same pages with the security page among them where it is there, for a sentence both say.
 */
const SECURITY_PATHS: readonly string[] = SECURITY_PAGE === null
  ? []
  : ["docs/architecture/security.md"];
const ALL_PAGES = new Map([
  ...PAGES,
  ...SECURITY_PATHS.map((path) => [path, SECURITY_PAGE ?? ""] as const),
]);

/**
 * The folders the fences below are worked out for; none has to exist.
 */
const VAULT = join(ROOT, "a vault");
const PATHS = { vault: VAULT, searchIndex: join(ROOT, "search"), exportFolder: join(ROOT, "out") };

/**
 * The same folders with an export going to one that holds the vault, as Documents does when the
 * vault is in the place a new one is offered.
 */
const HOLDING = { ...PATHS, exportFolder: ROOT };

/**
 * The place a new vault is offered, as Windows writes it in the person's own folder.
 */
const DEFAULT_PLACE = defaultVaultLocation("home").split(/[\\/]/).slice(1).join("\\");

/**
 * A host a person would have named: it stands for whichever one they add.
 */
const ADDED = "added.example.com:443";

/**
 * The hosts no row spells, because they are the person's own or one of several video providers'.
 */
const HOSTS_THAT_VARY: ReadonlySet<string> = new Set([ADDED, ...embedPreviewHosts("youtube")]);

/**
 * Every thread the app starts through a specification. The core and the compaction worker are
 * started by their own code, and the first test holds this list to every role there is.
 */
const SPECIFICATIONS: readonly ThreadSpecification[] = [
  ...THREAD_SPECIFICATIONS,
  CONTENT_THREAD,
  CREDENTIAL_THREAD,
  DIALOG_THREAD,
  EXPORT_THREAD,
  HISTORY_THREAD,
  RATES_THREAD,
  UPDATE_THREAD,
  linkPreviewThread("added.example.com"),
  modelThread(ADDED),
  previewThread("youtube"),
  storageProbeThread(ADDED),
  streamThread(ADDED),
  syncThread({ vault: VAULT, records: join(ROOT, "records") }, ADDED),
];

/**
 * Every kind of grant the tests below hold the table to. A kind Deno adds that a thread is given
 * fails until it is here and the table has words for it.
 */
const GRANT_KINDS: ReadonlySet<string> = new Set([
  "read",
  "write",
  "net",
  "env",
  "run",
  "ffi",
  "sys",
  "import",
]);

/**
 * Every file that starts a thread, and the threads it starts, as the table names them.
 */
const THREAD_STARTERS: Readonly<Record<string, string>> = {
  "apps/desktop/coreHostTypes.ts": "the core",
  "packages/core/src/threads.ts": "each thread with a specification",
  "packages/mcp-code-mode/src/checker/workWatch.ts":
    "the watch inside the type checker's own process, told of below the table",
  "packages/mcp-code-mode/src/typeStripper.ts": "the type stripper",
  "packages/vault/src/compactionSupervisor.ts": "the compaction worker",
};

/**
 * The pages a person reads to learn what leaves the computer.
 */
const LEAVING_PAGES: readonly string[] = [
  "SECURITY.md",
  "docs/launch/faq.md",
  "site/source/pages/docs/privacy-and-files.html",
  "site/source/pages/privacy.html",
];

/**
 * The pages that say how far the built-in agent reads, and the part of each that does.
 */
const REACH_PAGES: readonly string[] = [
  ...LEAVING_PAGES,
  "site/source/pages/docs/agent.html",
];

/**
 * The pages that say what a key for the whole vault reaches, or what a connected agent can send.
 */
const WHOLE_VAULT_PAGES: readonly string[] = [
  ...REACH_PAGES,
  "docs/features/agent-keys.md",
  "site/source/pages/blog/whiteboard-mcp-server.html",
  "site/source/pages/docs/mcp.html",
];

/**
 * The pages that say what a yes for the whole chat covers.
 */
const CHAT_YES_PAGES: readonly string[] = [
  "SECURITY.md",
  "docs/launch/faq.md",
  "site/source/pages/blog/undo-for-ai-agents.html",
  "site/source/pages/docs/agent.html",
  "site/source/pages/docs/privacy-and-files.html",
];

/**
 * The pages that say what the web view's own folder keeps on Windows.
 */
const WEB_VIEW_PAGES: readonly string[] = [
  "SECURITY.md",
  "docs/contributing/architecture-tour.md",
  "docs/features/encrypted-vaults.md",
  "docs/launch/faq.md",
  "site/source/pages/docs/privacy-and-files.html",
];

/**
 * The id of the board on screen in the tests of how far the agent reads.
 */
const OPEN_BOARD = "B".repeat(26);

/**
 * A board on screen in a vault, as the chat reads the window, or Home when `open` is false.
 */
function chatWindow(open: boolean): ContextInput {
  const board = { id: OPEN_BOARD, name: "Plan", blocks: [], selection: [], project: null };
  return {
    vault: { id: "V".repeat(26), name: "Work" },
    board: open ? board : null,
    boards: new Map([[board.id, board.name]]),
  };
}

/**
 * The boards the agent may read for a question the chat sends from `input` under `state`.
 */
function agentReach(input: ContextInput, state: ContextState): "all" | readonly string[] {
  const { board } = deriveContext(input, state, new Set()).send;
  return builtInScope(input.vault?.id ?? null, board, board !== null).boards;
}

/**
 * A video's address on each site a player loads from, for the name the site goes by.
 */
const VIDEOS: readonly string[] = [
  "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
  "https://player.vimeo.com/video/76979871",
  `https://www.loom.com/embed/${"0".repeat(32)}`,
];

/**
 * The part of a page under the heading `title`, up to the next one of its level.
 */
function sectionOf(markdown: string, title: string): string {
  return markdown.split(/^## /m).find((part) => part.startsWith(title)) ?? "";
}

/**
 * The row of each thread in the security page's table, by the names in backticks in its first cell,
 * or in words for the two threads that have no name in the code.
 */
export function threadRows(markdown: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of sectionOf(markdown, "What is fenced by what").split(/\r?\n/)) {
    const cells = line.split("|");
    if (!line.startsWith("|") || cells.length < 4) continue;
    const first = (cells[1] ?? "").trim();
    for (const [, name] of first.matchAll(/`([a-z-]+)`/g)) rows.set(name ?? "", line);
    if (first.startsWith("Shell host")) rows.set("shell host", line);
    if (first.startsWith("Type stripper")) rows.set("type stripper", line);
  }
  return rows;
}

/**
 * The names a thread's permissions give that its row has to spell: environment variables, system
 * readings, programs, and the hosts it may reach or load code from that are the same on every
 * computer.
 */
export function grantedNames(permissions: Deno.PermissionOptionsObject): string[] {
  const { env, sys, run, net } = permissions;
  return [env, sys, run, net, permissions.import]
    .flatMap((list) => Array.isArray(list) ? list.map(String) : [])
    .filter((name) => !HOSTS_THAT_VARY.has(name))
    .map((name) => name.replace(/:443$/, ""));
}

/**
 * Whether a thread's permissions let it read or write the vault's folder.
 */
function reachesVault(permissions: Deno.PermissionOptionsObject): boolean {
  return [permissions.read, permissions.write]
    .flatMap((list) => Array.isArray(list) ? list.map(String) : [])
    .some((folder) => folder === VAULT || isWithin(folder, VAULT));
}

/**
 * Whether a thread is given nothing beyond the reading of its own code.
 */
function givenNothing(permissions: Deno.PermissionOptionsObject): boolean {
  const { write, net, env, run, ffi, sys } = permissions;
  return [write, net, env, run, ffi, sys, permissions.import].every((grant) => grant === false);
}

/**
 * Whether a source file starts a thread in its code, leaving its comments out.
 */
export function startsThread(source: string): boolean {
  return source.split(/\r?\n/).some((line) =>
    !/^\s*(?:\*|\/\/|\/\*)/.test(line) && /\bnew\s+Worker\s*\(/.test(line)
  );
}

/**
 * The names a source file gives to what it keeps in the app data folder: each written there, or
 * the name of the constant that holds it.
 */
export function appDataNames(source: string): string[] {
  const joined =
    /\bjoin\(\s*(?:start\.appFolder|appFolder|appData|folder),\s*(?:"([^"]+)"|([A-Z][A-Z_]*))/g;
  return [...source.matchAll(joined)].map(([, written, constant]) => written ?? constant ?? "");
}

/**
 * The words of a page on one line, without its markup. A page of the website keeps its title and the
 * description a search engine shows in comments at its top, so those are words too.
 */
export function wordsOf(text: string): string {
  return text.replace(/<!--|-->/g, " . ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

/**
 * Sentences that say the app as a whole can reach, or reads and writes, only its own folders.
 */
export function onlyItsFolders(text: string): string[] {
  const claim =
    /\b(?:app|Notorious|it)\s+(?:can\s+only\s+(?:touch|reach|read|write)|(?:reads?\s+and\s+writes?|touches|reaches)\s+only)\b[^.]{0,200}/gi;
  return [...text.matchAll(claim)].map(([sentence]) => sentence).filter((sentence) =>
    /\bfolders?\b/i.test(sentence)
  );
}

/**
 * Sentences that say a vault's worker is held to the vault's folder and leave out the crash journal
 * it writes in the app data folder.
 */
export function onlyTheVaultFolder(text: string): string[] {
  const held =
    /\b(?:(?:only|(?:fenced|held)\s+to)\s+(?:its|that|the|one)(?:\s+[\w']+){0,3}\s+folder|folder\s+only)\b/i;
  return wordsOf(text).split(/[.:;[\]]\s/).filter((sentence) =>
    /\b(?:vault|worker)/i.test(sentence) && held.test(sentence) &&
    !/\b(?:journal|search|export)\b/i.test(sentence)
  );
}

/**
 * Sentences that say nothing is sent, or only one thing. What a model is asked, a video, the update
 * check and, on Windows, the web view by itself each reach the network, so none of them is true.
 */
export function nothingElseLeaves(text: string): string[] {
  const claims = [
    /\bnothing\s+leaves\s+(?:your|the|this|my)\s+(?:computer|machine|device)\b/i,
    /\bnothing\s+is\s+(?:fetched|sent|uploaded)\b.{0,40}?\b(?:anywhere|except|unless)\b/i,
    /\b(?:one|only)\s+(?:request|call)\b.{0,60}?\b(?:by\s+itself|on\s+its\s+own|goes\s+out)\b/i,
    /\bonly\b.{0,200}?\breach(?:es)?\s+the\s+network\b/i,
    /\bno\s+telemetry\b(?!\s+of\s+(?:its|our)\s+own)/i,
  ];
  return wordsOf(text).split(/[.:;](?:\s|$)/)
    .filter((sentence) => claims.some((claim) => claim.test(sentence)));
}

/**
 * Sentences that say a person's boards stay on their computer, or are never sent. The files do. The
 * text of a board goes to a hosted model when the agent reads it, and nobody is asked, so a sentence
 * that names the model or the agent beside it is left alone.
 */
export function boardsStay(text: string): string[] {
  const claims = [
    /\b(?:boards?|vaults?|notes|work|everything)\b.{0,80}?\b(?:stays?|remains?)\s+(?:only\s+)?(?:on|in)\s+(?:[\w']+\s+){0,3}(?:computers?|disks?|machines?|devices?|drives?|folders?)\b/i,
    /\b(?:boards?|vaults?|notes|work|everything)\b.{0,80}?\b(?:never|not|doesn't|don't)\s+leaves?\b.{0,40}?\b(?:computers?|disks?|machines?|devices?|drives?|folders?)\b/i,
    /\b(?:never|not|doesn't|don't)\s+(?:uploads?\b|sends?\s+(?:your\b|(?:it|them|anything)\s+(?:any\w+|to\s+any\w+)))/i,
    // Notorious makes none, but a model's provider may keep what it was sent.
    /(?<!\b(?:makes?|keeps?)\s)\bno\s+cloud\s+cop(?:y|ies)\b/i,
  ];
  return wordsOf(text).split(/[.:;|](?:\s|$)/).filter((sentence) =>
    claims.some((claim) => claim.test(sentence)) && !/\b(?:models?|agents?)\b/i.test(sentence)
  );
}

/**
 * Sentences that say a model's key is kept in a file in the clear when the key store fails.
 */
export function plainKeyFile(text: string): string[] {
  const kept = /\binterim\s+file\b|\bkeys?\b.{0,80}?\bfalls?\s+back\b/i;
  return wordsOf(text).split(/[.:;](?:\s|$)/)
    .filter((sentence) => kept.test(sentence));
}

/**
 * Sentences that say what the agent reads follows from a board being open. It follows from whether
 * the question names the board, which a person can take off with the board still on screen (#4276).
 */
export function openBoardSettles(text: string): string[] {
  const open =
    /\bboard\s+you\s+have\s+open\b|\b(?:a|no)\s+board\s+(?:is\s+)?open\b|\bnone\s+is\s+open\b/i;
  const reads = /\b(?:reads?|reach(?:es)?|(?:any|every)\s+board)\b/i;
  const named = /\bnamed\b|\b(?:that|its|the\s+board's)\s+name\b|\bchip\b/i;
  return wordsOf(text).split(/[.:;](?:\s|$)/)
    .filter((sentence) => open.test(sentence) && reads.test(sentence) && !named.test(sentence));
}

/**
 * Every page under `path` whose name ends in one of `endings`, or `path` itself for a page.
 */
async function pagesUnder(path: string, endings: readonly string[]): Promise<string[]> {
  if (endings.some((ending) => path.endsWith(ending))) return [path];
  const found: string[] = [];
  for await (const entry of Deno.readDir(path)) {
    const inside = join(path, entry.name);
    if (entry.isDirectory) found.push(...await pagesUnder(inside, endings));
    else if (endings.some((ending) => entry.name.endsWith(ending))) found.push(inside);
  }
  return found;
}

/**
 * The app's own source, by its path in the repository: every package's and the desktop app's,
 * without tests, tools and what a bundle writes.
 */
async function appSource(): Promise<Map<string, string>> {
  const paths = [
    ...await pagesUnder(join(ROOT, "packages"), [".ts", ".tsx"]),
    ...await pagesUnder(join(ROOT, "apps/desktop"), [".ts", ".tsx"]),
  ].map((path) => relative(ROOT, path).replaceAll("\\", "/"));
  const shipped = paths.filter((path) =>
    !/(?:^|\/)(?:tests?|stories|fixtures|generated|chaos|node_modules)\//.test(path)
  );
  const texts = await Promise.all(shipped.map((path) => Deno.readTextFile(join(ROOT, path))));
  return new Map(shipped.map((path, index) => [path, texts[index] ?? ""]));
}

/**
 * The pages a person reads, by their path in the repository.
 */
async function pagesPeopleRead(): Promise<Map<string, string>> {
  const paths = [
    ...await pagesUnder(join(ROOT, "docs/launch"), [".md"]),
    ...await pagesUnder(join(ROOT, "docs/contributing"), [".md"]),
    ...await pagesUnder(join(ROOT, "docs/features"), [".md"]),
    ...await pagesUnder(join(ROOT, "site/source/pages"), [".html"]),
    ...["AGENTS.md", "README.md", "SECURITY.md", "PROJECT_STATUS.md", "docs/code-signing-policy.md"]
      .map((name) => join(ROOT, name)),
  ];
  assert(paths.length > 20, "the pages are found");
  const pages = new Map<string, string>();
  for (const path of paths) {
    pages.set(relative(ROOT, path).replaceAll("\\", "/"), await Deno.readTextFile(path));
  }
  // The public tree's own copies of some pages, which people read and which are nowhere else here.
  for (const name of PUBLIC_TEMPLATES) {
    const path = `tools/publicExport/templates/${name}.md.template`;
    const text = await readOptionalText(join(ROOT, path));
    if (text !== null) pages.set(path, text);
  }
  return pages;
}

Deno.test({
  name: "security page: every kind of thread has a row, and no row names one there is not",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const rows = threadRows(SECURITY_PAGE ?? "");
    const threads = ["shell host", "type stripper", ...THREAD_ROLES];
    assertEquals([...rows.keys()].toSorted(), threads.toSorted());
    // The specifications above leave out only the two threads that have none.
    const specified = new Set<string>(SPECIFICATIONS.map((specification) => specification.role));
    assertEquals(THREAD_ROLES.filter((role) => !specified.has(role)), ["core", "compaction"]);
  },
});

Deno.test("security page: every place in the code that starts a thread is one the table covers", () => {
  const starters = [...APP_SOURCE].filter(([, source]) => startsThread(source));
  assertEquals(starters.map(([path]) => path).toSorted(), Object.keys(THREAD_STARTERS).toSorted());
});

Deno.test({
  name: "security page: the shell host's row names every permission the app is built with",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const row = present(threadRows(SECURITY_PAGE ?? "").get("shell host"), "the shell host's row");
    for (const platform of DESKTOP_PLATFORMS) {
      for (const flag of desktopPermissions(platform)) {
        // The libraries are named one by one below the table; every other flag is written whole.
        const name = flag.startsWith("--allow-ffi=") ? "--allow-ffi" : flag;
        assert(row.includes(`\`${name}\``), `the row leaves out ${name}, which ${platform} grants`);
      }
    }
  },
});

Deno.test({
  name: "security page: the core's row says it reaches every file and names every other grant",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const row = present(threadRows(SECURITY_PAGE ?? "").get("core"), "the core's row");
    const permissions = corePermissions("the app's own executable");
    assertEquals([permissions.read, permissions.write], [true, true]);
    assert(row.includes("every file"), "the core may read and write the whole disk");
    const names = grantedNames(permissions);
    assert(names.length >= 7, names.join(", "));
    for (const name of names) assert(row.includes(name), `the row leaves out ${name}`);
    // What it is refused is said too, so gaining either fails here.
    assertEquals([permissions.ffi, permissions.sys], [false, false]);
    assert(row.includes("No system library and no system information"), "what the core is refused");
    assertEquals(Object.keys(permissions).filter((kind) => !GRANT_KINDS.has(kind)), []);
  },
});

Deno.test({
  name: "security page: each worker's row says whether it reaches the vault, and names its grants",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const rows = threadRows(SECURITY_PAGE ?? "");
    for (const specification of SPECIFICATIONS) {
      const { role } = specification;
      const row = present(rows.get(role), `the ${role} row`);
      const permissions = threadPermissions(specification, PATHS);
      const given = reachesVault(permissions);
      assertEquals(row.includes("vault's folder"), given, `${role}: the vault`);
      // A thread that is not given the vault can still reach one inside the folder it is given.
      const inside = !given && reachesVault(threadPermissions(specification, HOLDING));
      assertEquals(row.includes("a vault inside it"), inside, `${role}: a vault inside its folder`);
      assert(!row.includes("every file"), `${role} is fenced to folders it is given`);
      assertEquals(row.includes("nothing else"), givenNothing(permissions), `${role}: nothing`);
      // The key store takes libraries on Windows and macOS and a program on Linux; its row says both.
      const libraries = permissions.ffi !== false || role === "credential";
      assertEquals(row.includes("system libraries"), libraries, `${role}: system libraries`);
      assertEquals(Object.keys(permissions).filter((kind) => !GRANT_KINDS.has(kind)), []);
      for (const name of grantedNames(permissions)) {
        assert(row.includes(name), `the ${role} row leaves out ${name}`);
      }
    }
  },
});

Deno.test({
  name: "security page: the sync worker's row says whether the app offers syncing yet",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const row = present(threadRows(SECURITY_PAGE ?? "").get("sync"), "the sync row");
    const held = present(pluginOf("sync"), "the sync plugin").availability === "unreleased";
    assertEquals(row.includes("which the app does not offer yet"), held);
  },
});

Deno.test({
  name: "security page: the two threads with no specification are given nothing, and it says so",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const rows = threadRows(SECURITY_PAGE ?? "");
    const fence: Record<string, unknown> = { ...compactionPermissions() };
    assertEquals(Object.entries(fence).filter(([, grant]) => grant !== false), []);
    assertEquals(FENCED_WORKER.deno.permissions, "none");
    for (const name of ["compaction", "type stripper"]) {
      assert(present(rows.get(name), `the ${name} row`).includes("nothing else"), name);
    }
  },
});

Deno.test({
  name: "security page: everything the app keeps in the app data folder is named",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const section = sectionOf(SECURITY_PAGE ?? "", "What is on the disk");
    const keepers = [...APP_SOURCE].filter(([path]) =>
      path === "packages/core/src/coreParts.ts" || /^apps\/desktop\/[^/]+\.ts$/.test(path)
    );
    const names = new Set(keepers.flatMap(([, text]) => appDataNames(text)));
    assert(names.size >= 15, [...names].join(", "));
    const whole = [...APP_SOURCE.values()].join("\n");
    for (const name of names) {
      // A constant is read where it is declared, so the page is held to the name on the disk.
      const declared = new RegExp(`export const ${name}(?:: string)? = "([^"]+)"`).exec(whole);
      const kept = /^[A-Z_]+$/.test(name) ? present(declared?.[1], `the value of ${name}`) : name;
      assert(section.includes(`\`${kept}\``), `the page leaves out ${kept}`);
    }
  },
});

Deno.test({
  name:
    "security page: every thread that may reach a host off this computer has a row in what leaves",
  ignore: SECURITY_PAGE === null,
  fn: () => {
    const section = sectionOf(SECURITY_PAGE ?? "", "What leaves the computer");
    const rows = section.split(/\r?\n/).filter((line) => line.startsWith("|"));
    const sending = new Set<string>();
    for (const specification of SPECIFICATIONS) {
      const { net } = threadPermissions(specification, PATHS);
      if (net === false) continue;
      const { role } = specification;
      const own = rows.filter((row) => (row.split("|").at(-2) ?? "").includes(`\`${role}\``));
      assert(own.length > 0, `no row says what the ${role} worker sends`);
      sending.add(role);
      // A host that is the same on every computer is spelled.
      const hosts = (Array.isArray(net) ? net : []).map(String);
      for (const host of hosts.filter((name) => !HOSTS_THAT_VARY.has(name))) {
        assert(own.some((row) => row.includes(host.replace(/:443$/, ""))), `${role}: ${host}`);
      }
    }
    // And no row names a worker that has no network.
    const named = rows.flatMap((row) =>
      [...(row.split("|").at(-2) ?? "").matchAll(/`([a-z-]+)`/g)].map(([, name]) => name ?? "")
    );
    assertEquals([...new Set(named)].toSorted(), [...sending].toSorted());
  },
});

Deno.test("every site a video plays from is named, for a person and with its host", () => {
  const read = VIDEOS.map((href) => present(readEmbed(href), href));
  assertEquals(read.map((video) => video.origin).toSorted(), [...EMBED_FRAME_ORIGINS].toSorted());
  const section = sectionOf(SECURITY_PAGE ?? "", "What leaves the computer");
  for (const { origin, providerName } of read) {
    for (const path of LEAVING_PAGES) {
      assert(present(PAGES.get(path), path).includes(providerName), `${path}: ${providerName}`);
    }
    if (SECURITY_PAGE !== null) assert(section.includes(new URL(origin).host), origin);
  }
});

Deno.test("the pages say that what the agent reads goes to its model, and that it does not ask first", () => {
  // packages/core/tests/agentReads.test.ts proves both through a real core.
  for (const path of [...LEAVING_PAGES, "site/source/pages/docs/agent.html"]) {
    const page = present(PAGES.get(path), path).replace(/\s+/g, " ");
    assert(/what(?:ever)? the (?:built-in )?agent reads to answer/i.test(page), `${path}: reads`);
    assert(/not before it reads one|does not ask before it reads/.test(page), `${path}: asks`);
  }
  for (const path of LEAVING_PAGES) {
    assert(/\bcontacts Microsoft\b/.test(present(PAGES.get(path), path)), `${path}: WebView2`);
  }
});

Deno.test("the pages say how far the agent reads, as the chat and the core settle it", () => {
  const beside = chatWindow(true);
  assertEquals(agentReach(beside, INITIAL_CONTEXT), [OPEN_BOARD]);
  assertEquals(agentReach(chatWindow(false), INITIAL_CONTEXT), "all");

  // Taking the board's name off a question lets the agent read more. #4276 is to end that, and then
  // the pages stop saying it.
  const removed = removeChip(INITIAL_CONTEXT, "board");
  assert(removed.ok);
  const widens = agentReach(beside, removed.state) === "all";
  for (const path of [...REACH_PAGES, ...SECURITY_PATHS]) {
    const page = present(ALL_PAGES.get(path), path).replace(/\s+/g, " ");
    assert(/above the message box/.test(page), `${path}: where the board is named`);
    assert(/\b(?:any|every) board (?:in|of) the vault\b/.test(page), `${path}: the whole vault`);
    const says =
      /\bremove (?:that|the board's) name\b|\bthat name removed\b|\bchip the person took off\b/;
    assertEquals(says.test(page), widens, `${path}: a name taken off`);
  }
  const claims = [...ALL_PAGES].flatMap(([page, text]) =>
    openBoardSettles(text).map((claim) => `${page}: ${claim}`)
  );
  assertEquals(claims, []);
});

Deno.test("the pages say that a person's name goes with what the agent reads, and where it is from", () => {
  // agentReads.test.ts sees the name in what a real core sends.
  const window = present(APP_SOURCE.get("apps/desktop/window.ts"), "the shell host's window");
  const fromAccount = /function personName\(\)[^}]*Deno\.env\.get\("USERNAME"\)/.test(window);
  for (const path of REACH_PAGES) {
    const page = present(PAGES.get(path), path).replace(/\s+/g, " ");
    assert(/names of (?:the people who worked on|whoever made) it/.test(page), path);
    if (path === "SECURITY.md") continue;
    assertEquals(/the name of your account on th(?:is|e) computer/.test(page), fromAccount, path);
  }
});

Deno.test("the pages say that an agent with the whole vault reads the chats too", () => {
  // agentReads.test.ts has a connected agent read one through a real core. #4292 is to settle it.
  for (const path of [...WHOLE_VAULT_PAGES, ...SECURITY_PATHS]) {
    const page = wordsOf(present(ALL_PAGES.get(path), path));
    assert(/\bwhole vault\b.{0,120}?\bchats\b/i.test(page), path);
  }
});

Deno.test("the pages say that a yes for the chat goes with it to another board", () => {
  // chatSend.test.ts takes an allowed chat to a second board. #4293 is to change it.
  for (const path of [...CHAT_YES_PAGES, ...SECURITY_PATHS]) {
    const page = wordsOf(present(ALL_PAGES.get(path), path));
    const goes = /\b(?:another|next)(?: board)? (?:you|they) open\b|\bthis one or another\b/;
    assert(goes.test(page), path);
  }
});

Deno.test("the pages that name the web view's folder all say it keeps what a person types on Windows", () => {
  // Read from the released app, since only the packaged app has the folder. #4277 changes them.
  for (const path of [...WEB_VIEW_PAGES, ...SECURITY_PATHS]) {
    const page = present(ALL_PAGES.get(path), path).replace(/\s+/g, " ");
    assert(/some of what (?:you type|a person types)\b/.test(page), `${path}: what is typed`);
    assert(/\bin plain text\b/.test(page), `${path}: in plain text`);
  }
});

Deno.test("the pages that name the web view's folder all say what an earlier version left is still there", () => {
  // The page keeps no request since ADR-0703, but an update clears nothing. #4284 changes them.
  for (const path of [...WEB_VIEW_PAGES, ...SECURITY_PATHS]) {
    const page = present(ALL_PAGES.get(path), path).replace(/\s+/g, " ");
    assert(/\ban earlier version left (?:is still|stays)\b/.test(page), path);
  }
});

Deno.test("no page a person reads says that nothing, or only one thing, leaves the computer", () => {
  const claims = [...PAGES].flatMap(([page, text]) =>
    // Release notes say what was said on the day.
    page.includes("release-notes")
      ? []
      : nothingElseLeaves(text).map((claim) => `${page}: ${claim}`)
  );
  assertEquals(claims, []);
});

Deno.test("no page a person reads says that boards stay on the computer, or are never sent", () => {
  const claims = [...ALL_PAGES].flatMap(([page, text]) =>
    // Release notes say what was said on the day.
    page.includes("release-notes") ? [] : boardsStay(text).map((claim) => `${page}: ${claim}`)
  );
  assertEquals(claims, []);
});

Deno.test({
  name:
    "the film's own words are the only ones that say so, and a note beside it says what is sent",
  ignore: LAUNCH_FACTS === null,
  fn: () => {
    const lines = (LAUNCH_FACTS ?? "").split(/\r?\n/);
    // The film ends on the claim, and what describes the film has to say what it shows. Once it is
    // cut again its description no longer holds the claim, and this fails until the note goes too.
    const claims = lines.filter((line) => boardsStay(line).length > 0);
    assertEquals(claims.map((line) => /"([^"]+)"/.exec(line)?.[1]), ["alt.heroFilm"]);
    const note = "What an agent reads on your boards goes to the model it uses.";
    assert(lines.some((line) => line.includes('"filmNote"') && line.includes(note)), "the posts");
    const home = present(PAGES.get("site/source/pages/index.html"), "the front page");
    assert(home.includes(note), "the front page, under the film");
  },
});

Deno.test("no page says a model key goes in a file in the clear, which the app as built never does", () => {
  // The store counts as there when its libraries are granted, and both builds grant them.
  for (const platform of ["windows", "macos"] as const) {
    const granted = desktopPermissions(platform)
      .flatMap((flag) => flag.startsWith("--allow-ffi=") ? flag.slice(12).split(",") : []);
    const { ffi, run } = credentialAccess(platform);
    assert(ffi.length > 0 && ffi.every((library) => granted.includes(library)), platform);
    assertEquals(run, [], platform);
  }
  // What a failing store then does is in packages/core/tests/keyMove.test.ts.
  const claims = [...PAGES].flatMap(([page, text]) =>
    plainKeyFile(text).map((claim) => `${page}: ${claim}`)
  );
  assertEquals(claims, []);
});

Deno.test("the privacy page names exchange rates only once the app has the switch for them", () => {
  const page = present(PAGES.get("site/source/pages/docs/privacy-and-files.html"), "the page");
  const held = isFeatureUnreleased("solve.numbers");
  assertEquals(/exchange rates/i.test(page), !held);
  const row = threadRows(SECURITY_PAGE ?? "").get("rates");
  if (row !== undefined) assertEquals(row.includes("Never runs in this version"), held);
});

Deno.test("the pages say where a vault is encrypted as the app offers it", () => {
  const offers = (path: string) => /encrypt/i.test(present(APP_SOURCE.get(path), path));
  // The box is in New vault, and the first start has none.
  assertEquals(offers("packages/app/src/welcome.tsx"), true);
  assertEquals(offers("packages/app/src/onboarding.tsx"), false);
  for (
    const path of [
      "docs/features/encrypted-vaults.md",
      "site/source/pages/docs/privacy-and-files.html",
    ]
  ) {
    const page = present(PAGES.get(path), path);
    assert(page.includes("File, New vault"), `${path}: where the box is`);
    assert(page.includes("the first start") || page.includes("The first start"), path);
  }
});

Deno.test("the pages name the web view's folder as the uninstaller does, and where new vaults go", () => {
  const script = innoScript({ version: "1.2.3", root: "C:\\repo", outputFolder: "C:\\repo\\dist" });
  const removed = /Type: filesandordirs; Name: "\{app\}\\([^"]+)"/.exec(script)?.[1];
  const webView = present(removed, "the folder the uninstaller removes beside the program");
  for (
    const path of [
      "SECURITY.md",
      "site/source/pages/docs/privacy-and-files.html",
      "site/source/pages/docs/install-windows.html",
      ...SECURITY_PATHS,
    ]
  ) {
    const page = present(ALL_PAGES.get(path), path);
    assert(page.includes(webView), `${path} leaves out ${webView}`);
    // The one place Windows' folder dialog is not asked about.
    assert(page.includes(DEFAULT_PLACE), `${path} leaves out ${DEFAULT_PLACE}`);
  }
  // The zip is never told to go where vaults go: removing the program would remove them.
  const install = PAGES.get("site/source/pages/docs/install-windows.html") ?? "";
  assert(!install.includes(`value="${DEFAULT_PLACE}"`), "the zip goes in a folder of its own");
});

Deno.test("no page a person reads says a vault's worker reaches only the vault's folder", () => {
  const claims = [...PAGES].flatMap(([page, text]) =>
    // Release notes say what was said on the day.
    page.includes("release-notes")
      ? []
      : onlyTheVaultFolder(text).map((claim) => `${page}: ${claim}`)
  );
  assertEquals(claims, []);
});

Deno.test("no page a person reads says the app can reach only its own folders", async () => {
  const claims = [
    ["docs/architecture/security.md", SECURITY_PAGE ?? ""],
    [
      "docs/product/principles.md",
      await readOptionalText(join(ROOT, "docs/product/principles.md")) ?? "",
    ],
    ...PAGES,
  ].flatMap(([page, text]) => onlyItsFolders(text ?? "").map((claim) => `${page}: ${claim}`));
  assertEquals(claims, []);
});

Deno.test("threadRows: reads a row for each name, and nothing outside the section", () => {
  const table =
    "## What is fenced by what\n\n| Thread | Reaches | Kept by |\n| --- | --- | --- |\n" +
    "| Shell host | everything | its code |\n| `board`, `content` | nothing | |\n" +
    "| Type stripper, for scripts | nothing | |\n\n## After\n\n| `core` | not read | |\n";
  assertEquals([...threadRows(table).keys()], ["shell host", "board", "content", "type stripper"]);
  assertEquals([...threadRows(table.replaceAll("\n", "\r\n")).keys()].length, 4);
  for (const empty of ["", "## What is fenced by what", "| `core` | no section | |"]) {
    assertEquals(threadRows(empty).size, 0);
  }
});

Deno.test("grantedNames: the names a row has to spell, and none for a bare or refused grant", () => {
  assertEquals(grantedNames({ env: ["A"], sys: ["hostname"], run: ["tool"], net: ["a.example"] }), [
    "A",
    "hostname",
    "tool",
    "a.example",
  ]);
  assertEquals(grantedNames({ import: ["code.example:443"] }), ["code.example"]);
  assertEquals(
    grantedNames({ env: true, sys: false, run: false, net: [ADDED], import: false }),
    [],
  );
  assertEquals(grantedNames({}), []);
});

Deno.test("startsThread: finds a worker started in code, and none in a comment or a look-alike", () => {
  for (const source of ["const w = new Worker(url);", "\r\n  return new  Worker (url, options);"]) {
    assert(startsThread(source), source);
  }
  const quiet = ["", " * new Worker(url)", "// new Worker(url)", "new WorkerChannel(worker)"];
  for (const source of [...quiet, "newWorkerLife()", ...PROTOTYPE_WORDS]) {
    assert(!startsThread(source), source);
  }
});

Deno.test("appDataNames: finds names and constants joined on the app data folder, and no others", () => {
  const source = `join(start.appFolder, "journal"), join(folder, LOCK_FILE), join(root, "vault")`;
  assertEquals(appDataNames(source), ["journal", "LOCK_FILE"]);
  assertEquals(appDataNames(`join(\n  appData,\n  "sync", vaultId)`), ["sync"]);
  for (const none of ["", `join(folder, name)`, `join(folder)`, ...PROTOTYPE_WORDS]) {
    assertEquals(appDataNames(none), [], none);
  }
});

Deno.test("onlyTheVaultFolder: finds the claim in prose, a diagram and markup, and leaves true ones", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const claim of [
        "Each vault runs in its own worker, and the worker can reach only that vault's folder.",
        "The core opens each vault in a worker fenced to that one folder, and agents reach it.",
        `Vault["Vault worker<br/>its own folder only"]`,
        "one <strong>vault</strong> worker that reaches\nonly its own folder",
      ]
    ) assertEquals(onlyTheVaultFolder(claim).length, 1, claim);
    for (
      const fine of [
        "",
        "The worker can reach only that vault's folder and that vault's crash journal.",
        "The search worker reaches only its index folder.",
        "Your vaults are only folders.",
        ...PROTOTYPE_WORDS,
      ]
    ) assertEquals(onlyTheVaultFolder(fine), [], fine);
    // A long page is read at once, whatever is in it.
    const started = performance.now();
    onlyTheVaultFolder("a vault worker held to the ".repeat(20_000));
    assertFasterThan(performance.now() - started, 1_000, "a long page must not stall the scan");
  });
});

Deno.test("nothingElseLeaves: finds each way the claim was put, and leaves true sentences alone", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const claim of [
        "Settings. Nothing is fetched unless you turn it on, except the daily update check",
        "Only a model you add, the update check and the features you turn on reach the network.",
        "Until you add a model, this is the only request it makes by itself.",
        "One request goes out on its own: Check for updates",
        "The one call it makes on its own is the update check.",
        "A folder of yours. <strong>Nothing leaves</strong> your\r\ncomputer.",
        "A crash log is written on your computer, and nothing is sent anywhere.",
        "There is no telemetry.",
      ]
    ) assertEquals(nothingElseLeaves(claim).length, 1, claim);
    for (
      const fine of [
        "",
        "Notorious writes a crash log, and nothing from it is sent anywhere.",
        "Nothing about you or your vaults is sent.",
        "A local model needs no key, and nothing you ask it leaves your computer.",
        "Notorious has no telemetry of its own.",
        "Nothing is sent until the last held arrow comes up.",
        "The page has to ask the core, one request at a time.",
        ...PROTOTYPE_WORDS,
      ]
    ) assertEquals(nothingElseLeaves(fine), [], fine);
    // A page with no full stop in it is read at once: each look ahead is bounded.
    const started = performance.now();
    nothingElseLeaves("only nothing is sent ".repeat(20_000));
    assertFasterThan(performance.now() - started, 1_000, "a long page must not stall the scan");
  });
});

Deno.test("wordsOf: a page's words on one line, the description a search engine shows among them", () => {
  const page =
    "<!-- title: Privacy -->\n<!-- description: Boards stay\r\nhere. -->\n<p>One <b>two</b></p>";
  const words = wordsOf(page).split(/\s+/).filter((word) => word !== "" && word !== ".");
  assertEquals(words, [
    "title:",
    "Privacy",
    "description:",
    "Boards",
    "stay",
    "here.",
    "One",
    "two",
  ]);
  for (const same of ["", "a < b", ...PROTOTYPE_WORDS]) assertEquals(wordsOf(same), same);
});

Deno.test("boardsStay: finds each way the claim was put, and leaves the true sentences alone", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const claim of [
        "<h1>Notorious collects nothing.</h1>\n<p>Your boards stay on your computer.</p>",
        '<h2><span class="dimmed">Your boards stay</span> on your computer.</h2>',
        "<!-- description: The app is local first, your boards stay on your disk, and it is free. -->",
        "Boards are files in the vault folder you chose, so they stay on your disk.",
        "Boards stay in the folder you chose.",
        "Your work never leaves your\r\nmachine.",
        "A vault does not leave this computer.",
        "It keeps your work in files on your own computer and does not send it anywhere.",
        "Notorious does not upload it, and you can back the folder up.",
        "We never send your boards to anybody.",
        "There is no account, and there is no cloud copy of your work.",
      ]
    ) assertEquals(boardsStay(claim).length, 1, claim);
    for (
      const fine of [
        "",
        "Your boards are files in a folder you choose, and we never see them.",
        "What an agent reads on a board goes to its model, and stays on your computer when that runs there.",
        "Your key is kept on your computer.",
        "Notorious makes no cloud copy of your work.",
        "The answer says how many pictures go with the files, but does not send them.",
        "What the agent changed stays on your boards.",
        "Deno's copy of the app's code stays in the temporary folder.",
        "The crash log, comments you began and did not send, and the names of boards you deleted.",
        ...PROTOTYPE_WORDS,
      ]
    ) assertEquals(boardsStay(fine), [], fine);
    // A page with no full stop in it is read at once: each look ahead is bounded.
    const started = performance.now();
    boardsStay("your boards stay on the work never ".repeat(20_000));
    assertFasterThan(performance.now() - started, 1_000, "a long page must not stall the scan");
  });
});

Deno.test("openBoardSettles: finds each way the claim was put, and leaves the true sentences alone", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const claim of [
        "With a board open, the agent can read that board and the names of the projects it is in.",
        "That can be the text of the board you have open, or of any board in the vault.",
        "The agent can read any board in the\r\nvault when <strong>none</strong> is open.",
        "With no board open, such as on Home, it can read every board in the vault.",
      ]
    ) assertEquals(openBoardSettles(claim).length, 1, claim);
    for (
      const fine of [
        "",
        "While the board you have open is named above the message box, it can read that board.",
        "If you remove that name, or no board is open, it may read any board in the vault.",
        "Press the Ask bar at the foot of the board you have open.",
        "A connected agent reads every board its key allows.",
        ...PROTOTYPE_WORDS,
      ]
    ) assertEquals(openBoardSettles(fine), [], fine);
    // A page with no full stop in it is read at once.
    const started = performance.now();
    openBoardSettles("the board you have open reads any board ".repeat(20_000));
    assertFasterThan(performance.now() - started, 1_000, "a long page must not stall the scan");
  });
});

Deno.test("plainKeyFile: finds the claim, and leaves the encrypted file on Linux alone", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const claim of [
        "If that store cannot be reached, keys fall back to a file that is not encrypted.",
        "The key falls\nback to a file.",
        "It goes in an <em>interim</em> file.",
      ]
    ) assertEquals(plainKeyFile(claim).length, 1, claim);
    for (
      const fine of [
        "",
        "On Linux with no running keyring, keys go in an encrypted file.",
        "On Windows and macOS, if that store cannot keep a key, the key is not kept, and Settings says so.",
        "The keyboard falls back to the page.",
        ...PROTOTYPE_WORDS,
      ]
    ) assertEquals(plainKeyFile(fine), [], fine);
    const started = performance.now();
    plainKeyFile("the key goes in a file ".repeat(20_000));
    assertFasterThan(performance.now() - started, 1_000, "a long page must not stall the scan");
  });
});

Deno.test("onlyItsFolders: finds the claim however it is put, and leaves true sentences alone", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const claim of [
        "The app reads and writes only its app data folder and the vault folders you chose.",
        "By design: it can only touch its app data folder and the vault folders.",
        "the app reads\nand writes only those folders and its own data folder",
      ]
    ) assertEquals(onlyItsFolders(claim).length, 1, claim);
    for (
      const fine of [
        "",
        "Each vault has its own worker that reaches only its folder.",
        "The app reads and writes its app data folder and the vault folders you chose.",
        "Notorious reads and writes only text here.",
        ...PROTOTYPE_WORDS,
      ]
    ) assertEquals(onlyItsFolders(fine), [], fine);
    // A page with no full stop in it is read at once: each look ahead is bounded.
    const started = performance.now();
    onlyItsFolders("the app reads and writes only ".repeat(20_000));
    assertFasterThan(performance.now() - started, 1_000, "a long page must not stall the scan");
  });
});
