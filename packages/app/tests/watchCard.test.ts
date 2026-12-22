/**
 * @module
 * How a card is watched for a change of size (#3209): its parts are found when the observer first
 * reports, never in the effect of the commit, and only for a card held taller than its content.
 */
import { assertEquals } from "@std/assert";
import { watchWith } from "../src/cardWatch.ts";

/**
 * An observer that records what it watches and lets a test deliver its reports.
 */
function recorder() {
  const log: string[] = [];
  let deliver: () => void = () => {};
  return {
    log,
    run: () => deliver(),
    make: (callback: () => void) => {
      deliver = callback;
      return {
        observe: (target: string) => void log.push(`observe ${target}`),
        disconnect: () => void log.push("disconnect"),
      };
    },
  };
}

Deno.test("watch card: the parts are not looked for until the observer first reports", () => {
  const watched = recorder();
  const looked: string[] = [];
  const stop = watchWith("card", true, () => watched.log.push("report"), watched.make, (card) => {
    looked.push(card);
    return ["a", "b"];
  });
  assertEquals(looked, []);
  assertEquals(watched.log, ["observe card"]);
  watched.run();
  assertEquals(looked, ["card"]);
  assertEquals(watched.log, ["observe card", "observe a", "observe b", "report"]);
  // A second report finds nothing again, and stopping lets the observer go.
  watched.run();
  assertEquals(looked, ["card"]);
  stop();
  assertEquals(watched.log.at(-1), "disconnect");
});

Deno.test("watch card: a card not held taller than its content watches only itself", () => {
  const watched = recorder();
  watchWith("card", false, () => watched.log.push("report"), watched.make, () => ["never"]);
  watched.run();
  assertEquals(watched.log, ["observe card", "report"]);
});

Deno.test("watch card: a card with no parts, or hostile part names, reports and watches what there is", () => {
  const watched = recorder();
  watchWith("card", true, () => watched.log.push("report"), watched.make, () => []);
  watched.run();
  assertEquals(watched.log, ["observe card", "report"]);
  const named = recorder();
  watchWith("card", true, () => {}, named.make, () => ["__proto__", "constructor"]);
  named.run();
  assertEquals(named.log, ["observe card", "observe __proto__", "observe constructor"]);
});

Deno.test("watch card: a report that arrives after the card is released is ignored", () => {
  const watched = recorder();
  let looked = 0;
  const stop = watchWith("card", true, () => watched.log.push("report"), watched.make, () => {
    looked++;
    return ["a"];
  });
  stop();
  watched.run();
  assertEquals(looked, 0);
  assertEquals(watched.log, ["observe card", "disconnect"]);
});
