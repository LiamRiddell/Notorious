/**
 * @module
 * Tests for the scene's event helpers: reading the modifier keys of an event, telling a key
 * pressed in a field or button from one meant for the board, with and without the browser's
 * HTMLElement, and the listeners themselves, fed events on a fake canvas and the page, both
 * into a recording stand-in and into the real gesture engine along the paths people take.
 */
import { containsPoint } from "@notorious/common";
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { type Camera, type Point, type Rect, screenToBoard } from "../src/camera.ts";
import { type InputHost, SceneInput } from "../src/sceneInput.ts";
import type { SceneGesture } from "../src/selectionReport.ts";
import {
  buttonBit,
  DOUBLE_TAP_MS,
  DOUBLE_TAP_REACH,
  holdsButton,
  type ListenedCanvas,
  type ListenedElement,
  type ListenedInput,
  listenToBoard,
  listenToSurfaceElement,
  modifiersOf,
  placedAt,
  typingTarget,
} from "../src/sceneListeners.ts";
import { MAX_PINCH_ZOOM_PER_EVENT } from "../src/wheel.ts";
import { SnapTargets } from "../src/snapping.ts";
import { NOTE } from "@notorious/model/blocks";
import { NOTE_DRAWING } from "../src/blocks/note.ts";
import { rulesOf } from "../src/blocks/rules.ts";

/**
 * The gesture rules of a note, which every block of these tests is.
 */
const NOTE_RULES = rulesOf(NOTE, NOTE_DRAWING);

const NONE = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };

/**
 * An element as `typingTarget` reads it.
 */
class FakeElement extends EventTarget {
  constructor(readonly tagName: string, readonly isContentEditable = false) {
    super();
  }
}

/**
 * Runs `run` with `FakeElement` standing in for the browser's HTMLElement, and puts the
 * global back afterwards, even when `run` throws.
 */
function withHtmlElement(run: () => void): void {
  const hadElement = Object.hasOwn(globalThis, "HTMLElement");
  const previous: unknown = Reflect.get(globalThis, "HTMLElement");
  Reflect.set(globalThis, "HTMLElement", FakeElement);
  try {
    run();
  } finally {
    if (hadElement) Reflect.set(globalThis, "HTMLElement", previous);
    else Reflect.deleteProperty(globalThis, "HTMLElement");
  }
}

const element = (tagName: string, editable = false) => new FakeElement(tagName, editable);

/**
 * Whether `value`, which the types say must be an event target or nothing, is a typing target,
 * asked as a hostile caller would.
 */
const typingTargetOf = (value: unknown): unknown => Reflect.apply(typingTarget, undefined, [value]);

Deno.test("modifiers: each key is read on its own", () => {
  assertEquals(modifiersOf(NONE), { shift: false, alt: false, command: false });
  assertEquals(modifiersOf({ ...NONE, shiftKey: true }), {
    shift: true,
    alt: false,
    command: false,
  });
  assertEquals(modifiersOf({ ...NONE, altKey: true }), { shift: false, alt: true, command: false });
});

Deno.test("modifiers: AltGr is neither Alt nor Ctrl, so it never copies in a drag (#192)", () => {
  const altGraph = (key: string) => key === "AltGraph";
  // Windows sends AltGr as Ctrl and Alt, and the event names it.
  const pressed = { ...NONE, altKey: true, ctrlKey: true, getModifierState: altGraph };
  assertEquals(modifiersOf(pressed), { shift: false, alt: false, command: false });
  assertEquals(modifiersOf({ ...NONE, altKey: true, getModifierState: () => false }), {
    shift: false,
    alt: true,
    command: false,
  });
});

Deno.test("modifiers: Ctrl and Command are one key for the board", () => {
  const command = { shift: false, alt: false, command: true };
  assertEquals(modifiersOf({ ...NONE, ctrlKey: true }), command);
  assertEquals(modifiersOf({ ...NONE, metaKey: true }), command);
  assertEquals(modifiersOf({ ...NONE, ctrlKey: true, metaKey: true }), command);
  const all = { shiftKey: true, altKey: true, ctrlKey: true, metaKey: true };
  assertEquals(modifiersOf(all), { shift: true, alt: true, command: true });
});

Deno.test("modifiers: every combination of the four keys gives booleans only", () => {
  for (let mask = 0; mask < 16; mask++) {
    const event = {
      shiftKey: (mask & 1) !== 0,
      altKey: (mask & 2) !== 0,
      ctrlKey: (mask & 4) !== 0,
      metaKey: (mask & 8) !== 0,
    };
    const result = modifiersOf(event);
    assertEquals(Object.keys(result).sort(), ["alt", "command", "shift"]);
    assertEquals(result.command, event.ctrlKey || event.metaKey);
    for (const value of Object.values(result)) assertEquals(typeof value, "boolean");
  }
});

Deno.test("modifiers: extra and prototype named fields on the event are ignored", async () => {
  await expectPrototypeUntouched(() => {
    const hostile = JSON.parse(
      '{"shiftKey": true, "altKey": false, "ctrlKey": false, "metaKey": false,' +
        ' "__proto__": {"command": true}, "constructor": 1, "command": true}',
    );
    const result = modifiersOf(hostile);
    assertEquals(result, { shift: true, alt: false, command: false });
    assertEquals(Object.getPrototypeOf(result), Object.prototype);
  });
});

Deno.test("typing target: without HTMLElement nothing is a typing target", () => {
  const previous: unknown = Reflect.get(globalThis, "HTMLElement");
  Reflect.deleteProperty(globalThis, "HTMLElement");
  try {
    assertEquals(typingTarget(null), false);
    assertEquals(typingTarget(element("INPUT")), false);
    assertEquals(typingTarget(element("DIV", true)), false);
    for (const value of VALUE_EDGES) assertEquals(typingTargetOf(value), false);
  } finally {
    if (previous !== undefined) Reflect.set(globalThis, "HTMLElement", previous);
  }
});

Deno.test("typing target: fields, editors and buttons take keys from the board", () => {
  withHtmlElement(() => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT", "BUTTON"]) {
      assertEquals(typingTarget(element(tag)), true, tag);
    }
    assertEquals(typingTarget(element("DIV", true)), true, "an editable region");
    assertEquals(typingTarget(element("INPUT", true)), true);
  });
});

Deno.test("typing target: the board, other elements and nothing leave keys to the board", () => {
  withHtmlElement(() => {
    assertEquals(typingTarget(null), false);
    for (const tag of ["DIV", "CANVAS", "BODY", "A", "LABEL", "INPUTS", "XINPUT"]) {
      assertEquals(typingTarget(element(tag)), false, tag);
    }
  });
});

Deno.test("typing target: objects shaped like an input but not elements are refused", () => {
  withHtmlElement(() => {
    const lookalike = { tagName: "INPUT", isContentEditable: true };
    assertEquals(typingTargetOf(lookalike), false);
    for (const value of VALUE_EDGES) assertEquals(typingTargetOf(value), false);
  });
});

Deno.test("typing target: hostile tag names are not typing targets", async () => {
  await expectPrototypeUntouched(() =>
    withHtmlElement(() => {
      for (const tag of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "İNPUT", "INPUT​"]) {
        assertEquals(typingTarget(element(tag)), false, JSON.stringify(tag.slice(0, 20)));
      }
    })
  );
});

Deno.test("typing target: the HTMLElement stand in is removed afterwards", () => {
  withHtmlElement(() => assertEquals(typeof HTMLElement, "function"));
  assertEquals(typeof Reflect.get(globalThis, "HTMLElement"), "undefined");
});

/**
 * A board canvas with the parts the listeners touch: events, its place on the page and
 * pointer capture. Releasing a captured pointer fires `lostpointercapture`, as a browser does.
 */
/**
 * Whether `event` is the kind of event its name says: the test's events are plain Events with
 * the fields of their kind set on them, which is all the listeners read.
 */
function isEventNamed<Name extends keyof HTMLElementEventMap>(
  name: Name,
  event: Event,
): event is HTMLElementEventMap[Name] {
  return event.type === name;
}

/**
 * An element as the listeners take it: typed events, carried by a plain EventTarget, since
 * Deno has no page elements.
 */
class FakeElementEvents implements ListenedElement {
  readonly #target = new EventTarget();

  addEventListener<Name extends keyof HTMLElementEventMap>(
    name: Name,
    listener: (event: HTMLElementEventMap[Name]) => void,
    options?: AddEventListenerOptions,
  ): void {
    this.#target.addEventListener(name, (event) => {
      if (isEventNamed(name, event)) listener(event);
    }, options);
  }
  dispatchEvent(event: Event): boolean {
    return this.#target.dispatchEvent(event);
  }
}

class FakeBoardCanvas extends FakeElementEvents implements ListenedCanvas {
  readonly captured = new Set<number>();
  readonly box = { left: 10, top: 20 };

  getBoundingClientRect(): { readonly left: number; readonly top: number } {
    return this.box;
  }
  setPointerCapture(pointerId: number): void {
    this.captured.add(pointerId);
  }
  hasPointerCapture(pointerId: number): boolean {
    return this.captured.has(pointerId);
  }
  releasePointerCapture(pointerId: number): void {
    if (!this.captured.delete(pointerId)) return;
    this.dispatchEvent(pointerEvent("lostpointercapture", { pointerId }));
  }
}

/**
 * An event of `type` carrying the fields a browser's pointer, mouse, wheel or key event has.
 * Deno has no PointerEvent, so the fields are set on a plain cancelable Event.
 */
function pointerEvent(type: string, fields: Record<string, unknown> = {}): Event {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, {
    pointerId: 1,
    button: 0,
    buttons: 0,
    clientX: 0,
    clientY: 0,
    ...NONE,
    ...fields,
  });
  return event;
}

/**
 * A press, a drag and a release at page points, with the buttons a browser reports for each.
 */
