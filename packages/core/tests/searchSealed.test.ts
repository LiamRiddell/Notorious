/**
 * @module
 * The search service keeping an encrypted vault's saved index sealed (#1485, ADR-0154 addendum),
 * through the real search worker fenced to a folder: the files on disk hold none of the words, a
 * reopened vault answers from them under the same key, a key that is wrong, missing or out of
 * reach reads the boards from their history and keeps nothing plain, a vault converted while the
 * app runs has its plain files removed, and the worker is told again after it restarts.
 */
import "#sticky-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { eventually, removeWithRetry } from "#test-kit";
import { Board } from "@notorious/model";
import { NotFoundError } from "@notorious/validation/errors";
import type { WorkerChannel } from "@notorious/protocol";
import {
  SAVED_ENTRIES_OFF,
  SearchService,
  searchThread,
  type VaultSealing,
} from "../src/searchService.ts";
import { startThread } from "../src/threads.ts";

const FIRST = "01JB8Q00000000000000000BEN";
const SECOND = "01JB8Q00000000000000000XYZ";
const VAULT = "01JB8Q00000000000000000VAT";
const PLAIN_VAULT = "01JB8Q00000000000000000VBB";
const RARE = "zyzzyva";

/**
 * A vault key: 32 varied bytes.
 */
function keyBytes(seed: number): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, index) => (index * 13 + seed) % 247 + 1);
}

/**
 * A board of one sticky per text, `s0` upwards.
 */
function boardOf(texts: readonly string[]): Board {
  const board = Board.create();
  texts.forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  board.commit("texts");
  return board;
}

/**
 * How the test's vaults keep their files, by vault, and how many times each was asked.
 */
interface Sealings {
  readonly by: Map<string, () => VaultSealing | Promise<VaultSealing>>;
  readonly asked: string[];
}

/**
 * A service keeping its index in `folder`, with the real worker fenced to it, asking `sealings`
 * how each vault keeps its files. `workers` collects the channels it starts.
 */
function sealedService(
  boards: Map<string, Board>,
  folder: string,
  sealings: Sealings,
  options: { released?: Promise<void>; reads?: string[]; workers?: WorkerChannel[] } = {},
): SearchService {
  return new SearchService({
    history: async (_vault, board) => {
      options.reads?.push(board);
      await options.released;
      const found = boards.get(board);
      if (found === undefined) throw new NotFoundError({ message: "no such board" });
      return found.document.exportSnapshot();
    },
    folder,
    sealing: async (vault) => {
      sealings.asked.push(vault);
      const sealing = sealings.by.get(vault);
      return sealing === undefined ? { encrypted: false } : await sealing();
    },
    startWorker: async () => {
      const channel =
        (await startThread(searchThread(folder), { vault: ".", searchIndex: folder })).channel;
      options.workers?.push(channel);
      return channel;
    },
    pauseMs: 5,
  });
}

/**
 * A fresh folder to keep the index in, removed after `run`.
 */
