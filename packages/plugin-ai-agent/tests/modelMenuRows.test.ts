/**
 * @module
 * The rows of the chat's model menu (agent chat step 12d, ADR-0548): grouping by provider, the
 * favorites and the models used last first, the search, the window of rows in view and the keyboard's
 * moves, with the hostile cases a provider's list can hold: five hundred names, look-alike names,
 * names shaped like patterns or like prototype members, a model that is no longer listed and a
 * provider that cannot be reached.
 */
import { assert, assertEquals } from "@std/assert";
import {
  firstActive,
  matchesQuery,
  type MenuChoices,
  type MenuProvider,
  type MenuRow,
  menuRows,
  MOST_MODELS_PER_PROVIDER,
  moveActive,
  rowWindow,
} from "../src/modelMenuRows.ts";

const OPEN = "01JABCDEFGHJKMNPQRSTVWXYZ0";
const LOCAL = "01JABCDEFGHJKMNPQRSTVWXYZ1";

function provider(
  id: string,
  label: string,
  models: readonly string[] | null,
  more: Partial<MenuProvider> = {},
): MenuProvider {
  return { id, label, status: "reachable", models, cut: false, read: 1_000, ...more };
}

const NONE: MenuChoices = { favorites: [], recents: [], current: null };
const words = (section: "favorites" | "recents") =>
  section === "favorites" ? "Favorites" : "Recent";

function kinds(rows: readonly MenuRow[]): string[] {
  return rows.map((row) =>
    row.kind === "head"
      ? `head:${row.label}`
      : row.kind === "model"
      ? `${row.section}:${row.model}`
      : row.kind
  );
}

Deno.test("menu rows: one group for each provider, headed by its label, in the order given", () => {
  const rows = menuRows(
    [provider(OPEN, "OpenRouter", ["a", "b"]), provider(LOCAL, "Ollama", ["c"])],
    NONE,
    "",
    words,
  );
  assertEquals(kinds(rows), [
    "head:OpenRouter",
    "provider:a",
    "provider:b",
    "head:Ollama",
    "provider:c",
  ]);
});

Deno.test("menu rows: favorites and recents come first, once each, with the chosen model marked", () => {
  const choices: MenuChoices = {
    favorites: [{ provider: OPEN, model: "b", name: "My B" }],
    recents: [{ provider: LOCAL, model: "c" }],
    current: { provider: LOCAL, model: "c" },
  };
  const rows = menuRows(
    [provider(OPEN, "OpenRouter", ["a", "b"]), provider(LOCAL, "Ollama", ["c"])],
    choices,
    "",
    words,
  );
  assertEquals(kinds(rows).slice(0, 5), [
    "head:Favorites",
    "favorites:b",
    "head:Recent",
    "recents:c",
    "head:OpenRouter",
  ]);
  const favorite = rows[1];
  assert(favorite?.kind === "model" && favorite.name === "My B" && favorite.favorite);
  const current = rows.filter((row) => row.kind === "model" && row.current);
  // The chosen model carries the check wherever it is listed.
  assertEquals(current.length, 2);
});

Deno.test("menu rows: a model the provider no longer lists is not offered, even as a favorite or a recent", () => {
  const choices: MenuChoices = {
    favorites: [{ provider: OPEN, model: "gone" }],
    recents: [{ provider: OPEN, model: "gone" }],
    current: null,
  };
  const rows = menuRows([provider(OPEN, "OpenRouter", ["a"])], choices, "", words);
  assertEquals(kinds(rows), ["head:OpenRouter", "provider:a"]);
});

Deno.test("menu rows: a provider with no list, or a list cut at the most kept, is trusted about a favorite", () => {
  const choices: MenuChoices = {
    favorites: [{ provider: OPEN, model: "typed" }, { provider: LOCAL, model: "far" }],
    recents: [],
    current: null,
  };
  const rows = menuRows(
    [
      provider(OPEN, "OpenRouter", null, { status: "not-offered" }),
      provider(LOCAL, "Ollama", ["a"], { cut: true }),
    ],
    choices,
    "",
    words,
  );
  assertEquals(kinds(rows).filter((kind) => kind.startsWith("favorites:")), [
    "favorites:typed",
    "favorites:far",
  ]);
});

Deno.test("menu rows: a favorite of a provider that is gone is not offered", () => {
  const rows = menuRows(
    [],
    { favorites: [{ provider: OPEN, model: "a" }], recents: [], current: null },
    "",
    words,
  );
  assertEquals(rows, []);
});

Deno.test("search: narrows every section by every word, ignoring case, and drops groups with no match", () => {
  const choices: MenuChoices = {
    favorites: [{ provider: OPEN, model: "Big-Model" }],
    recents: [],
    current: null,
  };
  const rows = menuRows(
    [provider(OPEN, "OpenRouter", ["Big-Model", "small"]), provider(LOCAL, "Ollama", ["tiny"])],
    choices,
    "  BIG mod ",
    words,
  );
  assertEquals(kinds(rows), [
    "head:Favorites",
    "favorites:Big-Model",
    "head:OpenRouter",
    "provider:Big-Model",
  ]);
  assertEquals(menuRows([provider(OPEN, "OpenRouter", ["a"])], NONE, "zzz", words), []);
});

Deno.test("search: a query shaped like a pattern, a prototype member or markup is only letters", () => {
  const names = ["a.b", "(a|b)", "__proto__x", "<img onerror=x>", "constructor"];
  const find = (query: string) => names.filter((name) => matchesQuery(name, query));
  assertEquals(find("a.b"), ["a.b"]);
  assertEquals(find("(a|b)"), ["(a|b)"]);
  assertEquals(find(".*"), []);
  assertEquals(find("__proto__"), ["__proto__x"]);
  assertEquals(find("<img"), ["<img onerror=x>"]);
  assertEquals(find("constructor"), ["constructor"]);
  assertEquals(find(""), names);
});

