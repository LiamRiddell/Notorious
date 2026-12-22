/**
 * @module
 * The life of one board drag from Home (#3441) against a stand-in page: the click after a canceled
 * drag is swallowed, a press that never became a drag lets its click through, a press that never
 * reaches its release takes its waiting listener away, the page's text selection and cursor come
 * back as they were, and a cancel, a blur, a pointer cancel and a move that throws each leave no
 * ghost and no listener. Hostile: presses on a control inside a card, a release over the card after
 * Escape.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { type EntryDragHost, pressOnBoard } from "../src/entryDrag.ts";
import { dragStartsOnCardLink, pressIsOnInnerControl } from "../src/homeEntryDrag.ts";
import type { TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Itinerary",
  parent: PROJECT.id,
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};
const TREE: readonly TreeEntry[] = [PROJECT, BOARD];

/**
 * An element that answers what the drag asks of one.
 */
class StandInElement extends EventTarget {
  readonly children: StandInElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly styleValues = new Map<string, string>();
  removed = false;
  textContent = "";
  readonly style: Record<string, unknown> = {
    userSelect: "",
    cursor: "",
    setProperty: (name: string, value: string) => {
      this.style[name === "user-select" ? "userSelect" : name] = value;
    },
    removeProperty: (name: string) => {
      this.style[name === "user-select" ? "userSelect" : name] = "";
    },
  };
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  appendChild(child: StandInElement): void {
    this.children.push(child);
  }
  remove(): void {
    this.removed = true;
  }
}

/**
 * The window of the stand-in page: events, and a timer that runs when the test says.
 */
class StandInWindow extends EventTarget {
  readonly timers = new Map<number, () => void>();
  next = 1;
  setTimeout(run: () => void): number {
    this.timers.set(this.next, run);
    return this.next++;
  }
  clearTimeout(id: number): void {
    this.timers.delete(id);
  }
  runTimers(): void {
    for (const [id, run] of [...this.timers]) {
      this.timers.delete(id);
      run();
    }
  }
  fire(type: string, fields: Record<string, unknown> = {}): Event {
    const event = Object.assign(new Event(type, { cancelable: true }), fields);
    this.dispatchEvent(event);
    return event;
  }
}

/**
 * A stand-in page, its window, the ghosts made on it, and the root the drag styles.
 */
function standInPage() {
  const view = new StandInWindow();
  const body = new StandInElement();
  const root = new StandInElement();
  // Object.create answers a bare object the page's type accepts; the drag reads only these members.
  const page: Document = Object.assign(Object.create(null), {
    defaultView: view,
    body,
    documentElement: root,
    createElement: () => new StandInElement(),
    elementFromPoint: () => null,
  });
  return { view, body, root, page };
}

/**
 * A host that counts how often the tree is read and which moves and refusals ran.
 */
function countingHost(onRead: () => void = () => {}) {
  const calls = { reads: 0, moves: 0, refusals: 0 };
  const host: EntryDragHost = {
    entries: () => {
      calls.reads++;
      onRead();
      return TREE;
    },
    move: () => {
      calls.moves++;
    },
    refuse: () => {
      calls.refusals++;
    },
  };
  return { host, calls };
}

/**
 * Stands in for the DOM's Element so a press can name a board's card.
 */
class StandInTarget extends EventTarget {
  constructor(private readonly id: string, private readonly inner: StandInTarget | null = null) {
    super();
  }
  closest(selector: string): StandInTarget | null {
    if (selector.includes("data-entry")) return this.inner ?? this;
    return null;
  }
  getAttribute(): string {
    return this.id;
  }
}

/**
 * Presses the primary mouse button on the board's card at 100, 100.
 */
function press(host: EntryDragHost, page: Document) {
  const target = new StandInTarget(BOARD.id);
  return withElement(() =>
    pressOnBoard(
      { target, button: 0, pointerType: "mouse", clientX: 100, clientY: 100 },
      host,
      page,
    )
  );
}

/**
 * Runs `run` with `Element` standing for the stand-in target class.
 */
