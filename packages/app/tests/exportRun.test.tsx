/**
 * @module
 * What the Export dialog tells about its export (exportRun.tsx, #1735, ADR-0319, ADR-0321): a
 * failure says first that the work is safe, then why in the catalog's words by the problem the core
 * sent and never in the core's English message; a fault that is no typed error goes to the page's
 * watchdog and never shows raw; one polite status region is always on the page and a failure is a
 * danger alert; a cancel is not a failure, and it is told from one by the problem that crossed the
 * bridge, which a test sends through the real bridge.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { AGENT_STOPPED } from "@notorious/protocol";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import { CanceledError, IOError, NotFoundError } from "@notorious/validation/errors";
import { Bridge, BridgeError } from "../src/bridge.ts";
import { type Translate, useTranslate } from "../src/language.ts";
import { WithMessages } from "../src/withMessages.tsx";
import {
  FailureNotice,
  failureReason,
  isCanceled,
  RunProgress,
  type RunState,
  StatusLine,
  stoppable,
} from "../src/exportRun.tsx";
import { fakeCore } from "./fakeCore.ts";
import { reported } from "./reportsHeard.ts";

/**
 * Words as the dialog says them, once the slice has arrived.
 */
function said(run: (translate: Translate) => string): string {
  return renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <Said run={run} />
    </WithMessages>,
  );
}

/**
 * A component that writes what `run` says with the page's translator.
 */
function Said(props: { readonly run: (translate: Translate) => string }) {
  return <span>{props.run(useTranslate())}</span>;
}

/**
 * The error the page gets when the core refuses with `problem`, read through the real bridge from
 * a core that answers as the core does: a refusal reply carrying the problem.
 */
async function refusedWith(
  problem: string | null,
  message = "words",
  facts?: unknown,
): Promise<unknown> {
  const core = fakeCore({
    answer: () =>
      Promise.reject(
        Object.assign(
          new Error(message),
          problem === null ? {} : { problem },
          facts === undefined ? {} : { facts },
        ),
      ),
  });
  const bridge = new Bridge(core.bindings);
  return await bridge.command("app.export.cancel", {}, AGENT_STOPPED).then(
    () => undefined,
    (error: unknown) => error,
  );
}

Deno.test("a Cancel that crossed the real bridge is told from a failure by its problem", async () => {
  const crossed = await refusedWith(EXPORT_PROBLEMS.canceled, "The export was canceled");
  assert(crossed instanceof BridgeError, "the page gets a BridgeError");
  assertEquals(crossed.problem, "canceled");
  assert(isCanceled(crossed));
  // A refusal with any other problem, or none, is a failure.
  for (const problem of [EXPORT_PROBLEMS.noSpace, "newer_format", null]) {
    assertFalse(isCanceled(await refusedWith(problem)), String(problem));
  }
  // The words of the message are no cancel: only the problem is read.
  assertFalse(isCanceled(await refusedWith(null, "The export was canceled")));
});

Deno.test("a cancel is told from a failure by its code or problem alone", () => {
  assert(isCanceled(new CanceledError({ message: "stopped" })));
  assertFalse(isCanceled(new IOError({ message: "operation.canceled" })));
  assertFalse(isCanceled({ code: "operation.canceled" }));
  assertFalse(isCanceled({ problem: "canceled" }));
  assertFalse(isCanceled(new BridgeError("canceled")));
});

Deno.test("a failure says why in the catalog's words by its problem, never the core's message", async () => {
  const words = new Map([
    [EXPORT_PROBLEMS.noSpace, "does not have room"],
    [EXPORT_PROBLEMS.noBoard, "open in a window"],
    [EXPORT_PROBLEMS.missing, "nothing to export"],
    [EXPORT_PROBLEMS.tooLarge, "too large"],
    [EXPORT_PROBLEMS.invalid, "cannot be exported together"],
    [EXPORT_PROBLEMS.rateLimited, "still running"],
  ]);
  for (const [problem, expected] of words) {
    const failure = await refusedWith(problem, "RAW core words <script>");
    const markup = said((translate) => failureReason(translate, failure));
    assertStringIncludes(markup, expected);
    assertFalse(markup.includes("RAW"), "the core's message is for the log");
  }
});

