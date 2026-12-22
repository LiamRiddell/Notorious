/**
 * @module
 * Which pin stands for a crowd (#2926): the open pin, then the pin the person is working with (the
 * keyboard is on it, or it was opened or stepped to last), then an unsent draft, an unread thread,
 * a read one and a resolved one; unread only once the person is known; a patch that carries threads
 * and read points reads the pins once; a block that arrives after the comments is found; and the
 * wheel hand-over of the pin layer is the host's, or nothing.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import type { CommentAuthor, CommentThread } from "@notorious/protocol";
import { BoardComments, type CommentHost, type PinElement } from "../src/boardComments.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A thread by `by` at a board point.
 */
function thread(id: string, x: number, y: number, by: CommentAuthor = ANA): CommentThread {
  return {
    id,
    anchor: { type: "board", x, y },
    createdBy: by,
    messages: [{ id: "m1", author: by, text: id, createdAt: 1, mentions: [] }],
  };
}

/**
 * What a test changes in the host: who the person is and how many times the board was read.
 */
interface Controls {
  me: CommentAuthor | null;
  views: number;
  surface?: (element: HTMLElement) => () => void;
  block: (id: string) => { x: number; y: number; w: number; h: number } | undefined;
}

/**
 * A host over a camera at the origin and a viewport of 800 by 600.
 */
function host(controls: Controls): CommentHost {
  // Every read of the board is counted, and who the person is and the blocks are the test's to change.
  return {
    view: () => {
      controls.views++;
      return {
        camera: { x: 0, y: 0, zoom: 1 },
        viewport: { width: 800, height: 600 },
        blockAt: () => undefined,
        blockName: () => undefined,
        lookup: {
          block: (id) => controls.block(id),
          connectorEnds: () => undefined,
          connectorPoint: () => undefined,
        },
      };
    },
    ...(controls.surface === undefined ? {} : { surface: controls.surface }),
    run: () => Promise.resolve(true),
    follow: () => {},
    me: () => controls.me,
    peers: () => [],
    newId: () => "draft",
    glideTo: () => {},
    copyLink: () => {},
  };
}

/**
 * A pin element that says whether it is shown, starting hidden as the layer renders it.
 */
function pin() {
  const attributes = new Set<string>(["hidden"]);
  const element: PinElement = {
    style: { setProperty: () => {} },
    setAttribute: (name) => void attributes.add(name),
    removeAttribute: (name) => void attributes.delete(name),
  };
  return { element, shown: () => !attributes.has("hidden") };
}

/**
 * 400 read threads by Ana close together, each with its pin, placed.
 */
async function crowd(controls: Controls, extra: CommentThread[] = []) {
  const comments = new BoardComments("b1", host(controls), null);
  const threads = [
    ...Array.from(
      { length: 400 },
      (_, at) => thread(`t${at}`, (at % 20) * 3.2, Math.floor(at / 20) * 3.2),
    ),
    ...extra,
  ];
  comments.load(threads);
  const pins = new Map<string, ReturnType<typeof pin>>();
  for (const one of threads) {
    const made = pin();
    pins.set(one.id, made);
    comments.element(one.id, made.element);
  }
  await Promise.resolve();
  return { comments, pins, threads };
}

const NOBODY: Controls = { me: ANA, views: 0, block: () => undefined };
const drawn = (pins: Map<string, ReturnType<typeof pin>>): string[] =>
  [...pins].filter(([, one]) => one.shown()).map(([id]) => id);

Deno.test("pin ranks: the pin the keyboard is on, or opened last, is kept drawn when its cell has another", async () => {
  const { comments, pins } = await crowd({ ...NOBODY });
  assertEquals(drawn(pins).length, 1);
  const away = [...pins.keys()].find((id) => !pins.get(id)?.shown()) ?? "";
  // The keyboard comes to a pin that was grouped away (Tab reaches only drawn pins, but a step or a
  // click in the panel can); it takes the cell and stays drawn after the card closes.
  comments.focused(away);
  assertEquals(drawn(pins), [away]);
  comments.show(away);
  comments.show(null);
  assertEquals(drawn(pins), [away], "closing the card does not drop the pin the person was at");
  // Another pin focused takes it; null or the same pin changes nothing.
  const other = [...pins.keys()].find((id) => id !== away) ?? "";
  comments.focused(null);
  comments.focused(away);
  assertEquals(drawn(pins), [away]);
  comments.focused(other);
  assertEquals(drawn(pins), [other]);
});

Deno.test("pin ranks: an unsent draft is ahead of an unread thread, an unread one ahead of a read one", async () => {
  const unread = thread("unread", 40, 40, BEN);
  const { comments, pins } = await crowd({ ...NOBODY }, [unread]);
  assertEquals(drawn(pins), ["unread"]);
  // A draft with text, closed, still stands for its cell before the unread thread does.
  comments.compose({ x: 41, y: 41 }, {});
  const draftId = comments.state().drafts[0]?.id ?? "";
  comments.typeDraft(draftId, "Half written");
  const made = pin();
  comments.element(draftId, made.element);
  comments.show(null);
  await Promise.resolve();
  assertEquals(made.shown(), true, "the draft with text stands for its cell");
  assertEquals(pins.get("unread")?.shown(), false, "and the unread thread gives it up");
});