async function inFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-sealed-" }));
  try {
    await run(join(root, "search"));
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Every file under `folder` with its bytes, by relative name.
 */
async function filesIn(folder: string): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>();
  async function walk(at: string, prefix: string): Promise<void> {
    for await (const entry of Deno.readDir(at)) {
      const path = join(at, entry.name);
      if (entry.isDirectory) await walk(path, `${prefix}${entry.name}/`);
      else found.set(`${prefix}${entry.name}`, await Deno.readFile(path));
    }
  }
  try {
    await walk(folder, "");
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return found;
}

/**
 * True when `bytes` hold `text` as raw bytes.
 */
function holds(bytes: Uint8Array, text: string): boolean {
  const needle = new TextEncoder().encode(text);
  for (let at = 0; at + needle.length <= bytes.length; at++) {
    if (needle.every((byte, index) => bytes[index + at] === byte)) return true;
  }
  return false;
}

/**
 * The ids `query` finds on `boards`, once the service has read everything waiting.
 */
async function found(service: SearchService, query: string, boards: string[]): Promise<string[]> {
  await service.idle();
  const results = await service.query({ query, limit: 50, boards, kinds: null });
  return results.hits.map((hit) => `${hit.board === FIRST ? "1" : "2"}/${hit.id}`).sort();
}

const BOARDS = () =>
  new Map([[FIRST, boardOf([`${RARE} budget`, "hiring plan"])], [SECOND, boardOf(["alpha"])]]);

Deno.test("search sealing: an encrypted vault's index files hold none of its words, and reopen under the same key", async () => {
  await inFolder(async (folder) => {
    const sealings: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key: keyBytes(1) })]]),
      asked: [],
    };
    const first = sealedService(BOARDS(), folder, sealings);
    first.watchVault(VAULT, [FIRST, SECOND]);
    assertEquals(await found(first, RARE, [FIRST, SECOND]), ["1/s0"]);
    await first.close();
    const files = await filesIn(folder);
    assertEquals(
      [...files.keys()].sort(),
      [`${VAULT}/${FIRST}.segment`, `${VAULT}/${SECOND}.segment`].sort(),
    );
    for (const [name, bytes] of files) {
      assertFalse(holds(bytes, RARE), name);
      assertFalse(holds(bytes, "budget"), name);
      assertFalse(holds(bytes, "NTSG"), name);
    }
    // Reopened with the same key, the saved boards answer before any history is read.
    let release = () => {};
    const released = new Promise<void>((resolve) => release = resolve);
    const second = sealedService(BOARDS(), folder, sealings, { released });
    try {
      second.watchVault(VAULT, [FIRST, SECOND]);
      const answer = await eventually(async () => {
        const results = await second.query({ query: RARE, limit: 5, boards: [FIRST], kinds: null });
        return results.total === 1 ? results : null;
      }, "answers from the sealed file");
      assertEquals(answer.savedIndexOff, false);
      release();
      assertEquals(await found(second, RARE, [FIRST]), ["1/s0"]);
    } finally {
      release();
      await second.close();
    }
  });
});

Deno.test("search sealing: a plain vault in the same service keeps plain files and is not told a key", async () => {
  await inFolder(async (folder) => {
    const sealings: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key: keyBytes(1) })]]),
      asked: [],
    };
    const boards = BOARDS();
    boards.set("01JB8Q00000000000000000ABC", boardOf([`${RARE} plain`]));
    const service = sealedService(boards, folder, sealings);
    service.watchVault(VAULT, [FIRST]);
    service.watchVault(PLAIN_VAULT, ["01JB8Q00000000000000000ABC"]);
    await service.idle();
    await service.close();
    const files = await filesIn(folder);
    assertFalse(holds(files.get(`${VAULT}/${FIRST}.segment`) ?? new Uint8Array(), RARE));
    assert(
      holds(
        files.get(`${PLAIN_VAULT}/01JB8Q00000000000000000ABC.segment`) ?? new Uint8Array(),
        RARE,
      ),
    );
    // Each vault was asked once, however many boards it holds.
    assertEquals(sealings.asked.sort(), [PLAIN_VAULT, VAULT].sort());
  });
});

Deno.test("search sealing: a key handed over is wiped once the worker has it", async () => {
  await inFolder(async (folder) => {
    const key = keyBytes(4);
    const sealings: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key })]]),
      asked: [],
    };
    const service = sealedService(BOARDS(), folder, sealings);
    try {
      service.watchVault(VAULT, [FIRST]);
      await service.idle();
      assert(key.every((byte) => byte === 0));
    } finally {
      await service.close();
    }
  });
});

Deno.test("search sealing: a key the store could not give keeps nothing on disk and says so", async () => {
  await inFolder(async (folder) => {
    const none: VaultSealing = { encrypted: true, key: null };
    const notAKey: VaultSealing = { encrypted: true, key: new Uint8Array(32) };
    for (
      const sealing of [
        () => SAVED_ENTRIES_OFF,
        () => none,
        () => Promise.reject(new NotFoundError({ message: "the key store is gone" })),
        () => notAKey,
      ]
    ) {
      const sealings: Sealings = { by: new Map([[VAULT, sealing]]), asked: [] };
      const service = sealedService(BOARDS(), folder, sealings);
      try {
        service.watchVault(VAULT, [FIRST, SECOND]);
        // Search still answers, from memory, and the answer carries the one calm fact.
        assertEquals(await found(service, RARE, [FIRST, SECOND]), ["1/s0"]);
        const answer = await service.query({ query: RARE, limit: 5, boards: [FIRST], kinds: null });
        assertEquals(answer.savedIndexOff, true);
        assertEquals(answer.total, 1);
      } finally {
        await service.close();
      }
      assertEquals((await filesIn(folder)).size, 0);
    }
  });
});

