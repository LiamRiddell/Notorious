/**
 * @module
 * Fakes for tests of opening an edit: a board with one empty block of a kind under the real edit
 * controller, a field whose measure frame never comes, and key presses sent with nothing awaited.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import { EditorState } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import type { Point, SceneBlock } from "@notorious/canvas";
import type { FieldView } from "../src/blocks/shared/contract.ts";
import { EditController } from "../src/editing/editController/editController.ts";
import { type EditHost } from "../src/editing/editController/editTypes.ts";

/**
 * A board with one block of `kind`, holding no text, whose timers run when told.
 */
export function board(kind: string): FakeBoard {
  return fakeBoard(kind);
}

/**
 * What `board` answers.
 */
export type FakeBoard = ReturnType<typeof fakeBoard>;

/**
 * The board `board` builds, held apart so its answer has a name.
 */
function fakeBoard(kind: string) {
  // One empty block, selected, of the kind under test.
  const shown: SceneBlock = {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  // Timers wait until the test fires them, with the wait each asked for.
  const timers = new Map<() => void, number>();
  const host: EditHost = {
    block: (id) => id === "b1" ? shown : undefined,
    busy: () => false,
    lockedBy: () => undefined,
    run: () => new Promise(() => {}),
    pin: () => {},
    selection: () => ["b1"],
    select: () => {},
    focusBoard: () => {},
    say: () => {},
    later: (callback, ms) => {
      timers.set(callback, ms);
      return () => void timers.delete(callback);
    },
    toClient: (point: Point) => point,
    readable: () => {},
    reveal: () => {},
    listenToSurface: () => () => {},
    seq: () => 0,
    addNext: () => {},
    mapParent: () => null,
    addMapNode: () => {},
  };
  const fire = () => {
    for (const [callback] of [...timers]) {
      timers.delete(callback);
      callback();
    }
  };
  // The controller over the board, reading the kind's real view.
  const controller = new EditController(host, {
    flush: () => {},
    editStart: () => {},
    editEnd: () => {},
  });
  return { controller, timers, fire, block: shown };
}

/**
 * A field that types what it is given, whose measure frame never comes.
 */
export function field(): FieldView & { readonly text: () => string; gone: () => void } {
  let state = EditorState.create({ doc: "" });
  let connected = true;
  const made = {
    get state() {
      return state;
    },
    hasFocus: true,
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 20 }),
      get isConnected() {
        return connected;
      },
    },
    contentDOM: { dispatchEvent: () => true },
    focus: () => {},
    dispatch: (...changes: TransactionSpec[]) => {
      state = state.update(...changes).state;
    },
    "posAtCoords": () => state.doc.length,
    requestMeasure: () => {},
    text: () => state.doc.toString(),
    gone: () => {
      connected = false;
    },
  };
  return made;
}

/**
 * Presses `keys`, each down and up, with nothing awaited between them, as parity's repros do.
 */
export function pressKeys(keys: readonly string[]): void {
  for (const key of keys) {
    for (const type of ["keydown", "keyup"]) {
      const fields = { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
      dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
    }
  }
}
