/**
 * The tool rail (#145), drawn by the kit's ToolRail (ADR-0076): its slots in the reference
 * whiteboard's order from the kinds' views, Select and Hand in one slot that a press switches, the
 * slots as the kit's tool records, a slot with choices opening its flyout and keeping the last one,
 * the tooltip's timing, More blocks as one of the app's slots whose flyout holds New sub board and
 * Link a board, Undo and Redo dimmed with nothing to undo or redo, nothing the board cannot do yet
 * (Ask an agent, the kit's More tools) on the rail, and a tool key opening its slot's flyout
 * without taking the keyboard. The keyboard on the rail is checked in its stories
 * (`Board/ToolRail`).
 */
import "#every-plugin-model";
import { STICKY_VIEW } from "#sticky-page";
import "./frameStandIns.ts";
import "./strokeStandIn.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { TOOL_INPUT } from "@notorious/commands";
import type { Tool } from "@notorious/canvas";
import { followTool, pickTool } from "../src/boardPort.ts";
import { BLOCK_VIEWS, viewsInOrder } from "../src/blocks/registry.ts";
import type { AddTool, BlockKindView } from "../src/blocks/shared/contract.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { railKeyAction } from "../src/railKeys.ts";
import { flyoutSections, RAIL_ID, ToolRail } from "../src/toolRail.tsx";
import { railTools } from "../src/railFace.ts";
import {
  kindSlot,
  type PageCall,
  RAIL_SLOTS,
  railSlots,
  SELECT_SLOT,
  slotBindings,
  slotOf,
} from "../src/toolSlots.ts";

/**
 * The sticky's tool with three choices in its flyout, as #150's colors will give it.
 */
const STICKY_CHOICES: AddTool = {
  key: "N",
  railPlace: 2,
  icon: "sticky-note",
  label: "Sticky note",
  kitFlyout: "sticky",
  variants: [
    { id: "yellow", icon: "sticky-note", label: "Yellow" },
    { id: "pink", icon: "square", label: "Pink", key: "1" },
    { id: "blue", icon: "circle", label: "Blue" },
  ],
};

/**
 * The sticky's view with that tool.
 */
const STICKY_WITH_CHOICES: BlockKindView = { ...STICKY_VIEW, tool: STICKY_CHOICES };

Deno.test("tool rail: the slots in the reference whiteboard's order, each kind's from its view", () => {
  const noteTool = BLOCK_VIEWS.note.tool;
  if (noteTool === null) throw new Error("the note has a tool");
  assertEquals(RAIL_SLOTS.map((slot) => slot.id), [
    "select",
    "sticky",
    "textBlock",
    "line",
    "stroke",
    "frame",
    "comment",
    "note",
    "more",
  ]);
  // A kind with no usable place goes after the rest; a shared place keeps the kinds' order.
  const lost: BlockKindView = {
    ...BLOCK_VIEWS.note,
    tool: { ...noteTool, railPlace: Number.NaN },
  };
  const others = viewsInOrder().filter((view) => view.kind !== "note");
  assertEquals(railSlots([lost, ...others]).map((slot) => slot.id).at(-1), "note");
  const moved: BlockKindView = {
    ...BLOCK_VIEWS.note,
    tool: { ...noteTool, railPlace: 2.5 },
  };
  assertEquals(railSlots([moved, ...others]).map((slot) => slot.id), [
    "select",
    "sticky",
    "note",
    "textBlock",
    "line",
    "stroke",
    "frame",
    "comment",
    "more",
  ]);
  // Each slot's keys pick its tools with app.tool.set; Select's are V and H.
  const keys = slotBindings(RAIL_SLOTS).map(({ command, binding }) =>
    `${command} ${binding.keys} ${binding.when} ${TOOL_INPUT.read(binding.input, "input").tool}`
  );
  assertEquals(keys, [
    "app.tool.set V board select",
    "app.tool.set H board hand",
    "app.tool.set N board sticky",
    "app.tool.set T board textBlock",
    "app.tool.set L board connect",
    "app.tool.set P board stroke",
    "app.tool.set Shift+P board stroke",
    "app.tool.set E board erase",
    "app.tool.set F canvas frame",
    "app.tool.set C board comment",
    "app.tool.set D board note",
  ]);
  assertEquals(slotOf(RAIL_SLOTS, "hand")?.id, "select");
  assertEquals(slotOf(RAIL_SLOTS, "connect")?.id, "line");
  // Called as plain JavaScript would call it, with a tool that is no tool.
  assertEquals(Reflect.apply(slotOf, undefined, [RAIL_SLOTS, "__proto__"]), undefined);
});

