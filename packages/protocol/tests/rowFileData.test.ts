/**
 * @module
 * A table row's file as it travels (#1411): its bytes as base64 up to 100 MB, the name it came in
 * under, and the extension of the blob a row's file names; anything that is not base64, or a blob
 * name that could reach outside `blobs/`, is refused.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import {
  MAX_ROW_FILE_BASE64,
  MAX_ROW_FILE_BYTES,
  ROW_FILE_DATA,
  ROW_FILE_GIVEN_NAME,
  rowFileExtension,
} from "../module.ts";

Deno.test("row file data: base64 of up to 100 MB, an empty file an empty text", () => {
  assertEquals(MAX_ROW_FILE_BASE64, Math.ceil(MAX_ROW_FILE_BYTES / 3) * 4);
  for (const data of ["", "AAAA", "JVBERi0xLjQ=", "QQ=="]) {
    assert(check(ROW_FILE_DATA, data).ok, data);
  }
  for (const data of ["A", "AAA", "AA=A", "A$==", "ab cd", "\u0000AAA"]) {
    assert(!check(ROW_FILE_DATA, data).ok, data);
  }
  assert(check(ROW_FILE_GIVEN_NAME, "C:\\Users\\Ana\\plan.pdf").ok);
  assert(!check(ROW_FILE_GIVEN_NAME, "").ok);
  assert(!check(ROW_FILE_GIVEN_NAME, "x".repeat(1_025)).ok);
});

Deno.test("row file extension: a row file's blob only, never a path or another kind", () => {
  assertEquals(rowFileExtension(`${"a".repeat(64)}.pdf`), "pdf");
  assertEquals(rowFileExtension(`${"a".repeat(64)}.png`), "png");
  for (
    const asset of [
      `${"a".repeat(64)}.exe`,
      `${"A".repeat(64)}.pdf`,
      `../${"a".repeat(62)}.pdf`,
      `${"a".repeat(64)}.pdf/x`,
      "__proto__",
      "",
    ]
  ) {
    assertEquals(rowFileExtension(asset), null, asset);
  }
});
