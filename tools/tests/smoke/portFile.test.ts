/**
 * Reading the DevTools port file while WebView2 may still be writing it: a missing file and a
 * Windows sharing violation both read as "not yet", and any other failure goes on to the caller.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { isSharingViolation, readPortFile } from "../../smoke/portFile.ts";

Deno.test("port file: the text is returned as it is read", async () => {
  assertEquals(
    await readPortFile("p", () => Promise.resolve("12345\n/devtools")),
    "12345\n/devtools",
  );
});

Deno.test("port file: a missing file and a sharing violation are not there yet", async () => {
  assertEquals(
    await readPortFile("p", () => Promise.reject(new Deno.errors.NotFound("gone"))),
    null,
  );
  const busy = new Deno.errors.Busy(
    "The process cannot access the file (os error 32): readfile 'p'",
  );
  assertEquals(await readPortFile("p", () => Promise.reject(busy)), null);
});

Deno.test("port file: any other failure is thrown on, and look-alikes are not a sharing violation", async () => {
  const denied = new Deno.errors.PermissionDenied("Access is denied (os error 5)");
  await assertRejects(
    () => readPortFile("p", () => Promise.reject(denied)),
    Deno.errors.PermissionDenied,
  );
  assertEquals(isSharingViolation(denied), false);
  assertEquals(isSharingViolation("(os error 32)"), false, "a string is no error");
  assertEquals(isSharingViolation(undefined), false);
  assertEquals(isSharingViolation(new Deno.errors.Busy("os error 320")), false);
  assertEquals(isSharingViolation(new Deno.errors.Busy("x (os error 32)")), true);
});