Deno.test("tool rail: a press on Select while Select is in use switches to Hand, and back", () => {
  const pressed = (active: Tool) => TOOL_INPUT.read(SELECT_SLOT.press(active)?.input, "input").tool;
  assertEquals(pressed("select"), "hand");
  assertEquals(pressed("hand"), "select");
  assertEquals(pressed("sticky"), "select");
  assertEquals(SELECT_SLOT.face("hand"), { icon: "hand", label: "Hand", key: "H" });
  assertEquals(SELECT_SLOT.face("select").label, "Select");
  assertEquals(SELECT_SLOT.face("frame").icon, "mouse-pointer-2");
});

Deno.test("tool rail: a slot's last choice shows on it, and an unknown choice shows the tool", () => {
  const slot = kindSlot(STICKY_WITH_CHOICES, STICKY_CHOICES);
  assertEquals(slot.variants.length, 3);
  assertEquals(slot.face("sticky", "pink"), { icon: "square", label: "Pink", key: "N" });
  for (const chosen of [undefined, "", "__proto__", "Pink", "pink "]) {
    assertEquals(slot.face("sticky", chosen).label, "Sticky note", String(chosen));
  }
  assertEquals(slot.press("select"), { command: "app.tool.set", input: { tool: "sticky" } });
});

Deno.test("tool rail: each slot as the kit's tool record, its face from the tool in use", () => {
  const slots = railSlots([
    ...viewsInOrder().filter((view) => view.kind !== "sticky"),
    STICKY_WITH_CHOICES,
  ]);
  const records = railTools(slots, "hand", { sticky: "pink" });
  assertEquals(records.map((record) => record.id), [
    "select",
    "sticky",
    "textBlock",
    "line",
    "stroke",
    "frame",
    "comment",
    "note",
    "more",
  ]);
  assertEquals(records[0], { id: "select", icon: "hand", label: "Hand", kbd: "H", flyout: false });
  assertEquals(records[1], { id: "sticky", icon: "square", label: "Pink", kbd: "N", flyout: true });
  assertEquals(records[2], {
    id: "textBlock",
    icon: "type",
    label: "Text",
    kbd: "T",
    flyout: false,
  });
  // The Shapes slot is the shapes plugin's, on a page composed with it (shapeRail.test.ts).
  assertEquals(records[3]?.label, "Line");
  assertEquals(records[3]?.kbd, "L");
  // The Pen slot opens the kit's Pen flyout (#167).
  assertEquals(records[4], {
    id: "stroke",
    icon: "pen-line",
    label: "Pen",
    kbd: "P",
    flyout: true,
  });
  // The Comment slot has no flyout (#208).
  assertEquals(records[6], {
    id: "comment",
    icon: "message-square",
    label: "Comment",
    kbd: "C",
    flyout: false,
  });
  // The Stamp, Table and Mermaid diagram slots are the stamps, tables and diagrams plugins'
  // (kindComposition.test.ts, apps/desktop/plugins/tests/tableToolbarComposed.test.tsx, the
  // diagrams plugin's view test, ADR-0391).
  // More blocks is one of the app's slots, a plus with a flyout and no key.
  assertEquals(records[8], {
    id: "more",
    icon: "square-plus",
    label: "More blocks",
    kbd: "",
    flyout: true,
  });
  // A choice that is not the slot's, or a name only the prototype carries, shows the tool.
  for (const chosen of [{}, { sticky: "__proto__" }, Object.create({ sticky: "pink" })]) {
    assertEquals(railTools(slots, "select", chosen)[1]?.label, "Sticky note");
  }
  assertEquals(railTools([], "select", {}), [], "no slots, no tools");
});

Deno.test("tool rail: a slot's choices are one list of the kit's flyout, keys only where given", () => {
  const sections = flyoutSections(kindSlot(STICKY_WITH_CHOICES, STICKY_CHOICES));
  assertEquals(sections, [{
    kind: "list",
    items: [
      { id: "yellow", icon: "sticky-note", label: "Yellow" },
      { id: "pink", icon: "square", label: "Pink", kbd: "1" },
      { id: "blue", icon: "circle", label: "Blue" },
    ],
  }]);
  assertEquals(flyoutSections(SELECT_SLOT), [{ kind: "list", items: [] }]);
});

/**
 * The rail drawn as the page would, with `active` in use, the sticky's last choice Blue.
 */
