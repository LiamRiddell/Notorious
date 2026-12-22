/**
 * @module
 * The presence plugin's rows in the people bar's menus (#151, #153, #184, ADR-0373). Ordinary:
 * Follow before the board's row and Bring to me after it, the person's own Bring everyone to me.
 * Boundary: the one followed offers Stop following, someone brought by name or with everyone
 * offers Stop bringing, someone else brought does not. Hostile: prototype names as sessions, and
 * the rows drawn again when what they read changes.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { PageCall, PresenceEntry } from "@notorious/app/plugin";
import { bringEntry, followEntry, ownEntries, presencePeople } from "../src/presencePeople.ts";
import { PresenceShownStore } from "../src/presenceShown.ts";

/**
 * Someone on the board: a person unless `kind` says agent, pointing nowhere.
 */
function peer(session: string, name = session, kind: PresenceEntry["kind"] = "person") {
  const entry: PresenceEntry = { session, name, kind, cursor: null, selection: [] };
  return entry;
}

/**
 * A runner that records each call.
 */
function recorder() {
  const calls: PageCall[] = [];
  return { calls, run: (call: PageCall) => void calls.push(call) };
}

const AYO = peer("s-ayo", "Ayo");
const AGENT = peer("s-agent", "Research agent", "agent");

Deno.test("people rows: Follow comes first, Bring to me last, each running its view command", () => {
  const { calls, run } = recorder();
  const rows = presencePeople(new PresenceShownStore()).person(AYO, run);
  assertEquals(rows.first.map((row) => row.label), ["Follow"]);
  assertEquals(rows.last.map((row) => row.label), ["Bring to me"]);
  rows.first[0]?.run?.();
  rows.last[0]?.run?.();
  assertEquals(calls, [
    { command: "app.view.follow", input: { session: "s-ayo" } },
    { command: "app.view.summon", input: { sessions: ["s-ayo"] } },
  ]);
});

Deno.test("people rows: the one followed offers Stop following", () => {
  const { calls, run } = recorder();
  const first = followEntry(AYO, "s-ayo", run);
  assertEquals(first.label, "Stop following");
  first.run?.();
  assertEquals(calls, [{ command: "app.view.unfollow", input: {} }]);
  assertEquals(followEntry(AYO, "s-bea", run).label, "Follow", "following someone else");
});

Deno.test("people rows: Stop bringing releases; an agent is brought along (#184, #1254)", () => {
  const { calls, run } = recorder();
  const brought = bringEntry(AYO, { everyone: false, sessions: [AYO.session] }, run);
  assertEquals(brought.label, "Stop bringing");
  brought.run?.();
  assertEquals(calls, [{ command: "app.view.release", input: {} }]);
  assertEquals(bringEntry(AYO, { everyone: true, sessions: [] }, run).label, "Stop bringing");
  const other = bringEntry(AYO, { everyone: false, sessions: ["s-other"] }, run);
  assertEquals(other.label, "Bring to me", "someone else being brought does not release them");
  assertEquals(bringEntry(AYO, null, run).description, "Their view follows yours");
  // An agent is brought too (#1254): it has no screen, so it is told where the person looks.
  const agent = bringEntry(AGENT, null, run);
  assertEquals(agent.label, "Bring to me");
  assertEquals(agent.description, "They are told where you are looking");
  agent.run?.();
  assertEquals(calls.at(-1), { command: "app.view.summon", input: { sessions: [AGENT.session] } });
});

Deno.test("people rows: the person's own menu brings everyone, or stops bringing (#151)", () => {
  const { calls, run } = recorder();
  const entries = ownEntries(run);
  assertEquals(entries.map((entry) => entry.label), ["Bring everyone to me"]);
  entries[0]?.run?.();
  assertEquals(calls, [{ command: "app.view.summon", input: {} }]);
  assertEquals(ownEntries(run, { everyone: true, sessions: [] })[0]?.label, "Stop bringing people");
});

Deno.test("people rows: they read the shown presence, and say when it changes", () => {
  const shown = new PresenceShownStore();
  const rows = presencePeople(shown);
  const { run } = recorder();
  let told = 0;
  const stop = rows.subscribe(() => void (told += 1));
  const by = {};
  shown.set(by, { following: { session: "s-ayo", name: "Ayo", kind: "person" } });
  assertEquals(rows.person(AYO, run).first[0]?.label, "Stop following");
  shown.set(by, { bringing: { everyone: true, sessions: [] } });
  assertEquals(rows.own(run)[0]?.label, "Stop bringing people");
  assertEquals(rows.person(AYO, run).last[0]?.label, "Stop bringing");
  assertEquals(told, 2);
  stop();
  shown.clear(by);
  assertEquals(told, 2, "nothing heard after stopping");
  assertEquals(rows.person(AYO, run).first[0]?.label, "Follow");
});

Deno.test("people rows: hostile: prototype names as sessions are plain people", async () => {
  await expectPrototypeUntouched(() => {
    const { calls, run } = recorder();
    const rows = presencePeople(new PresenceShownStore());
    for (const word of PROTOTYPE_WORDS) rows.person(peer(word), run).first[0]?.run?.();
    assertEquals(calls.map((call) => Reflect.get(Object(call.input), "session")), [
      ...PROTOTYPE_WORDS,
    ]);
    assert(calls.every((call) => call.command === "app.view.follow"));
  });
});
