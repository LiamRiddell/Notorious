/**
 * @module
 * The owner's model driver of the Code Mode evaluation (ADR-0471): it starts only from the owner's
 * explicit model, address and credential entry, reads that one entry and nothing else, and never
 * touches the owner's app state. A missing or malformed input is a refusal that reads, opens and
 * sends nothing.
 */
import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from "@std/assert";
import type { SecretPort } from "@notorious/core";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import { openOwnerDriver, readOwnerInput } from "../evaluation/ownerDriver.ts";

const ENTRY = "Notorious/model/01JB8Q00000000000000000EV1";
const ENDPOINT = "https://models.example/v1/chat/completions";
const KEY = "sk-test-0123456789abcdef";

/**
 * A credential port that answers `kept` for the entries it holds and records every request.
 */
function spyPort(kept: Readonly<Record<string, string>>) {
  const asked: string[] = [];
  const port: SecretPort = {
    available: true,
    put: () => Promise.resolve(),
    get: (target) => {
      asked.push(target);
      return Promise.resolve(kept[target] ?? null);
    },
    remove: () => Promise.resolve(),
  };
  return { port, asked };
}

Deno.test("owner driver: it refuses to start without the owner's explicit input", () => {
  const refuses = (args: string[]) => assertThrows(() => readOwnerInput(args), ArgumentError);
  refuses([]);
  refuses(["--endpoint", ENDPOINT, "--no-key"]);
  refuses(["--model", "m", "--no-key"]);
  refuses(["--model", "m", "--endpoint", ENDPOINT]);
  refuses(["--model", "m", "--endpoint", ENDPOINT, "--key-entry", ENTRY, "--no-key"]);
  // A flag with no value, or a flag swallowing the next flag, is missing.
  refuses(["--model", "--endpoint", ENDPOINT, "--no-key"]);
  refuses(["--model", " ", "--endpoint", ENDPOINT, "--no-key"]);
});

Deno.test("owner driver: a bad address or a credential entry that is not a Notorious model entry is refused", () => {
  const base = ["--model", "m", "--endpoint", ENDPOINT];
  for (
    const entry of [
      "Notorious/vault/abc",
      "Notorious/model/../x",
      "other",
      "Notorious/model/",
      "/etc/passwd",
    ]
  ) {
    assertThrows(() => readOwnerInput([...base, "--key-entry", entry]), ArgumentError, "", entry);
  }
  for (const endpoint of ["not a url", "ftp://models.example", "javascript:alert(1)", ""]) {
    assertThrows(
      () => readOwnerInput(["--model", "m", "--endpoint", endpoint, "--no-key"]),
      ArgumentError,
    );
  }
});

Deno.test("owner driver: complete input is read as given, and holds no key", () => {
  const input = readOwnerInput(["--model", "m-1", "--endpoint", ENDPOINT, "--key-entry", ENTRY]);
  assertEquals(input, { model: "m-1", endpoint: ENDPOINT, keyEntry: ENTRY });
  assertEquals(
    readOwnerInput(["--model", "m-1", "--endpoint", ENDPOINT, "--no-key"]).keyEntry,
    null,
  );
});

Deno.test("owner driver: it reads the one named entry once, and its key is never in what it reports", async () => {
  const { port, asked } = spyPort({ [ENTRY]: KEY, "Notorious/model/OTHER": "sk-other-key" });
  const driver = await openOwnerDriver({ model: "m-1", endpoint: ENDPOINT, keyEntry: ENTRY }, port);
  assertEquals(asked, [ENTRY]);
  assertEquals(driver.model, "m-1");
  assertFalse(`${driver.provider} ${driver.model}`.includes(KEY));
  assert(driver.leaks?.(`a report with ${KEY} in it`) === true);
  assertFalse(driver.leaks?.("a clean report") === true);
  assertFalse(driver.leaks?.("sk-other-key") === true);
});

Deno.test("owner driver: with no key wanted nothing is read, and an empty or odd entry is refused without the key", async () => {
  const none = spyPort({});
  const driver = await openOwnerDriver(
    { model: "m", endpoint: ENDPOINT, keyEntry: null },
    none.port,
  );
  assertEquals(none.asked, []);
  assertFalse(driver.leaks?.("anything") === true);
  const empty = spyPort({});
  await assertRejects(
    () => openOwnerDriver({ model: "m", endpoint: ENDPOINT, keyEntry: ENTRY }, empty.port),
    NotFoundError,
  );
  const odd = spyPort({ [ENTRY]: "has a space" });
  const refused = await openOwnerDriver(
    { model: "m", endpoint: ENDPOINT, keyEntry: ENTRY },
    odd.port,
  )
    .then(() => "", (error: unknown) => String(error));
  assertFalse(refused.includes("has a space"));
  assert(refused !== "");
});

Deno.test("owner driver: its source reads nothing of the owner's app state or environment", async () => {
  const source = await Deno.readTextFile(new URL("../evaluation/ownerDriver.ts", import.meta.url));
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (
    const forbidden of [
      "KvAppState",
      "appDataFolder",
      "state.kv",
      "Deno.env",
      "agentModels",
      "openKv",
    ]
  ) {
    assertFalse(code.includes(forbidden), forbidden);
  }
});