const press = (clientX: number, clientY: number, fields: Record<string, unknown> = {}) =>
  pointerEvent("pointerdown", { clientX, clientY, buttons: 1, ...fields });
const drag = (clientX: number, clientY: number, fields: Record<string, unknown> = {}) =>
  pointerEvent("pointermove", { clientX, clientY, button: -1, buttons: 1, ...fields });
const release = (clientX: number, clientY: number, fields: Record<string, unknown> = {}) =>
  pointerEvent("pointerup", { clientX, clientY, buttons: 0, ...fields });

/**
 * A key event dispatched on the page, optionally as if it came from `target`.
 */
function keyEvent(type: string, fields: Record<string, unknown>, target?: unknown): Event {
  const event = pointerEvent(type, { code: "", repeat: false, ...fields });
  if (target !== undefined) Object.defineProperty(event, "target", { value: target });
  return event;
}

/**
 * A board for the real gesture engine: block rectangles, the camera and a log of every
 * intent the gestures hand to the app.
 */
interface ListenedBoard {
  readonly canvas: FakeBoardCanvas;
  readonly input: SceneInput;
  readonly blocks: Map<string, Rect>;
  readonly state: {
    camera: Camera;
    selection: readonly string[];
    /**
     * Every gesture start (its kind) and end (null) the engine reported, oldest first.
     */
    readonly gestures: (SceneGesture | null)[];
  };
  readonly log: string[];
}

/**
 * A host over `blocks` that answers hit tests with the topmost block and logs every intent.
 */
function listenedHost(
  blocks: Map<string, Rect>,
  state: ListenedBoard["state"],
  log: string[],
): InputHost {
  // Hit tests read the live map, so a test that deletes a block acts as a remote patch; the
  // intents that matter to a test are logged, and the rest do nothing.
  const target = (point: Point) =>
    [...blocks].reverse().find(([, rect]) => containsPoint(rect, point));
  return {
    camera: () => state.camera,
    setCamera: (camera) => (state.camera = camera),
    zoomSmoothly: () => log.push("zoom"),
    viewport: () => ({ width: 800, height: 600 }),
    tool: () => "select",
    setTool: () => {},
    placed: () => {},
    target: (point) => target(point)?.[0],
    frameAt: () => undefined,
    holdsBlocks: () => false,
    handle: () => undefined,
    connectorAt: () => undefined,
    connectorSelection: () => [],
    selectConnectors: () => {},
    connectorsIn: () => [],
    endHandleAt: () => undefined,
    dotAt: () => undefined,
    connectorEnds: () => undefined,
    outlined: (id) => {
      const rect = blocks.get(id);
      return rect === undefined ? undefined : { kind: "note", ...rect };
    },
    previewReconnect: () => {},
    reconnect: () => {},
    selection: () => state.selection,
    selected: (id) => state.selection.includes(id),
    select: (ids) => {
      state.selection = ids;
      log.push(`select ${ids.join(",")}`);
    },
    showSelection: () => {},
    lockedBy: () => undefined,
    locked: () => false,
    moving: (ids) => ids.filter((id) => blocks.has(id)),
    rect: (id) => blocks.get(id),
    rules: (id) => blocks.has(id) ? NOTE_RULES : undefined,
    kindRules: () => NOTE_RULES,
    typeScale: () => undefined,
    candidates: () => [],
    snapTargets: () => new SnapTargets([]),
    gridSize: () => 0,
    preview: (positions) => {
      for (const [id, rect] of positions ?? []) log.push(`preview ${id}@${rect.x},${rect.y}`);
    },
    previewCopies: (positions) => {
      for (const [id, rect] of positions ?? []) log.push(`copy ${id}@${rect.x},${rect.y}`);
    },
    previewConnector: () => {},
    decorate: () => {},
    setCursor: () => {},
    commitMove: (moves) =>
      log.push(`move ${moves.map((move) => `${move.id}@${move.x},${move.y}`)}`),
    commitNudge: (moves) =>
      log.push(`nudge ${moves.map((move) => `${move.id}@${move.x},${move.y}`)}`),
    commitDuplicate: (ids, offset) =>
      log.push(`duplicate ${ids.join(",")} ${offset.x},${offset.y}`),
    commitReshape: () => log.push("reshape"),
    create: (kind, point) => log.push(`create ${kind} ${point.x},${point.y}`),
    connect: () => log.push("connect"),
    dropLine: () => log.push("drop"),
    quickCreate: () => log.push("quick"),
    edit: (id) => log.push(`edit ${id}`),
    contextMenu: (_screen, id) => log.push(`menu ${id ?? "board"}`),
    pointer: () => {},
    gesture: (kind) => state.gestures.push(kind),
  };
}

/**
 * Runs `run` with the listeners on a fake canvas driving the real gesture engine over two
 * cards, `a` at 0,0 and `b` at 300,0, each 100 square, the host's answers changed by
 * `overrides`. The listeners are removed afterwards, even when `run` throws, so no test leaves
 * a key listener on the page.
 */
function withListenedBoard(
  run: (board: ListenedBoard) => void,
  overrides: (log: string[]) => Partial<InputHost> = () => ({}),
): void {
  const blocks = new Map<string, Rect>([
    ["a", { x: 0, y: 0, w: 100, h: 100 }],
    ["b", { x: 300, y: 0, w: 100, h: 100 }],
  ]);
  const state: ListenedBoard["state"] = {
    camera: { x: 0, y: 0, zoom: 1 },
    selection: [],
    gestures: [],
  };
  const log: string[] = [];
  const canvas = new FakeBoardCanvas();
  const input = new SceneInput({ ...listenedHost(blocks, state, log), ...overrides(log) });
  const controller = new AbortController();
  listenToBoard(canvas, input, controller.signal);
  try {
    run({ canvas, input, blocks, state, log });
  } finally {
    controller.abort();
  }
}

/**
 * The intents in `log` that change the board or the selection, leaving out previews.
 */
const commits = (log: readonly string[]) => log.filter((line) => !line.startsWith("preview"));

/**
 * One call the listeners made on a recording input.
 */
interface InputCall {
  readonly name: string;
  readonly values: readonly unknown[];
}

/**
 * A stand-in for the gesture engine that records each call; `busy` is set by the test.
 */
function recordingInput(): {
  input: ListenedInput;
  calls: InputCall[];
  state: {
    busy: boolean;
    inking: boolean;
    pressures: number[];
    erasers: boolean[];
    released: string[];
  };
} {
  const calls: InputCall[] = [];
  const pressures: number[] = [];
  const state = {
    busy: false,
    inking: false,
    pressures,
    erasers: new Array<boolean>(),
    released: new Array<string>(),
  };
  // Each member records its name and arguments; the engine's answers are all false.
  const record = (name: string) => (...values: unknown[]) => {
    calls.push({ name, values });
    return false;
  };
  const input: ListenedInput = {
    get busy() {
      return state.busy;
    },
    get inking() {
      return state.inking;
    },
    inkSamples: record("inkSamples"),
    // The pressure is kept apart, so the calls each test reads stay as they were.
    setPressure: (pressure: number) => void state.pressures.push(pressure),
    cancel: record("cancel"),
    blurred: record("blurred"),
    // The keys let go are kept apart too: every keyup names one (#1398).
    releaseKey: (key: string) => void state.released.push(key),
    contextMenu: record("contextMenu"),
    doubleClick: record("doubleClick"),
    down: record("down"),
    endPinch: record("endPinch"),
    leave: record("leave"),
    move: record("move"),
    pinch: record("pinch"),
    setEraserEnd: (on: boolean) => void state.erasers.push(on),
    setModifiers: record("setModifiers"),
    setSpace: record("setSpace"),
    up: record("up"),
    wheel: record("wheel"),
    zoomBy: record("zoomBy"),
  };
  return { input, calls, state };
}

/**
 * Runs `run` with the listeners on a fake canvas feeding a recording input, and removes the
 * listeners afterwards, even when `run` throws.
 */
function withRecordedBoard(
  run: (
    canvas: FakeBoardCanvas,
    calls: InputCall[],
    state: { busy: boolean; erasers: boolean[]; released: string[] },
    controller: AbortController,
  ) => void,
): void {
  const canvas = new FakeBoardCanvas();
  const { input, calls, state } = recordingInput();
  const controller = new AbortController();
  listenToBoard(canvas, input, controller.signal);
  try {
    run(canvas, calls, state, controller);
  } finally {
    controller.abort();
  }
}

const callNames = (calls: readonly InputCall[]) => calls.map((call) => call.name);

Deno.test("board listeners: a pointer move reuses where the canvas sat, a press reads it again (#3212)", () => {
  withRecordedBoard((canvas, calls) => {
    let reads = 0;
    let box = { left: 10, top: 20 };
    canvas.getBoundingClientRect = () => {
      reads++;
      return box;
    };
    canvas.dispatchEvent(drag(60, 70));
    canvas.dispatchEvent(drag(61, 71));
    canvas.dispatchEvent(drag(62, 72));
    assertEquals(reads, 1);
    // The canvas moved between gestures: the press finds it, and the moves after it follow.
    box = { left: 30, top: 40 };
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(80, 90));
    assertEquals(reads, 2);
    assertEquals(calls[calls.length - 1]?.values[0], { x: 50, y: 50 });
  });
});

/**
 * Runs `run` with a ResizeObserver stand in that records what it watches, and the canvas class as
 * the page's Element, then puts both back.
 */
function withResizeObserver(run: (fire: () => void, disconnected: () => boolean) => void): void {
  let notify: () => void = () => {};
  let gone = false;
  class FakeObserver {
    constructor(callback: () => void) {
      notify = callback;
    }
    observe(): void {}
    disconnect(): void {
      gone = true;
    }
  }
  Reflect.set(globalThis, "ResizeObserver", FakeObserver);
  Reflect.set(globalThis, "Element", FakeBoardCanvas);
  try {
    run(() => notify(), () => gone);
  } finally {
    Reflect.deleteProperty(globalThis, "ResizeObserver");
    Reflect.deleteProperty(globalThis, "Element");
  }
}