Deno.test("search sealing: only the vault that is off says its saved index is off", async () => {
  await inFolder(async (folder) => {
    const sealings: Sealings = {
      by: new Map([[VAULT, () => SAVED_ENTRIES_OFF]]),
      asked: [],
    };
    const boards = BOARDS();
    const plainBoard = "01JB8Q00000000000000000ABC";
    boards.set(plainBoard, boardOf(["alpha"]));
    const service = sealedService(boards, folder, sealings);
    try {
      service.watchVault(VAULT, [FIRST]);
      service.watchVault(PLAIN_VAULT, [plainBoard]);
      await service.idle();
      const off = await service.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null });
      const plain = await service.query({
        query: "alpha",
        limit: 5,
        boards: [plainBoard],
        kinds: null,
      });
      const both = await service.query({
        query: "alpha",
        limit: 5,
        boards: [FIRST, plainBoard],
        kinds: null,
      });
      assertEquals([off.savedIndexOff, plain.savedIndexOff, both.savedIndexOff], [
        true,
        false,
        true,
      ]);
      // A vault let go is told again next time, and a closed vault no longer says anything.
      service.forgetVault(VAULT);
      const gone = await service.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null });
      assertEquals(gone.savedIndexOff, false);
    } finally {
      await service.close();
    }
  });
});

Deno.test("search sealing: files sealed with another key are not loaded, and every board is read again", async () => {
  await inFolder(async (folder) => {
    const mine: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key: keyBytes(1) })]]),
      asked: [],
    };
    const first = sealedService(BOARDS(), folder, mine);
    first.watchVault(VAULT, [FIRST, SECOND]);
    await found(first, RARE, [FIRST]);
    await first.close();
    const other: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key: keyBytes(2) })]]),
      asked: [],
    };
    const reads: string[] = [];
    const second = sealedService(BOARDS(), folder, other, { reads });
    try {
      second.watchVault(VAULT, [FIRST, SECOND]);
      assertEquals(await found(second, RARE, [FIRST]), ["1/s0"]);
      assertEquals(new Set(reads), new Set([FIRST, SECOND]));
    } finally {
      await second.close();
    }
    // They are sealed again under the key the vault has now: a later service opens them.
    let release = () => {};
    const released = new Promise<void>((resolve) => release = resolve);
    const later = sealedService(BOARDS(), folder, other, { released });
    try {
      later.watchVault(VAULT, [FIRST, SECOND]);
      await eventually(async () => {
        const results = await later.query({ query: RARE, limit: 5, boards: [FIRST], kinds: null });
        return results.total === 1 ? results : null;
      }, "answers from the files sealed again");
    } finally {
      release();
      await later.close();
    }
  });
});

Deno.test("search sealing: a damaged sealed file is read again from history, and nothing wrong is shown", async () => {
  await inFolder(async (folder) => {
    const sealings: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key: keyBytes(1) })]]),
      asked: [],
    };
    const first = sealedService(BOARDS(), folder, sealings);
    first.watchVault(VAULT, [FIRST, SECOND]);
    await found(first, RARE, [FIRST]);
    await first.close();
    const file = join(folder, VAULT, `${FIRST}.segment`);
    const bytes = await Deno.readFile(file);
    // One flipped bit in the middle, and the other file cut short.
    const flipped = bytes.map((byte, index) =>
      index === Math.floor(bytes.length / 2) ? byte ^ 1 : byte
    );
    await Deno.writeFile(file, flipped);
    const cut = join(folder, VAULT, `${SECOND}.segment`);
    await Deno.writeFile(cut, (await Deno.readFile(cut)).slice(0, 40));
    const reads: string[] = [];
    const second = sealedService(BOARDS(), folder, sealings, { reads });
    try {
      second.watchVault(VAULT, [FIRST, SECOND]);
      assertEquals(await found(second, RARE, [FIRST, SECOND]), ["1/s0"]);
      assertEquals(await found(second, "alpha", [FIRST, SECOND]), ["2/s0"]);
      assertEquals(new Set(reads), new Set([FIRST, SECOND]));
    } finally {
      await second.close();
    }
  });
});

