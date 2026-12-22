/**
 * @module
 * Where the person can go from the path above a board and from the Go to panel (ADR-0278): the
 * rules, with no screen in them. It answers what pressing a level goes to (`resolveGo`), what a
 * switch target names and whether it may be shown (`resolveSwitch`), the projects with their board
 * counts, the boards of a project, and a search over every board, project and vault with the
 * matched letters, the project of each board and the recent boards first. A target that names
 * nothing, a prototype word, a vault another window holds or a name that only looks like another
 * is answered with a refusal or no match, never an error and never a guess.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["A press on a crumb"] --> GO["resolveGo: home, project page, rename"]
 *   ARROW["A row of a sibling menu, the panel, app.nav.switch"] --> SWITCH["resolveSwitch: board, project, vault, or a refusal"]
 *   TYPE["Typing in the panel"] --> FIND["searchTargets: ranked, recent first"]
 * ```
 */
import type { TreeEntry, VaultRecord } from "./types.ts";

/**
 * A level of the path above a board.
 */
export type NavLevel = "vault" | "project" | "board";

/**
 * The longest search read; a longer one is cut.
 */
export const MAX_SEARCH = 200;

/**
 * The most results one search answers.
 */
export const MAX_RESULTS = 60;

/**
 * The most boards remembered as recent.
 */
export const MAX_RECENT = 8;

/**
 * The most boards kept as recent: more than are drawn, so boards deleted since leave enough.
 */
export const MAX_KEPT_RECENT = 12;

/**
 * What the model reads of the app.
 */
export interface NavSnapshot {
  readonly entries: readonly TreeEntry[];
  /**
   * The tree id of the board shown, or null for Home and any other screen.
   */
  readonly board: string | null;
  readonly vault: { readonly id: string; readonly name: string } | null;
  readonly recent: readonly VaultRecord[];
  /**
   * The ids of vaults another window holds (ADR-0271).
   */
  readonly elsewhere: readonly string[];
  /**
   * How many deleted projects and boards this device still keeps, which Recently deleted lists;
   * absent reads as none.
   */
  readonly removed?: number;
}

/**
 * Why a target was refused.
 */
export type NavRefusal =
  | { readonly reason: "no-board" }
  | { readonly reason: "unknown-board" | "unknown-project" | "unknown-vault" }
  | { readonly reason: "elsewhere" | "unavailable"; readonly name: string };

/**
 * What a press on a level, or a chosen target, shows.
 */
export type NavMove =
  | { readonly move: "home" }
  | { readonly move: "project"; readonly project: string }
  | { readonly move: "board"; readonly entry: TreeEntry }
  | { readonly move: "rename" }
  | { readonly move: "vault"; readonly path: string; readonly name: string }
  | ({ readonly move: "refused" } & NavRefusal);

/**
 * The entry with this id, found by comparing ids, so a prototype word names nothing.
 */
export function entryNamed(entries: readonly TreeEntry[], id: unknown): TreeEntry | undefined {
  if (typeof id !== "string") return undefined;
  return entries.find((entry) => entry.id === id);
}

/**
 * The project a board or project sits in: its nearest project above it, or undefined at the top.
 * A tree that loops (a damaged vault) ends the walk.
 */
export function projectOf(entries: readonly TreeEntry[], id: string | null): TreeEntry | undefined {
  let at = entryNamed(entries, id);
  for (let step = 0; step < 32 && at !== undefined; step++) {
    const parent = entryNamed(entries, at.parent);
    if (parent === undefined) return undefined;
    if (parent.kind === "project") return parent;
    at = parent;
  }
  return undefined;
}

/**
 * The projects, in the tree's order.
 */
export function projectsOf(entries: readonly TreeEntry[]): TreeEntry[] {
  return entries.filter((entry) => entry.kind === "project");
}

/**
 * The boards directly in a project, or in none for null, starred first, then in the tree's order.
 */
export function boardsOf(entries: readonly TreeEntry[], project: string | null): TreeEntry[] {
  const boards = entries.filter((entry) => entry.kind === "board" && entry.parent === project);
  return [
    ...boards.filter((board) => board.starred === true),
    ...boards.filter((board) => board.starred !== true),
  ];
}

/**
 * How many boards each project holds directly, by project id.
 */
export function boardCounts(entries: readonly TreeEntry[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind !== "board" || entry.parent === null) continue;
    counts.set(entry.parent, (counts.get(entry.parent) ?? 0) + 1);
  }
  return counts;
}

/**
 * What a press on `level` goes to: the vault's Home, the project page of the board shown, or the
 * board's name in place. With no board shown, the project level has no page to go to but Home's.
 */
export function resolveGo(level: NavLevel, snapshot: NavSnapshot): NavMove {
  if (level === "vault") return { move: "home" };
  if (level === "board") {
    return snapshot.board === null ? { move: "refused", reason: "no-board" } : { move: "rename" };
  }
  const project = projectOf(snapshot.entries, snapshot.board);
  return project === undefined ? { move: "home" } : { move: "project", project: project.id };
}