Deno.test("hostile: an unknown, prototype or look-alike problem says the generic words", () => {
  for (const problem of ["__proto__", "constructor", "toString", "NO_SPACE", "no space"]) {
    const failure = new BridgeError("RAW", problem);
    const markup = said((translate) => failureReason(translate, failure));
    assertStringIncludes(markup, "Something went wrong");
    assertFalse(markup.includes("RAW"), problem);
  }
  const typed = said((translate) => failureReason(translate, new IOError({ message: "RAW" })));
  assertStringIncludes(typed, "Something went wrong");
  assertFalse(typed.includes("RAW"));
});

Deno.test("a request the core never answered says it did not answer, and a typed error is not reported", async () => {
  const unanswered = new BridgeError("gone", undefined, { cause: new Error("closed") });
  const heard = await reported(() => {
    assertStringIncludes(
      said((translate) => failureReason(translate, unanswered)),
      "did not answer",
    );
    said((translate) => failureReason(translate, new NotFoundError({ message: "no board" })));
  });
  // A typed error was logged where it was thrown: nothing goes to the watchdog.
  assertEquals(heard, []);
});

Deno.test("hostile: a fault that is no typed error is reported and never shown raw", async () => {
  const raw = new TypeError("x is undefined at <script>alert(1)</script>");
  let markup = "";
  const heard = await reported(() => {
    markup = said((translate) => failureReason(translate, raw));
  });
  assertEquals(heard.length > 0, true, "the watchdog heard it");
  assertStringIncludes(markup, "Something went wrong");
  assertFalse(
    markup.includes("undefined") || markup.includes("script"),
    "the raw message is not shown",
  );
  // Strings, nothing, and look-alike objects are faults too, never words.
  for (
    const value of ["boom", null, undefined, { message: "forged", code: "operation.canceled" }]
  ) {
    const out = await reported(() => said((translate) => failureReason(translate, value)));
    assert(out.length > 0, String(value));
  }
});

Deno.test("the status region is always on the page and polite, and takes no room when empty", () => {
  const idle = renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <StatusLine
        status={{ kind: "idle" }}
        busy={false}
        name="Trip"
        estimate="About 2,208 by 1,128 pixels"
      />
    </WithMessages>,
  );
  assertStringIncludes(idle, 'role="status"');
  assertStringIncludes(idle, 'aria-live="polite"');
  assertStringIncludes(idle, "About 2,208 by 1,128 pixels");
  assertFalse(idle.includes("sr-only"));
  assertFalse(idle.includes('role="alert"'));
  // Mounted with nothing to say, it is still there for a screen reader, and takes no room.
  const quiet = renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <StatusLine status={{ kind: "idle" }} busy={false} name="Trip" estimate={null} />
    </WithMessages>,
  );
  assertStringIncludes(quiet, 'role="status"');
  assertStringIncludes(quiet, "sr-only");
});

Deno.test("a failure is a danger alert saying the work is safe first, and the polite line gives way", () => {
  const status = { kind: "failed", reason: "The drive does not have room." } as const;
  const failed = renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <StatusLine status={status} busy={false} name="Trip" estimate="About 1 by 1 pixels" />
      <FailureNotice status={status} />
    </WithMessages>,
  );
  assertStringIncludes(failed, 'role="alert"');
  assertStringIncludes(failed, "data-export-failure");
  assertStringIncludes(failed, "Your work is safe. The export did not finish.");
  assertStringIncludes(failed, "The drive does not have room.");
  assertFalse(failed.includes("About 1 by 1"), "the size gives way to the failure");
  const none = renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <FailureNotice status={{ kind: "idle" }} />
    </WithMessages>,
  );
  assertFalse(none.includes('role="alert"'));
});

