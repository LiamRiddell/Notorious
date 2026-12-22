import { assertEquals } from "@std/assert";
import { openWebDavStorage, PACKAGE_NAME, WEBDAV_OPTIONS } from "../module.ts";

Deno.test("storage-webdav: names itself and offers only the opener and its settings", () => {
  assertEquals(PACKAGE_NAME, "@notorious/storage-webdav");
  assertEquals(typeof openWebDavStorage, "function");
  assertEquals(typeof WEBDAV_OPTIONS, "object");
});
