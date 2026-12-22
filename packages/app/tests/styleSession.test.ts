/**
 * @module
 * Tests of a style popover's session (#1708): choices shown over the ones made so far, merged into
 * one patch and set once when the session ends, so one session is one undo step; a session with
 * no choice sets nothing; prototype names stay data; and the toolbar's holder ends only the
 * session it holds.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { StyleSession, StyleSessions } from "../src/styleSession.ts";

/**
 * A session that records what it shows and what it sets.
 */
function recorded() {
  const shown: (Readonly<Record<string, unknown>> | null)[] = [];
  const set: Readonly<Record<string, unknown>>[] = [];
  const session = new StyleSession((patch) => shown.push(patch), (patch) => set.push(patch));
  return { session, shown, set };
}

Deno.test("style session: five colors tried, one change set when it ends", () => {
  const { session, shown, set } = recorded();
  for (const fill of ["pink", "blue", "red", "#1a2b3c", "green"]) session.choose({ fill });
  session.choose({ fillOpacity: 0.5 });
  assertEquals(set, [], "nothing set while the popover is open");
  assertEquals(shown.at(-1), { fill: "green", fillOpacity: 0.5 });
  assert(session.pending);
  assertEquals(session.end(), true);
  assertEquals(set, [{ fill: "green", fillOpacity: 0.5 }], "one change, one undo step");
  // Ended, it starts again empty: a second end sets nothing.
  assertEquals(session.end(), false);
  assertEquals(set.length, 1);
});

Deno.test("style session: a hover shows over the choices so far, and leaving shows them alone", () => {
  const { session, shown } = recorded();
  session.preview({ fill: "pink" });
  session.preview(null);
  assertEquals(shown, [{ fill: "pink" }, null], "before a choice, leaving takes the preview back");
  session.choose({ border: "blue" });
  session.preview({ fill: "red" });
  session.preview(null);
  assertEquals(shown.slice(2), [{ border: "blue" }, { border: "blue", fill: "red" }, {
    border: "blue",
  }]);
});

Deno.test("style session: an empty session sets nothing and says so", () => {
  const { session, set } = recorded();
  assertEquals(session.pending, false);
  assertEquals(session.end(), false);
  assertEquals(set, []);
  // A choice with no fields is no choice.
  session.choose({});
  assertEquals(session.end(), false);
});

Deno.test("hostile: prototype names in a choice stay data, and the prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    const { session, set } = recorded();
    for (const word of PROTOTYPE_WORDS) session.choose({ [word]: "pink" });
    session.choose(JSON.parse('{"__proto__": {"polluted": true}}'));
    assert(session.end());
    const patch = set[0] ?? {};
    for (const word of PROTOTYPE_WORDS) {
      assert(Object.hasOwn(patch, word), word);
    }
    assertEquals(Object.getPrototypeOf(patch), Object.prototype);
  });
});

Deno.test("style sessions: the toolbar ends the session it holds, once", () => {
  const sessions = new StyleSessions();
  const first = recorded();
  const release = sessions.hold(first.session);
  first.session.choose({ fill: "pink" });
  assertEquals(sessions.end(), true);
  assertEquals(first.set, [{ fill: "pink" }]);
  assertEquals(sessions.end(), false, "nothing held after it ends");
  release();
  // A popover that closes before the toolbar ends it lets go; a later end is of nothing.
  const second = recorded();
  const letGo = sessions.hold(second.session);
  letGo();
  second.session.choose({ fill: "red" });
  assertEquals(sessions.end(), false);
  assertEquals(second.set, []);
  // A stale release leaves a newer session held.
  const third = recorded();
  const stale = sessions.hold(second.session);
  sessions.hold(third.session);
  stale();
  third.session.choose({ fill: "blue" });
  assertEquals(sessions.end(), true);
  assertEquals(third.set, [{ fill: "blue" }]);
});
