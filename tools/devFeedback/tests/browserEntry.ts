/// <reference lib="dom" />
/**
 * @module
 * The page the browser test of the docked panel loads: the real overlay on a stand-in transport
 * that records what it is asked to send. It is bundled by the test and never imported by anything
 * else, so it is not part of the tool. The test reaches the overlay through `window.harness`.
 */
import type { FeedbackTransport, Outcome } from "../overlay/client.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import type { FeedbackView } from "../schema.ts";
import { capture } from "./fixtures.ts";

const items: FeedbackView[] = [
  {
    id: "fb-000001-abcdef",
    number: 1,
    status: "open",
    generation: 0,
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind: "comment",
    text: "Make it bigger",
    capture: capture("Make it bigger", "button#target"),
    history: [],
    eventCount: 0,
  },
  {
    id: "fb-000002-abcdef",
    number: 2,
    status: "open",
    generation: 0,
    receivedAt: "2026-12-06T10:01:00.000Z",
    kind: "message",
    text: "A word for the agent",
    history: [],
    eventCount: 0,
  },
];
const calls: string[] = [];
const delays: number[] = [];
const ok = (value: string): Outcome<string> => ({ ok: true, value });
const later = <Value>(value: Value): Promise<Value> =>
  new Promise((resolve) => setTimeout(() => resolve(value), 150));

const transport: FeedbackTransport = {
  change: () =>
    Promise.resolve({ ok: true, value: { state: "none", files: [], checks: "", running: false } }),
  conclude: () => Promise.resolve({ ok: true, value: null }),
  // The list is read when asked and answered after the next delay in `delays`, so a test can make
  // an older answer arrive after a newer one, as the network can.
  list: () => {
    const snapshot = structuredClone(items);
    const delay = delays.shift() ?? 0;
    return new Promise((resolve) =>
      setTimeout(() => resolve({ ok: true, value: snapshot }), delay)
    );
  },
  submit: () => later(ok("fb-000003-abcdef")),
  message: (text) => {
    calls.push(`message:${text}`);
    return later(ok("fb-000004-abcdef"));
  },
  reply: (id, text) => {
    calls.push(`reply:${id}:${text}`);
    return later(ok(id));
  },
  act: (id, action) => {
    const found = items.find((view) => view.id === id);
    if (found !== undefined) found.status = action === "dismiss" ? "dismissed" : "open";
    calls.push(`${action}:${id}`);
    return Promise.resolve({ ok: true, value: null });
  },
  listen: () => () => {},
};

const memory = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> => {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
};

const overlay = new FeedbackOverlay({
  document,
  transport,
  session: memory(),
  local: memory(),
  reload: () => {},
});
overlay.start();
// A stand-in for the app's window listeners, added after the overlay's: every key, clipboard and
// input event that reaches the page's own phases is recorded, and the panel must leave it empty.
const leaked: string[] = [];
for (
  const type of ["keydown", "keyup", "keypress", "paste", "copy", "cut", "beforeinput"]
) {
  globalThis.addEventListener(type, () => leaked.push(`${type}:window-capture`), true);
  globalThis.addEventListener(type, () => leaked.push(`${type}:window-bubble`));
  document.addEventListener(type, () => leaked.push(`${type}:document-bubble`));
}
Reflect.set(window, "harness", { overlay, calls, items, leaked, delays });
