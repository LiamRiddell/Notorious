/**
 * The answer memory on its own (#269): a retried request gets its first answer and runs once,
 * even while the first is running; an id sent again with other content is refused; only the
 * last REMEMBERED_ANSWERS are kept; a run that throws is forgotten; and hostile ids and content
 * change nothing else.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { AnswerMemory, REMEMBERED_ANSWERS, requestContent, ReusedRequestId } from "../module.ts";

Deno.test("answers: a retried request runs once and gets its first answer", async () => {
  const memory = new AnswerMemory<number>();
  let runs = 0;
  const run = () => Promise.resolve(++runs);
  assertEquals(await memory.answer(1, "add a note", run), 1);
  assertEquals(await memory.answer(1, "add a note", run), 1);
  assertEquals(runs, 1);
  // Another id is another request.
  assertEquals(await memory.answer(2, "add a note", run), 2);
});

Deno.test("answers: a retry while the first is still running waits for the same answer", async () => {
  const memory = new AnswerMemory<string>();
  let runs = 0;
  let finish: (value: string) => void = () => {};
  const run = () => {
    runs++;
    return new Promise<string>((resolve) => (finish = resolve));
  };
  const first = memory.answer(7, "move", run);
  const second = memory.answer(7, "move", run);
  await new Promise((resolve) => setTimeout(resolve, 0));
  finish("moved");
  assertEquals(await first, "moved");
  assertEquals(await second, "moved");
  assertEquals(runs, 1);
});

Deno.test("answers: an id sent again with other content is refused and nothing runs", async () => {
  const memory = new AnswerMemory<number>();
  await memory.answer(3, "add n1", () => Promise.resolve(1));
  let ran = false;
  const error = await assertRejects(
    () =>
      memory.answer(3, "add n2", () => {
        ran = true;
        return Promise.resolve(2);
      }),
    ReusedRequestId,
  );
  assert(error.message.includes("already used"));
  assert(!ran);
});

Deno.test("answers: a run that throws is forgotten, so sending it again runs it again", async () => {
  const memory = new AnswerMemory<number>();
  await assertRejects(() => memory.answer(4, "x", () => Promise.reject(new Error("down"))));
  assert(!memory.has(4));
  assertEquals(await memory.answer(4, "x", () => Promise.resolve(9)), 9);
});

Deno.test("answers: only the last REMEMBERED_ANSWERS are kept, the oldest forgotten first", async () => {
  assertEquals(REMEMBERED_ANSWERS, 1_000);
  const memory = new AnswerMemory<number>();
  for (let id = 0; id < 10_000; id++) await memory.answer(id, `r${id}`, () => Promise.resolve(id));
  assertEquals(memory.size, 1_000);
  assert(!memory.has(8_999));
  assert(memory.has(9_000) && memory.has(9_999));
  // A forgotten id runs again; a remembered one does not.
  let runs = 0;
  await memory.answer(0, "r0", () => Promise.resolve(++runs));
  await memory.answer(9_999, "r9999", () => Promise.resolve(++runs));
  assertEquals(runs, 1);
});

Deno.test("answers: a limit that is no whole positive number falls back to the default", async () => {
  for (const limit of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const memory = new AnswerMemory<number>(limit);
    for (let id = 0; id < 1_001; id++) await memory.answer(id, "", () => Promise.resolve(id));
    assertEquals(memory.size, 1_000, String(limit));
  }
  const small = new AnswerMemory<number>(2);
  for (let id = 0; id < 5; id++) await small.answer(id, "", () => Promise.resolve(id));
  assertEquals(small.size, 2);
});

Deno.test("requestContent: short content as text, long content as its digest and length", async () => {
  assertEquals(await requestContent("abc"), "text:abc");
  const long = "a".repeat(10_000);
  const reduced = await requestContent(long);
  assert(reduced.startsWith("sha256:") && reduced.endsWith(":10000"));
  assert(reduced.length < 100);
  assertNotEquals(await requestContent(long + "b"), reduced);
  // Text and a digest can never be mistaken for each other.
  assertNotEquals(await requestContent(reduced), reduced);
});

Deno.test("answers: hostile: prototype words and look-alike text as ids and content", async () => {
  await expectPrototypeUntouched(async () => {
    const memory = new AnswerMemory<string>();
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(await memory.answer(word, word, () => Promise.resolve(word)), word);
      assertEquals(await memory.answer(word, word, () => Promise.resolve("again")), word);
    }
    assert(!memory.has("polluted"));
  });
});

Deno.test("answers: a forgotten request runs again, and forgetting an unknown id does nothing", async () => {
  const memory = new AnswerMemory<number>();
  let runs = 0;
  const run = () => Promise.resolve(++runs);
  assertEquals(await memory.answer("a", "run it", run), 1);
  memory.forget("a");
  memory.forget("never-seen");
  memory.forget("__proto__");
  assertEquals(memory.has("a"), false);
  assertEquals(await memory.answer("a", "run it", run), 2);
  assertEquals(memory.size, 1);
});
