/**
 * @module
 * The follower that keeps the person's camera on a leader (#153, ADR-0151). Ordinary: following
 * glides to the leader's view in 120 ms and again each time it moves, and stops when asked.
 * The stop rules: a press or a wheel on the board stops it, a pointer that only moves does not,
 * and a leader who leaves ends it with a message, while a press on the chrome over the board (the
 * people bar opening a person's menu, #151) keeps it. Hostile: the person's own session, a session
 * nobody has, prototype names as sessions, a name shaped like markup, ten thousand peers.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Camera } from "@notorious/app/plugin";
import type { PresenceEntry } from "@notorious/app/plugin";
import {
  FOLLOW_KEEPING_CHROME,
  type FollowHost,
  onChrome,
  ViewFollower,
} from "../src/viewFollower.ts";
import type { FollowedPeer } from "@notorious/app/plugin";
import { FOLLOW_GLIDE_MS, followCamera } from "../src/viewFollowing.ts";
import { SUMMON_GLIDE_MS } from "../src/viewFollower.ts";

const WINDOW = { width: 1_000, height: 600 };
const VIEW = { x: 0, y: 0, w: 500, h: 300 };

/**
 * A follower over a recorded host: the glides it asked for, what it said, and who it followed.
 */
function recorded(own = "s-own", clock = { now: 0 }) {
  const glides: { camera: Camera; duration: number }[] = [];
  const said: string[] = [];
  const following: (FollowedPeer | null)[] = [];
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  const host: FollowHost = {
    camera: () => camera,
    viewport: () => WINDOW,
    glide: (to, duration) => {
      glides.push({ camera: to, duration });
      camera = to;
    },
    blockRect: () => undefined,
    ownSession: () => own,
    say: (message) => void said.push(messageText(message)),
    following: (leader) => void following.push(leader),
    now: () => clock.now,
  };
  return { follower: new ViewFollower(host), glides, said, following };
}

/**
 * A person called `name` with session `session` looking at `view`.
 */
function person(session: string, name: string, view = VIEW): PresenceEntry {
  return { session, name, kind: "person", cursor: null, selection: [], view };
}

Deno.test("follower: following glides to the leader's view in 120 ms, again as it moves", () => {
  const { follower, glides, following } = recorded();
  follower.peers([person("s2", "Ayo")]);
  assertEquals(follower.follow("s2"), null);
  assertEquals(follower.leader, { session: "s2", name: "Ayo", kind: "person" });
  assertEquals(following, [{ session: "s2", name: "Ayo", kind: "person" }]);
  assertEquals(glides, [{ camera: followCamera(VIEW, WINDOW), duration: FOLLOW_GLIDE_MS }]);
  // The same view again is no new glide; a moved one is.
  follower.peers([person("s2", "Ayo")]);
  assertEquals(glides.length, 1);
  const moved = { ...VIEW, x: 400 };
  follower.peers([person("s2", "Ayo", moved)]);
  assertEquals(glides.length, 2);
  assertEquals(glides[1]?.camera, followCamera(moved, WINDOW));
});

Deno.test("follower: stop ends following; a second stop and peers after it change nothing", () => {
  const { follower, glides, following } = recorded();
  follower.peers([person("s2", "Ayo")]);
  follower.follow("s2");
  assert(follower.stop());
  assertEquals(follower.leader, null);
  assertEquals(following.at(-1), null);
  assert(!follower.stop(), "nobody is followed any more");
  follower.peers([person("s2", "Ayo", { ...VIEW, x: 900 })]);
  assertEquals(glides.length, 1, "no glide once stopped");
});

Deno.test("follower: following someone else first leaves the one before", () => {
  const { follower, following } = recorded();
  follower.peers([person("s2", "Ayo"), person("s3", "Bea", { ...VIEW, y: 900 })]);
  follower.follow("s2");
  follower.follow("s3");
  assertEquals(follower.leader?.name, "Bea");
  assertEquals(following.map((leader) => leader?.name ?? null), ["Ayo", "Bea"]);
});

Deno.test("follower: a leader who leaves ends following, with a message", () => {
  const { follower, said, following } = recorded();
  follower.peers([person("s2", "Ayo")]);
  follower.follow("s2");
  follower.peers([]);
  assertEquals(follower.leader, null);
  assertEquals(following.at(-1), null);
  assertEquals(said, ["Ayo left the board, so you stopped following them"]);
});

