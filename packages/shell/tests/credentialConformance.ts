/**
 * @module
 * The conformance suite every credential store of the shell passes (#1462, ADR-0352): the same
 * checks run against the macOS Keychain and the Linux Secret Service over stand-ins made of a map,
 * so a store that keeps a secret differently, forgets one, or lets a name or a secret it should
 * refuse through, is found the same way for each. A store hands the suite its calls, how many
 * times the system underneath was asked, and a way to plant what another program could have put
 * under a name of ours.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_SECRET_LENGTH } from "@notorious/protocol";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import type { CredentialCalls } from "../module.ts";

/**
 * A store under test.
 */
export interface StoreUnderTest {
  readonly calls: CredentialCalls;
  /**
   * How many times the system underneath was asked anything.
   */
  readonly asked: () => number;
  /**
   * Puts raw bytes under `target` as another program could, bypassing the checks.
   */
  readonly plant: (target: string, raw: Uint8Array) => void;
}

const FIRST = "Notorious/model/01JB8Q00000000000000000MD1";
const SECOND = "Notorious/model/01JB8Q00000000000000000MD2";

/**
 * Registers the conformance tests of a store, named after it, over a fresh store for each.
 */
export function credentialConformance(label: string, make: () => StoreUnderTest): void {
  const test = (name: string, run: (store: StoreUnderTest) => Promise<void>) =>
    Deno.test(`${label} conformance: ${name}`, () => run(make()));

  test("a secret is kept and read back exactly, whatever it holds", async ({ calls }) => {
    const secrets = [
      "k",
      "sk-0123456789abcdefABCDEF",
      "päss wörd",
      "\u{1F511} key",
      "你好",
      "line\nbreak and \ttab",
      "x".repeat(MAX_SECRET_LENGTH),
    ];
    for (const secret of secrets) {
      await calls.write(FIRST, secret);
      assertEquals(await calls.read(FIRST), secret);
    }
  });

  test("a name with nothing kept reads as none, and removing it is no error", async ({ calls }) => {
    assertEquals(await calls.read(FIRST), null);
    await calls.remove(FIRST);
    assertEquals(await calls.read(FIRST), null);
  });

  test("a secret kept again replaces the one before, and removing deletes it", async ({ calls }) => {
    await calls.write(FIRST, "first-secret");
    await calls.write(FIRST, "second-secret");
    assertEquals(await calls.read(FIRST), "second-secret");
    await calls.remove(FIRST);
    assertEquals(await calls.read(FIRST), null);
    await calls.remove(FIRST);
  });

  test("two names keep two secrets apart", async ({ calls }) => {
    await calls.write(FIRST, "for-the-first");
    await calls.write(SECOND, "for-the-second");
    assertEquals(await calls.read(FIRST), "for-the-first");
    await calls.remove(FIRST);
    assertEquals(await calls.read(FIRST), null);
    assertEquals(await calls.read(SECOND), "for-the-second");
  });

  test("hostile: a name that is not one of ours never reaches the system", async (store) => {
    const names = [
      "",
      "Notorious/model/",
      "Notorious/model/../../x",
      "Notorious/model/with space",
      "Notorious/MODEL/01JB8Q00000000000000000MD1",
      "Other/model/01JB8Q00000000000000000MD1",
      "-lookup service x",
      "Notorious/model/аbc",
      // Prototype words that are plain letters make a name like any other; the rest do not.
      ...PROTOTYPE_WORDS.filter((word) => !/^[0-9A-Za-z]{1,64}$/.test(word)).map((word) =>
        `Notorious/model/${word}`
      ),
      ...TEXT_EDGES.slice(0, 10),
    ];
    for (const name of names) {
      await assertRejects(async () => await store.calls.write(name, "a-secret"), ArgumentError);
      await assertRejects(async () => await store.calls.read(name), ArgumentError);
      await assertRejects(async () => await store.calls.remove(name), ArgumentError);
    }
    assertEquals(store.asked(), 0, "the system was never asked");
  });

  test("hostile: a secret that cannot be kept never reaches the system", async (store) => {
    const secrets = [
      "",
      "x".repeat(MAX_SECRET_LENGTH + 1),
      "lone \ud800 surrogate",
      "lone \udc00 low surrogate",
    ];
    for (const secret of secrets) {
      await assertRejects(async () => await store.calls.write(FIRST, secret), ArgumentError);
    }
    assertEquals(store.asked(), 0, "the system was never asked");
    assertEquals(await store.calls.read(FIRST), null, "and nothing was kept");
  });

  test("hostile: what another program put under our name is never handed on as a secret", async (store) => {
    const raw = [
      new Uint8Array([0xff, 0xfe, 0xfd]),
      new Uint8Array(MAX_SECRET_LENGTH * 4 + 100).fill(0x41),
      new Uint8Array([0xed, 0xa0, 0x80]),
    ];
    for (const bytes of raw) {
      store.plant(FIRST, bytes);
      const failure = await (async () => await store.calls.read(FIRST))()
        .then(() => null, (error: unknown) => error);
      assert(failure instanceof IOError, "a failure, not a secret");
      assert(!String(failure.message).includes("AAAA"), "and the words hold nothing it held");
    }
  });
}
