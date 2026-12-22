/**
 * @module
 * The host tells the core when the system starts or stops saving power (#160, ADR-0280): once at
 * the start when it is saving, then only on a change, never for a read that throws, and not after
 * it is stopped.
 */
import { assertEquals } from "@std/assert";
import { watchPower } from "../powerWatch.ts";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

Deno.test("power watch: tells the start state only when saving, then each change once", async () => {
  const told: boolean[] = [];
  let saving = true;
  const stop = watchPower({ announcePower: (value) => told.push(value) }, () => saving, 10);
  await wait(35);
  saving = false;
  await wait(35);
  saving = false;
  await wait(35);
  stop();
  assertEquals(told, [true, false]);
});

Deno.test("power watch: a core that is not saving is told nothing", async () => {
  const told: boolean[] = [];
  const stop = watchPower({ announcePower: (value) => told.push(value) }, () => false, 10);
  await wait(40);
  stop();
  assertEquals(told, []);
});

Deno.test("power watch: a read that throws counts as not saving, and a stopped watch is silent", async () => {
  const told: boolean[] = [];
  let boom = false;
  let saving = true;
  const stop = watchPower({ announcePower: (value) => told.push(value) }, () => {
    if (boom) throw new Error("no power api");
    return saving;
  }, 10);
  boom = true;
  await wait(35);
  stop();
  const count = told.length;
  saving = true;
  boom = false;
  await wait(40);
  assertEquals(told, [true, false]);
  assertEquals(told.length, count);
});
