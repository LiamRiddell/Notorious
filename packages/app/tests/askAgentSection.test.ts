/**
 * @module
 * The toolbar's Ask an agent item (#107): absent, not dimmed, until an agent or a model is set
 * up; then one labeled item, last before More, on any selection of blocks (locked ones too),
 * pressing it runs `app.chat.open` with the floating shape and no ids (the chat's own selection
 * chip follows the board). The bar composes again when the setup changes and not otherwise.
 * Hostile: 10,000 selected blocks, ids named like inherited properties, and a setup that flips
 * while the bar is listened to.
 */
import { assert, assertEquals, assertNotStrictEquals, assertStrictEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { ASK_AGENT_ID, ASK_AGENT_LABEL, askAgentSection } from "../src/blocks/askAgentSection.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import { barWidth, composeToolbar, controlWidth } from "../src/blocks/selectionToolbar.ts";
import { COLLAPSE_SECTION } from "../src/blocks/shared/sections.ts";
import { type AgentsWatch, ComposedToolbar, type ToolbarSource } from "../src/composedToolbar.ts";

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
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * `count` notes.
 */
function notes(count: number): SceneBlock[] {
  return Array.from({ length: count }, (_, index) => note(`n${index}`));
}

/**
 * The bar for `blocks`, with an agent set up or not.
 */
function bar(blocks: readonly SceneBlock[], agents: boolean) {
  const offers: ToolbarOffer[] = [{ kind: "note", sections: [COLLAPSE_SECTION], blocks }];
  return composeToolbar(offers, {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
    agents,
  });
}

Deno.test("ask an agent item: absent with no agent or model, not dimmed", () => {
  assertEquals(bar(notes(2), false).map((section) => section.id), ["collapse", "react", "comment"]);
  assertEquals(askAgentSection(notes(2), false), null);
  const left = composeToolbar(
    [{ kind: "note", sections: [COLLAPSE_SECTION], blocks: notes(1) }],
    { editing: false, covers: true, lockedBy: () => undefined },
  );
  assertEquals(
    left.map((section) => section.id),
    ["collapse", "react", "comment"],
    "left out is false",
  );
});

Deno.test("ask an agent item: with an agent set up it is the last section, one labeled button", () => {
  const sections = bar(notes(2), true);
  assertEquals(sections.map((section) => section.id), [
    "collapse",
    "react",
    "comment",
    ASK_AGENT_ID,
  ]);
  const control = sections.at(-1)?.controls[0];
  assertEquals(control?.control.label, ASK_AGENT_LABEL);
  assertEquals(control?.control.labeled, true);
  assertEquals(control?.control.kind, "button");
  assertEquals(control?.enabled, true);
  assertEquals(control?.does, { command: "app.chat.open", input: { shape: "floating" } });
});

Deno.test("ask an agent item: nothing selected has no item, a locked or held block still has it", () => {
  assertEquals(askAgentSection([], true), null);
  const locked = [note("a", { locked: true, lockedBy: { kind: "person", name: "Ana" } })];
  assertEquals(askAgentSection(locked, true)?.controls.length, 1);
  const offers: ToolbarOffer[] = [{ kind: "note", sections: [COLLAPSE_SECTION], blocks: locked }];
  const held = composeToolbar(offers, {
    editing: false,
    covers: true,
    lockedBy: () => "Bo",
    agents: true,
  });
  assert(held.some((section) => section.id === ASK_AGENT_ID), "held by someone else");
});

Deno.test("ask an agent item: 10,000 selected blocks cost nothing and pass no ids", () => {
  const section = askAgentSection(notes(10_000), true);
  const does = section?.controls[0]?.does;
  assert(does !== undefined && "input" in does);
  assertEquals(does.input, { shape: "floating" });
  const started = performance.now();
  askAgentSection(notes(10_000), true);
  assertFasterThan(
    performance.now() - started,
    100,
    "building the item for 10,000 blocks stays quick",
  );
});

Deno.test("ask an agent item: blocks with ids named like inherited properties are ordinary", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word) => note(word));
    const does = askAgentSection(blocks, true)?.controls[0]?.does;
    assert(does !== undefined && "input" in does);
    assertEquals(does.input, { shape: "floating" });
  });
});

Deno.test("ask an agent item: it is wider than an icon, so the bar counts its room", () => {
  const without = bar(notes(1), false);
  const withIt = bar(notes(1), true);
  const control = withIt.at(-1)?.controls[0]?.control;
  assert(control !== undefined);
  assert(controlWidth(control) > 40, "a label takes more than a square");
  assert(barWidth(withIt) > barWidth(without));
});

/**
 * Instances standing in for the real ones.
 */
class FakeSource implements ToolbarSource {
  version = 0;
  readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  toolbarOffers(): readonly ToolbarOffer[] {
    return [{ kind: "note", sections: [COLLAPSE_SECTION], blocks: [note("a")] }];
  }
  covers = () => true;
}

/**
 * A setup watch whose answer is set by hand.
 */
class FakeAgents implements AgentsWatch {
  on = false;
  readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  ready = () => this.on;
  set(on: boolean): void {
    this.on = on;
    for (const listener of this.listeners) listener();
  }
}

Deno.test("composed toolbar: setting an agent up adds the item and taking it away removes it", () => {
  const agents = new FakeAgents();
  const toolbar = new ComposedToolbar(new FakeSource(), null, () => undefined, () => null, agents);
  let heard = 0;
  const stop = toolbar.subscribe(() => heard++);
  const before = toolbar.sections();
  assertEquals(before.map((section) => section.id), ["collapse", "react", "comment"]);
  assertStrictEquals(toolbar.sections(), before, "nothing changed: the same array");
  agents.set(true);
  assertEquals(heard, 1);
  const after = toolbar.sections();
  assertNotStrictEquals(after, before);
  assertEquals(after.at(-1)?.id, ASK_AGENT_ID);
  agents.set(false);
  assertEquals(toolbar.sections().map((section) => section.id), ["collapse", "react", "comment"]);
  stop();
  assertEquals(agents.listeners.size, 0, "stopped listening");
});

Deno.test("composed toolbar: a bar with no watch never shows the item", () => {
  const toolbar = new ComposedToolbar(new FakeSource(), null, () => undefined);
  assertEquals(toolbar.sections().map((section) => section.id), ["collapse", "react", "comment"]);
});
