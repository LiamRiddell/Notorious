/**
 * @module
 * Tests that `dispatchKey` leaves Alt with Up or Down to a sidebar row that moves itself, so the
 * board does not duplicate the selected blocks (#3436, #3578), and that the same press aimed at the
 * board still duplicates them.
 */
import "./frameStandIns.ts";
import { assertEquals } from "@std/assert";
import { boardShortcuts } from "../src/keyboard/boardKeys.ts";
import { readPress } from "../src/keyboard/keyPress.ts";
import { dispatchKey } from "../src/keyboard/shortcutDispatcher.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A stand-in for the page's Element: a row's label button names the chords it owns when `keys` is
 * given, and sits in a sidebar row when `inRow` is true.
 */
class FakeElement extends EventTarget {
  constructor(readonly keys: string | null, readonly inRow: boolean) {
    super();
  }
  closest(
    selector: string,
  ):
    | { getAttribute(name: string): string | null; closest(selector: string): object | null }
    | null {
    if (this.keys === null || !selector.includes("aria-keyshortcuts")) return null;
    return {
      getAttribute: () => this.keys,
      closest: (inner: string) => this.inRow && inner.includes("sidebar-item") ? {} : null,
    };
  }
}
class FakeHtmlElement extends FakeElement {
  isContentEditable = false;
}
class FakeInput extends FakeHtmlElement {
  type = "text";
}
class FakeTextArea extends FakeHtmlElement {}
class FakeSelect extends FakeHtmlElement {}

/**
 * Runs `check` with the stand-ins in place of the page's classes.
 */
function withPage(check: () => void): void {
  const fakes: Record<string, unknown> = {
    Element: FakeElement,
    HTMLElement: FakeHtmlElement,
    HTMLInputElement: FakeInput,
    HTMLTextAreaElement: FakeTextArea,
    HTMLSelectElement: FakeSelect,
  };
  const had = new Map(Object.keys(fakes).map((name) => [name, Reflect.get(globalThis, name)]));
  for (const [name, fake] of Object.entries(fakes)) Reflect.set(globalThis, name, fake);
  try {
    check();
  } finally {
    for (const [name, value] of had) {
      if (value === undefined) Reflect.deleteProperty(globalThis, name);
      else Reflect.set(globalThis, name, value);
    }
  }
}

/**
 * Presses Alt with `arrow` at `target` on a board with two blocks selected: what the dispatcher
 * answered and what the board was asked to do.
 */
function altArrow(arrow: string, target: EventTarget | null): { answer: string; log: string[] } {
  const recording = recordingPort({ selection: ["s1", "s2"] });
  const shortcuts = {
    ...boardShortcuts(recording.port, new PageCommands(recording.port), {
      singleKeys: () => true,
      say: () => {},
    }),
    platform: "windows" as const,
  };
  const press = readPress({ key: arrow, altKey: true, ctrlKey: false, metaKey: false });
  return { answer: dispatchKey(press, target, shortcuts), log: recording.log };
}

Deno.test("Alt with Up or Down on a sidebar row is ignored by the board and duplicates nothing", () => {
  withPage(() => {
    const row = new FakeHtmlElement("Alt+ArrowUp Alt+ArrowDown", true);
    for (const arrow of ["ArrowUp", "ArrowDown"]) {
      assertEquals(altArrow(arrow, row), { answer: "ignored", log: [] }, arrow);
    }
  });
});

Deno.test("the same press aimed at the board, or at a button outside a row, still duplicates", () => {
  withPage(() => {
    const back = new FakeHtmlElement("Alt+ArrowUp", false);
    for (const target of [null, back]) {
      const { answer, log } = altArrow("ArrowUp", target);
      assertEquals(answer, "handled");
      assertEquals(log.some((line) => line.startsWith("duplicate up")), true, String(target));
    }
  });
});