/**
 * What choosing the vault, project or board `id` shows, or why it may not be shown.
 */
export function resolveSwitch(
  kind: NavLevel,
  id: unknown,
  snapshot: NavSnapshot,
): NavMove {
  if (kind === "vault") return resolveVault(id, snapshot);
  const entry = entryNamed(snapshot.entries, id);
  if (kind === "project") {
    return entry?.kind === "project"
      ? { move: "project", project: entry.id }
      : { move: "refused", reason: "unknown-project" };
  }
  return entry?.kind === "board" && entry.documentId !== null
    ? { move: "board", entry }
    : { move: "refused", reason: "unknown-board" };
}

/**
 * The vault `id` names: the one open here is Home, one another window holds is refused by name,
 * one the list marks missing, newer or damaged is refused by name, and any other opens by its path.
 */
function resolveVault(id: unknown, snapshot: NavSnapshot): NavMove {
  if (typeof id !== "string") return { move: "refused", reason: "unknown-vault" };
  if (snapshot.vault?.id === id) return { move: "home" };
  const found = snapshot.recent.find((vault) => vault.id === id);
  if (found === undefined) return { move: "refused", reason: "unknown-vault" };
  if (snapshot.elsewhere.includes(found.id)) {
    return { move: "refused", reason: "elsewhere", name: found.name };
  }
  if (found.status !== undefined && found.status !== null) {
    return { move: "refused", reason: "unavailable", name: found.name };
  }
  return { move: "vault", path: found.path, name: found.name };
}

/**
 * A name folded for matching, with where each folded letter came from in the name.
 */
interface Folded {
  readonly text: string;
  readonly from: readonly number[];
}

const FOLDED = new WeakMap<object, Folded>();

/**
 * `name` in the form searches compare: compatibility forms joined (full-width letters read as
 * ordinary ones), lower case. Look-alike letters from another script stay different, and so do
 * names that differ only in what looks alike, which the results tell apart by their project.
 */
export function foldName(name: string): Folded {
  let text = "";
  const from: number[] = [];
  let index = 0;
  for (const letter of name) {
    const folded = letter.normalize("NFKC").toLocaleLowerCase();
    for (let at = 0; at < folded.length; at++) from.push(index);
    text += folded;
    index += letter.length;
  }
  return { text, from };
}

/**
 * The folded name of an entry, kept for as long as the entry is.
 */
function foldedEntry(entry: TreeEntry): Folded {
  let folded = FOLDED.get(entry);
  if (folded === undefined) {
    folded = foldName(entry.name);
    FOLDED.set(entry, folded);
  }
  return folded;
}

/**
 * The query as it is searched: cut to `MAX_SEARCH`, white space trimmed, folded.
 */
export function foldQuery(query: string): string {
  return foldName(query.slice(0, MAX_SEARCH).trim()).text;
}

/**
 * How well a folded name matches a folded query: 0 exact, 1 starts with it, 2 a word starts with
 * it, 3 holds it, or null for no match; and where, as a start in the folded name.
 */
function matchOf(name: string, query: string): { class: number; at: number } | null {
  const at = name.indexOf(query);
  if (at < 0) return null;
  if (name === query) return { class: 0, at };
  if (at === 0) return { class: 1, at };
  const before = name.charAt(at - 1);
  return { class: /[\s\-_/.,:;()]/.test(before) ? 2 : 3, at };
}

/**
 * The letters of a name a search matched, as `[start, end)` in the name itself.
 */
export function matchRange(name: string, query: string): readonly [number, number] | null {
  const needle = foldQuery(query);
  if (needle === "") return null;
  const folded = foldName(name);
  const at = folded.text.indexOf(needle);
  if (at < 0) return null;
  const start = folded.from[at] ?? 0;
  const lastFolded = folded.from[at + needle.length - 1] ?? start;
  // The end is past the whole letter the last folded letter came from.
  let end = lastFolded;
  for (const letter of name.slice(lastFolded)) {
    end += letter.length;
    break;
  }
  return [start, end];
}

/**
 * One result of a search.
 */
export interface NavHit {
  readonly kind: NavLevel;
  readonly id: string;
  readonly name: string;
  /**
   * The project a board is in (or the project above a project), to tell same names apart.
   */
  readonly project: string | null;
  readonly range: readonly [number, number] | null;
  /**
   * Whether the vault's another window holds it, or it is the one shown now.
   */
  readonly disabled: boolean;
  readonly current: boolean;
}

/**
 * What a result is made from, and the numbers it is ordered by: how well the name matches, whether
 * it was opened lately (0 when it was) and how lately, and the kind (boards, then projects, then
 * vaults); equal on all of them, the name decides.
 */
interface Ranked {
  readonly kind: NavLevel;
  readonly entry: TreeEntry | null;
  readonly vault: VaultRecord | null;
  readonly name: string;
  readonly match: number;
  readonly lately: number;
  readonly place: number;
}

