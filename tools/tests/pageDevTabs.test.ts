/**
 * @module
 * One bridge for each tab of the development server (../pageDevTabs.ts, parity_08): two tabs
 * never share one, a tab keeps its bridge across calls, an idle tab and the oldest past the limit
 * are let go, and a request that names no tab, or one that does not read, is refused before any
 * bridge sees it.
 */
import { assert, assertEquals, assertNotStrictEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { answer, BINDINGS_SHIM, type DevelopmentEnds, PAGE_DEV_PORT } from "../pageDev.ts";
import { MAX_TABS, TAB_IDLE_MS, TabBridges, tabOf } from "../pageDevTabs.ts";

/**
 * A stand-in bridge that counts its closes.
 */
function stubBridge() {
  return {
    closed: 0,
    close() {
      this.closed++;
    },
  };
}

Deno.test("page tabs: two tabs get two bridges, and a tab keeps its own", () => {
  const tabs = new TabBridges(stubBridge);
  const first = tabs.of("tab-aaaaaaaa");
  const second = tabs.of("tab-bbbbbbbb");
  assertNotStrictEquals(first, second);
  assertStrictEquals(tabs.of("tab-aaaaaaaa"), first);
  assertEquals(tabs.size, 2);
  tabs.close();
  assertEquals([first.closed, second.closed, tabs.size], [1, 1, 0]);
});

Deno.test("page tabs: an idle tab is let go, and calling again starts it a new bridge", () => {
  let now = 0;
  const tabs = new TabBridges(stubBridge, () => now);
  const idle = tabs.of("tab-aaaaaaaa");
  const busy = tabs.of("tab-bbbbbbbb");
  now = TAB_IDLE_MS;
  assertStrictEquals(tabs.of("tab-bbbbbbbb"), busy, "exactly at the limit it is kept");
  now = TAB_IDLE_MS + 1;
  tabs.of("tab-bbbbbbbb");
  assertEquals(idle.closed, 1, "the idle tab is let go");
  assertEquals(busy.closed, 0);
  const again = tabs.of("tab-aaaaaaaa");
  assertNotStrictEquals(again, idle);
});

Deno.test("page tabs: past the limit the tab heard from longest ago is let go", () => {
  const tabs = new TabBridges(stubBridge, () => 0, 3);
  const made = ["tab-00000001", "tab-00000002", "tab-00000003"].map((tab) => tabs.of(tab));
  tabs.of("tab-00000001");
  tabs.of("tab-00000004");
  assertEquals(made.map((bridge) => bridge.closed), [0, 1, 0]);
  assertEquals(tabs.size, 3);
  assertEquals(new TabBridges(stubBridge, () => 0, 0).of("tab-00000001").closed, 0, "one at least");
  assert(MAX_TABS >= 2);
});

Deno.test("page tabs: hostile: only a short run of letters, digits and dashes names a tab", async () => {
  const url = (tab: string) => {
    const made = new URL("http://127.0.0.1/bridge/events");
    made.searchParams.set("tab", tab);
    return made;
  };
  assertEquals(tabOf(url(crypto.randomUUID())) !== null, true);
  assertEquals(tabOf(new URL("http://127.0.0.1/bridge/events")), null);
  await expectPrototypeUntouched(() => {
    for (
      const tab of [
        ...TEXT_EDGES,
        ...PROTOTYPE_WORDS,
        "short",
        "x".repeat(65),
        "tab/../../x",
        "tab 0000001",
      ]
    ) {
      const read = tabOf(url(tab));
      if (read !== null) assert(/^[A-Za-z0-9-]{8,64}$/.test(read), tab.slice(0, 20));
    }
    // A prototype name that reads as a tab is only a key: each gets a bridge of its own.
    const tabs = new TabBridges(stubBridge, () => 0, 64);
    const named = PROTOTYPE_WORDS.flatMap((word) => {
      const tab = tabOf(url(word));
      return tab === null ? [] : [tabs.of(tab)];
    });
    assertEquals(new Set(named).size, named.length);
    assertEquals(tabOf(url("__proto__")), null);
  });
});

Deno.test("answer: each tab's calls reach its own bridge, and a call naming no tab is refused", async () => {
  // A stand-in server whose every tab's bridge says which tab reached it.
  const reached: string[] = [];
  const ends: DevelopmentEnds = {
    source: { html: "<!doctype html>", second: "" },
    bridgeOf: (tab) => ({
      receive: () => {
        reached.push(`request ${tab}`);
        return Promise.resolve({ type: "reply", id: 1, ok: true, value: null });
      },
      next: () => {
        reached.push(`events ${tab}`);
        return Promise.resolve({ cursor: 0, events: [], restart: true });
      },
    }),
  };
  // Calls naming a tab reach that tab's bridge; a call naming none, or one that does not read,
  // is refused before any bridge sees it.
  const call = async (path: string) => {
    const url = `http://127.0.0.1:${PAGE_DEV_PORT}${path}`;
    const reply = await answer(new Request(url, { method: "POST", body: "1" }), ends);
    await reply.body?.cancel();
    return reply.status;
  };
  assertEquals(await call("/bridge/request?tab=tab-aaaaaaaa"), 200);
  assertEquals(await call("/bridge/events?tab=tab-bbbbbbbb"), 200);
  for (const path of ["/bridge/request", "/bridge/events?tab=", "/bridge/events?tab=__proto__"]) {
    assertEquals(await call(path), 400, path);
  }
  assertEquals(reached, ["request tab-aaaaaaaa", "events tab-bbbbbbbb"]);
});

Deno.test("bindings shim: every bridge call names the tab", () => {
  assert(BINDINGS_SHIM.includes('"?tab=" + tab'));
  assert(BINDINGS_SHIM.includes("sessionStorage"));
});
