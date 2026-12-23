/**
 * @module
 * The core's errors are typed (#1285, ADR-0321): each refusal is a standard class or a domain
 * class rebased on one, with its registered code and the words it always had, every domain class
 * keeps the word the Core API carries as its `reason`, and a failure the core recovers from is
 * logged through `logFailure` unless it was a refusal.
 */
import { assert, assertEquals, assertFalse, assertInstanceOf, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry, TEXT_EDGES } from "#test-kit";
import {
  ArgumentError,
  ArgumentOutOfRangeError,
  FormatError,
  InvalidOperationError,
  IOError,
  LimitExceededError,
  NotFoundError,
  NotoriousError,
  NotSupportedError,
  toWire,
  UnexpectedError,
} from "@notorious/validation/errors";
import { fromWire, routeErrorLog } from "@notorious/validation/errorReports";
import { FolderRefusal } from "../src/vaultStatus.ts";
import { vaultIdIn } from "../src/vaultFiles.ts";
import { logFailure } from "../src/failureLog.ts";
import { PictureRefusal } from "../src/exportPicture.ts";
import { PdfPictureError } from "../src/pdfPictures.ts";
import { RenderRefused } from "../src/renderHost.ts";
import { ReplayRefusal } from "../src/replayService.ts";
import { readGrants } from "../src/agentApprovals.ts";
import { readCamera } from "../src/boardCamera.ts";
import { readSummary } from "../src/boardSummary.ts";
import { checkedDeviceValue } from "../src/deviceState.ts";
import { readMyColors } from "../src/myColors.ts";
import { penToolOf, readPenPresets } from "../src/penPresets.ts";
import { readRecentBoards } from "../src/recentBoards.ts";
import { readRemovals } from "../src/removals.ts";
import { undoAuthorInput } from "../src/boardAuthorUndo.ts";
import { restorePlayhead } from "../src/boardRestore.ts";
import { embedFileName } from "../src/embedPreviews.ts";
import { previewInput, previewLook } from "../src/boardPreview.ts";
import { AGENT_REFUSALS, runAgent } from "../src/agentRun.ts";
import { ConnectionFeed } from "../src/connectionFeed.ts";
import { scanEvents } from "../testing.ts";
import { turnsFromComplete } from "./turnsFromComplete.ts";

/**
 * The lines `run` logged, each read back as the error's log entry.
 */
async function logged(run: () => unknown): Promise<{ code: string; name: string }[]> {
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await run();
  } finally {
    unroute();
  }
  return lines.map((line) => {
    const entry = JSON.parse(line).error;
    return { code: String(entry.code), name: String(entry.name) };
  });
}

Deno.test("typed errors: logFailure logs what is not a refusal and answers it typed", async () => {
  const foreign = new Error("the disk is full");
  let typed: NotoriousError | undefined;
  assertEquals(await logged(() => typed = logFailure(foreign)), [
    { code: "unexpected", name: "UnexpectedError" },
  ]);
  assertInstanceOf(typed, UnexpectedError);
  assertEquals(typed?.cause, foreign);
  assertEquals(typed?.part, "core");
  // A failure of another part says so, and a recoverable NotoriousError is logged as it is.
  const io = new IOError({ message: "locked" });
  assertEquals(await logged(() => assertEquals(logFailure(io, "search-worker"), io)), [
    { code: "io.failed", name: "IOError" },
  ]);
  const text = await logged(() =>
    assertEquals(logFailure("text", "search-worker").part, "search-worker")
  );
  assertEquals(text.length, 1);
  // A refusal is the answer already: it is handed back and never logged.
  const refusal = new NotFoundError({ message: "no board" });
  assertEquals(await logged(() => assertEquals(logFailure(refusal), refusal)), []);
});

