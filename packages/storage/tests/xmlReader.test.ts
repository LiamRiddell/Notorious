import { assertEquals, assertThrows } from "@std/assert";
import { FormatError } from "@notorious/validation/errors";
import { expectPrototypeUntouched } from "#test-kit";
import { childNamed, childrenNamed, readXml } from "../remote.ts";

Deno.test("XML reader: reads elements, namespaces, text, CDATA and the five entities", () => {
  const root = readXml(
    '\ufeff<?xml version="1.0" encoding="UTF-8"?>\n<!-- a comment -->\n' +
      '<d:multistatus xmlns:d="DAV:" xmlns="urn:default"><d:response a="1" b=\'2\'>' +
      "<d:href>/a&amp;b&lt;&gt;&quot;&apos;&#65;&#x42;</d:href><plain/>" +
      "<![CDATA[<raw & text>]]><?pi skipped?></d:response></d:multistatus>\n",
  );
  assertEquals([root.namespace, root.name], ["DAV:", "multistatus"]);
  const response = childNamed(root, "DAV:", "response");
  assertEquals(childNamed(response ?? root, "DAV:", "href")?.text, "/a&b<>\"'AB");
  assertEquals(childNamed(response ?? root, "urn:default", "plain")?.text, "");
  assertEquals(response?.text, "<raw & text>");
  assertEquals(childrenNamed(root, "DAV:", "response").length, 1);
});

Deno.test("XML reader: a prefix rebound inside an element takes its new namespace there only", () => {
  const root = readXml('<a:x xmlns:a="one"><a:y xmlns:a="two"/><a:z/></a:x>');
  assertEquals(root.children.map((child) => child.namespace), ["two", "one"]);
});

Deno.test("XML reader: refuses any document type declaration, so no entity is ever expanded", () => {
  for (
    const text of [
      '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><a>&lol2;</a>',
      '<?xml version="1.0"?><!DOCTYPE a SYSTEM "file:///C:/Windows/win.ini"><a/>',
      '<!DOCTYPE a [<!ENTITY x SYSTEM "https://evil.example/">]><a>&x;</a>',
      "<a><!ENTITY x 'y'></a>",
      "<a>&undeclared;</a>",
      "<a>&lol</a>",
      "<a>&#0;</a>",
      "<a>&#xD800;</a>",
      "<a>&#x110000;</a>",
      "<a>&#xZZ;</a>",
    ]
  ) {
    assertThrows(() => readXml(text), FormatError, undefined, text);
  }
});

Deno.test("XML reader: refuses a document cut short, mismatched or with something after its root", () => {
  for (
    const text of [
      "",
      "   ",
      "text only",
      "<a>",
      "<a><b></a>",
      "<a></b>",
      "<a/><b/>",
      "<a/>trailing",
      "<a b=unquoted/>",
      "<a b='1' b='2'/>",
      "<a b='<'/>",
      "<a b/>",
      "<p:a/>",
      "<a><!-- never closed </a>",
      "<a><![CDATA[never closed</a>",
      "<1a/>",
    ]
  ) {
    assertThrows(() => readXml(text), FormatError, undefined, JSON.stringify(text));
  }
});

Deno.test("XML reader: refuses nesting and element counts past its limits", () => {
  const deep = `${"<a>".repeat(40)}${"</a>".repeat(40)}`;
  assertThrows(() => readXml(deep), FormatError, "nest past 32");
  assertEquals(readXml(deep, { maxDepth: 40, maxElements: 100 }).name, "a");
  const wide = `<a>${"<b/>".repeat(20)}</a>`;
  assertThrows(() => readXml(wide, { maxDepth: 4, maxElements: 10 }), FormatError, "more than 10");
});

Deno.test("XML reader: element and attribute names that name prototype members stay plain", async () => {
  await expectPrototypeUntouched(() => {
    const root = readXml(
      '<__proto__ constructor="x" xmlns:toString="y"><toString:valueOf/><constructor/></__proto__>',
    );
    assertEquals(root.name, "__proto__");
    assertEquals(root.children.map((child) => child.name), ["valueOf", "constructor"]);
  });
});
