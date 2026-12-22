/**
 * The macOS Keychain adapter (#1462, ADR-0352) over a stand-in made of maps, since the tests run
 * on Windows: the same conformance suite every store passes, and that the adapter replaces a
 * secret kept already, frees the memory the framework made and releases every item it held,
 * zeroes what it copied, fails with the status number and one fixed sentence, and loads nothing
 * where it is not macOS or has no grant.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import {
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_FAILED,
  KEYCHAIN_LIBRARIES,
  keychainCalls,
  type KeychainSymbols,
  loadKeychainCalls,
  secretFromUtf8,
  STATUS_DUPLICATE_ITEM,
  STATUS_ITEM_NOT_FOUND,
  utf8Bytes,
} from "../module.ts";
import { credentialConformance, type StoreUnderTest } from "./credentialConformance.ts";

/**
 * A keychain made of a map, with the memory its answers point into: every address handed out is
 * tracked until it is freed or released, so a leak is a number the tests read.
 */
function standInKeychain(options: { readonly failWith?: number } = {}) {
  // The items by account and service, the memory the framework's answers point into, and the item
  // references it handed out: the last two must be empty when a call is done with them.
  const items = new Map<string, Uint8Array>();
  const memory = new Map<bigint, Uint8Array>();
  const references = new Map<bigint, string>();
  let next = 0x1000n;
  let asked = 0;
  const key = (service: Uint8Array, account: Uint8Array) =>
    `${new TextDecoder().decode(account)}\u0000${new TextDecoder().decode(service)}`;
  const write = (buffer: Uint8Array, value: bigint | number, size: number) => {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    if (size === 4) view.setUint32(0, Number(value), true);
    else view.setBigUint64(0, BigInt(value), true);
  };
  const symbols: KeychainSymbols = {
    add: (service, account, password) => {
      asked++;
      if (options.failWith !== undefined) return options.failWith;
      const name = key(service, account);
      if (items.has(name)) return STATUS_DUPLICATE_ITEM;
      items.set(name, password.slice());
      return 0;
    },
    find: (service, account, length, data, item) => {
      asked++;
      if (options.failWith !== undefined) return options.failWith;
      const name = key(service, account);
      const kept = items.get(name);
      if (kept === undefined) return STATUS_ITEM_NOT_FOUND;
      if (length !== null) write(length, kept.byteLength, 4);
      if (data !== null) {
        const address = next++;
        memory.set(address, kept.slice());
        write(data, address, 8);
      }
      if (item !== null) {
        const reference = next++;
        references.set(reference, name);
        write(item, reference, 8);
      }
      return 0;
    },
    modify: (item, password) => {
      asked++;
      const name = references.get(item);
      if (name === undefined) return -1;
      items.set(name, password.slice());
      return 0;
    },
    remove: (item) => {
      asked++;
      const name = references.get(item);
      if (name === undefined) return -1;
      items.delete(name);
      return 0;
    },
    freeContent: (data) => (memory.delete(data) ? 0 : -1),
    release: (item) => void references.delete(item),
    copyOut: (destination, source, length) => {
      const from = memory.get(source);
      if (from === undefined) throw new RangeError("a read of memory that is not there");
      destination.set(from.subarray(0, Number(length)));
    },
  };
  return {
    symbols,
    items,
    asked: () => asked,
    leaked: () => memory.size + references.size,
    plant: (target: string, raw: Uint8Array) =>
      void items.set(key(utf8Bytes(target), utf8Bytes(KEYCHAIN_ACCOUNT)), raw.slice()),
  };
}

function storeUnderTest(): StoreUnderTest {
  const keychain = standInKeychain();
  return {
    calls: keychainCalls(keychain.symbols),
    asked: keychain.asked,
    plant: keychain.plant,
  };
}

credentialConformance("keychain", storeUnderTest);

const TARGET = "Notorious/model/01JB8Q00000000000000000MD1";

Deno.test("keychain: the worker may load Security, Core Foundation and libSystem alone", () => {
  assertEquals(KEYCHAIN_LIBRARIES, {
    security: "/System/Library/Frameworks/Security.framework/Security",
    coreFoundation: "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
    system: "/usr/lib/libSystem.B.dylib",
  });
  assert(Object.isFrozen(KEYCHAIN_LIBRARIES));
  assert(!KEYCHAIN_FAILED.includes("%"), "a fixed sentence, with nothing filled in");
});