Deno.test("search: look-alike names are two models, told apart by their exact text and their provider", () => {
  const latin = "gpt-4o";
  const lookAlike = "gpt‑4o"; // a non-breaking hyphen
  const rows = menuRows(
    [provider(OPEN, "One", [latin]), provider(LOCAL, "Two", [lookAlike, latin])],
    NONE,
    "",
    words,
  );
  const models = rows.filter((row) => row.kind === "model");
  assertEquals(models.length, 3);
  assertEquals(new Set(models.map((row) => row.key)).size, 3);
  // A query in the plain letters finds only the plain name.
  assertEquals(
    menuRows([provider(LOCAL, "Two", [lookAlike, latin])], NONE, "gpt-4o", words)
      .filter((row) => row.kind === "model").length,
    1,
  );
});

Deno.test("menu rows: five hundred models from each of twenty providers are drawn as rows, cut at the most kept", () => {
  const many = Array.from({ length: 700 }, (_, index) => `model-${index}`);
  const providers = Array.from(
    { length: 20 },
    (_, index) =>
      provider(`01JABCDEFGHJKMNPQRSTVWX${String(index).padStart(3, "0")}`, `P${index}`, many),
  );
  const rows = menuRows(providers, NONE, "", words);
  assertEquals(rows.length, 20 * (1 + MOST_MODELS_PER_PROVIDER));
  assertEquals(new Set(rows.map((row) => row.key)).size, rows.length);
});

Deno.test("menu rows: a provider still being read shows a skeleton; one that cannot be reached shows one note and its last time", () => {
  const rows = menuRows(
    [
      provider(OPEN, "OpenRouter", null, { status: "unchecked", read: null }),
      provider(LOCAL, "Ollama", null, { status: "unreachable", read: null }),
    ],
    NONE,
    "",
    words,
  );
  assertEquals(kinds(rows), ["head:OpenRouter", "skeleton", "head:Ollama", "note"]);
  const stale = menuRows(
    [provider(OPEN, "OpenRouter", ["a"], { status: "unreachable", read: 5 })],
    NONE,
    "",
    words,
  );
  const head = stale[0];
  assert(
    head?.kind === "head" && head.staleSince === 5,
    "its last good list says when it was read",
  );
  assertEquals(kinds(stale), ["head:OpenRouter", "provider:a"]);
});

Deno.test("menu rows: the note says why there is nothing to pick, and a search drops it", () => {
  const note = (status: MenuProvider["status"], models: string[] | null) => {
    const row = menuRows([provider(OPEN, "P", models, { status })], NONE, "", words)[1];
    return row?.kind === "note" ? row.note : row?.kind;
  };
  assertEquals(note("key-refused", null), "keyRefused");
  assertEquals(note("unreachable", null), "unreachable");
  assertEquals(note("not-offered", null), "noList");
  assertEquals(note("reachable", []), "empty");
  assertEquals(
    menuRows([provider(OPEN, "P", null, { status: "key-refused" })], NONE, "x", words),
    [],
  );
});

Deno.test("window: only the rows in view and the overscan are drawn, whatever the count", () => {
  assertEquals(rowWindow(0, 320, 32, 10_000, 4), { start: 0, end: 14 });
  assertEquals(rowWindow(3_200, 320, 32, 10_000, 4), { start: 96, end: 114 });
  assertEquals(rowWindow(1_000_000, 320, 32, 100, 4), { start: 96, end: 100 }, "past the end");
  assertEquals(rowWindow(0, 320, 32, 3, 4), { start: 0, end: 3 });
});

Deno.test("window: a hostile scroll position, viewport or row height never draws every row", () => {
  for (
    const [top, viewport, height] of [[NaN, 320, 32], [-50, 320, 32], [0, 0, 32], [0, 320, 0], [
      Infinity,
      320,
      32,
    ]]
  ) {
    const window = rowWindow(top ?? 0, viewport ?? 0, height ?? 0, 100_000, 4);
    assert(window.end - window.start <= 4 + 100_000 && window.end <= 100_000);
    assert(window.end - window.start < 400, `${top} ${viewport} ${height}`);
  }
});

Deno.test("keys: the highlight moves among model rows only, stops at the ends and jumps to them", () => {
  const rows = menuRows(
    [provider(OPEN, "OpenRouter", ["a", "b"]), provider(LOCAL, "Ollama", ["c"])],
    NONE,
    "",
    words,
  );
  const first = firstActive(rows);
  assertEquals(first, 1);
  assertEquals(moveActive(rows, first, 1), 2);
  assertEquals(moveActive(rows, 2, 1), 4, "over the next head");
  assertEquals(moveActive(rows, 4, 1), 4, "not past the end");
  assertEquals(moveActive(rows, 1, -1), 1, "not before the start");
  assertEquals(moveActive(rows, 1, Infinity), 4);
  assertEquals(moveActive(rows, 4, -Infinity), 1);
  assertEquals(moveActive(rows, -1, 1), 1);
  assertEquals(moveActive([], -1, 1), -1);
  assertEquals(firstActive([]), -1);
});

Deno.test("keys: the menu opens on the chosen model", () => {
  const rows = menuRows(
    [provider(OPEN, "OpenRouter", ["a", "b", "c"])],
    { favorites: [], recents: [], current: { provider: OPEN, model: "c" } },
    "",
    words,
  );
  assertEquals(firstActive(rows), 3);
});
