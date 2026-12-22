import { assert, assertEquals, assertFalse } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { checkLinks, isUnreachable, linkTargets } from "../documentLinks.ts";

Deno.test("linkTargets finds relative links and skips URLs, anchors, code and fences", () => {
  const md = [
    "[a](a.md) [b](https://x.example) [c](#here) [d](d.md#part) `[e](e.md)`",
    "```",
    "[f](f.md)",
    "```",
    '[g](g%20h.md "title") [i](mailto:x@y.z)',
  ].join("\n");
  assertEquals(linkTargets(md), [
    { line: 1, target: "a.md" },
    { line: 1, target: "d.md" },
    { line: 5, target: "g h.md" },
  ]);
});

Deno.test("linkTargets handles CRLF, an empty file and an unclosed fence", () => {
  assertEquals(linkTargets("[a](a.md)\r\n[b](b.md)"), [{ line: 1, target: "a.md" }, {
    line: 2,
    target: "b.md",
  }]);
  assertEquals(linkTargets(""), []);
  assertEquals(linkTargets("```\n[a](a.md)"), []);
});

Deno.test("checkLinks reports a missing page with its file and line", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(root, "docs"));
    await Deno.writeTextFile(join(root, "docs", "a.md"), "[ok](b.md)\n\n[gone](missing.md)\n");
    await Deno.writeTextFile(join(root, "docs", "b.md"), "[up](../docs/a.md)\n");
    assertEquals(await checkLinks(root), [{ file: "docs/a.md", line: 3, target: "missing.md" }]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("the repository has no broken links", async () => {
  assertEquals(await checkLinks(fromFileUrl(new URL("../..", import.meta.url))), []);
});

Deno.test("isUnreachable: a path not there is a broken link; any other failure is not", () => {
  assert(isUnreachable(new Deno.errors.NotFound("stat 'missing.md'")));
  assert(isUnreachable(new Deno.errors.NotADirectory("stat 'a.md/b.md'")));
  assert(isUnreachable(new TypeError("strings passed to WinAPI cannot contain NULs")));
  // Windows reports a reserved character as a plain error with the code of a missing path.
  const reserved = Object.assign(new Error("The filename syntax is incorrect."), {
    code: "ENOENT",
  });
  assert(isUnreachable(reserved));
  const tooLong = Object.assign(new Error("File name too long"), { code: "ENAMETOOLONG" });
  assert(isUnreachable(tooLong));
  // A disk the check may not read says nothing about the link, so the check stops instead.
  assertFalse(isUnreachable(new Deno.errors.PermissionDenied("stat 'docs'")));
  assertFalse(isUnreachable(new Error("no code")));
  assertFalse(isUnreachable({ code: "ENOENT" }));
  assertFalse(isUnreachable(null));
});

Deno.test("checkLinks reports a link to a name the disk cannot hold as broken", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "a.md"), "[odd](b%3Cc%3E.md)\n");
    assertEquals(await checkLinks(root), [{ file: "a.md", line: 1, target: "b<c>.md" }]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("linkTargets skips a fact placeholder, which is filled in when a post is made", () => {
  assertEquals(linkTargets("[a]({{link.site}}docs) and [b](real.md)"), [{
    line: 1,
    target: "real.md",
  }]);
});
