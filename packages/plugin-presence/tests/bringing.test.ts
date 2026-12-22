/**
 * @module
 * The rules behind bringing people to your view (#184, ADR-0227). Ordinary: a person's `bring`
 * addresses everyone else or the sessions it names, and the banner and notices say so.
 * Boundary: the person's own entry never addresses anyone, an agent's bring does (the board's actor sets it), the sessions named are
 * deduplicated and capped, naming only oneself brings no one, a blank name still reads.
 * Hostile: prototype names as sessions and names, markup-shaped names kept as text, and a
 * thousand people addressed at once.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_BROUGHT } from "@notorious/protocol";
import {
  addressedBy,
  bringFor,
  bringingText,
  bringsTo,
  broughtText,
  followersOf,
  notFollowing,
  notFollowingText,
  noticeText,
  releasedText,
} from "../src/bringing.ts";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * Someone on the board bringing `bring`, or no one.
 */
function entry(
  session: string,
  bring?: PresenceEntry["bring"],
  kind: PresenceEntry["kind"] = "person",
  name = session,
): PresenceEntry {
  return { session, name, kind, cursor: null, selection: [], ...(bring ? { bring } : {}) };
}

Deno.test("bringing: everyone addresses every other person; named sessions only those", () => {
  const everyone = entry("s1", { everyone: true, sessions: [] });
  const named = entry("s2", { everyone: false, sessions: ["s3"] });
  assertEquals(bringsTo(everyone, "s3"), true);
  assertEquals(bringsTo(named, "s3"), true);
  assertEquals(bringsTo(named, "s4"), false);
  assertEquals(bringsTo(entry("s5"), "s3"), false, "bringing no one");
  assertEquals(addressedBy([everyone, named, entry("s5")], "s3").map((one) => one.session), [
    "s1",
    "s2",
  ]);
});

Deno.test("bringing: the person's own entry addresses no one, an agent's bring addresses the sessions it names", () => {
  const own = entry("s3", { everyone: true, sessions: [] });
  const agent = entry("s9", { everyone: true, sessions: [] }, "agent");
  assertEquals(bringsTo(own, "s3"), false);
  assertEquals(bringsTo(agent, "s3"), true);
  assertEquals(bringsTo(entry("s9", { everyone: false, sessions: ["s4"] }, "agent"), "s3"), false);
  assertEquals(bringsTo(entry("s9", undefined, "agent"), "s3"), false);
  assertEquals(
    bringsTo(entry("s1", { everyone: true, sessions: [] }), null),
    false,
    "no session yet",
  );
});

Deno.test("bringing: bringFor brings everyone, or the sessions named without repeats or oneself", () => {
  assertEquals(bringFor(undefined, "s1"), { everyone: true, sessions: [] });
  assertEquals(bringFor(["s2", "s2", "s1", "s3"], "s1"), {
    everyone: false,
    sessions: ["s2", "s3"],
  });
  assertEquals(bringFor([], "s1"), null);
  assertEquals(bringFor(["s1"], "s1"), null, "oneself is not someone to bring");
  const many = Array.from({ length: MAX_BROUGHT + 50 }, (_, index) => `s${index + 10}`);
  assertEquals(bringFor(many, "s1")?.sessions.length, MAX_BROUGHT);
});

Deno.test("bringing: the banner and notices say who, and keep names as text", () => {
  const peers = [entry("s1", undefined, "person", "Ayo"), entry("s2", undefined, "person", "Bea")];
  assertEquals(
    bringingText({ everyone: true, sessions: [] }, peers),
    "Bringing everyone to your view",
  );
  assertEquals(
    bringingText({ everyone: false, sessions: ["s1"] }, peers),
    "Bringing Ayo to your view",
  );
  assertEquals(
    bringingText({ everyone: false, sessions: ["s1", "s2"] }, peers),
    "Bringing 2 people to your view",
  );
  assertEquals(
    bringingText({ everyone: false, sessions: ["s7"] }, peers),
    "Bringing 0 people to your view",
  );
  assertEquals(broughtText("Ayo"), "Ayo brought you to their view");
  assertEquals(broughtText("   "), "Someone brought you to their view");
  assertEquals(releasedText("Ayo"), "Ayo stopped bringing you to their view");
  assertEquals(broughtText("<b>Ayo</b>"), "<b>Ayo</b> brought you to their view");
});

