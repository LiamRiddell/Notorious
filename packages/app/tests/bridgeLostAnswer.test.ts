/**
 * @module
 * The runtime can lose the answer to an events call that was waiting when another window was made
 * or closed (a hidden render window, ADR-0273, ADR-0280): the page's loop would wait for it for
 * ever and its screens would stop hearing the core. The loop asks again from the same cursor when a
 * call goes unanswered, hears the events the lost call would have brought, and is not fooled by a
 * late answer to the call it gave up on.
 */
import { assertEquals } from "@std/assert";
import { answeredWithin, Bridge, EVENTS_ANSWER_MS, type PageBindings } from "../src/bridge.ts";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const EVENT = (seq: number, name: string) => ({
  type: "event",
  topic: "app",
  seq,
  name,
  data: {},
});

Deno.test("answered within: a value, a call too slow, and a call that throws", async () => {
  assertEquals(await answeredWithin(Promise.resolve(7), 50), { answered: true, value: 7 });
  assertEquals(await answeredWithin(new Promise(() => {}), 10), { answered: false });
  let thrown = false;
  try {
    await answeredWithin(Promise.reject(new Error("closed")), 50);
  } catch {
    thrown = true;
  }
  assertEquals(thrown, true);
  assertEquals(EVENTS_ANSWER_MS > 25_000, true, "longer than the core waits");
});

Deno.test("bridge: an events call that is never answered is made again from the same cursor", async () => {
  const cursors: number[] = [];
  const heard: string[] = [];
  const bindings: PageBindings = {
    notoriousRequest: () => Promise.resolve({ type: "reply", id: 1, ok: true, value: null }),
    notoriousEvents: (cursor) => {
      cursors.push(Number(cursor));
      // The first call tells where events stand, the second is lost, the third answers.
      if (cursors.length === 1) return Promise.resolve({ cursor: 5, events: [], restart: true });
      if (cursors.length === 2) return new Promise(() => {});
      if (cursors.length === 3) {
        return Promise.resolve({ cursor: 6, events: [EVENT(1, "app.snapshot")], restart: false });
      }
      return new Promise(() => {});
    },
  };
  const bridge = new Bridge(bindings, { answerMs: 30 });
  await bridge.subscribe("app", (event) => heard.push(event.name)).catch(() => {});
  await wait(200);
  bridge.stop();
  assertEquals(cursors.slice(0, 3), [-1, 5, 5], "asked again from the cursor it had");
  assertEquals(heard.includes("app.snapshot"), true);
});

Deno.test("bridge: a late answer to a call given up on changes nothing", async () => {
  // The second events call is lost and made again; the lost one answers later and is ignored.
  const cursors: number[] = [];
  const heard: string[] = [];
  const lateAnswers: Array<(value: unknown) => void> = [];
  const bindings: PageBindings = {
    notoriousRequest: () => Promise.resolve({ type: "reply", id: 1, ok: true, value: null }),
    notoriousEvents: (cursor) => {
      cursors.push(Number(cursor));
      if (cursors.length === 1) return Promise.resolve({ cursor: 5, events: [], restart: true });
      if (cursors.length === 2) {
        return new Promise((resolve) => {
          lateAnswers.push(resolve);
        });
      }
      return new Promise(() => {});
    },
  };
  const bridge = new Bridge(bindings, { answerMs: 20 });
  await bridge.subscribe("app", (event) => heard.push(event.name)).catch(() => {});
  await wait(120);
  // The call that was given up on answers after all.
  lateAnswers[0]?.({ cursor: 6, events: [EVENT(2, "app.changed")], restart: false });
  await wait(50);
  bridge.stop();
  assertEquals(heard.includes("app.changed"), false, "the abandoned call is not heard");
});