Deno.test("keychain: a secret is kept under the name and the account Notorious", async () => {
  const keychain = standInKeychain();
  await keychainCalls(keychain.symbols).write(TARGET, "sk-secret-value");
  assertEquals([...keychain.items.keys()], [`Notorious\u0000${TARGET}`]);
  assertEquals(
    new TextDecoder().decode(keychain.items.get(`Notorious\u0000${TARGET}`)),
    "sk-secret-value",
  );
});

Deno.test("keychain: every address the framework made is freed and every item released", async () => {
  const keychain = standInKeychain();
  const calls = keychainCalls(keychain.symbols);
  await calls.write(TARGET, "first-value");
  // Kept already: found, modified and released.
  await calls.write(TARGET, "second-value");
  assertEquals(await calls.read(TARGET), "second-value");
  assertEquals(await calls.read("Notorious/model/NOTHINGHERE"), null);
  await calls.remove(TARGET);
  await calls.remove(TARGET);
  assertEquals(keychain.leaked(), 0, "nothing left allocated or held");
  assertEquals(keychain.items.size, 0);
});

Deno.test("keychain: a refusal is one fixed sentence with the status, never the name or the secret", async () => {
  const keychain = standInKeychain({ failWith: -25293 });
  const calls = keychainCalls(keychain.symbols);
  for (
    const run of [
      () => calls.write(TARGET, "sk-SECRET"),
      () => calls.read(TARGET),
      () => calls.remove(TARGET),
    ]
  ) {
    const failure = await assertRejects(async () => await run(), IOError);
    assertEquals(failure.message, KEYCHAIN_FAILED);
    assertEquals(failure.code, "shell.keychain-failed");
    assertEquals(Reflect.get(failure.context ?? {}, "status"), -25293);
    assert(!JSON.stringify(failure.context).includes("SECRET"));
    assert(!JSON.stringify(failure.context).includes("MD1"));
  }
});

Deno.test("keychain: a secret copied out of the framework's memory is zeroed after", async () => {
  const keychain = standInKeychain();
  const copies: Uint8Array[] = [];
  const symbols: KeychainSymbols = {
    ...keychain.symbols,
    copyOut: (destination, source, length) => {
      keychain.symbols.copyOut(destination, source, length);
      copies.push(destination);
    },
  };
  const calls = keychainCalls(symbols);
  await calls.write(TARGET, "sk-secret-value");
  assertEquals(await calls.read(TARGET), "sk-secret-value");
  assertEquals(copies.length, 1);
  assert(copies[0]?.every((byte) => byte === 0), "the buffer that held the secret is zeroed");
});

Deno.test("keychain: hostile: an item larger than a secret can be is not copied out at all", async () => {
  const keychain = standInKeychain();
  let copied = false;
  const symbols: KeychainSymbols = {
    ...keychain.symbols,
    copyOut: () => {
      copied = true;
    },
  };
  keychain.plant(TARGET, new Uint8Array(10_000_000).fill(0x41));
  await assertRejects(async () => await keychainCalls(symbols).read(TARGET), IOError);
  assertEquals(copied, false);
  assertEquals(keychain.leaked(), 0, "and the framework's copy is still freed");
});

Deno.test("keychain: bytes read as a secret must be well formed UTF-8 of a secret's length", () => {
  assertEquals(secretFromUtf8(utf8Bytes("päss \u{1F511}")), "päss \u{1F511}");
  assertEquals(secretFromUtf8(new Uint8Array(0)), null);
  assertEquals(secretFromUtf8(new Uint8Array([0xc3])), null, "a cut character");
  assertEquals(secretFromUtf8(new Uint8Array([0xff])), null);
  assertEquals(secretFromUtf8(utf8Bytes("x".repeat(5_000))), null, "too many characters");
});

Deno.test("keychain: nothing is loaded where it is not macOS or has no grant", () => {
  // The tests run on another system, or without --allow-ffi.
  assertEquals(loadKeychainCalls(), null);
});