const KIND_ORDER = { board: 0, project: 1, vault: 2 } as const;

/**
 * Orders two results by match, then recency, then kind, then name.
 */
function compareRanked(left: Ranked, right: Ranked): number {
  const numbers = left.match - right.match || left.lately - right.lately ||
    left.place - right.place || KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
  if (numbers !== 0) return numbers;
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * The result a ranked row stands for, with the letters matched marked: made only for the rows
 * kept, so a search over ten thousand names marks sixty.
 */
function hitOf(row: Ranked, query: string, snapshot: NavSnapshot): NavHit {
  const { entry, vault } = row;
  if (vault !== null) {
    return {
      kind: "vault",
      id: vault.id,
      name: vault.name,
      project: null,
      range: matchRange(vault.name, query),
      disabled: snapshot.elsewhere.includes(vault.id) ||
        (vault.status !== undefined && vault.status !== null),
      current: vault.id === snapshot.vault?.id,
    };
  }
  return {
    kind: row.kind,
    id: entry?.id ?? "",
    name: entry?.name ?? "",
    project: projectOf(snapshot.entries, entry?.id ?? null)?.name ?? null,
    range: matchRange(entry?.name ?? "", query),
    disabled: false,
    current: entry?.id === snapshot.board,
  };
}

/**
 * Every board and project whose name holds `query`, and every vault, ranked: exact, then starting
 * with it, then a word starting with it, then holding it; among equals the boards opened lately
 * come first (`recent`, newest first). Only names are searched, never what is written on a board.
 * Nothing is found for a blank query. At most `MAX_RESULTS` come back, with how many more matched.
 */
export function searchTargets(
  query: string,
  snapshot: NavSnapshot,
  recent: readonly string[],
): { readonly hits: readonly NavHit[]; readonly more: number } {
  const needle = foldQuery(query);
  if (needle === "") return { hits: [], more: 0 };
  const ranked: Ranked[] = [];
  for (const entry of snapshot.entries) {
    const match = matchOf(foldedEntry(entry).text, needle);
    // A board with no document cannot be opened, so it is not offered.
    if (match === null || (entry.kind === "board" && entry.documentId === null)) continue;
    const lately = recent.indexOf(entry.id);
    ranked.push({
      kind: entry.kind,
      entry,
      vault: null,
      name: entry.name.toLocaleLowerCase(),
      match: match.class,
      lately: lately < 0 ? 1 : 0,
      place: Math.max(0, lately),
    });
  }
  for (const vault of snapshot.recent) {
    const match = matchOf(foldName(vault.name).text, needle);
    if (match === null) continue;
    const name = vault.name.toLocaleLowerCase();
    ranked.push({
      kind: "vault",
      entry: null,
      vault,
      name,
      match: match.class,
      lately: 1,
      place: 0,
    });
  }
  ranked.sort(compareRanked);
  return {
    hits: ranked.slice(0, MAX_RESULTS).map((row) => hitOf(row, query, snapshot)),
    more: Math.max(0, ranked.length - MAX_RESULTS),
  };
}

/**
 * The ids of the boards still in the tree among `remembered`, newest first, at most `MAX_RECENT`.
 */
export function recentBoards(
  entries: readonly TreeEntry[],
  remembered: readonly string[],
): TreeEntry[] {
  const found: TreeEntry[] = [];
  for (const id of remembered) {
    const entry = entryNamed(entries, id);
    if (entry?.kind === "board" && entry.documentId !== null) found.push(entry);
    if (found.length >= MAX_RECENT) break;
  }
  return found;
}

/**
 * The remembered boards with `id` put first, once, cut to `limit` (`MAX_RECENT` unless said).
 */
export function remember(
  remembered: readonly string[],
  id: string,
  limit: number = MAX_RECENT,
): readonly string[] {
  return [id, ...remembered.filter((other) => other !== id)].slice(0, limit);
}

/**
 * The boards to remember now: those `remembered` here that the tree still has as boards, then the
 * boards the core kept for the vault (`kept`, by document id, newest first) that it has, each once,
 * at most `MAX_KEPT_RECENT`. An id that names no board, a document the tree does not hold and a
 * prototype word are dropped.
 */
export function mergeRecent(
  entries: readonly TreeEntry[],
  remembered: readonly string[],
  kept: readonly string[],
): readonly string[] {
  const boards = new Set<string>();
  const byDocument = new Map<string, string>();
  for (const entry of entries) {
    if (entry.kind !== "board") continue;
    boards.add(entry.id);
    if (entry.documentId !== null) byDocument.set(entry.documentId, entry.id);
  }
  const fromKept = kept.flatMap((document) => byDocument.get(document) ?? []);
  const here = remembered.filter((id) => boards.has(id));
  return [...new Set([...here, ...fromKept])].slice(0, MAX_KEPT_RECENT);
}
