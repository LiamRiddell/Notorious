/**
 * @module
 * Tests for the context toolbar (#178, #179): when its presenter shows and hides it (a click, a
 * drag, Escape mid-drag, a pan, a remote move, the tool, the caret), how a selection's sections
 * are composed (kinds offering two sections, shared ids, mixed state, locks, edits, 10,000
 * blocks), how sections fold into More, the registry's checks, every control's command being
 * registered and offered to agents with the same plan, one `board.run` per press, and the bar
 * drawn with its sections in order and More last.
 */
import "#every-plugin-model";
import { DURATION } from "@notorious/ui/motion";
import { STICKY, STICKY_VIEW } from "#sticky-page";
import "./frameStandIns.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  expectPrototypeUntouched,
  median,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  scaledLimit,
  TEXT_EDGES,
} from "#test-kit";
import type { Rect, SceneBlock } from "@notorious/canvas";
import { createRegistry, toolName } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  type InstanceHost,
  KindInstances,
  type ToolbarOffer,
} from "../src/blocks/kindInstances.ts";
import { BLOCK_VIEWS, viewsInOrder } from "../src/blocks/registry.ts";
import {
  barWidth,
  type ComposedSection,
  composeToolbar,
  fitSections,
  foldedRows,
} from "../src/blocks/selectionToolbar.ts";
import type {
  BlockKindView,
  ToolbarControl,
  ToolbarSection,
} from "../src/blocks/shared/contract.ts";
import { COLLAPSE_SECTION } from "../src/blocks/shared/sections.ts";
import {
  controlCommands,
  registerSections,
  TOOLBAR_SECTIONS,
} from "../src/blocks/toolbarRegistry.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import { fakeCore, settle } from "./fakeCore.ts";
import { CanvasInsets } from "../src/canvasInsets.ts";
import { ContextToolbar } from "../src/contextToolbar.tsx";
import {
  ContextToolbarPresenter,
  ENTER_MS,
  enterFrames,
  EXIT_MS,
  GLIDE_MS,
  SETTLE_MS,
  type ToolbarElement,
  type ToolbarHost,
} from "../src/contextToolbarPresenter.ts";
import { ANCHOR_CLEARANCE, ANCHOR_GROWTH } from "../src/toolbarPlacement.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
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
 * A page for the presenter: a clock moved by hand, timers that wait for it, and an element that
 * records what is written to it.
 */
interface FakePage {
  readonly host: ToolbarHost;
  readonly element: ToolbarElement & { readonly attributes: Map<string, string> };
  readonly fades: number[];
  readonly exits: number[];
  /**
   * Moves the clock on and runs every timer that is due.
   */
  advance(ms: number): void;
  now: number;
  reduced: boolean;
  timers: { at: number; run: () => void }[];
}

/**
 * A fake page with a 1,200 by 800 canvas.
 */
function fakePage(): FakePage {
  const page: FakePage = {
    now: 0,
    reduced: false,
    timers: [],
    fades: [],
    exits: [],
    host: {
      viewport: () => ({ width: 1_200, height: 800 }),
      neighbors: () => [],
      origin: () => ({ x: 0, y: 0 }),
      later: (run, ms) => {
        const timer = { at: page.now + ms, run };
        page.timers.push(timer);
        return () => {
          page.timers = page.timers.filter((entry) => entry !== timer);
        };
      },
      laidOut: (callback) => (callback(), () => {}),
      now: () => page.now,
      reducedMotion: () => page.reduced,
    },
    element: {
      style: { transform: "", visibility: "" },
      attributes: new Map(),
      setAttribute(name: string, value: string) {
        this.attributes.set(name, value);
      },
      // An enter starts at opacity 0 and an exit at 1; each is counted on its own.
      animate: (frames) => (frames[0]?.["opacity"] === 0 ? page.fades : page.exits).push(page.now),
    },
    advance: (ms) => {
      page.now += ms;
      for (;;) {
        const due = page.timers.filter((timer) => timer.at <= page.now);
        if (due.length === 0) return;
        page.timers = page.timers.filter((timer) => !due.includes(timer));
        for (const timer of due) timer.run();
      }
    },
  };
  return page;
}

/**
 * A presenter on a fake page, attached and sized like the kit's small bar.
 */
function presenterOn(page: FakePage): ContextToolbarPresenter {
  const presenter = new ContextToolbarPresenter(page.host, new CanvasInsets());
  presenter.attach(page.element);
  presenter.sized(172, 40);
  return presenter;
}

/**
 * A selection in the middle of the canvas.
 */
const MIDDLE: Rect = { x: 500, y: 400, w: 220, h: 200 };

Deno.test("toolbar presenter: a click shows it above the selection, fading in", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  assertFalse(presenter.state().visible, "nothing selected");
  presenter.selectionFrame(MIDDLE);
  const state = presenter.state();
  assert(state.visible);
  assertEquals(state.side, "above");
  // 42 above the selection: 16 clear of the top connection dot at its 20 pixel hover size.
  const top = MIDDLE.y - ANCHOR_GROWTH - ANCHOR_CLEARANCE - 40;
  assertEquals(state.rect, { x: 524, y: top, w: 172, h: 40 });
  assertEquals(page.element.style.visibility, "visible");
  assertEquals(page.element.style.transform, `translate3d(524px, ${top}px, 0)`);
  assertEquals(page.element.attributes.get("data-visible"), "true");
  assertEquals(page.fades.length, 1);
});

