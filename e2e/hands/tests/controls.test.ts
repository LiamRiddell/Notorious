/**
 * @module
 * When the control hands read a focused part's ring (#4181, ADR-0692). A ring caught in the middle
 * of its fade is not the ring, and a wrong ring that has stopped changing is a fault at once.
 */
import { assert, assertEquals } from "@std/assert";
import { settledRingFault } from "../controls.ts";

/**
 * An animation the page runs, as far as the reading looks at it.
 */
interface Running {
  readonly playState: string;
  readonly effect: { getComputedTiming(): { readonly endTime: number } };
}

/**
 * A running animation that ends after `endTime` milliseconds.
 */
function running(endTime: number): Running {
  return { playState: "running", effect: { getComputedTiming: () => ({ endTime }) } };
}

/**
 * A page whose clock moves only when it is waited on. `animations` and `fault` say what it runs and
 * what is wrong with the ring at a moment.
 */
function pageOf(
  animations: (at: number) => readonly Running[],
  fault: (at: number, name: string) => string,
) {
  let at = 0;
  return {
    evaluate<Result>(script: string): Promise<Result> {
      const read = new Function("document", "notoriousKitParts", `return ${script};`);
      return Promise.resolve(read(
        { getAnimations: () => animations(at) },
        { ringFault: (name: string) => fault(at, name) },
      ));
    },
    waitForTimeout(milliseconds: number): Promise<void> {
      at += milliseconds;
      return Promise.resolve();
    },
    waited: () => at,
  };
}

Deno.test("control hands: a ring still fading in after 300 ms is read once the fade is over", async () => {
  const page = pageOf(
    (at) => at < 900 ? [running(150)] : [],
    (at, name) => at < 900 ? `${name} draws 1.63404px` : "",
  );
  assertEquals(await settledRingFault(page, "CopyField"), "");
});

Deno.test("control hands: a ring that changes with no animation is read once two readings agree", async () => {
  const page = pageOf(() => [], (at, name) => at < 900 ? `${name} draws ${at}px` : "");
  assertEquals(await settledRingFault(page, "CopyField"), "");
});

Deno.test("control hands: a wrong ring that has stopped changing is a fault, and is not waited on", async () => {
  const page = pageOf(() => [], (_at, name) => `${name} draws none`);
  assertEquals(await settledRingFault(page, "Switch"), "Switch draws none");
  assert(page.waited() < 1000, `waited ${page.waited()} ms`);
});

Deno.test("control hands: an animation with no end is not waited for", async () => {
  const page = pageOf(() => [running(Infinity)], () => "");
  assertEquals(await settledRingFault(page, "Button"), "");
  assert(page.waited() < 1000, `waited ${page.waited()} ms`);
});

Deno.test("control hands: a ring that never stops changing fails by the part's name", async () => {
  for (
    const page of [
      pageOf(() => [running(150)], () => ""),
      pageOf(() => [], (at, name) => `${name} draws ${at}px`),
    ]
  ) {
    assertEquals(
      await settledRingFault(page, "Slider"),
      "Slider never stopped changing its ring",
    );
  }
});
