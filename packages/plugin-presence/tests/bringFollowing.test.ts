/**
 * @module
 * The follower answering "Bring to me" (#184, ADR-0227). Ordinary: a person bringing everyone, or
 * this person by name, is followed and the board says so; when they stop bringing, following
 * ends and the board says so. Boundary: the device setting off ignores it, a person busy
 * editing waits until they are not, Stop turns the current bring down until the bringer stops,
 * a bringer flipping on and off is heard once per SUMMON_GAP_MS, a bring from an agent or
 * from the person's own entry does nothing, and a bringer who leaves ends it without a second
 * message. Hostile: prototype names as sessions, and a thousand bringers at once.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Camera } from "@notorious/app/plugin";
import { SUMMON_GAP_MS } from "../src/summonWatcher.ts";
import type { PresenceEntry } from "@notorious/app/plugin";
import { type BringNotice, type FollowHost, ViewFollower } from "../src/viewFollower.ts";

const VIEW = { x: 0, y: 0, w: 500, h: 300 };
const EVERYONE = { everyone: true, sessions: [] };

/**
 * A follower over a recorded host that can be told to refuse bringing or to be busy.
 */
function recorded() {
  const said: string[] = [];
  const notices: (BringNotice | null)[] = [];
  const timers = new Set<() => void>();
  const state = { now: 0, allows: true, busy: false, noticeMs: 0 };
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  const host: FollowHost = {
    camera: () => camera,
    viewport: () => ({ width: 1_000, height: 600 }),
    glide: (to) => void (camera = to),
    blockRect: () => undefined,
    ownSession: () => "s-own",
    say: (message) => void said.push(messageText(message)),
    following: () => {},
    now: () => state.now,
    allowsBringing: () => state.allows,
    busy: () => state.busy,
    bringNotice: (notice) => void notices.push(notice),
    noticeMs: () => state.noticeMs,
    after: (_ms, run) => {
      timers.add(run);
      return () => void timers.delete(run);
    },
  };
  /**
   * Moves the clock on by `ms` and runs every timer that was waiting, as the page's would.
   */
  const advance = (ms: number) => {
    state.now += ms;
    for (const run of [...timers]) {
      timers.delete(run);
      run();
    }
  };
  return { follower: new ViewFollower(host), said, state, notices, advance, timers };
}

/**
 * Someone on the board looking at VIEW, bringing `bring` or no one.
 */
function someone(
  session: string,
  bring?: PresenceEntry["bring"],
  kind: PresenceEntry["kind"] = "person",
  name = session,
): PresenceEntry {
  return {
    session,
    name,
    kind,
    cursor: null,
    selection: [],
    view: VIEW,
    ...(bring ? { bring } : {}),
  };
}

Deno.test("bring following: a bringer is followed, and stopping bringing ends it", () => {
  const { follower, said } = recorded();
  follower.peers([someone("s1", undefined, "person", "Ayo")]);
  assertEquals(follower.leader, null, "bringing no one yet");
  follower.peers([someone("s1", EVERYONE, "person", "Ayo")]);
  assertEquals(follower.leader?.session, "s1");
  assertEquals(said, ["Ayo brought you to their view"]);
  follower.peers([someone("s1", undefined, "person", "Ayo")]);
  assertEquals(follower.leader, null);
  assertEquals(said.at(-1), "Ayo stopped bringing you to their view");
});

Deno.test("bring following: named sessions bring only those named", () => {
  const { follower } = recorded();
  follower.peers([someone("s1", { everyone: false, sessions: ["s7"] })]);
  assertEquals(follower.leader, null, "someone else was named");
  follower.peers([someone("s1", { everyone: false, sessions: ["s7", "s-own"] })]);
  assertEquals(follower.leader?.session, "s1");
});

Deno.test("bring following: the setting off ignores it, and turning it on later still ignores a bring in progress until a new one", () => {
  const { follower, said, state } = recorded();
  state.allows = false;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader, null);
  assertEquals(said, [], "ignored without a word");
});

Deno.test("bring following: a person who is busy is brought when they are not", () => {
  const { follower, state } = recorded();
  state.busy = true;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader, null, "editing: the view stays");
  state.busy = false;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader?.session, "s1");
});

Deno.test("bring following: Stop turns a bring down until the bringer stops bringing", () => {
  const { follower, state } = recorded();
  follower.peers([someone("s1", EVERYONE)]);
  assert(follower.stop());
  state.now += SUMMON_GAP_MS * 2;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader, null, "the same bring is not followed again");
  follower.peers([someone("s1")]);
  state.now += SUMMON_GAP_MS * 2;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader?.session, "s1", "a new bring is heard afresh");
});

Deno.test("bring following: a bringer flipping on and off is heard once per gap", () => {
  const { follower, state } = recorded();
  follower.peers([someone("s1", EVERYONE)]);
  follower.stop();
  follower.peers([someone("s1")]);
  state.now += SUMMON_GAP_MS - 1;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader, null, "inside the gap");
  state.now += 1;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader?.session, "s1", "once the gap has passed");
});

Deno.test("bring following: the person's own bring does nothing, an agent's is followed like a person's", () => {
  const { follower } = recorded();
  follower.peers([someone("s-own", EVERYONE)]);
  assertEquals(follower.leader, null);
  follower.peers([someone("s9", EVERYONE, "agent"), someone("s-own", EVERYONE)]);
  assertEquals(follower.leader?.session, "s9");
  assertEquals(follower.leader?.kind, "agent");
});