Deno.test("pin ranks: who is unread is known once the person is, and the pins are ranked again then", async () => {
  const controls: Controls = { me: null, views: 0, block: () => undefined };
  const unread = thread("unread", 3, 3, BEN);
  const { comments, pins } = await crowd(controls, [unread]);
  assertEquals(
    drawn(pins).includes("unread"),
    false,
    "nobody is the reader yet, so it ranks as read",
  );
  controls.me = ANA;
  comments.place();
  assertEquals(drawn(pins), ["unread"], "the person is known: the unread thread takes its cell");
});

Deno.test("pin ranks: a patch with threads and read points reads the pins once", () => {
  const controls: Controls = { ...NOBODY, views: 0 };
  const comments = new BoardComments("b1", host(controls), null);
  comments.load([thread("a", 1, 1)]);
  const before = controls.views;
  comments.patch([thread("b", 2, 2)], undefined);
  comments.patchReads([{ thread: "a", message: "m1" }]);
  const separate = controls.views - before;
  const mid = controls.views;
  comments.hold(() => {
    comments.patch([thread("c", 3, 3)], undefined);
    comments.patchReads([{ thread: "b", message: "m1" }]);
  });
  assertEquals(controls.views - mid, 1, "held, one read at the end");
  assertEquals(separate, 2, "not held, one read for each change");
  // A hold that changes nothing reads nothing, and a hold that throws still reads what it changed.
  const quiet = controls.views;
  comments.hold(() => {});
  assertEquals(controls.views, quiet);
  try {
    comments.hold(() => {
      comments.patch([thread("d", 4, 4)], undefined);
      throw new RangeError("a change that fails after one that landed");
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  assertEquals(controls.views - quiet, 1);
});

Deno.test("pin ranks: a pin on a block that arrives later is drawn at the next frame, and the frames stop asking", async () => {
  const frames: (() => void)[] = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(() => callback(0));
  try {
    const blocks = new Map<string, { x: number; y: number; w: number; h: number }>();
    const controls: Controls = { ...NOBODY, block: (id) => blocks.get(id) };
    const comments = new BoardComments("b1", host(controls), null);
    const pinned: CommentThread = {
      ...thread("p", 0, 0),
      anchor: { type: "block", block: "b1", x: 0.5, y: 0.5 },
    };
    comments.load([pinned]);
    const made = pin();
    comments.element("p", made.element);
    await Promise.resolve();
    assertEquals(made.shown(), false);
    assertEquals(frames.length > 0, true, "a frame is asked for while a block is missing");
    blocks.set("b1", { x: 100, y: 100, w: 20, h: 20 });
    frames.shift()?.();
    assertEquals(made.shown(), true, "the block came and the next frame drew the pin");
    // A block that never comes is asked for a couple of seconds of frames and then left.
    const lost = new BoardComments("b2", host({ ...NOBODY }), null);
    lost.load([{ ...thread("q", 0, 0), anchor: { type: "block", block: "never", x: 0, y: 0 } }]);
    lost.element("q", pin().element);
    await Promise.resolve();
    let asked = 0;
    while (frames.length > 0 && asked < 1_000) {
      frames.shift()?.();
      asked++;
    }
    assertEquals(asked > 0 && asked <= 130, true, `asked ${asked} frames`);
  } finally {
    globalThis.requestAnimationFrame = original;
  }
});

Deno.test("pin ranks: the wheel hand-over is the host's, nothing without one, and each stop is the host's own", () => {
  const comments = new BoardComments("b1", host({ ...NOBODY }), null);
  const element = Object.create(null);
  const stop = comments.listenToSurface(element);
  stop();
  const stops: string[] = [];
  const handed: unknown[] = [];
  const surfaced = new BoardComments(
    "b1",
    host({
      ...NOBODY,
      surface: (given) => {
        handed.push(given);
        return () => void stops.push("stopped");
      },
    }),
    null,
  );
  const end = surfaced.listenToSurface(element);
  assertEquals(handed, [element]);
  end();
  assertEquals(stops, ["stopped"]);
});

Deno.test("pin ranks: waiting pins ask at one frame at a time, and stop asking when the frames are spent (#2926)", async () => {
  const frames: (() => void)[] = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(() => callback(0));
  try {
    let lookups = 0;
    const controls: Controls = {
      ...NOBODY,
      block: () => {
        lookups++;
        return undefined;
      },
    };
    const comments = new BoardComments("b1", host(controls), null);
    const waiting = Array.from({ length: 1_000 }, (_, at): CommentThread => ({
      ...thread(`w${at}`, 0, 0),
      anchor: { type: "block", block: `never${at}`, x: 0, y: 0 },
    }));
    comments.load(waiting);
    for (const one of waiting) comments.element(one.id, pin().element);
    await Promise.resolve();
    // A pan of 60 camera events a second starts no chain of its own: one frame is waiting.
    for (let event = 0; event < 60; event++) comments.place();
    assertEquals(frames.length, 1);
    // The frames run until they are spent; then the camera asks nothing more of the scene.
    let spent = 0;
    while (frames.length > 0 && spent < 1_000) {
      frames.shift()?.();
      spent++;
    }
    assertEquals(spent <= 130, true, `${spent} frames`);
    const after = lookups;
    for (let event = 0; event < 200; event++) comments.place();
    assertEquals(
      lookups,
      after,
      "no lookup for a pin the scene never had, once the frames are spent",
    );
    assertEquals(frames.length, 0);
  } finally {
    globalThis.requestAnimationFrame = original;
  }
});
