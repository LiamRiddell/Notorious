/**
 * The board's panels take the core's updates inside a React transition (#1446): each change of a
 * feed is handed to the transition, the state read when it runs (so a burst applies the latest),
 * a stop lets the feed go, and a panel drawn first reads the feed's state at once. The feeds the
 * panels follow (the activity feed, the history reader, a thread) offer themselves as a source.
 */
import { assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import {
  followInTransition,
  type SnapshotSource,
  useTransitionSnapshot,
} from "../src/transitionSnapshot.ts";
import { Observable } from "../src/boardRecord.ts";

/**
 * A source whose state the test sets, telling its listeners.
 */
class Counter extends Observable<number> {
  constructor() {
    super(0);
  }

  /**
   * Sets the count and tells the listeners.
   */
  to(value: number): void {
    this.set(value);
  }
}

Deno.test("transition: each change is applied inside the transition, the latest state", () => {
  const counter = new Counter();
  const queued: (() => void)[] = [];
  const applied: number[] = [];
  const stop = followInTransition(counter.source, (state) => applied.push(state), (work) => {
    queued.push(work);
  });
  counter.to(1);
  counter.to(2);
  counter.to(3);
  assertEquals(applied, [], "nothing is drawn outside the transition");
  assertEquals(queued.length, 3);
  // Each transition reads the state when it runs: a burst draws its latest.
  for (const work of queued) work();
  assertEquals(applied, [3, 3, 3]);
  stop();
  counter.to(4);
  assertEquals(queued.length, 3, "a stopped follow hears nothing more");
});

Deno.test("transition: a source's listener that throws reaches the caller, never swallowed", () => {
  const counter = new Counter();
  followInTransition(counter.source, () => {
    throw new RangeError("drawing failed");
  }, (work) => work());
  let caught: unknown = null;
  try {
    counter.to(1);
  } catch (error) {
    caught = error;
  }
  assertEquals(caught instanceof RangeError, true);
});

/**
 * Draws a source's state as text.
 */
function Shown(props: { readonly source: SnapshotSource<string> }): ReactNode {
  return <p>{useTransitionSnapshot(props.source)}</p>;
}

Deno.test("transition: the first draw reads the source at once, whatever it holds", () => {
  for (const state of ["ready", "<script>x</script>", "__proto__", ""]) {
    const source: SnapshotSource<string> = { subscribe: () => () => {}, read: () => state };
    const html = renderToStaticMarkup(<Shown source={source} />);
    assertEquals(html, `<p>${state.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`);
  }
});

Deno.test("transition: a record offers the same source on every read, reading its state now", () => {
  const counter = new Counter();
  assertEquals(counter.source, counter.source);
  assertEquals(counter.source.read(), 0);
  counter.to(7);
  assertEquals(counter.source.read(), 7);
  let heard = 0;
  const stop = counter.source.subscribe(() => heard++);
  counter.to(8);
  stop();
  counter.to(9);
  assertEquals(heard, 1);
});
