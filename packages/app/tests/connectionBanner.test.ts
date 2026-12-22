/**
 * @module
 * The connection banner (ADR-0319, §4.10.2): which loss it says (the core restarting, the page's
 * connection to the core lost, sync unable to reach its storage) and in which order when several
 * hold, the words (the work is safe first, only what is true, Reload only where it does
 * something), the slide (once at the start of an enter and at the end of an exit, by transform,
 * with the tokens, none under reduced motion) and what happens when the connection flaps, two
 * losses come at once or the banner closes mid-slide. A fault-injection test breaks the real
 * bridge's connection and reads the loss the page would say. Hostile: storage that is not a list,
 * heights that are not numbers, a page with nothing to measure.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { DURATION, EASING } from "@notorious/ui/motion";
import { PROTOTYPE_WORDS } from "#test-kit";
import { connectionWords } from "../src/connectionBanner.tsx";
import {
  CONNECTION_LOSSES,
  type ConnectionFacts,
  connectionLoss,
  syncOffline,
} from "../src/connectionState.ts";
import {
  bannerKeyframes,
  BannerPresence,
  MOST_SLIDE_HEIGHT,
  pushedKeyframes,
  slidable,
  type SlideAnimation,
  type SlideElement,
  type SlideParts,
  slideTiming,
  startSlide,
} from "../src/connectionSlide.ts";
import { Bridge, LOST_AFTER } from "../src/bridge.ts";
import { translate } from "../src/language.ts";

/**
 * Facts with everything answering.
 */
const WELL: ConnectionFacts = { coreConnected: true, coreRestarting: false, storage: null };

/**
 * A storage view whose backends stand in `states`, as far as the banner reads one.
 */
function storageIn(...states: string[]): unknown {
  const backends = states.map((state, index) => ({
    id: `backend-${index}`,
    status: { state, reason: null, at: null },
  }));
  return { available: true, keyKept: true, backends };
}

Deno.test("connection: with everything answering there is nothing to say", () => {
  assertEquals(connectionLoss(WELL), null);
  assertEquals(connectionLoss({ ...WELL, storage: storageIn("synced", "syncing") }), null);
});

Deno.test("connection: each loss is told apart", () => {
  assertEquals(connectionLoss({ ...WELL, coreRestarting: true }), "restarting");
  assertEquals(connectionLoss({ ...WELL, coreConnected: false }), "core");
  assertEquals(connectionLoss({ ...WELL, storage: storageIn("synced", "offline") }), "sync");
});

Deno.test("connection: two losses at once say the one nearest the work", () => {
  const sync = storageIn("offline");
  assertEquals(
    connectionLoss({ coreConnected: false, coreRestarting: true, storage: sync }),
    "restarting",
  );
  assertEquals(
    connectionLoss({ coreConnected: false, coreRestarting: false, storage: sync }),
    "core",
  );
  assertEquals(CONNECTION_LOSSES, ["restarting", "core", "sync"]);
});

Deno.test("connection: a paused or refusing backend is no lost connection", () => {
  assertFalse(syncOffline(storageIn("paused", "refused", "waiting", "reached")));
  assert(syncOffline(storageIn("synced", "offline")));
});

Deno.test("connection: hostile storage never throws and never says offline", () => {
  const hostile: unknown[] = [
    null,
    undefined,
    {},
    { backends: null },
    { backends: "offline" },
    { backends: [null, {}, { status: null }, { status: { state: "__proto__" } }] },
    { backends: PROTOTYPE_WORDS.map((word) => ({ status: { state: word } })) },
  ];
  for (const storage of hostile) assertFalse(syncOffline(storage));
});

Deno.test("connection: every loss says first that the work is safe, from the catalog", () => {
  for (const loss of CONNECTION_LOSSES) {
    const words = connectionWords(loss, translate);
    assertEquals(words.title, "Your work is safe");
    assert(words.description.length > 0);
    assertFalse(words.description.includes("connection."), "a catalog id is never shown");
    assertStringIncludes(words.description, "kept in your vault");
  }
});

Deno.test("connection: Reload is offered only where a reload does something, and no retry is promised that is not made", () => {
  const actions = CONNECTION_LOSSES.map((loss) => connectionWords(loss, translate).action);
  assertEquals(actions, [null, "Reload window", null]);
  // The core's words promise the retry the bridge makes; the others promise none of a reload.
  assertStringIncludes(connectionWords("core", translate).description, "keeps trying to reconnect");
  for (const loss of ["restarting", "sync"] as const) {
    assertFalse(/reload|restart notorious/i.test(connectionWords(loss, translate).description));
  }
  assertStringIncludes(connectionWords("sync", translate).description, "tries again on its own");
});