Deno.test("toolbar presenter: the bar is placed on whole device pixels at 1, 1.5 and 2 (#1790)", () => {
  const saved = Reflect.get(globalThis, "devicePixelRatio");
  try {
    for (const ratio of [1, 1.25, 1.5, 2]) {
      Reflect.set(globalThis, "devicePixelRatio", ratio);
      const page = fakePage();
      const presenter = presenterOn(page);
      // A selection a fraction of a pixel off puts the bar's raw point between pixels.
      presenter.selectionFrame({ x: 500.37, y: 400.29, w: 220.1, h: 200 });
      const found = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0\)/.exec(
        page.element.style.transform,
      );
      assert(found !== null, page.element.style.transform);
      for (const value of [Number(found[1]), Number(found[2])]) {
        assert(Math.abs(value * ratio - Math.round(value * ratio)) < 1e-9, `${value} at ${ratio}`);
      }
    }
  } finally {
    Reflect.set(globalThis, "devicePixelRatio", saved);
  }
});

Deno.test("toolbar presenter: a drag hides it at once and it returns 150 ms after release", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  presenter.gesture("move");
  assertFalse(presenter.state().visible);
  assertEquals(page.element.style.visibility, "hidden");
  // The selection moves with the drag; nothing is written while it is hidden.
  const placements = presenter.state().placements;
  for (let step = 0; step < 30; step++) presenter.selectionFrame({ ...MIDDLE, x: 500 + step });
  assertEquals(presenter.state().placements, placements);
  presenter.gesture(null);
  page.advance(SETTLE_MS - 1);
  assertFalse(presenter.state().visible, "not before 150 ms");
  page.advance(1);
  assert(presenter.state().visible, "back at 150 ms");
  assertEquals(presenter.state().rect?.x, 529 + 24);
  assertEquals(page.fades.length, 2, "it fades in again");
});

Deno.test("toolbar presenter: Shift's peek hides it, and its end shows it where it goes", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  presenter.peek(true);
  assertFalse(presenter.state().visible, "hidden while Shift is held");
  // The selection changing meanwhile places nothing.
  presenter.selectionFrame({ ...MIDDLE, x: 600 });
  assertFalse(presenter.state().visible);
  presenter.peek(true);
  presenter.peek(false);
  assert(presenter.state().visible, "back at once on release");
  assertEquals(presenter.state().rect?.x, 624);
  // A peek ending during a drag leaves it hidden until the drag settles.
  presenter.peek(true);
  presenter.gesture("move");
  presenter.peek(false);
  assertFalse(presenter.state().visible, "the drag still holds it");
  presenter.gesture(null);
  page.advance(SETTLE_MS);
  assert(presenter.state().visible);
});

Deno.test("toolbar presenter: kept for the keyboard, it shows only when summoned (#101)", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.keyboardOnly(true);
  presenter.selectionChanged(["a"]);
  presenter.selectionFrame(MIDDLE);
  assertFalse(presenter.state().visible, "a click selects without the toolbar");
  presenter.summon();
  assert(presenter.state().visible, "the keyboard asked for it");
  assertEquals(page.fades.length, 0, "shown at once, so it takes the keyboard");
  // The same selection keeps it; another selection sends it away until asked again.
  presenter.selectionChanged(["a"]);
  assert(presenter.state().visible);
  presenter.selectionChanged(["b"]);
  assertFalse(presenter.state().visible, "a new selection, no toolbar");
  presenter.summon();
  assert(presenter.state().visible);
  // Turned back on, it shows on every selection again; summoning then changes nothing.
  presenter.keyboardOnly(false);
  presenter.selectionChanged(["c"]);
  assert(presenter.state().visible);
  presenter.summon();
  assert(presenter.state().visible);
  // Kept for the keyboard and summoned, a drag still hides it until the drag settles.
  presenter.keyboardOnly(true);
  presenter.summon();
  presenter.gesture("move");
  assertFalse(presenter.state().visible);
  presenter.gesture(null);
  page.advance(SETTLE_MS);
  assert(presenter.state().visible, "back for the same selection");
});

Deno.test("toolbar presenter: the element says while it waits to come back (#578)", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  const settling = () => page.element.attributes.get("data-settling");
  assertEquals(settling(), "false", "at rest once attached");
  presenter.selectionFrame(MIDDLE);
  presenter.gesture("move");
  assertEquals(settling(), "false", "a gesture under way is not a wait");
  presenter.gesture(null);
  assertEquals(settling(), "true", "waiting from the release");
  page.advance(SETTLE_MS - 1);
  assertEquals(settling(), "true");
  page.advance(1);
  assertEquals(settling(), "false", "back, and at rest once its fade ends");
  assert(presenter.state().visible);
  // A pan restarts the wait; closing ends it, since nothing will come back.
  presenter.camera();
  assertEquals(settling(), "true");
  presenter.close();
  assertEquals(settling(), "false");
  page.advance(SETTLE_MS * 2);
  assertEquals(settling(), "false", "a closed presenter writes nothing more");
});

Deno.test("toolbar presenter: Escape mid-drag keeps it hidden until the cancel lands", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  presenter.gesture("move");
  page.advance(500);
  assertFalse(presenter.state().visible, "still dragging");
  // The cancel ends the gesture; the block snaps back.
  presenter.gesture(null);
  presenter.selectionFrame(MIDDLE);
  assertFalse(presenter.state().visible);
  page.advance(SETTLE_MS);
  assert(presenter.state().visible);
  assertEquals(presenter.state().rect?.x, 524);
});

Deno.test("toolbar presenter: a pan hides it, placing nothing, until 150 ms after the last move", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  const placements = presenter.state().placements;
  // A second of camera frames at 60 a second, the selection moving with each.
  for (let frame = 0; frame < 60; frame++) {
    page.advance(16);
    presenter.camera();
    presenter.selectionFrame({ ...MIDDLE, x: 500 - frame * 3 });
    assertFalse(presenter.state().visible, `frame ${frame}`);
  }
  assertEquals(presenter.state().placements, placements, "no placement during the pan");
  page.advance(SETTLE_MS - 1);
  assertFalse(presenter.state().visible);
  page.advance(1);
  assert(presenter.state().visible);
  assertEquals(presenter.state().placements, placements + 1, "placed once when it settles");
});

