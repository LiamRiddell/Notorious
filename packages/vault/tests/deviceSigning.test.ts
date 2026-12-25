import "#sticky-kind";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Board, CrdtDocument, peerTag, writerTag } from "@notorious/model";
import {
  boardFolder,
  chunkName,
  compactDocument,
  createBoard,
  createVault,
  decodeArchivePiece,
  type DeviceIdentity,
  deviceKeyFrom,
  encodeChunk,
  encodeLedgerRecord,
  openBoard,
  openVault,
  publicKeyText,
  readLedger,
  RecordError,
  recordName,
  trustOf,
  type VaultStorage,
  VaultTrust,
  writerLimits,
} from "../module.ts";
import { at, DAY, filesIn, HOUR, noteAt, START } from "./historyKit.ts";
import { signWith } from "../src/deviceKeys.ts";

/**
 * Tests that every chunk a vault holds is signed by its device and checked against the vault's
 * ledger (#1750, ADR-0404 §4, ADR-0408), with the security review's attacks: a forged signature,
 * an unknown or revoked device, a reused peer id, a member deciding, forged floors and withdrawals.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const REPLICA_C = "01JB8Q00000000000000000CCC";
const REPLICA_D = "01JB8Q00000000000000000DDD";

function device(
  replica: string,
  fill: number,
  plugins: Record<string, number> = {},
): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Device ${fill}`, plugins };
}

const LAPTOP = device(REPLICA_A, 1);
const PHONE = device(REPLICA_B, 2);
const STRANGER = device(REPLICA_C, 3);
const DESKTOP = device(REPLICA_D, 4);

/**
 * Runs `run` with a vault made by the laptop in a fresh folder.
 */
async function withVault(
  run: (folder: string, owner: VaultStorage) => Promise<void>,
  owner: DeviceIdentity = LAPTOP,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-signing-" });
  try {
    const folder = join(base, "vault");
    const { storage } = await createVault(folder, new Date(), null, null, owner);
    await run(folder, storage);
  } finally {
    await removeWithRetry(base);
  }
}

/**
 * Opens the vault as `who`, and has the owner admit it as `role`.
 */
async function joinAs(
  folder: string,
  owner: VaultStorage,
  who: DeviceIdentity,
  role: "owner" | "member" = "member",
): Promise<VaultStorage> {
  const { storage } = await openVault(folder, null, who);
  const ownerTrust = present(trustOf(owner));
  await ownerTrust.refresh();
  const joined = present(ownerTrust.ledger.device(who.replica));
  await ownerTrust.admit(who.replica, joined.key, role);
  await present(trustOf(storage)).refresh();
  return storage;
}

/**
 * The update a device writing as `writer` makes to `board`'s current state: one block added.
 */
function editAs(state: Uint8Array, writer: string, block: string, session?: () => number) {
  const document = CrdtDocument.create(writer, session);
  document.import(state);
  const before = document.version();
  Board.open(document).addBlock({ id: block, kind: "note", x: 0, y: 0, w: 10, h: 10 });
  return { update: document.exportSince(before), document };
}

/**
 * Writes `payload` as chunk `number` of `replica` in `folder`, signed with `seed`'s key.
 */
async function forgeChunk(
  storage: VaultStorage,
  folder: string,
  replica: string,
  number: number,
  payload: Uint8Array,
  seed: Uint8Array,
  withdrawn: readonly number[] = [],
): Promise<string> {
  const key = await deviceKeyFrom(seed);
  const bytes = await encodeChunk(replica, number, payload, {
    folder,
    signer: (signed) => signWith(key, signed),
    withdrawn,
  });
  const path = `${folder}/changes/${replica}/${chunkName(number)}`;
  await storage.create(path, bytes);
  return path;
}

Deno.test("signing: a vault names its first device, which writes its own record and signs", async () => {
  await withVault(async (folder, storage) => {
    const manifest = JSON.parse(await Deno.readTextFile(join(folder, "notorious.json")));
    assertEquals(manifest.ledger.owner, REPLICA_A);
    const trust = present(trustOf(storage));
    assert(trust.admitted);
    assertEquals(trust.role, "owner");
    assertEquals(present(trust.ledger.device(REPLICA_A)).name, "Device 1");
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await store.save();
    const reopened = await openBoard(storage, id, REPLICA_A);
    assertEquals(reopened.store.skipped, []);
    assertEquals([...reopened.board.blocks().keys()], ["n1"]);
  });
});