/**
 * An animation the test finishes by hand.
 */
interface Fake extends SlideAnimation {
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  canceled: boolean;
  reversed: number;
  finish(): void;
}

/**
 * An element that records its animations into `log`.
 */
function element(log: Fake[]): SlideElement {
  return {
    animate: (keyframes, options) => {
      let end: () => void = () => {};
      let abort: () => void = () => {};
      const finished = new Promise<unknown>((resolve, reject) => {
        end = () => resolve(undefined);
        // A canceled animation's finished promise rejects with an abort, as the browser's does.
        abort = () => reject(new DOMException("canceled", "AbortError"));
      });
      const fake: Fake = {
        keyframes,
        options,
        canceled: false,
        reversed: 0,
        finished,
        reverse: () => {
          fake.reversed++;
        },
        cancel: () => {
          fake.canceled = true;
          abort();
        },
        finish: () => end(),
      };
      log.push(fake);
      return fake;
    },
  };
}

/**
 * Lets the promise callbacks run.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

/**
 * A page for the machine: what it drew, the animations it ran, and a height to slide.
 */
function page(options: { height?: number; reduced?: boolean; bare?: boolean } = {}) {
  const log: Fake[] = [];
  const drawn: (string | null)[] = [];
  const parts: SlideParts = {
    banner: element(log),
    pushed: [element(log), element(log)],
    height: options.height ?? 56,
  };
  const presence = new BannerPresence({
    draw: (loss) => drawn.push(loss),
    parts: () => options.bare === true ? null : parts,
    reduced: () => options.reduced === true,
  });
  return { log, drawn, presence };
}

Deno.test("slide: the banner comes in over duration-base and out over duration-swap, by transform", () => {
  assertEquals(slideTiming("in"), {
    duration: DURATION["duration-base"],
    easing: EASING["ease-out-strong"],
  });
  assertEquals(slideTiming("out"), {
    duration: DURATION["duration-swap"],
    easing: EASING["ease-exit"],
    fill: "forwards",
  });
  assertEquals(bannerKeyframes("in", 56), [
    { transform: "translateY(-56px)", opacity: 0 },
    { transform: "none", opacity: 1 },
  ]);
  assertEquals(pushedKeyframes("out", 56), [
    { transform: "none" },
    { transform: "translateY(-56px)" },
  ]);
});

Deno.test("slide: only a usable height slides", () => {
  assert(slidable(56));
  for (const height of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, MOST_SLIDE_HEIGHT + 1]) {
    assertFalse(slidable(height), String(height));
  }
  const log: Fake[] = [];
  const parts = { banner: element(log), pushed: [], height: Number.NaN };
  assertEquals(startSlide(parts, "in", false), null);
  assertEquals(log.length, 0);
});

Deno.test("slide: a loss draws the banner, then slides it and the board together", () => {
  const { log, drawn, presence } = page();
  presence.want("core");
  assertEquals(drawn, ["core"]);
  // Nothing slides until the banner is on the page and can be measured.
  assertEquals(log.length, 0);
  presence.drawnOnPage();
  assertEquals(log.length, 3, "the banner and the two parts after it");
  assertEquals(log[0]?.keyframes[0]?.["transform"], "translateY(-56px)");
  assertEquals(log[1]?.keyframes, pushedKeyframes("in", 56));
});

Deno.test("slide: when the loss goes the banner slides out and is removed in the end", async () => {
  const { log, drawn, presence } = page();
  presence.want("sync");
  presence.drawnOnPage();
  log.forEach((fake) => fake.finish());
  await settle();
  presence.want(null);
  assert(presence.leaving);
  assertEquals(log.length, 6);
  assertEquals(log[3]?.options.fill, "forwards");
  // Still drawn until the exit has run its length.
  assertEquals(drawn, ["sync"]);
  log.slice(3).forEach((fake) => fake.finish());
  await settle();
  assertEquals(drawn, ["sync", null]);
  assertFalse(presence.leaving);
  presence.removedFromPage();
  assert(log.slice(3).every((fake) => fake.canceled), "the hold ends with the layout");
});