function withElement<T>(run: () => T): T {
  const before = Reflect.get(globalThis, "Element");
  Reflect.set(globalThis, "Element", StandInTarget);
  try {
    return run();
  } finally {
    Reflect.set(globalThis, "Element", before);
  }
}

/**
 * Whether a click fired now reaches a listener on the card, past the capture swallow.
 */
function clickReaches(view: StandInWindow): boolean {
  let reached = false;
  const bubble = () => {
    reached = true;
  };
  const click = new Event("click", { cancelable: true });
  // The swallow is a capture listener on the window; the card's own handler runs after it unless it
  // stops the event, which the stand-in models by checking the event's own flag.
  view.addEventListener("click", (event) => {
    if (!event.defaultPrevented) bubble();
  });
  view.dispatchEvent(click);
  return reached;
}

Deno.test("entry drag life: press, drag past the threshold, Escape, release over the card: the click is swallowed", () => {
  const { view, page, body } = standInPage();
  const { host, calls } = countingHost();
  const drag = press(host, page);
  assert(drag !== null);
  view.fire("pointermove", { clientX: 130, clientY: 100 });
  assertEquals(body.children.length, 1, "the ghost is up");
  view.fire("keydown", { key: "Escape" });
  assertEquals(drag.dragging, false, "Escape ended the drag");
  assert(drag.started, "it still counts as a drag that started");
  view.fire("pointerup", { clientX: 100, clientY: 100 });
  assertEquals(clickReaches(view), false, "the click that follows never reaches the card");
  assertEquals(calls.moves, 0, "nothing moved");
  view.runTimers();
  assertEquals(clickReaches(view), true, "a later, real click is not swallowed");
});

Deno.test("entry drag life: a press that never moved far is a click and is let through", () => {
  const { view, page, body } = standInPage();
  const { host } = countingHost();
  const drag = press(host, page);
  assert(drag !== null);
  view.fire("pointermove", { clientX: 102, clientY: 101 });
  view.fire("pointerup", { clientX: 102, clientY: 101 });
  assertEquals(body.children.length, 0, "no ghost");
  assertEquals(drag.started, false);
  assertEquals(clickReaches(view), true);
  assertEquals(view.timers.size, 0, "no timer waits");
});

Deno.test("entry drag life: a pointer cancel or a blur before any release leaves nothing waiting", () => {
  for (const type of ["pointercancel", "blur"]) {
    const { view, page } = standInPage();
    const { host } = countingHost();
    const drag = press(host, page);
    assert(drag !== null);
    view.fire("pointermove", { clientX: 140, clientY: 100 });
    view.fire(type);
    view.fire("pointerup", { clientX: 140, clientY: 100 });
    assertEquals(view.timers.size, 0, `${type}: no timer was started`);
    assertEquals(clickReaches(view), true, `${type}: a later click is not swallowed`);
  }
});

Deno.test("entry drag life: the page's selection and cursor come back as they were", () => {
  const { view, page, root } = standInPage();
  root.style["userSelect"] = "text";
  root.style["cursor"] = "crosshair";
  const { host } = countingHost();
  const drag = press(host, page);
  assert(drag !== null);
  view.fire("pointermove", { clientX: 140, clientY: 100 });
  assertEquals(root.style["userSelect"], "none");
  assertEquals(root.style["cursor"], "grabbing");
  drag.cancel();
  assertEquals(root.style["userSelect"], "text");
  assertEquals(root.style["cursor"], "crosshair");
});