Deno.test("toolbar presenter: a remote move places it again at once, with no fade", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  presenter.selectionFrame({ ...MIDDLE, x: 600 });
  assertEquals(presenter.state().rect?.x, 624);
  assertEquals(page.fades.length, 1);
  // The same rectangle again, as a typing patch that grew nothing, keeps it where it is.
  presenter.selectionFrame({ ...MIDDLE, x: 600 });
  assertEquals(presenter.state().rect?.x, 624);
});

Deno.test("toolbar presenter: only with the select tool, and gone when the selection empties", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  presenter.tool("hand");
  assertFalse(presenter.state().visible);
  presenter.tool("select");
  assert(presenter.state().visible);
  presenter.selectionFrame(null);
  assertFalse(presenter.state().visible);
  // Off screen hides it; back on screen shows it.
  presenter.selectionFrame({ x: -900, y: 400, w: 100, h: 100 });
  assertFalse(presenter.state().visible);
  presenter.selectionFrame(MIDDLE);
  assert(presenter.state().visible);
});

Deno.test("toolbar presenter: reduced motion shows it without a fade", () => {
  const page = fakePage();
  page.reduced = true;
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  assert(presenter.state().visible);
  assertEquals(page.fades, []);
  assertEquals(page.exits, [], "and leaves without one");
  assertEquals([ENTER_MS, EXIT_MS], [DURATION["duration-slow"], DURATION["duration-swap"]]);
});

Deno.test("toolbar presenter: it enters from 0.96 and 4 pixels away, and leaves with one fade (#1794)", () => {
  assertEquals(enterFrames("above")[0], { opacity: 0, scale: "0.96", translate: "0 -4px" });
  assertEquals(enterFrames("below")[0], { opacity: 0, scale: "0.96", translate: "0 4px" });
  assertEquals(enterFrames("pinned").at(-1), { opacity: 1, scale: "1", translate: "0 0" });
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  assertEquals(page.fades.length, 1);
  // A drag fades it out once; the moves of that drag add nothing.
  presenter.gesture("move");
  presenter.camera();
  presenter.camera();
  assertEquals(page.exits.length, 1, "one exit for the whole gesture");
  assertEquals(page.element.attributes.get("data-visible"), "false");
});

Deno.test("toolbar presenter: a new place while shown glides there; reduced motion jumps (#1794)", () => {
  const glides: unknown[] = [];
  for (const reduced of [false, true]) {
    const page = fakePage();
    page.reduced = reduced;
    const element = page.element;
    const animate = element.animate;
    element.animate = (frames, options) => {
      if (frames[0]?.["transform"] !== undefined) glides.push({ reduced, frames, options });
      return animate?.call(element, frames, options);
    };
    const presenter = presenterOn(page);
    presenter.selectionFrame(MIDDLE);
    presenter.selectionChanged(["another"]);
    presenter.selectionFrame({ ...MIDDLE, x: 700 });
  }
  assertEquals(glides.length, 1, "one glide, none under reduced motion");
  assertEquals(GLIDE_MS, DURATION["duration-base"]);
});

Deno.test("toolbar presenter: a right-click menu sends it away and its close brings it back (#1794)", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  presenter.menuOpen(true);
  assertFalse(presenter.state().visible, "never under an open menu");
  presenter.menuOpen(true);
  assertEquals(page.exits.length, 1, "a second open changes nothing");
  presenter.selectionFrame({ ...MIDDLE, x: 520 });
  assertFalse(presenter.state().visible, "still away while the menu is open");
  presenter.menuOpen(false);
  assert(presenter.state().visible, "back where it goes");
  assertEquals(page.fades.length, 2, "fading in again");
});

Deno.test("toolbar presenter: it chooses its side afresh for a new selection", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  // Near the top it goes below, and keeps below while the block moves down.
  presenter.selectionFrame({ x: 500, y: 20, w: 220, h: 100 });
  assertEquals(presenter.state().side, "below");
  presenter.selectionFrame({ x: 500, y: 300, w: 220, h: 100 });
  assertEquals(presenter.state().side, "below");
  presenter.selectionChanged(["other"]);
  presenter.selectionFrame({ x: 500, y: 301, w: 220, h: 100 });
  assertEquals(presenter.state().side, "above");
});

Deno.test("toolbar presenter: the same blocks selected again keep the side they had", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionChanged(["n1"]);
  // Near the top it goes below.
  presenter.selectionFrame({ x: 500, y: 20, w: 220, h: 100 });
  assertEquals(presenter.state().side, "below");
  // A click on the empty board and straight back on the note, inside one frame: the scene's
  // rectangle never changed, so nothing is placed, and the note is the selection it was.
  presenter.selectionChanged([]);
  presenter.selectionChanged(["n1"]);
  // A click on the note already selected tells of the same selection again.
  presenter.selectionChanged(["n1"]);
  // Someone else moves it down, where both sides fit: it keeps below rather than jump above.
  presenter.selectionFrame({ x: 500, y: 300, w: 220, h: 100 });
  assertEquals(presenter.state().side, "below");
  // Hostile ids are ids like any other.
  presenter.selectionChanged(PROTOTYPE_WORDS);
  presenter.selectionFrame({ x: 500, y: 301, w: 220, h: 100 });
  assertEquals(presenter.state().side, "above", "other blocks choose afresh");
});

Deno.test("toolbar presenter: an edit's caret line is kept clear", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionFrame(MIDDLE);
  assertEquals(presenter.state().side, "above");
  presenter.editing({ x: 600, y: 330, w: 2, h: 18 });
  assertEquals(presenter.state().side, "below");
  presenter.editing(null);
  presenter.selectionChanged(["another"]);
  presenter.selectionFrame({ ...MIDDLE, x: 501 });
  assertEquals(presenter.state().side, "above");
});

