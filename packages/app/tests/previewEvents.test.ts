/**
 * @module
 * The signal that a board has a new preview picture (#160, ADR-0280): listeners hear each board,
 * one that stops hears no more, and one that throws stops no other.
 */
import { assertEquals } from "@std/assert";
import { onPreviewChanged, previewChanged } from "../src/previewEvents.ts";

Deno.test("preview events: each listener hears the board, and a stopped one hears no more", () => {
  const first: string[] = [];
  const second: string[] = [];
  const stopFirst = onPreviewChanged((board) => first.push(board));
  const stopSecond = onPreviewChanged((board) => second.push(board));
  previewChanged("a");
  stopFirst();
  previewChanged("b");
  stopSecond();
  previewChanged("c");
  assertEquals([first, second], [["a"], ["a", "b"]]);
});

Deno.test("preview events: a listener that throws stops no other, and prototype names are only names", async () => {
  const heard: string[] = [];
  const stopThrowing = onPreviewChanged(() => {
    throw new Error("a card failed");
  });
  const stop = onPreviewChanged((board) => heard.push(board));
  // What the listener threw goes to the page's watchdog, once for each change.
  const failures = await reported(() => {
    previewChanged("__proto__");
    previewChanged("constructor");
  });
  assertEquals(failures.length, 2);
  stopThrowing();
  stop();
  assertEquals(heard, ["__proto__", "constructor"]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

/**
 * What `run` handed to the platform's `reportError`, which the page's watchdog hears: each
 * report is caught here, so none ends the test as an uncaught error.
 */
async function reported(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    heard.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  try {
    await run();
    // A report from a promise handler arrives a moment later.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  return heard;
}