function railMarkup(
  active: Tool,
  flyout: { slot: string; focus: boolean } | null = null,
  history = { undo: 0, redo: 0 },
  views: readonly BlockKindView[] = [
    ...viewsInOrder().filter((view) => view.kind !== "sticky"),
    STICKY_WITH_CHOICES,
  ],
) {
  const calls: PageCall[] = [];
  const markup = renderToStaticMarkup(
    <ToolRail
      slots={railSlots(views)}
      active={active}
      chosen={{ sticky: "blue" }}
      flyout={flyout}
      history={history}
      run={(call) => calls.push(call)}
      choose={() => {}}
      openFlyout={() => {}}
      focusBoard={() => {}}
    />,
  );
  return { markup, calls };
}

Deno.test("tool rail: the kit's rail, the tool in use pressed, a slot with choices says so", () => {
  const { markup } = railMarkup("sticky");
  assertStringIncludes(markup, 'data-slot="tool-rail"');
  assertStringIncludes(markup, 'role="toolbar"');
  assertStringIncludes(markup, 'aria-label="Tools"');
  assertEquals(markup.match(/aria-pressed="true"/g)?.length, 1);
  assertStringIncludes(markup, `id="${RAIL_ID}-tool-sticky"`);
  assertStringIncludes(markup, 'aria-haspopup="menu"');
  assertStringIncludes(markup, 'aria-expanded="false"');
  // The sticky's last choice, Blue, is its face; its key stays N.
  assertStringIncludes(markup, 'aria-label="Blue"');
  assertStringIncludes(markup, 'aria-keyshortcuts="N"');
  // Nothing the board cannot do yet: no Ask an agent. The + opens the More tools panel (#207).
  assert(!markup.includes("Ask an agent"), "no Ask an agent");
  assertStringIncludes(markup, "data-more");
  assertStringIncludes(markup, "More tools");
  assert(!markup.includes('role="menu"'), "no flyout until one opens");
  const open = railMarkup("sticky", { slot: "sticky", focus: true }).markup;
  assertStringIncludes(open, 'role="menu"');
  assertStringIncludes(open, 'aria-expanded="true"');
  assertStringIncludes(open, ">Pink<");
  // A flyout for a slot that does not exist, or has no choices, draws nothing.
  for (const slot of [...PROTOTYPE_WORDS, "", "select"]) {
    assert(!railMarkup("select", { slot, focus: false }).markup.includes('role="menu"'), slot);
  }
});

Deno.test("tool rail: a slot with choices the kit's rail has no flyout for opens one beside it", () => {
  const noteTool = BLOCK_VIEWS.note.tool;
  if (noteTool === null) throw new Error("the note has a tool");
  const note: BlockKindView = {
    ...BLOCK_VIEWS.note,
    tool: { ...noteTool, variants: [{ id: "plain", icon: "square", label: "Plain" }] },
  };
  const others = viewsInOrder().filter((view) => view.kind !== "note");
  const { markup } = railMarkup("note", { slot: "note", focus: false }, undefined, [
    note,
    ...others,
  ]);
  assertStringIncludes(markup, 'data-rail-flyout="note"');
  assertStringIncludes(markup, 'aria-expanded="true"');
});

Deno.test("tool rail: More blocks opens its flyout beside it, and a row runs its own command", () => {
  const { markup, calls } = railMarkup("select");
  assertStringIncludes(markup, `id="${RAIL_ID}-tool-more"`);
  assertStringIncludes(markup, 'data-tool="more"');
  assertStringIncludes(markup, 'aria-label="More blocks"');
  assertStringIncludes(markup, "data-more");
  const open = railMarkup("select", { slot: "more", focus: false }).markup;
  assertStringIncludes(open, 'data-rail-flyout="more"');
  assertStringIncludes(open, ">New sub board<");
  assertStringIncludes(open, ">Link a board<");
  assertEquals(calls, [], "drawing runs nothing");
});

Deno.test("tool rail: Undo and Redo are dimmed with nothing to undo or redo", () => {
  // An off Undo or Redo is unavailable, not natively disabled, so the pointer and the keyboard
  // still reach it and its tooltip can say why (#1715).
  const disabled = (undo: number, redo: number) => {
    const markup = railMarkup("select", null, { undo, redo }).markup;
    assertEquals(markup.match(/disabled=""/g)?.length ?? 0, 0, "never natively disabled");
    return markup.match(/aria-disabled="true"/g)?.length ?? 0;
  };
  assertEquals(disabled(0, 0), 2, "a fresh session undoes nothing");
  assertStringIncludes(railMarkup("select").markup, 'aria-keyshortcuts="Control+Z"');
  assertEquals(disabled(1, 0), 1, "after the first change Undo is on");
  assertEquals(disabled(3, 2), 0);
  for (const value of [Number.NaN, -1, Infinity * -1]) {
    assertEquals(disabled(value, value), 2, String(value));
  }
});