Deno.test("slide: under reduced motion nothing slides and the banner is there or gone at once", () => {
  const { log, drawn, presence } = page({ reduced: true });
  presence.want("restarting");
  presence.drawnOnPage();
  presence.want(null);
  assertEquals(log.length, 0);
  assertEquals(drawn, ["restarting", null]);
  assertEquals(presence.drawn, null);
});

Deno.test("slide: a banner that cannot be measured is gone at once, not stuck", () => {
  const { drawn, presence } = page({ bare: true });
  presence.want("core");
  presence.drawnOnPage();
  presence.want(null);
  assertEquals(drawn, ["core", null]);
});

Deno.test("slide: a loss that goes while the banner comes turns the slide round, with no jump", async () => {
  const { log, drawn, presence } = page();
  presence.want("core");
  presence.drawnOnPage();
  presence.want(null);
  // The slides running are reversed, not replaced.
  assertEquals(log.length, 3);
  assertEquals(log.map((fake) => fake.reversed), [1, 1, 1]);
  log.forEach((fake) => fake.finish());
  await settle();
  assertEquals(drawn, ["core", null]);
});

Deno.test("slide: a loss that comes back while the banner leaves turns it round and keeps it", async () => {
  const { log, drawn, presence } = page();
  presence.want("core");
  presence.drawnOnPage();
  log.forEach((fake) => fake.finish());
  await settle();
  presence.want(null);
  presence.want("core");
  assertFalse(presence.leaving);
  assertEquals(log.slice(3).map((fake) => fake.reversed), [1, 1, 1]);
  log.slice(3).forEach((fake) => fake.finish());
  await settle();
  // Never removed: the loss is still there.
  assertEquals(drawn, ["core"]);
  assertEquals(presence.drawn, "core");
});

Deno.test("slide: a flapping connection never leaves two banners or a removed one that is wanted", async () => {
  const { log, drawn, presence } = page();
  for (let flap = 0; flap < 20; flap++) {
    presence.want("core");
    if (flap === 0) presence.drawnOnPage();
    presence.want(null);
  }
  presence.want("core");
  log.forEach((fake) => fake.finish());
  await settle();
  assertEquals(presence.drawn, "core");
  assertFalse(presence.leaving);
  assertEquals(drawn.filter((loss) => loss === null).length, 0);
});

Deno.test("slide: two losses at once draw one banner, and one replacing the other changes its words without a new slide", () => {
  const { log, drawn, presence } = page();
  presence.want("sync");
  presence.drawnOnPage();
  presence.want("core");
  presence.want("core");
  presence.want("restarting");
  assertEquals(drawn, ["sync", "core", "restarting"]);
  assertEquals(log.length, 3, "the one slide in; the words change in place");
});

Deno.test("slide: closing mid-slide calls the slide off and a loss after the page went draws nothing new", async () => {
  const { log, drawn, presence } = page();
  presence.want("core");
  presence.drawnOnPage();
  presence.dispose();
  assert(log.every((fake) => fake.canceled));
  await settle();
  // The aborts the canceled slides end with are the answer, not a failure.
  assertEquals(drawn, ["core"]);
});

Deno.test("slide: nothing is removed when the page asks for nothing that was never drawn", () => {
  const { log, drawn, presence } = page();
  presence.want(null);
  presence.drawnOnPage();
  presence.removedFromPage();
  assertEquals([log.length, drawn.length], [0, 0]);
});

Deno.test("connection: breaking the real bridge's connection says the core is lost, and its answer lifts it", async () => {
  let calls = 0;
  let answer: () => void = () => {};
  const back = new Promise<void>((resolve) => answer = resolve);
  const bridge = new Bridge({
    notoriousRequest: () => new Promise(() => {}),
    notoriousEvents: () => {
      calls++;
      // The core stops answering, then the watchdog restarts it and it answers again.
      if (calls <= LOST_AFTER + 1) return Promise.reject(new Error("the core stopped"));
      answer();
      return calls === LOST_AFTER + 2
        ? Promise.resolve({ cursor: 0, events: [], restart: true, core: "restarting" })
        : new Promise(() => {});
    },
  });
  const facts = { ...WELL };
  const said: (string | null)[] = [];
  const hear = () => said.push(connectionLoss(facts));
  bridge.onConnection((connected) => {
    facts.coreConnected = connected;
    hear();
  });
  bridge.onRecovery((word) => {
    facts.coreRestarting = word === "restarting";
    hear();
  });
  bridge.start();
  await back;
  await settle();
  bridge.stop();
  // Lost, then answering again with the watchdog's word that it is restarting.
  assertEquals(said, ["core", null, "restarting"]);
});
