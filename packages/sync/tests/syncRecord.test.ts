/**
 * The sync record (#1423): kept as write-once numbered files, the last two kept, read back by the
 * key it was made with, and read as empty rather than trusted when it is damaged or another key's.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MemoryStorage } from "@notorious/storage/memory";
import { RECORDS_KEPT, SyncRecord } from "../module.ts";
import { utf8 } from "./syncKit.ts";

const CHECK = "0123456789abcdef";
const OTHER_CHECK = "fedcba9876543210";

/**
 * The names in the record folder.
 */
async function names(storage: MemoryStorage): Promise<string[]> {
  return (await storage.list("")).map((entry) => entry.name);
}

Deno.test("sync record: a record saves and reads back, and only a change writes a file", async () => {
  const storage = new MemoryStorage();
  const record = await SyncRecord.load(storage, CHECK);
  assertEquals(record.paths.size, 0);
  await record.save();
  assertEquals(await names(storage), [], "an empty record that never changed writes nothing");
  record.paths.add("notorious.json");
  record.paths.add("tree/doc.json");
  await record.save();
  await record.save();
  assertEquals(await names(storage), ["000001.record"], "a save with no change writes nothing");
  const again = await SyncRecord.load(storage, CHECK);
  assertEquals([...again.paths].sort(), ["notorious.json", "tree/doc.json"]);
});

Deno.test("sync record: each save is a new file, and only the last two are kept", async () => {
  const storage = new MemoryStorage();
  const record = await SyncRecord.load(storage, CHECK);
  for (let i = 1; i <= 5; i++) {
    record.paths.add(`blobs/${i}.png`);
    await record.save();
  }
  assertEquals(await names(storage), ["000004.record", "000005.record"]);
  assertEquals(RECORDS_KEPT, 2);
  assertEquals((await SyncRecord.load(storage, CHECK)).paths.size, 5);
});

Deno.test("sync record: hostile: a damaged newest record falls back to the one before it", async () => {
  const storage = new MemoryStorage();
  const record = await SyncRecord.load(storage, CHECK);
  record.paths.add("notorious.json");
  await record.save();
  await storage.create("000002.record", utf8('{"format":1,"keyCheck":"'));
  const read = await SyncRecord.load(storage, CHECK);
  assertEquals([...read.paths], ["notorious.json"]);
  // The next save numbers past the damaged one, so nothing is ever written twice.
  read.paths.add("tree/doc.json");
  await read.save();
  assertEquals(await names(storage), ["000002.record", "000003.record"]);
});

Deno.test("sync record: a record made with another key, or out of shape, is read as empty", async () => {
  const storage = new MemoryStorage();
  const record = await SyncRecord.load(storage, CHECK);
  record.paths.add("notorious.json");
  await record.save();
  assertEquals((await SyncRecord.load(storage, OTHER_CHECK)).paths.size, 0);
  const hostile = [
    '{"format":2,"keyCheck":"0123456789abcdef","number":2,"paths":[]}',
    '{"format":1,"keyCheck":"0123456789abcdef","number":9,"paths":[]}',
    '{"format":1,"keyCheck":"0123456789abcdef","number":2,"paths":[1,2]}',
    '{"format":1,"keyCheck":"<script>","number":2,"paths":[]}',
    "null",
    "[]",
  ];
  for (const text of hostile) {
    const fresh = new MemoryStorage();
    await fresh.create("000002.record", utf8(text));
    assertEquals((await SyncRecord.load(fresh, CHECK)).paths.size, 0, text);
  }
});

Deno.test("sync record: hostile: prototype names are paths like any other and change nothing else", async () => {
  const storage = new MemoryStorage();
  const record = await SyncRecord.load(storage, CHECK);
  for (const word of PROTOTYPE_WORDS) if (word !== "") record.paths.add(word);
  await record.save();
  const read = await SyncRecord.load(storage, CHECK);
  assertEquals(read.paths.size, record.paths.size);
  assertEquals(Object.prototype.hasOwnProperty.call({}, "paths"), false);
  // Names in the folder that are no record are passed over.
  await storage.create("notes.txt", utf8("hello"));
  await storage.create("0000001x.record", utf8("{}"));
  assertEquals((await SyncRecord.load(storage, CHECK)).paths.size, record.paths.size);
});
