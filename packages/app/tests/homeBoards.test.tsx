/**
 * @module
 * The boards on Home (#1732, ADR-0446): the start row and the header over the boards, drawn as a
 * grid or a list in the person's order, starred only when chosen; the choice read from what the
 * device kept for the vault. Hostile: a kept value that does not read, another vault's choice, a
 * name with control characters or script-shaped text, and 1,000 boards.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { HOME_DEFAULTS } from "@notorious/protocol";
import {
  boardCardAddress,
  Boards,
  homeOrder,
  keptChoice,
  useHomeChoice,
} from "../src/homeBoards.tsx";
import { entryMenu } from "../src/vaultHome/homeEntryMenu.tsx";
import { WithMessages } from "../src/withMessages.tsx";
import { VAULT_MESSAGES } from "../src/messages/lazy/vault.ts";
import type { TreeEntry } from "../src/types.ts";

const VAULT = "01JB8Q00000000000000000VZT";

/**
 * A board of the project, made at `made` (a document id whose time reads as made).
 */
function board(name: string, documentId: string, starred = false): TreeEntry {
  return { id: `${name}@1`, kind: "board", name, parent: "p@1", index: 0, documentId, starred };
}

const A = board("Budget", "01JB8Q0000000000000000AAAA");
const B = board("Agenda", "01JB8Q1000000000000000BBBB", true);
const C = board("Trip", "01JB8Q2000000000000000CCCC");

const SUMMARIES = {
  [A.documentId ?? ""]: { blocks: 1, notes: 0, editedAt: "2026-11-18T10:00:00.000Z", tiles: [] },
  [B.documentId ?? ""]: { blocks: 2, notes: 1, editedAt: "2026-11-19T10:00:00.000Z", tiles: [] },
  [C.documentId ?? ""]: { blocks: 3, notes: 2, editedAt: null, tiles: [] },
};

Deno.test("home boards: each sort orders the boards, and starred only keeps the starred", () => {
  const ordering = { summaries: SUMMARIES, recent: [C.documentId ?? "", A.documentId ?? ""] };
  const names = (sort: "opened" | "changed" | "name" | "made", starredOnly = false) =>
    homeOrder([A, B, C], { sort, starredOnly }, ordering).map((entry) => entry.name);
  assertEquals(
    names("opened"),
    ["Trip", "Budget", "Agenda"],
    "opened lately first, the rest by name",
  );
  assertEquals(names("changed"), ["Agenda", "Budget", "Trip"], "never changed last");
  assertEquals(names("name"), ["Agenda", "Budget", "Trip"]);
  assertEquals(names("made"), ["Trip", "Agenda", "Budget"], "newest made first");
  assertEquals(names("name", true), ["Agenda"]);
});

Deno.test("home boards: the kept choice is the vault's own; one that does not read is the defaults", () => {
  const kept = JSON.stringify({
    [VAULT]: { view: "list" },
    "01JB8Q00000000000000000XYZ": { view: "grid", sort: "name" },
  });
  assertEquals(keptChoice(VAULT, kept), { ...HOME_DEFAULTS, view: "list" });
  assertEquals(keptChoice("01JB8Q00000000000000000ABC", kept), HOME_DEFAULTS);
  for (
    const bad of [
      "{not json",
      "[]",
      JSON.stringify({ [VAULT]: { view: "table" } }),
      JSON.stringify({ __proto__: { view: "list" } }),
    ]
  ) {
    assertEquals(keptChoice(VAULT, bad), HOME_DEFAULTS, bad);
  }
  assertEquals(keptChoice(VAULT, null), HOME_DEFAULTS);
});

/**
 * The boards drawn for the vault with its choice `view`.
 */
function drawn(
  view: "grid" | "list",
  boards: readonly TreeEntry[] = [A, B, C],
  projectName = "Trip planning",
): string {
  useHomeChoice.setState({ vault: VAULT, chosen: { ...HOME_DEFAULTS, view } });
  return renderToStaticMarkup(
    <WithMessages slice="vault">
      <Boards
        boards={boards}
        summaries={SUMMARIES}
        projectName={projectName}
        open={() => {}}
        menu={() => {}}
        start={() => {}}
        vault={VAULT}
        recent={[]}
      />
    </WithMessages>,
  );
}

Deno.test("home boards: the start row and the header, then the grid or the list", () => {
  for (const view of ["grid", "list"] as const) {
    const html = drawn(view);
    assertStringIncludes(html, "Start something new");
    assertStringIncludes(html, "Recent boards");
    assertStringIncludes(html, "Starred only");
    assertStringIncludes(html, "Budget");
  }
  assert(drawn("list").includes('role="list"'));
});

