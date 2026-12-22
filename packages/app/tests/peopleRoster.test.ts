/**
 * @module
 * Who the people bar shows and what its menus offer (#151, ADR-0152). Ordinary: people before
 * agents, three shown and a count, a person's menu running Go to their cursor between the rows
 * the plugins add (the presence plugin's, tested there), the list of everyone, idle after a minute. Boundary: nobody, exactly three, four, the list's last
 * row, a minute to the millisecond, a pointer at the edge of what centering takes. Hostile:
 * prototype names as sessions and names, markup and reordering characters in a name, pointers
 * that are not finite, ten thousand people.
 */
import { assert, assertEquals } from "@std/assert";
import { ownField } from "@notorious/validation";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MENU_ROWS, menuEntryAt, menuRows } from "../src/overlays.tsx";
import {
  ActivityClock,
  avatarOf,
  cursorPoint,
  EVERYONE_LISTED,
  everyoneEntries,
  IDLE_AFTER_MS,
  ownLabel,
  PEOPLE_SHOWN,
  peopleFirst,
  personDescription,
  personEntries,
  personLabel,
  personName,
  type PersonRows,
  rosterOf,
} from "../src/peopleRoster.ts";
import type { PageCall } from "../src/toolSlots.ts";
import type { PresenceEntry } from "../src/types.ts";

/**
 * Someone on the board: a person unless `kind` says agent, pointing nowhere.
 */
function peer(session: string, name = session, fields: Partial<PresenceEntry> = {}): PresenceEntry {
  return { session, name, kind: "person", cursor: null, selection: [], ...fields };
}

/**
 * A runner that records each call.
 */
function recorder() {
  const calls: PageCall[] = [];
  return { calls, run: (call: PageCall) => void calls.push(call) };
}

const AYO = peer("s-ayo", "Ayo", { cursor: { x: 120, y: -40 } });
const BEA = peer("s-bea", "Bea");
const AGENT = peer("s-agent", "Research agent", { kind: "agent" });

Deno.test("roster: people before agents, each in the order they arrived", () => {
  const order = peopleFirst([AGENT, AYO, peer("a2", "Writer", { kind: "agent" }), BEA]);
  assertEquals(order.map((entry) => entry.name), ["Ayo", "Bea", "Research agent", "Writer"]);
});

Deno.test("roster: three avatars, the rest counted behind +N", () => {
  assertEquals(rosterOf([]), { shown: [], more: 0 });
  assertEquals(rosterOf([AYO]).more, 0);
  const three = rosterOf([AGENT, AYO, BEA]);
  assertEquals(three.shown.map((entry) => entry.name), ["Ayo", "Bea", "Research agent"]);
  assertEquals(three.more, 0, "exactly three need no count");
  const four = rosterOf([AGENT, AYO, BEA, peer("s4", "Cai")]);
  assertEquals(four.shown.length, PEOPLE_SHOWN);
  assertEquals(four.more, 1);
  assert(!four.shown.includes(AGENT), "the agent is the one counted");
  const twelve = rosterOf(Array.from({ length: 12 }, (_, index) => peer(`s${index}`)));
  assertEquals(twelve.more, 9);
});

Deno.test("roster: an avatar says the name, an agent, and idle", () => {
  assertEquals(personLabel(AYO, false), "Ayo");
  assertEquals(personLabel(AGENT, false), "Research agent, agent");
  assertEquals(personLabel(AGENT, true), "Research agent, agent, idle");
  assertEquals(personDescription(AYO, false), "Person");
  assertEquals(personDescription(AGENT, true), "Agent, idle");
  assertEquals(avatarOf(AGENT), { name: "Research agent", icon: "bot" });
  assertEquals(avatarOf(AYO), { name: "Ayo" });
});

Deno.test("roster: hostile: names are plain text, never empty, never reordered", () => {
  assertEquals(personName(""), "Someone");
  assertEquals(personName(" \t\n "), "Someone");
  assertEquals(personName("<b>Ayo</b>"), "<b>Ayo</b>", "markup stays text for React to escape");
  assertEquals(personName("Ayo‮gnp.exe"), "Ayognp.exe", "a direction override is dropped");
  assertEquals(personName("Ayo‏\u0000"), "Ayo");
  assertEquals([...personName("\u{1F600}".repeat(200))].length, 64);
  for (const name of TEXT_EDGES) {
    const shown = personName(name);
    assert(shown.length > 0 && shown.isWellFormed(), JSON.stringify(name));
    assert([...shown].length <= 64);
  }
});

