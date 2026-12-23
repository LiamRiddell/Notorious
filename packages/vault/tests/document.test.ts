import "#sticky-kind";
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { generateBoard, seededRandom } from "@notorious/model";
import {
  boardFolder,
  chunkName,
  createBoard,
  createVault,
  DocumentError,
  DocumentStore,
  encodeChunk,
  encodeSnapshot,
  openBoard,
  openTree,
  sha256Hex,
  StorageExistsError,
  TEMPORARY_SUFFIX,
  type VaultStorage,
} from "../module.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const REPLICA_C = "01JB8Q00000000000000000CCC";

async function withVaults(
  count: number,
  run: (vaults: VaultStorage[], roots: string[]) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-doc-" });
  try {
    const roots = Array.from({ length: count }, (_, i) => join(base, `v${i}`));
    const vaults: VaultStorage[] = [];
    for (const root of roots) vaults.push((await createVault(root)).storage);
    await run(vaults, roots);
  } finally {
    await removeWithRetry(base);
  }
}

/**
 * Copies every file `from` has and `to` lacks, the way a file-sync provider would.
 */
async function syncFiles(
  from: string,
  to: string,
  skip?: (path: string) => boolean,
): Promise<number> {
  let copied = 0;
  for await (const entry of walk(from)) {
    const rel = entry.slice(from.length + 1);
    if (rel === "notorious.json" || rel.endsWith(TEMPORARY_SUFFIX) || skip?.(rel)) continue;
    const target = join(to, rel);
    try {
      await Deno.lstat(target);
    } catch {
      await Deno.mkdir(join(target, ".."), { recursive: true });
      await Deno.copyFile(entry, target);
      copied++;
    }
  }
  return copied;
}

async function* walk(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) yield* walk(path);
    else if (entry.isFile) yield path;
  }
}

Deno.test("document: a board saves as chunks and opens again with every edit", async () => {
  await withVaults(1, async ([storage]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 200, text: "Flights" });
    assertEquals(await store.save(), `${boardFolder(id)}/changes/${REPLICA_A}/000002.chg`);
    assertEquals(await store.save(), null, "nothing new to save");
    board.moveBlock("n1", 40, 40);
    await store.save();
    const reopened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(reopened.board.blocks(), board.blocks());
    assertEquals(reopened.store.skipped, []);
    assertEquals(reopened.migrated, []);
    // The next save continues the numbering rather than replacing a chunk.
    reopened.board.setTitle("n1", "Trip");
    assertEquals(await reopened.store.save(), `${boardFolder(id)}/changes/${REPLICA_A}/000004.chg`);
  });
});

