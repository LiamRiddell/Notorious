/// <reference lib="dom" />
/**
 * @module
 * The page the browser test of canvas items loads: the real overlay over a stand-in board. The
 * stand-in is a full window `<canvas>` and a listener that answers the board's inspection event the
 * way the app does (`packages/app/src/boardInspection.ts`) from a short list of blocks and a camera
 * the test moves. It is bundled by the test and never imported by anything else. The test reaches
 * it through `window.harness`.
 */
import type { FeedbackTransport, Outcome } from "../overlay/client.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import type { FeedbackCapture, FeedbackView } from "../schema.ts";
import { BOARD_INSPECT_EVENT, BOARD_MOVED_EVENT } from "../overlay/canvasItems.ts";

interface Block {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}

const blocks: Block[] = [
  { id: "bsticky000001", type: "stickyNote", x: 100, y: 100, w: 200, h: 100, text: "Hello" },
  { id: "bframe0000002", type: "frame", x: 400, y: 120, w: 300, h: 200, text: "" },
];
const camera = { x: 0, y: 0, zoom: 1 };
const items: FeedbackView[] = [];
const submitted: FeedbackCapture[] = [];
/**
 * What the stand-in board answers instead of the truth, so a test can be hostile.
 */
const override: { answer: unknown } = { answer: undefined };

/**
 * The stand-in's answer for one block, in the shape the app's inspector gives.
 */
function answerFor(block: Block): Record<string, unknown> {
  return {
    id: block.id,
    boardId: "board0000000001",
    type: block.type,
    board: { x: block.x, y: block.y, width: block.w, height: block.h },
    screen: {
      x: (block.x - camera.x) * camera.zoom,
      y: (block.y - camera.y) * camera.zoom,
      width: block.w * camera.zoom,
      height: block.h * camera.zoom,
    },
    zoom: camera.zoom,
    visible: true,
    title: "",
    text: block.text,
    parent: null,
    locked: false,
    collapsed: false,
  };
}

document.addEventListener(BOARD_INSPECT_EVENT, (event) => {
  if (!(event instanceof CustomEvent) || event.detail.answer !== null) return;
  if (override.answer !== undefined) {
    event.detail.answer = override.answer;
    return;
  }
  const { at, id } = event.detail;
  const found = id !== undefined
    ? blocks.find((block) => block.id === id)
    : blocks.find((block) => {
      const left = (block.x - camera.x) * camera.zoom;
      const top = (block.y - camera.y) * camera.zoom;
      return at.x >= left && at.x <= left + block.w * camera.zoom && at.y >= top &&
        at.y <= top + block.h * camera.zoom;
    });
  event.detail.answer = found === undefined ? null : answerFor(found);
});

const ok = (value: string): Outcome<string> => ({ ok: true, value });
const transport: FeedbackTransport = {
  change: () =>
    Promise.resolve({ ok: true, value: { state: "none", files: [], checks: "", running: false } }),
  conclude: () => Promise.resolve({ ok: true, value: null }),
  list: () => Promise.resolve({ ok: true, value: structuredClone(items) }),
  submit: (capture) => {
    submitted.push(capture);
    return Promise.resolve(ok("fb-000009-abcdef"));
  },
  message: () => Promise.resolve(ok("fb-000004-abcdef")),
  reply: (id) => Promise.resolve(ok(id)),
  act: () => Promise.resolve({ ok: true, value: null }),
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

/**
 * Moves the stand-in's camera and tells the page, as the app's board does.
 */
function move(x: number, y: number, zoom: number): void {
  camera.x = x;
  camera.y = y;
  camera.zoom = zoom;
  document.dispatchEvent(new Event(BOARD_MOVED_EVENT));
}

Reflect.set(window, "harness", { overlay, items, submitted, blocks, override, move, camera });
