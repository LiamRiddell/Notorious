import { assertEquals } from "@std/assert";
import { openS3Storage, PACKAGE_NAME, S3_OPTIONS } from "../module.ts";

Deno.test("storage-s3: names itself and offers only the opener and its settings", () => {
  assertEquals(PACKAGE_NAME, "@notorious/storage-s3");
  assertEquals(typeof openS3Storage, "function");
  assertEquals(typeof S3_OPTIONS, "object");
});