Deno.test("board listeners: a layout change that moves the canvas is found by the next move (#3212)", () => {
  withResizeObserver((fire) => {
    withRecordedBoard((canvas, calls) => {
      let box = { left: 10, top: 20 };
      canvas.getBoundingClientRect = () => box;
      canvas.dispatchEvent(drag(60, 70));
      // A side panel opens: the canvas shifts right and the observer says so.
      box = { left: 310, top: 20 };
      fire();
      canvas.dispatchEvent(drag(360, 70));
      assertEquals(calls[calls.length - 1]?.values[0], { x: 50, y: 50 });
      // A layout transition that ends moves it too, with no size change to observe.
      box = { left: 10, top: 20 };
      globalThis.dispatchEvent(new Event("transitionend"));
      canvas.dispatchEvent(drag(60, 70));
      assertEquals(calls[calls.length - 1]?.values[0], { x: 50, y: 50 });
    });
  });
});

Deno.test("board listeners: aborting removes the page listeners and stops the observer (#3212)", () => {
  withResizeObserver((_fire, disconnected) => {
    let reads = 0;
    const canvas = new FakeBoardCanvas();
    canvas.getBoundingClientRect = () => {
      reads++;
      return canvas.box;
    };
    const { input } = recordingInput();
    const controller = new AbortController();
    listenToBoard(canvas, input, controller.signal);
    canvas.dispatchEvent(drag(60, 70));
    controller.abort();
    assertEquals(disconnected(), true);
    // The listener is gone: a page resize no longer touches the board's state.
    globalThis.dispatchEvent(new Event("resize"));
    assertEquals(reads, 1);
  });
});

/**
 * Whether the test's plain event carries the fields of a mouse event, as the listeners read them.
 */
function isMouseLike(event: Event): event is MouseEvent {
  return "clientX" in event && "clientY" in event;
}

Deno.test("board listeners: a page with no addEventListener still reads the canvas point (#3212)", () => {
  const kept = Reflect.get(globalThis, "addEventListener");
  Reflect.set(globalThis, "addEventListener", undefined);
  try {
    const at = placedAt(new FakeBoardCanvas(), new AbortController().signal);
    const event = drag(60, 70);
    assert(isMouseLike(event));
    assertEquals(at(event), { x: 50, y: 50 });
  } finally {
    Reflect.set(globalThis, "addEventListener", kept);
  }
});

Deno.test("board listeners: a press, drag and release reach the gestures at board points", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(press(60, 70, { shiftKey: true }));
    canvas.dispatchEvent(drag(80, 90));
    canvas.dispatchEvent(release(80, 90, { metaKey: true }));
    // Giving the capture back fires a lost capture, which leaves an idle engine alone.
    assertEquals(callNames(calls), ["down", "move", "up"]);
    // The canvas sits at 10,20 on the page, so page points are moved by that much.
    assertEquals(calls[0]?.values, [{ x: 50, y: 50 }, 0, {
      shift: true,
      alt: false,
      command: false,
    }, "mouse"]);
    assertEquals(calls[1]?.values[0], { x: 70, y: 70 });
    // The release names its button: only the gesture's own ends it (#470).
    assertEquals(calls[2]?.values, [
      { x: 70, y: 70 },
      { shift: false, alt: false, command: true },
      0,
    ]);
    assertEquals(canvas.captured.size, 0);
  });
});

Deno.test("board listeners: a second pen or mouse is ignored while the first one presses (fingers pinch)", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(press(10, 20, { pointerId: 1 }));
    canvas.dispatchEvent(press(500, 500, { pointerId: 2 }));
    canvas.dispatchEvent(drag(600, 600, { pointerId: 2 }));
    canvas.dispatchEvent(pointerEvent("pointercancel", { pointerId: 2 }));
    canvas.dispatchEvent(pointerEvent("lostpointercapture", { pointerId: 2 }));
    canvas.dispatchEvent(release(600, 600, { pointerId: 2 }));
    assertEquals(callNames(calls), ["down"]);
    assertEquals([...canvas.captured], [1]);
    // The first pointer still owns the gesture and ends it.
    canvas.dispatchEvent(release(10, 20, { pointerId: 1 }));
    assertEquals(callNames(calls).slice(0, 2), ["down", "up"]);
    // Once it is up, the other pointer is heard again.
    calls.length = 0;
    canvas.dispatchEvent(press(500, 500, { pointerId: 2 }));
    assertEquals(callNames(calls), ["down"]);
  });
});

Deno.test("board listeners: a move with no button down during a gesture stops it", () => {
  withRecordedBoard((canvas, calls, state) => {
    canvas.dispatchEvent(press(10, 20));
    state.busy = true;
    canvas.dispatchEvent(drag(30, 40, { buttons: 0 }));
    assertEquals(callNames(calls), ["down", "cancel", "move"]);
    // With no gesture under way a move without buttons is a plain hover.
    state.busy = false;
    calls.length = 0;
    canvas.dispatchEvent(drag(30, 40, { buttons: 0 }));
    assertEquals(callNames(calls), ["move"]);
  });
});

Deno.test("board listeners: the browser taking the pointer cancels instead of committing", () => {
  for (const type of ["pointercancel", "lostpointercapture"]) {
    withRecordedBoard((canvas, calls, state) => {
      canvas.dispatchEvent(press(10, 20));
      state.busy = true;
      canvas.dispatchEvent(pointerEvent(type));
      state.busy = false;
      assertEquals(callNames(calls), ["down", "cancel"], type);
      // The pointer is free again: a new press with another id is heard.
      canvas.dispatchEvent(press(10, 20, { pointerId: 9 }));
      assertEquals(callNames(calls), ["down", "cancel", "down"], type);
    });
  }
});

Deno.test("board listeners: the middle button never starts the browser's own scrolling", () => {
  withRecordedBoard((canvas, calls) => {
    const middle = press(10, 20, { button: 1, buttons: 4 });
    canvas.dispatchEvent(middle);
    assertEquals(middle.defaultPrevented, true);
    const left = press(10, 20, { pointerId: 2 });
    canvas.dispatchEvent(left);
    assertEquals(left.defaultPrevented, false);
    // A middle press by another pointer is still kept from scrolling, though it is ignored.
    const other = press(10, 20, { pointerId: 3, button: 1 });
    canvas.dispatchEvent(other);
    assertEquals(other.defaultPrevented, true);
    assertEquals(callNames(calls), ["down"]);
  });
});

Deno.test("board listeners: wheel events are kept from the page and read with their device", () => {
  withRecordedBoard((canvas, calls) => {
    // A Ctrl wheel notch at page point 110,220 with the legacy delta of a mouse.
    const wheel = pointerEvent("wheel", {
      clientX: 110,
      clientY: 220,
      deltaX: 1,
      deltaY: -120,
      deltaMode: 0,
      ctrlKey: true,
      wheelDeltaY: 120,
    });
    canvas.dispatchEvent(wheel);
    assertEquals(wheel.defaultPrevented, true);
    assertEquals(callNames(calls), ["wheel"]);
    assertEquals(calls[0]?.values, [{ x: 100, y: 200 }, {
      deltaX: 1,
      deltaY: -120,
      deltaMode: 0,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      time: wheel.timeStamp,
      wheelDeltaY: 120,
    }]);
  });
});

const gesture = (type: string, fields: Record<string, unknown> = {}) =>
  pointerEvent(type, { scale: 1, clientX: 110, clientY: 220, ...fields });

Deno.test("board listeners: a macOS pinch zooms about the gesture point by the scale change", () => {
  withListenedBoard(({ canvas, state }) => {
    const start = gesture("gesturestart");
    canvas.dispatchEvent(start);
    assertEquals(start.defaultPrevented, true);
    const change = gesture("gesturechange", { scale: 1.2 });
    canvas.dispatchEvent(change);
    assertEquals(change.defaultPrevented, true);
    assertAlmostEquals(state.camera.zoom, 1.2, 1e-9);
    // The point under the gesture (100,200 on the canvas) stays put.
    const anchor = screenToBoard(state.camera, { x: 100, y: 200 });
    assertAlmostEquals(anchor.x, 100, 1e-9);
    assertAlmostEquals(anchor.y, 200, 1e-9);
    // The next event is the step from 1.2 to 1.5, not from 1.
    canvas.dispatchEvent(gesture("gesturechange", { scale: 1.5 }));
    assertAlmostEquals(state.camera.zoom, 1.5, 1e-9);
    canvas.dispatchEvent(gesture("gestureend", { scale: 1.5 }));
  });
});

Deno.test("board listeners: hostile gesture scales never blank, fling or break the view", () => {
  withListenedBoard(({ canvas, state }) => {
    canvas.dispatchEvent(gesture("gesturestart"));
    for (const scale of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2", null, undefined]) {
      canvas.dispatchEvent(gesture("gesturechange", { scale }));
      assertEquals(state.camera, { x: 0, y: 0, zoom: 1 }, String(scale));
    }
    // A very large scale is one clamped step.
    canvas.dispatchEvent(gesture("gesturechange", { scale: 1e300 }));
    assertAlmostEquals(state.camera.zoom, MAX_PINCH_ZOOM_PER_EVENT, 1e-9);
    // A hostile point moves nothing.
    canvas.dispatchEvent(gesture("gesturechange", { scale: 1e300, clientX: Number.NaN }));
    assert([state.camera.x, state.camera.y, state.camera.zoom].every(Number.isFinite));
  });
});

