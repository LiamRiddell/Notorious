/**
 * @module
 * What a block links to (#226, ADR-0119) in the model: any kind may link, kept in its normal form;
 * null takes it away; an address no block may hold is refused; a stored value that is no longer
 * one reads as linking nowhere; copies keep it and a bad one is refused; JSON Canvas writes
 * `notoriousLink` and reads it back; Markdown links the title and reads the title back. Hostile:
 * `javascript:`, `data:`, `file:`, hidden characters, 10 KB, script-shaped titles.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { plainFragmentSource } from "../fragment.ts";
import { linkedTitle, unlinkedTitle } from "../src/blocks/exportParts.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with a linked note and an unlinked sticky.
 */
function linkedBoard(): Board {
  const board = Board.create();
  board.addBlock({
    id: "n",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    title: "Budget",
    text: "Flights",
    href: "HTTPS://Example.com/plan",
  });
  board.addBlock({ id: "s", kind: "sticky", x: 400, y: 0, w: 200, h: 200 });
  return board;
}

Deno.test("href: any kind links, kept in its normal form, and null takes it away", () => {
  const board = linkedBoard();
  assertEquals(board.block("n")?.href, "https://example.com/plan");
  assertEquals(board.block("s")?.href, undefined);
  board.setHref("s", "mailto:sam@example.com");
  assertEquals(board.block("s")?.href, "mailto:sam@example.com");
  board.setHref("s", "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n");
  assertEquals(board.block("s")?.href, "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n");
  board.setHref("s", null);
  assertEquals(board.block("s")?.href, undefined);
  assertEquals(board.fieldOf("n", "href"), "https://example.com/plan");
});

Deno.test("hostile: addresses no block may hold are refused, and stored ones read as none", () => {
  const board = linkedBoard();
  for (
    const href of [
      "javascript:alert(1)",
      "data:text/html,<script>",
      "file:///C:/",
      "https://exa\u200Bmple.com",
      "x".repeat(10_000),
      "",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertThrows(() => board.setHref("s", href), BoardError, undefined, href.slice(0, 40));
    assertThrows(
      () => board.addBlock({ id: "x", kind: "note", x: 0, y: 0, w: 10, h: 10, href }),
      BoardError,
    );
  }
  assertEquals(board.block("s")?.href, undefined);
  assertThrows(() => board.setHref("gone", "https://example.com"), BoardError);
  // A value a hostile or older document stored that is no link reads as linking nowhere.
  const stored = loroOf(board.document).getMap("blocks").get("n");
  assert(stored instanceof LoroMap);
  stored.set("href", "javascript:alert(1)");
  assertEquals(board.block("n")?.href, undefined);
  stored.set("href", 42);
  assertEquals(board.block("n")?.href, undefined);
});

Deno.test("href: copies keep the link, and a fragment with a bad one is refused", () => {
  const board = linkedBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["n", "s"], null);
  assert(made.ok);
  assertEquals(
    made.fragment.blocks.find((block) => block.id === "n")?.href,
    "https://example.com/plan",
  );
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  const blocks = made.fragment.blocks.map((block) =>
    block.id === "n" ? { ...block, href: "javascript:alert(1)" } : block
  );
  const refused = readFragment({ ...made.fragment, blocks });
  assert(!refused.ok);
});

Deno.test("href: JSON Canvas writes notoriousLink and reads it back; Markdown links the title", () => {
  const board = linkedBoard();
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const note = file.nodes.find((each: { id: string }) => each.id === "n");
  assertEquals(note.notoriousLink, "https://example.com/plan");
  const sticky = file.nodes.find((each: { id: string }) => each.id === "s");
  assertEquals(Object.hasOwn(sticky, "notoriousLink"), false);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const back = imported.blocks.find((block) => block.kind === "note");
  assertEquals([back?.href, back?.title], ["https://example.com/plan", "Budget"]);
  // A link no block may hold is left out on import.
  note.notoriousLink = "javascript:alert(1)";
  const refused = importJsonCanvas(JSON.stringify(file));
  assert(refused.ok);
  assertEquals(refused.blocks.find((block) => block.kind === "note")?.href, undefined);
  const markdown = boardToMarkdown(exported).map((written) => written.text).join("\n");
  assert(markdown.includes("# [Budget](https://example.com/plan)"), markdown);
});

Deno.test("hostile: a linked title stays a title, and reads back as it was", () => {
  const title = "](javascript:alert(1)) <b>x</b>";
  const linked = linkedTitle(title, "https://example.com/a b(c)");
  assertEquals(
    linked,
    "[\\](javascript:alert(1)) \\<b\\>x\\</b\\>](https://example.com/a%20b%28c%29)",
  );
  assertEquals(unlinkedTitle(linked), title);
  assertEquals(linkedTitle("Plan", undefined), "Plan");
  assertEquals(
    linkedTitle("", "https://example.com/"),
    "[https://example.com/](https://example.com/)",
  );
  assertEquals(unlinkedTitle("[a](b c)"), "[a](b c)", "not a link: kept as it is");
});
