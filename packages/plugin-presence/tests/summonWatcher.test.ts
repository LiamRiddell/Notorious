/**
 * @module
 * Hearing "Bring everyone to me" (#151, ADR-0153). Ordinary: a person whose count changes has
 * summoned; an unchanged count has not. Boundary: someone first seen sets their count without
 * summoning, a count that starts again from 1 past its limit still summons, two summonses exactly
 * SUMMON_GAP_MS apart are both heard, and of several at once the last in the list wins. Hostile:
 * an agent's count, a writer changing its count every frame, prototype names as sessions, a name
 * shaped like markup or empty, and ten thousand people.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_SUMMONS } from "@notorious/protocol";
import { SUMMON_GAP_MS, summonedText, SummonWatcher } from "../src/summonWatcher.ts";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * A person with session `session` who has summoned `summon` times, or never.
 */
function person(session: string, summon?: number, kind: "person" | "agent" = "person") {
  const entry: PresenceEntry = { session, name: session, kind, cursor: null, selection: [] };
  return summon === undefined ? entry : { ...entry, summon };
}

Deno.test("summons: a changed count is a summons; first sight and an unchanged count are not", () => {
  const watcher = new SummonWatcher();
  assertEquals(watcher.heard([person("ayo", 3)], 0), null, "first seen, a summons made before");
  assertEquals(watcher.heard([person("ayo", 3)], 10_000), null, "unchanged");
  assertEquals(watcher.heard([person("ayo", 4)], 20_000)?.session, "ayo");
  assertEquals(watcher.heard([person("ayo", 4)], 30_000), null, "heard once");
  // A writer that never summoned, then does, is heard.
  watcher.heard([person("ayo", 4), person("bea")], 40_000);
  assertEquals(watcher.heard([person("ayo", 4), person("bea", 1)], 50_000)?.session, "bea");
});

Deno.test("summons: boundary: a count past its limit starts again and still counts", () => {
  const watcher = new SummonWatcher();
  watcher.heard([person("ayo", MAX_SUMMONS)], 0);
  assertEquals(watcher.heard([person("ayo", 1)], 10_000)?.session, "ayo");
});

Deno.test("summons: boundary: the gap, to the millisecond, and the last of several", () => {
  const watcher = new SummonWatcher();
  watcher.heard([person("ayo", 0), person("bea", 0)], 0);
  assertEquals(watcher.heard([person("ayo", 1)].concat(person("bea", 0)), 10_000)?.session, "ayo");
  assertEquals(
    watcher.heard([person("ayo", 2), person("bea", 0)], 10_000 + SUMMON_GAP_MS - 1),
    null,
    "too soon after the last",
  );
  assertEquals(
    watcher.heard([person("ayo", 3), person("bea", 0)], 10_000 + SUMMON_GAP_MS)?.session,
    "ayo",
    "exactly the gap later",
  );
  assertEquals(watcher.heard([person("ayo", 4), person("bea", 1)], 20_000)?.session, "bea");
});

Deno.test("summons: whoever leaves is forgotten, and back again is first seen", () => {
  const watcher = new SummonWatcher();
  watcher.heard([person("ayo", 1)], 0);
  watcher.heard([], 1_000);
  assertEquals(watcher.heard([person("ayo", 2)], 10_000), null);
});

Deno.test("summons: hostile: an agent's count and a count changing every frame", () => {
  const watcher = new SummonWatcher();
  watcher.heard([person("bot", 0, "agent")], 0);
  assertEquals(watcher.heard([person("bot", 1, "agent")], 10_000), null, "agents do not summon");
  watcher.heard([person("ayo", 0)], 0);
  let heard = 0;
  // A hostile writer bumping its count every frame for ten seconds is heard once per gap.
  for (let frame = 1; frame <= 600; frame++) {
    if (watcher.heard([person("ayo", frame)], 10_000 + frame * 16) !== null) heard++;
  }
  assertEquals(heard, Math.ceil((600 * 16) / SUMMON_GAP_MS));
});

Deno.test("summons: hostile: prototype names are plain sessions", async () => {
  await expectPrototypeUntouched(() => {
    const watcher = new SummonWatcher();
    watcher.heard(PROTOTYPE_WORDS.map((word) => person(word, 0)), 0);
    const heard = watcher.heard(PROTOTYPE_WORDS.map((word) => person(word, 1)), 10_000);
    assertEquals(heard?.session, PROTOTYPE_WORDS.at(-1));
  });
});

Deno.test("summons: what the board says, with markup kept as text and an empty name", () => {
  assertEquals(summonedText("Ayo"), "Ayo brought everyone to their view");
  assertEquals(summonedText("  "), "Someone brought everyone to their view");
  assertEquals(summonedText("<b>Ayo</b>"), "<b>Ayo</b> brought everyone to their view");
});

Deno.test("summons: hostile: ten thousand people take under 20 ms a presence change", () => {
  const watcher = new SummonWatcher();
  const peers = Array.from({ length: 10_000 }, (_, index) => person(`s${index}`, 0));
  watcher.heard(peers, 0);
  const start = performance.now();
  for (let round = 1; round <= 20; round++) {
    watcher.heard(
      peers.map((peer, index) => index === 0 ? { ...peer, summon: round } : peer),
      round * 3_000,
    );
  }
  const each = (performance.now() - start) / 20;
  assert(each < 20, `${each} ms a change`);
});