Deno.test("board listeners: a Ctrl wheel during a macOS pinch does not zoom twice", () => {
  withListenedBoard(({ canvas, state, log }) => {
    canvas.dispatchEvent(gesture("gesturestart"));
    canvas.dispatchEvent(gesture("gesturechange", { scale: 1.1 }));
    const during = state.camera;
    const wheel = pointerEvent("wheel", { deltaX: 0, deltaY: -5.5, deltaMode: 0, ctrlKey: true });
    canvas.dispatchEvent(wheel);
    assertEquals(wheel.defaultPrevented, true);
    assertEquals(state.camera, during);
    assertEquals(log, []);
    // After the pinch ends the Ctrl wheel zooms as before.
    canvas.dispatchEvent(gesture("gestureend"));
    canvas.dispatchEvent(
      pointerEvent("wheel", { deltaX: 0, deltaY: -5.5, deltaMode: 0, ctrlKey: true }),
    );
    assert(state.camera.zoom > during.zoom);
  });
});

Deno.test("board listeners: blur cancels a macOS pinch and a change without a start is read", () => {
  withListenedBoard(({ canvas, state }) => {
    canvas.dispatchEvent(gesture("gesturestart"));
    canvas.dispatchEvent(gesture("gesturechange", { scale: 1.5 }));
    dispatchEvent(new Event("blur"));
    const zoom = state.camera.zoom;
    // The wheel is live again once the window lost focus.
    canvas.dispatchEvent(
      pointerEvent("wheel", { deltaX: 0, deltaY: -5.5, deltaMode: 0, ctrlKey: true }),
    );
    assert(state.camera.zoom > zoom);
    // A change with no start begins from scale 1.
    state.camera = { x: 0, y: 0, zoom: 1 };
    canvas.dispatchEvent(gesture("gesturechange", { scale: 2 }));
    assertAlmostEquals(state.camera.zoom, MAX_PINCH_ZOOM_PER_EVENT, 1e-9);
  });
});

Deno.test("board listeners: a gesture event without a scale or point is ignored", () => {
  withListenedBoard(({ canvas, state }) => {
    canvas.dispatchEvent(new Event("gesturechange", { cancelable: true }));
    assertEquals(state.camera, { x: 0, y: 0, zoom: 1 });
  });
});

Deno.test("board listeners: a legacy wheel delta that is not a finite number is left out", () => {
  const hostile = [Number.NaN, Number.POSITIVE_INFINITY, "120", null, {}, 10n, undefined];
  withRecordedBoard((canvas, calls) => {
    for (const wheelDeltaY of hostile) {
      calls.length = 0;
      canvas.dispatchEvent(pointerEvent("wheel", { deltaY: 3, deltaMode: 1, wheelDeltaY }));
      const read: unknown = calls[0]?.values[1];
      assert(typeof read === "object" && read !== null);
      assertEquals(Object.hasOwn(read, "wheelDeltaY"), false, typeof wheelDeltaY);
      assertEquals(Reflect.get(read, "deltaY"), 3);
    }
  });
});

/**
 * Runs `run` with an element drawn over a listened board (an edit) handing its wheel and middle
 * button to the board's gestures, and removes every listener afterwards.
 */
function withSurface(
  run: (surface: FakeElementEvents, board: ListenedBoard) => void,
): void {
  withListenedBoard((board) => {
    const surface = new FakeElementEvents();
    const controller = new AbortController();
    listenToSurfaceElement(
      surface,
      board.canvas,
      board.input,
      controller.signal,
    );
    try {
      run(surface, board);
    } finally {
      controller.abort();
    }
  });
}

Deno.test("surface listeners: the wheel over an edit is read as over the canvas", () => {
  withSurface((surface, { canvas, state }) => {
    // A mouse notch at a page zoom the browser scales: a fractional delta that only the legacy
    // field marks as a notch. Over the canvas and over the edit it zooms the same.
    const notch = { clientX: 110, clientY: 220, deltaY: 66.6667, deltaMode: 0, wheelDeltaY: -120 };
    canvas.dispatchEvent(pointerEvent("wheel", notch));
    const overCanvas = state.camera;
    state.camera = { x: 0, y: 0, zoom: 1 };
    const wheel = pointerEvent("wheel", notch);
    surface.dispatchEvent(wheel);
    assertEquals(wheel.defaultPrevented, true);
    assertEquals(state.camera, overCanvas);
    assertEquals(state.camera.x, 0, "a notch eases the zoom rather than panning");
  });
});

Deno.test("surface listeners: a middle button drag over an edit pans the board", () => {
  withSurface((surface, { canvas, state, log }) => {
    const middle = press(60, 70, { button: 1, buttons: 4 });
    surface.dispatchEvent(middle);
    // Kept from the browser's scrolling and from moving the keyboard off the edit.
    assertEquals(middle.defaultPrevented, true);
    assertEquals([...canvas.captured], [1]);
    // The canvas holds the pointer, so the rest of the drag reaches it.
    canvas.dispatchEvent(drag(160, 120, { buttons: 4 }));
    canvas.dispatchEvent(release(160, 120, { button: 1 }));
    assertEquals(state.camera, { x: -100, y: -50, zoom: 1 });
    assertEquals(commits(log), []);
    assertEquals(canvas.captured.size, 0);
  });
});

Deno.test("surface listeners: the main and right buttons over an edit are the edit's", () => {
  withSurface((surface, { canvas, log }) => {
    for (const button of [0, 2]) {
      const pressed = press(60, 70, { button, buttons: button === 0 ? 1 : 2 });
      surface.dispatchEvent(pressed);
      assertEquals(pressed.defaultPrevented, false, `button ${button}`);
    }
    assertEquals(canvas.captured.size, 0);
    assertEquals(log, []);
  });
});

Deno.test("surface listeners: hostile wheel and press fields move nothing out of place", () => {
  withSurface((surface, { canvas, state }) => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -Number.MAX_VALUE]) {
      surface.dispatchEvent(pointerEvent("wheel", { clientX: value, clientY: 5, deltaY: value }));
      surface.dispatchEvent(press(value, value, { button: 1, buttons: 4 }));
      canvas.dispatchEvent(release(value, value, { button: 1 }));
    }
    assertEquals([state.camera.x, state.camera.y, state.camera.zoom].every(Number.isFinite), true);
  });
});

Deno.test("surface listeners: nothing is heard once the edit leaves", () => {
  withListenedBoard(({ canvas, input, state }) => {
    const surface = new FakeElementEvents();
    const controller = new AbortController();
    listenToSurfaceElement(
      surface,
      canvas,
      input,
      controller.signal,
    );
    controller.abort();
    surface.dispatchEvent(pointerEvent("wheel", { deltaY: 100, deltaMode: 0 }));
    surface.dispatchEvent(press(60, 70, { button: 1, buttons: 4 }));
    assertEquals(state.camera, { x: 0, y: 0, zoom: 1 });
    assertEquals(canvas.captured.size, 0);
  });
});

Deno.test("board listeners: double clicks, menus and leaving reach the gestures", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(pointerEvent("dblclick", { clientX: 15, clientY: 25 }));
    const menu = pointerEvent("contextmenu", { clientX: 15, clientY: 25 });
    canvas.dispatchEvent(menu);
    canvas.dispatchEvent(pointerEvent("pointerleave"));
    assertEquals(callNames(calls), ["doubleClick", "contextMenu", "leave"]);
    assertEquals(calls[0]?.values, [{ x: 5, y: 5 }]);
    assertEquals(menu.defaultPrevented, true, "the browser's own menu never opens");
  });
});

Deno.test("board listeners: Alt let go after Alt+A is kept from the menu bar, as a lone Alt is (#1307)", () => {
  withHtmlElement(() => {
    withRecordedBoard(() => {
      dispatchEvent(keyEvent("keydown", { key: "Alt", code: "AltLeft", altKey: true }));
      dispatchEvent(keyEvent("keydown", { key: "a", code: "KeyA", altKey: true }));
      dispatchEvent(keyEvent("keyup", { key: "a", code: "KeyA", altKey: true }));
      const alt = keyEvent("keyup", { key: "Alt", code: "AltLeft" });
      dispatchEvent(alt);
      assertEquals(alt.defaultPrevented, true, "the window's menu bar never takes the keyboard");
      // Alt let go with Shift still held (Alt+Shift+H) is no lone Alt, as Windows reads it.
      const shifted = keyEvent("keyup", { key: "Alt", code: "AltLeft", shiftKey: true });
      dispatchEvent(shifted);
      assertEquals(shifted.defaultPrevented, false);
      // In a field, Alt is the field's.
      const typed = keyEvent("keyup", { key: "Alt", code: "AltLeft" }, element("INPUT"));
      dispatchEvent(typed);
      assertEquals(typed.defaultPrevented, false);
    });
  });
});

Deno.test("board listeners: Space, the modifiers and losing focus come from the page", () => {
  withRecordedBoard((_canvas, calls) => {
    const space = keyEvent("keydown", { code: "Space" });
    dispatchEvent(space);
    assertEquals(space.defaultPrevented, true, "Space never scrolls the page");
    // A held key repeats; Space is pressed once.
    const repeated = keyEvent("keydown", { code: "Space", repeat: true });
    dispatchEvent(repeated);
    assertEquals(repeated.defaultPrevented, true);
    dispatchEvent(keyEvent("keydown", { code: "ShiftLeft", shiftKey: true }));
    dispatchEvent(keyEvent("keyup", { code: "ShiftLeft" }));
    dispatchEvent(keyEvent("keyup", { code: "Space" }));
    dispatchEvent(new Event("blur"));
    assertEquals(callNames(calls), [
      "setSpace",
      "setModifiers",
      "setModifiers",
      "setSpace",
      "blurred",
      "setSpace",
    ]);
    assertEquals(calls[0]?.values, [true]);
    assertEquals(calls[1]?.values, [{ shift: true, alt: false, command: false }]);
    assertEquals(calls[2]?.values, [{ shift: false, alt: false, command: false }]);
    assertEquals(calls[3]?.values, [false]);
    assertEquals(calls[5]?.values, [false], "focus lost lets Space go");
  });
});

