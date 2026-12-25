import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import "#sticky-kind";
import {
  Board,
  CrdtDocument,
  isPeerOf,
  peerTag,
  WRITER_SESSION_BITS,
  writerPeer,
  writerTag,
  writerTagText,
} from "../module.ts";

/**
 * Tests the tag every peer id of a device carries (ADR-0404 §4, #1750): ordinary replicas, the
 * edges of the session bits, and hostile text that is no replica or no peer id.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";

Deno.test("writers: a replica's tag is stable, never zero, and differs from another's", () => {
  assertEquals(writerTag(REPLICA_A), writerTag(REPLICA_A));
  assert(writerTag(REPLICA_A) !== writerTag(REPLICA_B));
  assert(writerTag(REPLICA_A) > 0n && writerTag(REPLICA_A) < 1n << 40n);
  assertEquals(writerTagText(REPLICA_A).length, 10);
});

Deno.test("writers: a peer id is the tag then 24 session bits, and Loro's reserved value is avoided", () => {
  const peer = writerPeer(REPLICA_A, () => 5);
  assertEquals(peer >> WRITER_SESSION_BITS, writerTag(REPLICA_A));
  assertEquals(peer & 0xffffffn, 5n);
  // The session is cut to 24 bits, and all ones is moved down by one.
  assertEquals(writerPeer(REPLICA_A, () => 0x1ffffff) & 0xffffffn, 0xfffffen);
  assert(isPeerOf(peer.toString(), REPLICA_A));
  assert(!isPeerOf(peer.toString(), REPLICA_B));
});

Deno.test("writers: hostile replicas are refused and hostile peer ids carry no tag", () => {
  for (const replica of [...PROTOTYPE_WORDS, "", "01jb8q00000000000000000aaa", "x".repeat(26)]) {
    assertThrows(() => writerTag(replica));
  }
  for (const peer of [...PROTOTYPE_WORDS, "", "-1", "1.5", "0x10", "18446744073709551616"]) {
    assertEquals(peerTag(peer), null, peer);
  }
  assertEquals(peerTag("0"), 0n);
});

Deno.test("crdt: a document's own changes go to its writer, the others' are left out", () => {
  const mine = CrdtDocument.create(REPLICA_A);
  const board = Board.create(mine);
  const saved = mine.version();
  // A change of B's arrives, then A makes one of its own.
  const theirs = CrdtDocument.create(REPLICA_B);
  theirs.import(mine.exportSince(null));
  const before = theirs.version();
  Board.open(theirs).addBlock({ id: "b", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  mine.import(theirs.exportSince(before));
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  const { slices, others } = mine.exportOwnSlices(saved, 1_000_000, REPLICA_A);
  assertEquals(others.length, 1);
  assertEquals(slices.length, 1);
  for (const slice of slices) {
    for (const peer of CrdtDocument.reachOf(slice.update).peers) assert(isPeerOf(peer, REPLICA_A));
  }
  // The last slice reaches the whole document, so the other writer's change counts as kept.
  assertEquals(slices.at(-1)?.version, mine.version());
  // Nothing new since then: no slice, and no other writer's change.
  const none = mine.exportOwnSlices(mine.version(), 1_000_000, REPLICA_A);
  assertEquals(none.slices, []);
  assertEquals(none.others, []);
});

Deno.test("crdt: reachOf names the writers of an update and refuses damaged bytes", () => {
  const document = CrdtDocument.create(REPLICA_A);
  assertEquals(CrdtDocument.reachOf(document.exportSince(null)).peers, []);
  assertThrows(() => CrdtDocument.reachOf(new Uint8Array([1, 2, 3])));
});

Deno.test("crdt: a document says from a reach alone whether it holds those changes", () => {
  const document = CrdtDocument.create(REPLICA_A);
  const board = Board.create(document);
  const start = document.version();
  const older = CrdtDocument.create(REPLICA_B);
  older.import(document.exportSince(null));
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  const update = document.exportSince(start);
  const reach = CrdtDocument.reachOf(update);
  // The reach answers what the bytes answer, in a document with the change and in one without.
  for (const [held, expected] of [[document, true], [older, false]] as const) {
    assertEquals(held.includes(reach), expected);
    assertEquals(held.includes(update), expected);
  }
  // An empty change set is held by every document, and a reach no version can carry by none.
  assert(older.includes({ peers: [], end: {} }));
  for (const peer of ["not a peer", ...PROTOTYPE_WORDS]) {
    assertEquals(document.includes({ peers: [peer], end: Object.fromEntries([[peer, 1]]) }), false);
  }
});