/**
 * Rows a plugin adds around Go to their cursor, each running a probe command for the person.
 */
function probeRows(target: PresenceEntry, run: (call: PageCall) => void): PersonRows {
  const row = (label: string) => ({
    label,
    run: () => run({ command: `probe.${label}`, input: { session: target.session } }),
  });
  return { first: [row("first")], last: [row("last")] };
}

Deno.test("person menu: Go to their cursor runs a view command, between the plugins' rows", () => {
  const { calls, run } = recorder();
  assertEquals(personEntries(AYO, run).map((entry) => entry.label), ["Go to their cursor"]);
  const entries = personEntries(AYO, run, probeRows(AYO, run));
  assertEquals(entries.map((entry) => entry.label), ["first", "Go to their cursor", "last"]);
  for (const entry of entries) entry.run?.();
  assertEquals(calls, [
    { command: "probe.first", input: { session: "s-ayo" } },
    { command: "app.view.center_on", input: { x: 120, y: -40 } },
    { command: "probe.last", input: { session: "s-ayo" } },
  ]);
});

Deno.test("person menu: boundary: no pointer, or one past what centering takes, is dimmed", () => {
  const { calls, run } = recorder();
  const without = personEntries(BEA, run)[0];
  assertEquals(without?.disabled, true);
  assertEquals(without?.hint, "Not on the board");
  without?.run?.();
  assertEquals(calls, []);
  assertEquals(cursorPoint(peer("e", "E", { cursor: { x: 1e9, y: -1e9 } })), { x: 1e9, y: -1e9 });
  assertEquals(cursorPoint(peer("e", "E", { cursor: { x: 1e9 + 1, y: 0 } })), null);
});

Deno.test("person menu: hostile: a pointer that is not a finite number goes nowhere", () => {
  for (const value of NUMERIC_EDGES) {
    const point = cursorPoint(peer("e", "E", { cursor: { x: value, y: 0 } }));
    const fine = Number.isFinite(value) && Math.abs(value) <= 1e9;
    assertEquals(point !== null, fine, String(value));
  }
});

Deno.test("everyone: a row each, named, with the kind and idle under it and the menu inside", () => {
  const { calls, run } = recorder();
  const entries = everyoneEntries(
    [AGENT, AYO, BEA],
    (session) => session === "s-bea",
    run,
    (one) => probeRows(one, run),
  );
  assertEquals(entries.map((entry) => entry.label), ["Ayo", "Bea", "Research agent"]);
  assertEquals(entries.map((entry) => entry.description), ["Person", "Person, idle", "Agent"]);
  assertEquals(entries[2]?.avatar, { name: "Research agent", icon: "bot" });
  // The kit's menu reports a submenu row by its path: Ayo's first row is "0.0".
  menuEntryAt(entries, "0.0")?.run?.();
  menuEntryAt(entries, "0.1")?.run?.();
  assertEquals(calls.map((call) => call.command), ["probe.first", "app.view.center_on"]);
  const rows = menuRows(entries);
  assertEquals(ownField(rows[0], "type"), "submenu");
  assertEquals(ownField(rows[0], "avatar"), { name: "Ayo" });
});

Deno.test("everyone: boundary: past the list's length the last row counts the rest", () => {
  const many = Array.from({ length: EVERYONE_LISTED + 51 }, (_, index) => peer(`s${index}`));
  const entries = everyoneEntries(many, () => false, () => {});
  assertEquals(entries.length, EVERYONE_LISTED + 1);
  assertEquals(entries.at(-1), { label: "and 51 more", type: "label" });
  // Every row and its submenu fit the kit's limits, so none is cut off silently.
  const rows = menuRows(entries);
  assertEquals(rows.length, EVERYONE_LISTED + 1);
  assert(rows.length <= MENU_ROWS.perMenu);
  const exactly = everyoneEntries(many.slice(0, EVERYONE_LISTED), () => false, () => {});
  assertEquals(exactly.length, EVERYONE_LISTED, "a full list needs no count");
});