Deno.test("bring following: it takes the person from someone they chose to follow", () => {
  const { follower } = recorded();
  follower.peers([someone("s2"), someone("s1")]);
  follower.follow("s2");
  follower.peers([someone("s2"), someone("s1", EVERYONE)]);
  assertEquals(follower.leader?.session, "s1");
});

Deno.test("bring following: a bringer who leaves ends it with one message", () => {
  const { follower, said } = recorded();
  follower.peers([someone("s1", EVERYONE)]);
  follower.peers([]);
  assertEquals(follower.leader, null);
  assertEquals(said.filter((line) => line.includes("stopped") || line.includes("left")).length, 0);
});

Deno.test("bring following: a followed person who is not bringing is not released by others", () => {
  const { follower } = recorded();
  follower.peers([someone("s2")]);
  follower.follow("s2");
  follower.peers([someone("s2"), someone("s1")]);
  assertEquals(follower.leader?.session, "s2", "chosen follows end only by choice or leaving");
});

Deno.test("bring following: hostile: prototype words as sessions are ordinary bringers", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const { follower } = recorded();
      follower.peers([someone(word, EVERYONE)]);
      assertEquals(follower.leader?.session, word);
      follower.peers([]);
      assertEquals(follower.leader, null);
    }
  });
});

Deno.test("bring following: hostile: a thousand bringers follow only one", () => {
  const { follower } = recorded();
  follower.peers(Array.from({ length: 1_000 }, (_, index) => someone(`s${index + 10}`, EVERYONE)));
  assertEquals(follower.leader?.session, "s10");
});

Deno.test("bring notice: counts down 3 seconds, then follows", () => {
  const { follower, state, notices, advance, said } = recorded();
  state.noticeMs = 3_000;
  follower.peers([someone("s1", EVERYONE, "person", "Ayo")]);
  assertEquals(follower.leader, null, "not followed yet");
  assertEquals(notices.at(-1), { session: "s1", name: "Ayo", seconds: 3 });
  advance(1_000);
  assertEquals(notices.at(-1)?.seconds, 2);
  advance(1_000);
  assertEquals(notices.at(-1)?.seconds, 1);
  assertEquals(follower.leader, null);
  advance(1_000);
  assertEquals(follower.leader?.session, "s1");
  assertEquals(notices.at(-1), null, "the notice is gone");
  assertEquals(said, ["Ayo brought you to their view"]);
});

Deno.test("bring notice: Not now declines until the bringer stops, then they can bring again", () => {
  const { follower, state, advance } = recorded();
  state.noticeMs = 3_000;
  assertEquals(follower.notNow(), false, "nothing was counting");
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.notNow(), true);
  advance(10_000);
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(follower.leader, null, "declined");
  follower.peers([someone("s1")]);
  follower.peers([someone("s1", EVERYONE)]);
  advance(3_000);
  assertEquals(follower.leader?.session, "s1", "a new bring is heard afresh");
});

Deno.test("bring notice: a busy person is not interrupted, and the count starts when they are free", () => {
  const { follower, state, notices, advance } = recorded();
  state.noticeMs = 3_000;
  state.busy = true;
  follower.peers([someone("s1", EVERYONE)]);
  advance(10_000);
  assertEquals(follower.leader, null, "editing");
  assertEquals(notices.at(-1), null, "no notice over an edit");
  state.busy = false;
  advance(250);
  assertEquals(notices.at(-1)?.seconds, 3, "the count starts afresh");
  assertEquals(follower.leader, null);
  advance(3_000);
  assertEquals(follower.leader?.session, "s1");
});

Deno.test("bring notice: the bringer stopping, or the setting going off, drops the notice", () => {
  const { follower, state, notices, advance, timers } = recorded();
  state.noticeMs = 3_000;
  follower.peers([someone("s1", EVERYONE)]);
  follower.peers([someone("s1")]);
  assertEquals(notices.at(-1), null);
  assertEquals(timers.size, 0, "no timer is left running");
  advance(5_000);
  assertEquals(follower.leader, null);
  follower.peers([someone("s1", EVERYONE)]);
  state.allows = false;
  follower.peers([someone("s1", EVERYONE)]);
  assertEquals(notices.at(-1), null);
  assertEquals(timers.size, 0);
  advance(5_000);
  assertEquals(follower.leader, null, "declined silently");
});

Deno.test("bring notice: following someone by hand during the count cancels it", () => {
  const { follower, state, notices, advance } = recorded();
  state.noticeMs = 3_000;
  follower.peers([someone("s1", EVERYONE), someone("s2")]);
  assertEquals(follower.follow("s2"), null);
  assertEquals(notices.at(-1), null);
  advance(5_000);
  assertEquals(follower.leader?.session, "s2", "the person's choice stands");
});

Deno.test("bring notice: hostile: a thousand bringers show one notice, prototype names are plain", async () => {
  const { follower, state, notices, advance, timers } = recorded();
  state.noticeMs = 3_000;
  const crowd = Array.from({ length: 1_000 }, (_, index) => someone(`s${index}`, EVERYONE));
  follower.peers(crowd);
  assertEquals(timers.size, 1, "one timer, not a thousand");
  assertEquals(notices.at(-1)?.session, "s0");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      follower.peers([someone(word.slice(0, 16), EVERYONE)]);
      advance(3_000);
    }
  });
  follower.notNow();
  assert(notices.length > 0);
});