Deno.test("toolbar presenter: sizes and rectangles that are not numbers hide it, never throw", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  for (const value of NUMERIC_EDGES) {
    presenter.sized(value, 40);
    presenter.selectionFrame({ x: value, y: 400, w: 100, h: value });
    const state = presenter.state();
    if (state.visible) assert(Number.isFinite(state.rect?.x) && Number.isFinite(state.rect?.y));
  }
  presenter.sized(Number.NaN, Number.NaN);
  presenter.selectionFrame(MIDDLE);
  assertFalse(presenter.state().visible, "an unmeasured bar never shows");
  presenter.sized(172, 40);
  assert(presenter.state().visible);
  // Closed, it waits for nothing and writes nothing.
  presenter.gesture("pan");
  presenter.gesture(null);
  presenter.close();
  page.advance(1_000);
  assertEquals(page.timers, []);
  assertFalse(presenter.state().visible);
});

Deno.test("toolbar presenter: the board asks for a popup and the bar hears it until it closes", () => {
  const presenter = presenterOn(fakePage());
  const heard: string[] = [];
  const stop = presenter.subscribeRequests((item) => heard.push(item));
  presenter.requestPopup("popover-table.cell.column");
  assertEquals(heard, ["popover-table.cell.column"]);
  stop();
  presenter.requestPopup("again");
  assertEquals(heard.length, 1);
  // A listener that stops another mid-call never throws; a closed presenter hears nothing.
  presenter.subscribeRequests((item) => heard.push(item));
  presenter.close();
  presenter.requestPopup("after close");
  assertEquals(heard.length, 1);
});

Deno.test("toolbar presenter: its room shrinks with the rail and grows back", () => {
  const page = fakePage();
  const insets = new CanvasInsets();
  const presenter = new ContextToolbarPresenter(page.host, insets);
  let heard = 0;
  presenter.subscribeRoom(() => heard++);
  presenter.resized();
  assertEquals(presenter.room(), 1_184);
  insets.register("tool-rail", { rect: { x: 16, y: 200, w: 46, h: 300 }, edge: "left" });
  assertEquals(presenter.room(), 1_122);
  insets.register("tool-rail", null);
  assertEquals(presenter.room(), 1_184);
  assertEquals(heard, 3);
});

Deno.test("toolbar presenter: a canvas that shrinks with no chrome registering shortens the room when the bar is placed (#3135)", () => {
  const page = fakePage();
  let width = 1_200;
  page.host.viewport = () => ({ width, height: 800 });
  const presenter = presenterOn(page);
  presenter.resized();
  assertEquals(presenter.room(), 1_184);
  let heard = 0;
  presenter.subscribeRoom(() => heard++);
  // The chat docks beside the board: the canvas is 400 narrower and no inset says so.
  width = 800;
  presenter.selectionFrame(MIDDLE);
  page.advance(1_000);
  assertEquals(presenter.room(), 784);
  assertEquals(heard, 1);
  // Placed again at the same width, the room is told to nobody.
  presenter.selectionFrame({ ...MIDDLE, x: 300 });
  page.advance(1_000);
  assertEquals(heard, 1);
  // A canvas that is not measured leaves the room as it was and never throws.
  width = Number.NaN;
  presenter.selectionFrame(MIDDLE);
  page.advance(1_000);
  assertEquals(presenter.room(), 784);
});

/**
 * A control that counts how often it reads the selection.
 */
function countingControl(id: string, reads: { count: number }): ToolbarControl {
  return {
    id,
    kind: "button",
    label: `Do ${id}`,
    icon: "pencil",
    action: { command: "board.block.collapse", inputs: () => [] },
    state: (selection) => {
      reads.count += selection.blocks.length;
      return undefined;
    },
    enabled: () => true,
  };
}

/**
 * A section of one control.
 */
function section(
  id: string,
  order: number,
  priority: number,
  control: ToolbarControl,
  mode: "block" | "text" = "block",
): ToolbarSection {
  return { id, order, priority, mode, controls: [control] };
}

/**
 * Composes offers with nobody holding anything and no edit open.
 */
function compose(offers: readonly ToolbarOffer[], editing = false): readonly ComposedSection[] {
  return composeToolbar(offers, { editing, covers: true, lockedBy: () => undefined });
}

Deno.test("toolbar: a kind with two sections gets exactly those, in order, then More", () => {
  const reads = { count: 0 };
  const second = section("second", 30, 10, countingControl("b", reads));
  const first = section("first", 10, 50, countingControl("a", reads));
  const host: InstanceHost = {
    selection: () => ["s1"],
    block: (id) => id === "s1" ? block("s1", "sticky") : undefined,
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
    later: () => () => {},
  };
  const reordered: BlockKindView<"sticky"> = {
    ...STICKY_VIEW,
    toolbar: [second, first],
    mount: (context) => ({
      ...STICKY_VIEW.mount(context),
      toolbarSections: () => [second, first],
    }),
  };
  const instances = new KindInstances(host, (kind) => kind === "sticky" ? reordered : undefined);
  instances.selectionChanged();
  instances.flush();
  assertEquals(compose(instances.toolbarOffers()).map((entry) => entry.id), [
    "first",
    "second",
    "react",
    "comment",
  ]);
  const page = fakePage();
  const markup = renderToStaticMarkup(
    <ContextToolbar
      instances={instances}
      presenter={new ContextToolbarPresenter(page.host, new CanvasInsets())}
      edits={null}
      lockedBy={() => undefined}
      run={() => {}}
      more={() => {}}
    />,
  );
  const controls = [...markup.matchAll(/data-control="([^"]+)"/g)].map((match) => match[1]);
  assertEquals(controls, ["first.a", "second.b", "react.react", "comment.comment", "more"]);
  assert(markup.includes('data-edit-keep=""'), "a press on it never ends an edit");
  assert(markup.includes('role="toolbar"'));
  // Every cell carries the kit's mark, which its reduced motion form is written for: with motion
  // reduced a cell keeps no transition (design specification 5.4).
  const cells = [...markup.matchAll(/<button[^>]*class="[^"]*nui-toolbar-button[^"]*"[^>]*>/g)];
  assert(cells.length >= 4, "the bar's cells");
  for (const cell of cells) assert(cell[0].includes('data-slot="toolbar-button"'), cell[0]);
});