Deno.test("board listeners: keys typed in a field or pressed on a button stay there", () => {
  withHtmlElement(() => {
    withRecordedBoard((_canvas, calls) => {
      for (const tag of ["INPUT", "TEXTAREA", "BUTTON"]) {
        const space = keyEvent("keydown", { code: "Space" }, element(tag));
        dispatchEvent(space);
        assertEquals(space.defaultPrevented, false, `${tag} gets its space`);
        dispatchEvent(keyEvent("keydown", { code: "KeyA", shiftKey: true }, element(tag)));
      }
      assertEquals(calls, []);
      // Letting Space go in a field still lets it go on the board, so it never sticks.
      dispatchEvent(keyEvent("keyup", { code: "Space" }, element("INPUT")));
      assertEquals(callNames(calls), ["setSpace"]);
    });
  });
});

Deno.test("board listeners: nothing is heard once the board is closed", () => {
  withRecordedBoard((canvas, calls, _state, controller) => {
    controller.abort();
    canvas.dispatchEvent(press(10, 20));
    canvas.dispatchEvent(drag(30, 40));
    canvas.dispatchEvent(release(30, 40));
    canvas.dispatchEvent(pointerEvent("wheel", { deltaY: 10 }));
    canvas.dispatchEvent(pointerEvent("dblclick"));
    canvas.dispatchEvent(pointerEvent("contextmenu"));
    dispatchEvent(keyEvent("keydown", { code: "Space" }));
    dispatchEvent(new Event("blur"));
    assertEquals(calls, []);
    assertEquals(canvas.captured.size, 0);
  });
});

Deno.test("board listeners: closing one board leaves the keys to the board still open", () => {
  withRecordedBoard((_first, firstCalls, _firstState, firstController) => {
    withRecordedBoard((_second, secondCalls) => {
      firstController.abort();
      dispatchEvent(keyEvent("keydown", { code: "Space" }));
      assertEquals(firstCalls, []);
      assertEquals(callNames(secondCalls), ["setSpace"]);
    });
  });
});

Deno.test("board path: a card dragged and released outside the board lands", () => {
  withListenedBoard(({ canvas, log, blocks }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(110, 70));
    // The pointer leaves the board mid-drag and is let go far outside it; the capture
    // taken on the press still brings the release to the board.
    canvas.dispatchEvent(pointerEvent("pointerleave"));
    canvas.dispatchEvent(drag(2_000, 70));
    canvas.dispatchEvent(release(2_000, 70));
    assertEquals(commits(log), ["select a", "move a@1940,0"]);
    assertEquals(blocks.get("a")?.x, 0, "the board changes only when the app applies it");
    assertEquals(canvas.captured.size, 0);
  });
});

Deno.test("board path: switching windows mid-drag commits nothing, even on a late release", () => {
  withListenedBoard(({ canvas, log, input }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(160, 70));
    dispatchEvent(new Event("blur"));
    assertEquals(input.busy, false);
    canvas.dispatchEvent(release(160, 70));
    assertEquals(commits(log), ["select a"]);
  });
});

Deno.test("board listeners: every key let go is named to the gestures, by its code or its key", () => {
  withRecordedBoard((_canvas, calls, state) => {
    const released = state.released;
    dispatchEvent(keyEvent("keyup", { code: "ArrowRight", key: "ArrowRight" }));
    // No code (a synthetic event, an old webview): the key's name stands in for it.
    dispatchEvent(keyEvent("keyup", { code: "", key: "ArrowLeft" }));
    // A key let go in a field still lands a held nudge: the release is the key's, wherever it is.
    dispatchEvent(keyEvent("keyup", { code: "ArrowDown", key: "ArrowDown" }, element("INPUT")));
    // A key with no name at all is named as nothing, and never throws.
    dispatchEvent(keyEvent("keyup", { code: "", key: 42 }));
    assertEquals(released, ["ArrowRight", "ArrowLeft", "ArrowDown", ""]);
    assertEquals(callNames(calls), [
      "setModifiers",
      "setModifiers",
      "setModifiers",
      "setModifiers",
    ]);
  });
});

Deno.test("board path: a held arrow nudge lands once when its key comes up, and on a blur", () => {
  withListenedBoard(({ log, input, state }) => {
    state.selection = ["a"];
    input.nudge(() => ["a"], 1, 0, "ArrowRight", false);
    for (let repeat = 0; repeat < 4; repeat++) input.nudge(() => ["a"], 1, 0, "ArrowRight", true);
    assertEquals(commits(log), [], "nothing sent while the key is down");
    assertEquals(log.at(-1), "preview a@5,0", "shown five units on");
    dispatchEvent(keyEvent("keyup", { code: "ArrowRight", key: "ArrowRight" }));
    assertEquals(commits(log), ["nudge a@5,0"]);
    assertEquals(input.nudging, false);
    // Held again, then the window loses focus: it lands where it showed, its release never heard.
    input.nudge(() => ["a"], 0, 10, "ArrowDown", false);
    dispatchEvent(new Event("blur"));
    assertEquals(commits(log), ["nudge a@5,0", "nudge a@0,10"]);
    // The release after the blur, and a second blur, send nothing more.
    dispatchEvent(keyEvent("keyup", { code: "ArrowDown", key: "ArrowDown" }));
    dispatchEvent(new Event("blur"));
    assertEquals(commits(log), ["nudge a@5,0", "nudge a@0,10"]);
  });
});

Deno.test("board path: a press on the board lands a held nudge before it does anything", () => {
  withListenedBoard(({ canvas, log, input, state }) => {
    state.selection = ["a"];
    input.nudge(() => ["a"], 10, 0, "ArrowRight", false);
    canvas.dispatchEvent(press(350, 50));
    assertEquals(commits(log).slice(0, 1), ["nudge a@10,0"]);
    assertEquals(input.nudging, false);
    canvas.dispatchEvent(release(350, 50));
    dispatchEvent(keyEvent("keyup", { code: "ArrowRight", key: "ArrowRight" }));
    assertEquals(commits(log).filter((line) => line.startsWith("nudge")).length, 1);
  });
});

Deno.test("board path: a lost release stops the drag on the next move, honestly", () => {
  withListenedBoard(({ canvas, log, input }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(160, 70));
    canvas.dispatchEvent(drag(170, 70, { buttons: 0 }));
    assertEquals(input.busy, false);
    canvas.dispatchEvent(release(170, 70));
    assertEquals(commits(log), ["select a"]);
  });
});

Deno.test("board path: Shift pressed and let go mid-drag locks and frees the axis at once", () => {
  withListenedBoard(({ canvas, log }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(110, 80));
    log.length = 0;
    // Shift held without moving the pointer: the drag keeps to the longer axis at once.
    dispatchEvent(keyEvent("keydown", { code: "ShiftLeft", shiftKey: true }));
    assertEquals(log, ["preview a@50,0"]);
    dispatchEvent(keyEvent("keyup", { code: "ShiftLeft" }));
    assertEquals(log, ["preview a@50,0", "preview a@50,10"]);
    canvas.dispatchEvent(release(110, 80));
    assertEquals(commits(log), ["move a@50,10"]);
  });
});

Deno.test("board path: a card removed by someone else mid-drag is left out of the drop", () => {
  withListenedBoard(({ canvas, log, blocks, state }) => {
    state.selection = ["a", "b"];
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(90, 70));
    // A patch from the core removes b while it is being dragged.
    blocks.delete("b");
    canvas.dispatchEvent(drag(100, 70));
    canvas.dispatchEvent(release(100, 70));
    assertEquals(commits(log), ["move a@40,0"]);
    // Every dragged card removed: nothing is committed and nothing throws.
    log.length = 0;
    state.selection = ["a"];
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(90, 70));
    blocks.delete("a");
    canvas.dispatchEvent(release(90, 70));
    assertEquals(commits(log), []);
  });
});

Deno.test("board path: a click without a drag selects, and on the board clears", () => {
  withListenedBoard(({ canvas, log, state }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(release(60, 70));
    assertEquals(state.selection, ["a"]);
    // A press that wobbles under the drag threshold and back is still a click.
    canvas.dispatchEvent(press(500, 500));
    canvas.dispatchEvent(drag(501, 501));
    canvas.dispatchEvent(drag(500, 500));
    canvas.dispatchEvent(release(500, 500));
    assertEquals(commits(log), ["select a", "select "]);
  });
});

Deno.test("board path: a right drag pans and opens no menu; a right click opens one", () => {
  withListenedBoard(({ canvas, log, state }) => {
    canvas.dispatchEvent(press(60, 70, { button: 2, buttons: 2 }));
    canvas.dispatchEvent(drag(160, 70, { buttons: 2 }));
    canvas.dispatchEvent(release(160, 70));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 160, clientY: 70 }));
    assertEquals(state.camera, { x: -100, y: 0, zoom: 1 });
    assertEquals(commits(log), []);
    canvas.dispatchEvent(press(160, 70, { button: 2, buttons: 2 }));
    canvas.dispatchEvent(release(160, 70));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 160, clientY: 70 }));
    assertEquals(commits(log), ["menu a"]);
  });
});

Deno.test("board path: a double click edits the card under it and adds nothing on the board", () => {
  withListenedBoard(({ canvas, log }) => {
    // The browser sends a double click after two clicks.
    for (const clientX of [60, 260]) {
      for (let click = 0; click < 2; click++) {
        canvas.dispatchEvent(press(clientX, 70));
        canvas.dispatchEvent(release(clientX, 70));
      }
      canvas.dispatchEvent(pointerEvent("dblclick", { clientX, clientY: 70 }));
    }
    assertEquals(commits(log).filter((line) => !line.startsWith("select")), [
      "edit a",
      "edit a",
    ]);
  });
});

Deno.test("board path: Space pressed mid-drag does not turn the drag into a pan", () => {
  withListenedBoard(({ canvas, log, state }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(80, 70));
    dispatchEvent(keyEvent("keydown", { code: "Space" }));
    canvas.dispatchEvent(drag(90, 70));
    canvas.dispatchEvent(release(90, 70));
    dispatchEvent(keyEvent("keyup", { code: "Space" }));
    assertEquals(state.camera, { x: 0, y: 0, zoom: 1 });
    assertEquals(commits(log), ["select a", "move a@30,0"]);
  });
});