Deno.test("document: opening from a snapshot and later chunks gives the same board", async () => {
  await withVaults(1, async ([storage]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    const snap = await store.compact();
    assert(snap !== null && /snapshots\/[0-9a-f]{64}\.snap$/.test(snap));
    assertEquals(await store.compact(), null, "the same coverage gives the same file");
    board.addBlock({ id: "n2", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await store.save();
    const reopened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(reopened.board.blocks(), board.blocks());
    assertEquals(reopened.store.coverage(), new Map([[REPLICA_A, 3]]));
  });
});

Deno.test("document: two devices compacting the same changes write byte-identical snapshots", async () => {
  await withVaults(2, async ([one, two], [r1, r2]) => {
    const { id, store, board } = await createBoard(present(one), REPLICA_A);
    const generated = generateBoard({ blocks: 40, seed: 5 });
    for (const block of generated.blocks().values()) {
      const { parent: _parent, ...rest } = block;
      board.addBlock(rest);
      await store.save();
    }
    await syncFiles(present(r1), present(r2));
    const other = await DocumentStore.open(present(two), boardFolder(id), REPLICA_B);
    const first = await store.compact();
    const second = await other.compact();
    assert(first !== null && second !== null);
    assertEquals(first, second);
    assertEquals(
      await Deno.readFile(join(present(r1), first)),
      await Deno.readFile(join(present(r2), second)),
    );
  });
});

Deno.test("document: replicas that swap chunks in any order always end equal (property)", async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    await withVaults(3, async (vaults, roots) => {
      const random = seededRandom(seed);
      const replicas = [REPLICA_A, REPLICA_B, REPLICA_C];
      const created = await createBoard(present(vaults[0]), REPLICA_A);
      for (let i = 1; i < 3; i++) await syncFiles(present(roots[0]), present(roots[i]));
      const open = await Promise.all(
        vaults.map((storage, i) => openBoard(storage, created.id, present(replicas[i]))),
      );
      let next = 0;
      for (let step = 0; step < 60; step++) {
        const writer = Math.floor(random() * 3);
        const { board, store } = present(open[writer]);
        const ids = [...board.blocks().keys()];
        const roll = random();
        if (roll < 0.35 || ids.length === 0) {
          board.addBlock({
            id: `b${next++}`,
            kind: random() < 0.2 ? "frame" : "note",
            x: step,
            y: writer,
            w: 10,
            h: 10,
            text: `${step}`,
          });
        } else if (roll < 0.55) {
          board.moveBlock(present(ids[Math.floor(random() * ids.length)]), step, -step);
        } else if (roll < 0.7) {
          const id = present(ids[Math.floor(random() * ids.length)]);
          board.insertText(id, 0, `r${writer}`);
        } else if (roll < 0.8) {
          board.removeBlock(present(ids[Math.floor(random() * ids.length)]));
        } else if (roll < 0.9) {
          const frames = ids.filter((id) => board.block(id)?.kind === "frame");
          const child = present(ids[Math.floor(random() * ids.length)]);
          const frame = frames[Math.floor(random() * frames.length)];
          try {
            if (frame !== undefined) board.setParent(child, frame);
          } catch {
            // A refused loop is fine: the property is about what is accepted.
          }
        } else {
          await store.compact();
        }
        if (random() < 0.5) await store.save();
        // Sync a random pair, one way, and let the receiver pick the files up.
        if (random() < 0.4) {
          const from = Math.floor(random() * 3);
          const to = (from + 1 + Math.floor(random() * 2)) % 3;
          await syncFiles(present(roots[from]), present(roots[to]));
          await present(open[to]).store.refresh();
        }
      }
      for (const replica of open) await replica.store.save();
      for (let from = 0; from < 3; from++) {
        for (let to = 0; to < 3; to++) {
          if (from !== to) await syncFiles(present(roots[from]), present(roots[to]));
        }
      }
      const final = await Promise.all(
        vaults.map((storage, i) => openBoard(storage, created.id, present(replicas[i]))),
      );
      const [first, ...rest] = final.map((opened) => opened.board);
      for (const other of rest) {
        assertEquals(other.blocks(), present(first).blocks(), `seed ${seed}`);
        assertEquals(other.connectors(), present(first).connectors(), `seed ${seed}`);
        assertEquals(
          other.document.exportCanonicalSnapshot(),
          present(first).document.exportCanonicalSnapshot(),
        );
      }
      assertEquals(final.flatMap((opened) => opened.store.skipped), []);
    });
  }
});

Deno.test("document: a truncated chunk (a sync still copying) is skipped, then read once whole", async () => {
  await withVaults(2, async ([one, two], [r1, r2]) => {
    const { id, store, board } = await createBoard(present(one), REPLICA_A);
    await syncFiles(present(r1), present(r2));
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    const path = await store.save();
    const whole = await Deno.readFile(join(present(r1), present(path)));
    await Deno.writeFile(join(present(r2), present(path)), whole.subarray(0, whole.length - 5));
    const partial = await openBoard(present(two), id, REPLICA_B);
    assertEquals(partial.store.skipped.map((file) => file.problem), ["truncated"]);
    assertEquals(partial.board.blockCount, 0);
    await Deno.writeFile(join(present(r2), present(path)), whole);
    await partial.store.refresh();
    assertEquals(partial.board.blockCount, 1);
    assertEquals((await openBoard(present(two), id, REPLICA_B)).store.skipped, []);
  });
});