Deno.test("toolbar: a toggle is on, off or mixed over the selected notes", () => {
  const note = (id: string, collapsed: boolean) => block(id, "note", { collapsed });
  const offer = (blocks: SceneBlock[]): ToolbarOffer => ({
    kind: "note",
    sections: [COLLAPSE_SECTION],
    blocks,
  });
  const state = (blocks: SceneBlock[]) => compose([offer(blocks)])[0]?.controls[0]?.state;
  assertEquals(state([]), undefined);
  assertEquals(state([note("a", false)]), false);
  assertEquals(state([note("a", true), note("b", true)]), true);
  assertEquals(state([note("a", true), note("b", false)]), "mixed");
  // Pressing it on a mixed selection folds the open ones, as one change.
  assertEquals(compose([offer([note("a", true), note("b", false)])])[0]?.controls[0]?.does, {
    command: "board.block.collapse",
    each: [{ ids: ["b"] }],
  });
  // Pressing it once every one is folded unfolds them all, as one change.
  assertEquals(compose([offer([note("a", true), note("b", true)])])[0]?.controls[0]?.does, {
    command: "board.block.expand",
    each: [{ ids: ["a", "b"] }],
  });
});

Deno.test("toolbar: a mixed selection shows only the sections every kind offers, once", () => {
  const reads = { count: 0 };
  const shared = section("shared", 10, 10, countingControl("s", reads));
  const own = section("own", 20, 10, countingControl("o", reads));
  const offers: ToolbarOffer[] = [
    { kind: "note", sections: [shared, own], blocks: [block("n1", "note")] },
    { kind: "sticky", sections: [shared], blocks: [block("s1", "sticky"), block("s2", "sticky")] },
  ];
  const composed = compose(offers);
  assertEquals(composed.map((entry) => entry.id), ["filter", "shared", "react", "comment"]);
  assertEquals(reads.count, 3, "the shared control reads every selected block once");
  // A block of a kind with no view keeps every kind's sections off the bar.
  assertEquals(
    composeToolbar(offers, { editing: false, covers: false, lockedBy: () => undefined }),
    [],
  );
  // Text sections show only while a block is edited.
  const text = section("text", 5, 10, countingControl("t", reads), "text");
  const editingOffer: ToolbarOffer[] = [{
    kind: "note",
    sections: [text],
    blocks: [block("n1", "note")],
  }];
  assertEquals(compose(editingOffer).map((entry) => entry.id), ["react", "comment"]);
  assertEquals(compose(editingOffer, true).map((entry) => entry.id), ["text", "react", "comment"]);
});

Deno.test("toolbar: someone else's lock and a selection too large to edit dim a control", () => {
  const frames = [block("f1", "note"), block("f2", "note")];
  const rename = BLOCK_VIEWS.note.toolbar.find((entry) => entry.id === "edit");
  assert(rename !== undefined);
  const offer = (blocks: SceneBlock[]): ToolbarOffer => ({
    kind: "note",
    sections: [rename],
    blocks,
  });
  const held = composeToolbar([offer(frames.slice(0, 1))], {
    editing: false,
    covers: true,
    lockedBy: (id) => id === "f1" ? "Sam" : undefined,
  });
  assertEquals(held[0]?.controls[0]?.enabled, { reason: "Held by Sam" });
  assertEquals(compose([offer(frames)])[0]?.controls[0]?.enabled, { reason: "Select one block" });
  assertEquals(compose([offer(frames.slice(0, 1))])[0]?.controls[0]?.enabled, true);
  assertEquals(compose([offer([])])[0]?.controls[0]?.enabled, { reason: "Nothing selected" });
});

Deno.test("toolbar: composing over 0, 1 and 10,000 blocks takes under 2 ms", () => {
  for (const count of [0, 1, 10_000]) {
    const blocks = Array.from(
      { length: count },
      (_, index) =>
        block(`n${index}`, "note", {
          collapsed: index % 2 === 0,
          title: TEXT_EDGES[index % TEXT_EDGES.length] ?? "",
        }),
    );
    const offers: ToolbarOffer[] = [{ kind: "note", sections: [COLLAPSE_SECTION], blocks }];
    compose(offers);
    // Seven batches of ten, and the median of them, so one stalled batch never decides it (#3052).
    const batches: number[] = [];
    for (let batch = 0; batch < 7; batch++) {
      const started = performance.now();
      for (let round = 0; round < 10; round++) compose(offers);
      batches.push((performance.now() - started) / 10);
    }
    const each = median(batches);
    assert(each < scaledLimit(2), `${count} blocks took ${each} ms`);
  }
});

Deno.test("toolbar: a bar too wide moves the lowest priority sections into More, in order", () => {
  const reads = { count: 0 };
  const offers: ToolbarOffer[] = [{
    kind: "note",
    sections: [
      section("a", 10, 30, countingControl("a", reads)),
      section("b", 20, 10, countingControl("b", reads)),
      section("c", 30, 20, countingControl("c", reads)),
    ],
    blocks: [block("n1", "note")],
  }];
  // The reaction button is left out: this test is about the three sections it names.
  const composed = compose(offers).filter((entry) =>
    entry.id !== "react" && entry.id !== "comment"
  );
  const full = barWidth(composed);
  assertEquals(fitSections(composed, full).folded, []);
  assertEquals(fitSections(composed, Number.NaN).folded, [], "a room that is no number folds none");
  const one = fitSections(composed, full - 1);
  assertEquals(one.shown.map((entry) => entry.id), ["a", "c"]);
  assertEquals(one.folded.map((entry) => entry.id), ["b"]);
  const two = fitSections(composed, barWidth(composed.slice(0, 1)));
  assertEquals(two.shown.map((entry) => entry.id), ["a"]);
  assertEquals(two.folded.map((entry) => entry.id), ["b", "c"], "listed in their order");
  assertEquals(fitSections(composed, 0).shown, []);
  // The folded sections become the top rows of More, each running what its control runs.
  const rows = foldedRows(two.folded);
  assertEquals(rows.map((row) => row.label), ["Do b", "Do c"]);
  assertEquals(rows[0]?.does, { command: "board.block.collapse", each: [] });
});