Deno.test("follower: a press or a wheel on the board stops it; a pointer move does not", () => {
  for (const type of ["pointerdown", "wheel"]) {
    const { follower } = recorded();
    const board = new EventTarget();
    const unlisten = follower.listen(board);
    follower.peers([person("s2", "Ayo")]);
    follower.follow("s2");
    board.dispatchEvent(new Event("pointermove"));
    board.dispatchEvent(new Event("pointerup"));
    assertEquals(follower.leader?.session, "s2", `still following before a ${type}`);
    board.dispatchEvent(new Event(type));
    assertEquals(follower.leader, null, `a ${type} stops it`);
    // Once unhooked, the board's events reach it no more.
    follower.follow("s2");
    unlisten();
    board.dispatchEvent(new Event(type));
    assertEquals(follower.leader?.session, "s2");
  }
});

/**
 * An element as the follower reads a press target: whether it sits inside the chrome, and the
 * selector it was asked about.
 */
class FakeElement extends EventTarget {
  asked = "";
  constructor(readonly chrome: boolean) {
    super();
  }
  closest(selector: string): unknown {
    this.asked = selector;
    return this.chrome ? this : null;
  }
}

/**
 * Runs `check` with FakeElement standing in for the page's Element.
 */
function withFakeElements(check: () => void): void {
  const hadElement = Object.hasOwn(globalThis, "Element");
  const previous: unknown = Reflect.get(globalThis, "Element");
  Reflect.set(globalThis, "Element", FakeElement);
  try {
    check();
  } finally {
    if (hadElement) Reflect.set(globalThis, "Element", previous);
    else Reflect.deleteProperty(globalThis, "Element");
  }
}

Deno.test("follower: a press on the chrome over the board keeps following; on the board it stops", () => {
  withFakeElements(() => {
    const { follower } = recorded();
    const board = new EventTarget();
    follower.listen(board);
    follower.peers([person("s2", "Ayo")]);
    follower.follow("s2");
    for (const type of ["pointerdown", "wheel"]) {
      const press = new Event(type);
      const avatar = new FakeElement(true);
      Object.defineProperty(press, "target", { value: avatar });
      board.dispatchEvent(press);
      assertEquals(follower.leader?.session, "s2", `a ${type} on the people bar keeps it`);
      assertEquals(avatar.asked, FOLLOW_KEEPING_CHROME);
    }
    const press = new Event("pointerdown");
    Object.defineProperty(press, "target", { value: new FakeElement(false) });
    board.dispatchEvent(press);
    assertEquals(follower.leader, null, "a press on the board stops it");
  });
});

Deno.test("on chrome: only an element inside the chrome counts; anything else is the board", () => {
  withFakeElements(() => {
    assert(onChrome(new FakeElement(true)));
    assert(!onChrome(new FakeElement(false)));
    assert(!onChrome(null));
    assert(!onChrome(new EventTarget()), "not an element");
  });
  // With no page at all there are no elements, so every target is the board.
  assert(!onChrome(new FakeElement(true)));
});

Deno.test("follower: a stand-in board that cannot be listened to is passed over", () => {
  const { follower } = recorded();
  const unlisten = follower.listen(Object.create(null));
  unlisten();
  follower.peers([person("s2", "Ayo")]);
  assertEquals(follower.follow("s2"), null);
});

Deno.test("follower: refuses the person's own session and one nobody has", () => {
  const { follower, glides, following } = recorded("s-own");
  follower.peers([person("s2", "Ayo")]);
  assertEquals(follower.follow("s-own"), "own");
  assertEquals(follower.follow("s9"), "unknown");
  assertEquals(follower.follow(""), "unknown");
  assertEquals(follower.leader, null);
  assertEquals(glides, []);
  assertEquals(following, []);
});

Deno.test("follower: a leader with no place yet is followed, and glides once it shows one", () => {
  const { follower, glides } = recorded();
  const agent: PresenceEntry = {
    session: "a1",
    name: "Research agent",
    kind: "agent",
    cursor: null,
    selection: [],
  };
  follower.peers([agent]);
  assertEquals(follower.follow("a1"), null);
  assertEquals(glides, []);
  follower.peers([{ ...agent, cursor: { x: 100, y: 100 } }]);
  assertEquals(glides.length, 1);
});

