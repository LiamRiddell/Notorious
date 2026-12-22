import { assert, assertEquals } from "@std/assert";
import { ReplyScanner, SCANNER_LIMIT } from "../replyScanner.ts";

/**
 * Feeds `text` to a scanner in pieces of `size` characters and answers every element it finished.
 */
function scan(text: string, size: number) {
  const scanner = new ReplyScanner();
  const found = [];
  for (let at = 0; at < text.length; at += size) {
    found.push(...scanner.feed(text.slice(at, at + size)));
  }
  return found;
}

const REPLY = JSON.stringify({
  variations: [
    { title: "A", rules: [{ selector: "&", declarations: [] }], props: [] },
    { title: "B } {", rules: [], props: [{ component: "Button", prop: "variant", value: "x" }] },
  ],
  rationales: [{ changed: "a", why: "b", accessibility: "c" }, {
    changed: 'd"}',
    why: "e",
    accessibility: "f",
  }],
});

Deno.test("reply scanner: every element of both lists comes out whole, whatever the size of the pieces", () => {
  for (const size of [1, 2, 3, 7, 50, REPLY.length]) {
    const found = scan(REPLY, size);
    assertEquals(found.map((each) => each.list), [
      "variations",
      "variations",
      "rationales",
      "rationales",
    ]);
    for (const each of found) JSON.parse(each.text);
    assertEquals(JSON.parse(found[1]?.text ?? "").title, "B } {");
    assertEquals(JSON.parse(found[3]?.text ?? "").changed, 'd"}');
  }
});

Deno.test("reply scanner: an element is answered when its closing brace is read, not before", () => {
  const scanner = new ReplyScanner();
  const first = REPLY.indexOf(',{"title":"B');
  assertEquals(scanner.feed(REPLY.slice(0, first - 1)).length, 0);
  assertEquals(scanner.feed(REPLY.slice(first - 1, first)).length, 1);
});

Deno.test("reply scanner: a fence, prose and a trailing reason do not stop it, and a reply that is not an object gives nothing", () => {
  assertEquals(scan("```json\n" + REPLY + "\n```", 5).length, 4);
  assertEquals(scan('{"reason":"none","variations":[]}', 3).length, 0);
  for (const text of ["", "no json here", "[1,2,3]", "}}}]]]", '{"variations":[{"a":', '"{"']) {
    assertEquals(scan(text, 2).length, 0, text);
  }
});

Deno.test("reply scanner: other lists and deeper arrays never name an element, and a name that is a prototype word is only a name", () => {
  const text = '{"__proto__":[{"a":1}],"variations":[{"x":[{"y":1}]}],"constructor":[{"b":2}]}';
  const found = scan(text, 4);
  assertEquals(found.map((each) => each.list), ["__proto__", "variations", "constructor"]);
  assertEquals(found[1]?.text, '{"x":[{"y":1}]}');
});

Deno.test("reply scanner: past its limit it stops reading and never grows without bound", () => {
  const scanner = new ReplyScanner();
  scanner.feed('{"variations":[');
  scanner.feed(" ".repeat(SCANNER_LIMIT));
  assertEquals(scanner.feed('{"a":1}').length, 0);
  assert(true);
});
