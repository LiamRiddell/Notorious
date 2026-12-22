/**
 * @module
 * The line protocol between the loader and a child process (ADR-0490): a message is one JSON text
 * a line, the reader cuts lines out of chunks however they fall, and a line past the limit is
 * refused as soon as it is that long, so a child that never ends a line cannot grow the loader's
 * memory. The command that starts a child names the one program the app runs: a Deno runs the
 * child's module with no permission flags; the packaged app is started again with one argument.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { checkJson } from "@notorious/validation";
import { LimitExceededError } from "@notorious/validation/errors";
import {
  CHILD_HEAP_MEGABYTES,
  CHILD_MODE_ARGUMENT,
  CHILD_MODULE_URL,
  childCommand,
  HOST_MESSAGE,
  isDenoExecutable,
  lineOf,
  LineReader,
} from "../module.ts";

const encode = (text: string) => new TextEncoder().encode(text);

Deno.test("process lines: a line is its text and a break, and JSON never holds a raw break", () => {
  assertEquals(new TextDecoder().decode(lineOf('{"a":1}')), '{"a":1}\n');
  const text = JSON.stringify({ text: "one\ntwo\r\nthree\u2028" });
  assertEquals(text.includes("\n"), false);
  assertEquals(new LineReader(1_000).push(lineOf(text)), [text]);
});

Deno.test("process lines: lines are cut out of chunks however they fall", () => {
  const reader = new LineReader(1_000);
  assertEquals(reader.push(encode("one\ntw")), ["one"]);
  assertEquals(reader.push(encode("o\nthree")), ["two"]);
  assertEquals(reader.push(encode("\n\nfour\n")), ["three", "", "four"]);
  assertEquals(reader.push(new Uint8Array(0)), []);
});

Deno.test("process lines: a multi-byte character split between two chunks is whole in its line", () => {
  const bytes = encode("caf\u00e9 \u{1f600}\n");
  const reader = new LineReader(100);
  assertEquals(reader.push(bytes.subarray(0, 4)), []);
  assertEquals(reader.push(bytes.subarray(4)), ["caf\u00e9 \u{1f600}"]);
});

Deno.test("process lines: a line past the limit is refused as it grows, before it ends", () => {
  const reader = new LineReader(10);
  assertEquals(reader.push(encode("0123456789")), []);
  const refused = assertThrows(() => reader.push(encode("x")), LimitExceededError);
  assertEquals(refused.code, "codemode.message-size");
  assertEquals(refused.context["limit"], 10);
  // A finished line exactly at the limit is read; one byte more is not.
  assertEquals(new LineReader(10).push(encode("0123456789\n")), ["0123456789"]);
  assertThrows(() => new LineReader(10).push(encode("01234567890\n")), LimitExceededError);
});

Deno.test("process lines: a never-ending line costs no more than the limit", () => {
  const reader = new LineReader(1_000);
  let refusedAfter = -1;
  for (let chunk = 0; chunk < 1_000_000 && refusedAfter < 0; chunk += 1) {
    try {
      reader.push(new Uint8Array(100));
    } catch (error) {
      if (!(error instanceof LimitExceededError)) throw error;
      refusedAfter = chunk;
    }
  }
  assert(refusedAfter >= 0 && refusedAfter <= 11, `refused after ${refusedAfter} chunks`);
});

Deno.test("process lines: bytes that are not text still become a line, never a crash", () => {
  const reader = new LineReader(100);
  const lines = reader.push(new Uint8Array([0xff, 0xfe, 0x0a]));
  assertEquals(lines.length, 1);
  assertEquals(checkJson(HOST_MESSAGE, lines[0] ?? "", "host").ok, false);
});

Deno.test("child command: a Deno runs the child's module with no permission flag and a heap cap", () => {
  const command = childCommand("C:\\tools\\deno.exe");
  assertEquals(command.executable, "C:\\tools\\deno.exe");
  assertEquals(command.args, [
    "run",
    "--quiet",
    "--no-prompt",
    "--no-check",
    CHILD_MODULE_URL.href,
  ]);
  assertEquals(command.args.some((argument) => argument.startsWith("--allow")), false);
  assertEquals(command.env["DENO_V8_FLAGS"], `--max-old-space-size=${CHILD_HEAP_MEGABYTES}`);
  // Only the heap flag, and on Windows the two variables the packaged runtime needs.
  const extra = Object.keys(command.env).filter((name) => name !== "DENO_V8_FLAGS");
  assertEquals(extra.every((name) => name === "SYSTEMROOT" || name === "SYSTEMDRIVE"), true);
});

Deno.test("child command: the packaged app is started again with the one child argument", () => {
  const command = childCommand("C:\\Program Files\\Notorious\\notorious.exe");
  assertEquals(command.executable, "C:\\Program Files\\Notorious\\notorious.exe");
  assertEquals(command.args, [CHILD_MODE_ARGUMENT]);
  assertEquals(command.env["DENO_V8_FLAGS"], `--max-old-space-size=${CHILD_HEAP_MEGABYTES}`);
  // The same on the other systems' names for the app.
  assertEquals(childCommand("/opt/notorious/notorious").args, [CHILD_MODE_ARGUMENT]);
  assertEquals(childCommand("/Applications/Notorious.app/Contents/MacOS/notorious").args, [
    CHILD_MODE_ARGUMENT,
  ]);
});

Deno.test("child command: only a program named deno is taken for a Deno, whatever its folder", () => {
  for (const name of ["deno", "deno.exe", "/usr/bin/deno", "C:\\x\\DENO.EXE", "C:/x/Deno.exe"]) {
    assertEquals(isDenoExecutable(name), true, name);
  }
  for (const name of ["notorious.exe", "denoish", "deno.exe.bak", "my deno.exe", "", "/deno/app"]) {
    assertEquals(isDenoExecutable(name), false, name);
  }
});

Deno.test("child command: the heap cap is never below a floor", () => {
  const flag = (heap: number) => childCommand("deno", CHILD_MODULE_URL, heap).env["DENO_V8_FLAGS"];
  assertEquals(flag(0), "--max-old-space-size=16");
  assertEquals(flag(99.9), "--max-old-space-size=99");
});

Deno.test("host messages: a damaged or out of range line is refused, never read", () => {
  const read = (text: string) => checkJson(HOST_MESSAGE, text, "host").ok;
  assertEquals(read(JSON.stringify({ type: "prepare" })), true);
  assertEquals(read(JSON.stringify({ type: "answer", id: 3, result: "{}" })), true);
  assertEquals(read(JSON.stringify({ type: "answer", id: -1, result: "{}" })), false);
  assertEquals(read(JSON.stringify({ type: "answer", id: 1.5, result: "{}" })), false);
  assertEquals(read(JSON.stringify({ type: "answer", id: 1, result: 7 })), false);
  assertEquals(
    read(JSON.stringify({ type: "setup", ceilingBytes: 0, heapBytes: 1, stackBytes: 1 })),
    false,
  );
  assertEquals(read(JSON.stringify({ type: "run", code: "x".repeat(200_000) })), false);
  assertEquals(read(JSON.stringify({ type: "constructor" })), false);
  assertEquals(read(JSON.stringify({ type: "__proto__" })), false);
  assertEquals(read("not json"), false);
  assertEquals(read(""), false);
});