Deno.test("toolbar registry: one id with two shapes throws; the same shape twice is one section", () => {
  const sticky: BlockKindView = { ...STICKY_VIEW, toolbar: [COLLAPSE_SECTION] };
  assertEquals(
    [...registerSections([BLOCK_VIEWS.note, sticky]).keys()],
    BLOCK_VIEWS.note.toolbar.map((entry) => entry.id),
  );
  const other = { ...COLLAPSE_SECTION, priority: 99 };
  const clash: BlockKindView = { ...STICKY_VIEW, toolbar: [other] };
  assertThrows(() => registerSections([BLOCK_VIEWS.note, clash]), ArgumentError, "unlike the note");
  const [collapse] = COLLAPSE_SECTION.controls;
  assert(collapse !== undefined);
  const renamed = { ...COLLAPSE_SECTION, controls: [{ ...collapse, label: "Fold" }] };
  assertThrows(
    () => registerSections([BLOCK_VIEWS.note, { ...sticky, toolbar: [renamed] }]),
    Error,
    "unlike",
  );
  const repeated = {
    ...COLLAPSE_SECTION,
    controls: [...COLLAPSE_SECTION.controls, ...COLLAPSE_SECTION.controls],
  };
  assertThrows(
    () => registerSections([{ ...sticky, toolbar: [repeated] }]),
    Error,
    "repeats",
  );
  const unordered = { ...COLLAPSE_SECTION, order: Number.NaN };
  assertThrows(
    () => registerSections([{ ...sticky, toolbar: [unordered] }]),
    Error,
    "no order",
  );
});

Deno.test("toolbar registry: prototype names as ids stay ids", async () => {
  await expectPrototypeUntouched(() => {
    const sections = PROTOTYPE_WORDS.map((word, index) => ({
      ...COLLAPSE_SECTION,
      id: word,
      order: index,
    }));
    const view: BlockKindView = { ...STICKY_VIEW, toolbar: sections };
    const registered = registerSections([view]);
    assertEquals([...registered.keys()], [...PROTOTYPE_WORDS]);
    assertEquals(registered.get("__proto__")?.order, 0);
  });
});

/**
 * Whether `command` is one a plugin package declares, which a page composed with it registers:
 * a plugin owns it, and the shared packages do not declare it. Its package's tests run it (the
 * Align section's, `apps/desktop/plugins/tests/arrangingCommands.test.ts`).
 */
function inPluginPackage(command: string): boolean {
  return pluginOfCommand(command) !== undefined && createRegistry().get(command) === undefined;
}

Deno.test("toolbar registry: every control runs a registered command offered to agents", () => {
  const registry = createRegistry();
  const controls = [...TOOLBAR_SECTIONS.values()].flatMap((entry) => entry.controls);
  assert(controls.length > 0);
  for (const control of controls) {
    // A style item's choices each run board.block.style, which is an agent's tool too.
    if ("style" in control.action) {
      assertEquals(registry.fromTool("board_block_style")?.name, "board.block.style");
      continue;
    }
    // Its command, the one it runs while on, or each of its choices'.
    for (const action of controlCommands(control)) {
      // Align, distribute, tidy, separate and layout are the arranging plugin's (ADR-0364).
      if (inPluginPackage(action.command)) continue;
      const command = registry.get(action.command);
      assert(command !== undefined, `${control.id} names ${action.command}`);
      assert(
        command.kind !== "app" && command.kind !== "window",
        `${action.command} is an agent's`,
      );
      assertEquals(registry.fromTool(toolName(action.command)), command, "it is an MCP tool");
    }
  }
  // Every shared kind's sections are in the registry; the sticky's, which the stickies plugin
  // hands in, are checked against them when the page is composed (ADR-0384).
  for (const view of viewsInOrder().filter((each) => each.kind !== "sticky")) {
    for (const entry of view.toolbar) assertEquals(TOOLBAR_SECTIONS.get(entry.id), entry);
  }
});

/**
 * The commands a control runs whose plan reads the board: to leave out blocks already locked or
 * unlocked (#136) or frames already hidden or shown, or to fit frames to what they hold (#179),
 * or shapes already of an outline or not shapes at all (#114), or cards already collapsed or open
 * (#771), or blocks to change into another kind (#173).
 */
const READS_BOARD: ReadonlySet<string> = new Set([
  "board.link.convert",
  "board.block.lock",
  "board.block.unlock",
  "board.block.collapse",
  "board.block.expand",
  "board.frame.hide",
  "board.frame.show",
  "board.frame.clip",
  "board.frame.fit",
  "board.shape.switch",
  "board.sticky.shape",
  "board.sticky.size",
  "board.block.convert",
]);

Deno.test("toolbar: a control's inputs plan the same change from the app and from MCP", () => {
  const registry = createRegistry();
  // The commands a control runs plan from their input alone, as the board actor would plan them.
  const blocks = [
    block("n1", "note", { collapsed: true }),
    block("__proto__", "note"),
    block("n3", "note"),
  ];
  for (const entry of TOOLBAR_SECTIONS.values()) {
    for (const control of entry.controls) {
      for (const action of controlCommands(control)) {
        // A view command (a board link's Open board) runs on the screen and plans no change; a
        // plugin package's command is compared by its package's tests.
        if (registry.get(action.command)?.kind === "view") continue;
        if (inPluginPackage(action.command)) continue;
        const fromApp = registry.edit(action.command);
        const fromAgent = registry.fromTool(toolName(action.command));
        assert(fromApp !== undefined && fromAgent?.kind === "edit");
        for (const input of action.inputs({ blocks })) {
          // An agent's arguments arrive as JSON; the app's as the object the control made. Each
          // plans with no board at all, as a page has none: a planner that read one would throw.
          // Commands that read the board (Lock, Hide contents, Clip content, Fit to contents)
          // have their inputs alone compared.
          const fromJson = fromAgent.input.read(JSON.parse(JSON.stringify(input)), "input");
          if (READS_BOARD.has(action.command)) {
            assertEquals(fromApp.input.read(input, "input"), fromJson, control.id);
            continue;
          }
          const viaAgent = Reflect.apply(fromAgent.plan, fromAgent, [fromJson, undefined]);
          const viaApp = Reflect.apply(fromApp.plan, fromApp, [fromApp.input.read(input, "input")]);
          assertEquals(viaApp, viaAgent, control.id);
        }
      }
    }
  }
});

