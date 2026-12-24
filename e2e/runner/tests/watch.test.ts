/**
 * Looking for what must not come (#4159): a thing that comes late is still seen, and a slow look
 * never ends the watch before its time.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { firstSeen } from "../watch.ts";

Deno.test("watch: what comes after the first look is still seen", async () => {
  let looks = 0;
  const seen = await firstSeen(() => Promise.resolve(++looks < 4 ? null : "Sneak"), 60_000);
  assertEquals(seen, "Sneak");
  assertEquals(looks, 4);
});

Deno.test("watch: nothing is answered only after the whole wait", async () => {
  const start = performance.now();
  assertEquals(await firstSeen(() => Promise.resolve(null), 120), null);
  assert(performance.now() - start >= 120);
});

Deno.test("watch: a look slower than the wait is followed by one more", async () => {
  let looks = 0;
  const seen = await firstSeen(async () => {
    looks += 1;
    if (looks > 1) return "Late";
    await new Promise((done) => setTimeout(done, 40));
    return null;
  }, 10);
  assertEquals(seen, "Late");
});

Deno.test("watch: a look that throws fails the watch, it is not read as nothing there", async () => {
  await assertRejects(() => firstSeen(() => Promise.reject(new TypeError("gone")), 50), TypeError);
});