Deno.test("home boards: names with control characters and script-shaped text are text; 1,000 boards draw", () => {
  const hostile = board("<img src=x onerror=alert(1)>\u0007", "01JB8Q3000000000000000DDDD");
  const html = drawn("list", [hostile]);
  assert(!html.includes("<img"));
  const many = Array.from(
    { length: 1_000 },
    (_value, at) => board(`Board ${at}`, `01JB8Q40000000000000${String(at).padStart(6, "0")}`),
  );
  assertEquals(
    homeOrder(many, { sort: "name", starredOnly: false }, { summaries: {}, recent: [] }).length,
    1_000,
  );
});

Deno.test("home boards: a board's menu offers Details where Home opens them", () => {
  const rows = entryMenu(A, {
    open: () => {},
    rename: () => {},
    remove: () => {},
    details: () => {},
  });
  assert(JSON.stringify(rows.map((row) => "label" in row ? row.label : "")).includes("Details"));
  const without = entryMenu(A, { open: () => {}, rename: () => {}, remove: () => {} });
  assert(
    !JSON.stringify(without.map((row) => "label" in row ? row.label : "")).includes("Details"),
  );
});

Deno.test("home boards: a starred board's row says Starred, and only the chip says Starred only", () => {
  const html = drawn("list");
  assertEquals((html.match(/Starred only/g) ?? []).length, 1, "the chip alone");
  assertStringIncludes(html, ">Starred<");
});

Deno.test("home boards: the list has a header over Name, Project and Changed, and the grid has none", () => {
  const list = drawn("list");
  assertStringIncludes(list, "data-home-list-header");
  for (const column of ["Name", "Project", "Changed"]) {
    assertStringIncludes(list, `>${column}</span>`);
  }
  assert(!drawn("grid").includes("data-home-list-header"));
});

Deno.test("home boards: a row shows its project, and says each column to a reader", () => {
  const html = drawn("list");
  assertStringIncludes(html, "Trip planning");
  assertStringIncludes(html, '<span class="sr-only">Project</span>');
  assertStringIncludes(html, 'data-layout="columns"');
});

Deno.test("home boards: a board in no project and one never edited leave their cells empty and unsaid", () => {
  const html = drawn("list", [C], "");
  assert(!html.includes('<span class="sr-only">Project</span>'), "no project to say");
  assert(!html.includes('<span class="sr-only">Changed</span>'), "never edited, nothing to say");
});

Deno.test("home boards: a hostile project name is text in its cell", () => {
  const html = drawn("list", [A], "<script>alert(1)</script>");
  assert(!html.includes("<script>"));
  assertStringIncludes(html, "&lt;script&gt;");
});

Deno.test("home boards: no control on Home carries an upgrade mark or names a plan (4.2.4, check 5)", () => {
  const plan =
    /\b((paid|free|pro|team|business|current|your) plans?|paid|upgrade[sd]?|pro|premium|enterprise|subscri\w*|trial|price)\b/i;
  // A starting point may be called a project plan: only a billing plan is a plan here.
  // Everything Home draws, as a grid and as a list, and every word of the vault's catalog.
  for (const view of ["grid", "list"] as const) {
    const html = drawn(view);
    assert(!plan.test(html.replace(/<[^>]*>/g, " ")), `${view}: ${html.slice(0, 80)}`);
    assert(!/upgrade|crown|lock-icon/i.test(html), `${view} draws no upgrade mark`);
  }
  const words = Object.entries(VAULT_MESSAGES);
  assert(words.length > 60, "the whole catalog is read");
  for (const [id, text] of words) assert(!plan.test(text), `${id}: ${text}`);
});

Deno.test("home boards: each grid card is a Tab stop of its own, its link before its More button (#3923)", () => {
  const html = drawn("grid");
  for (const name of ["Budget", "Agenda", "Trip"]) {
    const link = html.indexOf(`<a class="nui-board-card__link" href="#board-`);
    assert(link >= 0, `${name}: some card's name is a link`);
    const named = html.indexOf(`">${name}</a>`);
    assert(named >= 0, `${name}: the card's name is a link`);
    const more = html.indexOf(`aria-label="More actions for ${name}"`, named);
    assert(more > named, `${name}: the link comes before More in the Tab order`);
  }
});

Deno.test("home boards: a card's address is its id in a fragment, whatever the id holds (#3923)", () => {
  assertEquals(boardCardAddress({ id: "b0@1" }), "#board-b0%401");
  for (const hostile of ['"><script>alert(1)</script>', "javascript:alert(1)", "a b\u202e", ""]) {
    const address = boardCardAddress({ id: hostile });
    assert(address.startsWith("#board-"), address);
    assert(!/[\s"'<>:\u202e]/.test(address.slice(1)), `${hostile} is encoded: ${address}`);
  }
});
