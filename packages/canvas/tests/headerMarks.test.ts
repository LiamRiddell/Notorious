/**
 * @module
 * Tests for what a block header says of its block's other states (design specification 3.3): the
 * lock after the title and no chevron on a locked block, the pill's edge in the holder's color, the
 * find bar's edge and its heavier current match, the holder's mark, and the action pill staying
 * hidden while the block is dragged. Ordinary, boundary and hostile inputs: a mark never outlives
 * its state, and a hostile name or session is only ever text.
 */
import { BLOCK_DEFINITIONS, NO_STYLE } from "@notorious/model/blocks";
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertStringIncludes,
} from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { headerLabel, joinHeaderIcons } from "../src/blockHeaders.ts";
import { drawnActions } from "../src/headerActions.ts";
import {
  type FoundBlocks,
  type HeaderMarks,
  HeaderMarkSource,
  type HeldBlock,
  holderMark,
  markOf,
  marksFor,
  NO_MARKS,
} from "../src/headerMarks.ts";
import { headerColors, pillRing, RESTING_LOOK } from "../src/headerPillLook.ts";
import { type DrawnLabel, shownLabel } from "../src/drawnLabels.ts";
import { type LabelStyle, NameLabelLayer } from "../src/nameLabels.ts";
import { PEER_TOKENS, peerIndex } from "../src/sceneTheme.ts";

/**
 * A note with its defaults filled in.
 */
function note(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 100,
    y: 200,
    w: 320,
    h: 180,
    title: "Budget",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The note's drawn header with `marks`, at a zoom that shows it in full unless `zoom` says not.
 */
function drawn(fields: Partial<SceneBlock> = {}, marks: HeaderMarks = NO_MARKS, zoom = 1) {
  const header = headerLabel(BLOCK_DEFINITIONS.note);
  assert(header !== null);
  const block = note(fields);
  const label = shownLabel(block.id, header, block, block, zoom, false, marks);
  assert(label !== null);
  return label;
}

/**
 * An element with the parts the layer touches.
 */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string | undefined> = {};
  readonly properties = new Map<string, string>();
  readonly style: LabelStyle & Record<string, unknown> = {
    transform: "",
    color: "",
    setProperty: (name: string, value: string) => void this.properties.set(name, value),
  };
  parent: FakeElement | null = null;
  textContent: string | null = "";
  readonly ownerDocument = { createElement: () => new FakeElement() };

  setAttribute(_name: string, _value: string): void {}

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, _before: FakeElement | null): FakeElement {
    return this.appendChild(child);
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }
}

/**
 * A layer showing `label`, with its pill and the action pill.
 */
function layerWith(label: DrawnLabel) {
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  layer.show([label]);
  const pill = root.children.find((child) => child.dataset["blockHeader"] === "true");
  const actions = root.children.find((child) => child.dataset["headerActions"] === "n1");
  assert(pill !== undefined);
  return { layer, pill, actions, root };
}

joinHeaderIcons(() => "M0 0L10 10Z");

const PERSON = { session: "s-2", name: "Ada Lovelace", kind: "person" as const };
const AGENT = { session: "s-3", name: "Solver", kind: "agent" as const };

Deno.test("header marks: the same holder and find state give the same object", () => {
  const holder = holderMark(PERSON.session, PERSON.name, PERSON.kind);
  assert(holder === holderMark(PERSON.session, PERSON.name, PERSON.kind));
  assert(marksFor(holder, "match") === marksFor(holder, "match"));
  assert(marksFor(null, "none") === NO_MARKS);
  assertNotEquals(marksFor(holder, "match"), marksFor(holder, "current"));
  assertEquals(holder.letter, "A");
  assertEquals(holder.agent, false);
  assertEquals(holderMark(AGENT.session, AGENT.name, AGENT.kind).agent, true);
});

Deno.test("header marks: a holder's color is the session's tone token, the same every time", () => {
  const token = PEER_TOKENS[peerIndex(PERSON.session)];
  assertEquals(holderMark(PERSON.session, PERSON.name, PERSON.kind).color, `var(${token})`);
  for (const count of [0, -3, Number.NaN]) assertEquals(peerIndex("anyone", count), 0);
  assertEquals(peerIndex("anyone", 1), 0);
});

Deno.test("header marks: hostile names and sessions are only ever text and never throw", () => {
  for (const hostile of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<img src=x onerror=1>", "‮"]) {
    const holder = holderMark(hostile, hostile, "person");
    assertEquals(holder.name, hostile);
    assert(holder.color.startsWith("var(--tone-"), hostile);
    assert(holder.letter.length <= 2, hostile);
  }
  assertEquals(markOf("  ​ ! "), "");
  assertEquals(markOf(" élan"), "É");
});

