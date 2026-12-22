/**
 * @module
 * The way back to a leader the person moved away from (#1254, ADR-0227 fourth addendum).
 * Ordinary: the person's own press or wheel, or `moveAway`, ends following and offers the leader
 * back; Follow again follows them, and Stay here drops the offer. Boundary: Stop and Escape (an
 * explicit `stop`) offer nothing, the offer goes when the leader leaves or the person follows
 * anyone, a bring the person moved away from is rejoined while it lasts and the offer goes when it
 * ends, and the host hears of each change once. Hostile: prototype words as sessions, a markup
 * name, Follow again with nothing offered, and a thousand peers coming and going.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Camera } from "@notorious/app/plugin";
import type { PresenceEntry } from "@notorious/app/plugin";
import { type FollowHost, ViewFollower } from "../src/viewFollower.ts";
import type { FollowedPeer } from "@notorious/app/plugin";

const VIEW = { x: 0, y: 0, w: 500, h: 300 };
const EVERYONE = { everyone: true, sessions: [] };

/**
 * A follower over a recorded host, keeping what it said and each way back it offered.
 */
function recorded() {
  const said: string[] = [];
  const offers: (FollowedPeer | null)[] = [];
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  const host: FollowHost = {
    camera: () => camera,
    viewport: () => ({ width: 1_000, height: 600 }),
    glide: (to) => void (camera = to),
    blockRect: () => undefined,
    ownSession: () => "s-own",
    say: (message) => void said.push(messageText(message)),
    following: () => {},
    awayFrom: (leader) => void offers.push(leader),
    now: () => 0,
    noticeMs: () => 0,
    after: () => () => {},
  };
  return { follower: new ViewFollower(host), said, offers };
}

/**
 * A person on the board looking at VIEW, bringing `bring` or no one.
 */
function person(session: string, name = session, bring?: PresenceEntry["bring"]): PresenceEntry {
  return {
    session,
    name,
    kind: "person",
    cursor: null,
    selection: [],
    view: VIEW,
    ...(bring ? { bring } : {}),
  };
}

Deno.test("follow again: moving away offers the leader back, and Follow again follows them", () => {
  const { follower, offers } = recorded();
  follower.peers([person("s2", "Ayo")]);
  follower.follow("s2");
  assert(follower.moveAway());
  assertEquals(follower.leader, null);
  assertEquals(follower.awayFrom, { session: "s2", name: "Ayo", kind: "person" });
  assertEquals(offers, [{ session: "s2", name: "Ayo", kind: "person" }]);
  assertEquals(follower.followAgain(), null);
  assertEquals(follower.leader?.session, "s2");
  assertEquals(follower.awayFrom, null, "following again clears the offer");
  assertEquals(offers.at(-1), null);
});

Deno.test("follow again: a press or a wheel on the board is a move away", () => {
  for (const type of ["pointerdown", "wheel"]) {
    const { follower } = recorded();
    const board = new EventTarget();
    follower.listen(board);
    follower.peers([person("s2", "Ayo")]);
    follower.follow("s2");
    board.dispatchEvent(new Event(type));
    assertEquals(follower.awayFrom?.session, "s2", type);
  }
});

Deno.test("follow again: Stay here drops the offer; Stop and moving away with nobody offer nothing", () => {
  const { follower, offers } = recorded();
  assert(!follower.moveAway(), "following nobody, nothing to move away from");
  assert(!follower.stayHere(), "no offer to drop");
  assertEquals(follower.followAgain(), "none");
  follower.peers([person("s2", "Ayo")]);
  follower.follow("s2");
  follower.stop();
  assertEquals(follower.awayFrom, null, "Stop is a choice, not a move away");
  follower.follow("s2");
  follower.moveAway();
  assert(follower.stayHere());
  assertEquals(follower.awayFrom, null);
  assertEquals(follower.followAgain(), "none");
  assertEquals(offers, [{ session: "s2", name: "Ayo", kind: "person" }, null]);
});