Deno.test("tool rail: a tool key arms its tool and opens no flyout, closing one open (#1859)", () => {
  const store = useBoardStore.getState();
  store.reset();
  const picked: Tool[] = [];
  const controller = { setTool: (tool: Tool) => void picked.push(tool) };
  pickTool(controller, "sticky");
  assertEquals(picked, ["sticky"]);
  // A key only arms, as the reference whiteboard's single keys do (design 4.3.2): the slot's press
  // opens its flyout.
  assertEquals(useBoardStore.getState().flyout, null);
  store.openFlyout({ slot: "sticky", focus: false });
  pickTool(controller, "note");
  assertEquals(useBoardStore.getState().flyout, null, "another tool closes the open flyout");
  // F arms the frame tool and closes the flyout open, opening none of its own.
  store.openFlyout({ slot: "sticky", focus: false });
  pickTool(controller, "frame");
  assertEquals(useBoardStore.getState().flyout, null);
  store.openFlyout({ slot: "sticky", focus: false });
  followTool("sticky");
  assertEquals(useBoardStore.getState().flyout?.slot, "sticky", "its own tool keeps it");
  followTool("select");
  assertEquals(useBoardStore.getState().flyout, null, "back to Select after a placement");
  assertEquals(useBoardStore.getState().tool, "select");
  store.chooseVariant("sticky", "pink");
  store.reset();
  assertEquals(useBoardStore.getState().railChoices, { sticky: "pink" }, "kept across boards");
});

Deno.test("tool rail: the first Escape closes an open flyout and keeps the keyboard on its slot", () => {
  const sticky = kindSlot(STICKY_WITH_CHOICES, STICKY_CHOICES);
  const select = RAIL_SLOTS.find((slot) => slot.id === "select");
  const press = (key: string, flyoutOpen: boolean, repeat = false) =>
    railKeyAction({ key, repeat, slot: sticky, flyoutOpen });
  assertEquals(press("Escape", true), "close", "the first Escape closes the flyout");
  assertEquals(press("Escape", false), "board", "the second gives the keyboard to the board");
  assertEquals(
    railKeyAction({ key: "Escape", repeat: false, slot: select, flyoutOpen: false }),
    "board",
    "Escape on a slot with no flyout gives the keyboard to the board",
  );
  // Held down: the first press closes, its repeats never send the keyboard on.
  assertEquals(press("Escape", true, true), "close");
  assertEquals(press("Escape", false, true), null, "a repeat after the close does nothing");
  for (let repeat = 0; repeat < 50; repeat++) assertEquals(press("Escape", false, true), null);
  // Undo and Redo have no slot: Escape and B still reach the board, Right opens nothing.
  const history = (key: string, flyoutOpen: boolean) =>
    railKeyAction({ key, repeat: false, slot: undefined, flyoutOpen });
  assertEquals(history("Escape", false), "board");
  assertEquals(history("Escape", true), "close");
  assertEquals(history("ArrowRight", false), null);
  assertEquals(press("ArrowRight", false), "open");
  assertEquals(press("b", true), "board", "B gives the board the keyboard, closing the flyout");
  assertEquals(press("B", false), "board");
  // A shown tooltip goes before the keyboard does (design 4.6), after an open flyout.
  const tip = (flyoutOpen: boolean, repeat = false) =>
    railKeyAction({ key: "Escape", repeat, slot: sticky, flyoutOpen, tooltipShown: true });
  assertEquals(tip(false), "tooltip", "the first Escape hides the tooltip and stays on the slot");
  assertEquals(tip(true), "close", "an open flyout is closed first");
  assertEquals(tip(false, true), null, "a held Escape's repeats move nothing");
});

Deno.test("tool rail: keys that are not the rail's do nothing, whatever their name", () => {
  const sticky = kindSlot(STICKY_WITH_CHOICES, STICKY_CHOICES);
  const hostile = [
    ...PROTOTYPE_WORDS,
    "",
    "Esc",
    "escape",
    "ESCAPE",
    "Escape ",
    "Escape​",
    "<script>alert(1)</script>",
    "x".repeat(100_000),
  ];
  for (const key of hostile) {
    for (const flyoutOpen of [true, false]) {
      assertEquals(
        railKeyAction({ key, repeat: false, slot: sticky, flyoutOpen }),
        null,
        JSON.stringify(key.slice(0, 20)),
      );
    }
  }
});
