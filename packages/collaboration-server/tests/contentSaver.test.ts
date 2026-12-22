import "#sticky-kind";
/**
 * The content actor's saves carry a snapshot of the live copy for a burst only (ADR-0441): a save
 * of at least the first-snapshot size hands the vault worker a snapshot that holds the chunks it
 * comes with, and ordinary typing never costs the actor an export.
 */
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { snapshotHolds } from "@notorious/vault";
import { ContentSaver } from "../src/contentSaver.ts";

interface Handed {
  readonly chunks: readonly Uint8Array[];
  readonly snapshot: Uint8Array | undefined;
}

/**
 * A board with a saver over it that records what it hands over.
 */
function setup(firstSnapshotBytes: number, confirm: () => boolean = () => true) {
  const board = Board.create();
  const handed: Handed[] = [];
  const saver = new ContentSaver(
    board.document,
    board.document.version(),
    (chunks, snapshot) => {
      handed.push({ chunks, snapshot });
      return Promise.resolve(confirm());
    },
    null,
    firstSnapshotBytes,
  );
  const edit = (count: number, prefix: string) => {
    for (let index = 0; index < count; index++) {
      board.addBlock({ id: `${prefix}${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
      board.document.commit(`edit ${prefix}${index}`);
    }
  };
  return { saver, handed, edit };
}

Deno.test("content saver: ordinary typing hands over chunks and no snapshot", async () => {
  const { saver, handed, edit } = setup(1_000_000);
  edit(5, "a");
  await saver.flush();
  assertEquals(handed.length, 1);
  assertEquals(handed[0]?.snapshot, undefined);
  assert((handed[0]?.chunks.length ?? 0) > 0);
  saver.close();
});

Deno.test("content saver: a burst carries a snapshot that holds its chunks", async () => {
  const { saver, handed, edit } = setup(2_000);
  edit(200, "b");
  await saver.flush();
  const snapshot = handed[0]?.snapshot;
  assert(snapshot !== undefined);
  assert(snapshotHolds(snapshot, handed[0]?.chunks ?? []));
  // The snapshot is of the live copy as it was when cut: a later edit is in a chunk of its own.
  edit(1, "later");
  await saver.flush();
  assertEquals(handed[1]?.snapshot, undefined);
  saver.close();
});

Deno.test("content saver: a burst that is not confirmed is cut again, with its snapshot", async () => {
  let confirmed = false;
  const { saver, handed, edit } = setup(2_000, () => confirmed);
  edit(200, "c");
  await saver.flush();
  assertEquals(handed.length, 1);
  confirmed = true;
  await saver.flush();
  assertEquals(handed.length, 2);
  assert(handed[1]?.snapshot !== undefined);
  assert(saver.saved);
  saver.close();
});
