/**
 * @module
 * Recently deleted's Restore buttons (#1195): each is named for what it brings back, a second
 * press while one runs sends nothing, and a refused restore is said instead of dropped.
 */
import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { RecentlyDeleted, restoreLabel, restoreOnce } from "../src/vaultHome/homeEntryMenu.tsx";
import type { Removal } from "../src/types.ts";
import { BridgeError } from "../src/bridge.ts";

const JAPAN: Removal = {
  id: "r1",
  removedAt: "2026-10-06T11:00:00.000Z",
  kind: "project",
  name: "Japan trip",
  parent: null,
  boards: 2,
};
const PACKING: Removal = { ...JAPAN, id: "r2", kind: "board", name: "Packing list", boards: 1 };

/**
 * Every value one attribute takes in the markup, in order.
 */
function attributes(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map((match) => match[1] ?? "");
}

/**
 * A report that keeps every call, for reading back.
 */
function recorder(): {
  busy: boolean[];
  refused: boolean[];
  report: { busy: (busy: boolean) => void; refused: (refused: boolean) => void };
} {
  const busy: boolean[] = [];
  const refused: boolean[] = [];
  return {
    busy,
    refused,
    report: { busy: (value) => busy.push(value), refused: (value) => refused.push(value) },
  };
}

Deno.test("restoreLabel: names what the button brings back", () => {
  assertEquals(restoreLabel(JAPAN), "Restore Japan trip");
  assertEquals(restoreLabel(PACKING), "Restore Packing list");
  assertEquals(restoreLabel({ kind: "board", name: "  Budget  " }), "Restore Budget");
});

Deno.test("restoreLabel: a blank name says what it was", () => {
  assertEquals(restoreLabel({ kind: "project", name: "" }), "Restore unnamed project");
  assertEquals(restoreLabel({ kind: "board", name: " \t\r\n" }), "Restore unnamed board");
});

Deno.test("restoreLabel: hostile names are words, never a message or a prototype key", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
      const label = restoreLabel({ kind: "board", name });
      assert(label.startsWith("Restore "), `"${label.slice(0, 40)}" starts with Restore`);
      if (name.trim() !== "") assertStringIncludes(label, name.trim());
    }
  });
});

Deno.test("Recently deleted: two removals have distinct accessible names", () => {
  const html = renderToStaticMarkup(
    <RecentlyDeleted removed={[JAPAN, PACKING]} restore={() => Promise.resolve()} />,
  );
  assertEquals(attributes(html, "aria-label").slice(1), [
    "Restore Japan trip",
    "Restore Packing list",
  ]);
  // Each button is described by its own row's line, and the line is there.
  const described = attributes(html, "aria-describedby");
  assertEquals(described.length, 2);
  assert(described[0] !== described[1]);
  for (const id of described) assertStringIncludes(html, `id="${id}"`);
  assertFalse(html.includes('role="alert"'));
});

Deno.test("Recently deleted: a script-shaped name stays text in the label", () => {
  const html = renderToStaticMarkup(
    <RecentlyDeleted
      removed={[{ ...JAPAN, name: '"><img src=x onerror=alert(1)>' }]}
      restore={() => Promise.resolve()}
    />,
  );
  assertFalse(html.includes("<img"));
  assertStringIncludes(html, "Restore &quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
});

Deno.test("restoreOnce: busy while it runs, then idle", async () => {
  const guard = { current: false };
  const seen = recorder();
  let sent = 0;
  await restoreOnce(guard, () => {
    sent += 1;
    return Promise.resolve();
  }, seen.report);
  assertEquals(sent, 1);
  assertEquals(seen.busy, [true, false]);
  assertEquals(seen.refused, [false]);
  assertFalse(guard.current);
});

Deno.test("restoreOnce: a double press sends one restore", async () => {
  const guard = { current: false };
  const seen = recorder();
  let sent = 0;
  let finish = () => {};
  const restore = () => {
    sent += 1;
    return new Promise<void>((resolve) => (finish = resolve));
  };
  const first = restoreOnce(guard, restore, seen.report);
  await Promise.resolve();
  await restoreOnce(guard, restore, seen.report);
  assertEquals(sent, 1);
  assertEquals(seen.busy, [true]);
  finish();
  await first;
  assertEquals(seen.busy, [true, false]);
  // Once it settles, the next press sends again.
  const again = restoreOnce(guard, restore, seen.report);
  await Promise.resolve();
  finish();
  await again;
  assertEquals(sent, 2);
});

Deno.test("restoreOnce: a refusal is reported, and the next press clears it", async () => {
  const guard = { current: false };
  const seen = recorder();
  await restoreOnce(
    guard,
    () => Promise.reject(new BridgeError("This can no longer be restored")),
    seen.report,
  );
  assertEquals(seen.refused, [false, true]);
  assertEquals(seen.busy, [true, false]);
  await restoreOnce(guard, () => Promise.resolve(), seen.report);
  assertEquals(seen.refused, [false, true, false]);
});

Deno.test("restoreOnce: a restore that throws at once is refused, never thrown", async () => {
  const guard = { current: false };
  const seen = recorder();
  await restoreOnce(guard, () => {
    throw new BridgeError("core gone");
  }, seen.report);
  assertEquals(seen.refused, [false, true]);
  assertFalse(guard.current);
});

Deno.test("restoreOnce: a failure that is not the core's is shown refused and thrown on", async () => {
  const guard = { current: false };
  const seen = recorder();
  await assertRejects(
    () =>
      restoreOnce(guard, () => {
        throw new TypeError("a fault of the page");
      }, seen.report),
    TypeError,
    "a fault of the page",
  );
  assertEquals(seen.refused, [false, true]);
  assertEquals(seen.busy, [true, false]);
  assertFalse(guard.current, "the next press can restore");
});
