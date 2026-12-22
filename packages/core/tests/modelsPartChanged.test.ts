/**
 * @module
 * Opening the model menu (`app.provider.models` with `refresh`) tells the page to read again only when a
 * provider was asked again, and a provider that cannot be asked with no list kept stands as unreachable
 * rather than as one still being read (agent chat step 12d).
 */
import { assertEquals } from "@std/assert";
import type { Discovery } from "@notorious/ai-providers/discovery";
import { MemoryAppState, newId } from "@notorious/vault";
import { MemoryKeyStore } from "../src/keyStore.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { ModelsPart } from "../src/modelsPart.ts";

const GOOD: Discovery = { offered: true, models: ["m1"], truncated: false };

async function part(source: ModelSource) {
  const changes = { count: 0 };
  const models = new ModelsPart(
    new MemoryAppState(),
    new MemoryKeyStore(),
    () => newId(),
    source,
    null,
    () => void (changes.count += 1),
  );
  await models.setup.start();
  await models.run("app.provider.add", {
    kind: "hosted",
    address: "https://a.example.com/v1",
    key: "sk-abc-0123456789",
  });
  const id = (await models.setup.providers.list())[0]?.id ?? "";
  changes.count = 0;
  return { models, changes, id };
}

Deno.test("models menu: the page is told only when a provider was asked again", async () => {
  const asked = { count: 0 };
  const { models, changes, id } = await part({
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
    discover: () => {
      asked.count += 1;
      return Promise.resolve(GOOD);
    },
  });
  await models.run("app.provider.models", { provider: id, refresh: true });
  assertEquals([asked.count, changes.count], [1, 1], "no list yet: asked, and the page told");
  await models.run("app.provider.models", { provider: id, refresh: true });
  await models.run("app.provider.models", { refresh: true });
  assertEquals([asked.count, changes.count], [1, 1], "a fresh list: not asked, and nothing said");
  await models.run("app.provider.models", {});
  assertEquals(changes.count, 1, "reading what is kept says nothing");
});

Deno.test("models menu: a provider that cannot be asked and has no list is unreachable, not still being read", async () => {
  const { models, id } = await part({
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
    discover: () => Promise.reject(new TypeError("the worker died")),
  });
  const answer = await models.run("app.provider.models", { provider: id, refresh: true });
  assertEquals(answer !== null && "lists" in answer && answer.lists, []);
  assertEquals((await models.snapshot()).providers[0]?.status, "unreachable");
});