// Regression, now fixed: the "pointerdown" listener in listenToPointer (packages/canvas/src/sceneListeners.ts:77)
// forwards a second press of the pointer that already owns a gesture straight to
// SceneInput.down, which ignores any press while a gesture is under way
// (packages/canvas/src/sceneInput.ts:364). A second "pointerdown" from the same pointer
// with no "pointerup" between means the browser lost the release (chorded buttons arrive as
// "pointermove", never as another "pointerdown"), which the "pointermove" listener at :88
// treats as a gesture to stop honestly. Here the stale drag is kept instead: the new press
// is swallowed and its release commits the old drag. Reproduction: press card a at 60,70,
// drag to 160,70, lose the release, then press and release on card b at 360,70. The app is
// asked to "move a@100,0" for a drag the person ended earlier, and b is never selected.
Deno.test(
  "board path: a second press of the same pointer stops the drag whose release was lost",
  {},
  () => {
    withListenedBoard(({ canvas, log }) => {
      canvas.dispatchEvent(press(60, 70));
      canvas.dispatchEvent(drag(160, 70));
      canvas.dispatchEvent(press(360, 70));
      canvas.dispatchEvent(release(360, 70));
      assertEquals(commits(log), ["select a", "select b"]);
    });
  },
);

// Regression, now fixed: the "blur" listener in listenToKeys (packages/canvas/src/sceneListeners.ts:133)
// cancels the gesture but cannot reset listenToPointer's `active` pointer id (:75), which is
// private to that function. Every event from any other pointer id is then dropped by
// `other(event)` (:76) until the old pointer sends an up, a cancel or a lost capture. A touch
// contact gets a new id each time, so when a window switch ends a touch drag without the
// browser sending "pointercancel", the board ignores every later touch, pen and mouse event,
// hover included. Reproduction: press with pointerId 5, blur the window, then press with
// pointerId 6 and hover with pointerId 1: neither reaches SceneInput.
Deno.test(
  "board listeners: losing focus mid-press frees the pointer for the next one",
  {},
  () => {
    withRecordedBoard((canvas, calls) => {
      canvas.dispatchEvent(press(10, 20, { pointerId: 5 }));
      dispatchEvent(new Event("blur"));
      calls.length = 0;
      canvas.dispatchEvent(press(30, 40, { pointerId: 6 }));
      canvas.dispatchEvent(release(30, 40, { pointerId: 6 }));
      canvas.dispatchEvent(drag(50, 60, { pointerId: 1, buttons: 0 }));
      assertEquals(callNames(calls), ["down", "up", "move"]);
    });
  },
);

Deno.test("board path: the app hears a gesture end however the browser ends it", () => {
  // Each way a drag can end without a release, and the release itself.
  const endings: readonly { name: string; end: (canvas: FakeBoardCanvas) => void }[] = [
    { name: "release", end: (canvas) => canvas.dispatchEvent(release(160, 70)) },
    { name: "pointercancel", end: (canvas) => canvas.dispatchEvent(pointerEvent("pointercancel")) },
    {
      name: "lostpointercapture",
      end: (canvas) => canvas.dispatchEvent(pointerEvent("lostpointercapture")),
    },
    { name: "blur", end: () => dispatchEvent(new Event("blur")) },
    {
      name: "no button held",
      end: (canvas) => canvas.dispatchEvent(drag(170, 70, { buttons: 0 })),
    },
  ];
  for (const { name, end } of endings) {
    withListenedBoard(({ canvas, state }) => {
      canvas.dispatchEvent(press(60, 70));
      canvas.dispatchEvent(drag(160, 70));
      assertEquals<unknown[]>(state.gestures, ["move"], name);
      end(canvas);
      assertEquals<unknown[]>(state.gestures, ["move", null], name);
      // A release after the gesture ended tells nothing more.
      canvas.dispatchEvent(release(160, 70));
      assertEquals(state.gestures.length, 2, name);
    });
  }
});

Deno.test("board path: a right press and release mid-drag neither ends the drag nor opens a menu (#470)", () => {
  withListenedBoard(({ canvas, log, state }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(160, 70));
    // All mouse buttons share one pointer: the right button goes down and up mid-drag.
    canvas.dispatchEvent(press(160, 70, { button: 2, buttons: 3 }));
    canvas.dispatchEvent(release(160, 70, { button: 2, buttons: 1 }));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 160, clientY: 70, button: 2 }));
    assertEquals<unknown[]>(state.gestures, ["move"], "the drag goes on");
    canvas.dispatchEvent(drag(170, 70));
    canvas.dispatchEvent(release(170, 70));
    assertEquals(commits(log), ["select a", "move a@110,0"]);
    assertEquals<unknown[]>(state.gestures, ["move", null]);
  });
});

/**
 * One gesture of the left button for the second button tests: what the host answers for it,
 * where it presses and is dragged to and released (page points), the gesture the app hears
 * and what it commits, once.
 */
interface LeftGesture {
  readonly name: string;
  readonly host: (log: string[]) => Partial<InputHost>;
  readonly selection: readonly string[];
  readonly from: readonly [number, number];
  readonly through: readonly [number, number];
  readonly to: readonly [number, number];
  readonly kind: SceneGesture;
  readonly commits: readonly string[];
}

/**
 * A drag of card a, a resize of it by its bottom right handle, a marquee on the empty board and
 * a connector drawn from a to b.
 */
const LEFT_GESTURES: readonly LeftGesture[] = [
  {
    name: "drag",
    host: () => ({}),
    selection: [],
    from: [60, 70],
    through: [160, 70],
    to: [170, 70],
    kind: "move",
    commits: ["select a", "move a@110,0"],
  },
  {
    name: "resize",
    host: () => ({
      handle: (point: Point) =>
        Math.abs(point.x - 100) < 8 && Math.abs(point.y - 100) < 8 ? "se" : undefined,
    }),
    selection: ["a"],
    from: [110, 120],
    through: [150, 160],
    to: [160, 170],
    kind: "resize",
    commits: ["reshape"],
  },
  {
    name: "marquee",
    host: () => ({}),
    selection: [],
    from: [210, 270],
    through: [260, 320],
    to: [270, 330],
    kind: "marquee",
    commits: ["select "],
  },
  {
    name: "connector",
    host: () => ({ tool: () => "connect" }),
    selection: [],
    from: [60, 70],
    through: [300, 70],
    to: [360, 70],
    kind: "connect",
    commits: ["connect"],
  },
];

/**
 * The events a second button sends mid-gesture: as a press and a release of its own (as the
 * issue saw them), or as moves with the button that changed (chorded buttons, as browsers send
 * them by the Pointer Events rules), each followed by the menu event a right release brings.
 */
function secondButton(
  canvas: FakeBoardCanvas,
  at: readonly [number, number],
  button: 1 | 2,
  chorded: boolean,
): void {
  const [clientX, clientY] = at;
  const held = 1 | (button === 2 ? 2 : 4);
  canvas.dispatchEvent(
    chorded
      ? drag(clientX, clientY, { button, buttons: held })
      : press(clientX, clientY, { button, buttons: held }),
  );
  canvas.dispatchEvent(
    chorded
      ? drag(clientX, clientY, { button, buttons: 1 })
      : release(clientX, clientY, { button, buttons: 1 }),
  );
  canvas.dispatchEvent(pointerEvent("contextmenu", { clientX, clientY, button }));
}

Deno.test("board path: middle and right presses mid-gesture change nothing; the left release commits once (#470)", () => {
  for (const gesture of LEFT_GESTURES) {
    for (const button of [1, 2] as const) {
      for (const chorded of [false, true]) {
        const name = `${gesture.name}, button ${button}, ${chorded ? "chorded" : "pressed"}`;
        withListenedBoard(({ canvas, log, state }) => {
          state.selection = gesture.selection;
          canvas.dispatchEvent(press(...gesture.from));
          canvas.dispatchEvent(drag(...gesture.through));
          secondButton(canvas, gesture.through, button, chorded);
          assertEquals<unknown[]>(state.gestures, [gesture.kind], `${name}: the gesture goes on`);
          assertEquals(state.camera, { x: 0, y: 0, zoom: 1 }, `${name}: nothing panned`);
          canvas.dispatchEvent(drag(...gesture.to));
          canvas.dispatchEvent(release(...gesture.to));
          assertEquals(commits(log), [...gesture.commits], name);
          assertEquals<unknown[]>(state.gestures, [gesture.kind, null], name);
          // The right press that interrupted the gesture opens no menu, however late its
          // menu event comes.
          const [clientX, clientY] = gesture.to;
          if (button === 2) canvas.dispatchEvent(pointerEvent("contextmenu", { clientX, clientY }));
          assertEquals(commits(log), [...gesture.commits], `${name}: no menu`);
          assertEquals(canvas.captured.size, 0, `${name}: the pointer is let go`);
        }, gesture.host);
      }
    }
  }
});

Deno.test("board path: the left button let go while the right is held commits at once, and no menu follows (#470)", () => {
  for (const gesture of LEFT_GESTURES) {
    withListenedBoard(({ canvas, log, state }) => {
      state.selection = gesture.selection;
      canvas.dispatchEvent(press(...gesture.from));
      canvas.dispatchEvent(drag(...gesture.through));
      const [x, y] = gesture.to;
      canvas.dispatchEvent(drag(x, y, { button: 2, buttons: 3 }));
      // The left button comes up first: browsers send it as a move, the right still held.
      canvas.dispatchEvent(drag(x, y, { button: 0, buttons: 2 }));
      assertEquals(commits(log), [...gesture.commits], gesture.name);
      assertEquals<unknown[]>(state.gestures, [gesture.kind, null], gesture.name);
      canvas.dispatchEvent(release(x, y, { button: 2, buttons: 0 }));
      canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: x, clientY: y }));
      assertEquals(commits(log), [...gesture.commits], `${gesture.name}: once, with no menu`);
      // The next right click is a right click again.
      canvas.dispatchEvent(press(500, 500, { button: 2, buttons: 2 }));
      canvas.dispatchEvent(release(500, 500, { button: 2 }));
      canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 500, clientY: 500 }));
      assertEquals(commits(log), [...gesture.commits, "menu board"], gesture.name);
    }, gesture.host);
  }
});

