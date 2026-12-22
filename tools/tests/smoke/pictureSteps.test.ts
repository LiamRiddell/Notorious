/**
 * @module
 * Tests for the everyday run's wait before a window picture (#1414): a picture of the window is
 * taken only once no dialog is showing and the scrim has had its beat to leave, so the board is
 * not photographed dimmed by an export dialog that is still going.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { SCRIM_LEAVE_MS, TOAST_LEAVE_MS, windowSettled } from "../../smoke/pictureSteps.ts";

/**
 * A page that answers the dialog query with each of `answers` in turn, then the last one forever,
 * and the toast query with each of `toasts` the same way (toasts left from the start by default),
 * and counts the queries.
 */
function pageAnswering(answers: readonly unknown[], toasts: readonly unknown[] = [false]) {
  const asked: string[] = [];
  let dialogs = 0;
  let toastChecks = 0;
  return {
    asked,
    get toastChecks() {
      return toastChecks;
    },
    evaluate(expression: string): Promise<unknown> {
      asked.push(expression);
      if (expression.includes("toast")) {
        toastChecks += 1;
        return Promise.resolve(toasts[Math.min(toastChecks - 1, toasts.length - 1)]);
      }
      dialogs += 1;
      return Promise.resolve(answers[Math.min(dialogs - 1, answers.length - 1)]);
    },
  };
}

Deno.test("window settled: a dialog still showing is waited out, then the scrim's beat is kept", async () => {
  const page = pageAnswering([true, true, false]);
  const started = performance.now();
  await windowSettled(page);
  const took = performance.now() - started;
  assertEquals(page.asked.filter((expression) => expression.includes("role=dialog")).length, 3);
  assert(took >= SCRIM_LEAVE_MS - 20, `the beat was kept: ${took} ms`);
});

Deno.test("window settled: no dialog at the start still keeps the beat, and asks once", async () => {
  const page = pageAnswering([false]);
  const started = performance.now();
  await windowSettled(page);
  assertEquals(page.asked.filter((expression) => expression.includes("role=dialog")).length, 1);
  assertEquals(page.toastChecks, 1);
  assert(performance.now() - started >= SCRIM_LEAVE_MS - 20);
});

Deno.test("window settled: an answer that is not false is a dialog still, never a pass", async () => {
  // A page that answers nothing readable (null, a string) is not taken for a clear window.
  const page = pageAnswering([null, "false", undefined, false]);
  await windowSettled(page);
  assertEquals(page.asked.filter((expression) => expression.includes("role=dialog")).length, 4);
});

Deno.test("window settled: a dialog that never leaves is refused with the wait named", async () => {
  const page = pageAnswering([true]);
  await assertRejects(() => windowSettled(page), Error, "the dialogs to leave");
});

Deno.test("window settled: a toast is waited out, then the picture may be taken", async () => {
  const page = pageAnswering([false], [true, true, false]);
  await windowSettled(page);
  assertEquals(page.toastChecks, 3);
});

Deno.test("window settled: a toast that stays is left after its time, never a hang", async () => {
  assert(TOAST_LEAVE_MS >= 5_000, "the export's toast needs a few seconds to leave");
  const page = pageAnswering([false], [true]);
  const started = performance.now();
  await windowSettled(page);
  assert(performance.now() - started >= TOAST_LEAVE_MS - 500);
  assert(page.toastChecks > 10);
});