Deno.test("follower: hostile: prototype names are plain sessions, followed only when someone has them", async () => {
  await expectPrototypeUntouched(() => {
    const { follower } = recorded();
    follower.peers([person("s2", "Ayo")]);
    for (const word of PROTOTYPE_WORDS) assertEquals(follower.follow(word), "unknown", word);
    follower.peers(PROTOTYPE_WORDS.map((word) => person(word, word)));
    for (const word of PROTOTYPE_WORDS) assertEquals(follower.follow(word), null, word);
  });
});

Deno.test("follower: hostile: a markup name is kept as text, and leaving says it as text", () => {
  const { follower, said } = recorded();
  const name = '<img src=x onerror="alert(1)">';
  follower.peers([person("s2", name)]);
  follower.follow("s2");
  assertEquals(follower.leader?.name, name);
  follower.peers([]);
  assertEquals(said, [`${name} left the board, so you stopped following them`]);
});

Deno.test("follower: hostile: ten thousand peers changing take under 20 ms a round", () => {
  const { follower, glides } = recorded();
  const peers = Array.from({ length: 10_000 }, (_, index) => person(`s${index}`, `P${index}`));
  follower.peers(peers);
  follower.follow("s9999");
  const start = performance.now();
  for (let round = 0; round < 20; round++) {
    follower.peers(
      peers.map((peer, index) =>
        index === 9_999 ? { ...peer, view: { ...VIEW, x: round * 100 } } : peer
      ),
    );
  }
  const each = (performance.now() - start) / 20;
  assert(each < 20, `${each} ms a round`);
  assertEquals(glides.length, 20);
});

Deno.test("follower: someone bringing everyone to them glides there once and says so (#151)", () => {
  const clock = { now: 0 };
  const { follower, glides, said } = recorded("s-own", clock);
  follower.peers([{ ...person("s2", "Ayo"), summon: 1 }]);
  assertEquals(glides, [], "a summons made before Ayo was seen moves nothing");
  clock.now = 10_000;
  follower.peers([{ ...person("s2", "Ayo"), summon: 2 }]);
  assertEquals(glides, [{ camera: followCamera(VIEW, WINDOW), duration: SUMMON_GLIDE_MS }]);
  assertEquals(said, ["Ayo brought everyone to their view"]);
  assertEquals(follower.leader, null, "a summons is not following");
  // Ayo moving on afterwards does not move the view again.
  follower.peers([{ ...person("s2", "Ayo", { ...VIEW, x: 900 }), summon: 2 }]);
  assertEquals(glides.length, 1);
});

Deno.test("follower: a summons stops following someone else; from the leader it keeps it", () => {
  const clock = { now: 0 };
  const { follower, glides } = recorded("s-own", clock);
  const bea = person("s3", "Bea", { ...VIEW, y: 700 });
  follower.peers([{ ...person("s2", "Ayo"), summon: 0 }, bea]);
  follower.follow("s3");
  clock.now = 10_000;
  follower.peers([{ ...person("s2", "Ayo"), summon: 1 }, bea]);
  assertEquals(follower.leader, null, "following Bea stops");
  assertEquals(glides.at(-1)?.camera, followCamera(VIEW, WINDOW));
  follower.follow("s2");
  const count = glides.length;
  clock.now = 20_000;
  follower.peers([{ ...person("s2", "Ayo"), summon: 2 }, bea]);
  assertEquals(follower.leader?.session, "s2", "a summons from the leader keeps following");
  assertEquals(glides.length, count, "already there: no second glide");
});

Deno.test("follower: hostile: a summons with no camera yet only says so", () => {
  const said: string[] = [];
  const follower = new ViewFollower({
    camera: () => null,
    viewport: () => WINDOW,
    glide: () => {
      throw new Error("no glide without a camera");
    },
    blockRect: () => undefined,
    ownSession: () => "s-own",
    say: (message) => void said.push(messageText(message)),
    following: () => {},
    now: () => 10_000,
  });
  follower.peers([{ ...person("s2", ""), summon: 0 }]);
  follower.peers([{ ...person("s2", ""), summon: 1 }]);
  assertEquals(said, ["Someone brought everyone to their view"]);
});
