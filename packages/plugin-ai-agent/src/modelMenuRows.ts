/**
 * @module
 * The rows of the chat's model menu (ADR-0539 decision 4, ADR-0548, agent chat step 12d,
 * docs/features/agent-chat.md section 5.24): the models each provider offers, grouped by provider,
 * with the favorites and the models used last first, narrowed by what the person types, and cut into
 * the window of rows in view. All of it is plain data and arithmetic, so the menu draws only the rows
 * on screen however many models there are, and so every rule is a test with no page.
 *
 * Names come from a provider's server and are only ever compared and drawn as text: a filter is a
 * substring test on lower case, never a pattern, so a name or a query shaped like one is just letters,
 * and two names that differ only in a look-alike character are two models, told apart by their
 * provider's head.
 *
 * ```mermaid
 * flowchart LR
 *   LISTS["last good list of each provider"] --> BUILD["menuRows"]
 *   CHOICES["favorites, recents, the agent's model"] --> BUILD
 *   QUERY["what the person typed"] --> BUILD
 *   BUILD --> ROWS["head, model, skeleton and note rows, one height"]
 *   ROWS --> WINDOW["rowWindow: the rows in view"]
 * ```
 */
import type { ModelReference, ProviderStatus } from "@notorious/protocol/providers";

/**
 * What one provider contributes to the menu: its name, how it stood when last asked, and its last
 * good list of models, or null while none has been read.
 */
export interface MenuProvider {
  readonly id: string;
  readonly label: string;
  readonly status: ProviderStatus;
  /**
   * The last good list's names, or null when none has been read yet (the group shows a skeleton).
   */
  readonly models: readonly string[] | null;
  /**
   * Whether the list was cut at the most kept, so a model not in it may still exist.
   */
  readonly cut: boolean;
  /**
   * When the list was read, in milliseconds, or null when there is none.
   */
  readonly read: number | null;
}

/**
 * What the person chose from the providers' models.
 */
export interface MenuChoices {
  readonly favorites: readonly (ModelReference & { readonly name?: string })[];
  readonly recents: readonly ModelReference[];
  /**
   * The model the agent is set to now, which carries the check.
   */
  readonly current: ModelReference | null;
}

/**
 * Which part of the menu a model row is in.
 */
export type MenuSection = "favorites" | "recents" | "provider";

/**
 * Why a provider's group has no models to pick: its models are not listed (the provider answered
 * with no list), it cannot be reached and nothing was kept, its key was refused, or nothing in it
 * matches what was typed.
 */
export type MenuNote = "empty" | "unreachable" | "keyRefused" | "noList" | "noMatch";

/**
 * One row of the menu. Every row is one `menu-row` high, so the window is arithmetic.
 */
export type MenuRow =
  | {
    readonly kind: "head";
    readonly key: string;
    readonly section: MenuSection;
    readonly provider: string | null;
    readonly label: string;
    /**
     * When the list shown is the last good one of a provider that cannot be reached now, the time it
     * was read; null otherwise.
     */
    readonly staleSince: number | null;
  }
  | {
    readonly kind: "model";
    readonly key: string;
    readonly section: MenuSection;
    readonly provider: string;
    readonly providerLabel: string;
    readonly model: string;
    /**
     * The person's own name for the model, when they gave one.
     */
    readonly name: string | null;
    readonly favorite: boolean;
    readonly current: boolean;
  }
  | { readonly kind: "skeleton"; readonly key: string; readonly provider: string }
  | {
    readonly kind: "note";
    readonly key: string;
    readonly provider: string;
    readonly note: MenuNote;
  };

/**
 * The most models one provider's group draws, which is the most a list keeps.
 */
export const MOST_MODELS_PER_PROVIDER = 500;

let lastQuery = "";
let lastWords: readonly string[] = [];

/**
 * The words of a query, lower case: the split is made once for a query, however many names are asked
 * about it.
 */
function wordsOf(query: string): readonly string[] {
  if (query !== lastQuery) {
    lastQuery = query;
    lastWords = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
  }
  return lastWords;
}

