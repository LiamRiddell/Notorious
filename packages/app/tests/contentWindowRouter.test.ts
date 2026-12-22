/**
 * @module
 * The page's end of a board's content windows (#1754): a block's host opens a window through the
 * router, each `board.content.window` event reaches the window it names, a message that comes
 * before the core named its window is held for it, and a window closed early is closed on the
 * core when its number comes. Hostile: a message that does not read, one for no window, a flood
 * of early messages, a core that refuses the open, and a router disposed with windows open.
 */
import { assert, assertEquals } from "@std/assert";
import { type ContentWindowMessage, createContentHost } from "@notorious/plugins";
import { BridgeError } from "../src/bridge.ts";
import { ContentWindowRouter, MAX_EARLY_MESSAGES } from "../src/contentWindowRouter.ts";

/**
 * A core the test answers: each open waits until the test gives its number.
 */
function core() {
  const opens: {
    block: string;
    request: unknown;
    answer: (subscription: number) => void;
    refuse: () => void;
  }[] = [];
  const closed: number[] = [];
  const router = new ContentWindowRouter({
    open: (block, request) =>
      new Promise<number>((answer, refuse) => {
        opens.push({
          block,
          request,
          answer,
          refuse: () => refuse(new BridgeError("the board is gone")),
        });
      }),
    close: (subscription) => {
      closed.push(subscription);
      return Promise.resolve();
    },
  });
  return { router, opens, closed };
}

/**
 * Lets the router's awaits run.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
}

const REQUEST = { start: 0, count: 60, fields: ["name"] };
const WINDOW: ContentWindowMessage = {
  kind: "window",
  window: {
    sequence: 1,
    start: 0,
    total: 2,
    fields: ["name"],
    rows: [{ id: "r1", values: ["a"] }],
  },
};

Deno.test("content window router: a host's window reaches it through the board's events", async () => {
  const { router, opens } = core();
  const host = createContentHost(router.openFor("t1"));
  host.subscribe(REQUEST, () => {});
  assertEquals(opens[0]?.block, "t1");
  assertEquals(opens[0]?.request, REQUEST);
  opens[0]?.answer(7);
  await settle();
  router.receive({ board: "b", subscription: 7, message: WINDOW });
  assert(host.state.status === "ready");
});

Deno.test("content window router: a message before the core's answer is held for its window", async () => {
  const { router, opens } = core();
  const seen: ContentWindowMessage[] = [];
  router.openFor("t1")(REQUEST, (message) => seen.push(message));
  router.receive({ subscription: 3, message: { kind: "refused", reason: "unreadable" } });
  opens[0]?.answer(3);
  await settle();
  assertEquals(seen, [{ kind: "refused", reason: "unreadable" }]);
});

Deno.test("content window router: a window closed before its number comes is closed on the core", async () => {
  const { router, opens, closed } = core();
  const seen: ContentWindowMessage[] = [];
  const close = router.openFor("t1")(REQUEST, (message) => seen.push(message));
  close();
  opens[0]?.answer(9);
  await settle();
  assertEquals(closed, [9]);
  router.receive({ subscription: 9, message: WINDOW });
  assertEquals(seen, []);
});

Deno.test("content window router: closing a window closes it on the core and hears nothing more", async () => {
  const { router, opens, closed } = core();
  const seen: ContentWindowMessage[] = [];
  const close = router.openFor("t1")(REQUEST, (message) => seen.push(message));
  opens[0]?.answer(4);
  await settle();
  close();
  await settle();
  assertEquals(closed, [4]);
  router.receive({ subscription: 4, message: WINDOW });
  assertEquals(seen, []);
});

Deno.test("content window router: a core that refuses the open ends the window as unreadable", async () => {
  const { router, opens } = core();
  const seen: ContentWindowMessage[] = [];
  router.openFor("t1")(REQUEST, (message) => seen.push(message));
  opens[0]?.refuse();
  await settle();
  assertEquals(seen, [{ kind: "refused", reason: "unreadable" }]);
});

Deno.test("content window router: messages that do not read, or flood ahead, are dropped", async () => {
  const { router, opens } = core();
  const seen: ContentWindowMessage[] = [];
  router.openFor("t1")(REQUEST, (message) => seen.push(message));
  for (
    const bad of [
      null,
      "window",
      { subscription: 0, message: WINDOW },
      { subscription: 1, message: { kind: "window" } },
      { subscription: 1, message: { kind: "__proto__" } },
      { subscription: 1, message: { kind: "refused", reason: "<script>" } },
    ]
  ) router.receive(bad);
  for (let at = 0; at < MAX_EARLY_MESSAGES + 50; at++) {
    router.receive({ subscription: 1, message: { kind: "closed" } });
  }
  opens[0]?.answer(1);
  await settle();
  assertEquals(seen.length, MAX_EARLY_MESSAGES);
  assert(seen.every((message) => message.kind === "closed"));
});

Deno.test("content window router: disposing closes every window and drops later messages", async () => {
  const { router, opens, closed } = core();
  const seen: ContentWindowMessage[] = [];
  router.openFor("t1")(REQUEST, (message) => seen.push(message));
  router.openFor("t2")(REQUEST, (message) => seen.push(message));
  opens[0]?.answer(1);
  await settle();
  router.dispose();
  opens[1]?.answer(2);
  await settle();
  assertEquals(closed.sort(), [1, 2]);
  router.receive({ subscription: 1, message: WINDOW });
  assertEquals(seen, []);
});
