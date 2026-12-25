/**
 * @module
 * Tests of the bar while others work on the selection (#83): an agent folding a selected note
 * flips the toggle on the next composition; a block someone else holds dims every control naming
 * them when it is the whole selection, and otherwise leaves it out, the readout saying how many
 * and who; the holders' names as a person reads them; a lock let go of (an agent disconnecting)
 * brings the controls back; a selection removed by someone else closes an open popup; and a
 * color chosen as blocks are removed sets the rest.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import { BLOCK_VIEWS } from "../src/blocks/registry.ts";
import {
  type ComposedSection,
  composeToolbar,
  heldOut,
  heldReadout,
  holderNames,
} from "../src/blocks/selectionToolbar.ts";
import { ComposedToolbar, type ToolbarSource } from "../src/composedToolbar.ts";
import { CanvasInsets } from "../src/canvasInsets.ts";
import { ContextToolbarPresenter } from "../src/contextToolbarPresenter.ts";

/**
 * A note with its defaults filled in.
 */
function note(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * Selected notes, as the instances offer them, changed by others between compositions.
 */
class Notes implements ToolbarSource {
  blocks: SceneBlock[];
  version = 0;
  constructor(blocks: SceneBlock[]) {
    this.blocks = blocks;
  }
  subscribe = () => () => {};
  snapshot = () => this.version;
  toolbarOffers = (): readonly ToolbarOffer[] => [
    { kind: "note", sections: BLOCK_VIEWS.note.toolbar, blocks: this.blocks },
  ];
  covers = () => true;
  /**
   * A patch from someone else reaches the selected blocks.
   */
  patch(blocks: SceneBlock[]): void {
    this.blocks = blocks;
    this.version++;
  }
}

/**
 * The section of `id` in a composition.
 */
function sectionOf(sections: readonly ComposedSection[], id: string): ComposedSection {
  const found = sections.find((section) => section.id === id);
  assert(found !== undefined, id);
  return found;
}

Deno.test("others: an agent folding a selected note flips the toggle on the next composition", () => {
  const source = new Notes([note("n1")]);
  const toolbar = new ComposedToolbar(source, null, () => undefined);
  assertEquals(sectionOf(toolbar.sections(), "collapse").controls[0]?.state, false);
  source.patch([note("n1", { collapsed: true })]);
  assertEquals(sectionOf(toolbar.sections(), "collapse").controls[0]?.state, true);
});

Deno.test("others: a note someone holds dims the bar naming them; part held acts on the rest", () => {
  const holders = new Map<string, string>();
  const source = new Notes([note("n1"), note("n2"), note("n3")]);
  const toolbar = new ComposedToolbar(source, null, (id) => holders.get(id));
  assertEquals(toolbar.readout(), null);
  // A lock arrives on one block while the bar shows: the rest stay changeable.
  holders.set("n2", "Ada");
  source.patch(source.blocks);
  const partly = sectionOf(toolbar.sections(), "collapse").controls[0];
  assertEquals(partly?.enabled, true);
  assertEquals(partly?.does, {
    command: "board.block.collapse",
    each: [{ ids: ["n1", "n3"] }],
  });
  assertEquals(toolbar.readout(), { text: "1 of 3 held by Ada", whole: false });
  // Everything held, by two people: dimmed, naming both.
  holders.set("n1", "Bo");
  holders.set("n3", "Ada");
  source.patch(source.blocks);
  const whole = sectionOf(toolbar.sections(), "collapse").controls[0];
  assertEquals(whole?.enabled, { reason: "Held by Bo and Ada" });
  assertEquals(toolbar.readout(), { text: "Held by Bo and Ada", whole: true });
  // The agent disconnects and its lock goes: the controls come back.
  holders.clear();
  source.patch(source.blocks);
  assertEquals(sectionOf(toolbar.sections(), "collapse").controls[0]?.enabled, true);
  assertEquals(toolbar.readout(), null);
});

Deno.test("others: the same notice keeps its identity, so the bar is not drawn again for it", () => {
  const source = new Notes([note("n1"), note("n2")]);
  const toolbar = new ComposedToolbar(source, null, (id) => id === "n1" ? "Ada" : undefined);
  const first = toolbar.readout();
  source.patch([note("n1", { x: 40 }), note("n2")]);
  assertStrictEquals(toolbar.readout(), first);
});

Deno.test("others: holders' names as a person reads them", () => {
  assertEquals(holderNames(["Ada"]), "Ada");
  assertEquals(holderNames(["Ada", "Bo"]), "Ada and Bo");
  assertEquals(holderNames(["Ada", "Bo", "Cy"]), "Ada and 2 others");
  assertEquals(holderNames([]), "someone");
  // A name of any text is text: markup and prototype words are drawn as words.
  assertEquals(holderNames(["<b>x</b>"]), "<b>x</b>");
  for (const word of PROTOTYPE_WORDS) assertEquals(holderNames([word]), word);
});

Deno.test("others: who holds what is read once per block, each name once", () => {
  let reads = 0;
  const offers: ToolbarOffer[] = [{
    kind: "note",
    sections: BLOCK_VIEWS.note.toolbar,
    blocks: Array.from({ length: 10_000 }, (_, index) => note(`n${index}`)),
  }];
  const held = heldOut(offers, (id) => {
    reads++;
    return id.endsWith("7") ? "Ada" : undefined;
  });
  assertEquals(reads, 10_000);
  assertEquals([held?.count, held?.total, held?.holders], [1_000, 10_000, ["Ada"]]);
  assertEquals(heldReadout(held)?.text, "1000 of 10000 held by Ada");
  // Composing reads who holds each block once too, not once per section.
  let composeReads = 0;
  composeToolbar(offers, {
    editing: false,
    covers: true,
    lockedBy: (id) => {
      composeReads++;
      return id.endsWith("7") ? "Ada" : undefined;
    },
  });
  assertEquals(composeReads, 10_000);
});

Deno.test("others: the selection removed by someone else closes an open popup", () => {
  const presenter = new ContextToolbarPresenter({
    viewport: () => ({ width: 1_200, height: 800 }),
    neighbors: () => [],
    origin: () => ({ x: 0, y: 0 }),
    later: () => () => {},
    laidOut: (callback) => (callback(), () => {}),
    now: () => 0,
    reducedMotion: () => true,
  }, new CanvasInsets());
  let closed = 0;
  presenter.subscribeDismiss(() => closed++);
  presenter.selectionChanged(["n1", "n2"]);
  closed = 0;
  // Someone removes one: the selection is the other, and the popup closes.
  presenter.selectionChanged(["n1"]);
  assertEquals(closed, 1);
  presenter.selectionChanged([]);
  assertEquals(closed, 2);
});