/**
 * Whether `name` matches what was typed: every word of the query is somewhere in the name, ignoring
 * case. A query is words to find and never a pattern.
 */
export function matchesQuery(name: string, query: string): boolean {
  const words = wordsOf(query);
  if (words.length === 0) return true;
  const lower = name.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/**
 * The key a row is told apart by: a model is its provider and its name, joined by a character no
 * provider id holds.
 */
export function modelKey(section: MenuSection, provider: string, model: string): string {
  return `${section}\u0000${provider}\u0000${model}`;
}

function sameModel(one: ModelReference, other: ModelReference): boolean {
  return one.provider === other.provider && one.model === other.model;
}

/**
 * Whether a model may be offered: a provider whose last good list is known and not cut offers only
 * what is in it, so a model it stopped listing is not offered; a provider with no list, or a cut one,
 * is trusted, since the absence proves nothing.
 */
function isOffered(provider: MenuProvider, model: string): boolean {
  if (provider.models === null || provider.cut) return true;
  return provider.models.includes(model);
}

/**
 * The note a provider's group says in place of models, or null when it has some.
 */
function noteFor(provider: MenuProvider, shown: number, query: string): MenuNote | null {
  if (shown > 0) return null;
  if (provider.models !== null && provider.models.length > 0) {
    return query.trim() === "" ? "empty" : "noMatch";
  }
  if (provider.status === "key-refused") return "keyRefused";
  if (provider.status === "unreachable") return "unreachable";
  if (provider.status === "not-offered") return "noList";
  return "empty";
}

/**
 * The favorites and the models used last as sections ahead of the providers, narrowed by `query`.
 */
function leadingRows(
  providers: ReadonlyMap<string, MenuProvider>,
  choices: MenuChoices,
  query: string,
  head: (section: "favorites" | "recents") => MenuRow,
): MenuRow[] {
  // Each section keeps the models its provider still offers that match the query, under one head.
  const rows: MenuRow[] = [];
  const favorite = (provider: string, model: string) =>
    choices.favorites.some((one) => one.provider === provider && one.model === model);
  const sections: readonly [
    "favorites" | "recents",
    readonly (ModelReference & { readonly name?: string })[],
  ][] = [["favorites", choices.favorites], ["recents", choices.recents]];
  for (const [section, models] of sections) {
    const body: MenuRow[] = [];
    for (const one of models) {
      const provider = providers.get(one.provider);
      if (provider === undefined || !isOffered(provider, one.model)) continue;
      const name = one.name ?? null;
      if (!matchesQuery(name ?? one.model, query) && !matchesQuery(one.model, query)) continue;
      body.push({
        kind: "model",
        key: modelKey(section, one.provider, one.model),
        section,
        provider: one.provider,
        providerLabel: provider.label,
        model: one.model,
        name,
        favorite: favorite(one.provider, one.model),
        current: choices.current !== null && sameModel(choices.current, one),
      });
    }
    if (body.length > 0) rows.push(head(section), ...body);
  }
  return rows;
}

/**
 * The rows of the menu, top to bottom: Favorites, Recent, then one group for each provider, in the
 * order the providers are given. `query` narrows every section; a provider that matches nothing
 * keeps only its head and its note while the query is empty, and no group at all while one is typed.
 * `headLabel` says the words of the two leading sections, which the catalog owns.
 */
export function menuRows(
  providers: readonly MenuProvider[],
  choices: MenuChoices,
  query: string,
  headLabel: (section: "favorites" | "recents") => string,
): readonly MenuRow[] {
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const head = (section: "favorites" | "recents"): MenuRow => ({
    kind: "head",
    key: `head\u0000${section}`,
    section,
    provider: null,
    label: headLabel(section),
    staleSince: null,
  });
  const rows = leadingRows(byId, choices, query, head);
  for (const provider of providers) rows.push(...groupRows(provider, choices, query));
  return rows;
}

/**
 * One provider's group: its head, then its models, a skeleton while its list is being read for the
 * first time, or the one note that says why there is nothing to pick.
 */
function groupRows(provider: MenuProvider, choices: MenuChoices, query: string): MenuRow[] {
  const heading: MenuRow = {
    kind: "head",
    key: `head\u0000provider\u0000${provider.id}`,
    section: "provider",
    provider: provider.id,
    label: provider.label,
    staleSince: provider.status === "unreachable" && provider.read !== null ? provider.read : null,
  };
  if (provider.models === null) {
    // A first read still to come, or one that failed and kept nothing, is a skeleton only while it
    // may still answer; a provider that has already said it cannot is a note.
    if (provider.status === "unchecked") {
      return [heading, {
        kind: "skeleton",
        key: `skeleton\u0000${provider.id}`,
        provider: provider.id,
      }];
    }
    const note = noteFor(provider, 0, query) ?? "empty";
    return query.trim() === "" ? [heading, noteRow(provider.id, note)] : [];
  }
  // Narrowed by the query and cut at the most a provider keeps.
  const shown = provider.models
    .filter((name) => matchesQuery(name, query))
    .slice(0, MOST_MODELS_PER_PROVIDER);
  if (shown.length === 0 && query.trim() !== "") return [];
  const note = noteFor(provider, shown.length, query);
  const models: MenuRow[] = shown.map((model) => ({
    kind: "model",
    key: modelKey("provider", provider.id, model),
    section: "provider",
    provider: provider.id,
    providerLabel: provider.label,
    model,
    name: null,
    favorite: choices.favorites.some((one) => one.provider === provider.id && one.model === model),
    current: choices.current !== null && choices.current.provider === provider.id &&
      choices.current.model === model,
  }));
  return note === null ? [heading, ...models] : [heading, noteRow(provider.id, note)];
}

function noteRow(provider: string, note: MenuNote): MenuRow {
  return { kind: "note", key: `note\u0000${provider}`, provider, note };
}

/**
 * The rows to draw for a scroll position: the first and one past the last row index in view, with
 * `overscan` rows either side so a fast scroll never shows a gap. `rowHeight` is one `menu-row` in
 * pixels. A viewport or a row height that is not a positive number draws no more than the first
 * `overscan` rows, never every row.
 */
export function rowWindow(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  count: number,
  overscan: number,
): { readonly start: number; readonly end: number } {
  const total = Math.max(0, Math.floor(count));
  if (!(rowHeight > 0) || !(viewport > 0) || !Number.isFinite(scrollTop)) {
    return { start: 0, end: Math.min(total, overscan) };
  }
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const last = Math.ceil((Math.max(0, scrollTop) + viewport) / rowHeight);
  return {
    start: Math.min(Math.max(0, total - overscan), Math.max(0, first - overscan)),
    end: Math.min(total, last + overscan),
  };
}

/**
 * The index of the model row to highlight after a move: `delta` rows away among the model rows only,
 * not past either end, or the first or last model row for `Home` and `End` (`delta` of -Infinity and
 * Infinity). Heads, skeletons and notes are never highlighted. -1 when there is no model row.
 */
export function moveActive(rows: readonly MenuRow[], from: number, delta: number): number {
  const picks: number[] = [];
  rows.forEach((row, index) => {
    if (row.kind === "model") picks.push(index);
  });
  if (picks.length === 0) return -1;
  if (delta === -Infinity) return picks[0] ?? -1;
  if (delta === Infinity) return picks[picks.length - 1] ?? -1;
  const at = picks.indexOf(from);
  const next = at === -1
    ? (delta > 0 ? 0 : picks.length - 1)
    : at + Math.sign(delta) * Math.abs(delta);
  return picks[Math.min(picks.length - 1, Math.max(0, next))] ?? -1;
}

/**
 * The index of the row to highlight when the menu opens: the model carrying the check, else the
 * first model row, else -1.
 */
export function firstActive(rows: readonly MenuRow[]): number {
  const current = rows.findIndex((row) => row.kind === "model" && row.current);
  return current !== -1 ? current : moveActive(rows, -1, -Infinity);
}