Deno.test("toolbar: pressing a control sends one board.run, one undo step", async () => {
  // The commands of each board.run the page sent, by name.
  const runs: unknown[][] = [];
  const core = fakeCore({
    answer: (method, params) => {
      const commands: unknown = Reflect.get(Object(params), "commands");
      if (method === "board.run" && Array.isArray(commands)) {
        runs.push(commands.map((call) => Reflect.get(Object(call), "command")));
      }
      return Promise.resolve({ ok: true, seq: 2 });
    },
  });
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: () => {},
    peers: () => {},
  };
  // The board is never opened, so no scene is made.
  const controller = new BoardController(
    "board",
    new Bridge(core.bindings),
    chrome,
    null,
    () => Promise.reject(new Error("no scene in this test")),
  );
  const notes = [
    block("n1", "note"),
    block("n2", "note", { collapsed: true }),
    block("n3", "note"),
  ];
  const [composed] = compose([{ kind: "note", sections: [COLLAPSE_SECTION], blocks: notes }]);
  const toggle = composed?.controls[0];
  assert(toggle !== undefined);
  controller.runAction(toggle.does, undefined);
  await settle();
  // The two open notes fold together: one command, one undo step.
  assertEquals(runs, [["board.block.collapse"]]);
  controller.close();
});

Deno.test("toolbar: today's kinds offer only what has a command or an edit, in the reference whiteboard's order", () => {
  assertEquals(BLOCK_VIEWS.note.toolbar.map((entry) => entry.id), [
    "edit",
    "switch-type",
    "style.font.fontFamily",
    "style.size.fontSize",
    "style.align.textAlign.verticalAlign",
    "style.textColor.board.custom.textOpacity",
    "style.border.board.none.custom.borderOpacity.borderStyle.borderWidth",
    "style.fill.board.none.custom.fillOpacity",
    "edit.markdown.style",
    "edit.markdown.marks",
    "edit.markdown.lists",
    "edit.markdown.link",
    "collapse",
    "layout.align",
    "group",
    "lock",
    "unlock",
    // Solve's Help, shown only once the Solve plugin registers solve.help.open.
    "solve-help",
  ]);
  // No Shape or Edit cell: the reference whiteboard's bar has neither (parity/rail/sticky.md).
  assertEquals(STICKY_VIEW.toolbar.map((entry) => entry.id), [
    "switch-type",
    "sticky.fontStyle",
    "style.size.auto.fontSize",
    "style.align.textAlign.verticalAlign",
    "style.fill.sticky.custom",
    "text.marks",
    "text.italic",
    "text.underline",
    "text.strike",
    "edit.style.size.auto.fontSize",
    "edit.marks.bold.italic.underline.strike",
    "edit.style.align.textAlign.verticalAlign",
    "edit.link",
    "sticky.size",
    "sticky.author",
    "layout.align",
    "group",
    "sticky.tags",
    "link-to",
    "lock",
    "unlock",
  ]);
  // Group joins every kind but the frame, which can't be grouped (#188).
  assertEquals(BLOCK_VIEWS.boardLink.toolbar.map((entry) => entry.id).slice(-4), [
    "layout.align",
    "group",
    "lock",
    "unlock",
  ]);
  assertEquals(STICKY.style.fill?.palette, "sticky", "the sticky's color is its own sixteen");
  // A sticky's color is its one color: named Color, with custom colors (#1800) and no None.
  const stickyColor = STICKY_VIEW.toolbar.find((entry) => entry.id === "style.fill.sticky.custom");
  const action = stickyColor?.controls[0]?.action;
  assert(action !== undefined && "style" in action && action.style.swatch);
  assertEquals([action.style.allowNone, action.style.allowCustom], [false, true]);
  // Comment and Ask an agent wait for their commands rather than being drawn as fakes; Lock and
  // Unlock run board.block.lock and board.block.unlock (#136).
  const ids = [...Object.values(BLOCK_VIEWS), STICKY_VIEW].flatMap((view) =>
    view.toolbar.map((entry) => entry.id)
  );
  assert(!ids.some((id) => /comment|agent/i.test(id)), ids.join());
});
Deno.test("toolbar: More says when its menu is open, and an on toggle is drawn in the selection blue", () => {
  const page = fakePage();
  const host: InstanceHost = {
    selection: () => ["n1"],
    block: (id) => id === "n1" ? block("n1", "note", { collapsed: true }) : undefined,
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
    later: () => () => {},
  };
  const instances = new KindInstances(host);
  instances.selectionChanged();
  instances.flush();
  const markup = (menuOpen: boolean) =>
    renderToStaticMarkup(
      <ContextToolbar
        instances={instances}
        presenter={new ContextToolbarPresenter(page.host, new CanvasInsets())}
        edits={null}
        lockedBy={() => undefined}
        run={() => {}}
        more={() => {}}
        menuOpen={menuOpen}
      />,
    );
  const more = (html: string) => /<button[^>]*data-control="more"[^>]*>/.exec(html)?.[0] ?? "";
  assert(more(markup(true)).includes('aria-expanded="true"'), "More open");
  assert(more(markup(false)).includes('aria-expanded="false"'), "More closed");
  // The rail's rule: a tool that is on is drawn in a design tool's blue, not the kit's black.
  assert(markup(false).includes("data-selection-tools"), "the bar takes the selection blue");
  assert(markup(false).includes('aria-pressed="true"'), "the folded note's toggle is on");
});

