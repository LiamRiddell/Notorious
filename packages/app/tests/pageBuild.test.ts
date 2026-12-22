/**
 * @module
 * Tests for keeping the page on the core's build: a page reads its own build from its meta
 * element, reloads once when the core serves another, and never for its own build, a page
 * with no build, another event, or data that is not a build id.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { PAGE_BUILD_META } from "@notorious/protocol";
import type { PageEvent } from "../src/bridge.ts";
import {
  type BuildDocument,
  type BuildHost,
  BuildWatch,
  documentBuild,
  RELOAD_DELAY_MS,
} from "../src/pageBuild.ts";

const OURS = "x".repeat(43) + "=";
const NEWER = "y".repeat(43) + "=";

/**
 * A document whose build meta element carries `content`, or which has none.
 */
function documentWith(content: string | null, absent = false): BuildDocument & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    querySelector: (selectors) => {
      asked.push(selectors);
      return absent ? null : { getAttribute: (name) => (name === "content" ? content : null) };
    },
  };
}

/**
 * A page host that records what the watch did.
 */
function host(build: string | null): BuildHost & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    build,
    announce: () => void log.push("announce"),
    reloadAfter: (milliseconds) => void log.push(`reload ${milliseconds}`),
  };
}

/**
 * An app topic event.
 */
function appEvent(name: string, data: unknown): PageEvent {
  return { topic: "app", name, data };
}

Deno.test("documentBuild reads the build meta element", () => {
  const document = documentWith(OURS);
  assertEquals(documentBuild(document), OURS);
  assertEquals(document.asked, [`meta[name="${PAGE_BUILD_META}"]`]);
});

Deno.test("documentBuild answers null for no document, no element, or not a build id", () => {
  assertEquals(documentBuild(null), null);
  assertEquals(documentBuild(undefined), null);
  assertEquals(documentBuild(documentWith(null, true)), null);
  assertEquals(documentBuild(documentWith(null)), null);
  const hostile = [
    "",
    OURS + "=",
    OURS.slice(1),
    "x".repeat(42) + "==",
    `${"x".repeat(42)}"=`,
    "<script>alert(1)</script>",
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const content of hostile) assertEquals(documentBuild(documentWith(content)), null, content);
});

Deno.test("build watch: the core's own build changes nothing", () => {
  const page = host(OURS);
  const watch = new BuildWatch(page);
  assertEquals(watch.hear(appEvent("app.build", { build: OURS })), false);
  assertEquals(page.log, []);
  assertEquals(watch.reloading, false);
});

Deno.test("build watch: another build tells the person, then reloads once", () => {
  const page = host(OURS);
  const watch = new BuildWatch(page);
  assertEquals(watch.hear(appEvent("app.build", { build: NEWER })), true);
  assertEquals(page.log, ["announce", `reload ${RELOAD_DELAY_MS}`]);
  assertEquals(watch.reloading, true);
  // A second build before the reload, or the same one again, starts no second reload.
  assertEquals(watch.hear(appEvent("app.build", { build: NEWER })), false);
  assertEquals(watch.hear(appEvent("app.build", { build: "z".repeat(43) + "=" })), false);
  assertEquals(page.log.length, 2);
});

Deno.test("build watch: a page that carries no build never reloads", () => {
  const page = host(null);
  const watch = new BuildWatch(page);
  assertEquals(watch.hear(appEvent("app.build", { build: NEWER })), false);
  assertEquals(page.log, []);
});

Deno.test("build watch: other events and unreadable builds are ignored", async () => {
  const page = host(OURS);
  const watch = new BuildWatch(page);
  const ignored = [
    appEvent("app.snapshot", { build: NEWER }),
    appEvent("app.changed", {}),
    appEvent("app.build", null),
    appEvent("app.build", {}),
    appEvent("app.build", { build: 7 }),
    appEvent("app.build", { build: "" }),
    appEvent("app.build", { build: NEWER, extra: 1 }),
    appEvent("app.build", { build: `${NEWER}<script>` }),
    appEvent("app.build", [NEWER]),
    ...PROTOTYPE_WORDS.map((word) => appEvent("app.build", { build: word })),
    ...PROTOTYPE_WORDS.map((word) => appEvent(word, { build: NEWER })),
    appEvent("app.build", JSON.parse(`{"__proto__":{"build":"${NEWER}"}}`)),
  ];
  await expectPrototypeUntouched(() => {
    for (const event of ignored) assertEquals(watch.hear(event), false, JSON.stringify(event));
    return Promise.resolve();
  });
  assertEquals(page.log, []);
});