/**
 * The ways a gesture ends before its button comes up: undo or Escape (a cancel from the app's
 * keys), the browser taking the pointer and the window losing focus.
 */
const EARLY_ENDINGS: readonly {
  readonly name: string;
  readonly end: (canvas: FakeBoardCanvas, input: SceneInput) => void;
}[] = [
  { name: "undo", end: (_canvas, input) => void input.cancel() },
  { name: "pointercancel", end: (canvas) => canvas.dispatchEvent(pointerEvent("pointercancel")) },
  { name: "blur", end: () => dispatchEvent(new Event("blur")) },
];

Deno.test("board path: a gesture ended mid-chord by undo, a lost pointer or a blur opens no menu (#470)", () => {
  for (const { name, end } of EARLY_ENDINGS) {
    withListenedBoard(({ canvas, log, input, state }) => {
      canvas.dispatchEvent(press(60, 70));
      canvas.dispatchEvent(drag(160, 70));
      canvas.dispatchEvent(press(160, 70, { button: 2, buttons: 3 }));
      end(canvas, input);
      assertEquals<unknown[]>(state.gestures, ["move", null], name);
      canvas.dispatchEvent(release(160, 70, { button: 2, buttons: 1 }));
      canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 160, clientY: 70 }));
      canvas.dispatchEvent(release(160, 70));
      assertEquals(commits(log), ["select a"], `${name}: nothing moved and no menu`);
    });
  }
});

Deno.test("board path: a press of another button once the gesture's own is no longer held stops it (#470)", () => {
  withListenedBoard(({ canvas, log }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(160, 70));
    // The left release was lost: the right press holds only the right button.
    canvas.dispatchEvent(press(260, 270, { button: 2, buttons: 2 }));
    canvas.dispatchEvent(release(260, 270, { button: 2 }));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 260, clientY: 270 }));
    assertEquals(commits(log), ["select a", "menu board"]);
  });
  withListenedBoard(({ canvas, log, state }) => {
    canvas.dispatchEvent(press(60, 70));
    canvas.dispatchEvent(drag(160, 70));
    // The last button up is the right one, with the left's release never seen.
    canvas.dispatchEvent(drag(160, 70, { button: 2, buttons: 3 }));
    canvas.dispatchEvent(release(160, 70, { button: 2, buttons: 0 }));
    assertEquals(commits(log), ["select a"], "nothing is committed for a lost release");
    assertEquals<unknown[]>(state.gestures, ["move", null]);
  });
});

Deno.test("board listeners: another button of the gesture's pointer is heard but never ends it (#470)", () => {
  withRecordedBoard((canvas, calls, state) => {
    canvas.dispatchEvent(press(10, 20));
    state.busy = true;
    calls.length = 0;
    canvas.dispatchEvent(press(10, 20, { button: 2, buttons: 3 }));
    canvas.dispatchEvent(release(10, 20, { button: 2, buttons: 1 }));
    canvas.dispatchEvent(press(10, 20, { button: 1, buttons: 5 }));
    canvas.dispatchEvent(release(10, 20, { button: 1, buttons: 1 }));
    assertEquals(callNames(calls), ["down", "down"], "no cancel and no release");
    assertEquals(calls[0]?.values[1], 2);
    assertEquals([...canvas.captured], [1], "the pointer stays captured");
    // The gesture's own release ends it (the stand in stays busy, so the lost capture that
    // follows is heard as a cancel).
    canvas.dispatchEvent(release(10, 20));
    assertEquals(callNames(calls).slice(0, 3), ["down", "down", "up"]);
    assertEquals(calls[2]?.values[2], 0);
  });
});

Deno.test("button bits: each button's bit, and nothing for any other value", () => {
  assertEquals([0, 1, 2, 3, 4, 5].map(buttonBit), [1, 4, 2, 8, 16, 32]);
  for (const value of [-1, 6, 0.5, ...NUMERIC_EDGES.filter((edge) => !Number.isInteger(edge))]) {
    assertEquals(buttonBit(value), 0, `${value}`);
  }
  assert(holdsButton(3, 0) && holdsButton(3, 2) && !holdsButton(3, 1));
  assert(holdsButton(4, 1) && !holdsButton(0, 0));
  for (const edge of [NaN, Infinity, -Infinity, 0.5]) {
    assert(!holdsButton(edge, 0), `buttons ${edge}`);
    assert(!holdsButton(1, edge), `button ${edge}`);
  }
});

/**
 * A finger's pointer event of `type` at a page point, with its own id and the time it came at;
 * a plain Event's `timeStamp` is a getter, so it is defined on the event.
 */
function finger(type: string, clientX: number, clientY: number, pointerId: number, time = 0) {
  const buttons = type === "pointerup" || type === "pointercancel" ? 0 : 1;
  const event = pointerEvent(type, {
    clientX,
    clientY,
    pointerId,
    pointerType: "touch",
    button: type === "pointermove" ? -1 : 0,
    buttons,
  });
  Object.defineProperty(event, "timeStamp", { value: time });
  return event;
}

Deno.test("board listeners: a finger presses with its kind, and a second one pinches (#233)", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 7));
    assertEquals(calls[0]?.values.at(-1), "touch");
    canvas.dispatchEvent(finger("pointerdown", 210, 120, 8));
    assertEquals(callNames(calls), ["down", "pinch"]);
    assertEquals(calls[1]?.values, [{ x: 100, y: 100 }, { x: 200, y: 100 }]);
    // Either finger moving moves the pinch, with both fingers where they are now.
    canvas.dispatchEvent(finger("pointermove", 260, 120, 8));
    assertEquals(calls.at(-1)?.values, [{ x: 100, y: 100 }, { x: 250, y: 100 }]);
    canvas.dispatchEvent(finger("pointermove", 60, 120, 7));
    assertEquals(calls.at(-1)?.values, [{ x: 50, y: 100 }, { x: 250, y: 100 }]);
    assertEquals(callNames(calls), ["down", "pinch", "pinch", "pinch"]);
  });
});

Deno.test("board listeners: a third finger changes nothing while two pinch", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
    canvas.dispatchEvent(finger("pointerdown", 210, 120, 2));
    calls.length = 0;
    canvas.dispatchEvent(finger("pointerdown", 310, 320, 3));
    canvas.dispatchEvent(finger("pointermove", 330, 340, 3));
    canvas.dispatchEvent(finger("pointerup", 330, 340, 3));
    assertEquals(callNames(calls), []);
    canvas.dispatchEvent(finger("pointermove", 220, 120, 2));
    assertEquals(callNames(calls), ["pinch"]);
  });
});

Deno.test("board listeners: a finger lifted mid-pinch ends it, and the other starts nothing", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
    canvas.dispatchEvent(finger("pointerdown", 210, 120, 2));
    calls.length = 0;
    canvas.dispatchEvent(finger("pointerup", 210, 120, 2));
    assertEquals(callNames(calls), ["endPinch"]);
    // The finger left down does not take up the drag it started before the pinch.
    canvas.dispatchEvent(finger("pointermove", 150, 160, 1));
    canvas.dispatchEvent(finger("pointerup", 150, 160, 1));
    assertEquals(callNames(calls), ["endPinch"]);
    // Down again, it pinches with a new second finger, and a single finger presses again.
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 3));
    assertEquals(callNames(calls), ["endPinch", "down"]);
  });
});

Deno.test("board listeners: a finger put back down while one stays pinches again", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
    canvas.dispatchEvent(finger("pointerdown", 210, 120, 2));
    canvas.dispatchEvent(finger("pointerup", 210, 120, 2));
    calls.length = 0;
    canvas.dispatchEvent(finger("pointerdown", 310, 120, 4));
    assertEquals(callNames(calls), ["pinch"]);
    assertEquals(calls[0]?.values, [{ x: 100, y: 100 }, { x: 300, y: 100 }]);
  });
});

Deno.test("board listeners: the system taking a finger, or its capture, ends the pinch", () => {
  for (const type of ["pointercancel", "lostpointercapture"]) {
    withRecordedBoard((canvas, calls) => {
      canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
      canvas.dispatchEvent(finger("pointerdown", 210, 120, 2));
      calls.length = 0;
      canvas.dispatchEvent(finger(type, 210, 120, 1));
      assertEquals(callNames(calls), ["endPinch"], type);
      canvas.dispatchEvent(finger("pointerup", 210, 120, 2));
      assertEquals(callNames(calls), ["endPinch"], type);
    });
  }
});

Deno.test("board listeners: a pinch that ends over the chrome ends as anywhere else", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
    canvas.dispatchEvent(finger("pointerdown", 210, 120, 2));
    // The fingers slide off the canvas, over a toolbar, and come off there: the canvas holds
    // them, so it hears it.
    canvas.dispatchEvent(finger("pointermove", -40, -30, 1));
    canvas.dispatchEvent(finger("pointerup", -40, -30, 1));
    canvas.dispatchEvent(finger("pointerup", 900, 900, 2));
    assertEquals(callNames(calls), ["down", "pinch", "pinch", "endPinch"]);
    assertEquals(canvas.captured.size, 0);
  });
});

