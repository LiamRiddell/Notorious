/**
 * @module
 * A window kept ready behind the tray (#1225): made hidden and asked not to take the foreground,
 * where it will later show, then shown and brought forward as any other window; a render window
 * cannot also be one, and the flag is true or false and nothing else.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  checkWindowSpecification,
  DenoDesktopShell,
  type DesktopWindowConstructor,
  HeadlessShell,
  type PageHost,
  ShellError,
  type WindowSpecification,
} from "../module.ts";

const SPECIFICATION: WindowSpecification = {
  title: "Notorious",
  width: 1280,
  height: 820,
  html: "<p>x</p>",
};

/**
 * A shell over a runtime window that notes its construction and each hide and show.
 */
function recorder() {
  // A runtime window that records what it is asked, closing as the runtime does when told to.
  const events: string[] = [];
  const options: Array<Record<string, unknown>> = [];
  let closed = false;
  class Window extends EventTarget {
    constructor(given: ConstructorParameters<DesktopWindowConstructor>[0]) {
      super();
      options.push({ ...given });
      events.push("construct");
    }
    navigate() {}
    setTitle() {}
    executeJs() {
      return Promise.resolve(null);
    }
    bind() {}
    isClosed() {
      return closed;
    }
    hide() {
      events.push("hide");
    }
    show() {
      events.push("show");
    }
    close() {
      closed = true;
      this.dispatchEvent(new Event("close"));
    }
  }
  const pages: PageHost = {
    start: () => null,
    add: () => null,
    replace: () => false,
    remove: () => {},
  };
  const shell = new DenoDesktopShell(Window, () => null, pages, () => {});
  return { shell, events, options };
}

Deno.test("a window kept ready is made on screen, not activating, and hidden at once", () => {
  const { shell, events, options } = recorder();
  shell.openWindow({ ...SPECIFICATION, startsHidden: true });
  assertEquals(events, ["construct", "hide"]);
  const given = options[0];
  assert(given !== undefined);
  // Made where it will show: no off-screen position, only the request not to take the foreground.
  assertEquals([given["noActivate"], "x" in given, "y" in given], [true, false, false]);
});

Deno.test("a window kept ready shows when asked, and hides and shows again after", () => {
  const { shell, events } = recorder();
  const window = shell.openWindow({ ...SPECIFICATION, startsHidden: true });
  window.show();
  window.hide();
  window.show();
  assertEquals(events, ["construct", "hide", "show", "hide", "show"]);
});

Deno.test("a window kept ready that closed before it was shown neither shows nor hides", () => {
  const { shell, events } = recorder();
  const window = shell.openWindow({ ...SPECIFICATION, startsHidden: true });
  window.close();
  window.show();
  window.hide();
  assertEquals(events, ["construct", "hide"]);
});

Deno.test("the headless window kept ready starts hidden and is shown and brought forward", () => {
  const window = new HeadlessShell().openWindow({ ...SPECIFICATION, startsHidden: true });
  assert(window.hidden);
  window.show();
  assertEquals([window.hidden, window.forwards], [false, 1]);
  window.close();
  window.hide();
  assertEquals(window.hidden, false);
});

Deno.test("a window cannot be a render window and one kept ready at once", () => {
  assertThrows(
    () => checkWindowSpecification({ ...SPECIFICATION, hidden: true, startsHidden: true }),
    ShellError,
    "not both",
  );
  checkWindowSpecification({ ...SPECIFICATION, hidden: true, startsHidden: false });
  checkWindowSpecification({ ...SPECIFICATION, hidden: false, startsHidden: true });
});

Deno.test("a window's startsHidden is true or false and nothing else", () => {
  const values: unknown[] = ["true", 1, 0, null, {}, [], Number.NaN, ...PROTOTYPE_WORDS];
  for (const startsHidden of values) {
    const specification = { ...SPECIFICATION };
    Reflect.set(specification, "startsHidden", startsHidden);
    assertThrows(() => checkWindowSpecification(specification), ShellError, "startsHidden");
  }
});