Deno.test("document: chunks in the wrong place, damaged or unreadable are skipped by name", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    const saved = await store.save();
    const folder = join(present(root), boardFolder(id), "changes");
    // A chunk copied into another replica's folder.
    await Deno.mkdir(join(folder, REPLICA_B));
    await Deno.copyFile(join(present(root), present(saved)), join(folder, REPLICA_B, "000001.chg"));
    // A folder that is not a replica id.
    await Deno.mkdir(join(folder, "not-a-replica"));
    // A chunk whose bytes were changed after it was written.
    const damaged = await Deno.readFile(join(present(root), present(saved)));
    damaged[damaged.length - 1] = (damaged.at(-1) ?? 0) ^ 1;
    await Deno.mkdir(join(folder, REPLICA_C));
    await Deno.writeFile(join(folder, REPLICA_C, "000001.chg"), rewrap(damaged, REPLICA_C));
    // A well-formed chunk whose payload is not a change set.
    await Deno.writeFile(
      join(folder, REPLICA_C, "000002.chg"),
      await encodeChunk(REPLICA_C, 2, new Uint8Array([1, 2, 3])),
    );
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(
      opened.store.skipped.map((file) => file.problem).sort(),
      ["corrupt", "hash_mismatch", "wrong_replica", "wrong_replica"],
    );
    assertEquals(opened.board.blocks(), board.blocks());
  });
});

/**
 * The same payload bytes (damaged or not) in a chunk header for `replica`, hash unchanged.
 */
function rewrap(chunk: Uint8Array, replica: string): Uint8Array {
  const copy = chunk.slice();
  copy.set(new TextEncoder().encode(replica), 8);
  new DataView(copy.buffer).setUint32(34, 1);
  return copy;
}

Deno.test("document: a crash mid-compaction leaves nothing that breaks the next open", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await store.save();
    const snapshots = join(present(root), boardFolder(id), "snapshots");
    // The folder appears with its first snapshot (#1422); a crash before then left one.
    await Deno.mkdir(snapshots, { recursive: true });
    // A temporary file the crash left behind, and a half-written snapshot under a hash name.
    await Deno.writeTextFile(
      join(snapshots, `${"a".repeat(64)}.snap.0011aabbccdd${TEMPORARY_SUFFIX}`),
      "half",
    );
    await Deno.writeFile(join(snapshots, `${"b".repeat(64)}.snap`), new Uint8Array([0x4e, 0x54]));
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(opened.board.blocks(), board.blocks());
    assertEquals(opened.store.skipped.map((file) => file.problem), ["hash_mismatch"]);
    // Compaction still works, and the next open uses its snapshot.
    const snap = await opened.store.compact();
    assert(snap !== null);
    const again = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(again.board.blocks(), board.blocks());
  });
});

Deno.test("document: a snapshot whose state will not import is listed by its own name (#481)", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await store.save();
    const snapshots = join(present(root), boardFolder(id), "snapshots");
    await Deno.mkdir(snapshots, { recursive: true });
    // Two snapshots that pass every file check, covering more than any real one, whose
    // states are not change sets: each is tried, the best first, and fails (ADR-0169).
    const names: string[] = [];
    for (const garbage of [[1, 2, 3], [4, 5, 6, 7]]) {
      const coverage = new Map([[REPLICA_A, 1_000]]);
      const snapshot = await encodeSnapshot(coverage, new Uint8Array(garbage));
      await Deno.writeFile(join(snapshots, snapshot.name), snapshot.bytes);
      names.push(snapshot.name);
    }
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(
      opened.store.skipped,
      names.sort().map((name) => ({
        path: `${boardFolder(id)}/snapshots/${name}`,
        problem: "corrupt",
      })),
    );
    // The board opens from its chunks, and a compaction removes nothing the bad one names.
    assertEquals(opened.board.blocks(), board.blocks());
    await opened.store.compact();
    const again = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(again.board.blocks(), board.blocks());
  });
});

