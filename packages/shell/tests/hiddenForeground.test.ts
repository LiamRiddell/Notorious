/**
 * @module
 * A hidden render window is made as a window that should not take the foreground (#564,
 * ADR-0280): off screen and asked not to activate; a window the person sees is made as before.
 * Whether the runtime honors the request is measured on the real app (ADR-0280), not here.
 */
import { assert, assertEquals } from "@std/assert";
import {
  DenoDesktopShell,
  type DesktopWindowConstructor,
  OFF_SCREEN,
  type PageHost,
  type WindowSpecification,
} from "../module.ts";

const SPECIFICATION: WindowSpecification = {
  title: "Notorious render",
  width: 1280,
  height: 820,
  html: "<p>x</p>",
  chrome: "native",
};

/**
 * Records what the runtime was asked, in order.
 */
function recorder() {
  // A window that notes its construction and each hide or show, and a shell over it.
  const events: string[] = [];
  const options: Array<Record<string, unknown>> = [];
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
      return false;
    }
    hide() {
      events.push("hide");
    }
    show() {
      events.push("show");
    }
    close() {
      this.dispatchEvent(new Event("close"));
    }
  }
  const pages: PageHost = {
    start: () => null,
    add: () => null,
    replace: () => false,
    remove: () => {},
  };
  const shell = new DenoDesktopShell(
    Window,
    () => null,
    pages,
    () => {},
  );
  return { shell, events, options };
}

Deno.test("a hidden window is made off screen and not activating, then hidden at once", () => {
  const { shell, events, options } = recorder();
  shell.openWindow({ ...SPECIFICATION, hidden: true });
  assertEquals(events, ["construct", "hide"]);
  const given = options[0];
  assert(given !== undefined);
  assertEquals([given["x"], given["y"], given["noActivate"]], [OFF_SCREEN, OFF_SCREEN, true]);
});

Deno.test("a window the person sees is made without a position or the no activation flag", () => {
  const { shell, events, options } = recorder();
  shell.openWindow(SPECIFICATION);
  assertEquals(events, ["construct"]);
  const given = options[0];
  assert(given !== undefined);
  assert(!("noActivate" in given) && !("x" in given) && !("y" in given));
});

Deno.test("a hidden window that is shown, forwarded or flashed does nothing visible", () => {
  const { shell, events } = recorder();
  const window = shell.openWindow({ ...SPECIFICATION, hidden: true });
  window.show();
  window.bringForward();
  window.flash();
  assertEquals(events.filter((event) => event === "show"), []);
});