Deno.test("search sealing: a vault converted to encrypted while the app runs loses its plain files", async () => {
  await inFolder(async (folder) => {
    let encrypted = false;
    const sealings: Sealings = {
      by: new Map([[
        VAULT,
        () => encrypted ? { encrypted: true, key: keyBytes(7) } : { encrypted: false },
      ]]),
      asked: [],
    };
    // A first run leaves plain files, as every vault did before it was encrypted.
    const before = sealedService(BOARDS(), folder, sealings);
    before.watchVault(VAULT, [FIRST, SECOND]);
    await found(before, RARE, [FIRST]);
    await before.close();
    const plain = await filesIn(folder);
    assert([...plain.values()].some((bytes) => holds(bytes, RARE)));
    // Opened plain, then converted while the worker runs.
    const service = sealedService(BOARDS(), folder, sealings);
    try {
      service.watchVault(VAULT, [FIRST, SECOND]);
      await found(service, RARE, [FIRST]);
      encrypted = true;
      service.sealingChanged(VAULT);
      // The plain files go, and the boards are saved again, sealed, after the worker's pause.
      await eventually(async () => {
        const files = await filesIn(folder);
        return files.size === 0 || [...files.values()].every((bytes) => !holds(bytes, RARE))
          ? true
          : null;
      }, "no plain file is left");
      assertEquals(await found(service, RARE, [FIRST]), ["1/s0"]);
    } finally {
      await service.close();
    }
    const after = await filesIn(folder);
    assertEquals(after.size, 2);
    for (const [name, bytes] of after) {
      assertFalse(holds(bytes, RARE), name);
      assertFalse(holds(bytes, "NTSG"), name);
    }
  });
});

Deno.test("search sealing: a worker that stopped is told how every vault keeps its files again", async () => {
  await inFolder(async (folder) => {
    const sealings: Sealings = {
      by: new Map([[VAULT, () => ({ encrypted: true, key: keyBytes(1) })]]),
      asked: [],
    };
    const workers: WorkerChannel[] = [];
    const service = sealedService(BOARDS(), folder, sealings, { workers });
    try {
      service.watchVault(VAULT, [FIRST]);
      assertEquals(await found(service, RARE, [FIRST]), ["1/s0"]);
      workers[0]?.close();
      service.changed(VAULT, FIRST, [{
        board: FIRST,
        seq: 1,
        at: 0,
        author: null,
        thread: null,
        note: null,
        blocks: ["s0"],
        blockCount: 1,
        counts: {
          blocks: { added: 0, changed: 1, removed: 0 },
          connectors: { added: 0, changed: 0, removed: 0 },
        },
      }]);
      await service.idle();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assertEquals(await found(service, RARE, [FIRST]), ["1/s0"]);
      assertEquals(workers.length, 2);
      // The new worker was told before it read anything: the vault was asked about twice.
      assertEquals(sealings.asked, [VAULT, VAULT]);
    } finally {
      await service.close();
    }
    for (const bytes of (await filesIn(folder)).values()) assertFalse(holds(bytes, RARE));
  });
});

Deno.test("search sealing: a service given no sealing treats every vault as plain, as before", async () => {
  await inFolder(async (folder) => {
    const service = new SearchService({
      history: (_vault, board) =>
        Promise.resolve((BOARDS().get(board) ?? boardOf([])).document.exportSnapshot()),
      folder,
      startWorker: async () =>
        (await startThread(searchThread(folder), { vault: ".", searchIndex: folder })).channel,
      pauseMs: 5,
    });
    service.watchVault(VAULT, [FIRST]);
    await service.idle();
    await service.close();
    const files = await filesIn(folder);
    assert([...files.values()].every((bytes) => holds(bytes, RARE)));
  });
});

Deno.test("search sealing: closing right after a conversion saves sealed files, never plain ones", async () => {
  await inFolder(async (folder) => {
    let encrypted = false;
    const sealings: Sealings = {
      by: new Map([[
        VAULT,
        async () => {
          // The key store is slow to answer, as a busy Credential Manager is.
          await new Promise((resolve) => setTimeout(resolve, 30));
          return encrypted ? { encrypted: true, key: keyBytes(7) } : { encrypted: false };
        },
      ]]),
      asked: [],
    };
    const service = sealedService(BOARDS(), folder, sealings);
    service.watchVault(VAULT, [FIRST, SECOND]);
    await found(service, RARE, [FIRST]);
    encrypted = true;
    service.sealingChanged(VAULT);
    await service.close();
    const files = await filesIn(folder);
    assertEquals(files.size, 2);
    for (const [name, bytes] of files) assertFalse(holds(bytes, RARE), name);
  });
});
