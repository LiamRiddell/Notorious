/**
 * How long the core waits for the credential store (#1439): long enough for a person to answer the
 * Secret Service's password dialog on Linux, which the first vault's device key asks for when no
 * default keyring exists. A request that is not given a limit waits the default, a limit that is
 * given is used as it is, and a store that answers late still gets its answer read.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import { HostSecrets } from "../src/hostSecrets.ts";
import { SECRET_TIMEOUT_MS } from "../src/secretPort.ts";

const DEVICE = "Notorious/device/01JB8Q00000000000000000MD1";

/**
 * A port whose host records the limit of each request and answers with `answer`.
 */
function recording(answer: () => Promise<unknown>): { port: HostSecrets; limits: number[] } {
  const limits: number[] = [];
  let next = 0;
  const port = new HostSecrets(true, (_message, _id, timeoutMs) => {
    limits.push(timeoutMs);
    return answer();
  }, () => next++);
  return { port, limits };
}

Deno.test("the default wait is long enough to type a keyring password, and short enough to end", () => {
  assert(SECRET_TIMEOUT_MS >= 60_000, "a person needs a minute at least");
  assert(SECRET_TIMEOUT_MS <= 300_000, "a store that never answers must still end");
});

Deno.test("a put, a get and a remove wait the default unless given a limit", async () => {
  const { port, limits } = recording(() => Promise.resolve(null));
  await port.put(DEVICE, "x".repeat(43));
  await port.get(DEVICE);
  await port.remove(DEVICE);
  await port.put(DEVICE, "x".repeat(43), 5);
  assertEquals(limits, [SECRET_TIMEOUT_MS, SECRET_TIMEOUT_MS, SECRET_TIMEOUT_MS, 5]);
});

Deno.test("a store that answers after the person has typed still keeps the secret", async () => {
  const { port } = recording(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return null;
  });
  await port.put(DEVICE, "x".repeat(43));
});

Deno.test("a store that never answers ends in the fixed sentence, naming no secret", async () => {
  const { port } = recording(() => Promise.reject(new Error("no reply within the limit")));
  const failure = await assertRejects(
    () => port.put(DEVICE, "y".repeat(43), 10),
    IOError,
  );
  assert(!failure.message.includes("y".repeat(43)));
});