Deno.test("header marks: the source reads the locks of others and the find bar's matches", () => {
  const locks: HeldBlock[] = [
    { block: "a", holder: PERSON },
    { block: "b", holder: { ...AGENT, session: "me" } },
    { block: "c", holder: AGENT },
  ];
  let found: FoundBlocks | null = null;
  const source = new HeaderMarkSource(() => locks, () => "me", () => found);
  assertEquals(source.of("a").holder?.name, "Ada Lovelace");
  assertEquals(source.of("b"), NO_MARKS, "the person's own lock is not shown");
  assertEquals(source.of("c").holder?.agent, true);
  assertEquals(source.of("nothing"), NO_MARKS);
  found = { ids: new Set(["a", "d"]), current: "d" };
  assertEquals(source.of("a").find, "match");
  assertEquals(source.of("d").find, "current");
  assertEquals(source.of("d").holder, null);
  assertEquals(source.of("c").find, "none");
});

Deno.test("header marks: the source follows a new list of locks and a new session", () => {
  let locks: HeldBlock[] = [{ block: "a", holder: PERSON }];
  let session = "me";
  const source = new HeaderMarkSource(() => locks, () => session, () => null);
  assert(source.of("a").holder !== null);
  locks = [];
  assertEquals(source.of("a"), NO_MARKS);
  locks = [{ block: "a", holder: PERSON }];
  session = PERSON.session;
  assertEquals(source.of("a"), NO_MARKS, "now it is the person's own");
  // Prototype words as block ids find nothing.
  for (const word of PROTOTYPE_WORDS) assertEquals(source.of(word), NO_MARKS, word);
});

Deno.test("header colors: a holder's edge, then the find edge, then the plain one (§3.3)", () => {
  const holder = holderMark(PERSON.session, PERSON.name, "person");
  const plain = headerColors({ placeholder: false, marks: NO_MARKS }, RESTING_LOOK).pill;
  assertEquals(plain["borderColor"], "var(--block-header-edge)");
  const held = headerColors({ placeholder: false, marks: marksFor(holder, "match") }, RESTING_LOOK);
  assertEquals(held.pill["borderColor"], holder.color);
  const matched = headerColors(
    { placeholder: false, marks: marksFor(null, "match") },
    RESTING_LOOK,
  );
  assertEquals(matched.pill["borderColor"], "var(--find-match)");
  // Selected: the selection's edge, or the holder's when someone else has the block.
  const selected = { ...RESTING_LOOK, shown: true, selected: true };
  assertEquals(
    headerColors({ placeholder: false, marks: NO_MARKS }, selected).pill["borderColor"],
    "var(--selection)",
  );
  assertEquals(
    headerColors({ placeholder: false, marks: marksFor(holder, "none") }, selected)
      .pill["borderColor"],
    holder.color,
  );
});

Deno.test("header colors: the current match is one pixel heavier than the rest", () => {
  assertEquals(pillRing(RESTING_LOOK, marksFor(null, "match"))["boxShadow"], "var(--shadow-xs)");
  const current = pillRing(RESTING_LOOK, marksFor(null, "current"));
  assertStringIncludes(current["boxShadow"] ?? "", "0 0 0 1px var(--find-match)");
  assertStringIncludes(current["boxShadow"] ?? "", "var(--shadow-xs)");
});

Deno.test("header actions: a locked block offers no chevron, an unlocked one does", () => {
  const header = headerLabel(BLOCK_DEFINITIONS.note);
  assert(header?.actions !== undefined);
  const open = drawnActions(header.actions, [], { collapsed: false, locked: false });
  const locked = drawnActions(header.actions, [], { collapsed: false, locked: true });
  assertEquals(open.map((action) => action.id), ["fold", "more"]);
  assertEquals(locked.map((action) => action.id), ["more"]);
  // A folded locked block keeps the one list, and a kind's own button stays beside More.
  const folded = drawnActions(header.actions, [], { collapsed: true, locked: true });
  assert(folded === locked, "the pooled list is shared");
  const own = [{ id: "open", icon: "link", label: "Open", command: "x", input: null }];
  const withOwn = drawnActions(header.actions, own, { collapsed: false, locked: true });
  assertEquals(withOwn.map((action) => action.id), ["open", "more"]);
});

Deno.test("header layer: a locked full header draws the lock, a chip and an unlocked one do not", () => {
  const locked = layerWith(drawn({ locked: true }));
  const lock = locked.pill.children.find((child) => child.dataset["lockMark"] === "true");
  assert(lock !== undefined);
  assertEquals(lock.properties.get("display"), "");
  assertEquals(locked.actions?.children.length, 1, "More alone");
  // Unlocked afterwards: the header is drawn again with no lock, and the chevron is back.
  locked.layer.show([drawn({ locked: false })]);
  const again = locked.root.children.filter((child) => child.dataset["blockHeader"] === "true");
  assertEquals(again.length, 1);
  assertFalse(again[0]?.children.some((child) => child.dataset["lockMark"] === "true") ?? true);
  locked.layer.destroy();
  // A chip has room for its icon alone.
  const chip = layerWith(drawn({ locked: true, w: 60 }));
  assertFalse(chip.pill.children.some((child) => child.dataset["lockMark"] === "true"));
  chip.layer.destroy();
});

