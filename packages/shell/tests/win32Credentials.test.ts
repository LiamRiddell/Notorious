/**
 * Windows Credential Manager through FFI (#1439): how a secret is laid out for it, the record
 * that points at it, the two libraries the credential worker may load, and that without the grant
 * nothing is loaded. The tests run without --allow-ffi, as every thread but the credential worker
 * does. One test calls Credential Manager for real, under a test name of its own that it deletes,
 * and only when NOTORIOUS_CREDENTIAL_TEST is 1 and the FFI grant is given, so an ordinary run never
 * touches the person's credentials.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { MAX_SECRET_LENGTH } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";
import {
  CREDENTIAL_ACCOUNT,
  CREDENTIAL_FAILED,
  CREDENTIAL_LIBRARIES,
  CREDENTIAL_RECORD,
  credentialRecord,
  loadCredentialCalls,
  readCredentialRecord,
  secretBytes,
  secretFromBytes,
} from "../module.ts";

Deno.test("credentials: the worker may load Credential Manager's library and kernel32 alone", () => {
  assertEquals(CREDENTIAL_LIBRARIES, {
    advapi32: "C:/Windows/System32/advapi32.dll",
    kernel32: "C:/Windows/System32/kernel32.dll",
  });
  assert(Object.isFrozen(CREDENTIAL_LIBRARIES));
  assertEquals(CREDENTIAL_ACCOUNT, "Notorious");
  assert(!CREDENTIAL_FAILED.includes("%"), "a fixed sentence, with nothing filled in");
});

Deno.test("credentials: a secret is kept as its UTF-16 units and comes back exactly", () => {
  const secrets = [
    "k",
    "sk-0123456789abcdefABCDEF",
    "p\u00e4ss w\u00f6rd",
    "\u{1F511} key",
    "\u4F60\u597D",
    "x".repeat(MAX_SECRET_LENGTH),
  ];
  for (const secret of secrets) {
    const bytes = secretBytes(secret);
    assertEquals(bytes.byteLength, secret.length * 2);
    assertEquals(secretFromBytes(bytes), secret);
  }
  assertEquals([...secretBytes("A\u00e9")], [0x41, 0, 0xe9, 0]);
});

Deno.test("credentials: hostile: bytes that are not a secret of ours read as none", () => {
  assertEquals(secretFromBytes(new Uint8Array(0)), null, "empty");
  assertEquals(secretFromBytes(new Uint8Array(3)), null, "an odd count");
  assertEquals(secretFromBytes(new Uint8Array(MAX_SECRET_LENGTH * 2 + 2)), null, "too long");
  // A lone surrogate, as another program's credential under the same name could hold.
  assertEquals(secretFromBytes(new Uint8Array([0x00, 0xd8])), null);
  const offset = new Uint8Array([9, 0x41, 0, 0x42, 0]).subarray(1);
  assertEquals(secretFromBytes(offset), "AB", "a view into a larger buffer reads its own bytes");
});

Deno.test("credentials: the record is a generic credential kept on this computer, pointing at its parts", () => {
  const record = credentialRecord({
    targetName: 0x1000n,
    userName: 0x2000n,
    blob: 0x3000n,
    blobSize: 12,
  });
  assertEquals(record.byteLength, CREDENTIAL_RECORD.size);
  const view = new DataView(record.buffer);
  assertEquals(view.getUint32(0, true), 0, "no flags");
  assertEquals(view.getUint32(CREDENTIAL_RECORD.type, true), 1, "CRED_TYPE_GENERIC");
  assertEquals(view.getBigUint64(CREDENTIAL_RECORD.targetName, true), 0x1000n);
  assertEquals(view.getUint32(CREDENTIAL_RECORD.blobSize, true), 12);
  assertEquals(view.getBigUint64(CREDENTIAL_RECORD.blob, true), 0x3000n);
  assertEquals(view.getUint32(CREDENTIAL_RECORD.persist, true), 2, "CRED_PERSIST_LOCAL_MACHINE");
  assertEquals(view.getBigUint64(CREDENTIAL_RECORD.userName, true), 0x2000n);
  assertEquals(readCredentialRecord(record), { blob: 0x3000n, size: 12 });
});

Deno.test("credentials: hostile: a record read back that is not whole or claims too much is refused", () => {
  assertEquals(readCredentialRecord(new Uint8Array(79)), null);
  assertEquals(readCredentialRecord(new Uint8Array(81)), null);
  const huge = credentialRecord({
    targetName: 1n,
    userName: 2n,
    blob: 3n,
    blobSize: MAX_SECRET_LENGTH * 2 + 1,
  });
  assertEquals(readCredentialRecord(huge), null, "more than a secret can be");
  const nowhere = credentialRecord({ targetName: 1n, userName: 2n, blob: 0n, blobSize: 4 });
  assertEquals(readCredentialRecord(nowhere), null, "bytes at no address");
  const empty = credentialRecord({ targetName: 1n, userName: 2n, blob: 0n, blobSize: 0 });
  assertEquals(readCredentialRecord(empty), { blob: 0n, size: 0 });
});

Deno.test("credentials: without the FFI grant, or off Windows, nothing is loaded", () => {
  // The tests run without --allow-ffi unless the opt-in test below is asked for.
  if (granted()) return;
  assertEquals(loadCredentialCalls(), null);
});

/**
 * Whether this run holds the credential worker's two libraries.
 */
function granted(): boolean {
  return Deno.build.os === "windows" &&
    Object.values(CREDENTIAL_LIBRARIES).every((path) =>
      Deno.permissions.querySync({ name: "ffi", path }).state === "granted"
    );
}

/**
 * Whether the person running the tests asked for the one that touches Credential Manager.
 */
function optedIn(): boolean {
  const variable = "NOTORIOUS_CREDENTIAL_TEST";
  if (Deno.permissions.querySync({ name: "env", variable }).state !== "granted") return false;
  return Deno.env.get(variable) === "1" && granted();
}

Deno.test({
  name: "credentials: Credential Manager keeps, reads back, replaces and deletes a secret",
  ignore: !optedIn(),
  fn: () => {
    const calls = loadCredentialCalls();
    assert(calls !== null, "the grant loads the calls");
    const id = crypto.randomUUID().replaceAll("-", "");
    const target = `Notorious/test/${id}`;
    try {
      assertEquals(calls.read(target), null, "nothing kept yet");
      calls.write(target, "sk-first \u00e4\u{1F511}");
      assertEquals(calls.read(target), "sk-first \u00e4\u{1F511}");
      calls.write(target, "x".repeat(MAX_SECRET_LENGTH));
      assertEquals(calls.read(target), "x".repeat(MAX_SECRET_LENGTH), "replaced, at the limit");
      calls.remove(target);
      assertEquals(calls.read(target), null, "deleted");
      calls.remove(target);
    } finally {
      calls.remove(target);
    }
    // A name not of Notorious's, or a secret too long, never reaches Windows.
    assertThrows(() => calls.read("Other/test/x"), ArgumentError);
    assertThrows(() => calls.write(target, "x".repeat(MAX_SECRET_LENGTH + 1)), ArgumentError);
  },
});