Deno.test("bringing: hostile: prototype words as sessions and names are ordinary", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const bringer = entry(word, { everyone: false, sessions: [word] }, "person", word);
      assertEquals(bringsTo(bringer, "s1"), false, word);
      assertEquals(bringsTo(entry("s2", { everyone: false, sessions: [word] }), word), true, word);
      assertEquals(bringFor([word], "s1"), { everyone: false, sessions: [word] });
      assertEquals(broughtText(word), `${word} brought you to their view`);
    }
  });
});

Deno.test("bringing: hostile: a thousand people bringing at once are all read", () => {
  const crowd = Array.from(
    { length: 1_000 },
    (_, index) => entry(`s${index + 10}`, { everyone: true, sessions: [] }),
  );
  assertEquals(addressedBy(crowd, "s1").length, 1_000);
});

Deno.test("notice text: names the bringer and the seconds left, cut and clamped", () => {
  assertEquals(noticeText("Ana", 3), "Ana wants you to follow them, in 3");
  assertEquals(noticeText("  ", 2), "Someone wants you to follow them, in 2");
  assertEquals(noticeText("Ana", 0), "Ana wants you to follow them, in 1");
  assertEquals(noticeText("Ana", 2.9), "Ana wants you to follow them, in 2");
  assertEquals(noticeText("Ana", Number.NaN), "Ana wants you to follow them, in 1");
  assertEquals(noticeText("Ana", Number.POSITIVE_INFINITY), "Ana wants you to follow them, in 1");
  const long = noticeText("x".repeat(500), 3);
  assertEquals(long, `${"x".repeat(39)}… wants you to follow them, in 3`);
  assertEquals(noticeText("<b>Ana</b>", 3), "<b>Ana</b> wants you to follow them, in 3");
});

/**
 * A person on the board who follows `follows`, or no one.
 */
function follower(
  session: string,
  follows?: string,
  kind: PresenceEntry["kind"] = "person",
  name = session,
): PresenceEntry {
  return { session, name, kind, cursor: null, selection: [], ...(follows ? { follows } : {}) };
}

Deno.test("followers: counts the people whose presence follows the session", () => {
  const peers = [follower("a", "me"), follower("b", "me"), follower("c", "x"), follower("d")];
  assertEquals(followersOf(peers, "me"), 2);
  assertEquals(followersOf(peers, null), 0);
  assertEquals(followersOf([], "me"), 0);
  // Never the session itself, and an agent is not counted.
  assertEquals(followersOf([follower("me", "me"), follower("g", "me", "agent")], "me"), 0);
});

Deno.test("followers: the banner says how many came", () => {
  const peers = [follower("a", "me"), follower("b", "me"), follower("c")];
  assertEquals(
    bringingText({ everyone: true, sessions: [] }, peers, "me"),
    "Bringing everyone to your view · 2 following",
  );
  assertEquals(
    bringingText({ everyone: false, sessions: ["a"] }, peers, "me"),
    "Bringing a to your view · 2 following",
  );
  assertEquals(
    bringingText({ everyone: true, sessions: [] }, [follower("c")], "me"),
    "Bringing everyone to your view",
  );
});

Deno.test("not following: names the people brought by name who did not come", () => {
  const peers = [follower("a", "me", "person", "Ana"), follower("b", undefined, "person", "Ben")];
  const named = { everyone: false, sessions: ["a", "b", "gone"] };
  assertEquals(notFollowing(named, peers, "me"), ["Ben"]);
  assertEquals(notFollowing({ everyone: true, sessions: [] }, peers, "me"), []);
  assertEquals(notFollowing(null, peers, "me"), []);
  assertEquals(notFollowing(named, peers, null), []);
  // An agent has no screen, so it is never named; an empty name reads as Someone.
  assertEquals(
    notFollowing({ everyone: false, sessions: ["g", "e"] }, [
      follower("g", undefined, "agent", "Scout"),
      follower("e", undefined, "person", "  "),
    ], "me"),
    ["Someone"],
  );
});

Deno.test("not following: the text reads for one, many and none", () => {
  assertEquals(notFollowingText([]), "");
  assertEquals(notFollowingText(["Ben"]), "Ben is not following");
  assertEquals(notFollowingText(["Ben", "Ana", "Cy"]), "Ben and 2 more are not following");
});