Deno.test("document: a write never replaces a file, even after a damaged one", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, board } = await createBoard(present(storage), REPLICA_A);
    const own = join(present(root), boardFolder(id), "changes", REPLICA_A);
    // A damaged file sits where chunk 2 would go.
    await Deno.writeFile(join(own, chunkName(2)), new Uint8Array([9, 9, 9]));
    const reopened = await openBoard(present(storage), id, REPLICA_A);
    reopened.board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    assertEquals(await reopened.store.save(), `${boardFolder(id)}/changes/${REPLICA_A}/000003.chg`);
    assertEquals(await Deno.readFile(join(own, chunkName(2))), new Uint8Array([9, 9, 9]));
    await assertRejects(
      () =>
        present(storage).create(
          `${boardFolder(id)}/changes/${REPLICA_A}/000003.chg`,
          new Uint8Array(1),
        ),
      StorageExistsError,
    );
    void board;
  });
});

Deno.test("document: saves that overlap write consecutive chunks, never one chunk twice", async () => {
  await withVaults(1, async ([storage]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    const own = `${boardFolder(id)}/changes/${REPLICA_A}`;
    // The disk holds the first write until the test lets it go.
    const write = present(storage).create.bind(storage);
    let release = () => {};
    const gate = new Promise<void>((resolve) => release = resolve);
    let writing = () => {};
    const started = new Promise<void>((resolve) => writing = resolve);
    present(storage).create = async (path, data) => {
      writing();
      await gate;
      return await write(path, data);
    };
    // A timed save is still writing when an edit lands and the board closes, saving again
    // (typing sends a change every 50 ms, so a save is nearly always in flight).
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 200, text: "Flights" });
    const first = store.save();
    await started;
    board.moveBlock("n1", 40, 40);
    const second = store.save();
    const third = store.save();
    release();
    assertEquals(await Promise.all([first, second, third]), [
      `${own}/000002.chg`,
      `${own}/000003.chg`,
      null,
    ]);
    const reopened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(reopened.board.blocks(), board.blocks());
    assertEquals(reopened.store.skipped, []);
  });
});

Deno.test("document: a save that fails leaves the edits for the next save", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    const own = join(present(root), boardFolder(id), "changes", REPLICA_A);
    // Something else holds the name chunk 2 would take: the first save fails, the queue goes on.
    await Deno.writeFile(join(own, chunkName(2)), new Uint8Array([1]));
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    const failed = store.save();
    const after = store.save();
    await assertRejects(() => failed, StorageExistsError);
    await assertRejects(() => after, StorageExistsError);
    assert(store.dirty, "the edits wait for the next save");
  });
});

Deno.test("document: a missing, foreign or newer doc.json is refused by name", async () => {
  await withVaults(1, async ([storage], [root]) => {
    await assertRejects(
      () =>
        DocumentStore.open(
          present(storage),
          boardFolder("01JB8Q00000000000000000ZZZ"),
          REPLICA_A,
        ),
      DocumentError,
      "no doc.json",
    );
    // Each manifest goes in a folder of its own, so one refusal cannot hide another.
    const cases: [string, string][] = [
      ["{", "not valid JSON"],
      ["[]", "doc.json: must be a plain object"],
      [`{"kind":"kanban","format":1}`, "kind"],
      [`{"kind":"board","format":0}`, "positive whole number"],
      [`{"kind":"board","format":99}`, "newer Notorious"],
      [`{"__proto__":{"kind":"board"},"format":1}`, "kind"],
    ];
    for (const [i, [text, message]] of cases.entries()) {
      const id = `01JB8Q0000000000000000000${"ABCDEF"[i]}`;
      await Deno.mkdir(join(present(root), "docs", id));
      await Deno.writeTextFile(join(present(root), "docs", id, "doc.json"), text);
      await assertRejects(
        () => DocumentStore.open(present(storage), boardFolder(id), REPLICA_A),
        DocumentError,
        message,
      );
    }
    for (const bad of ["", "../x", "__proto__", "x".repeat(26)]) {
      let threw = false;
      try {
        boardFolder(bad);
      } catch (error) {
        threw = error instanceof DocumentError;
      }
      assert(threw, bad);
    }
    await assertRejects(
      () => DocumentStore.open(present(storage), "tree", "not-a-replica"),
      DocumentError,
      "replica",
    );
  });
});

