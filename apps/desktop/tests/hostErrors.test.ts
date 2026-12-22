/**
 * @module
 * Tests for the shell host's typed errors (#1287, ADR-0321): what the host refuses is a standard
 * class with its code, an expected failure (a file not there, a copy that does not answer, a
 * signal the platform refuses) is passed over by its class, and every other failure is logged
 * rather than swallowed, once where it would repeat.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ownField } from "@notorious/validation";
import { ArgumentError, NotFoundError, NotSupportedError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { takeClosedMark, writeClosedMark } from "../closedMark.ts";
import { FolderDialog } from "../dialogThread.ts";
import { watchPower } from "../powerWatch.ts";
import { isUnanswered } from "../singleInstance.ts";
import { type SignalRuntime, stopOnSignals } from "../stopSignals.ts";
import { isGone } from "../ui/pageSource.ts";
import { FontFiles } from "../ui/fontFiles.ts";

/**
 * Runs `test` with every logged error's code and part collected, the lines kept from before
 * left out, and the log's route put back afterwards.
 */
async function withLog(test: (logged: string[]) => Promise<void> | void): Promise<void> {
  // The lines kept while no route took them belong to earlier tests: they are let go first.
  routeErrorLog(() => {})();
  const logged: string[] = [];
  const restore = routeErrorLog((line) => {
    const error = ownField(JSON.parse(line), "error");
    logged.push(`${ownField(error, "code")} ${ownField(error, "part")}`);
  });
  try {
    await test(logged);
  } finally {
    restore();
  }
}

Deno.test("host errors: a missing mark is passed over quietly, a folder that refuses is logged", async () => {
  await withLog(async (logged) => {
    const folder = await Deno.makeTempDir({ prefix: "notorious-host-errors-" });
    try {
      assertEquals(takeClosedMark(folder), false);
      assertEquals(logged, [], "no mark is how a start finds it");
      // A mark in a folder that is not there cannot be written: why is logged, never thrown.
      writeClosedMark(join(folder, "gone", "deeper"));
      assertEquals(logged, ["unexpected shell"]);
    } finally {
      await Deno.remove(folder, { recursive: true });
    }
  });
});

Deno.test("host errors: a signal the platform refuses is skipped, any other failure is logged", async () => {
  await withLog(async (logged) => {
    const listened: Deno.Signal[] = [];
    const exits: number[] = [];
    let handler = () => {};
    const runtime: SignalRuntime = {
      listen: (signal, listener) => {
        if (signal === "SIGBREAK") throw new TypeError("not on this platform");
        if (signal === "SIGHUP") throw new RangeError("something else");
        listened.push(signal);
        handler = listener;
      },
      forget: () => {},
      exit: (code) => void exits.push(code),
    };
    stopOnSignals(() => Promise.reject(new Error("the save failed")), runtime, [
      "SIGBREAK",
      "SIGHUP",
      "SIGINT",
    ]);
    // The refusal by type is passed over; the other is logged; the last signal still listens.
    assertEquals(listened, ["SIGINT"]);
    assertEquals(logged, ["unexpected shell"]);
    // A stop that fails still exits, and why it failed is logged.
    handler();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(exits, [0]);
    assertEquals(logged, ["unexpected shell", "unexpected shell"]);
  });
});

Deno.test("host errors: a power read that keeps throwing is logged once, not on every poll", async () => {
  await withLog(async (logged) => {
    const announced: boolean[] = [];
    const stop = watchPower({ announcePower: (saving) => announced.push(saving) }, () => {
      throw new Error("no power api");
    }, 2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    stop();
    assertEquals(logged, ["unexpected shell"]);
    assertEquals(announced, [], "a read that throws counts as not saving, which is no change");
  });
});

Deno.test("host errors: isUnanswered is true only for what fetch throws when nothing answers", () => {
  assert(isUnanswered(new TypeError("connection refused")));
  assert(isUnanswered(new DOMException("late", "TimeoutError")));
  assert(isUnanswered(new DOMException("stopped", "AbortError")));
  // Anything else, and anything shaped to look like it, is not.
  const others: unknown[] = [
    new DOMException("other", "NotFoundError"),
    new RangeError("x"),
    new Error("TimeoutError"),
    { name: "TimeoutError" },
    "TypeError",
    null,
    undefined,
    ...PROTOTYPE_WORDS,
  ];
  for (const other of others) assertEquals(isUnanswered(other), false, String(other));
});

Deno.test("host errors: isGone is true only for a file that is not there or may not be read", () => {
  assert(isGone(new Deno.errors.NotFound("x")));
  assert(isGone(new Deno.errors.PermissionDenied("x")));
  const others: unknown[] = [
    new Deno.errors.BadResource("x"),
    new Deno.errors.AlreadyExists("x"),
    new Error("NotFound"),
    { name: "NotFound" },
    null,
    ...PROTOTYPE_WORDS,
  ];
  for (const other of others) assertEquals(isGone(other), false, String(other));
});

Deno.test("host errors: a font refusal says the same words with the class of its reason", async () => {
  const fonts = new FontFiles();
  const slice = { id: "sc-004", range: "U+4e00-4e10", bytes: 8, sha256: `${"A".repeat(43)}=` };
  const manifest = JSON.stringify({ version: 1, scripts: [{ id: "sc", slices: [slice] }] });
  // An id that is no font's at all is an ArgumentError; one the manifest does not list is not
  // there; a build with no fonts has none to give.
  const malformed = await assertRejects(() => fonts.answer(manifest, "../x"), ArgumentError);
  assertEquals([malformed.code, malformed.message], [
    "argument.invalid",
    "not a font the app carries",
  ]);
  const unlisted = await assertRejects(() => fonts.answer(manifest, "sc-005"), NotFoundError);
  assertEquals([unlisted.code, unlisted.message], ["item.not-found", "not a font the app carries"]);
  const none = await assertRejects(() => fonts.answer(null, "manifest"), NotFoundError);
  assertEquals(none.context["what"], "fonts");
});

Deno.test("host errors: a dialog where there is none is not supported, by its code", async () => {
  const unavailable = new FolderDialog(false);
  const refusal = await assertRejects(
    () => unavailable.choose({ title: "Choose", startIn: null }),
    NotSupportedError,
  );
  assertEquals([refusal.code, refusal.severity], ["operation.not-supported", "refusal"]);
  await assertRejects(() => unavailable.show("C:\\x"), NotSupportedError);
  await assertRejects(() => unavailable.open("https://example.com"), NotSupportedError);
});
