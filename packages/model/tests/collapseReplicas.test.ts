/**
 * @module
 * A card's collapse across replicas and across builds (docs/features/collapsible-cards.md, #1509):
 * two people collapsing and expanding one card at once end with the same state on both replicas, a
 * collapse that lands while another person types keeps the typed text on both, a card with no
 * `collapsed` key (a vault from a client that predates the field) reads as expanded, a stored value
 * that is not true or false reads as expanded, and a snapshot that carries the key opens in a build
 * that ignores it at the stored size. Hostile: a stored value of every wrong type, a card named like
 * an inherited property, and a board of 10,000 collapsed cards that two replicas toggle at once.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import { Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with a note n holding some text, a note m, and a note named like an inherited property.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 320, h: 240, text: "Rent = 1200" });
  made.addBlock({ id: "m", kind: "note", x: 400, y: 0, w: 320, h: 240, text: "Food = 300" });
  made.addBlock({ id: "constructor", kind: "note", x: 800, y: 0, w: 320, h: 240 });
  made.commit();
  return made;
}

/**
 * A second replica of a board, from everything the first has.
 */
function replicaOf(source: Board): Board {
  const document = CrdtDocument.create();
  document.import(source.document.exportSince(null));
  return Board.open(document);
}

/**
 * Sends each replica everything the other has, as the collaboration server's relay does, until
 * both have the same history.
 */
function sync(first: Board, second: Board): void {
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
}

/**
 * The stored map of block `id`, read as the document holds it.
 */
function storedOf(source: Board, id: string): LoroMap {
  const stored = loroOf(source.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap);
  return stored;
}

Deno.test("collapse replicas: two people collapsing one card at once end collapsed on both", () => {
  const first = board();
  const second = replicaOf(first);
  first.setCollapsed("n", true);
  first.commit();
  second.setCollapsed("n", true);
  second.commit();
  sync(first, second);
  assertEquals([first.block("n")?.collapsed, second.block("n")?.collapsed], [true, true]);
  assertEquals(first.blocks(), second.blocks());
});

Deno.test("collapse replicas: a collapse and an expand at once settle on one state for both", () => {
  const first = board();
  first.setCollapsed("n", true);
  first.commit();
  const second = replicaOf(first);
  // One replica expands while the other collapses again after its own expand: both settle.
  first.setCollapsed("n", false);
  first.commit();
  second.setCollapsed("n", false);
  second.setCollapsed("n", true);
  second.commit();
  sync(first, second);
  assertEquals(first.block("n")?.collapsed, second.block("n")?.collapsed);
  assertEquals(first.blocks(), second.blocks());
  // A third replica built from either one's history agrees with both.
  const third = replicaOf(first);
  assertEquals(third.block("n")?.collapsed, first.block("n")?.collapsed);
});

Deno.test("collapse replicas: a collapse and an expand of one card made in either order agree", () => {
  for (const firstCollapses of [true, false]) {
    const first = board();
    first.setCollapsed("n", !firstCollapses);
    first.commit();
    const second = replicaOf(first);
    first.setCollapsed("n", firstCollapses);
    first.commit();
    second.setCollapsed("n", !firstCollapses);
    second.commit();
    // The order the changes arrive in does not change the answer.
    const early = replicaOf(first);
    const late = replicaOf(second);
    sync(first, second);
    early.document.import(second.document.exportSince(null));
    late.document.import(first.document.exportSince(null));
    const states = [first, second, early, late].map((each) => each.block("n")?.collapsed);
    assertEquals(new Set(states).size, 1, String(firstCollapses));
  }
});

Deno.test("collapse replicas: collapsing while another person types keeps the text and both agree", () => {
  const first = board();
  const second = replicaOf(first);
  first.setCollapsed("n", true);
  first.commit();
  second.insertText("n", "Rent = 1200".length, "\nTotal: 1500");
  second.insertText("n", 0, "# Budget\n");
  second.commit();
  sync(first, second);
  const expected = "# Budget\nRent = 1200\nTotal: 1500";
  for (const replica of [first, second]) {
    assertEquals(replica.block("n")?.text, expected);
    assertEquals(replica.block("n")?.collapsed, true);
  }
  assertEquals(first.blocks(), second.blocks());
  // The other way round: the person who types collapses their own card as they go.
  const typist = replicaOf(first);
  const toggler = replicaOf(first);
  typist.insertText("m", 0, "A");
  typist.setCollapsed("m", true);
  typist.commit();
  toggler.setCollapsed("m", false);
  toggler.insertText("m", "Food = 300".length, "!");
  toggler.commit();
  sync(typist, toggler);
  assertEquals(typist.block("m")?.text, toggler.block("m")?.text);
  assertEquals(typist.block("m")?.text, "AFood = 300!");
  assertEquals(typist.block("m")?.collapsed, toggler.block("m")?.collapsed);
});