Deno.test("each status is in the catalog's words: working, stopping, canceled, unstoppable, not stopped", () => {
  const words = (status: Parameters<typeof StatusLine>[0]["status"], busy: boolean) =>
    renderToStaticMarkup(
      <WithMessages slice="exportDialog">
        <StatusLine status={status} busy={busy} name="Trip" estimate={null} />
      </WithMessages>,
    );
  assertStringIncludes(words({ kind: "idle" }, true), "Exporting Trip");
  assertStringIncludes(words({ kind: "stopping" }, true), "Stopping the export");
  assertStringIncludes(words({ kind: "canceled" }, false), "Export canceled. Nothing was written.");
  assertStringIncludes(words({ kind: "unstoppable" }, true), "cannot be stopped");
  assertStringIncludes(words({ kind: "notStopped" }, true), "Could not stop the export");
  // A cancel is a neutral line, never an alert.
  assertFalse(words({ kind: "canceled" }, false).includes('role="alert"'));
});

Deno.test("with the progress bar on screen the status line does not say the same words again", () => {
  const line = (progressShown: boolean) =>
    renderToStaticMarkup(
      <WithMessages slice="exportDialog">
        <StatusLine
          status={{ kind: "idle" }}
          busy
          progressShown={progressShown}
          name="Trip"
          estimate="About 1 by 1 pixels"
        />
      </WithMessages>,
    );
  assertStringIncludes(line(false), "Exporting Trip");
  assertFalse(line(true).includes("Exporting Trip"));
  // The region stays mounted, and the size does not come back over the work.
  assertStringIncludes(line(true), 'role="status"');
  assertFalse(line(true).includes("About 1 by 1"));
});

/**
 * What the dialog's line says for a run, with the core's folder window open or not.
 */
function lineWhile(
  status: Parameters<typeof StatusLine>[0]["status"],
  busy: boolean,
  waiting: boolean | undefined,
  progressShown = false,
): string {
  return renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <StatusLine
        status={status}
        busy={busy}
        progressShown={progressShown}
        {...(waiting === undefined ? {} : { waiting })}
        name="Trip"
        estimate="About 1 by 1 pixels"
      />
    </WithMessages>,
  );
}

Deno.test("while the core's folder window is open a running export says it waits for the folder (#4047)", () => {
  for (const progressShown of [false, true]) {
    const open = lineWhile({ kind: "idle" }, true, true, progressShown);
    assertStringIncludes(open, "Waiting for you to choose the folder");
    assertStringIncludes(open, 'role="status"');
    assertFalse(open.includes("Exporting Trip"), "not the line of an export already working");
  }
  // Without the bar the line is seen; with it the bar shows the words and the line is read only.
  assertFalse(lineWhile({ kind: "idle" }, true, true, false).includes("sr-only"));
  assertStringIncludes(lineWhile({ kind: "idle" }, true, true, true), "sr-only");
});

Deno.test("when the folder window closes, the line goes back to what it said", () => {
  assertStringIncludes(lineWhile({ kind: "idle" }, true, false), "Exporting Trip");
  assertStringIncludes(lineWhile({ kind: "idle" }, true, undefined), "Exporting Trip");
  // With the bar shown the line is quiet again, as it was before the window opened.
  const quiet = lineWhile({ kind: "idle" }, true, false, true);
  assertFalse(quiet.includes("Waiting"));
  assertFalse(quiet.includes("Exporting Trip"));
});

Deno.test("hostile: the waiting words never show without a running export or over another status", () => {
  // No export running (the dialog is only open, or was reopened while a window is still open).
  const idle = lineWhile({ kind: "idle" }, false, true);
  assertFalse(idle.includes("Waiting"));
  assertStringIncludes(idle, "About 1 by 1 pixels");
  for (const kind of ["stopping", "canceled", "unstoppable", "notStopped"] as const) {
    assertFalse(lineWhile({ kind }, kind !== "canceled", true).includes("Waiting"), kind);
  }
  assertFalse(lineWhile({ kind: "failed", reason: "Nope." }, false, true).includes("Waiting"));
});

/**
 * A run as the dialog holds it, past its first 100 ms.
 */
function runAt(status: RunState["status"], busy = true, slow = true): RunState {
  return {
    busy,
    slow,
    status,
    fieldError: undefined,
    start: () => Promise.resolve(),
    cancel: () => Promise.resolve(),
    failField: () => {},
    clear: () => {},
  };
}

/**
 * The progress the dialog draws for a run.
 */
