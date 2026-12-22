/**
 * What the Loading pill says after "The board could not be opened." when a board's first load
 * failed (#160): the reason as a sentence, and the lead never said twice.
 */
import { assertEquals } from "@std/assert";
import { failureReason } from "../src/loadingPill.tsx";

const LEAD = "The board could not be opened.";

Deno.test("a reason in lower case becomes a sentence", () => {
  assertEquals(
    failureReason("the vault at D:\\notes has moved or been removed"),
    "The vault at D:\\notes has moved or been removed.",
  );
});

Deno.test("a reason that ends a sentence keeps its mark", () => {
  assertEquals(failureReason("Not allowed!"), "Not allowed!");
  assertEquals(failureReason("Is the drive there?"), "Is the drive there?");
});

Deno.test("an empty or blank reason says nothing more", () => {
  assertEquals(failureReason(""), "");
  assertEquals(failureReason("   \n "), "");
});

Deno.test("a reason that starts with the lead is not said twice", () => {
  assertEquals(failureReason(LEAD), "");
  assertEquals(failureReason(`${LEAD} the disk is full`), "The disk is full.");
});

Deno.test("surrounding space is trimmed and accented and Cyrillic letters are capitalized", () => {
  assertEquals(failureReason("  \u00e9cole moved  "), "\u00c9cole moved.");
  assertEquals(failureReason("\u0430dmin gone"), "\u0410dmin gone.");
});

Deno.test("script-shaped and prototype-shaped reasons are kept as text", () => {
  assertEquals(failureReason("<script>alert(1)</script>"), "<script>alert(1)</script>.");
  assertEquals(failureReason("__proto__"), "__proto__.");
});

Deno.test("a very long reason is returned whole for the caller to clip", () => {
  assertEquals(failureReason("x".repeat(100_000)).length, 100_001);
});
