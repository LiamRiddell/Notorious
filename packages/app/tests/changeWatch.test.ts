import { assertEquals } from "@std/assert";
import { ChangeWatch } from "../src/changeWatch.ts";
Deno.test("change watch: a wait for a change settles when it is drawn, loaded or closed (#1860)", async () => {
  const watch = new ChangeWatch({ resync: () => {}, setTimer: () => 1, clearTimer: () => {} });
  const settled: string[] = [];
  watch.heard(4);
  await watch.whenHeard(3);
  await watch.whenHeard(null);
  settled.push("drawn already");
  const five = watch.whenHeard(5).then(() => void settled.push("five"));
  const seven = watch.whenHeard(7).then(() => void settled.push("seven"));
  watch.heard(5);
  await five;
  assertEquals(settled, ["drawn already", "five"]);
  // A fresh load is the board as it is: every wait settles, drawn or never to be.
  watch.loaded(6);
  await seven;
  assertEquals(settled, ["drawn already", "five", "seven"]);
  const closed = watch.whenHeard(99);
  watch.close();
  await closed;
  // A number that is no change settles at once.
  await watch.whenHeard(Number.NaN);
});