function progressFor(run: RunState, waiting: boolean | undefined, counted = false): string {
  return renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <RunProgress
        name="Trip"
        kind="picture"
        stoppable
        run={run}
        progress={counted ? { written: 3, total: 9 } : null}
        {...(waiting === undefined ? {} : { waiting })}
      />
    </WithMessages>,
  );
}

Deno.test("while it waits for the folder the bar names no step and the note says where to look", () => {
  const waiting = progressFor(runAt({ kind: "idle" }), true, true);
  assertStringIncludes(waiting, "Exporting Trip");
  // The bar says what is waited for beside its label, in view with the note under it.
  assertStringIncludes(waiting, "Waiting for you to choose the folder");
  assertStringIncludes(waiting, "look behind Notorious");
  assertFalse(waiting.includes("Painting the picture"));
  assertFalse(waiting.includes("3 of 9 files"), "no count of files before any is written");
  assertFalse(waiting.includes("Cancel stops the export"), "no promise made of a stop");
  // Once the window is gone it is the bar of an export painting, as before.
  const painting = progressFor(runAt({ kind: "idle" }), false);
  assertStringIncludes(painting, "Painting the picture");
  assertStringIncludes(painting, "Cancel stops the export and writes nothing.");
  assertFalse(painting.includes("look behind"));
  assertStringIncludes(progressFor(runAt({ kind: "idle" }), undefined, true), "3 of 9 files");
});

Deno.test("hostile: no bar and no waiting note when no export runs, or over a stop in progress", () => {
  assertEquals(progressFor(runAt({ kind: "idle" }, false), true), "");
  assertEquals(progressFor(runAt({ kind: "idle" }, true, false), true), "");
  const stopping = progressFor(runAt({ kind: "stopping" }), true);
  assertFalse(stopping.includes("look behind"));
});

Deno.test("only a picture or a PDF can be stopped; the diagram drawings and the text formats cannot", () => {
  assert(stoppable("picture") && stoppable("pdf"));
  for (const kind of ["diagrams", "markdown", "csv", "canvas", "vault"] as const) {
    assertFalse(stoppable(kind), kind);
  }
});

Deno.test("a full drive says both sizes in gigabytes, needed rounded up and free rounded down (#2991)", async () => {
  const GB = 1024 ** 3;
  const failure = await refusedWith(EXPORT_PROBLEMS.noSpace, "RAW", {
    needed: 4.41 * GB,
    free: 1.99 * GB,
  });
  assert(failure instanceof BridgeError);
  assertEquals(failure.facts, { needed: 4.41 * GB, free: 1.99 * GB });
  const markup = said((translate) => failureReason(translate, failure));
  assertStringIncludes(markup, "needs 4.5 GB");
  assertStringIncludes(markup, "has 1.9 GB free");
  assertFalse(markup.includes("RAW"), "the core's message is for the log");
});

Deno.test("a full drive with no facts, or only one size, says the plain line", async () => {
  for (const facts of [undefined, {}, { needed: 5 }, { free: 5 }]) {
    const failure = await refusedWith(EXPORT_PROBLEMS.noSpace, "RAW", facts);
    const markup = said((translate) => failureReason(translate, failure));
    assertStringIncludes(markup, "does not have room for this export");
    assertFalse(markup.includes("GB"), JSON.stringify(facts));
  }
});

Deno.test("hostile: facts that are text, nested, negative, not numbers or prototype names are ignored and the refusal still reads", async () => {
  const hostile: unknown[] = [
    { needed: "240", free: "120" },
    { needed: { deep: 1 }, free: 1 },
    { needed: Number.NaN, free: 1 },
    { needed: -1, free: 1 },
    { constructor: 1, needed: 2, free: 1 },
    JSON.parse('{"__proto__": {"needed": 1, "free": 1}}'),
    "needed",
    [1, 2],
    null,
  ];
  for (const facts of hostile) {
    const failure = await refusedWith(EXPORT_PROBLEMS.noSpace, "RAW", facts);
    assert(failure instanceof BridgeError, JSON.stringify(facts));
    assertEquals(failure.problem, EXPORT_PROBLEMS.noSpace);
    const markup = said((translate) => failureReason(translate, failure));
    assertStringIncludes(markup, "does not have room for this export");
    assertFalse(markup.includes("GB"), JSON.stringify(facts));
  }
});
