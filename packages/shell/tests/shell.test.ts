import { assert, assertEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES, TEXT_EDGES } from "#test-kit";
import {
  checkPage,
  checkWindowSpecification,
  cleanTitle,
  DenoDesktopShell,
  detectShell,
  HeadlessShell,
  LOADED_PAGE_SCRIPT,
  MAX_PAGE_LENGTH,
  pageUrl,
  ShellError,
  type WindowSpecification,
} from "../module.ts";

const SPECIFICATION: WindowSpecification = {
  title: "Notorious",
  width: 1200,
  height: 800,
  html: "<!doctype html><p>hi</p>",
};

Deno.test("checkWindowSpecification accepts a normal window and the size boundaries", () => {
  checkWindowSpecification(SPECIFICATION);
  checkWindowSpecification({ ...SPECIFICATION, width: 200, height: 16_384 });
});

Deno.test("checkWindowSpecification refuses every size that is not a sensible whole number", () => {
  for (const size of [...NUMERIC_EDGES, 199, 16_385]) {
    if (Number.isInteger(size) && size >= 200 && size <= 16_384) continue;
    assertThrows(
      () => checkWindowSpecification({ ...SPECIFICATION, width: size }),
      ShellError,
      undefined,
      String(size),
    );
    assertThrows(
      () => checkWindowSpecification({ ...SPECIFICATION, height: size }),
      ShellError,
      undefined,
      String(size),
    );
  }
});

Deno.test("checkWindowSpecification refuses an empty page, an oversized page and a long title", () => {
  assertThrows(() => checkWindowSpecification({ ...SPECIFICATION, html: "" }), ShellError);
  assertThrows(
    () => checkWindowSpecification({ ...SPECIFICATION, html: "x".repeat(MAX_PAGE_LENGTH + 1) }),
    ShellError,
  );
  assertThrows(
    () => checkWindowSpecification({ ...SPECIFICATION, title: "t".repeat(201) }),
    ShellError,
  );
});

Deno.test("checkPage takes the page the app builds today and refuses a runaway one (ADR-0475)", () => {
  // The built page is about 8.7 MB; a page of 12 MiB, past the old 8 MiB bound, is accepted.
  checkPage("x".repeat(12 * 1024 * 1024));
  assertThrows(() => checkPage("x".repeat(17 * 1024 * 1024)), ShellError);
  assertThrows(() => checkPage(""), ShellError);
  assertEquals(MAX_PAGE_LENGTH, 16 * 1024 * 1024);
});

Deno.test("checkPage accepts the page boundaries and refuses anything else", () => {
  checkPage("x");
  checkPage("x".repeat(MAX_PAGE_LENGTH));
  for (const page of ["", "x".repeat(MAX_PAGE_LENGTH + 1), null, undefined, 7, {}, ["<p>"]]) {
    assertThrows(() => checkPage(page), ShellError);
  }
});

Deno.test("the headless shell replaces the page a window loads next, and checks it", () => {
  const shell = new HeadlessShell();
  const window = shell.openWindow(SPECIFICATION);
  assertEquals(window.page, SPECIFICATION.html);
  window.setPage("<!doctype html><p>next</p>");
  assertEquals(window.page, "<!doctype html><p>next</p>");
  assertThrows(() => window.setPage(""), ShellError);
  assertEquals(window.page, "<!doctype html><p>next</p>", "a refused page leaves the last one");
});

Deno.test("pageUrl round-trips any text, including markup that tries to break out of the URL", () => {
  for (
    const html of [
      SPECIFICATION.html,
      '"><script>alert(1)</script>',
      "café \u{1F600}",
      ...TEXT_EDGES.slice(0, 13),
    ]
  ) {
    const url = pageUrl(html);
    assert(/^data:text\/html;charset=utf-8;base64,[A-Za-z0-9+/=]*$/.test(url));
    const bytes = Uint8Array.from(
      atob(url.split(",")[1] ?? ""),
      (character) => character.charCodeAt(0),
    );
    assertEquals(
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
      html.replace(/\uD800/g, "�"),
    );
  }
});

Deno.test("pageUrl handles a page larger than one encoding chunk", () => {
  const html = "é".repeat(100_000);
  const bytes = Uint8Array.from(
    atob(pageUrl(html).split(",")[1] ?? ""),
    (character) => character.charCodeAt(0),
  );
  assertEquals(new TextDecoder().decode(bytes), html);
});

