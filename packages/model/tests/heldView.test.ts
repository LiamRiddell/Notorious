/**
 * The copy a device had with only its held edits (ADR-0449 section 4): the document at the version
 * the held chunks build on plus every change of this replica's own peers, and that base. Hostile
 * inputs and the cases that must refuse, so the caller keeps the edits held, never rebases a part.
 */
import { assertEquals } from "@std/assert";
import { CrdtDocument, heldViewOf } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const OWN = "01JB8Q00000000000000000AAA";
const OTHER = "01JB8Q00000000000000000BBB";

/**
 * Sets `key` to `value` in the plain map of `document` and commits.
 */
function write(document: CrdtDocument, key: string, value: string): void {
  loroOf(document).getMap("m").set(key, value);
  document.commit(`set ${key}`);
}

/**
 * The map's plain entries.
 */
function plain(document: CrdtDocument): Record<string, unknown> {
  return loroOf(document).getMap("m").toJSON();
}

Deno.test("held view: the copy holds the base and the own edits, not what arrived after", () => {
  const own = CrdtDocument.create(OWN);
  write(own, "base", "1");
  const other = CrdtDocument.create(OTHER);
  other.import(own.exportSince(null));
  // The device's held edit, then another device's later change that this copy also imported.
  const afterBase = own.version();
  write(own, "held", "2");
  const heldUpdate = own.exportSince(afterBase);
  write(other, "later", "3");
  own.import(other.exportSince(null));
  const view = heldViewOf(own, [heldUpdate], OWN);
  assertEquals(view !== null, true);
  assertEquals(plain(view?.held ?? own), { base: "1", held: "2" });
  assertEquals(plain(own), { base: "1", held: "2", later: "3" });
  // The base is what the held chunk builds on.
  assertEquals(plain(own.at(view?.base ?? new Uint8Array()) ?? own), { base: "1" });
});

Deno.test("held view: no held chunk, a chunk that is no update and a chunk of other history give null", () => {
  const own = CrdtDocument.create(OWN);
  write(own, "base", "1");
  assertEquals(heldViewOf(own, [], OWN), null);
  assertEquals(heldViewOf(own, [new Uint8Array([1, 2, 3])], OWN), null);
  assertEquals(heldViewOf(own, [new Uint8Array()], OWN), null);
  // An update that builds on history this copy never held.
  const stranger = CrdtDocument.create(OTHER);
  write(stranger, "a", "1");
  const point = stranger.version();
  write(stranger, "b", "2");
  assertEquals(heldViewOf(own, [stranger.exportSince(point)], OWN), null);
});

Deno.test("held view: which peers are own decides what the copy keeps", () => {
  const own = CrdtDocument.create(OWN);
  write(own, "base", "1");
  const other = CrdtDocument.create(OTHER);
  other.import(own.exportSince(null));
  const point = own.version();
  write(own, "held", "2");
  const update = own.exportSince(point);
  write(other, "theirs", "3");
  own.import(other.exportSince(null));
  // For the first replica the copy keeps its own edit and not the other's; asked as the other
  // replica, the same history cuts the other way, so a wrong replica never passes for the right one.
  assertEquals(plain(heldViewOf(own, [update], OWN)?.held ?? other), { base: "1", held: "2" });
  assertEquals(plain(heldViewOf(own, [update], OTHER)?.held ?? own), { base: "1", theirs: "3" });
});
