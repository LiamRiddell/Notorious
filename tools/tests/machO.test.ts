import { assertEquals, assertThrows } from "@std/assert";
import { FormatError } from "@notorious/validation/errors";
import { bytesSource, isHigher, machOMinimum, unpackVersion, versionText } from "../machO.ts";
import { build, command, thin, universal } from "./machOFixtures.ts";

const read = (bytes: Uint8Array) => {
  const found = machOMinimum(bytesSource(bytes));
  return found === null ? null : versionText(found);
};

Deno.test("machO: a thin program says its build version's minimum for macOS", () => {
  assertEquals(read(thin([build(1, 12)])), "12.0");
  assertEquals(read(thin([build(1, 10, 15)])), "10.15");
  assertEquals(read(thin([build(1, 11, 0)], 0xfeedface)), "11.0");
});

Deno.test("machO: the older version minimum command is read, and the highest command wins", () => {
  assertEquals(read(thin([command(0x24, [(10 << 16) | (13 << 8), 0])])), "10.13");
  assertEquals(
    read(thin([build(1, 11), command(0x24, [(10 << 16) | (9 << 8), 0]), build(1, 13)])),
    "13.0",
  );
});

Deno.test("machO: a patch part shows in the text, and another platform's minimum is ignored", () => {
  assertEquals(read(thin([command(0x32, [1, (12 << 16) | (3 << 8) | 1, 0, 0])])), "12.3.1");
  assertEquals(read(thin([build(2, 17), build(1, 12)])), "12.0");
  assertEquals(read(thin([build(2, 17)])), null);
  assertEquals(read(thin([])), null);
});

Deno.test("machO: a universal file counts every program in it, in either table width", () => {
  const programs = [thin([build(1, 11)]), thin([build(1, 12)]), thin([build(1, 10, 15)])];
  assertEquals(read(universal(programs)), "12.0");
  assertEquals(read(universal(programs, true)), "12.0");
  assertEquals(read(universal([thin([build(1, 11)])])), "11.0");
});

Deno.test("machO: a file that is not Mach-O answers null, never a guess", () => {
  const javaClass = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 0x34, 1, 2, 3]);
  for (
    const bytes of [
      new Uint8Array(),
      new Uint8Array(7),
      new TextEncoder().encode("#!/bin/sh\necho hello\n"),
      javaClass,
      new Uint8Array(64),
    ]
  ) assertEquals(read(bytes), null);
});

Deno.test("machO: a damaged file is refused with a FormatError", () => {
  // Each case spoils one field of a good file, or cuts it.
  const good = thin([build(1, 12)]);
  const cases: Record<string, Uint8Array> = {
    "cut inside the header": good.subarray(0, 20),
    "cut inside the commands": good.subarray(0, good.length - 4),
    "a command larger than the commands": (() => {
      const copy = good.slice();
      new DataView(copy.buffer).setUint32(36, 4000, true);
      return copy;
    })(),
    "a command size that is not a multiple of four": (() => {
      const copy = good.slice();
      new DataView(copy.buffer).setUint32(36, 22, true);
      return copy;
    })(),
    "a command size of zero": (() => {
      const copy = good.slice();
      new DataView(copy.buffer).setUint32(36, 0, true);
      return copy;
    })(),
    "more commands than bytes": (() => {
      const copy = good.slice();
      new DataView(copy.buffer).setUint32(16, 100, true);
      return copy;
    })(),
    "a huge command table": (() => {
      const copy = good.slice();
      new DataView(copy.buffer).setUint32(20, 0xffffffff, true);
      return copy;
    })(),
    "a build version too small": thin([command(0x32, [1])]),
    "a program outside the file": universal([good]).subarray(0, universal([good]).length - 5),
    "a program that is not Mach-O": (() => {
      const copy = universal([good]);
      copy.fill(0, 28, 32);
      return copy;
    })(),
  };
  for (const [what, bytes] of Object.entries(cases)) {
    assertThrows(() => machOMinimum(bytesSource(bytes)), FormatError, "damaged", what);
  }
});

Deno.test("machO: versions compare and print", () => {
  assertEquals(unpackVersion((12 << 16) | (3 << 8) | 1), { major: 12, minor: 3, patch: 1 });
  assertEquals(
    isHigher({ major: 12, minor: 0, patch: 0 }, { major: 11, minor: 9, patch: 9 }),
    true,
  );
  assertEquals(
    isHigher({ major: 10, minor: 15, patch: 0 }, { major: 10, minor: 15, patch: 0 }),
    false,
  );
  assertEquals(
    isHigher({ major: 10, minor: 15, patch: 1 }, { major: 10, minor: 15, patch: 0 }),
    true,
  );
  assertEquals(versionText({ major: 10, minor: 15, patch: 0 }), "10.15");
});