Deno.test("cleanTitle removes controls, zero-width and direction-override characters", () => {
  assertEquals(cleanTitle("Board‮ txt.exe"), "Board txt.exe");
  assertEquals(cleanTitle("a\u0000b\nc​d﻿"), "abcd");
  assertEquals(cleanTitle("x".repeat(500)).length, 200);
  assertEquals(cleanTitle("Café \u{1F600}"), "Café \u{1F600}");
  // Invisible formatting, C1 controls and tag characters go too (#831).
  assertEquals(cleanTitle("Bo\u00ADard\u2060\u0085\u{E0041}"), "Board");
});

Deno.test("the headless shell opens, retitles and closes windows", async () => {
  const shell = new HeadlessShell();
  const window = shell.openWindow(SPECIFICATION);
  await window.loaded;
  window.setTitle("Board‮");
  assertEquals(window.title, "Board");
  assertEquals(await window.evaluate("1 + 1"), null);
  window.close();
  await window.closed;
  assert(window.isClosed);
  assertEquals(shell.windows.length, 1);
});

Deno.test("the headless shell hides and shows, and its close button asks the app", async () => {
  const shell = new HeadlessShell();
  let asked = 0;
  let systemCloses = 0;
  const window = shell.openWindow({
    ...SPECIFICATION,
    onCloseRequest: () => void asked++,
    onSystemClose: () => void systemCloses++,
  });
  window.pressClose();
  assertEquals([asked, window.isClosed], [1, false]);
  window.hide();
  assertEquals(window.hidden, true);
  window.show();
  assertEquals([window.hidden, window.forwards], [false, 1]);
  window.closeBySystem();
  assertEquals([systemCloses, await window.closed], [1, "system"]);
  // A closed window neither hides nor shows.
  window.hide();
  window.show();
  assertEquals([window.hidden, window.forwards], [false, 1]);
  // Without a handler the close button closes.
  const plain = shell.openWindow(SPECIFICATION);
  plain.pressClose();
  assertEquals(await plain.closed, "app");
});

Deno.test("the deno desktop shell refuses to start outside deno desktop", () => {
  assertThrows(() => new DenoDesktopShell(undefined), ShellError, "not running under deno desktop");
  assertEquals(detectShell().name, "headless");
});

Deno.test("the deno desktop adapter drives a window through the runtime's API", async () => {
  // A stand-in for Deno.BrowserWindow that logs each call, so the test can check the adapter
  // makes exactly the calls it should, in order.
  const calls: string[] = [];
  class FakeWindow extends EventTarget {
    closedFlag = false;
    constructor(options: { title: string; width: number; height: number }) {
      super();
      calls.push(`new ${options.title} ${options.width}x${options.height}`);
    }
    navigate(url: string) {
      calls.push(`navigate ${url.slice(0, 22)}`);
      queueMicrotask(() => this.dispatchEvent(new Event("load")));
    }
    setTitle(title: string) {
      calls.push(`title ${title}`);
    }
    executeJs(script: string) {
      calls.push(`js ${script}`);
      return Promise.resolve(2);
    }
    bind(name: string) {
      calls.push(`bind ${name}`);
    }
    isClosed() {
      return this.closedFlag;
    }
    hide() {
      calls.push("hide");
    }
    show() {
      calls.push("show");
    }
    close() {
      this.closedFlag = true;
      calls.push("close");
      this.dispatchEvent(new Event("close"));
    }
  }
  const noPages = { start: () => null, add: () => null, replace: () => false, remove: () => {} };
  const shell = new DenoDesktopShell(FakeWindow, () => null, noPages, () => {});
  const window = shell.openWindow({ ...SPECIFICATION, title: "N‮otorious" });
  await window.loaded;
  assertEquals(window.chrome, "native");
  window.setTitle("Two");
  // A page loaded as a data: URL is not served, so a new page is navigated to at once.
  window.setPage("<!doctype html><p>next</p>");
  assertThrows(() => window.setPage(""), ShellError);
  assertEquals(await window.evaluate("1 + 1"), 2);
  window.close();
  window.close();
  await window.closed;
  assertEquals(calls, [
    "new Notorious 1200x800",
    "navigate data:text/html;charset",
    // Once loaded, the page is asked where it came from and whether it has its bindings.
    `js ${LOADED_PAGE_SCRIPT}`,
    "title Two",
    "navigate data:text/html;charset",
    "js 1 + 1",
    "close",
  ]);
});