Deno.test("collapse replicas: a card with no collapsed key from an older client reads as expanded", () => {
  const made = board();
  // The older client never wrote the key: remove it, as a vault from before the field holds it.
  storedOf(made, "n").delete("collapsed");
  made.commit();
  assertEquals(made.block("n")?.collapsed, false);
  assertEquals(made.fieldOf("n", "collapsed"), null, "no key is no value");
  // Its other fields are read as they were, and the card still collapses and expands.
  assertEquals(made.block("n")?.text, "Rent = 1200");
  made.setCollapsed("n", true);
  assertEquals(made.block("n")?.collapsed, true);
  made.setCollapsed("n", false);
  assertEquals(made.block("n")?.collapsed, false);
  // A replica that receives the older client's block reads it the same way.
  const older = board();
  storedOf(older, "m").delete("collapsed");
  older.commit();
  assertEquals(replicaOf(older).block("m")?.collapsed, false);
});

Deno.test("collapse replicas: a fold is a record, so removing a card's flag does not unfold it", () => {
  const made = board();
  made.setCollapsed("n", true);
  made.commit();
  storedOf(made, "n").delete("collapsed");
  made.commit();
  assertEquals(made.block("n")?.collapsed, true, "the record still names the card");
  assertEquals(replicaOf(made).block("n")?.collapsed, true);
});

Deno.test("collapse replicas: hostile: a stored value that is not true or false reads as expanded", () => {
  const made = board();
  for (const value of [1, 0, "true", "false", "", null, 1.5, Number.NaN, ["true"], { a: 1 }]) {
    storedOf(made, "n").set("collapsed", value);
    made.commit();
    assertEquals(made.block("n")?.collapsed, false, JSON.stringify(value));
    assertEquals(made.block("n")?.text, "Rent = 1200", "the rest of the card is read");
  }
  storedOf(made, "n").set("collapsed", true);
  assertEquals(made.block("n")?.collapsed, true);
});

Deno.test("collapse replicas: a snapshot with the key opens in a build that ignores it, at the stored size", () => {
  const made = board();
  made.setCollapsed("n", true);
  made.commit();
  const sizeBefore = [made.block("n")?.w, made.block("n")?.h];
  assertEquals(sizeBefore, [320, 240], "collapsing never rewrites the stored size");
  // A build that ignores the key reads the same snapshot: the stored fields of the card, not the
  // flag, are what it draws from, so the card keeps its width, height and text.
  const opened = replicaOf(made);
  assertEquals([opened.block("n")?.w, opened.block("n")?.h], [320, 240]);
  assertEquals(opened.block("n")?.text, "Rent = 1200");
  assertEquals(opened.block("n")?.collapsed, true);
  // The size is `boxes`' (ADR-0414 section 1), left as it was stored.
  assertEquals(loroOf(opened.document).getMap("boxes").get("n.s"), [320, 240]);
  // Expanding writes the flag false and leaves the size as it was: a round trip changes nothing.
  opened.setCollapsed("n", false);
  opened.commit();
  assertEquals([opened.block("n")?.w, opened.block("n")?.h], [320, 240]);
  assertEquals(opened.block("n")?.collapsed, false);
});

Deno.test("collapse replicas: hostile: a card named like an inherited property toggles as any other", async () => {
  await expectPrototypeUntouched(() => {
    const first = board();
    const second = replicaOf(first);
    first.setCollapsed("constructor", true);
    first.commit();
    second.setCollapsed("constructor", false);
    second.commit();
    sync(first, second);
    assertEquals(
      first.block("constructor")?.collapsed,
      second.block("constructor")?.collapsed,
    );
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      const made = Board.create();
      made.addBlock({ id: word, kind: "note", x: 0, y: 0, w: 320, h: 240 });
      made.setCollapsed(word, true);
      made.commit();
      assertEquals(replicaOf(made).block(word)?.collapsed, true, word);
    }
  });
});

Deno.test("collapse replicas: hostile: 10,000 collapsed cards toggled at once by two replicas agree", () => {
  const first = Board.create();
  for (let index = 0; index < 10_000; index++) {
    first.addBlock({ id: `c${index}`, kind: "note", x: index, y: 0, w: 320, h: 240 });
  }
  first.commit();
  const second = replicaOf(first);
  for (let index = 0; index < 10_000; index++) first.setCollapsed(`c${index}`, true);
  first.commit();
  // The other replica expands the odd ones and collapses the even ones as the first collapses all.
  for (let index = 0; index < 10_000; index++) second.setCollapsed(`c${index}`, index % 2 === 0);
  second.commit();
  sync(first, second);
  assertEquals(first.blocks(), second.blocks());
  const states = [...first.blocks().values()].map((block) => block.collapsed);
  assertEquals(states.length, 10_000);
  assert(states.every((state) => typeof state === "boolean"));
});