Deno.test("document: the vault tree syncs, and a rename on two devices settles on one name", async () => {
  await withVaults(2, async ([one, two], [r1, r2]) => {
    const first = await openTree(present(one), REPLICA_A);
    const project = first.tree.createProject("Japan trip");
    const board = first.tree.createBoard("Planning", "01JB8Q0000000000000000000A", project);
    await first.store.save();
    await syncFiles(present(r1), present(r2));
    const second = await openTree(present(two), REPLICA_B);
    assertEquals(second.tree.entries(), first.tree.entries());
    first.tree.rename(board, "Plan A");
    second.tree.rename(board, "Plan B");
    await first.store.save();
    await second.store.save();
    await syncFiles(present(r1), present(r2));
    await syncFiles(present(r2), present(r1));
    const onFirst = await openTree(present(one), REPLICA_A);
    const onSecond = await openTree(present(two), REPLICA_B);
    assertEquals(onFirst.tree.entries(), onSecond.tree.entries());
    assert(["Plan A", "Plan B"].includes(present(onFirst.tree.entries()[1]).name));
    // Both devices created the tree's doc.json; the bytes are the same, so nothing clashes.
    assertEquals(
      await Deno.readFile(join(present(r1), "tree/doc.json")),
      await Deno.readFile(join(present(r2), "tree/doc.json")),
    );
  });
});

Deno.test("document: hostile: prototype words as ids and names round-trip through the vault", async () => {
  await expectPrototypeUntouched(async () => {
    await withVaults(1, async ([storage]) => {
      const { id, store, board } = await createBoard(present(storage), REPLICA_A);
      const tree = await openTree(present(storage), REPLICA_A);
      for (const word of PROTOTYPE_WORDS) {
        board.addBlock({ id: word, kind: "note", x: 0, y: 0, w: 1, h: 1, title: word, text: word });
        tree.tree.createProject(word);
      }
      await store.save();
      await tree.store.save();
      const opened = await openBoard(present(storage), id, REPLICA_A);
      assertEquals(opened.board.blocks(), board.blocks());
      assertEquals([...opened.board.blocks().keys()].sort(), [...PROTOTYPE_WORDS].sort());
      const names = (await openTree(present(storage), REPLICA_A)).tree.entries().map((entry) =>
        entry.name
      )
        .sort();
      assertEquals(names, [...PROTOTYPE_WORDS].sort());
    });
  });
});

Deno.test("document: a 1,000-block board opens from the vault in under a second", async () => {
  await withVaults(1, async ([storage]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    const generated = generateBoard({ blocks: 1000, seed: 9 });
    board.document.import(generated.document.exportSince(null));
    await store.save();
    await store.compact();
    const start = performance.now();
    const opened = await openBoard(present(storage), id, REPLICA_A);
    const blocks = opened.board.blocks();
    const elapsed = performance.now() - start;
    assertEquals(blocks.size, 1000);
    assertFasterThan(elapsed, 1000, `opening took ${elapsed.toFixed(0)} ms`);
  });
});

Deno.test("document: content hashes are lower-case SHA-256", async () => {
  assertEquals(
    await sha256Hex(new TextEncoder().encode("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assertNotEquals(await sha256Hex(new Uint8Array(0)), await sha256Hex(new Uint8Array(1)));
});