Deno.test("board listeners: two quick taps are a double tap; the browser's double click is not", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1, 1000));
    canvas.dispatchEvent(finger("pointerup", 110, 120, 1, 1080));
    canvas.dispatchEvent(finger("pointerdown", 114, 121, 2, 1200));
    canvas.dispatchEvent(finger("pointerup", 114, 121, 2, 1260));
    canvas.dispatchEvent(pointerEvent("dblclick", { clientX: 114, clientY: 121 }));
    assertEquals(callNames(calls).filter((name) => name === "doubleClick"), ["doubleClick"]);
    assertEquals(calls.find((call) => call.name === "doubleClick")?.values, [{ x: 104, y: 101 }]);
  });
});

Deno.test("board listeners: taps too slow, too far apart or dragged are no double tap", () => {
  const pairs: readonly { name: string; second: readonly [number, number, number, number] }[] = [
    { name: "slow", second: [110, 120, 1000 + DOUBLE_TAP_MS + 200, 1000 + DOUBLE_TAP_MS + 250] },
    { name: "far", second: [110 + DOUBLE_TAP_REACH + 10, 120, 1200, 1250] },
  ];
  for (const { name, second } of pairs) {
    withRecordedBoard((canvas, calls) => {
      canvas.dispatchEvent(finger("pointerdown", 110, 120, 1, 1000));
      canvas.dispatchEvent(finger("pointerup", 110, 120, 1, 1050));
      const [x, y, down, up] = second;
      canvas.dispatchEvent(finger("pointerdown", x, y, 2, down));
      canvas.dispatchEvent(finger("pointerup", x, y, 2, up));
      assertFalse(callNames(calls).includes("doubleClick"), name);
    });
  }
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1, 1000));
    canvas.dispatchEvent(finger("pointermove", 160, 120, 1, 1020));
    canvas.dispatchEvent(finger("pointerup", 160, 120, 1, 1050));
    canvas.dispatchEvent(finger("pointerdown", 160, 120, 2, 1100));
    canvas.dispatchEvent(finger("pointerup", 160, 120, 2, 1150));
    assertFalse(callNames(calls).includes("doubleClick"), "dragged");
  });
});

Deno.test("board listeners: a finger's long press is the gestures' menu, not the browser's", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
    const menu = pointerEvent("contextmenu", { clientX: 110, clientY: 120 });
    canvas.dispatchEvent(menu);
    assert(menu.defaultPrevented);
    assertFalse(callNames(calls).includes("contextMenu"));
    // A mouse's right click after it still opens the menu.
    canvas.dispatchEvent(finger("pointerup", 110, 120, 1));
    canvas.dispatchEvent(press(110, 120, { button: 2, buttons: 2, pointerType: "mouse" }));
    canvas.dispatchEvent(release(110, 120, { button: 2, pointerType: "mouse" }));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 110, clientY: 120 }));
    assert(callNames(calls).includes("contextMenu"));
  });
});

Deno.test("board listeners: a pen presses as a mouse, its barrel button as the right one", () => {
  withRecordedBoard((canvas, calls) => {
    canvas.dispatchEvent(press(110, 120, { pointerType: "pen", button: 2, buttons: 2 }));
    assertEquals(calls[0]?.values[1], 2);
    assertEquals(calls[0]?.values[3], "pen");
    canvas.dispatchEvent(release(110, 120, { pointerType: "pen", button: 2 }));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 110, clientY: 120 }));
    assertEquals(callNames(calls), ["down", "up", "contextMenu"]);
  });
});

Deno.test("board listeners: a pointer the browser will not capture still presses and pinches", () => {
  /**
   * A canvas whose browser refuses every capture, as it does for a pointer it no longer knows.
   */
  class RefusingCanvas extends FakeBoardCanvas {
    override setPointerCapture(_pointerId: number): void {
      throw new DOMException("No active pointer with the given id is found.", "NotFoundError");
    }
  }
  const canvas = new RefusingCanvas();
  const { input, calls } = recordingInput();
  const controller = new AbortController();
  listenToBoard(canvas, input, controller.signal);
  try {
    canvas.dispatchEvent(finger("pointerdown", 110, 120, 1));
    canvas.dispatchEvent(finger("pointerdown", 210, 120, 2));
    canvas.dispatchEvent(finger("pointerup", 210, 120, 2));
    canvas.dispatchEvent(finger("pointerup", 110, 120, 1));
    canvas.dispatchEvent(press(60, 70, { pointerId: 5 }));
    assertEquals(callNames(calls), ["down", "pinch", "endPinch", "down"]);
  } finally {
    controller.abort();
  }
});

/**
 * A host that finds a drawing `d1` under every point and records what the eraser marks and
 * erases, with `tool` as the tool picked (#1101).
 */
function erasingHost(log: string[], tool: InputHost["tool"]): Partial<InputHost> {
  return {
    tool,
    drawingsNear: () => ["d1"],
    previewErase: (ids) => log.push(ids === null ? "unmark" : `mark ${[...ids]}`),
    erase: (ids) => log.push(`erase ${[...ids]}`),
  };
}

const erasures = (log: readonly string[]) => log.filter((line) => line.startsWith("erase"));

Deno.test("board listeners: a pen's eraser end erases for that press, the tool picked stays (#1101)", () => {
  let tool: ReturnType<InputHost["tool"]> = "select";
  withListenedBoard(({ canvas, input, log }) => {
    canvas.dispatchEvent(press(60, 70, { pointerType: "pen", button: 5, buttons: 32 }));
    canvas.dispatchEvent(drag(80, 90, { pointerType: "pen", buttons: 32 }));
    assert(input.busy);
    canvas.dispatchEvent(release(80, 90, { pointerType: "pen", button: 5 }));
    assertEquals(erasures(log), ["erase d1"]);
    assertFalse(input.busy);
    // The next press, with the pen's tip, is the tool picked again.
    tool = "hand";
    canvas.dispatchEvent(press(60, 70, { pointerType: "pen" }));
    canvas.dispatchEvent(release(60, 70, { pointerType: "pen" }));
    assertEquals(erasures(log), ["erase d1"]);
  }, (log) => erasingHost(log, () => tool));
});

Deno.test("board listeners: the eraser read as buttons 33 with button 0 erases too (#1101)", () => {
  withListenedBoard(({ canvas, log }) => {
    canvas.dispatchEvent(press(60, 70, { pointerType: "pen", button: 0, buttons: 33 }));
    canvas.dispatchEvent(release(60, 70, { pointerType: "pen", button: 0 }));
    assertEquals(erasures(log), ["erase d1"]);
  }, (log) => erasingHost(log, () => "select"));
});

Deno.test("board listeners: the eraser bit of a mouse or a finger is ignored (#1101)", () => {
  for (const pointerType of ["mouse", "touch", "", "pen2"]) {
    withListenedBoard(({ canvas, log }) => {
      canvas.dispatchEvent(press(60, 70, { pointerType, button: 5, buttons: 32 }));
      canvas.dispatchEvent(release(60, 70, { pointerType, button: 5 }));
      assertEquals(erasures(log), [], pointerType);
    }, (log) => erasingHost(log, () => "select"));
  }
});

Deno.test("board listeners: a pen's barrel button still opens the menu, it is not the eraser (#1101)", () => {
  withListenedBoard(({ canvas, log }) => {
    canvas.dispatchEvent(press(60, 70, { pointerType: "pen", button: 2, buttons: 2 }));
    canvas.dispatchEvent(release(60, 70, { pointerType: "pen", button: 2 }));
    canvas.dispatchEvent(pointerEvent("contextmenu", { clientX: 60, clientY: 70 }));
    assertEquals(erasures(log), []);
    assert(log.some((line) => line.startsWith("menu")));
  }, (log) => erasingHost(log, () => "select"));
});

Deno.test("board listeners: the eraser lost to pointercancel or a blur erases nothing and restores the tool (#1101)", () => {
  const ends = [
    (canvas: FakeBoardCanvas) => canvas.dispatchEvent(pointerEvent("pointercancel")),
    () => dispatchEvent(new Event("blur")),
  ];
  for (const end of ends) {
    withListenedBoard(({ canvas, input, log }) => {
      canvas.dispatchEvent(press(60, 70, { pointerType: "pen", button: 5, buttons: 32 }));
      assert(input.busy);
      end(canvas);
      assertFalse(input.busy);
      assertEquals(erasures(log), []);
      assert(log.includes("unmark"));
      // The pen's tip afterwards is not an eraser.
      canvas.dispatchEvent(press(60, 70, { pointerType: "pen" }));
      canvas.dispatchEvent(release(60, 70, { pointerType: "pen" }));
      assertEquals(erasures(log), []);
    }, (log) => erasingHost(log, () => "select"));
  }
});

Deno.test("board listeners: the eraser joining a pen stroke already down does not switch the stroke (#1101)", () => {
  withRecordedBoard((canvas, _calls, state) => {
    canvas.dispatchEvent(press(60, 70, { pointerType: "pen" }));
    state.busy = true;
    // The browser reports the eraser button joining the held tip as a move.
    canvas.dispatchEvent(drag(70, 80, { pointerType: "pen", button: 5, buttons: 33 }));
    assertFalse(state.erasers.includes(true));
    canvas.dispatchEvent(release(70, 80, { pointerType: "pen", button: 0 }));
    assertFalse(state.erasers.includes(true));
  });
});

Deno.test("board listeners: hostile eraser fields (NaN, strings, huge numbers) are no eraser (#1101)", () => {
  withRecordedBoard((canvas, _calls, state) => {
    for (const buttons of [Number.NaN, "32", 1e21, -1, 1.5, null, undefined, {}]) {
      canvas.dispatchEvent(
        pointerEvent("pointerdown", { pointerType: "pen", buttons, pointerId: 9 }),
      );
      canvas.dispatchEvent(pointerEvent("pointerup", { pointerType: "pen", pointerId: 9 }));
    }
    assertFalse(state.erasers.includes(true));
  });
});

Deno.test("board listeners: button 5 is a bit of its own and no other button's", () => {
  assertEquals(buttonBit(5), 32);
  assert(holdsButton(32, 5));
  assertFalse(holdsButton(1, 5));
  assertEquals(buttonBit(6), 0);
});
