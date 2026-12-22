/// <reference lib="dom" />
/**
 * @module
 * Tests for the Storybook harness's and scripts' typed errors (#1287, ADR-0321): a failed check
 * is a `StoryCheckError`, an `InvalidOperationError` from the page; a PNG that does not read is a
 * `PngError`, a `FormatError`; a package missing what the scripts use is a
 * `StorybookPackageError`, a `NotSupportedError`; and a request path whose escapes do not decode
 * is refused rather than thrown.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  FormatError,
  InvalidOperationError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { describeValue, expectEqual, StoryCheckError } from "../harness/assertions.ts";
import { PngError } from "../scripts/pngDecoder.ts";
import { servedPath } from "../scripts/staticServer.ts";
import { StorybookPackageError } from "../scripts/storybookPackages.ts";

Deno.test("story errors: a failed check is a StoryCheckError from the page, by its code", () => {
  const error = assertThrows(() => expectEqual(1, 2, "the count"), StoryCheckError);
  assert(error instanceof InvalidOperationError);
  assertEquals([error.name, error.code, error.part], [
    "StoryCheckError",
    "operation.invalid",
    "page",
  ]);
});

Deno.test("story errors: the scripts' own classes extend the closest standard class", () => {
  const png = new PngError("the PNG has no IHDR");
  assert(png instanceof FormatError);
  assertEquals([png.name, png.code, png.message], [
    "PngError",
    "data.malformed",
    "the PNG has no IHDR",
  ]);
  const missing = new StorybookPackageError("playwright");
  assert(missing instanceof NotSupportedError);
  assertEquals(missing.code, "operation.not-supported");
});

Deno.test("story errors: a value JSON cannot hold is described by its kind, never thrown", () => {
  const cyclic: Record<string, unknown> = {};
  cyclic["self"] = cyclic;
  assertEquals(describeValue(cyclic), "a object");
  assertEquals(describeValue(10n), "a bigint");
  assertEquals(describeValue({ toJSON: () => ({ toString: 1 }) }), '{"toString":1}');
});

Deno.test("story errors: a path whose escapes do not decode is refused, never thrown", () => {
  for (const path of ["/%E0%A4%A", "/%", "/%zz", "/%C0%AF"]) {
    assertEquals(servedPath(path), undefined, path);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(typeof (servedPath(`/${word}`) ?? ""), "string");
  }
});