Deno.test("activity: idle after a minute without a change; a change wakes them", () => {
  const clock = new ActivityClock();
  clock.seen([AYO, BEA], 0);
  assert(!clock.idle("s-ayo", IDLE_AFTER_MS - 1));
  assert(clock.idle("s-ayo", IDLE_AFTER_MS), "a minute to the millisecond");
  assertEquals(clock.nextIdle(1_000), IDLE_AFTER_MS - 1_000);
  // The same presence again is no activity; a moved pointer is.
  clock.seen([AYO, BEA], 30_000);
  clock.seen([{ ...AYO, cursor: { x: 121, y: -40 } }, BEA], 50_000);
  assert(clock.idle("s-bea", IDLE_AFTER_MS));
  assert(!clock.idle("s-ayo", IDLE_AFTER_MS));
  assertEquals(clock.nextIdle(IDLE_AFTER_MS), 50_000, "Ayo goes idle next");
  // A new selection or view counts too.
  clock.seen([{ ...AYO, cursor: { x: 121, y: -40 } }, { ...BEA, selection: ["b1"] }], 70_000);
  assert(!clock.idle("s-bea", 70_000));
});

Deno.test("activity: whoever leaves is forgotten; someone unseen is not idle", () => {
  const clock = new ActivityClock();
  clock.seen([AYO], 0);
  clock.seen([], 1);
  assert(!clock.idle("s-ayo", 10 * IDLE_AFTER_MS));
  assertEquals(clock.nextIdle(1), null);
  // Back again, the clock starts over.
  clock.seen([AYO], 100_000);
  assert(!clock.idle("s-ayo", 100_000 + IDLE_AFTER_MS - 1));
});

Deno.test("roster: hostile: prototype names as sessions and names are plain people", async () => {
  await expectPrototypeUntouched(() => {
    const peers = PROTOTYPE_WORDS.map((word) => peer(word, word));
    const clock = new ActivityClock();
    clock.seen(peers, 0);
    for (const word of PROTOTYPE_WORDS) {
      assert(clock.idle(word, IDLE_AFTER_MS), word);
      assertEquals(personName(word), word);
    }
    assert(!clock.idle("someone else", IDLE_AFTER_MS));
    const { calls, run } = recorder();
    const rowsOf = (one: PresenceEntry) => probeRows(one, run);
    for (const entry of everyoneEntries(peers, () => false, run, rowsOf)) entry.items?.[0]?.run?.();
    assertEquals(calls.map((call) => ownField(call.input, "session")), [...PROTOTYPE_WORDS]);
  });
});

Deno.test("roster: hostile: ten thousand people cost under 20 ms a presence change", () => {
  const peers = Array.from(
    { length: 10_000 },
    (_, index) => peer(`s${index}`, `P${index}`, { kind: index % 2 === 0 ? "person" : "agent" }),
  );
  const clock = new ActivityClock();
  clock.seen(peers, 0);
  const start = performance.now();
  for (let round = 1; round <= 20; round++) {
    const moved = peers.map((entry, index) =>
      index === 0 ? { ...entry, cursor: { x: round, y: 0 } } : entry
    );
    clock.seen(moved, round);
    rosterOf(moved);
    clock.nextIdle(round);
  }
  const each = (performance.now() - start) / 20;
  assert(each < 20, `${each} ms a change`);
  assertEquals(rosterOf(peers).more, 10_000 - PEOPLE_SHOWN);
});

Deno.test("people roster: the person's own avatar reads as theirs (#151)", () => {
  assertEquals(ownLabel("Sam"), "Sam (you)");
  assertEquals(ownLabel("   "), "Someone (you)", "a blank name still reads");
  assertEquals(
    ownLabel("<b>Sam</b>\u202e"),
    "<b>Sam</b> (you)",
    "reordering removed, markup kept as text",
  );
});

Deno.test("people roster: hostile: prototype words as the person's own name stay names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(ownLabel(word), `${word} (you)`);
  });
});