Deno.test("typed errors: hostile: logFailure takes anything thrown and never throws", async () => {
  const hostile = [
    undefined,
    null,
    42,
    Symbol("thrown"),
    { message: "<script>alert(1)</script>" },
    new Proxy({}, {
      get() {
        throw new Error("a trap");
      },
    }),
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  const lines = await logged(() => {
    for (const thrown of hostile) assertInstanceOf(logFailure(thrown), NotoriousError);
  });
  assertEquals(lines.length, hostile.length);
  assert(lines.every((line) => line.code === "unexpected"));
});

Deno.test("typed errors: each domain class is its standard class with its code and reason", () => {
  const cases: [
    NotoriousError,
    new (...args: never[]) => NotoriousError,
    string,
    string,
    string,
  ][] = [
    [
      new FolderRefusal("cant_read", "no"),
      InvalidOperationError,
      "core.folder-refused",
      "FolderRefusal",
      "cant_read",
    ],
    [
      new PictureRefusal("too_large", "no"),
      InvalidOperationError,
      "core.picture-refused",
      "PictureRefusal",
      "too_large",
    ],
    [
      new RenderRefused("busy"),
      InvalidOperationError,
      "core.render-refused",
      "RenderRefused",
      "busy",
    ],
    [
      new ReplayRefusal("closed", "no"),
      InvalidOperationError,
      "core.replay-refused",
      "ReplayRefusal",
      "closed",
    ],
  ];
  for (const [error, standard, code, name, reason] of cases) {
    assertInstanceOf(error, standard);
    assertEquals(error.code, code);
    assertEquals(error.name, name);
    assertEquals(error.severity, "refusal");
    assertEquals(error.context["reason"] ?? error.context["problem"], reason);
    // Across a thread it arrives as its standard class, with its own name and code.
    const read = fromWire(toWire(error));
    assertInstanceOf(read, standard);
    assertEquals([read.name, read.code], [name, code]);
  }
  assertEquals(new FolderRefusal("not_chosen", "x".repeat(900)).message.length, 500);
  const pdf = new PdfPictureError("not a PNG", new TypeError("cut"));
  assertInstanceOf(pdf, FormatError);
  assertEquals([pdf.code, pdf.name], ["core.pdf-picture", "PdfPictureError"]);
  assertInstanceOf(pdf.cause, TypeError);
  const cause = new Error("the window went away");
  assertEquals(new RenderRefused("open_failed", cause).cause, cause);
  assertEquals(new ReplayRefusal("refused", "that replay closed", cause).cause, cause);
  assertEquals(new PictureRefusal("invalid", "no", cause).cause, cause);
  assertEquals(new RenderRefused("busy").cause, undefined);
});

Deno.test("typed errors: hostile: a reason that is no id is left out of the context, never the field", () => {
  for (const word of ["has space", "<b>", "x".repeat(500), ...PROTOTYPE_WORDS]) {
    const refusal = new PictureRefusal(word, "no");
    assertEquals(refusal.reason, word);
    assertEquals(refusal.code, "core.picture-refused");
  }
});

Deno.test("typed errors: input refusals are ArgumentErrors naming the argument", () => {
  const argument = (run: () => unknown) => assertThrows(run, ArgumentError).context["argument"];
  assertEquals(argument(() => undoAuthorInput({ name: "Ada", since: 1 })), "kind");
  assertEquals(argument(() => undoAuthorInput({ kind: "person", since: 1 })), "name");
  assertEquals(
    argument(() => undoAuthorInput({ kind: "person", name: "Ada", since: -1 })),
    "since",
  );
  assertEquals(argument(() => restorePlayhead({ index: 1, time: 2 })), "index");
  assertEquals(argument(() => restorePlayhead(null)), "index");
  assertEquals(argument(() => penToolOf("eraser")), "tool");
  assertEquals(argument(() => embedFileName("youtube", "../etc")), "video");
  assertEquals(argument(() => previewLook("sepia")), "look");
  assertEquals(argument(() => previewInput({ look: "light" })), "preview");
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => penToolOf(word), ArgumentError);
    assertThrows(() => previewLook(word), ArgumentError);
    assertThrows(() => restorePlayhead({ [word]: 1 }), ArgumentError);
  }
});

