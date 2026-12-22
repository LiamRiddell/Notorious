/**
 * @module
 * `CrdtDocument.beforeFirstChange`: the document as it stood just before the first change whose
 * message matches, the earliest one when several match, and none when nothing does (ADR-0454).
 */
import { assertEquals } from "@std/assert";
import { CrdtDocument, loroOf } from "../src/crdt.ts";

const WRITER = "01JB8Q00000000000000000AAA";

/**
 * A document where `value` was written under the message `message`, one change a value.
 */
function written(values: readonly (readonly [string, string])[]): CrdtDocument {
  const document = CrdtDocument.create(WRITER);
  for (const [message, value] of values) {
    loroOf(document).getMap("meta").set("value", value);
    document.commit(message);
  }
  return document;
}

/**
 * What the earlier copy held under `meta.value`, or null when there is no copy.
 */
function valueBefore(document: CrdtDocument, match: RegExp): unknown {
  const earlier = document.beforeFirstChange((message) => match.test(message));
  return earlier === null ? null : loroOf(earlier).getMap("meta").get("value") ?? "nothing";
}

Deno.test("beforeFirstChange: the state before the first matching change", () => {
  const document = written([["edit", "a"], ["board.migrated:1->3", "b"], ["edit", "c"]]);
  assertEquals(valueBefore(document, /^board\.migrated:/), "a");
});

Deno.test("beforeFirstChange: the earliest of several matches, and the very first change gives an empty copy", () => {
  const document = written([["board.migrated:1->2", "a"], ["board.migrated:2->3", "b"]]);
  assertEquals(valueBefore(document, /^board\.migrated:/), "nothing");
  const later = written([["edit", "a"], ["board.migrated:1->2", "b"], [
    "board.migrated:2->3",
    "c",
  ]]);
  assertEquals(valueBefore(later, /^board\.migrated:/), "a");
});

Deno.test("beforeFirstChange: no matching change, or no message at all, gives none", () => {
  const document = written([["edit", "a"], ["edit", "b"]]);
  assertEquals(valueBefore(document, /^board\.migrated:/), null);
  const bare = CrdtDocument.create(WRITER);
  loroOf(bare).getMap("meta").set("value", "x");
  bare.commit();
  assertEquals(valueBefore(bare, /.*/), null);
  assertEquals(valueBefore(CrdtDocument.create(WRITER), /.*/), null);
});