Deno.test("signing: chunks by an unknown key, a bad signature or another document are refused by code", async () => {
  await withVault(async (_folder, storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await store.save();
    const folder = boardFolder(id);
    const state = store.document.exportSince(null);
    // STRANGER is in no ledger: its signature names no key the vault knows.
    await forgeChunk(
      storage,
      folder,
      REPLICA_C,
      1,
      editAs(state, REPLICA_C, "c1").update,
      STRANGER.seed,
    );
    // LAPTOP's own folder, signed with PHONE's key: the signature does not verify under LAPTOP's.
    await forgeChunk(
      storage,
      folder,
      REPLICA_A,
      9,
      editAs(state, REPLICA_A, "a9").update,
      PHONE.seed,
    );
    const reopened = await openBoard(storage, id, REPLICA_A);
    const problems = new Map(reopened.store.skipped.map((file) => [file.path, file.problem]));
    assertEquals(problems.get(`${folder}/changes/${REPLICA_C}/000001.chg`), "unknown_signer");
    assertEquals(problems.get(`${folder}/changes/${REPLICA_A}/000009.chg`), "bad_signature");
    // The rest of the board opens.
    assertEquals([...reopened.board.blocks().keys()], ["n1"]);
    // A chunk the laptop signed for this board, copied into another board, does not verify there.
    const other = await createBoard(storage, REPLICA_A);
    const copied = await storage.read(`${folder}/changes/${REPLICA_A}/000002.chg`);
    await storage.create(`${boardFolder(other.id)}/changes/${REPLICA_A}/000002.chg`, copied);
    const target = await openBoard(storage, other.id, REPLICA_A);
    assertEquals(target.store.skipped.map((file) => file.problem), ["bad_signature"]);
  });
});

Deno.test("signing: a chunk holding a change from another device's peer is refused", async () => {
  await withVault(async (folder, owner) => {
    const memberStorage = await joinAs(folder, owner, PHONE);
    const { id, store } = await createBoard(owner, REPLICA_A);
    const state = store.document.exportSince(null);
    // PHONE, admitted, writes into its own folder a change made under LAPTOP's tag: refused by peer.
    const forged = editAs(state, REPLICA_A, "forged").update;
    await forgeChunk(memberStorage, boardFolder(id), REPLICA_B, 1, forged, PHONE.seed);
    const opened = await openBoard(owner, id, REPLICA_A);
    assertEquals(
      opened.store.skipped.map((file) => file.problem),
      ["foreign_peer"],
    );
    assertEquals(opened.board.block("forged"), undefined);
  });
});

Deno.test("signing: opening a board reads the header of each edit file once", async () => {
  await withVault(async (_folder, storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    for (const block of ["a", "b", "c"]) {
      board.addBlock({ id: block, kind: "note", x: 0, y: 0, w: 10, h: 10 });
      await store.save();
    }
    // The snapshot covers every edit file, so opening also asks whether it holds the newest one.
    await compactDocument(store, 1);
    const reachOf = CrdtDocument.reachOf;
    const read: number[] = [];
    CrdtDocument.reachOf = (bytes) => {
      read.push(bytes.byteLength);
      return reachOf(bytes);
    };
    try {
      const opened = await openBoard(storage, id, REPLICA_A);
      assertEquals([...opened.board.blocks().keys()].sort(), ["a", "b", "c"]);
    } finally {
      CrdtDocument.reachOf = reachOf;
    }
    assertEquals(read.length, 1, "the newest covered edit file, read once for both questions");
  });
});

Deno.test("signing: a reused peer id is refused on every device, which end in the same state", async () => {
  await withVault(async (folder, owner) => {
    const bStorage = await joinAs(folder, owner, PHONE);
    const dStorage = await joinAs(folder, owner, DESKTOP);
    const { id, store } = await createBoard(owner, REPLICA_A);
    await store.save();
    const state = store.document.exportSince(null);
    // The laptop writes an honest change; the phone reuses its peer id and counter (sec_loro.ts D).
    const session = () => 77;
    const honest = editAs(state, REPLICA_A, "honest", session).update;
    const forged = editAs(state, REPLICA_A, "forged", session).update;
    assertEquals(CrdtDocument.reachOf(honest).peers, CrdtDocument.reachOf(forged).peers);
    const documentFolder = boardFolder(id);
    await forgeChunk(owner, documentFolder, REPLICA_A, 2, honest, LAPTOP.seed);
    await forgeChunk(bStorage, documentFolder, REPLICA_B, 1, forged, PHONE.seed);
    // Two devices read the folders; whatever order Loro would meet them in, the forged one is out.
    const onA = await openBoard(owner, id, REPLICA_A);
    const onD = await openBoard(dStorage, id, REPLICA_D);
    assertEquals(onA.board.block("forged"), undefined);
    assertEquals(onD.board.block("forged"), undefined);
    assert(onA.board.block("honest") !== undefined);
    assertEquals(onA.board.blocks(), onD.board.blocks());
    assertEquals(onA.store.document.version(), onD.store.document.version());
  });
});