Deno.test("toolbar: Lock acts on the unlocked blocks; a selection locked whole shows Unlock alone", () => {
  const sections = STICKY_VIEW.toolbar;
  const offer = (blocks: SceneBlock[]): ToolbarOffer => ({
    kind: "sticky",
    sections,
    blocks,
  });
  const mixed = compose([
    offer([block("s1", "sticky"), block("s2", "sticky", { locked: true })]),
  ]);
  const lock = mixed.find((section) => section.id === "lock")?.controls[0];
  assertEquals(lock?.does, {
    command: "board.block.lock",
    each: [{ ids: ["s1"] }],
  });
  assertEquals(mixed.some((section) => section.id === "unlock"), false);
  // The style sections act on the unlocked sticky alone.
  const color = mixed.find((section) => section.id === "style.fill.sticky.custom")
    ?.controls[0];
  assertEquals(color?.panel?.ids, ["s1"]);
  const whole = compose([offer([block("s1", "sticky", { locked: true })])]);
  assertEquals(whole.map((section) => section.id), ["react", "comment", "unlock"]);
  const unlock = whole[2]?.controls[0];
  assertEquals([unlock?.control.label, unlock?.control.icon], [
    "Unlock",
    "lock",
  ]);
  assertEquals(unlock?.does, {
    command: "board.block.unlock",
    each: [{ ids: ["s1"] }],
  });
  // Nothing selected shows neither, and someone else's hold dims Unlock, naming them.
  assertEquals(
    compose([offer([])]).some((section) => section.id === "unlock"),
    false,
  );
  const held = composeToolbar([
    offer([block("s1", "sticky", { locked: true })]),
  ], {
    editing: false,
    covers: true,
    lockedBy: () => "Sam",
  });
  // Unlock follows the reaction and comment buttons, as Lock does in the reference whiteboard's
  // bar.
  const heldUnlock = held.find((section) => section.id === "unlock");
  assertEquals(heldUnlock?.controls[0]?.enabled, { reason: "Held by Sam" });
});

Deno.test("toolbar presenter: its work is added up for the probe's time per frame (#94)", () => {
  const page = fakePage();
  // A clock that moves on a quarter of a millisecond each time it is read.
  let tick = 0;
  const presenter = new ContextToolbarPresenter(
    { ...page.host, now: () => (tick += 0.25) },
    new CanvasInsets(),
  );
  presenter.attach(page.element);
  presenter.sized(172, 40);
  const before = presenter.state().workMs;
  presenter.selectionFrame(MIDDLE);
  const once = presenter.state().workMs;
  assert(once > before, `${before} then ${once}`);
  for (let step = 0; step < 10; step++) presenter.selectionFrame({ ...MIDDLE, x: 500 + step });
  const after = presenter.state().workMs;
  assert(after > once && Number.isFinite(after));
  // Hidden by a gesture, the toolbar places nothing, and what it costs is still added.
  presenter.gesture("move");
  presenter.selectionFrame({ ...MIDDLE, x: 600 });
  assert(presenter.state().workMs >= after);
});

Deno.test("toolbar presenter: a clock that goes back or breaks adds nothing to its work", () => {
  const page = fakePage();
  const readings = [10, 5, Number.NaN, 7, Infinity, 3];
  let at = 0;
  const presenter = new ContextToolbarPresenter(
    { ...page.host, now: () => readings[at++ % readings.length] ?? 0 },
    new CanvasInsets(),
  );
  presenter.attach(page.element);
  presenter.sized(172, 40);
  for (let step = 0; step < 6; step++) presenter.selectionFrame({ ...MIDDLE, x: 500 + step });
  const work = presenter.state().workMs;
  assert(Number.isFinite(work) && work >= 0, String(work));
});

Deno.test("toolbar presenter: after the camera moves it comes back on the side its new view fits (#1386)", () => {
  const page = fakePage();
  const presenter = presenterOn(page);
  presenter.selectionChanged(["n1"]);
  // Near the top it goes below.
  presenter.selectionFrame({ x: 500, y: 20, w: 220, h: 100 });
  assertEquals(presenter.state().side, "below");
  // The camera glides until the note sits where both sides fit: it comes back above, as a
  // selection first placed in that view would, whatever frame the glide began on.
  presenter.camera();
  presenter.selectionFrame({ x: 500, y: 300, w: 220, h: 100 });
  page.advance(SETTLE_MS);
  assert(presenter.state().visible);
  assertEquals(presenter.state().side, "above");
  // Without a camera move, a block that grows keeps the side it has.
  presenter.selectionFrame({ x: 500, y: 300, w: 220, h: 140 });
  assertEquals(presenter.state().side, "above");
});

Deno.test("toolbar: a toggle folded into More states on or off, a plain control only while on (#3552)", () => {
  const off = compose([{
    kind: "note",
    sections: [COLLAPSE_SECTION],
    blocks: [block("n1", "note")],
  }]);
  const row = foldedRows(off.filter((entry) => entry.id === COLLAPSE_SECTION.id))[0];
  assertEquals(row?.checked, false, "an off toggle says off, not nothing");
  const folded = foldedRows(off.filter((entry) => entry.id === COLLAPSE_SECTION.id));
  assertEquals(folded.length, 1);
  // A row of no toggle control keeps `checked` absent while it is off.
  const plain = foldedRows(
    compose([{
      kind: "note",
      sections: [section("a", 10, 30, countingControl("a", { count: 0 }))],
      blocks: [block("n1", "note")],
    }])
      .filter((entry) => entry.id === "a"),
  );
  assertEquals(plain[0]?.checked, undefined);
});