Deno.test("typed errors: an agent's question is refused by class, with the words it had", async () => {
  const parts = (available: boolean, known: boolean) => ({
    credentials: () => Promise.resolve(known ? { endpoint: "x", model: "m", key: null } : null),
    blocks: () => Promise.resolve([]),
    turns: turnsFromComplete({
      available,
      complete: () => Promise.reject(new Error("never called")),
    }),
    open: () => Promise.reject(new Error("never opened")),
    keep: () => Promise.resolve(),
  });
  const question = (text: string) => ({ model: "m", question: text, board: null, ids: [] });
  const empty = await runAgent(parts(true, true), question("  ")).catch((error) => error);
  assertInstanceOf(empty, ArgumentError);
  assertEquals(empty.message, AGENT_REFUSALS.noQuestion);
  const unknown = await runAgent(parts(true, false), question("Why?")).catch((error) => error);
  assertInstanceOf(unknown, NotFoundError);
  assertEquals(unknown.message, AGENT_REFUSALS.noModel);
  const away = await runAgent(parts(false, true), question("Why?")).catch((error) => error);
  assertInstanceOf(away, NotSupportedError);
  assertEquals(away.message, AGENT_REFUSALS.unavailable);
});

Deno.test("typed errors: hostile: kept values that are not JSON read as nothing kept, and nothing throws", () => {
  const broken = ["{", "[1,", "\u0000", "nul", '{"a":}', '"\\ud800', ...TEXT_EDGES];
  for (const text of broken) {
    assertEquals(readGrants(text), {}, text);
    assertEquals(readCamera(text), null, text);
    assertEquals(readSummary(text), null, text);
    assertEquals(readMyColors(text), [], text);
    assertEquals(readRecentBoards(text), [], text);
    assertEquals(readRemovals(text), [], text);
    assertEquals(readPenPresets(text), readPenPresets(null), text);
    assertEquals(checkedDeviceValue("rail.layout", text), null, text);
  }
  // Prototype words as keys stay plain keys.
  assertFalse(Object.hasOwn(readGrants('{"__proto__": {}}'), "polluted"));
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("typed errors: a folder's vault id is null for no file, no JSON or no id, and a folder past reading is logged", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-vault-id-" });
  try {
    assertEquals(await logged(async () => assertEquals(await vaultIdIn(folder), null)), []);
    await Deno.writeTextFile(join(folder, "notorious.json"), "{ not json");
    assertEquals(await vaultIdIn(folder), null);
    await Deno.writeTextFile(join(folder, "notorious.json"), '{"id": "__proto__"}');
    assertEquals(await vaultIdIn(folder), null);
    await Deno.writeTextFile(
      join(folder, "notorious.json"),
      '{"id": "01JB8Q0000000000000000VXT0"}',
    );
    assertEquals(await vaultIdIn(folder), "01JB8Q0000000000000000VXT0");
    // A vault file that is a folder cannot be read: no id, and the failure reaches the log.
    await Deno.remove(join(folder, "notorious.json"));
    await Deno.mkdir(join(folder, "notorious.json"));
    const lines = await logged(async () => assertEquals(await vaultIdIn(folder), null));
    assertEquals(lines.map((line) => line.code), ["unexpected"]);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("typed errors: a connection listener that throws is logged and the others still hear", async () => {
  const feed = new ConnectionFeed();
  const heard: number[] = [];
  feed.listen("b1", () => {
    throw new Error("a broken follower");
  });
  feed.listen("b1", (batch) => heard.push(batch.seq));
  const lines = await logged(() => feed.add({ board: "b1", seq: 3, events: [], omitted: 0 }));
  assertEquals(heard, [3]);
  assertEquals(lines, [{ code: "unexpected", name: "UnexpectedError" }]);
});

Deno.test("typed errors: a scan past its limit is a TimeoutError, a limit that is none is refused", async () => {
  const silent = { next: () => new Promise<never>(() => {}) };
  for (const limit of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const refused = await scanEvents(silent, 0, () => undefined, "a patch", limit).catch((error) =>
      error
    );
    assertInstanceOf(refused, ArgumentOutOfRangeError);
  }
  const late = await scanEvents(silent, 0, () => undefined, "a patch", 20).catch((error) => error);
  assertEquals(late.code, "operation.timed-out");
  assertInstanceOf(late, NotoriousError);
  assertFalse(late instanceof LimitExceededError);
});
