/**
 * The protocol's errors are NotoriousErrors (#1284, ADR-0321): a reused request id is an
 * ArgumentError with its own code, every other throw is a standard class with its default code,
 * and a transport whose port refuses a message closes and says why in the log.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError, FormatError, isNotoriousError, toWire } from "@notorious/validation/errors";
import { fromWire, routeErrorLog } from "@notorious/validation/errorReports";
import {
  AnswerMemory,
  faceFile,
  fontSliceFile,
  LaneQueue,
  portTransport,
  ReusedRequestId,
} from "../module.ts";
import { compareVersions } from "../src/releases.ts";

Deno.test("typed errors: a reused request id is an ArgumentError with its own code", async () => {
  const memory = new AnswerMemory<number>();
  assertEquals(await memory.answer(7, "first", () => Promise.resolve(1)), 1);
  const error = await assertRejects(
    () => memory.answer(7, "other", () => Promise.resolve(2)),
    ReusedRequestId,
  );
  assert(error instanceof ArgumentError);
  assertEquals([error.name, error.code, error.severity], [
    "ReusedRequestId",
    "request.id-reused",
    "refusal",
  ]);
  assertEquals(error.id, 7);
  const read = fromWire(toWire(error));
  assert(read instanceof ArgumentError);
  assertEquals(read.code, "request.id-reused");
  // A hostile id is cut in the message and kept whole on the error.
  const long = "x".repeat(10_000);
  await memory.answer(long, "a", () => Promise.resolve(3));
  const cut = await assertRejects(() => memory.answer(long, "b", () => Promise.resolve(4)));
  assert(isNotoriousError(cut, "request.id-reused"));
  assert(cut.message.length < 200);
});

Deno.test("typed errors: an id that is not a font's or a face's is an ArgumentError", () => {
  for (const id of ["", "../x", "ja-", "latin", ...PROTOTYPE_WORDS]) {
    const slice = assertThrows(() => fontSliceFile(id), ArgumentError);
    assertEquals([slice.code, slice.context["argument"]], ["argument.invalid", "id"]);
  }
  for (const id of ["", "../x", "Inter", "x".repeat(500), ...PROTOTYPE_WORDS]) {
    assertEquals(assertThrows(() => faceFile(id), ArgumentError).code, "argument.invalid");
  }
});

Deno.test("typed errors: a lane no queue has is an ArgumentError", () => {
  const queue = new LaneQueue<number>();
  for (const lane of ["nowhere", "", ...PROTOTYPE_WORDS]) {
    const error = assertThrows(() => Reflect.apply(queue.push, queue, [lane, 1]), ArgumentError);
    assertEquals(error.context["argument"], "lane");
  }
  assertEquals(queue.size(), 0);
});

Deno.test("typed errors: a malformed version is a FormatError", () => {
  assert(compareVersions("1.2.3", "1.2.4") < 0);
  for (const version of ["", "1.2", "v1.2.3", "1.2.3.4", "x".repeat(10_000)]) {
    const error = assertThrows(() => compareVersions(version, "1.0.0"), FormatError);
    assertEquals(error.code, "data.malformed");
    assert(error.message.length < 100);
  }
});

Deno.test("typed errors: a port that refuses a message closes the transport and is logged", () => {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  let closed = 0;
  try {
    const transport = portTransport({
      postMessage() {
        throw new DOMException("could not be cloned", "DataCloneError");
      },
      onmessage: null,
      close() {
        closed++;
      },
    });
    let told = 0;
    transport.onClose(() => told++);
    transport.send({ type: "hello" });
    // Once closed, nothing more is sent, so nothing more is logged.
    transport.send({ type: "again" });
    transport.close();
    assertEquals([closed, told], [1, 1]);
  } finally {
    restore();
  }
  assertEquals(lines.length, 1);
  assert((lines[0] ?? "").includes('"code":"unexpected"'), lines[0]);
});