Deno.test("header layer: the holder's mark is a letter disc for a person and the robot for an agent", () => {
  const person = holderMark(PERSON.session, PERSON.name, PERSON.kind);
  const held = layerWith(drawn({}, marksFor(person, "none")));
  const mark = held.pill.children.find((child) => child.dataset["holderMark"] === "true");
  assert(mark !== undefined);
  assertEquals(mark.textContent, "A");
  assertEquals(mark.dataset["holderName"], "Ada Lovelace");
  assertStringIncludes(String(held.pill.style["borderColor"]), "--tone-");
  // The holder lets go: the mark and the edge are taken away.
  held.layer.show([drawn()]);
  assertEquals(mark.properties.get("display"), "none");
  assertEquals(held.pill.style["borderColor"], "var(--block-header-edge)");
  held.layer.destroy();
  const agent = layerWith(
    drawn({}, marksFor(holderMark(AGENT.session, "Solver", "agent"), "none")),
  );
  const robot = agent.pill.children.find((child) => child.dataset["holderMark"] === "true");
  assertEquals(robot?.textContent, "", "an agent draws a glyph, not a letter");
  agent.layer.destroy();
});

Deno.test("header layer: the find edge shows and goes with the match", () => {
  const found = layerWith(drawn({}, marksFor(null, "current")));
  assertEquals(found.pill.style["borderColor"], "var(--find-match)");
  assertStringIncludes(String(found.pill.style["boxShadow"]), "var(--find-match)");
  found.layer.show([drawn()]);
  assertEquals(found.pill.style["borderColor"], "var(--block-header-edge)");
  assertEquals(found.pill.style["boxShadow"], "var(--shadow-xs)");
  found.layer.destroy();
});

Deno.test("header layer: a drag hides the action pill until it ends, and only then", () => {
  const { layer, actions } = layerWith(drawn());
  assert(actions !== undefined);
  layer.highlight(new Set(["n1"]));
  assertEquals(actions.properties.get("display"), "flex");
  layer.dragging(new Set(["n1"]));
  assertEquals(actions.properties.get("display"), "none");
  // The drag moves some other block: this pill comes back.
  layer.dragging(new Set(["other"]));
  layer.dragging(null);
  layer.dragging(new Set(["other"]));
  assertEquals(actions.properties.get("display"), "flex");
  layer.dragging(null);
  assertEquals(actions.properties.get("display"), "flex");
  layer.destroy();
});

Deno.test("header label: marks and the lock make a label that is not the same one", () => {
  const plain = drawn();
  assert(drawn() === plain, "unchanged, the same label comes back");
  assert(drawn({ locked: true }) !== plain);
  assert(drawn({}, marksFor(null, "match")) !== plain);
});

Deno.test("header marks: the source says whether told locks change the marks, and not for the same locks again", () => {
  const source = new HeaderMarkSource(() => [], () => "me", () => null);
  const one: HeldBlock[] = [{ block: "a", holder: PERSON }];
  assert(source.changed(one, "me"), "a first lock is a change");
  assertFalse(source.changed(one, "me"), "the same list again");
  assertFalse(source.changed([{ block: "a", holder: { ...PERSON } }], "me"), "an equal list");
  assert(source.changed([{ block: "a", holder: { ...PERSON, name: "Grace" } }], "me"), "a name");
  assert(source.changed([{ block: "a", holder: AGENT }], "me"), "another holder");
  assert(source.changed([{ block: "b", holder: AGENT }], "me"), "another block");
  assert(source.changed([], "me"), "let go");
  assertFalse(source.changed([], "me"));
  assert(source.changed([], "you"), "the person's own session changed");
  assertFalse(source.changed([], "you"));
  // Hostile ids and names are compared as text, never by prototype.
  const hostile = PROTOTYPE_WORDS.map((word) => ({
    block: word,
    holder: { ...PERSON, name: word },
  }));
  assert(source.changed(hostile, "you"));
  assertFalse(source.changed(hostile.map((lock) => ({ ...lock })), "you"));
});

Deno.test("header marks: the source names who else holds a block, never the person's own lock", () => {
  const locks: HeldBlock[] = [
    { block: "a", holder: PERSON },
    { block: "b", holder: { session: "me", name: "Me" } },
    { block: "c", holder: { session: "s-4", name: "No kind" } },
  ];
  const source = new HeaderMarkSource(() => locks, () => "me", () => null);
  assertEquals(source.holderOf("a"), { name: "Ada Lovelace", kind: "person" });
  assertEquals(source.holderOf("b"), undefined);
  assertEquals(source.holderOf("c"), { name: "No kind" });
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(source.holderOf(word), undefined, word);
  }
});