Deno.test("entry drag life: cancel, blur, pointer cancel and a throwing move each leave no ghost and no listener", () => {
  const ways: [string, (view: StandInWindow, drag: { cancel(): void }) => void][] = [
    ["cancel", (_view, drag) => drag.cancel()],
    ["blur", (view) => view.fire("blur")],
    ["pointercancel", (view) => view.fire("pointercancel")],
    ["escape", (view) => view.fire("keydown", { key: "Escape" })],
  ];
  for (const [name, end] of ways) {
    const { view, page, body, root } = standInPage();
    const { host, calls } = countingHost();
    const drag = press(host, page);
    assert(drag !== null);
    view.fire("pointermove", { clientX: 140, clientY: 100 });
    const ghost = body.children[0];
    end(view, drag);
    assertStrictEquals(ghost?.removed, true, `${name}: the ghost is gone`);
    assertEquals(root.style["userSelect"], "", `${name}: selection restored`);
    const reads = calls.reads;
    view.fire("pointermove", { clientX: 200, clientY: 200 });
    assertEquals(calls.reads, reads, `${name}: the move listener is gone`);
    view.fire("pointerup", { clientX: 200, clientY: 200 });
    assertEquals(calls.moves, 0, `${name}: a later release moves nothing`);
  }
  // A move that throws: the host throws on the read, the caller of the move sees it, and a cancel
  // after it still clears the ghost and the listeners.
  const { view, page, body, root } = standInPage();
  const row = Object.assign(new StandInElement(), { closest: () => row });
  row.setAttribute("data-drop-project", PROJECT.id);
  Reflect.set(page, "elementFromPoint", () => row);
  let explode = false;
  const { host, calls } = countingHost(() => {
    if (explode) throw new RangeError("the tree could not be read");
  });
  const drag = press(host, page);
  assert(drag !== null);
  view.fire("pointermove", { clientX: 140, clientY: 100 });
  explode = true;
  let thrown = false;
  try {
    drag.move({ clientX: 150, clientY: 100 });
  } catch (error) {
    thrown = error instanceof RangeError;
  }
  assert(thrown, "the failure is not swallowed");
  drag.cancel();
  assertEquals(body.children[0]?.removed, true, "no ghost is left");
  assertEquals(root.style["userSelect"], "", "the page is given back");
  const reads = calls.reads;
  view.fire("pointermove", { clientX: 200, clientY: 200 });
  assertEquals(calls.reads, reads, "no listener is left");
});

Deno.test("entry drag life: a press on a control inside a card is not a drag; the card itself is", () => {
  const card = new StandInInner("card", null);
  const control = new StandInInner("button", card);
  withElement(() => {
    assertEquals(pressIsOnInnerControl(control), true, "a More or Star button inside the card");
    assertEquals(pressIsOnInnerControl(card), false, "the card, a button itself, still drags");
    assertEquals(pressIsOnInnerControl(null), false);
    assertEquals(pressIsOnInnerControl(new StandInTarget("x")), false);
  });
});

Deno.test("entry drag life: a press on the name's link, stretched over the card, drags like the card (#3923)", () => {
  const card = new StandInInner("card", null);
  const link = new StandInInner("card-link", card);
  const more = new StandInInner("button", card);
  withElement(() => {
    assertEquals(pressIsOnInnerControl(link), false, "the stretched link is the card");
    assertEquals(pressIsOnInnerControl(more), true, "More still acts on its own");
    assertEquals(dragStartsOnCardLink(link), true, "the browser's own link drag is stopped");
    assertEquals(dragStartsOnCardLink(more), false, "other controls are left alone");
    assertEquals(dragStartsOnCardLink(card), false);
    assertEquals(dragStartsOnCardLink(null), false);
    assertEquals(dragStartsOnCardLink(new StandInTarget("x")), false);
  });
});

/**
 * The kit's link stretched over a board's card.
 */
const CARD_LINK = ".nui-board-card__link";

/**
 * An element inside a card (the entry element), or the card itself when it has none.
 */
class StandInInner extends StandInTarget {
  constructor(
    role: string,
    readonly cardElement: StandInInner | null,
  ) {
    super(role);
  }
  override closest(selector: string): StandInTarget | null {
    if (selector.includes("data-entry")) return this.cardElement ?? this;
    if (selector === CARD_LINK) return this.matches(CARD_LINK) ? this : null;
    if (selector.includes("button")) return this;
    return null;
  }
  matches(selector: string): boolean {
    return selector === CARD_LINK && this.getAttribute() === "card-link";
  }
  contains(other: unknown): boolean {
    return other === this || (other instanceof StandInInner && other.cardElement === this);
  }
}
