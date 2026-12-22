/**
 * A freed board leaves no handle for the runtime to finalize (#1533, `core.free.closed-boards`):
 * every handle a board takes into its document (its block maps, its root maps, the boxes it
 * reads) is freed with it, so none waits for one late batch of finalizers that holds a thread for
 * tens of milliseconds. Counted with a registry that notes each registration and each
 * unregistration, installed before the CRDT's bindings load.
 */
import { assert, assertEquals } from "@std/assert";

const counts = { registered: 0, unregistered: 0 };
const Original = globalThis.FinalizationRegistry;

/**
 * The runtime's registry, counting.
 */
class CountingRegistry<Held> extends Original<Held> {
  override register(target: WeakKey, held: Held, token?: WeakKey): void {
    counts.registered += 1;
    super.register(target, held, token);
  }

  override unregister(token: WeakKey): boolean {
    counts.unregistered += 1;
    return super.unregister(token);
  }
}

Reflect.set(globalThis, "FinalizationRegistry", CountingRegistry);

Deno.test("freeing handles: a board's handles are all freed with it, whatever it read", async () => {
  const { Board, CrdtDocument, generateBoard } = await import("../module.ts");
  const generated = generateBoard({ blocks: 200, seed: 1 });
  const state = generated.document.exportSnapshot();
  generated.free();
  const before = { ...counts };
  const boards = Array.from({ length: 5 }, () => {
    const document = CrdtDocument.create();
    document.import(state);
    const board = Board.open(document);
    // The reads a board does ahead of use, which keep a handle for every block.
    let reading = true;
    while (reading) reading = board.readAhead(1_000);
    return board;
  });
  for (const board of boards) board.free();
  const left = (counts.registered - before.registered) -
    (counts.unregistered - before.unregistered);
  // A version vector each board's document makes is the one handle that is not a container's.
  assert(left <= boards.length, `${left} handles were left for the runtime to finalize`);
  assertEquals(boards.every((board) => board.document.freed), true);
});