Deno.test("signing: a revoked device's chunks count up to its cut and none after", async () => {
  await withVault(async (folder, owner) => {
    const bStorage = await joinAs(folder, owner, PHONE);
    const { id } = await createBoard(owner, REPLICA_A);
    const onB = await openBoard(bStorage, id, REPLICA_B);
    onB.board.addBlock({ id: "before", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await onB.store.save();
    await present(trustOf(owner)).revoke(REPLICA_B, { [boardFolder(id)]: 1 });
    // PHONE has not read the revocation yet and saves once more.
    onB.board.addBlock({ id: "after", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await onB.store.save();
    const onA = await openBoard(owner, id, REPLICA_A);
    assert(onA.board.block("before") !== undefined);
    assertEquals(onA.board.block("after"), undefined);
    assertEquals(onA.store.skipped.map((file) => file.problem), ["revoked_signer"]);
    // Once PHONE reads the ledger it writes nothing more.
    await present(trustOf(bStorage)).refresh();
    assertFalse(present(trustOf(bStorage)).admitted);
    onB.board.addBlock({ id: "later", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await assertRejects(() => onB.store.save());
  });
});

Deno.test("signing: a revoked device holds no history back, and its late chunk is refused by name", async () => {
  await withVault(async (folder, owner) => {
    const bStorage = await joinAs(folder, owner, PHONE);
    const { id, store, board } = await at(START, () => createBoard(owner, REPLICA_A));
    await noteAt(store, board, "h1", START + HOUR);
    await noteAt(store, board, "h2", START + 2 * HOUR);
    // PHONE builds on the board and two notes, then is revoked before any of its chunks count.
    const onB = await openBoard(bStorage, id, REPLICA_B);
    await noteAt(onB.store, onB.board, "b1", START + 3 * HOUR);
    const held = await openBoard(owner, id, REPLICA_A);
    assertEquals(held.store.skipped, []);
    assertEquals((await writerLimits(held.store)).length, 2);
    await present(trustOf(owner)).revoke(REPLICA_B, { [boardFolder(id)]: 0 });
    // PHONE has not read the revocation and writes again, a chunk long after the cut.
    await noteAt(onB.store, onB.board, "late", START + 4 * HOUR);
    // The laptop reads the revocation, so what it writes next builds on nothing of PHONE's.
    const later = await openBoard(owner, id, REPLICA_A);
    for (const day of [4, 5]) await noteAt(later.store, later.board, `a${day}`, START + day * DAY);
    await noteAt(later.store, later.board, "recent", START + 40 * DAY);
    const opened = await openBoard(owner, id, REPLICA_A);
    // PHONE's hold is gone, and its chunks are named, kept and counted for nothing.
    assertEquals((await writerLimits(opened.store)).length, 1);
    assertEquals(opened.store.skipped.map((file) => file.problem), [
      "revoked_signer",
      "revoked_signer",
    ]);
    assertEquals(opened.board.block("b1"), undefined);
    await compactDocument(opened.store, 32, "7d");
    // The cut reached past what PHONE built on: the board, two notes and two later ones.
    const names = filesIn(await Deno.realPath(folder), `${boardFolder(id)}/history`);
    const piece = await decodeArchivePiece(
      await Deno.readFile(join(folder, boardFolder(id), "history", present(names[0]))),
      present(names[0]),
    );
    assertEquals(piece.checkpoints.length, 5);
    assertEquals(
      filesIn(await Deno.realPath(folder), `${boardFolder(id)}/changes/${REPLICA_B}`),
      ["000001.chg", "000002.chg"],
    );
    // Opened again, the thinned board still names PHONE's chunks and applies neither.
    const reopened = await openBoard(owner, id, REPLICA_A);
    assertEquals(reopened.store.skipped.map((file) => file.problem), [
      "revoked_signer",
      "revoked_signer",
    ]);
    assert(reopened.board.block("recent") !== undefined);
  });
});

Deno.test("signing: a member's device cannot admit or revoke, and a decision it forges is ignored", async () => {
  await withVault(async (folder, owner) => {
    const bStorage = await joinAs(folder, owner, PHONE);
    await openVault(folder, null, STRANGER);
    const member = present(trustOf(bStorage));
    await member.refresh();
    const joined = present(member.ledger.device(REPLICA_C));
    await assertRejects(() => member.admit(REPLICA_C, joined.key, "member"), RecordError, "owner");
    await assertRejects(() => member.revoke(REPLICA_A, {}), RecordError, "owner");
    // PHONE writes the admission by hand, signed with its own key: the ledger refuses it by name.
    const path = await member.decide({
      kind: "admit",
      device: REPLICA_C,
      key: publicKeyText(joined.key),
      role: "owner",
    });
    const ledger = present(trustOf(owner));
    await ledger.refresh();
    // The device is one of the vault's by its own record, and the forged admission made it no owner.
    assertEquals(ledger.ledger.device(REPLICA_C)?.role, "member");
    assert(
      ledger.ledger.problems.some((problem) =>
        problem.path === path && problem.problem === "not_allowed"
      ),
    );
  });
});

Deno.test("signing: another owner cannot revoke the vault's first device", async () => {
  await withVault(async (folder, owner) => {
    const second = await joinAs(folder, owner, PHONE, "owner");
    const path = await present(trustOf(second)).revoke(REPLICA_A, {});
    const trust = present(trustOf(owner));
    await trust.refresh();
    assert(trust.admitted);
    assert(
      trust.ledger.problems.some((problem) =>
        problem.path === path && problem.problem === "not_allowed"
      ),
    );
  });
});

Deno.test("signing: forged floors are ignored and named; a floor its signer runs counts", async () => {
  await withVault(async (folder, owner) => {
    const bStorage = await joinAs(folder, owner, PHONE);
    const ownerTrust = present(trustOf(owner));
    const floor = (version: number) => ({
      kind: "floor" as const,
      plugin: "tables",
      version,
      document: "tree",
      at: [],
    });
    // LAPTOP runs tables 3: a floor at 3 counts, at 4 and at 999 does not.
    const counted = await ownerTrust.decide(floor(3));
    const above = await ownerTrust.decide(floor(4));
    const absurd = await ownerTrust.decide(floor(999));
    // STRANGER, in no ledger, writes a floor under its own key.
    const cKey = await deviceKeyFrom(STRANGER.seed);
    const unknown = `decisions/${REPLICA_C}/${recordName("decisions", 1)}`;
    const vault = ownerTrust.root.vault;
    await owner.create(
      unknown,
      await encodeLedgerRecord("decisions", {
        ...floor(5),
        vault,
        replica: REPLICA_C,
        number: 1,
        follows: null,
      }, cKey),
    );
    // PHONE is revoked, then signs a floor after its cut before it has read the revocation.
    await ownerTrust.revoke(REPLICA_B, {});
    const late = await present(trustOf(bStorage)).decide(floor(2));
    await ownerTrust.refresh();
    const problems = new Map(
      ownerTrust.ledger.problems.map((problem) => [problem.path, problem.problem]),
    );
    assertEquals(problems.get(above), "forged_floor");
    assertEquals(problems.get(absurd), "forged_floor");
    assertEquals(problems.get(unknown), "unknown_signer");
    assertEquals(problems.get(late), "revoked_signer");
    assertEquals(ownerTrust.ledger.floorOf("tables"), 3);
    assertFalse(problems.has(counted));
  }, device(REPLICA_A, 1, { tables: 3 }));
});

Deno.test("signing: a withdrawal counts only from the chunk's own replica", async () => {
  await withVault(async (_folder, storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await store.save();
    const folder = boardFolder(id);
    const state = store.document.exportSince(null);
    // LAPTOP's chunk 4 withdraws 3, which never left LAPTOP: the gap counts as withdrawn.
    await forgeChunk(
      storage,
      folder,
      REPLICA_A,
      4,
      editAs(state, REPLICA_A, "a4").update,
      LAPTOP.seed,
      [3],
    );
    let opened = await openBoard(storage, id, REPLICA_A);
    assertEquals(opened.store.coverage().get(REPLICA_A), 4);
    // A chunk in the laptop's folder withdrawing 6, signed with another key, is refused: 6's gap stays.
    await forgeChunk(
      storage,
      folder,
      REPLICA_A,
      7,
      editAs(state, REPLICA_A, "a7").update,
      PHONE.seed,
      [6],
    );
    opened = await openBoard(storage, id, REPLICA_A);
    assertEquals(opened.store.coverage().get(REPLICA_A), 4);
    assert(opened.store.skipped.some((file) => file.problem === "bad_signature"));
  });
});

Deno.test("signing: a snapshot counts only when an admitted device signed it", async () => {
  await withVault(async (_folder, storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    const written = present(await store.compact());
    const name = present(written.split("/").at(-1));
    const signature = `${boardFolder(id)}/snapshots/${name.replace(".snap", "")}.${REPLICA_A}.sig`;
    assertEquals((await storage.read(signature)).byteLength, 64);
    assertEquals((await openBoard(storage, id, REPLICA_A)).store.skipped, []);
    // Without its signature the snapshot is skipped by name, and the chunks still open the board.
    await storage.remove(signature);
    const reopened = await openBoard(storage, id, REPLICA_A);
    assertEquals(reopened.store.skipped.map((file) => file.problem), ["unsigned"]);
    assert(reopened.board.block("n1") !== undefined);
  });
});

Deno.test("signing: quitting mid-admission leaves the ledger as it was", async () => {
  await withVault(async (folder, owner) => {
    await openVault(folder, null, PHONE);
    const trust = present(trustOf(owner));
    await trust.refresh();
    const before = [...trust.ledger.devices.keys()];
    // A storage that fails as the decision is written, as a quit or a full disk would.
    const failing: VaultStorage = {
      list: (path) => owner.list(path),
      read: (path) => owner.read(path),
      remove: (path) => owner.remove(path),
      create: (path, bytes) =>
        path.startsWith("decisions/")
          ? Promise.reject(new Deno.errors.Interrupted("quit"))
          : owner.create(path, bytes),
    };
    const halfway = await VaultTrust.open(failing, trust.root, LAPTOP);
    const joined = present(halfway.ledger.device(PHONE.replica));
    assertEquals(joined.role, "member");
    await assertRejects(() => halfway.admit(PHONE.replica, joined.key, "owner"));
    const after = await readLedger(owner, trust.root);
    assertEquals([...after.devices.keys()], before);
    assertEquals(after.device(PHONE.replica)?.role, "member");
    assertEquals(await owner.list(`decisions/${REPLICA_A}`), []);
  });
});

Deno.test("signing: hostile record files are named and change nothing", async () => {
  await withVault(async (_folder, storage) => {
    const trust = present(trustOf(storage));
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS.filter((name) => /^[LAPTOP-Za-z]+$/.test(name))) {
        await storage.create(`decisions/${word}/000001.dec`, new TextEncoder().encode("{}"));
      }
      await storage.create(
        `decisions/${REPLICA_C}/000001.dec`,
        new TextEncoder().encode('{"__proto__":{"x":1}}'),
      );
      await storage.create(`devices/${REPLICA_C}/000001.dev`, new Uint8Array(2 * 1024 * 1024));
      await trust.refresh();
    });
    const problems = trust.ledger.problems.map((problem) => problem.problem);
    assert(problems.includes("bad_record"));
    assert(problems.includes("wrong_place"));
    assertEquals([...trust.ledger.devices.keys()], [REPLICA_A]);
    assert(trust.admitted);
  });
});

Deno.test("signing: a vault made before devices signed is refused by name before any write", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-signing-" });
  try {
    const folder = join(base, "old");
    await createVault(folder);
    const before = await Deno.readTextFile(join(folder, "notorious.json"));
    const error = await assertRejects(() => openVault(folder, null, LAPTOP));
    assertEquals(Reflect.get(error ?? {}, "problem"), "older_format");
    assertEquals(await Deno.readTextFile(join(folder, "notorious.json")), before);
    const entries: string[] = [];
    for await (const entry of Deno.readDir(folder)) entries.push(entry.name);
    assertFalse(entries.includes("devices"));
  } finally {
    await removeWithRetry(base);
  }
});

Deno.test("writers: peers carry their replica's tag, and nothing else does", () => {
  const document = CrdtDocument.create(REPLICA_A);
  Board.create(document).addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  const [peer] = CrdtDocument.reachOf(document.exportSince(null)).peers;
  assertEquals(peerTag(present(peer)), writerTag(REPLICA_A));
  assert(writerTag(REPLICA_A) !== writerTag(REPLICA_B));
  for (
    const word of [
      ...PROTOTYPE_WORDS,
      "",
      "01jb8q00000000000000000aaa",
      "-1",
      "99999999999999999999999",
    ]
  ) {
    assertEquals(peerTag(word) === writerTag(REPLICA_A), false);
  }
});
