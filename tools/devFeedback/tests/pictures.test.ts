import { assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { FEEDBACK_IMAGE_LIMITS } from "../images.ts";
import { altOf, BOARD_PICTURE_EVENT, boardPicture } from "../overlay/pictures.ts";
import { capture } from "./fixtures.ts";

function boardAnswering(answer: unknown): EventTarget {
  const target = new EventTarget();
  target.addEventListener(BOARD_PICTURE_EVENT, (event) => {
    if (event instanceof CustomEvent) event.detail.answer = answer;
  });
  return target;
}

Deno.test("pictures: the event name matches the app's, so the two sides can talk", async () => {
  const app = await Deno.readTextFile(
    fromFileUrl(new URL("../../../packages/app/src/boardInspection.ts", import.meta.url)),
  );
  assertStringIncludes(app, `BOARD_PICTURE_EVENT = "${BOARD_PICTURE_EVENT}"`);
});

Deno.test("pictures: a PNG the board answers with is read, anything else is no picture", async () => {
  const png = new Blob([new Uint8Array(10)], { type: "image/png" });
  assertEquals(await boardPicture(boardAnswering(Promise.resolve(png)), "b1"), png);
  assertEquals(await boardPicture(boardAnswering(png), "b1"), png, "a plain blob is read too");
  const refused: unknown[] = [
    null,
    undefined,
    Promise.resolve(null),
    Promise.resolve(new Blob([new Uint8Array(10)], { type: "image/svg+xml" })),
    Promise.resolve(new Blob([], { type: "image/png" })),
    Promise.resolve(
      new Blob([new Uint8Array(FEEDBACK_IMAGE_LIMITS.bytes + 1)], { type: "image/png" }),
    ),
    Promise.resolve("data:image/png;base64,AAAA"),
    Promise.resolve({ type: "image/png", size: 4 }),
    7,
  ];
  for (const answer of refused) {
    assertEquals(await boardPicture(boardAnswering(answer), "b1"), null);
  }
  // A page with no board listening gives nothing.
  assertEquals(await boardPicture(new EventTarget(), "b1"), null);
});

Deno.test("pictures: the event carries the id and a null answer to be filled", async () => {
  const seen: unknown[] = [];
  const target = new EventTarget();
  target.addEventListener(BOARD_PICTURE_EVENT, (event) => {
    if (event instanceof CustomEvent) seen.push({ ...event.detail });
  });
  await boardPicture(target, "bsticky000001");
  assertEquals(seen, [{ id: "bsticky000001", answer: null }]);
});

Deno.test("pictures: the words say what the picture shows and stay inside the limit", () => {
  assertEquals(altOf(capture()), "Screenshot of button Save, as it looked when you commented");
  const long = capture();
  const hostile = { ...long, element: { ...long.element, name: "w".repeat(180), snippet: "" } };
  assertEquals(altOf(hostile).length <= FEEDBACK_IMAGE_LIMITS.alt, true);
  const onCanvas = {
    ...long,
    item: {
      id: "bsticky000001",
      type: "stickyNote",
      board: { x: 0, y: 0, width: 10, height: 10 },
      screen: { x: 0, y: 0, width: 10, height: 10 },
      zoom: 1,
      title: "",
      text: "Ship it",
      locked: false,
      collapsed: false,
    },
  };
  assertStringIncludes(altOf(onCanvas), "Ship it");
});
