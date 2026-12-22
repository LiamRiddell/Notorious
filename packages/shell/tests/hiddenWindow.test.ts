/**
 * @module
 * A hidden window (#564, ADR-0273): hidden from the start and never shown, brought forward or
 * flashed; the flag is true or false and nothing else.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { checkWindowSpecification, HeadlessShell } from "../module.ts";

const SPECIFICATION = { title: "t", width: 400, height: 300, html: "<p>x</p>" };

Deno.test("a hidden window is hidden from the start and never shown, forwarded or flashed", () => {
  const shell = new HeadlessShell();
  const window = shell.openWindow({ ...SPECIFICATION, hidden: true });
  assert(window.hidden);
  window.show();
  window.bringForward();
  window.flash();
  assert(window.hidden);
  assertEquals([window.forwards, window.flashes], [0, 0]);
  window.close();
});

Deno.test("a window not asked to be hidden is shown, and still hides and shows", () => {
  const window = new HeadlessShell().openWindow(SPECIFICATION);
  assert(!window.hidden);
  window.hide();
  assert(window.hidden);
  window.show();
  assert(!window.hidden);
});

Deno.test("a window's hidden flag is true or false and nothing else", () => {
  checkWindowSpecification({ ...SPECIFICATION, hidden: true });
  checkWindowSpecification({ ...SPECIFICATION, hidden: false });
  for (const hidden of ["true", 1, null, {}, []]) {
    const specification = { ...SPECIFICATION };
    Reflect.set(specification, "hidden", hidden);
    assertThrows(() => checkWindowSpecification(specification));
  }
});