Deno.test("follow again: the offer goes, silently, when the leader leaves or someone is followed", () => {
  const { follower, said } = recorded();
  follower.peers([person("s2", "Ayo"), person("s3", "Bea")]);
  follower.follow("s2");
  follower.moveAway();
  follower.peers([person("s3", "Bea")]);
  assertEquals(follower.awayFrom, null, "Ayo left");
  assertEquals(said, [], "nothing is said for an offer that goes");
  follower.peers([person("s2", "Ayo"), person("s3", "Bea")]);
  follower.follow("s2");
  follower.moveAway();
  follower.follow("s3");
  assertEquals(follower.awayFrom, null, "following Bea replaces the way back to Ayo");
});

Deno.test("follow again: a leader who leaves takes the offer, and Follow again is refused", () => {
  const { follower } = recorded();
  follower.peers([person("s2", "Ayo")]);
  follower.follow("s2");
  follower.moveAway();
  follower.peers([]);
  assertEquals(follower.followAgain(), "none", "the offer went with Ayo");
});

Deno.test("follow again: moving away from a bring rejoins it while it lasts", () => {
  const { follower, said } = recorded();
  follower.peers([person("s2", "Ayo", EVERYONE)]);
  assertEquals(follower.leader?.session, "s2", "brought at once with no notice time");
  follower.moveAway();
  assertEquals(follower.awayFrom?.session, "s2");
  // The bring goes on but is turned down: it is not followed again on its own.
  follower.peers([person("s2", "Ayo", EVERYONE)]);
  assertEquals(follower.leader, null);
  assertEquals(follower.followAgain(), null);
  assertEquals(follower.leader?.session, "s2");
  // Back in the bring, its end ends the follow with its own message.
  follower.peers([person("s2", "Ayo")]);
  assertEquals(follower.leader, null);
  assertEquals(said.at(-1), "Ayo stopped bringing you to their view");
});

Deno.test("follow again: the offer from a bring goes when that bring ends", () => {
  const { follower } = recorded();
  follower.peers([person("s2", "Ayo", EVERYONE)]);
  follower.moveAway();
  follower.peers([person("s2", "Ayo")]);
  assertEquals(follower.awayFrom, null, "the presenter stopped bringing");
});

Deno.test("follow again: an offer from a follow by hand outlasts someone else's bring", () => {
  const { follower } = recorded();
  follower.peers([person("s2", "Ayo"), person("s3", "Bea")]);
  follower.follow("s2");
  follower.moveAway();
  follower.peers([person("s2", "Ayo"), person("s3", "Bea", { everyone: false, sessions: ["s9"] })]);
  follower.peers([person("s2", "Ayo"), person("s3", "Bea")]);
  assertEquals(follower.awayFrom?.session, "s2", "Ayo was followed by hand, not brought");
});

Deno.test("follow again: hostile: prototype words as sessions and a markup name stay plain", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const { follower } = recorded();
      follower.peers([person(word, "<img src=x onerror=alert(1)>")]);
      follower.follow(word);
      follower.moveAway();
      assertEquals(follower.awayFrom?.name, "<img src=x onerror=alert(1)>");
      assertEquals(follower.followAgain(), null, word);
      assertEquals(follower.leader?.session, word);
    }
  });
});

Deno.test("follow again: hostile: a thousand peers coming and going keep one offer, under 20 ms", () => {
  const { follower, offers } = recorded();
  const crowd = Array.from({ length: 1_000 }, (_, i) => person(`s${i}`));
  follower.peers(crowd);
  follower.follow("s500");
  follower.moveAway();
  const started = performance.now();
  for (let round = 0; round < 10; round++) follower.peers(crowd.slice(round));
  assertFasterThan(performance.now() - started, 20 * 10, "ten rounds of a thousand peers");
  assertEquals(follower.awayFrom?.session, "s500", "still here, still offered");
  assertEquals(offers.length, 1, "told once");
});
